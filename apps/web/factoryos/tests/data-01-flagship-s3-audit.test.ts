import { describe, it, expect } from "vitest";
import { shouldSampleS3Audit } from "../core/compute/cas/S3ObjectVerifier";

describe("DATA-01: 100% S3 audit verification on flagship/paid tiers", () => {
  it("audits 100% of flagship and paid tier jobs regardless of jobId hash bucket", () => {
    for (let i = 0; i < 50; i++) {
      const jobId = `flagship-job-${i}`;
      expect(shouldSampleS3Audit(jobId, null, "flagship")).toBe(true);
      expect(shouldSampleS3Audit(jobId, null, "paid")).toBe(true);
      expect(shouldSampleS3Audit(jobId, null, "pro")).toBe(true);
    }
  });

  it("retains ~10% probabilistic sampling for free-tier jobs", () => {
    let sampled = 0;
    const total = 200;
    for (let i = 0; i < total; i++) {
      if (shouldSampleS3Audit(`free-job-${i}`, null, "free")) {
        sampled++;
      }
    }
    expect(sampled).toBeGreaterThan(0);
    expect(sampled).toBeLessThan(60);
  });
});
