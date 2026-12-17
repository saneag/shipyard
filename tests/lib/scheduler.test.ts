import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppConfig } from "@/lib/config";
import { openDb } from "@/lib/db";
import { Runner } from "@/lib/runner";
import { ConflictError, Scheduler, ValidationError } from "@/lib/scheduler";
import { Store } from "@/lib/store";
import { makeScript, tmpDir, waitFor } from "../helpers";

let dir: string;
let store: Store;
let scheduler: Scheduler;
let order: string;

function app(id: string, body: string): AppConfig {
  return { id, name: id, script: makeScript(dir, `${id}.sh`, body), versionUrl: "http://x/version" };
}

function setup(apps: (o: string) => AppConfig[]) {
  order = path.join(dir, "order.txt");
  store = new Store(openDb(":memory:"));
  scheduler = new Scheduler(store, new Runner(store, 300), apps(order), path.join(dir, "logs"));
}

const statuses = (batchId: string) => store.listBatchRuns(batchId).map((r) => `${r.appId}:${r.status}`);

beforeEach(() => {
  dir = tmpDir();
});

describe("Scheduler", () => {
  it("reports not_active for a running row the runner does not know", () => {
    setup((o) => [app("a", `echo a >> ${o}`)]);
    const run = store.createRun({ appId: "a", batchId: store.createBatch("parallel"), logDir: path.join(dir, "logs") });
    store.updateRun(run.id, { status: "running" });
    expect(scheduler.cancelRun(run.id)).toBe("not_active");
  });

  it("validates input", () => {
    setup((o) => [app("a", `echo a >> ${o}`)]);
    expect(() => scheduler.startBatch([], "parallel")).toThrow(ValidationError);
    expect(() => scheduler.startBatch(["zzz"], "parallel")).toThrow(ValidationError);
  });

  it("passes stop to the script for a stop batch", async () => {
    setup((o) => [app("a", `echo "args:$1" >> ${o}`)]);
    const { done } = scheduler.startBatch(["a"], "parallel", "stop");
    await done;
    expect(fs.readFileSync(order, "utf8").trim()).toBe("args:stop");
  });

  it("notifies only for failed runs and says which action failed", async () => {
    setup((o) => [app("ok", `echo a >> ${o}`), app("bad", "exit 3")]);
    const notify = vi.fn().mockResolvedValue(undefined);
    scheduler = new Scheduler(store, new Runner(store, 300), [app("ok", "true"), app("bad", "exit 3")], path.join(dir, "logs"), notify);
    await scheduler.startBatch(["ok", "bad"], "parallel").done;
    await scheduler.startBatch(["bad"], "parallel", "stop").done;
    expect(notify.mock.calls.map(([e]) => `${e.appName}:${e.action}`)).toEqual(["bad:deploy", "bad:stop"]);
  });

  it("runs a self-deploy app detached, never alongside others or as a stop", async () => {
    const shipyard = { ...app("shipyard", "true"), selfDeploy: true };
    store = new Store(openDb(":memory:"));
    const runner = { start: vi.fn(), startDetached: vi.fn().mockResolvedValue(undefined), isActive: () => false };
    scheduler = new Scheduler(store, runner as unknown as Runner, [shipyard, app("b", "true")], path.join(dir, "logs"));
    expect(() => scheduler.startBatch(["shipyard", "b"], "parallel")).toThrow(ValidationError);
    expect(() => scheduler.startBatch(["shipyard"], "parallel", "stop")).toThrow(/cannot be stopped/);
    const { runIds, done } = scheduler.startBatch(["shipyard"], "parallel");
    await done;
    expect(runner.start).not.toHaveBeenCalled();
    expect(runner.startDetached).toHaveBeenCalledWith(runIds[0], shipyard.script, [], expect.stringMatching(/\.result$/));
  });

  it("settles a detached run from its result file and never emails for it", async () => {
    const shipyard = { ...app("shipyard", "true"), selfDeploy: true };
    store = new Store(openDb(":memory:"));
    const notify = vi.fn();
    const runner = {
      start: vi.fn(),
      startDetached: vi.fn(async (id: string) => store.updateRun(id, { status: "running", startedAt: Date.now() })),
      isActive: () => false,
    };
    scheduler = new Scheduler(store, runner as unknown as Runner, [shipyard], path.join(dir, "logs"), notify);
    const { runIds, done } = scheduler.startBatch(["shipyard"], "parallel");
    await done;
    expect(store.getRun(runIds[0])?.status).toBe("running");
    fs.writeFileSync(path.join(dir, "logs", `${runIds[0]}.result`), JSON.stringify({ status: "failed", exitCode: 1 }));
    scheduler.reconcile();
    expect(store.getRun(runIds[0])?.status).toBe("failed");
    expect(notify).not.toHaveBeenCalled();
  });

  it("corrects a self-deploy run wrongly marked failed once its result is written", async () => {
    const shipyard = { ...app("shipyard", "true"), selfDeploy: true };
    store = new Store(openDb(":memory:"));
    const runner = { start: vi.fn(), startDetached: vi.fn().mockResolvedValue(undefined), isActive: () => false };
    scheduler = new Scheduler(store, runner as unknown as Runner, [shipyard], path.join(dir, "logs"));
    const { runIds, done } = scheduler.startBatch(["shipyard"], "parallel");
    await done;
    store.updateRun(runIds[0], { status: "failed", finishedAt: Date.now() });
    fs.writeFileSync(path.join(dir, "logs", `${runIds[0]}.result`), JSON.stringify({ status: "success", exitCode: 0 }));
    scheduler.reconcile();
    expect(store.getRun(runIds[0])).toMatchObject({ status: "success", exitCode: 0 });
  });

  it("runs a parallel batch", async () => {
    setup((o) => [app("a", `echo a >> ${o}`), app("b", `echo b >> ${o}`)]);
    const { batchId, done } = scheduler.startBatch(["a", "b"], "parallel");
    await done;
    expect(statuses(batchId).sort()).toEqual(["a:success", "b:success"]);
  });

  it("runs a sequence batch in order, one at a time", async () => {
    setup((o) => [
      app("a", `echo a-start >> ${o}; sleep 0.3; echo a-end >> ${o}`),
      app("b", `echo b-start >> ${o}; echo b-end >> ${o}`),
    ]);
    const { batchId, done } = scheduler.startBatch(["a", "b"], "sequence");
    await done;
    expect(statuses(batchId)).toEqual(["a:success", "b:success"]);
    expect(fs.readFileSync(order, "utf8").trim().split("\n")).toEqual(["a-start", "a-end", "b-start", "b-end"]);
  });

  it("queues a sequence batch behind a running deploy from another batch", async () => {
    setup((o) => [
      app("a", `echo a-start >> ${o}; sleep 0.5; echo a-end >> ${o}`),
      app("b", `echo b-start >> ${o}`),
      app("c", `echo c-start >> ${o}`),
    ]);
    const first = scheduler.startBatch(["a"], "parallel");
    await waitFor(() => fs.existsSync(order));
    const second = scheduler.startBatch(["b"], "sequence");
    const third = scheduler.startBatch(["c"], "sequence");
    expect(statuses(second.batchId)).toEqual(["b:queued"]);
    await Promise.all([first.done, second.done, third.done]);
    expect(fs.readFileSync(order, "utf8").trim().split("\n")).toEqual(["a-start", "a-end", "b-start", "c-start"]);
  });

  it("starts a parallel batch immediately even while a deploy is running", async () => {
    setup((o) => [app("a", `echo a >> ${o}; sleep 0.5`), app("b", "true")]);
    const first = scheduler.startBatch(["a"], "parallel");
    await waitFor(() => fs.existsSync(order));
    const second = scheduler.startBatch(["b"], "parallel");
    await second.done;
    expect(statuses(second.batchId)).toEqual(["b:success"]);
    expect(store.getRun(first.runIds[0])?.status).toBe("running");
    await first.done;
  });

  it("makes a parallel Shipyard deploy wait for running deploys", async () => {
    const shipyard = { ...app("shipyard", "true"), selfDeploy: true };
    setup((o) => [app("a", `echo a-start >> ${o}; sleep 0.5; echo a-end >> ${o}`)]);
    const startDetached = vi.fn(async () => {
      fs.appendFileSync(order, "shipyard\n");
    });
    const runner = new Runner(store, 300);
    runner.startDetached = startDetached;
    scheduler = new Scheduler(store, runner, [app("a", `echo a-start >> ${order}; sleep 0.5; echo a-end >> ${order}`), shipyard], path.join(dir, "logs"));
    const first = scheduler.startBatch(["a"], "parallel");
    await waitFor(() => fs.existsSync(order));
    const second = scheduler.startBatch(["shipyard"], "parallel");
    expect(statuses(second.batchId)).toEqual(["shipyard:queued"]);
    await Promise.all([first.done, second.done]);
    expect(fs.readFileSync(order, "utf8").trim().split("\n")).toEqual(["a-start", "a-end", "shipyard"]);
  });

  it("skips a queued sequence batch that was cancelled while waiting", async () => {
    setup((o) => [app("a", `echo a >> ${o}; sleep 0.5`), app("b", `echo b >> ${o}`)]);
    const first = scheduler.startBatch(["a"], "parallel");
    await waitFor(() => fs.existsSync(order));
    const second = scheduler.startBatch(["b"], "sequence");
    scheduler.cancelBatch(second.batchId);
    await Promise.all([first.done, second.done]);
    expect(statuses(second.batchId)).toEqual(["b:cancelled"]);
    expect(fs.readFileSync(order, "utf8").trim()).toBe("a");
  });

  it("stops a sequence after a failure and cancels the rest", async () => {
    setup((o) => [app("a", "exit 1"), app("b", `echo b >> ${o}`)]);
    const { batchId, done } = scheduler.startBatch(["a", "b"], "sequence");
    await done;
    expect(statuses(batchId)).toEqual(["a:failed", "b:cancelled"]);
    expect(fs.existsSync(order)).toBe(false);
  });

  it("rejects an app that already has an active run", async () => {
    setup(() => [app("a", "sleep 5")]);
    const first = scheduler.startBatch(["a"], "parallel");
    expect(() => scheduler.startBatch(["a"], "parallel")).toThrow(ConflictError);
    scheduler.cancelBatch(first.batchId);
    await first.done;
  });

  it("cancelling the current run of a sequence cancels the rest", async () => {
    setup((o) => [app("a", `echo ready >> ${o}; sleep 30`), app("b", "echo b")]);
    const { batchId, runIds, done } = scheduler.startBatch(["a", "b"], "sequence");
    await waitFor(() => fs.existsSync(order));
    expect(scheduler.cancelRun(runIds[0])).toBe("cancelled");
    await done;
    expect(statuses(batchId)).toEqual(["a:cancelled", "b:cancelled"]);
  });

  it("cancelling one run of a parallel batch leaves the others running", async () => {
    setup((o) => [app("a", `echo a >> ${o}; sleep 30`), app("b", "sleep 0.5; echo b")]);
    const { batchId, runIds, done } = scheduler.startBatch(["a", "b"], "parallel");
    await waitFor(() => fs.existsSync(order));
    scheduler.cancelRun(runIds[0]);
    await done;
    expect(statuses(batchId)).toEqual(["a:cancelled", "b:success"]);
  });

  it("cancelBatch stops every run", async () => {
    setup(() => [app("a", "sleep 30"), app("b", "sleep 30")]);
    const { batchId, done } = scheduler.startBatch(["a", "b"], "parallel");
    await waitFor(() => store.listBatchRuns(batchId).every((r) => r.status === "running"));
    expect(scheduler.cancelBatch(batchId)).toBe("cancelled");
    await done;
    expect(statuses(batchId)).toEqual(["a:cancelled", "b:cancelled"]);
  });

  it("reports not_found and not_active", async () => {
    setup((o) => [app("a", `echo a >> ${o}`)]);
    expect(scheduler.cancelRun("nope")).toBe("not_found");
    expect(scheduler.cancelBatch("nope")).toBe("not_found");
    const { runIds, done } = scheduler.startBatch(["a"], "parallel");
    await done;
    expect(scheduler.cancelRun(runIds[0])).toBe("not_active");
  });
});
