import { Router } from "express";
import { z } from "zod";
import { linkRecruit, requireAdmin, requireApiAuth, requireOrg } from "../auth/middleware.js";
import { Integration, type IntegrationDoc } from "../models/index.js";
import { decryptSecret, encryptSecret } from "../security/crypto.js";
import { signSlackOAuthState, verifySlackOAuthState } from "../security/slackState.js";

function decryptBotToken(integration: Pick<IntegrationDoc, "encryptedBotToken" | "iv" | "authTag">): string {
  return decryptSecret({ encryptedKey: integration.encryptedBotToken, iv: integration.iv, authTag: integration.authTag });
}

const SLACK_BOT_SCOPES = ["chat:write", "commands", "im:history", "im:write", "users:read", "users:read.email"].join(",");

function redirectUri(): string {
  const port = process.env.PORT ? Number(process.env.PORT) : 4000;
  return process.env.SLACK_OAUTH_REDIRECT_URI ?? `http://localhost:${port}/api/integrations/slack/callback`;
}

function adminUiUrl(path: string): string {
  const origin = process.env.CLIENT_ORIGIN ?? "http://localhost:5173";
  return `${origin}${path}`;
}

export function integrationsRouter(): Router {
  const router = Router();
  router.use(requireApiAuth, requireOrg, linkRecruit, requireAdmin);

  router.get("/slack/status", async (req, res, next) => {
    try {
      const integration = await Integration.findOne({ orgId: req.orgId, provider: "slack" });
      if (!integration) {
        res.json({ connected: false });
        return;
      }
      res.json({ connected: true, teamName: integration.teamName, defaultChannelId: integration.defaultChannelId ?? null });
    } catch (err) {
      next(err);
    }
  });

  router.get("/slack/install", (req, res) => {
    const state = signSlackOAuthState(req.orgId!);
    const url = new URL("https://slack.com/oauth/v2/authorize");
    url.searchParams.set("client_id", process.env.SLACK_CLIENT_ID!);
    url.searchParams.set("scope", SLACK_BOT_SCOPES);
    url.searchParams.set("redirect_uri", redirectUri());
    url.searchParams.set("state", state);
    res.redirect(url.toString());
  });

  router.get("/slack/callback", async (req, res, next) => {
    try {
      const code = req.query.code as string | undefined;
      const state = req.query.state as string | undefined;
      if (!code || !state || !verifySlackOAuthState(state, req.orgId!)) {
        res.status(400).send("Invalid or expired Slack install request. Please try connecting again from the Integrations page.");
        return;
      }

      const tokenRes = await fetch("https://slack.com/api/oauth.v2.access", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: process.env.SLACK_CLIENT_ID!,
          client_secret: process.env.SLACK_CLIENT_SECRET!,
          code,
          redirect_uri: redirectUri(),
        }),
      });
      const tokenData = (await tokenRes.json()) as {
        ok: boolean;
        error?: string;
        access_token?: string;
        bot_user_id?: string;
        team?: { id: string; name: string };
      };

      if (!tokenData.ok || !tokenData.access_token || !tokenData.team) {
        res.status(400).send(`Slack install failed: ${tokenData.error ?? "unknown error"}`);
        return;
      }

      const encrypted = encryptSecret(tokenData.access_token);
      await Integration.findOneAndUpdate(
        { orgId: req.orgId, provider: "slack" },
        {
          orgId: req.orgId,
          provider: "slack",
          teamId: tokenData.team.id,
          teamName: tokenData.team.name,
          botUserId: tokenData.bot_user_id,
          encryptedBotToken: encrypted.encryptedKey,
          iv: encrypted.iv,
          authTag: encrypted.authTag,
          connectedBy: req.recruit!._id,
        },
        { upsert: true, setDefaultsOnInsert: true }
      );

      res.redirect(adminUiUrl("/admin/integrations"));
    } catch (err) {
      next(err);
    }
  });

  router.post("/slack/disconnect", async (req, res, next) => {
    try {
      const integration = await Integration.findOne({ orgId: req.orgId, provider: "slack" });
      if (!integration) {
        res.status(404).json({ error: "Slack is not connected" });
        return;
      }

      const botToken = decryptBotToken(integration);
      await fetch("https://slack.com/api/auth.revoke", {
        method: "POST",
        headers: { Authorization: `Bearer ${botToken}`, "Content-Type": "application/x-www-form-urlencoded" },
      }).catch(() => {});

      await Integration.deleteOne({ orgId: req.orgId, provider: "slack" });
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  router.get("/slack/channels", async (req, res, next) => {
    try {
      const integration = await Integration.findOne({ orgId: req.orgId, provider: "slack" });
      if (!integration) {
        res.status(404).json({ error: "Slack is not connected" });
        return;
      }
      const botToken = decryptBotToken(integration);
      const listRes = await fetch("https://slack.com/api/conversations.list?types=public_channel,private_channel&limit=200", {
        headers: { Authorization: `Bearer ${botToken}` },
      });
      const listData = (await listRes.json()) as { ok: boolean; error?: string; channels?: { id: string; name: string }[] };
      if (!listData.ok) {
        res.status(502).json({ error: `Slack API error: ${listData.error}` });
        return;
      }
      res.json(listData.channels ?? []);
    } catch (err) {
      next(err);
    }
  });

  const defaultChannelSchema = z.object({ channelId: z.string().min(1) });

  router.patch("/slack/default-channel", async (req, res, next) => {
    try {
      const body = defaultChannelSchema.parse(req.body);
      const integration = await Integration.findOneAndUpdate(
        { orgId: req.orgId, provider: "slack" },
        { defaultChannelId: body.channelId },
        { new: true }
      );
      if (!integration) {
        res.status(404).json({ error: "Slack is not connected" });
        return;
      }
      res.json({ defaultChannelId: integration.defaultChannelId });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
