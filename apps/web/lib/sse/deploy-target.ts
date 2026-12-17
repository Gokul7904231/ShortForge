/**
 * Deploy-target detection for the client OS stream.
 *
 * Serverless (Vercel) functions cannot hold a long-lived stream open: the Hobby
 * plan caps a function at 25-30s, so an SSE connection is severed mid-flight and
 * the client reconnects in a storm, burning function duration. On such hosts we
 * poll instead. Long-lived box1 hosts keep the streaming transport.
 *
 * The server injects the truth as `data-deploy-target` on <html> (see app/layout),
 * derived from process.env.VERCEL. The env fallback exists for tests/local.
 */

export type DeployTarget = "box1" | "serverless";

interface DocumentLike {
  documentElement?: { dataset?: Record<string, string | undefined> } | null;
}

export function detectDeployTarget(
  doc?: DocumentLike | null,
  env?: Record<string, string | undefined>
): DeployTarget {
  const node = doc === undefined ? (typeof document !== "undefined" ? document : null) : doc;
  const fromDom = node?.documentElement?.dataset?.deployTarget;
  if (fromDom === "serverless" || fromDom === "box1") return fromDom;

  const e = env ?? process.env;
  const fromEnv = e.NEXT_PUBLIC_DEPLOY_TARGET;
  if (fromEnv === "serverless" || fromEnv === "box1") return fromEnv;

  return "box1";
}

export function supportsStreaming(target: DeployTarget): boolean {
  return target === "box1";
}
