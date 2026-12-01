import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import type { RunStatus } from "./schema";
import type { Store } from "./store";

type Active = { child: ChildProcess; cancelled: boolean; killTimer?: NodeJS.Timeout };

export class Runner {
  private active = new Map<string, Active>();

  constructor(
    private store: Store,
    private killGraceMs = 10_000,
  ) {}

  isActive(runId: string): boolean {
    return this.active.has(runId);
  }

  start(runId: string, script: string): Promise<void> {
    const run = this.store.getRun(runId);
    if (!run) throw new Error(`Unknown run: ${runId}`);

    const log = fs.createWriteStream(run.logPath, { flags: "a" });
    this.store.updateRun(runId, { status: "running", startedAt: Date.now() });

    return new Promise<void>((resolve) => {
      let finished = false;
      const finish = (status: RunStatus, exitCode: number | null, note?: string) => {
        if (finished) return;
        finished = true;
        if (note) log.write(`${note}\n`);
        log.end(() => {
          this.store.updateRun(runId, { status, exitCode, finishedAt: Date.now() });
          this.active.delete(runId);
          resolve();
        });
      };

      const child = spawn(script, [], { detached: true, stdio: ["ignore", "pipe", "pipe"] });
      const entry: Active = { child, cancelled: false };
      this.active.set(runId, entry);

      child.stdout.pipe(log, { end: false });
      child.stderr.pipe(log, { end: false });
      child.on("error", (err) => finish("failed", null, `Failed to start: ${err.message}`));
      child.on("close", (code) => {
        clearTimeout(entry.killTimer);
        if (entry.cancelled) finish("cancelled", code, "--- cancelled by user ---");
        else finish(code === 0 ? "success" : "failed", code);
      });
    });
  }

  cancel(runId: string): boolean {
    const entry = this.active.get(runId);
    if (!entry) return false;
    if (entry.cancelled) return true;
    entry.cancelled = true;
    this.signalGroup(entry, "SIGTERM");
    entry.killTimer = setTimeout(() => this.signalGroup(entry, "SIGKILL"), this.killGraceMs);
    return true;
  }

  private signalGroup(entry: Active, signal: NodeJS.Signals): void {
    try {
      process.kill(-entry.child.pid!, signal);
    } catch {
      // group already gone
    }
  }
}
