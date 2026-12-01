import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { RunStatus } from "./schema";
import type { Store } from "./store";

// Deployed apps must not inherit Shipyard's own runtime configuration.
export function scriptEnv(
  env: Record<string, string | undefined> = process.env,
): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(env)) {
    if (key === "NODE_ENV" || /^(AUTH_|SHIPYARD_|npm_|NEXT_|__NEXT_)/i.test(key)) continue;
    out[key] = value;
  }
  if (out.PATH) {
    out.PATH = out.PATH.split(path.delimiter)
      .filter((p) => !/(^|[\\/])node_modules[\\/]\.bin[\\/]?$/.test(p))
      .join(path.delimiter);
  }
  return out;
}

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

  start(runId: string, script: string, args: string[] = []): Promise<void> {
    const run = this.store.getRun(runId);
    if (!run) throw new Error(`Unknown run: ${runId}`);

    const log = fs.createWriteStream(run.logPath, { flags: "a" });
    this.store.updateRun(runId, { status: "running", startedAt: Date.now() });

    return new Promise<void>((resolve) => {
      let finished = false;
      const settle = (status: RunStatus, exitCode: number | null) => {
        this.store.updateRun(runId, { status, exitCode, finishedAt: Date.now() });
        resolve();
      };
      const release = () => {
        const entry = this.active.get(runId);
        if (!entry) return;
        clearTimeout(entry.killTimer);
        this.active.delete(runId);
        return entry;
      };
      const finish = (status: RunStatus, exitCode: number | null, note?: string) => {
        if (finished) return;
        finished = true;
        release();
        if (note) log.write(`${note}\n`);
        log.end(() => settle(status, exitCode));
      };

      // A broken log stream may never fire the end callback, so settle directly.
      log.on("error", () => {
        if (finished) return;
        finished = true;
        const entry = release();
        if (entry) this.signalGroup(entry, "SIGKILL");
        settle("failed", null);
      });

      let child: ChildProcess;
      try {
        child = spawn(script, args, { detached: true, env: scriptEnv() as NodeJS.ProcessEnv, stdio: ["ignore", "pipe", "pipe"] });
      } catch (err) {
        finish("failed", null, `Failed to start: ${(err as Error).message}`);
        return;
      }
      const entry: Active = { child, cancelled: false };
      this.active.set(runId, entry);

      child.stdout!.pipe(log, { end: false });
      child.stderr!.pipe(log, { end: false });
      child.on("error", (err) => finish("failed", null, `Failed to start: ${err.message}`));
      child.on("close", (code) => {
        if (entry.cancelled) finish("cancelled", code, "--- cancelled by user ---");
        else finish(code === 0 ? "success" : "failed", code);
      });
    });
  }

  // Runs the script as its own systemd unit so it survives this process restarting; its result is read back later.
  startDetached(runId: string, script: string, args: string[], resultFile: string): Promise<void> {
    const run = this.store.getRun(runId);
    if (!run) throw new Error(`Unknown run: ${runId}`);
    this.store.updateRun(runId, { status: "running", startedAt: Date.now() });

    return new Promise<void>((resolve) => {
      const fail = () => {
        this.store.updateRun(runId, { status: "failed", finishedAt: Date.now() });
        resolve();
      };
      const child = spawn(
        "sudo",
        [
          "-n",
          "systemd-run",
          "--quiet",
          "--collect",
          `--unit=shipyard-deploy-${runId}`,
          `--property=StandardOutput=append:${run.logPath}`,
          `--property=StandardError=append:${run.logPath}`,
          script,
          ...args,
          "--result",
          resultFile,
          "--log",
          run.logPath,
        ],
        { env: scriptEnv() as NodeJS.ProcessEnv, stdio: "ignore" },
      );
      child.on("error", fail);
      child.on("close", (code) => (code === 0 ? resolve() : fail()));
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
