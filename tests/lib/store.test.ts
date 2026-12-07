import { beforeEach, describe, expect, it } from "vitest";
import { openDb } from "@/lib/db";
import { Store } from "@/lib/store";

let store: Store;
beforeEach(() => {
  store = new Store(openDb(":memory:"));
});

describe("Store", () => {
  it("tracks the session revocation cutoff", () => {
    expect(store.sessionsValidAfter()).toBe(0);
    store.revokeSessions(100);
    store.revokeSessions(200);
    expect(store.sessionsValidAfter()).toBe(200);
  });

  it("creates a queued run with a log path", () => {
    const batchId = store.createBatch("parallel");
    const run = store.createRun({ appId: "blog", batchId, logDir: "/tmp/logs" });
    expect(run.status).toBe("queued");
    expect(run.logPath).toBe(`/tmp/logs/${run.id}.log`);
    expect(store.getRun(run.id)).toEqual(run);
  });

  it("updates a run", () => {
    const run = store.createRun({ appId: "a", batchId: store.createBatch("parallel"), logDir: "/l" });
    store.updateRun(run.id, { status: "success", exitCode: 0, finishedAt: 5 });
    expect(store.getRun(run.id)).toMatchObject({ status: "success", exitCode: 0, finishedAt: 5 });
  });

  it("finds the active run for an app only while queued or running", () => {
    const batchId = store.createBatch("parallel");
    const run = store.createRun({ appId: "a", batchId, logDir: "/l" });
    expect(store.activeRunForApp("a")?.id).toBe(run.id);
    store.updateRun(run.id, { status: "running" });
    expect(store.activeRunForApp("a")?.id).toBe(run.id);
    store.updateRun(run.id, { status: "failed" });
    expect(store.activeRunForApp("a")).toBeUndefined();
    expect(store.lastRunForApp("a")?.id).toBe(run.id);
  });

  it("lists runs newest first and filters by app", () => {
    const batchId = store.createBatch("parallel");
    const r1 = store.createRun({ appId: "a", batchId, logDir: "/l" });
    const r2 = store.createRun({ appId: "b", batchId, logDir: "/l" });
    const r3 = store.createRun({ appId: "a", batchId, logDir: "/l" });
    expect(store.listRuns().map((r) => r.id)).toEqual([r3.id, r2.id, r1.id]);
    expect(store.listRuns({ appId: "a" }).map((r) => r.id)).toEqual([r3.id, r1.id]);
    expect(store.listRuns({ limit: 1, offset: 1 }).map((r) => r.id)).toEqual([r2.id]);
    expect(store.countRuns()).toBe(3);
    expect(store.countRuns({ appId: "a" })).toBe(2);
    expect(store.listBatchRuns(batchId).map((r) => r.id)).toEqual([r1.id, r2.id, r3.id]);
  });

  it("fails orphaned queued and running runs", () => {
    const batchId = store.createBatch("sequence");
    const a = store.createRun({ appId: "a", batchId, logDir: "/l" });
    const b = store.createRun({ appId: "b", batchId, logDir: "/l" });
    const c = store.createRun({ appId: "c", batchId, logDir: "/l" });
    store.updateRun(b.id, { status: "running" });
    store.updateRun(c.id, { status: "success" });
    expect(store.failOrphans()).toBe(2);
    expect(store.getRun(a.id)?.status).toBe("failed");
    expect(store.getRun(b.id)?.status).toBe("failed");
    expect(store.getRun(c.id)?.status).toBe("success");
  });

  it("keeps runs of the listed apps when failing orphans", () => {
    const batchId = store.createBatch("parallel");
    const keep = store.createRun({ appId: "shipyard", batchId, logDir: "/l" });
    const other = store.createRun({ appId: "a", batchId, logDir: "/l" });
    expect(store.failOrphans(["shipyard"])).toBe(1);
    expect(store.getRun(keep.id)?.status).toBe("queued");
    expect(store.getRun(other.id)?.status).toBe("failed");
    expect(store.listActiveRuns().map((r) => r.id)).toEqual([keep.id]);
  });
});
