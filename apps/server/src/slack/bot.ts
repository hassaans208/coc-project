import { App } from "@slack/bolt";
import type { HydratedDocument } from "mongoose";
import { Integration, Recruit } from "../models/index.js";
import type { TaskDoc } from "../models/Task.js";
import { decryptSecret } from "../security/crypto.js";
import { createTask, resumeFromHuman } from "../orchestrator/run.js";
import type { OrchestratorEmitter } from "../orchestrator/emitter.js";
import { findOrgIdForSlackTeam, slackInstallationStore } from "./installationStore.js";
import { logger } from "../logger.js";

const SLACK_COMMAND = process.env.SLACK_SLASH_COMMAND ?? "/chain";

function decryptBotToken(integration: { encryptedBotToken: string; iv: string; authTag: string }): string {
  return decryptSecret({ encryptedKey: integration.encryptedBotToken, iv: integration.iv, authTag: integration.authTag });
}

/** Slack user email -> Recruit, caching slackUserId on first match (same pattern as clerkUserId in auth/middleware.ts). */
async function resolveRecruitBySlackUser(orgId: string, slackUserId: string, botToken: string) {
  const existing = await Recruit.findOne({ orgId, slackUserId });
  if (existing) return existing;

  const infoRes = await fetch(`https://slack.com/api/users.info?user=${slackUserId}`, {
    headers: { Authorization: `Bearer ${botToken}` },
  });
  const info = (await infoRes.json()) as { ok: boolean; user?: { profile?: { email?: string } } };
  const email = info.ok ? info.user?.profile?.email : undefined;
  if (!email) return null;

  const byEmail = await Recruit.findOne({ orgId, email });
  if (!byEmail) return null;

  byEmail.slackUserId = slackUserId;
  await byEmail.save();
  return byEmail;
}

let botApp: App | null = null;

export function getSlackBot(): App | null {
  return botApp;
}

export function startSlackBot(emitter: OrchestratorEmitter): App | null {
  const required = ["SLACK_APP_TOKEN", "SLACK_SIGNING_SECRET", "SLACK_CLIENT_ID", "SLACK_CLIENT_SECRET"];
  if (required.some((key) => !process.env[key])) {
    logger.info("Slack: not fully configured (SLACK_APP_TOKEN/SIGNING_SECRET/CLIENT_ID/CLIENT_SECRET) — bot not started");
    return null;
  }

  const app = new App({
    socketMode: true,
    appToken: process.env.SLACK_APP_TOKEN,
    signingSecret: process.env.SLACK_SIGNING_SECRET,
    clientId: process.env.SLACK_CLIENT_ID,
    clientSecret: process.env.SLACK_CLIENT_SECRET,
    stateSecret: process.env.ENCRYPTION_KEY,
    scopes: ["chat:write", "commands", "im:history", "im:write", "users:read", "users:read.email", "channels:read", "groups:read"],
    installationStore: slackInstallationStore,
  });

  app.error(async (error) => {
    logger.error({ err: error }, "Slack: unhandled error in a listener");
  });

  async function handleTaskRequest(orgId: string, slackUserId: string, botToken: string, text: string, say: (msg: string) => Promise<unknown>) {
    const recruit = await resolveRecruitBySlackUser(orgId, slackUserId, botToken);
    if (!recruit) {
      await say("I couldn't match your Slack account to anyone in this org — ask your admin to add you using this Slack account's email address.");
      return;
    }
    if (!text.trim()) {
      await say(`Usage: ${SLACK_COMMAND} <describe the task>`);
      return;
    }
    const task = await createTask({ orgId, title: text.slice(0, 80), description: text, createdBy: recruit._id.toString() }, emitter);
    await say(`Task created: "${task.title}" — routing through the chain of command.`);
  }

  app.command(SLACK_COMMAND, async ({ command, ack, client, say }) => {
    await ack();
    const orgId = await findOrgIdForSlackTeam(command.team_id);
    if (!orgId) {
      await say("This Slack workspace isn't connected to a Chain of Command org yet.");
      return;
    }
    await handleTaskRequest(orgId, command.user_id, client.token!, command.text ?? "", (msg) => say(msg));
  });

  app.event("message", async ({ event, client, say }) => {
    const msg = event as { channel_type?: string; subtype?: string; bot_id?: string; user?: string; text?: string; team?: string };
    if (msg.channel_type !== "im" || msg.subtype || msg.bot_id || !msg.user || !msg.text || !msg.team) return;
    const orgId = await findOrgIdForSlackTeam(msg.team);
    if (!orgId) return;
    await handleTaskRequest(orgId, msg.user, client.token!, msg.text, (text) => say(text));
  });

  app.action(/^task_(approve|reject)_.+$/, async ({ ack, action, body, respond }) => {
    await ack();
    const actionId = "action_id" in action ? action.action_id : undefined;
    const match = actionId?.match(/^task_(approve|reject)_(.+)$/);
    if (!match) return;
    const [, decision, taskId] = match;

    const teamId = (body as { team?: { id?: string } }).team?.id;
    const orgId = teamId ? await findOrgIdForSlackTeam(teamId) : null;
    if (!orgId) {
      await respond({ text: "This workspace isn't connected to a Chain of Command org." });
      return;
    }

    try {
      await resumeFromHuman(
        orgId,
        taskId,
        { type: decision === "approve" ? "APPROVE" : "REJECT", reasoning: `${decision === "approve" ? "Approved" : "Rejected"} via Slack` },
        emitter
      );
      await respond({ text: decision === "approve" ? "✅ Approved." : "❌ Rejected.", replace_original: true });
    } catch (err) {
      await respond({ text: `Could not process: ${(err as Error).message}` });
    }
  });

  app
    .start()
    .then(() => logger.info("Slack: connected (Socket Mode)"))
    .catch((err) => logger.error({ err }, "Slack: failed to start"));

  botApp = app;
  return app;
}

