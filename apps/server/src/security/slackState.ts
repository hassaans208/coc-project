import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

function secret(): string {
  const key = process.env.ENCRYPTION_KEY;
  if (!key) throw new Error("ENCRYPTION_KEY is not set");
  return key;
}

function sign(payload: string): string {
  return createHmac("sha256", secret()).update(payload).digest("hex");
}

/** Signed, storage-free CSRF state for the Slack OAuth redirect — ties the callback back to the org that started it. */
export function signSlackOAuthState(orgId: string): string {
  const nonce = randomBytes(8).toString("hex");
  const payload = `${nonce}.${orgId}`;
  return `${payload}.${sign(payload)}`;
}

/**
 * Verifies the state was signed by us and hasn't been tampered with, and
 * returns the orgId embedded in it — or null if invalid. Slack's OAuth
 * callback is a plain cross-origin browser redirect with no Clerk session
 * available to check against (no shared cookie, no way to attach a Bearer
 * header to a navigation), so this signed state *is* the callback's entire
 * authentication: the orgId it returns is trusted because only our own
 * server, in an already-authenticated admin request, could have signed it.
 */
export function verifySlackOAuthState(state: string): string | null {
  const parts = state.split(".");
  if (parts.length !== 3) return null;
  const [nonce, orgId, mac] = parts;

  const expectedMac = sign(`${nonce}.${orgId}`);
  const macBuf = Buffer.from(mac, "hex");
  const expectedBuf = Buffer.from(expectedMac, "hex");
  if (macBuf.length !== expectedBuf.length) return null;
  return timingSafeEqual(macBuf, expectedBuf) ? orgId : null;
}
