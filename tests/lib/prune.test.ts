import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { openDb } from "@/lib/db";
import { pruneOldRuns, retentionDays } from "@/lib/prune";
import { Store } from "@/lib/store";
import { tmpDir } from "../helpers";

const DAY = 86_400_000;
const NOW = 100 * DAY;
let dir: string;
let store: Store;

function run(appId: string, ageDays: number, status = "success" as const) {
  const r = store.createRun({ appId, batchId: store.createBatch("parallel"), logDir: dir });
  store.updateRun(r.id, { status, finishedAt: NOW - ageDays * DAY });
  // createRun stamps the current time, so age it directly for the test
  (store as unknown as { db: { $client: { prepare(sql: string): { run(...a: unknown[]): void } } } }).db.$client
    .prepare("update runs set created_at = ? where id = ?")
    .run(NOW - ageDays * DAY, r.id);
  fs.writeFileSync(r.logPath, "log");
  fs.writeFileSync(path.join(dir, `${r.id}.result`), "{}");
  return r;
}

beforeEach(() => {
  dir = tmpDir();
  store = new Store(openDb(":memory:"));
});

describe("pruneOldRuns", () => {
  it("deletes old finished runs and their files but keeps recent ones", () => {
    const old = run("a", 40);
    const newest = run("a", 2);
    expect(pruneOldRuns(store, dir, 30, NOW)).toBe(1);
    expect(store.getRun(old.id)).toBeUndefined();
    expect(fs.existsSync(old.logPath)).toBe(false);
    expect(fs.existsSync(path.join(dir, `${old.id}.result`))).toBe(false);
    expect(store.getRun(newest.id)).toBeDefined();
    expect(fs.existsSync(newest.logPath)).toBe(true);
  });

  it("always keeps the newest run of an app, even when it is old", () => {
    const only = run("b", 90);
    run("b", 60);
    pruneOldRuns(store, dir, 30, NOW);
    expect(store.listRuns({ appId: "b" }).map((r) => r.id)).toEqual([expect.any(String)]);
    expect(store.getRun(only.id)).toBeUndefined();
  });

  it("never touches active runs and does nothing when disabled", () => {
    const active = run("c", 90, "running" as never);
    run("c", 1);
    expect(pruneOldRuns(store, dir, 30, NOW)).toBe(0);
    expect(store.getRun(active.id)).toBeDefined();
    expect(pruneOldRuns(store, dir, 0, NOW)).toBe(0);
  });

  it("removes old orphan files without a database row", () => {
    const orphan = path.join(dir, "ghost.log");
    fs.writeFileSync(orphan, "x");
    fs.utimesSync(orphan, 0, 0);
    pruneOldRuns(store, dir, 30, Date.now());
    expect(fs.existsSync(orphan)).toBe(false);
  });
});

describe("retentionDays", () => {
  it("defaults to 30 and treats 0 or junk as disabled", () => {
    expect(retentionDays({})).toBe(30);
    expect(retentionDays({ SHIPYARD_LOG_RETENTION_DAYS: "7" })).toBe(7);
    expect(retentionDays({ SHIPYARD_LOG_RETENTION_DAYS: "0" })).toBe(0);
    expect(retentionDays({ SHIPYARD_LOG_RETENTION_DAYS: "abc" })).toBe(0);
  });
});
