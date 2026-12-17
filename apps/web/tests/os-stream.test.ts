/**
 * Shared OS stream: exactly one transport, correct event routing, and a
 * polling (non-streaming) path on serverless hosts.
 *
 * Pure/injectable: fake EventSource, fake fetch, fake window/timers. Node env.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { createOsStream } from "../lib/sse/os-stream";
import type { SSEEventSourceLike, SSEWindowLike } from "../lib/sse/lifecycle";

class FakeWindow implements SSEWindowLike {
  private listeners = new Map<string, Set<() => void>>();
  addEventListener(type: string, handler: () => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(handler);
  }
  removeEventListener(type: string, handler: () => void) {
    this.listeners.get(type)?.delete(handler);
  }
  count(type: string) {
    return this.listeners.get(type)?.size ?? 0;
  }
  fire(type: string) {
    for (const h of [...(this.listeners.get(type) ?? [])]) h();
  }
}

function fakeTimers() {
  let nextId = 1;
  const scheduled = new Map<number, () => void>();
  return {
    setTimeout: (handler: () => void) => {
      const id = nextId++;
      scheduled.set(id, handler);
      return id;
    },
    clearTimeout: (handle: unknown) => {
      scheduled.delete(handle as number);
    },
  };
}

function makeFakeEventSource() {
  const listeners = new Map<string, (ev: { data: string }) => void>();
  const closer = { count: 0 };
  const source: SSEEventSourceLike = {
    onopen: null,
    onerror: null,
    onmessage: null,
    addEventListener: (t, l) => listeners.set(t, l),
    removeEventListener: (t) => listeners.delete(t),
    close: () => {
      closer.count += 1;
    },
  };
  return {
    source,
    closer,
    emitMessage: (data: string) => source.onmessage?.({ data }),
    emit: (type: string, data: string) => listeners.get(type)?.({ data }),
  };
}

const noopFetch = async () => ({ ok: true, json: async () => ({}) });

afterEach(() => {
  vi.useRealTimers();
});

describe("shared OS stream", () => {
  it("opens exactly one EventSource for many subscribers (box1)", () => {
    const created: ReturnType<typeof makeFakeEventSource>[] = [];
    const stream = createOsStream({
      createEventSource: () => {
        const es = makeFakeEventSource();
        created.push(es);
        return es.source;
      },
      fetchImpl: noopFetch,
      window: new FakeWindow(),
      timers: fakeTimers(),
      target: "box1",
    });

    const a = stream.subscribe({ onFactoryState: () => {} });
    const b = stream.subscribe({ onPresence: () => {} });
    const c = stream.subscribe({ onFactoryState: () => {} });

    expect(created).toHaveLength(1);
    expect(stream.subscriberCount()).toBe(3);
    expect(stream.isStreaming()).toBe(true);

    a();
    b();
    c();
  });

  it("routes default messages to onFactoryState and named events to onPresence", () => {
    const created: ReturnType<typeof makeFakeEventSource>[] = [];
    const stream = createOsStream({
      createEventSource: () => {
        const es = makeFakeEventSource();
        created.push(es);
        return es.source;
      },
      fetchImpl: noopFetch,
      window: new FakeWindow(),
      timers: fakeTimers(),
      target: "box1",
    });

    const factory: any[] = [];
    const presence: any[] = [];
    stream.subscribe({
      onFactoryState: (d) => factory.push(d),
      onPresence: (e) => presence.push(e),
    });

    const es = created[0];
    es.emitMessage(JSON.stringify({ success: true, cpu: 12 }));
    es.emit("presence", JSON.stringify({ sequence: 7, intent: "OBSERVING" }));
    es.emit("snapshot", JSON.stringify({ sequence: 8, intent: "IDLE" }));

    expect(factory).toEqual([{ success: true, cpu: 12 }]);
    expect(presence.map((p) => p.sequence)).toEqual([7, 8]);
  });

  it("closes the transport when the last subscriber leaves", () => {
    const created: ReturnType<typeof makeFakeEventSource>[] = [];
    const stream = createOsStream({
      createEventSource: () => {
        const es = makeFakeEventSource();
        created.push(es);
        return es.source;
      },
      fetchImpl: noopFetch,
      window: new FakeWindow(),
      timers: fakeTimers(),
      target: "box1",
    });

    const unsub = stream.subscribe({ onFactoryState: () => {} });
    unsub();
    expect(created[0].closer.count).toBe(1);
    expect(stream.subscriberCount()).toBe(0);
    expect(stream.isStreaming()).toBe(false);
  });

  it("never opens an EventSource on serverless hosts; polls instead", async () => {
    vi.useFakeTimers();
    const fetched: string[] = [];
    const stream = createOsStream({
      createEventSource: () => {
        throw new Error("EventSource must not be created on serverless");
      },
      fetchImpl: async (url) => {
        fetched.push(url);
        return { ok: true, json: async () => ({ success: true, n: fetched.length }) };
      },
      window: null,
      timers: fakeTimers(),
      target: "serverless",
      pollIntervalMs: 5000,
    });

    const got: any[] = [];
    stream.subscribe({ onFactoryState: (d) => got.push(d) });

    expect(stream.isStreaming()).toBe(false);

    await vi.advanceTimersByTimeAsync(0);
    expect(got.length).toBe(1);

    await vi.advanceTimersByTimeAsync(5000);
    expect(got.length).toBe(2);

    await vi.advanceTimersByTimeAsync(5000);
    expect(got.length).toBe(3);
    expect(fetched[0]).toBe("/api/factory-state");
  });

  it("pauses polling while the tab is hidden", async () => {
    vi.useFakeTimers();
    let hidden = true;
    const fetched: string[] = [];
    const stream = createOsStream({
      createEventSource: () => {
        throw new Error("no EventSource");
      },
      fetchImpl: async (url) => {
        fetched.push(url);
        return { ok: true, json: async () => ({ success: true }) };
      },
      window: null,
      timers: fakeTimers(),
      target: "serverless",
      pollIntervalMs: 5000,
      isHidden: () => hidden,
    });

    stream.subscribe({ onFactoryState: () => {} });
    await vi.advanceTimersByTimeAsync(15000);
    expect(fetched).toHaveLength(0);

    hidden = false;
    await vi.advanceTimersByTimeAsync(5000);
    expect(fetched.length).toBeGreaterThan(0);
  });
});
