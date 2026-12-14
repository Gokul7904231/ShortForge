/**
 * SSE lifecycle — deterministic close, no orphans, bounded backoff, singleton.
 *
 * Pure/injectable: no DOM required, runs in the node-env vitest harness.
 */
import { describe, it, expect, vi } from "vitest";
import {
  createSSELifecycle,
  type SSEEventSourceLike,
  type SSEWindowLike,
  type SSETimers,
} from "../lib/sse/lifecycle";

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
  const cleared: number[] = [];
  const timers: SSETimers = {
    setTimeout: (handler: () => void) => {
      const id = nextId++;
      scheduled.set(id, handler);
      return id;
    },
    clearTimeout: (handle: unknown) => {
      const id = handle as number;
      cleared.push(id);
      scheduled.delete(id);
    },
  };
  return {
    timers,
    cleared,
    pending: () => scheduled.size,
    fireLast() {
      const entries = [...scheduled.entries()];
      if (entries.length === 0) return;
      const [id, handler] = entries[entries.length - 1];
      scheduled.delete(id);
      handler();
    },
  };
}

function fakeEventSource() {
  const closers = { count: 0 };
  const source: SSEEventSourceLike = {
    onopen: null,
    onerror: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    close: () => {
      closers.count += 1;
    },
  };
  return { source, closers };
}

describe("SSE lifecycle", () => {
  it("closes the EventSource exactly once on pagehide", () => {
    const win = new FakeWindow();
    const { source, closers } = fakeEventSource();
    const lifecycle = createSSELifecycle({
      createEventSource: () => source,
      window: win,
      timers: fakeTimers().timers,
    });

    lifecycle.open();
    expect(closers.count).toBe(0);

    win.fire("pagehide");
    expect(closers.count).toBe(1);

    // second lifecycle signal must not double-close
    win.fire("beforeunload");
    expect(closers.count).toBe(1);
  });

  it("closes exactly once on beforeunload as well", () => {
    const win = new FakeWindow();
    const { source, closers } = fakeEventSource();
    const lifecycle = createSSELifecycle({
      createEventSource: () => source,
      window: win,
      timers: fakeTimers().timers,
    });
    lifecycle.open();
    win.fire("beforeunload");
    expect(closers.count).toBe(1);
    win.fire("pagehide");
    expect(closers.count).toBe(1);
  });

  it("closes exactly once on explicit close (unmount)", () => {
    const win = new FakeWindow();
    const { source, closers } = fakeEventSource();
    const lifecycle = createSSELifecycle({
      createEventSource: () => source,
      window: win,
      timers: fakeTimers().timers,
    });
    lifecycle.open();
    lifecycle.close();
    lifecycle.close();
    expect(closers.count).toBe(1);
  });

  it("removes window lifecycle listeners when closed", () => {
    const win = new FakeWindow();
    const { source } = fakeEventSource();
    const lifecycle = createSSELifecycle({
      createEventSource: () => source,
      window: win,
      timers: fakeTimers().timers,
    });
    lifecycle.open();
    expect(win.count("pagehide")).toBe(1);
    expect(win.count("beforeunload")).toBe(1);
    lifecycle.close();
    expect(win.count("pagehide")).toBe(0);
    expect(win.count("beforeunload")).toBe(0);
  });

  it("clears a pending reconnect timer on close and never reconnects", () => {
    const win = new FakeWindow();
    const created: SSEEventSourceLike[] = [];
    const ft = fakeTimers();
    const lifecycle = createSSELifecycle({
      createEventSource: () => {
        const { source } = fakeEventSource();
        created.push(source);
        return source;
      },
      window: win,
      timers: ft.timers,
    });

    lifecycle.open();
    expect(created).toHaveLength(1);

    // simulate transport error -> schedules a reconnect
    created[0].onerror?.({});
    expect(ft.pending()).toBe(1);

    lifecycle.close();
    expect(ft.cleared.length).toBeGreaterThanOrEqual(1);

    // firing the (cleared) timer handler after close must not open a new source
    ft.fireLast();
    expect(created).toHaveLength(1);
  });

  it("does not create a new connection after close", () => {
    const win = new FakeWindow();
    let creates = 0;
    const lifecycle = createSSELifecycle({
      createEventSource: () => {
        creates += 1;
        return fakeEventSource().source;
      },
      window: win,
      timers: fakeTimers().timers,
    });
    lifecycle.open();
    lifecycle.close();
    lifecycle.open();
    win.fire("pagehide");
    expect(creates).toBe(1);
  });

  it("singleton guard prevents double-connect", () => {
    const win = new FakeWindow();
    let creates = 0;
    const lifecycle = createSSELifecycle({
      createEventSource: () => {
        creates += 1;
        return fakeEventSource().source;
      },
      window: win,
      timers: fakeTimers().timers,
    });
    lifecycle.open();
    lifecycle.open();
    lifecycle.open();
    expect(creates).toBe(1);
    expect(win.count("pagehide")).toBe(1);
  });

  it("applies bounded exponential backoff 1s -> 2s -> 4s -> 8s then falls back", () => {
    const win = new FakeWindow();
    const created: SSEEventSourceLike[] = [];
    const delays: number[] = [];
    let nextId = 1;
    const scheduled = new Map<number, { handler: () => void; ms: number }>();
    const timers: SSETimers = {
      setTimeout: (handler: () => void, ms: number) => {
        const id = nextId++;
        scheduled.set(id, { handler, ms });
        delays.push(ms);
        return id;
      },
      clearTimeout: (handle: unknown) => {
        scheduled.delete(handle as number);
      },
    };
    const fallback = vi.fn();

    const lifecycle = createSSELifecycle({
      createEventSource: () => {
        const { source } = fakeEventSource();
        created.push(source);
        return source;
      },
      window: win,
      timers,
      maxReconnectAttempts: 4,
      baseBackoffMs: 1000,
      maxBackoffMs: 8000,
      onFallbackToPolling: fallback,
    });

    lifecycle.open();
    const fire = () => {
      const entry = [...scheduled.values()].pop();
      scheduled.clear();
      entry?.handler();
    };

    for (let i = 0; i < 4; i++) {
      created[created.length - 1].onerror?.({});
      fire();
    }
    // 4 reconnects scheduled with capped doubling
    expect(delays).toEqual([1000, 2000, 4000, 8000]);

    // one more error exhausts the budget -> fall back to polling, no new source
    const before = created.length;
    created[created.length - 1].onerror?.({});
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(created.length).toBe(before);
  });

  it("dispatches named events and the default message to handlers", () => {
    const win = new FakeWindow();
    const listeners = new Map<string, (ev: { data: string }) => void>();
    const source: SSEEventSourceLike = {
      onopen: null,
      onerror: null,
      onmessage: null,
      addEventListener: (type, listener) => listeners.set(type, listener),
      removeEventListener: (type) => listeners.delete(type),
      close: () => {},
    };
    const events: Array<[string, string]> = [];
    const messages: string[] = [];
    const lifecycle = createSSELifecycle({
      createEventSource: () => source,
      window: win,
      timers: fakeTimers().timers,
      eventTypes: ["presence", "snapshot"],
      onEvent: (type, data) => events.push([type, data]),
      onMessage: (data) => messages.push(data),
    });
    lifecycle.open();
    listeners.get("presence")?.({ data: "p1" });
    listeners.get("snapshot")?.({ data: "s1" });
    source.onmessage?.({ data: "m1" });
    expect(events).toEqual([
      ["presence", "p1"],
      ["snapshot", "s1"],
    ]);
    expect(messages).toEqual(["m1"]);
  });
});