/** A task reaching AWAITING_HUMAN for a recruit with a linked Slack account gets DM'd — Approve/Reject buttons for a real decision, an informational note for a pending question (answering a question is web-app only). */
async function notifySlackIfAwaitingHuman(task: HydratedDocument<TaskDoc>): Promise<void> {
  if (task.status !== "AWAITING_HUMAN" || !task.currentAssignee) return;

  const orgId = task.orgId;
  const [recruit, integration] = await Promise.all([
    Recruit.findOne({ _id: task.currentAssignee, orgId }),
    Integration.findOne({ orgId, provider: "slack" }),
  ]);
  if (!recruit?.slackUserId || !integration) return;

  const botToken = decryptBotToken(integration);
  const openRes = await fetch("https://slack.com/api/conversations.open", {
    method: "POST",
    headers: { Authorization: `Bearer ${botToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ users: recruit.slackUserId }),
  });
  const openData = (await openRes.json()) as { ok: boolean; channel?: { id: string } };
  if (!openData.ok || !openData.channel) return;

  const payload = task.payload as { awaitingQuestion?: string } | undefined;
  const body = payload?.awaitingQuestion
    ? { text: `*${task.title}*\nAn agent is asking: "${payload.awaitingQuestion}"\nReply in the Chain of Command web app.` }
    : {
        text: `*${task.title}*\n${task.description}`,
        blocks: [
          { type: "section", text: { type: "mrkdwn", text: `*${task.title}*\n${task.description}` } },
          {
            type: "actions",
            elements: [
              { type: "button", text: { type: "plain_text", text: "Approve" }, style: "primary", action_id: `task_approve_${task._id.toString()}` },
              { type: "button", text: { type: "plain_text", text: "Reject" }, style: "danger", action_id: `task_reject_${task._id.toString()}` },
            ],
          },
        ],
      };

  await fetch("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: { Authorization: `Bearer ${botToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ channel: openData.channel.id, ...body }),
  }).catch((err) => logger.error({ err }, "Slack: failed to post DM"));
}

/** Wraps the existing socket emitter so a task reaching AWAITING_HUMAN also notifies Slack, without changing socket behavior. */
export function wrapEmitterWithSlack(base: OrchestratorEmitter): OrchestratorEmitter {
  return {
    async taskUpdated(task) {
      await base.taskUpdated(task);
      await notifySlackIfAwaitingHuman(task).catch((err) => logger.error({ err }, "Slack notify failed"));
    },
    async taskEvent(event) {
      await base.taskEvent(event);
    },
  };
}
