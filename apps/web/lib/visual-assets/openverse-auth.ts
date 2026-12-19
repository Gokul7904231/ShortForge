const OPENVERSE_TOKEN_URL = "https://api.openverse.org/v1/auth_tokens/token/";

interface CachedToken {
  accessToken: string;
  expiresAtMs: number;
}

let cachedToken: CachedToken | null = null;
let inflightTokenPromise: Promise<string | null> | null = null;

export function clearOpenverseTokenCacheForTesting(): void {
  cachedToken = null;
  inflightTokenPromise = null;
}

function readCredentials(): { clientId: string; clientSecret: string } | null {
  const clientId = (process.env.OPENVERSE_CLIENT_ID || "").trim();
  const clientSecret = (process.env.OPENVERSE_CLIENT_SECRET || "").trim();
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

export async function getOpenverseAccessToken(forceRefresh = false): Promise<string | null> {
  const creds = readCredentials();
  if (!creds) return null;

  const now = Date.now();
  if (!forceRefresh && cachedToken && cachedToken.expiresAtMs > now) {
    return cachedToken.accessToken;
  }

  if (!forceRefresh && inflightTokenPromise) {
    return inflightTokenPromise;
  }

  inflightTokenPromise = (async () => {
    try {
      const body = new URLSearchParams({
        grant_type: "client_credentials",
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
      });
      const res = await fetch(OPENVERSE_TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body.toString(),
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) {
        console.warn(`[OpenverseAuth] Token exchange failed with HTTP ${res.status}; falling back to anonymous.`);
        return null;
      }
      const data: any = await res.json();
      const accessToken = typeof data?.access_token === "string" ? data.access_token.trim() : "";
      if (!accessToken) return null;
      const expiresInSec = Number(data?.expires_in || 3600);
      const ttlMs = Math.max(60, expiresInSec - 120) * 1000;
      cachedToken = { accessToken, expiresAtMs: Date.now() + ttlMs };
      return accessToken;
    } catch (err: any) {
      console.warn(`[OpenverseAuth] Token exchange error: ${err?.message || "unknown"}; falling back to anonymous.`);
      return null;
    } finally {
      inflightTokenPromise = null;
    }
  })();

  return inflightTokenPromise;
}

/**
 * Fetches an Openverse API URL using an OAuth2 bearer token when
 * OPENVERSE_CLIENT_ID and OPENVERSE_CLIENT_SECRET are configured,
 * refreshing automatically once on 401 and falling back to anonymous when unset.
 */
export async function fetchOpenverse(url: string, init: RequestInit = {}): Promise<Response> {
  const token = await getOpenverseAccessToken(false);
  const baseHeaders = new Headers(init.headers);
  if (token) {
    baseHeaders.set("Authorization", `Bearer ${token}`);
  }
  const res = await fetch(url, { ...init, headers: baseHeaders });
  if (res.status === 401 && token) {
    const refreshed = await getOpenverseAccessToken(true);
    if (refreshed) {
      const retryHeaders = new Headers(init.headers);
      retryHeaders.set("Authorization", `Bearer ${refreshed}`);
      return fetch(url, { ...init, headers: retryHeaders });
    }
  }
  return res;
}
