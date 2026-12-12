import { describe, it, expect, vi, beforeEach } from "vitest";

const { firestoreStore, mockDb } = vi.hoisted(() => {
  const store = new Map<string, Record<string, any>>();
  const makeDocRef = (id: string) => ({
    id,
    get: vi.fn(async () => ({
      exists: store.has(id),
      id,
      data: () => store.get(id),
    })),
    set: vi.fn(async (data: Record<string, any>, opts?: { merge?: boolean }) => {
      const prev = opts?.merge ? store.get(id) || {} : {};
      store.set(id, { ...prev, ...data });
    }),
  });
  return {
    firestoreStore: store,
    mockDb: {
      collection: vi.fn((_name: string) => ({
        doc: vi.fn((id: string) => makeDocRef(id)),
      })),
      runTransaction: vi.fn(async (fn: (tx: any) => Promise<any>) => {
        const tx = {
          get: vi.fn(async (ref: any) => ({
            exists: store.has(ref.id),
            id: ref.id,
            data: () => store.get(ref.id),
          })),
          set: vi.fn((ref: any, data: Record<string, any>, opts?: { merge?: boolean }) => {
            const prev = opts?.merge ? store.get(ref.id) || {} : {};
            store.set(ref.id, { ...prev, ...data });
          }),
        };
        return fn(tx);
      }),
    },
  };
});

vi.mock("../../lib/firebase-admin", () => ({
  db: mockDb,
}));

import { saveJobManifest, readJobManifest, getInMemoryJobs } from "../../lib/jobs-history";

describe("Firestore terminal status guard (BUG 2)", () => {
  beforeEach(() => {
    firestoreStore.clear();
    getInMemoryJobs().clear();
    vi.clearAllMocks();
  });

  it("does not synthesize status='queued' when saving a partial progress update for a remote job", async () => {
    const jobId = "job_remote_admitted";
    firestoreStore.set(jobId, { id: jobId, jobId, status: "processing", progress: 25 });

    await saveJobManifest(jobId, { progress: 50 } as any);

    const doc = firestoreStore.get(jobId);
    expect(doc?.status).toBe("processing");
    expect(doc?.progress).toBe(50);
  });

  it("refuses to overwrite terminal status='failed' with processing/queued/progress updates", async () => {
    const jobId = "job_terminal_failed";
    firestoreStore.set(jobId, { id: jobId, jobId, status: "processing", progress: 88 });

    await saveJobManifest(jobId, {
      status: "failed",
      error: "Autonomous DAG execution finished with status: FAILED — task_f06_rendering",
    } as any);

    expect(firestoreStore.get(jobId)?.status).toBe("failed");

    // Late progress or status='processing' write must be rejected by the guard
    await saveJobManifest(jobId, { status: "processing", progress: 92 } as any);
    await saveJobManifest(jobId, { progress: 95 } as any);

    const finalDoc = firestoreStore.get(jobId);
    expect(finalDoc?.status).toBe("failed");
    expect(finalDoc?.progress).toBe(88);
    expect(finalDoc?.error).toContain("FAILED");
    expect((await readJobManifest(jobId))?.status).toBe("failed");
  });

  it("refuses to overwrite terminal status='completed' with processing or failed", async () => {
    const jobId = "job_terminal_completed";
    await saveJobManifest(jobId, { status: "completed", progress: 100 } as any);

    await saveJobManifest(jobId, { status: "processing", progress: 88 } as any);
    await saveJobManifest(jobId, { status: "failed", error: "late error" } as any);

    const finalDoc = firestoreStore.get(jobId);
    expect(finalDoc?.status).toBe("completed");
    expect(finalDoc?.progress).toBe(100);
    expect(finalDoc?.error).toBeUndefined();
  });
});
