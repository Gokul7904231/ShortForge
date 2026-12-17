import { describe, expect, it } from "vitest";
import { KnowledgeStoreObservationAdapter } from "../core/intelligence/memory/KnowledgeStoreObservationAdapter";
import type { KnowledgeDocument } from "../core/intelligence/knowledge/OKFContracts";

function doc(id: string, lifecycle: "candidate" | "active"): KnowledgeDocument {
  return {
    frontmatter: {
      id,
      sf_id: id,
      type: "observation",
      title: "Observation: fact",
      status: "draft",
      sf_lifecycle: lifecycle,
      sf_memory_type: "OBSERVATION",
      sf_observation_scope: "SCOPE_A",
      scope_key: "SCOPE_A",
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
    } as any,
    content: "# Observation\n\nfact " + id,
  } as KnowledgeDocument;
}

class FakeStore {
  constructor(private readonly candidates: KnowledgeDocument[], private readonly active: KnowledgeDocument[]) {}
  list(filter?: { sf_lifecycle?: string }) {
    if (filter?.sf_lifecycle === "candidate") return this.candidates;
    if (filter?.sf_lifecycle === "active") return this.active;
    return [...this.candidates, ...this.active];
  }
  get() { return null; }
}

describe("KnowledgeStoreObservationAdapter.list", () => {
  it("dedupes by document id preserving first occurrence", () => {
    const adapter = new KnowledgeStoreObservationAdapter(
      new FakeStore([doc("a", "candidate"), doc("b", "candidate")], [doc("b", "active"), doc("c", "active")]) as any,
    );
    expect(adapter.list().map((o) => o.observationId)).toEqual(["a", "b", "c"]);
    expect(adapter.list("SCOPE_A").length).toBe(3);
    expect(adapter.list("OTHER").length).toBe(0);
  });

  it("handles a vault-sized store without quadratic blowup", () => {
    const size = 80_000;
    const candidates = Array.from({ length: size }, (_, i) => doc("c" + i, "candidate"));
    const active = Array.from({ length: size }, (_, i) => doc("a" + i, "active"));
    const adapter = new KnowledgeStoreObservationAdapter(new FakeStore(candidates, active) as any);
    const started = performance.now();
    expect(adapter.list("SCOPE_A")).toHaveLength(size * 2);
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});
