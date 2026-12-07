import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { openDb } from "@/lib/db";
import { selfDeployResultPath, settleSelfDeploy } from "@/lib/self-deploy";
import { Store } from "@/lib/store";
import { tmpDir } from "../helpers";

let dir: string;
let store: Store;

function activeRun(startedAt: number) {
  const run = store.createRun({ appId: "shipyard", batchId: store.createBatch("parallel"), logDir: dir });
  store.updateRun(run.id, { status: "running", startedAt });
  return store.getRun(run.id)!;
}

beforeEach(() => {
  dir = tmpDir();
  store = new Store(openDb(":memory:"));
});

describe("settleSelfDeploy", () => {
  it("reads success and failure from the result file", () => {
    const ok = activeRun(0);
    fs.writeFileSync(selfDeployResultPath(dir, ok.id), JSON.stringify({ status: "success", exitCode: 0 }));
    expect(settleSelfDeploy(store, ok, dir, () => true, 100)).toBe(true);
    expect(store.getRun(ok.id)).toMatchObject({ status: "success", exitCode: 0, finishedAt: 100 });

    const bad = activeRun(0);
    fs.writeFileSync(selfDeployResultPath(dir, bad.id), JSON.stringify({ status: "failed", exitCode: 1 }));
    settleSelfDeploy(store, bad, dir, () => true, 100);
    expect(store.getRun(bad.id)).toMatchObject({ status: "failed", exitCode: 1 });
  });

  it("keeps a run going while its deploy job is active or still starting", () => {
    const run = activeRun(1_000);
    expect(settleSelfDeploy(store, run, dir, () => true, 600_000)).toBe(false);
    expect(settleSelfDeploy(store, run, dir, () => false, 5_000)).toBe(false);
    expect(store.getRun(run.id)?.status).toBe("running");
  });

  it("fails a run only after its job stayed missing for a while", () => {
    const run = activeRun(1_000);
    const seen = new Map<string, number>();
    expect(settleSelfDeploy(store, run, dir, () => false, 60_000, seen)).toBe(false);
    expect(settleSelfDeploy(store, run, dir, () => true, 65_000, seen)).toBe(false);
    expect(settleSelfDeploy(store, run, dir, () => false, 70_000, seen)).toBe(false);
    expect(settleSelfDeploy(store, run, dir, () => false, 83_000, seen)).toBe(true);
    expect(store.getRun(run.id)?.status).toBe("failed");
  });

  it("never fails a queued run that has not started its job yet", () => {
    const run = store.createRun({ appId: "shipyard", batchId: store.createBatch("sequence"), logDir: dir });
    const seen = new Map<string, number>();
    expect(settleSelfDeploy(store, run, dir, () => false, 600_000, seen)).toBe(false);
    expect(settleSelfDeploy(store, run, dir, () => false, 700_000, seen)).toBe(false);
    expect(store.getRun(run.id)?.status).toBe("queued");
  });

  it("ignores a malformed result file", () => {
    const run = activeRun(1_000);
    fs.writeFileSync(path.join(dir, `${run.id}.result`), "not json");
    expect(settleSelfDeploy(store, run, dir, () => true, 60_000)).toBe(false);
  });
});
