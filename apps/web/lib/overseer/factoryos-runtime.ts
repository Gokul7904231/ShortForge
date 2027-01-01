/**
 * FactoryOS Frontier v2 — Global Runtime Gateway for Web & API Layer
 * Provides access to the authoritative AutonomousFactoryController, OverseerControlPlane,
 * and OverseerPresenceEngine across Next.js API routes and server components.
 */

import { AutonomousFactoryController } from "@/factoryos/core/controller/AutonomousFactoryController";
import * as path from "node:path";
import * as fs from "node:fs";
import * as os from "node:os";

declare global {
  // eslint-disable-next-line no-var
  var __FACTORYOS_CONTROLLER_INSTANCE__: AutonomousFactoryController | undefined;
  // eslint-disable-next-line no-var
  var __FACTORYOS_CONTROLLER_BOOT_PROMISE__: Promise<AutonomousFactoryController> | undefined;
}

export async function getFactoryOSController(): Promise<AutonomousFactoryController> {
  if (global.__FACTORYOS_CONTROLLER_INSTANCE__) {
    return global.__FACTORYOS_CONTROLLER_INSTANCE__;
  }
  if (global.__FACTORYOS_CONTROLLER_BOOT_PROMISE__) {
    return global.__FACTORYOS_CONTROLLER_BOOT_PROMISE__;
  }

  global.__FACTORYOS_CONTROLLER_BOOT_PROMISE__ = (async () => {
    // The orchestrator keeps its state on disk; a serverless host only has /tmp.
    const storagePath =
      process.env.FACTORYOS_RUNTIME_DIR ||
      (process.env.VERCEL
        ? path.join(os.tmpdir(), "shortforge-factoryos-runtime")
        : path.join(process.cwd(), "data", "factoryos_presence_runtime"));
    if (!fs.existsSync(/*turbopackIgnore: true*/ storagePath)) {
      fs.mkdirSync(/*turbopackIgnore: true*/ storagePath, { recursive: true });
    }

    const controller = new AutonomousFactoryController({
      storageType: "disk",
      storagePath,
      patrolIntervalMs: 3000,
      supervisorIntervalMs: 4000,
      watchdogIntervalMs: 10000,
      autoStartSwarm: process.env.FACTORYOS_AUTONOMOUS_SWARM === "true",
    });

    await controller.boot();
    global.__FACTORYOS_CONTROLLER_INSTANCE__ = controller;
    return controller;
  })().finally(() => {
    global.__FACTORYOS_CONTROLLER_BOOT_PROMISE__ = undefined;
  });

  return global.__FACTORYOS_CONTROLLER_BOOT_PROMISE__;
}
