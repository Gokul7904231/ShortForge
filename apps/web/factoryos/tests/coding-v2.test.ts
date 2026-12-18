import { describe, it, expect } from "vitest";
import {
  buildCodingScript,
  normalizeCodeSnippet,
  normalizeLanguage,
  TERMINAL_MATTE_FALLBACK_URL,
} from "@/factoryos/core/overseer/coding-helpers";
import { resolveCanonicalV2Template } from "@/factoryos/core/fabric/RenderFabric";
import { EnginePolicyProfiles } from "@/factoryos/core/verification/youtube/creative/EnginePolicyProfiles";

describe("Coding & Technology (coding.explainer.v2) Engine Wiring", () => {
  it("normalizeCodeSnippet strips markdown fences and enforces <=10 lines and <=42 chars", () => {
    const raw = "```python\n" + Array.from({ length: 14 }, (_, i) => `line_${i}_with_some_extra_long_identifier_name_here`).join("\n") + "\n```";
    const cleaned = normalizeCodeSnippet(raw);
    const lines = cleaned.split("\n");
    expect(lines.length).toBeLessThanOrEqual(10);
    for (const l of lines) {
      expect(l.length).toBeLessThanOrEqual(42);
    }
    expect(cleaned).not.toContain("```");
  });

  it("buildCodingScript returns 4 structured beats with TERMINAL_MATTE fallback URL", () => {
    const script = buildCodingScript("Python Mutable Default Argument Trap");
    expect(script.language).toBe("PYTHON");
    expect(script.fileName).toBe("mutable_default.py");
    expect(script.beats).toHaveLength(4);
    expect(script.beats.map((b) => b.stateType)).toEqual(["BUG", "OUTPUT", "FIX", "PRO_TIP"]);
    expect(TERMINAL_MATTE_FALLBACK_URL).toBe("https://shortforge.gokul.software/terminal-matte.svg");
    expect(normalizeLanguage("ts")).toBe("TYPESCRIPT");
  });

  it("maps coding and coding-tech to coding.explainer.v2 and approves EnginePolicyProfiles", () => {
    const resolved = resolveCanonicalV2Template("coding");
    expect(resolved?.templateId).toBe("coding.explainer.v2");
    expect(resolved?.backend).toBe("html_chromium");
    const techResolved = resolveCanonicalV2Template("coding-tech");
    expect(techResolved?.templateId).toBe("coding.explainer.v2");
    const profile = EnginePolicyProfiles.getProfile("coding");
    expect(profile.engine).toBe("Coding");
  });
});
