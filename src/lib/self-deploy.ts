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

// A self-deploy outlives this process, so its outcome is read back from the result file the deploy job writes.
export function settleSelfDeploy(
  store: Store,
  run: Run,
  logDir: string,
  isUnitActive: (unit: string) => boolean = systemdUnitActive,
  now: number = Date.now(),
): boolean {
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
    // no result yet
  }
  const started = run.startedAt ?? run.createdAt;
  if (now - started > GRACE_MS && !isUnitActive(selfDeployUnit(run.id))) {
    store.updateRun(run.id, { status: "failed", finishedAt: now });
    return true;
  }
  return false;
}
