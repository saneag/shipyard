import fs from "node:fs";
import type { AppConfig } from "./config";
import type { Notifier } from "./notify";
import type { Runner } from "./runner";
import type { BatchMode } from "./schema";
import { applyResultFile, selfDeployResultPath, settleSelfDeploy } from "./self-deploy";
import type { Run, Store } from "./store";

export class ValidationError extends Error {}
export type BatchAction = "deploy" | "stop";

export class ConflictError extends Error {}

const QUEUE_POLL_MS = 250;

export class Scheduler {
  private inactiveSince = new Map<string, number>();
  private sequenceTail: Promise<void> = Promise.resolve();

  constructor(
    private store: Store,
    private runner: Runner,
    private apps: AppConfig[],
    private logDir: string,
    private notify?: Notifier,
  ) {
    fs.mkdirSync(this.logDir, { recursive: true });
  }

  startBatch(appIds: string[], mode: BatchMode, action: BatchAction = "deploy") {
    const unique = [...new Set(appIds)];
    if (unique.length === 0) throw new ValidationError("No apps selected");
    const configs = unique.map((id) => {
      const found = this.apps.find((a) => a.id === id);
      if (!found) throw new ValidationError(`Unknown app: ${id}`);
      return found;
    });
    if (configs.some((a) => a.selfDeploy)) {
      if (action === "stop") throw new ValidationError("Shipyard cannot be stopped from its own UI");
      if (configs.length > 1) throw new ValidationError("Deploy Shipyard on its own: it restarts itself");
    }
    for (const a of configs) {
      if (this.store.activeRunForApp(a.id)) {
        throw new ConflictError(`${a.name} already has a run in progress`);
      }
    }

    const batchId = this.store.createBatch(mode);
    const runs = configs.map((a) =>
      this.store.createRun({ appId: a.id, batchId, logDir: this.logDir }),
    );
    const args = action === "stop" ? ["stop"] : [];
    // Shipyard restarts its own service, which kills running deploys, so it always waits for them.
    const execution =
      mode === "parallel" && !configs.some((a) => a.selfDeploy)
        ? this.runParallel(configs, runs, args)
        : this.enqueueSequence(batchId, () => this.runSequence(batchId, configs, runs, args));
    const done = execution.catch((err) => console.error("Batch failed", err));
    return { batchId, runIds: runs.map((r) => r.id), done };
  }

  // Settles self-deploy runs from the result file their detached deploy job wrote.
  reconcile(): void {
    for (const run of this.store.listActiveRuns()) {
      const app = this.apps.find((a) => a.id === run.appId);
      if (app?.selfDeploy) settleSelfDeploy(this.store, run, this.logDir, undefined, Date.now(), this.inactiveSince);
    }
    // A run wrongly marked failed without an exit code is corrected once its real result shows up.
    for (const app of this.apps.filter((a) => a.selfDeploy)) {
      const last = this.store.lastRunForApp(app.id);
      if (last?.status === "failed" && last.exitCode === null) applyResultFile(this.store, last, this.logDir);
    }
  }

  cancelRun(runId: string): "cancelled" | "not_found" | "not_active" {
    const run = this.store.getRun(runId);
    if (!run) return "not_found";
    if (run.status === "queued") {
      this.markCancelled(run.id);
      return "cancelled";
    }
    if (run.status === "running") {
      return this.runner.cancel(run.id) ? "cancelled" : "not_active";
    }
    return "not_active";
  }

  cancelBatch(batchId: string): "cancelled" | "not_found" {
    if (!this.store.getBatch(batchId)) return "not_found";
    this.cancelQueued(batchId);
    for (const run of this.store.listBatchRuns(batchId)) {
      if (run.status === "running") this.runner.cancel(run.id);
    }
    return "cancelled";
  }

  // Sequence batches run FIFO, and only once no run from another batch is running.
  private enqueueSequence(batchId: string, task: () => Promise<void>): Promise<void> {
    const result = this.sequenceTail.then(async () => {
      await this.untilIdle(batchId);
      await task();
    });
    this.sequenceTail = result.catch(() => {});
    return result;
  }

  private async untilIdle(batchId: string): Promise<void> {
    while (this.store.listActiveRuns().some((r) => r.batchId !== batchId && r.status === "running")) {
      if (!this.store.listBatchRuns(batchId).some((r) => r.status === "queued")) return;
      await new Promise((resolve) => setTimeout(resolve, QUEUE_POLL_MS));
    }
  }

  private async runParallel(configs: AppConfig[], runs: Run[], args: string[]): Promise<void> {
    await Promise.all(runs.map((run, i) => this.runOne(run.id, configs[i].script, args)));
  }

  private async runSequence(
    batchId: string,
    configs: AppConfig[],
    runs: Run[],
    args: string[],
  ): Promise<void> {
    for (let i = 0; i < runs.length; i++) {
      const ran = await this.runOne(runs[i].id, configs[i].script, args);
      if (!ran) continue;
      if (this.store.getRun(runs[i].id)?.status !== "success") {
        this.cancelQueued(batchId);
        return;
      }
    }
  }

  private async runOne(runId: string, script: string, args: string[]): Promise<boolean> {
    const run = this.store.getRun(runId);
    if (run?.status !== "queued") return false;
    const selfDeploy = this.apps.find((a) => a.id === run.appId)?.selfDeploy;
    try {
      if (selfDeploy) {
        await this.runner.startDetached(runId, script, args, selfDeployResultPath(this.logDir, runId));
        this.notifyIfFailed(runId, args);
        return true;
      }
      await this.runner.start(runId, script, args);
    } catch (err) {
      console.error("Run failed to start", err);
      this.store.updateRun(runId, { status: "failed", finishedAt: Date.now() });
    }
    this.notifyIfFailed(runId, args);
    return true;
  }

  private notifyIfFailed(runId: string, args: string[]): void {
    const run = this.store.getRun(runId);
    if (!this.notify || run?.status !== "failed") return;
    const appName = this.apps.find((a) => a.id === run.appId)?.name ?? run.appId;
    void this.notify({ run, appName, action: args[0] === "stop" ? "stop" : "deploy" });
  }

  private cancelQueued(batchId: string): void {
    for (const run of this.store.listBatchRuns(batchId)) {
      if (run.status === "queued") this.markCancelled(run.id);
    }
  }

  private markCancelled(runId: string): void {
    this.store.updateRun(runId, { status: "cancelled", finishedAt: Date.now() });
  }
}
