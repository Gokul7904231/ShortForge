/**
 * Deterministic telemetry redaction.
 *
 * Runs before persistence, before returning API payloads, and before UI render.
 * Pure and idempotent: the same input always produces the same redacted output.
 */

export const TELEMETRY_REDACTED = "[REDACTED]";
export const TELEMETRY_REDACTED_DB_URI = "[REDACTED_DB_URI]";

const SENSITIVE_KEY_RE =
  /(authorization|cookie|password|passwd|secret|token|api[_-]?key|private[_-]?key|connection[_-]?string|mongo(?:db)?[_-]?(?:uri|url)|database[_-]?url|dsn)/i;

const TOKEN_PATTERNS: Array<{ pattern: RegExp; replacement: string }> = [
  { pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/gi, replacement: `Bearer ${TELEMETRY_REDACTED}` },
  { pattern: /\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\b/g, replacement: TELEMETRY_REDACTED },
  { pattern: /\b(?:mongodb(?:\+srv)?|postgres(?:ql)?|mysql|mariadb|redis(?:s)?|amqp(?:s)?|mssql|sqlserver):\/\/[^\s"'<>]+/gi, replacement: TELEMETRY_REDACTED_DB_URI },
  { pattern: /\b(?:sk|rk)-(?:live-|test-|proj-)?[A-Za-z0-9_-]{12,}\b/g, replacement: TELEMETRY_REDACTED },
  { pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{12,}\b|\bgithub_pat_[A-Za-z0-9_]{12,}\b/g, replacement: TELEMETRY_REDACTED },
  { pattern: /\bAIza[0-9A-Za-z_-]{16,}\b/g, replacement: TELEMETRY_REDACTED },
  { pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, replacement: TELEMETRY_REDACTED },
  { pattern: /\bxox[baprs]-[A-Za-z0-9-]{8,}\b/g, replacement: TELEMETRY_REDACTED },
  { pattern: /([?&](?:api[_-]?key|key|token|access[_-]?token|secret|password|sig|signature)=)[^&#\s]+/gi, replacement: `$1${TELEMETRY_REDACTED}` },
  {
    pattern: /\b(api[_-]?key|access[_-]?token|refresh[_-]?token|secret|password|authorization)\s*[:=]\s*("?)([^\s"',;]{4,})\2/gi,
    replacement: `$1$2${TELEMETRY_REDACTED}$2`,
  },
];

export function redactTelemetryString(input: string): string {
  let out = input;
  for (const { pattern, replacement } of TOKEN_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export function redactTelemetryValue<T>(value: T): T {
  return redactAny(value, 0, new WeakSet<object>()) as T;
}

function redactAny(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (typeof value === "string") return redactTelemetryString(value);
  if (value === null || value === undefined || typeof value !== "object") return value;
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Error) {
    return {
      name: redactTelemetryString(value.name),
      message: redactTelemetryString(value.message),
    };
  }
  if (depth >= 8) return "[TRUNCATED_DEPTH]";
  if (seen.has(value)) return "[CIRCULAR]";
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value.slice(0, 100).map((item) => redactAny(item, depth + 1, seen));
    }
    const out: Record<string, unknown> = {};
    for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(key)) {
        out[key] = TELEMETRY_REDACTED;
        continue;
      }
      out[key] = redactAny(raw, depth + 1, seen);
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

/**
 * Bounded, redacted copy for persistence so large media/render payloads never
 * bloat telemetry documents. Run after redaction; never exposes raw values.
 */
export function summarizeTelemetryValue(
  value: unknown,
  maxDepth = 5,
  maxArray = 20,
  maxString = 400,
): unknown {
  return summarizeAny(value, 0, maxDepth, maxArray, maxString, new WeakSet<object>());
}

function summarizeAny(
  value: unknown,
  depth: number,
  maxDepth: number,
  maxArray: number,
  maxString: number,
  seen: WeakSet<object>,
): unknown {
  if (typeof value === "string") {
    return value.length > maxString ? `${value.slice(0, maxString)}...[TRUNCATED]` : value;
  }
  if (value === null || value === undefined || typeof value !== "object") return value;
  if (value instanceof Date) return value.toISOString();
  if (depth >= maxDepth) return "[TRUNCATED_DEPTH]";
  if (seen.has(value)) return "[CIRCULAR]";
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      const items = value.slice(0, maxArray).map((item) => summarizeAny(item, depth + 1, maxDepth, maxArray, maxString, seen));
      if (value.length > maxArray) items.push(`[+${value.length - maxArray} more]`);
      return items;
    }
    const out: Record<string, unknown> = {};
    for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
      out[key] = summarizeAny(raw, depth + 1, maxDepth, maxArray, maxString, seen);
    }
    return out;
  } finally {
    seen.delete(value);
  }
}
