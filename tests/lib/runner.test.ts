import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { openDb } from "@/lib/db";
import { Runner, scriptEnv } from "@/lib/runner";
import { Store } from "@/lib/store";
import { makeScript, tmpDir, waitFor } from "../helpers";

let dir: string;
let store: Store;
let runner: Runner;

beforeEach(() => {
  dir = tmpDir();
  fs.mkdirSync(path.join(dir, "logs"));
  store = new Store(openDb(":memory:"));
  runner = new Runner(store, 300);
});

function newRun() {
  return store.createRun({
    appId: "a",
    batchId: store.createBatch("parallel"),
    logDir: path.join(dir, "logs"),
  });
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const logHas = (file: string, text: string) =>
  fs.existsSync(file) && fs.readFileSync(file, "utf8").includes(text);

describe("scriptEnv", () => {
  it("drops Shipyard-specific variables and node_modules/.bin PATH entries", () => {
    const env = scriptEnv({
      NODE_ENV: "production",
      AUTH_SECRET: "s",
      SHIPYARD_X: "1",
      npm_lifecycle_event: "start",
      NEXT_RUNTIME: "nodejs",
      __NEXT_PRIVATE_X: "1",
      HOME: "/home/u",
      PATH: "/app/node_modules/.bin:/usr/bin:/bin:node_modules/.bin",
    });
    expect(env).toEqual({ HOME: "/home/u", PATH: "/usr/bin:/bin" });
  });
});

describe("Runner", () => {
  it("does not pass Shipyard's environment to scripts", async () => {
    const penv = process.env as Record<string, string | undefined>;
    const saved = { NODE_ENV: penv.NODE_ENV, AUTH_SECRET: penv.AUTH_SECRET };
    Object.assign(penv, { NODE_ENV: "production", AUTH_SECRET: "x" });
    try {
      const run = newRun();
      await runner.start(run.id, makeScript(dir, "env.sh", 'echo "n=${NODE_ENV-unset} a=${AUTH_SECRET-unset}"'));
      expect(fs.readFileSync(store.getRun(run.id)!.logPath, "utf8")).toContain("n=unset a=unset");
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete penv[k];
        else penv[k] = v;
      }
    }
  });

  it("captures stdout and stderr and marks success", async () => {
    const run = newRun();
    const script = makeScript(dir, "ok.sh", "echo out; echo err >&2");
    await runner.start(run.id, script);
    const done = store.getRun(run.id)!;
    expect(done.status).toBe("success");
    expect(done.exitCode).toBe(0);
    expect(done.startedAt).not.toBeNull();
    expect(done.finishedAt).not.toBeNull();
    const log = fs.readFileSync(done.logPath, "utf8");
    expect(log).toContain("out");
    expect(log).toContain("err");
  });

  it("marks a non-zero exit as failed with the exit code", async () => {
    const run = newRun();
    await runner.start(run.id, makeScript(dir, "bad.sh", "exit 3"));
    expect(store.getRun(run.id)).toMatchObject({ status: "failed", exitCode: 3 });
  });

  it("marks a script that cannot start as failed", async () => {
    const run = newRun();
    await runner.start(run.id, path.join(dir, "missing.sh"));
    expect(store.getRun(run.id)?.status).toBe("failed");
    expect(fs.readFileSync(run.logPath, "utf8")).toContain("Failed to start");
  });

  it("cancels the whole process group", async () => {
    const run = newRun();
    const pidFile = path.join(dir, "sleep.pid");
    const script = makeScript(dir, "slow.sh", `sleep 30 & echo $! > ${pidFile}; echo ready; wait`);
    const finished = runner.start(run.id, script);
    await waitFor(() => logHas(run.logPath, "ready"));
    const sleepPid = Number(fs.readFileSync(pidFile, "utf8"));
    expect(alive(sleepPid)).toBe(true);

    expect(runner.cancel(run.id)).toBe(true);
    await finished;

    expect(store.getRun(run.id)?.status).toBe("cancelled");
    expect(fs.readFileSync(run.logPath, "utf8")).toContain("--- cancelled by user ---");
    await waitFor(() => !alive(sleepPid));
  });

  it("escalates to SIGKILL when the script ignores SIGTERM", async () => {
    const run = newRun();
    const script = makeScript(dir, "stubborn.sh", "trap '' TERM; echo ready; while true; do sleep 1; done");
    const finished = runner.start(run.id, script);
    await waitFor(() => logHas(run.logPath, "ready"));
    runner.cancel(run.id);
    await finished;
    expect(store.getRun(run.id)?.status).toBe("cancelled");
  });

  it("returns false when cancelling an inactive run", () => {
    expect(runner.cancel("nope")).toBe(false);
  });

  it("is inactive and not cancellable once the run has finished", async () => {
    const run = newRun();
    await runner.start(run.id, makeScript(dir, "quick.sh", "echo hi"));
    expect(runner.isActive(run.id)).toBe(false);
    expect(runner.cancel(run.id)).toBe(false);
  });

  it("does not leave a kill timer when cancel races the child exit", async () => {
    const run = newRun();
    const finished = runner.start(run.id, makeScript(dir, "race.sh", "exit 0"));
    await waitFor(() => !runner.isActive(run.id));
    expect(runner.cancel(run.id)).toBe(false);
    await finished;
    expect(store.getRun(run.id)?.status).toBe("success");
  });

  it("marks the run failed when the log file cannot be written", async () => {
    const run = newRun();
    fs.rmSync(path.join(dir, "logs"), { recursive: true });
    await runner.start(run.id, makeScript(dir, "nolog.sh", "sleep 30"));
    expect(store.getRun(run.id)?.status).toBe("failed");
    expect(runner.isActive(run.id)).toBe(false);
  });
});
