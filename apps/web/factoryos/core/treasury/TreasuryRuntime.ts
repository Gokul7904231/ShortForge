/**
 * Server runtime accessor for the canonical Treasury.
 *
 * Production callers get a Mongo-backed Treasury directly when configured,
 * with resilient in-memory fallback for cloud environments without dedicated MongoDB instances.
 */
import { MongoDBClient } from "../database/MongoDBClient";
import { createMongoTreasuryService } from "./TreasuryFactory";
import type { TreasuryService } from "./TreasuryService";
import { InMemoryTreasuryLedger, createTreasuryAccount } from "./TreasuryLedger";
import { TreasuryKernel } from "./TreasuryKernel";
import { TreasuryPriceRegistry } from "./TreasuryPriceRegistry";
import { TreasuryService as TreasuryServiceImpl } from "./TreasuryService";

async function seedBootstrapAccountIfConfigured(service: TreasuryService): Promise<void> {
  const accountId = (process.env.FACTORYOS_TREASURY_BOOTSTRAP_ACCOUNT_ID || "factory").trim();
  const budgetUsd = Number(process.env.FACTORYOS_TREASURY_BOOTSTRAP_USD ?? 25);
  const capacityUnits = Number(process.env.FACTORYOS_TREASURY_BOOTSTRAP_UNITS ?? 10_000);
  if (!accountId || !Number.isFinite(budgetUsd) || budgetUsd < 0 || !Number.isFinite(capacityUnits) || capacityUnits < 0) {
    return;
  }
  await service.ensureAccount(createTreasuryAccount(accountId, budgetUsd, capacityUnits));
}

declare global {
  // eslint-disable-next-line no-var
  var __shortforgeTreasuryRuntime:
    | { mongo?: MongoDBClient | null; service: TreasuryService }
    | undefined;
}

export async function getTreasuryRuntime(): Promise<TreasuryService> {
  if (globalThis.__shortforgeTreasuryRuntime?.mongo?.connected()) {
    return globalThis.__shortforgeTreasuryRuntime.service;
  }

  const mongoUri = process.env.FACTORYOS_MONGO_URI || process.env.MONGODB_URI;

  if (mongoUri) {
    const mongo = new MongoDBClient(
      mongoUri,
      process.env.FACTORYOS_MONGO_DB_NAME || "factoryos",
    );

    const connected = await mongo.connect();
    if (connected) {
      const service = createMongoTreasuryService(mongo);
      await service.initialize();
      await seedBootstrapAccountIfConfigured(service);
      globalThis.__shortforgeTreasuryRuntime = { mongo, service };
      return service;
    }
  }

  // Graceful resilient fallback for cloud web environments (Render, Cloudflare, Vercel)
  // where MongoDB may not be bound or locally hosted:
  if (!globalThis.__shortforgeTreasuryRuntime?.service) {
    const ledger = new InMemoryTreasuryLedger();
    const service = new TreasuryServiceImpl(
      new TreasuryKernel(ledger, new TreasuryPriceRegistry()),
    );
    await service.initialize();
    await seedBootstrapAccountIfConfigured(service);
    globalThis.__shortforgeTreasuryRuntime = { mongo: null, service };
  }
  return globalThis.__shortforgeTreasuryRuntime.service;
}
