/**
 * The one shared OS stream.
 *
 * Every consumer that needs factory telemetry or overseer presence subscribes
 * here. There is exactly ONE transport per page:
 *   - box1 (long-lived): a single EventSource to /api/factory-state/sse that
 *     multiplexes `factory.state` (default message) and `presence`/`snapshot`
 *     named events.
 *   - serverless (Vercel): no stream at all — a bounded poll of
 *     /api/factory-state, paused while the tab is hidden.
 *
 * The connection is reference-counted: it opens on the first subscriber and
 * closes when the last one leaves. Closing is also driven by the lifecycle
 * helper on pagehide / beforeunload, so navigation and reload never orphan it.
 *
 * All externals are injectable so the module is unit-testable in a node env.
 */
import {
  createSSELifecycle,
  type SSELifecycle,
  type SSEEventSourceLike,
  type SSEWindowLike,
  type SSETimers,
} from "./lifecycle";
import { detectDeployTarget, type DeployTarget } from "./deploy-target";

export interface OsStreamHandlers {
  onFactoryState?: (aggregate: any) => void;
  onPresence?: (envelope: any) => void;
  onOpen?: () => void;
  onError?: () => void;
}

export interface OsStreamDeps {
  createEventSource: (url: string) => SSEEventSourceLike;
  fetchImpl: (url: string) => Promise<{ ok: boolean; json: () => Promise<any> }>;
  window?: SSEWindowLike | null;
  timers?: SSETimers;
  target: DeployTarget;
  endpoints?: { factoryState?: string; factoryStateStream?: string };
  pollIntervalMs?: number;
  isHidden?: () => boolean;
}

export interface OsStream {
  subscribe(handlers: OsStreamHandlers): () => void;
  subscriberCount(): number;
  isStreaming(): boolean;
}

const DEFAULT_FACTORY_ENDPOINT = "/api/factory-state";
const DEFAULT_STREAM_ENDPOINT = "/api/factory-state/sse";

export function createOsStream(deps: OsStreamDeps): OsStream {
  const factoryEndpoint = deps.endpoints?.factoryState ?? DEFAULT_FACTORY_ENDPOINT;
  const streamEndpoint = deps.endpoints?.factoryStateStream ?? DEFAULT_STREAM_ENDPOINT;
  const pollIntervalMs = deps.pollIntervalMs ?? 5000;
  const isHidden = deps.isHidden ?? (() => typeof document !== "undefined" && document.hidden);

  const handlers = new Set<OsStreamHandlers>();
  let lifecycle: SSELifecycle | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let lastPresenceSequence = 0;
  let started = false;
  let streaming = false;

  const parse = (raw: string): any => {
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  };

  function startPolling() {
    streaming = false;
    if (pollTimer) return;
    const tick = () => {
      if (isHidden()) return;
      deps
        .fetchImpl(factoryEndpoint)
        .then((res) => (res.ok ? res.json() : null))
        .then((json) => {
          if (json && json.success !== false) handlers.forEach((h) => h.onFactoryState?.(json));
        })
        .catch(() => handlers.forEach((h) => h.onError?.()));
    };
    tick();
    pollTimer = setInterval(tick, pollIntervalMs);
  }

  function stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function startStreaming() {
    streaming = true;
    if (lifecycle) {
      lifecycle.open();
      return;
    }
    lifecycle = createSSELifecycle({
      createEventSource: () =>
        deps.createEventSource(
          lastPresenceSequence > 0 ? `${streamEndpoint}?lastEventId=${lastPresenceSequence}` : streamEndpoint
        ),
      window: deps.window,
      timers: deps.timers,
      eventTypes: ["presence", "snapshot"],
      onOpen: () => handlers.forEach((h) => h.onOpen?.()),
      onError: () => handlers.forEach((h) => h.onError?.()),
      onFallbackToPolling: startPolling,
      onMessage: (raw) => {
        const aggregate = parse(raw);
        if (aggregate) handlers.forEach((h) => h.onFactoryState?.(aggregate));
      },
      onEvent: (_type, raw) => {
        const envelope = parse(raw);
        if (!envelope) return;
        if (typeof envelope.sequence === "number" && envelope.sequence > lastPresenceSequence) {
          lastPresenceSequence = envelope.sequence;
        }
        handlers.forEach((h) => h.onPresence?.(envelope));
      },
    });
    lifecycle.open();
  }

  function start() {
    if (started) return;
    started = true;
    if (deps.target === "serverless") startPolling();
    else startStreaming();
  }

  function stop() {
    started = false;
    streaming = false;
    stopPolling();
    if (lifecycle) {
      lifecycle.close();
      lifecycle = null;
    }
  }

  return {
    subscribe(handlersIn: OsStreamHandlers) {
      handlers.add(handlersIn);
      start();
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        handlers.delete(handlersIn);
        if (handlers.size === 0) stop();
      };
    },
    subscriberCount: () => handlers.size,
    isStreaming: () => streaming,
  };
}

let defaultStream: OsStream | null = null;

function getDefaultStream(): OsStream {
  if (!defaultStream) {
    defaultStream = createOsStream({
      createEventSource: (url) => new EventSource(url) as unknown as SSEEventSourceLike,
      fetchImpl: (url) => fetch(url),
      window: typeof window !== "undefined" ? (window as unknown as SSEWindowLike) : null,
      target: detectDeployTarget(),
    });
  }
  return defaultStream;
}

/** Subscribe to the shared OS stream. Returns an unsubscribe callback. */
export function subscribeOsStream(handlers: OsStreamHandlers): () => void {
  return getDefaultStream().subscribe(handlers);
}
