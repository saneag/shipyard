import fs from "node:fs";
import path from "node:path";
import type { Store } from "./store";

const DAY_MS = 86_400_000;

export function retentionDays(env: Record<string, string | undefined> = process.env): number {
  const days = Number(env.SHIPYARD_LOG_RETENTION_DAYS ?? 30);
  return Number.isFinite(days) && days > 0 ? days : 0;
}

const remove = (file: string) => {
  try {
    fs.unlinkSync(file);
  } catch {
    // already gone
  }
};

// Deletes finished runs older than the retention window together with their log files.
// Active runs and each app's most recent run are always kept so the dashboard stays complete.
export function pruneOldRuns(store: Store, logDir: string, days: number, now: number = Date.now()): number {
  if (days <= 0) return 0;
  const cutoff = now - days * DAY_MS;
  const doomed = store.listRunsOlderThan(cutoff);
  for (const run of doomed) {
    remove(run.logPath);
    remove(path.join(logDir, `${run.id}.result`));
  }
  store.deleteRuns(doomed.map((r) => r.id));

  // Leftover files without a database row (for example after a manual cleanup).
  const known = new Set(store.listRuns({ limit: 100_000 }).map((r) => r.id));
  let entries: string[] = [];
  try {
    entries = fs.readdirSync(logDir);
  } catch {
    // no log dir yet
  }
  for (const name of entries) {
    const id = name.replace(/\.(log|result)$/, "");
    const file = path.join(logDir, name);
    if (id === name || known.has(id)) continue;
    try {
      if (fs.statSync(file).mtimeMs < cutoff) remove(file);
    } catch {
      // ignore
    }
  }
  return doomed.length;
}
