import fs from "node:fs";
import path from "node:path";
import { loadConfig, type AppConfig } from "./config";
import { openDb } from "./db";
import { createNotifier } from "./notify";
import { pruneOldRuns, retentionDays } from "./prune";
import { Runner } from "./runner";
import { Scheduler } from "./scheduler";
import { Store } from "./store";
import { VersionCache } from "./version-cache";

type Services = { store: Store; runner: Runner; scheduler: Scheduler; apps: AppConfig[]; versions: VersionCache };

const g = globalThis as unknown as { __shipyardServices?: Services };

export function getServices(): Services {
  if (g.__shipyardServices) return g.__shipyardServices;
  const dataDir = path.resolve(/*turbopackIgnore: true*/ process.env.SHIPYARD_DATA_DIR ?? "./data");
  fs.mkdirSync(dataDir, { recursive: true });
  const apps = loadConfig(
    process.env.SHIPYARD_CONFIG ?? "./apps.yaml",
    process.env.SHIPYARD_BIN_DIR ?? "~/bin",
  );
  const store = new Store(openDb(path.join(dataDir, "shipyard.db")));
  store.failOrphans(apps.filter((a) => a.selfDeploy).map((a) => a.id));
  const runner = new Runner(store);
  const scheduler = new Scheduler(store, runner, apps, path.join(dataDir, "logs"), createNotifier());
  scheduler.reconcile();
  const logDir = path.join(dataDir, "logs");
  const prune = () => {
    try {
      pruneOldRuns(store, logDir, retentionDays());
    } catch (err) {
      console.error("Pruning old runs failed", err);
    }
  };
  prune();
  setInterval(prune, 24 * 60 * 60 * 1000).unref();
  return (g.__shipyardServices = { store, runner, scheduler, apps, versions: new VersionCache(store) });
}
