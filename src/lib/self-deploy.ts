import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Run, Store } from "./store";

const GRACE_MS = 15_000;

export const selfDeployUnit = (runId: string) => `shipyard-deploy-${runId}`;
export const selfDeployResultPath = (logDir: string, runId: string) => path.join(logDir, `${runId}.result`);

function systemdUnitActive(unit: string): boolean {
  try {
    execFileSync("systemctl", ["is-active", "--quiet", unit], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

// Reading the unit state can fail briefly (for example during a systemd reload), so a missing job only
// counts as a failure after it has stayed missing for a while.
const INACTIVE_MS = 12_000;

export function applyResultFile(store: Store, run: Run, logDir: string, now: number = Date.now()): boolean {
  try {
    const result = JSON.parse(fs.readFileSync(selfDeployResultPath(logDir, run.id), "utf8"));
    const ok = result.status === "success";
    store.updateRun(run.id, {
      status: ok ? "success" : "failed",
      exitCode: typeof result.exitCode === "number" ? result.exitCode : ok ? 0 : null,
      finishedAt: now,
    });
    return true;
  } catch {
    return false;
  }
}

// A self-deploy outlives this process, so its outcome is read back from the result file the deploy job writes.
export function settleSelfDeploy(
  store: Store,
  run: Run,
  logDir: string,
  isUnitActive: (unit: string) => boolean = systemdUnitActive,
  now: number = Date.now(),
  inactiveSince: Map<string, number> = new Map(),
): boolean {
  // A queued run has no deploy job yet, so a missing job is not a failure.
  if (run.status !== "running") return false;
  if (applyResultFile(store, run, logDir, now)) return true;
  if (isUnitActive(selfDeployUnit(run.id))) {
    inactiveSince.delete(run.id);
    return false;
  }
  if (now - (run.startedAt ?? run.createdAt) <= GRACE_MS) return false;
  const since = inactiveSince.get(run.id) ?? now;
  inactiveSince.set(run.id, since);
  if (now - since < INACTIVE_MS) return false;
  store.updateRun(run.id, { status: "failed", finishedAt: now });
  return true;
}
