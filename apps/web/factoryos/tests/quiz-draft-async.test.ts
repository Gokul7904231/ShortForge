import { describe, it, expect, vi, beforeEach } from "vitest";

const scriptAgentMock = vi.fn();

vi.mock("@/agents/script-agent", () => ({
  scriptAgent: (...args: unknown[]) => scriptAgentMock(...args),
}));

vi.mock("@/lib/auth/auth", () => ({
  verifySession: vi.fn().mockResolvedValue({ user: { uid: "u_test", role: "USER" } }),
}));

vi.mock("@/factoryos/core/treasury/TreasuryRuntime", () => ({
  getTreasuryRuntime: vi.fn().mockResolvedValue({}),
}));

vi.mock("@/factoryos/core/treasury/TreasuryQuotaAdmission", () => ({
  TreasuryQuotaAdmission: class {
    async getGenerationQuota() {
      return { isExceeded: false, totalUsed: 0, limit: 5 };
    }
  },
}));

vi.mock("@/lib/treasury-model-context", () => ({
  prepareTreasuryModelContext: vi.fn().mockResolvedValue({ context: { modelId: "gemini-2.5-flash" } }),
}));

describe("/api/quiz/draft async mode", () => {
  beforeEach(() => {
    scriptAgentMock.mockReset();
  });

  it("returns 202 with draftId immediately when async=true and resolves via GET polling", async () => {
    let resolveDraft!: (v: unknown) => void;
    scriptAgentMock.mockReturnValue(
      new Promise((resolve) => {
        resolveDraft = resolve;
      })
    );

    const route = await import("@/app/api/quiz/draft/route");
    expect(typeof (route as Record<string, unknown>).GET).toBe("function");

    const postReq = new Request("http://localhost/api/quiz/draft", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        async: true,
        engineId: "quiz",
        quizMode: "custom",
        customQuiz: { mode: "single", topics: ["5 amazing facts about neutron stars"], totalQuestions: 6 },
      }),
    });

    const postRes = await route.POST(postReq);
    expect(postRes.status).toBe(202);
    const postJson = await postRes.json();
    expect(postJson.status).toBe("pending");
    expect(typeof postJson.draftId).toBe("string");
    expect(postJson.draftId.length).toBeGreaterThan(5);

    const getPendingRes = await (route as { GET: (r: Request) => Promise<Response> }).GET(
      new Request(`http://localhost/api/quiz/draft?draftId=${encodeURIComponent(postJson.draftId)}`)
    );
    expect(getPendingRes.status).toBe(200);
    const pendingJson = await getPendingRes.json();
    expect(pendingJson.status).toBe("pending");

    resolveDraft({
      title: "Neutron Star Quiz",
      hook: "Can you ace all 6?",
      description: "Test your neutron star knowledge",
      hashtags: ["#shorts", "#quiz"],
      questions: [
        {
          question: "How dense is a neutron star?",
          options: ["A sugar cube weighs a billion tons", "Like water", "Like air", "Like iron"],
          answer: "A sugar cube weighs a billion tons",
          explanation: "Extreme gravity crushes protons and electrons into neutrons.",
        },
      ],
    });

    await new Promise((r) => setTimeout(r, 20));

    const getDoneRes = await (route as { GET: (r: Request) => Promise<Response> }).GET(
      new Request(`http://localhost/api/quiz/draft?draftId=${encodeURIComponent(postJson.draftId)}`)
    );
    expect(getDoneRes.status).toBe(200);
    const doneJson = await getDoneRes.json();
    expect(doneJson.status).toBe("completed");
    expect(doneJson.draft.title).toBe("Neutron Star Quiz");
    expect(doneJson.draft.questions).toHaveLength(1);
  });

  it("returns 404 when polling an unknown draftId", async () => {
    const route = await import("@/app/api/quiz/draft/route");
    const getUnknown = await (route as { GET: (r: Request) => Promise<Response> }).GET(
      new Request("http://localhost/api/quiz/draft?draftId=does-not-exist")
    );
    expect(getUnknown.status).toBe(404);
  });
});
