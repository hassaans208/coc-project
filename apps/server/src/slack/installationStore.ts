import type { Installation, InstallationQuery, InstallationStore } from "@slack/bolt";
import mongoose from "mongoose";
import { decryptSecret, encryptSecret } from "../security/crypto.js";

/**
 * Bolt calls fetchInstallation keyed only by teamId, once per incoming
 * event — at that point we don't yet know which org the event belongs to;
 * discovering that IS the point of this lookup. It can't carry an orgId
 * the way every other query in this app does, so rather than adding an
 * orgId-less escape hatch to the shared orgScopePlugin, this goes through
 * the raw collection deliberately. The {provider, teamId} unique index on
 * Integration exists specifically to make this one global lookup safe.
 */
async function findRawIntegrationByTeamId(teamId: string) {
  return mongoose.connection.collection("integrations").findOne({ provider: "slack", teamId });
}

export const slackInstallationStore: InstallationStore = {
  // Not the primary write path — the OAuth callback in routes/integrations.ts
  // writes the org-scoped Integration directly, since it has req.orgId.
  // This exists only so Bolt has somewhere to go if it ever needs to persist
  // a refreshed token itself.
  async storeInstallation(installation) {
    if (!installation.team?.id || !installation.bot?.token) return;
    const encrypted = encryptSecret(installation.bot.token);
    await mongoose.connection
      .collection("integrations")
      .updateOne(
        { provider: "slack", teamId: installation.team.id },
        { $set: { encryptedBotToken: encrypted.encryptedKey, iv: encrypted.iv, authTag: encrypted.authTag, botUserId: installation.bot.userId } }
      );
  },

  async fetchInstallation(query: InstallationQuery<boolean>): Promise<Installation> {
    const teamId = query.teamId;
    if (!teamId) throw new Error("Missing teamId in Slack installation lookup");
    const raw = await findRawIntegrationByTeamId(teamId);
    if (!raw) throw new Error(`No Slack installation found for team ${teamId}`);

    const botToken = decryptSecret({ encryptedKey: raw.encryptedBotToken, iv: raw.iv, authTag: raw.authTag });
    return {
      team: { id: raw.teamId as string, name: raw.teamName as string },
      enterprise: undefined,
      user: { token: undefined, id: raw.botUserId as string, scopes: undefined },
      bot: { token: botToken, id: raw.botUserId as string, userId: raw.botUserId as string, scopes: [] },
    };
  },

  async deleteInstallation(query: InstallationQuery<boolean>) {
    if (!query.teamId) return;
    await mongoose.connection.collection("integrations").deleteOne({ provider: "slack", teamId: query.teamId });
  },
};

/** The only place outside the InstallationStore that needs teamId -> orgId, for scoping createTask/resumeFromHuman calls. */
export async function findOrgIdForSlackTeam(teamId: string): Promise<string | null> {
  const raw = await findRawIntegrationByTeamId(teamId);
  return (raw?.orgId as string | undefined) ?? null;
}
