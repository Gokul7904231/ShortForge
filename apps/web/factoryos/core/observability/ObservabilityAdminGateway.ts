/**
 * Server-to-server gateway for /api/admin/observability/*.
 *
 * Vercel remains the public admin gate (session + ADMIN RBAC), then proxies the
 * authenticated call to box1's control plane using the shared internal header.
 * box1 accepts that internal header only on observability routes and only when
 * not running on Vercel. Network/5xx failures degrade to a truthful 200 payload
 * instead of a 500 so the admin page can render the unreachable state.
 */

import crypto from "crypto";
import { verifyAuthAndRole } from "@/lib/auth/auth";
import { isLangfuseConfigured } from "./LangfuseExporter";

const PROXY_TIMEOUT_MS = 5000;
export const OBSERVABILITY_PROXY_HEADER = "x-mission-intake-secret";

function envValue(name: string): string {
  return (process.env[name] || "").trim();
}

function constantTimeStringMatch(provided: string, expected: string): boolean {
  const a = crypto.createHash("sha256").update(provided).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

function box1InternalSecrets(): string[] {
  return [
    envValue("MISSION_INTAKE_SECRET"),
    envValue("INSTABOX_CONTROL_PLANE_ADMIN_SECRET"),
    envValue("INTERNAL_API_SECRET_KEY"),
  ].filter(Boolean);
}

export function isValidObservabilityInternalRequest(req: Request): boolean {
  // Vercel routes must always authenticate the browser session first.
  if (Boolean(process.env.VERCEL)) return false;
  const presented =
    (req.headers.get(OBSERVABILITY_PROXY_HEADER) || "").trim() ||
    ((req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "")).trim();
  if (!presented) return false;
  return box1InternalSecrets().some((secret) => constantTimeStringMatch(presented, secret));
}

export function authErrorStatus(err: unknown): number {
  const status = (err as { status?: unknown } | null)?.status;
  if (status === 401 || status === 403) return status;
  const code = (err as { code?: unknown } | null)?.code;
  if (code === "UNAUTHORIZED") return 401;
  if (code === "FORBIDDEN" || code === "ACCOUNT_DISABLED") return 403;
  const msg = err instanceof Error ? err.message : "";
  if (msg.includes("Unauthorized") || msg.includes("missing") || msg.includes("token")) return 401;
  if (msg.includes("Forbidden") || msg.includes("Role") || msg.includes("ADMIN") || msg.includes("role")) return 403;
  return 500;
}

export async function authorizeObservabilityAdmin(
  req: Request,
): Promise<{ ok: true; via: "session" | "internal" } | { ok: false; status: number; error: string }> {
  if (isValidObservabilityInternalRequest(req)) {
    return { ok: true, via: "internal" };
  }
  try {
    await verifyAuthAndRole(req, "ADMIN");
    return { ok: true, via: "session" };
  } catch (err) {
    const error = err instanceof Error ? err.message : "Unauthorized";
    return { ok: false, status: authErrorStatus(err), error };
  }
}

export function getObservabilityProxyTarget(): { baseUrl: string; secret: string } | null {
  if (!Boolean(process.env.VERCEL)) return null;
  const baseUrl = envValue("ORCHESTRATOR_URL").replace(/\/+$/, "");
  if (!baseUrl) return null;
  const secret =
    envValue("MISSION_INTAKE_SECRET") ||
    envValue("INSTABOX_CONTROL_PLANE_ADMIN_SECRET") ||
    envValue("INTERNAL_API_SECRET_KEY");
  return { baseUrl, secret };
}

function degradedResponse(body: Record<string, unknown>): Response {
  const payload = {
    ...body,
    status: "CONTROL_PLANE_UNREACHABLE",
    langfuseConfigured: isLangfuseConfigured(),
    activeWorkers: null,
  };
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
    },
  });
}

export async function proxyObservabilityToOrchestrator(
  req: Request,
  pathWithQuery: string,
  degradedBody: Record<string, unknown>,
  options?: { body?: string },
): Promise<Response | null> {
  const target = getObservabilityProxyTarget();
  if (!target) return null;
  if (!target.secret) return degradedResponse(degradedBody);

  const headers: Record<string, string> = {
    [OBSERVABILITY_PROXY_HEADER]: target.secret,
  };
  const contentType = req.headers.get("content-type");
  if (contentType) headers["content-type"] = contentType;
  else if (options?.body !== undefined) headers["content-type"] = "application/json";

  try {
    const upstream = await fetch(`${target.baseUrl}${pathWithQuery}`, {
      method: req.method,
      headers,
      body: options?.body,
      cache: "no-store",
      signal: AbortSignal.timeout(PROXY_TIMEOUT_MS),
    });
    if (upstream.status >= 500) return degradedResponse(degradedBody);
    const text = await upstream.text();
    return new Response(text, {
      status: upstream.status,
      headers: {
        "content-type": upstream.headers.get("content-type") || "application/json",
        "cache-control": "no-store",
      },
    });
  } catch {
    return degradedResponse(degradedBody);
  }
}
