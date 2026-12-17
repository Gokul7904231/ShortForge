export async function register() {
  if (
    process.env.NEXT_RUNTIME === "nodejs" &&
    process.env.NEXT_PHASE !== "phase-production-build" &&
    process.env.STORAGE_DRIVER !== "cloudflare-worker" &&
    process.env.VERCEL !== "1"
  ) {
    await import("@/lib/core/ServiceRegistryInit");
  }
}
