/**
 * Framework-agnostic SSE lifecycle.
 *
 * Owns a single EventSource connection with:
 *  - a singleton guard (never two concurrent connections),
 *  - deterministic teardown (pagehide / beforeunload / explicit close),
 *  - bounded exponential backoff on transport error,
 *  - a fallback-to-polling escape hatch when the reconnect budget is exhausted.
 *
 * Everything external (the EventSource constructor, the window, timers) is
 * injectable so the module is pure and unit-testable in a node environment.
 */

export interface SSEEventSourceLike {
  close(): void;
  onopen?: ((ev?: unknown) => void) | null;
  onerror?: ((ev?: unknown) => void) | null;
  onmessage?: ((ev: { data: string }) => void) | null;
  addEventListener?: (type: string, listener: (ev: { data: string }) => void) => void;
  removeEventListener?: (type: string, listener: (ev: { data: string }) => void) => void;
  readyState?: number;
}

export interface SSEWindowLike {
  addEventListener(type: string, handler: () => void): void;
  removeEventListener(type: string, handler: () => void): void;
}

export interface SSETimers {
  setTimeout(handler: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface SSELifecycleOptions {
  createEventSource: () => SSEEventSourceLike;
  window?: SSEWindowLike | null;
  timers?: SSETimers;
  /** Named events to relay through onEvent. */
  eventTypes?: string[];
  /** Called for every named event type in eventTypes. */
  onEvent?: (type: string, data: string) => void;
  /** Called for the default (unnamed) message channel. */
  onMessage?: (data: string) => void;
  onOpen?: () => void;
  onError?: () => void;
  /** Max reconnect attempts before giving up and falling back to polling. */
  maxReconnectAttempts?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  onFallbackToPolling?: () => void;
}

export interface SSELifecycle {
  /** Idempotent. Creates the connection once; no-op while open or after close. */
  open(): void;
  /** Idempotent. Closes exactly once and removes lifecycle listeners. */
  close(): void;
  isOpen(): boolean;
  /** Number of reconnect attempts already spent (for diagnostics/tests). */
  reconnectAttempts(): number;
}

const DEFAULT_EVENT_TYPES = ["factory.state", "presence", "snapshot"];

function resolveWindow(injected?: SSEWindowLike | null): SSEWindowLike | null {
  if (injected !== undefined) return injected;
  if (typeof window !== "undefined") return window as unknown as SSEWindowLike;
  return null;
}

function resolveTimers(injected?: SSETimers): SSETimers {
  if (injected) return injected;
  return {
    setTimeout: (handler, ms) => setTimeout(handler, ms),
    clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  };
}

export function createSSELifecycle(options: SSELifecycleOptions): SSELifecycle {
  const win = resolveWindow(options.window);
  const timers = resolveTimers(options.timers);
  const eventTypes = options.eventTypes ?? DEFAULT_EVENT_TYPES;
  const maxAttempts = options.maxReconnectAttempts ?? 4;
  const baseBackoffMs = options.baseBackoffMs ?? 1000;
  const maxBackoffMs = options.maxBackoffMs ?? 8000;

  let source: SSEEventSourceLike | null = null;
  let reconnectTimer: unknown = null;
  let closed = false;
  let attempts = 0;
  let listenersBound = false;

  const handlePageHide = () => close();
  const handleBeforeUnload = () => close();

  function bindLifecycleListeners() {
    if (listenersBound || !win) return;
    win.addEventListener("pagehide", handlePageHide);
    win.addEventListener("beforeunload", handleBeforeUnload);
    listenersBound = true;
  }

  function unbindLifecycleListeners() {
    if (!listenersBound || !win) return;
    win.removeEventListener("pagehide", handlePageHide);
    win.removeEventListener("beforeunload", handleBeforeUnload);
    listenersBound = false;
  }

  function teardownSource() {
    if (source) {
      try {
        source.close();
      } catch {
        /* the socket is already gone */
      }
      source = null;
    }
  }

  function clearReconnectTimer() {
    if (reconnectTimer !== null) {
      timers.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }

  function connect() {
    if (closed || source) return; // singleton guard + no reconnect after close
    const es = options.createEventSource();
    source = es;

    es.onopen = () => {
      if (closed) return;
      options.onOpen?.();
    };

    es.onerror = () => {
      handleError();
    };

    if (es.onmessage !== undefined || options.onMessage) {
      es.onmessage = (ev) => {
        if (closed) return;
        options.onMessage?.(ev?.data ?? "");
      };
    }

    if (es.addEventListener) {
      for (const type of eventTypes) {
        es.addEventListener(type, (ev) => {
          if (closed) return;
          options.onEvent?.(type, ev?.data ?? "");
        });
      }
    }
  }

  function handleError() {
    if (closed) return;
    teardownSource();
    options.onError?.();

    if (attempts >= maxAttempts) {
      closed = true;
      clearReconnectTimer();
      unbindLifecycleListeners();
      options.onFallbackToPolling?.();
      return;
    }

    const delay = Math.min(maxBackoffMs, baseBackoffMs * 2 ** attempts);
    attempts += 1;
    reconnectTimer = timers.setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, delay);
  }

  function open() {
    if (closed || source) return;
    bindLifecycleListeners();
    connect();
  }

  function close() {
    if (closed) return;
    closed = true;
    clearReconnectTimer();
    teardownSource();
    unbindLifecycleListeners();
  }

  return {
    open,
    close,
    isOpen: () => source !== null && !closed,
    reconnectAttempts: () => attempts,
  };
}
