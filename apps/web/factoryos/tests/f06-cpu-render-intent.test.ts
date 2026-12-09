import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

describe("F06 RenderIntent CPU worker eligibility", () => {
  it("does not hardcode hardwareAccel: true in OverseerControlPlane default renderIntent", () => {
    const filePath = path.resolve(
      process.cwd(),
      "factoryos/core/overseer/OverseerControlPlane.ts",
    );
    const src = fs.readFileSync(filePath, "utf8");
    expect(src).not.toContain("constraints: { hardwareAccel: true }");
    expect(src).toContain("hardwareAccel: Boolean(scope.gpuRequired)");
  });
});
