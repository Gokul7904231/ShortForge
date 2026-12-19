import os from "node:os";
import path from "node:path";

/**
 * Resolves a writable state directory across local/VM runtimes and read-only
 * serverless runtimes (Vercel `/var/task`).
 */
export function resolveWritableStateDir(...subpaths: string[]): string {
  const segments = subpaths.length > 0 ? subpaths : ["factoryos_state"];
  const isReadOnlyRuntime =
    Boolean(process.env.VERCEL) || process.cwd().startsWith("/var/task");
  return isReadOnlyRuntime
    ? path.join(os.tmpdir(), "shortforge", ...segments)
    : path.join(process.cwd(), "data", ...segments);
}
