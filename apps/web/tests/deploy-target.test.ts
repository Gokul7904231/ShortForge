/**
 * Deploy-target detection decides the client transport: box1 streams, serverless
 * polls. The DOM attribute (server-injected) wins over the env fallback.
 */
import { describe, it, expect } from "vitest";
import { detectDeployTarget, supportsStreaming } from "../lib/sse/deploy-target";

describe("deploy target detection", () => {
  it("reads the server-injected DOM attribute first", () => {
    expect(
      detectDeployTarget({ documentElement: { dataset: { deployTarget: "serverless" } } }, {})
    ).toBe("serverless");
    expect(
      detectDeployTarget({ documentElement: { dataset: { deployTarget: "box1" } } }, {
        NEXT_PUBLIC_DEPLOY_TARGET: "serverless",
      })
    ).toBe("box1");
  });

  it("falls back to the public env var", () => {
    expect(detectDeployTarget(null, { NEXT_PUBLIC_DEPLOY_TARGET: "serverless" })).toBe("serverless");
    expect(detectDeployTarget(null, { NEXT_PUBLIC_DEPLOY_TARGET: "box1" })).toBe("box1");
  });

  it("defaults to box1 when nothing declares a target", () => {
    expect(detectDeployTarget(null, {})).toBe("box1");
  });

  it("only box1 supports streaming", () => {
    expect(supportsStreaming("box1")).toBe(true);
    expect(supportsStreaming("serverless")).toBe(false);
  });
});
