import { Router } from "express";
import { z } from "zod";
import { linkRecruit, requireAdmin, requireApiAuth, requireOrg } from "../auth/middleware.js";
import { Integration, Recruit, type IntegrationDoc } from "../models/index.js";
import { decryptSecret, encryptSecret } from "../security/crypto.js";
import { signSlackOAuthState, verifySlackOAuthState } from "../security/slackState.js";

function decryptBotToken(integration: Pick<IntegrationDoc, "encryptedBotToken" | "iv" | "authTag">): string {
  return decryptSecret({ encryptedKey: integration.encryptedBotToken, iv: integration.iv, authTag: integration.authTag });
}

const SLACK_BOT_SCOPES = [
  "chat:write",
  "commands",
  "im:history",
  "im:write",
  "users:read",
  "users:read.email",
  "channels:read",
  "groups:read",
].join(",");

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

  // Unauthenticated by necessity: Slack's OAuth redirect is a plain
  // cross-origin browser navigation (client on :5173, server on :4000 in
  // dev) with no Clerk session cookie shared between them and no way to
  // attach a Bearer header to a navigation. The signed `state` — minted
  // only by an already-authenticated admin hitting /slack/install-url
  // below — is this route's entire authentication, not an afterthought on
  // top of a normal auth check.
  router.get("/slack/callback", async (req, res, next) => {
    try {
      const code = req.query.code as string | undefined;
      const state = req.query.state as string | undefined;
      const orgId = state ? verifySlackOAuthState(state) : null;
      if (!code || !orgId) {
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
        authed_user?: { id?: string };
        team?: { id: string; name: string };
      };

      if (!tokenData.ok || !tokenData.access_token || !tokenData.team) {
        res.status(400).send(`Slack install failed: ${tokenData.error ?? "unknown error"}`);
        return;
      }

      // The installing admin's own Recruit, by matching their Slack user id's
      // email back to this org — best-effort (connectedBy is informational),
      // falls back to any recruit in the org rather than failing the install.
      let connectedBy = await Recruit.findOne({ orgId });
      if (tokenData.authed_user?.id) {
        const infoRes = await fetch(`https://slack.com/api/users.info?user=${tokenData.authed_user.id}`, {
          headers: { Authorization: `Bearer ${tokenData.access_token}` },
        });
        const info = (await infoRes.json()) as { ok: boolean; user?: { profile?: { email?: string } } };
        const email = info.ok ? info.user?.profile?.email : undefined;
        if (email) {
          const byEmail = await Recruit.findOne({ orgId, email });
          if (byEmail) connectedBy = byEmail;
        }
      }
      if (!connectedBy) {
        res.status(400).send("No recruit exists in this org yet — seed the org before connecting Slack.");
        return;
      }

      const encrypted = encryptSecret(tokenData.access_token);
      await Integration.findOneAndUpdate(
        { orgId, provider: "slack" },
        {
          orgId,
          provider: "slack",
          teamId: tokenData.team.id,
          teamName: tokenData.team.name,
          botUserId: tokenData.bot_user_id,
          encryptedBotToken: encrypted.encryptedKey,
          iv: encrypted.iv,
          authTag: encrypted.authTag,
          connectedBy: connectedBy._id,
        },
        { upsert: true, setDefaultsOnInsert: true }
      );

      res.redirect(adminUiUrl("/admin/integrations"));
    } catch (err) {
      next(err);
    }
  });

  const authed = Router();
  authed.use(requireApiAuth, requireOrg, linkRecruit, requireAdmin);

  authed.get("/slack/status", async (req, res, next) => {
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

  authed.get("/slack/install-url", (req, res) => {
    const state = signSlackOAuthState(req.orgId!);
    const url = new URL("https://slack.com/oauth/v2/authorize");
    url.searchParams.set("client_id", process.env.SLACK_CLIENT_ID!);
    url.searchParams.set("scope", SLACK_BOT_SCOPES);
    url.searchParams.set("redirect_uri", redirectUri());
    url.searchParams.set("state", state);
    res.json({ url: url.toString() });
  });

  authed.post("/slack/disconnect", async (req, res, next) => {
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

  authed.get("/slack/channels", async (req, res, next) => {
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

  authed.patch("/slack/default-channel", async (req, res, next) => {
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

  router.use(authed);

  return router;
}
