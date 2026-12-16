/**
 * Self-check: the exact call the Overseer Floor 01 executor makes.
 * Run: npx tsx scripts/verify-floor01-wiring.ts
 */
import { Floor01RuntimeAdapter } from "../factoryos/core/bridge/Floor01RuntimeAdapter";

async function main() {
  const url = process.env.FLOOR01_SERVICE_URL;
  console.log("FLOOR01_SERVICE_URL =", url || "<unset>");
  const adapter = new Floor01RuntimeAdapter();
  const payload = await adapter.execute({
    request_id: `wiring_check_${Date.now()}`,
    topic_query: "India Geography & Culture Quiz",
    target_audience: "general_learners",
    platform: "youtube_shorts",
    content_format: "quiz_short",
    learning_level: "beginner",
    constraints: {},
    research_context: {
      passport_id: "wiring_check_passport",
      mission_id: "wiring_check",
      integrity_verified: true,
      question: "India geography facts",
      confidence: 0.9,
      source_count: 2,
      verified_claim_count: 2,
      unresolved_issue_count: 0,
      freshness: "any",
      key_findings: ["India has 28 states"],
      recommended_hook: "Did you know?",
      hook_archetype: "curiosity",
      evidence: [],
    },
  });
  console.log("floor_id       =", payload.floor_id);
  console.log("handoff_status =", payload.handoff_status);
  console.log("plan_id        =", payload.plan_id);
  if (payload.floor_id !== "floor01_strategy" || payload.handoff_status !== "VALIDATED") {
    throw new Error("F01 wiring check failed: adapter did not return a VALIDATED floor01_strategy handoff");
  }
  console.log("OK: Floor 01 is wired and returning VALIDATED handoffs.");
}

main().catch((err) => {
  console.error("FAIL:", err?.message || err);
  process.exit(1);
});
