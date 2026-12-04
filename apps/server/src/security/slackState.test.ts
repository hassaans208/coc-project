import { beforeAll, describe, expect, it } from "vitest";
import { signSlackOAuthState, verifySlackOAuthState } from "./slackState.js";

beforeAll(() => {
  process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY ?? "test-encryption-key-not-real";
});

describe("slack OAuth state", () => {
  it("returns the embedded orgId for a state it signed", () => {
    const state = signSlackOAuthState("org_abc");
    expect(verifySlackOAuthState(state)).toBe("org_abc");
  });

  it("rejects a tampered mac", () => {
    const state = signSlackOAuthState("org_abc");
    const tampered = state.slice(0, -2) + "00";
    expect(verifySlackOAuthState(tampered)).toBeNull();
  });

  it("rejects a malformed state", () => {
    expect(verifySlackOAuthState("not-a-valid-state")).toBeNull();
  });

  it("rejects a forged state with an org field swapped onto a mac signed for a different org", () => {
    const stateForOther = signSlackOAuthState("org_other");
    const [nonce, , mac] = stateForOther.split(".");
    const forged = `${nonce}.org_abc.${mac}`;
    expect(verifySlackOAuthState(forged)).toBeNull();
  });
});
