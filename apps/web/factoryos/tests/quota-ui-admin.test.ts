import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { computeQuotaUiState } from "../../lib/quota-ui";

describe("computeQuotaUiState", () => {
  it("never locks out lowercase 'admin' when /api/user/quota serializes Infinity as null", () => {
    const state = computeQuotaUiState("admin", {
      completed: 0,
      limit: null as unknown as number,
      remaining: null as unknown as number,
      isUnlimited: true,
      isExceeded: false,
    });
    assert.equal(state.isBasicUser, false);
    assert.equal(state.isQuotaExceeded, false);
    assert.equal(state.showBasicQuotaBadge, false);
  });

  it("never locks out when quota.isUnlimited is true even if user role is undefined", () => {
    const state = computeQuotaUiState(undefined, {
      completed: 0,
      limit: null as unknown as number,
      remaining: null as unknown as number,
      isUnlimited: true,
      isExceeded: false,
    });
    assert.equal(state.isBasicUser, false);
    assert.equal(state.isQuotaExceeded, false);
    assert.equal(state.showBasicQuotaBadge, false);
  });

  it("shows badge and allows generation for BASIC user with remaining quota", () => {
    const state = computeQuotaUiState("user", {
      completed: 1,
      limit: 5,
      remaining: 4,
      isUnlimited: false,
      isExceeded: false,
    });
    assert.equal(state.isBasicUser, true);
    assert.equal(state.isQuotaExceeded, false);
    assert.equal(state.showBasicQuotaBadge, true);
  });

  it("marks exceeded for BASIC user with 0 remaining quota", () => {
    const state = computeQuotaUiState("USER", {
      completed: 5,
      limit: 5,
      remaining: 0,
      isUnlimited: false,
      isExceeded: true,
    });
    assert.equal(state.isBasicUser, true);
    assert.equal(state.isQuotaExceeded, true);
    assert.equal(state.showBasicQuotaBadge, true);
  });
});
