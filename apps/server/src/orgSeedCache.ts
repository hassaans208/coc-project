import { seedOrgDefaults } from "./orgSeed.js";
import { clerkClient } from "@clerk/express";

/**
 * In-process fast path: once an org is confirmed to have data, never hit the
 * database again to check for this server process's lifetime. The actual
 * correctness guarantee against double-seeding is the transaction + unique
 * index in orgSeed.ts — this Set exists purely to avoid a DB round trip on
 * every single request.
 */
const confirmedSeededOrgIds = new Set<string>();

export async function ensureOrgSeeded(orgId: string, triggeringUserId: string): Promise<void> {
  if (confirmedSeededOrgIds.has(orgId)) return;

  let cmoEmail = `admin+${orgId}@example.com`;
  try {
    const user = await clerkClient.users.getUser(triggeringUserId);
    const email = user.emailAddresses.find((e) => e.id === user.primaryEmailAddressId)?.emailAddress;
    if (email) cmoEmail = email;
  } catch {
    // fall through to the placeholder email — seeding should still succeed
  }

  await seedOrgDefaults(orgId, cmoEmail);
  confirmedSeededOrgIds.add(orgId);
}
