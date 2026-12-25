import { describe, expect, it } from "vitest";
import { resolveLockedTemplatePath } from "../core/fabric/LockedTemplateRenderer";

describe("LockedTemplateRenderer", () => {
  it("resolves locked quiz_v2.html and editorial_v2.html templates", () => {
    const quizPath = resolveLockedTemplatePath("quiz");
    const editorialPath = resolveLockedTemplatePath("editorial");
    expect(quizPath.endsWith("quiz_v2.html")).toBe(true);
    expect(editorialPath.endsWith("editorial_v2.html")).toBe(true);
  });
});
