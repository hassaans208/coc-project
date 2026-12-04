import { beforeAll, describe, expect, it } from "vitest";
import { signSlackOAuthState, verifySlackOAuthState } from "./slackState.js";

beforeAll(() => {
  process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY ?? "test-encryption-key-not-real";
});

describe("slack OAuth state", () => {
  it("verifies a state it signed, for the same org", () => {
    const state = signSlackOAuthState("org_abc");
    expect(verifySlackOAuthState(state, "org_abc")).toBe(true);
  });

  it("rejects a state checked against a different org", () => {
    const state = signSlackOAuthState("org_abc");
    expect(verifySlackOAuthState(state, "org_other")).toBe(false);
  });

  it("rejects a tampered mac", () => {
    const state = signSlackOAuthState("org_abc");
    const tampered = state.slice(0, -2) + "00";
    expect(verifySlackOAuthState(tampered, "org_abc")).toBe(false);
  });

  it("rejects a malformed state", () => {
    expect(verifySlackOAuthState("not-a-valid-state", "org_abc")).toBe(false);
  });

  it("rejects a state with the org field swapped to match, but a mac signed for a different org", () => {
    const stateForOther = signSlackOAuthState("org_other");
    const [nonce, , mac] = stateForOther.split(".");
    const forged = `${nonce}.org_abc.${mac}`;
    expect(verifySlackOAuthState(forged, "org_abc")).toBe(false);
  });
});
