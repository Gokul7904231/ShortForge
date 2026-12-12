#!/usr/bin/env node
/**
 * Starts the canonical Python floors the Overseer requires (F01-F03).
 * Ports and credentials match .github/workflows/eight-floor-production-trajectory.yml
 * and apps/web/.env.local. F04-F07 run in-process inside the Overseer.
 */
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const python = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");
const runtimeDir = path.join(root, "apps", "web", ".factoryos", "dev-floors");
mkdirSync(runtimeDir, { recursive: true });

const pythonPath = [
  root,
  path.join(root, "services", "pipeline"),
  path.join(root, "services", "pipeline", "floor01_strategy"),
].join(path.delimiter);

const floors = [
  {
    name: "f01",
    dir: "services/pipeline/floor01_strategy",
    args: ["-m", "uvicorn", "floor01_strategy.main:app"],
    env: { FLOOR01_ENVIRONMENT: "development", FLOOR01_SERVICE_API_KEY: "dev-floor01-local-key" },
    health: "http://127.0.0.1:8101/health",
  },
  {
    name: "f02",
    dir: "services/pipeline/floor02_scripting",
    args: ["-m", "uvicorn", "main:app"],
    env: {
      FLOOR02_ENV: "test",
      FLOOR02_API_KEY: "dev-floor02-local-key",
      FLOOR02_MEMORY_PATH: path.join(runtimeDir, "floor02-memory.json"),
      FLOOR02_EXECUTION_REPORT_PATH: path.join(runtimeDir, "floor02-reports"),
    },
    health: "http://127.0.0.1:8102/health",
  },
  {
    name: "f03",
    dir: "services/pipeline/floor03_asset_realization",
    args: ["-m", "uvicorn", "main:app"],
    env: { DEFAULT_API_KEY: "factoryos-floor03-dev-key", STORAGE_PATH: path.join(runtimeDir, "floor03-memory.json") },
    health: "http://127.0.0.1:8103/v1/assets/health",
  },
  {
    name: "kokoro",
    dir: "services/rendering-engine",
    args: ["-m", "uvicorn", "tts_api:app"],
    env: {},
    health: "http://127.0.0.1:8200/health",
  },
];

const ports = ["8101", "8102", "8103", "8200"];
const children = floors.map((floor, index) => {
  const child = spawn(python, [...floor.args, "--host", "127.0.0.1", "--port", ports[index]], {
    cwd: path.join(root, floor.dir),
    env: { ...process.env, PYTHONPATH: pythonPath, ...floor.env },
    stdio: "inherit",
  });
  child.on("exit", (code) => {
    console.error(`[dev-floors] ${floor.name} exited with code ${code}`);
  });
  return child;
});

const stop = () => {
  for (const child of children) child.kill();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

for (const floor of floors) {
  let ready = false;
  for (let attempt = 0; attempt < 60 && !ready; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    try {
      ready = (await fetch(floor.health)).ok;
    } catch {}
  }
  console.log(`[dev-floors] ${floor.name} ${ready ? "ready" : "NOT READY"} at ${floor.health}`);
  if (!ready) {
    stop();
  }
}
