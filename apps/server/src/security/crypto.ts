import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const ALGO = "aes-256-gcm";
const IV_LENGTH = 12;

function deriveKey(): Buffer {
  const secret = process.env.ENCRYPTION_KEY;
  if (!secret) {
    throw new Error("ENCRYPTION_KEY is not set");
  }
  return createHash("sha256").update(secret).digest();
}

export interface EncryptedSecret {
  encryptedKey: string;
  iv: string;
  authTag: string;
  last4: string;
}

export function encryptSecret(plaintext: string): EncryptedSecret {
  const key = deriveKey();
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGO, key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    encryptedKey: ciphertext.toString("hex"),
    iv: iv.toString("hex"),
    authTag: authTag.toString("hex"),
    last4: plaintext.slice(-4),
  };
}

export function decryptSecret(secret: Omit<EncryptedSecret, "last4">): string {
  const key = deriveKey();
  const iv = Buffer.from(secret.iv, "hex");
  const authTag = Buffer.from(secret.authTag, "hex");
  const ciphertext = Buffer.from(secret.encryptedKey, "hex");

  const decipher = createDecipheriv(ALGO, key, iv);
  decipher.setAuthTag(authTag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return plaintext.toString("utf8");
}
