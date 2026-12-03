import { beforeAll, describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret } from "./crypto.js";

beforeAll(() => {
  process.env.ENCRYPTION_KEY = "test-encryption-key-for-vitest";
});

describe("crypto", () => {
  it("round-trips a secret", () => {
    const plaintext = "sk-ant-abc123xyz789";
    const encrypted = encryptSecret(plaintext);

    expect(encrypted.last4).toBe("z789");

    const decrypted = decryptSecret(encrypted);
    expect(decrypted).toBe(plaintext);
  });

  it("fails to decrypt when authTag is tampered", () => {
    const encrypted = encryptSecret("some-secret-key");
    const tampered = {
      ...encrypted,
      authTag: encrypted.authTag.slice(0, -2) + (encrypted.authTag.endsWith("00") ? "ff" : "00"),
    };

    expect(() => decryptSecret(tampered)).toThrow();
  });

  it("fails to decrypt when ciphertext is tampered", () => {
    const encrypted = encryptSecret("another-secret-key");
    const flippedByte = (parseInt(encrypted.encryptedKey.slice(0, 2), 16) ^ 0xff)
      .toString(16)
      .padStart(2, "0");
    const tampered = {
      ...encrypted,
      encryptedKey: flippedByte + encrypted.encryptedKey.slice(2),
    };

    expect(() => decryptSecret(tampered)).toThrow();
  });
});
