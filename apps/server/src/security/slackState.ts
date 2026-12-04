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

/** True only if the state was signed by us, for this exact orgId, and hasn't been tampered with. */
export function verifySlackOAuthState(state: string, expectedOrgId: string): boolean {
  const parts = state.split(".");
  if (parts.length !== 3) return false;
  const [nonce, orgId, mac] = parts;
  if (orgId !== expectedOrgId) return false;

  const expectedMac = sign(`${nonce}.${orgId}`);
  const macBuf = Buffer.from(mac, "hex");
  const expectedBuf = Buffer.from(expectedMac, "hex");
  if (macBuf.length !== expectedBuf.length) return false;
  return timingSafeEqual(macBuf, expectedBuf);
}
