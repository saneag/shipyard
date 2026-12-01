# Shipyard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build Shipyard, a single-user web app that runs my `~/bin` deploy scripts for my websites from buttons, in parallel or in sequence, with live logs, run history, `/version` status and cancel.

**Architecture:** One Next.js app (App Router, TypeScript). Route handlers drive a `Runner` (spawns scripts in their own process group) and a `Scheduler` (parallel and sequence batches). SQLite (Drizzle) stores runs and batches; logs are files that an SSE endpoint tails. Auth.js with GitHub OAuth, allowing one GitHub user.

**Tech Stack:** Next.js (App Router), TypeScript, better-sqlite3, drizzle-orm, yaml, zod, next-auth@beta (Auth.js v5), Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-01-shipyard-design.md`

## Global Constraints

- Scripts are spawned with `spawn(script, [])`, never through a shell string, and never from a client-supplied path. The client sends only `appId` values.
- Every script path in `apps.yaml` must exist, be executable, and resolve lexically inside the bin directory (`~/bin` by default).
- Run statuses are exactly: `queued`, `running`, `success`, `failed`, `cancelled`.
- Cancel sends `SIGTERM` to the process group, then `SIGKILL` after 10 seconds.
- GitHub sign-in accepts only the user in `SHIPYARD_ALLOWED_GITHUB_ID` (preferred) or `SHIPYARD_ALLOWED_GITHUB_LOGIN`. With neither set, everyone is denied.
- POST routes check the `Origin` header. Session cookies are `Secure` and `SameSite=Lax` (Auth.js defaults behind HTTPS).
- Secrets live in `.env` (gitignored), never in the repo.
- Never run the full test suite in parallel. Vitest runs with one worker (`fileParallelism: false`). Run only the test file for the task you are working on.
- Code comments are 3 lines at most, and only where needed.
- Work on branch `mvp` (no prefix). Commits use the repo's local git identity (`saneag <garstea2002@mail.ru>`) and carry no co-author trailer.
- Do not `git push` without asking me first.

## File Structure

```
apps.example.yaml
.env.example
next.config.ts
vitest.config.ts
playwright.config.ts
README.md
deploy/shipyard.service        systemd user unit
deploy/nginx.conf              reverse proxy + rate limit
src/auth.ts                    Auth.js config
src/middleware.ts              session gate
src/lib/config.ts              apps.yaml loader/validator
src/lib/schema.ts              Drizzle tables, status constants
src/lib/db.ts                  open SQLite, create tables
src/lib/store.ts               run/batch repository
src/lib/runner.ts              spawn, log, cancel
src/lib/scheduler.ts           parallel/sequence batches, cancel
src/lib/version.ts             fetch an app's /version
src/lib/log-tail.ts            incremental log reader
src/lib/allowlist.ts           GitHub user allowlist
src/lib/origin.ts              Origin check
src/lib/rate-limit.ts          fixed-window limiter
src/lib/guard.ts               session + origin + rate limit for route handlers
src/lib/http.ts                error mapping, public run shape
src/lib/services.ts            singleton wiring
src/app/login/page.tsx
src/app/page.tsx
src/app/layout.tsx
src/app/globals.css
src/app/api/auth/[...nextauth]/route.ts
src/app/api/apps/route.ts
src/app/api/batches/route.ts
src/app/api/batches/[id]/cancel/route.ts
src/app/api/runs/route.ts
src/app/api/runs/[id]/cancel/route.ts
src/app/api/runs/[id]/stream/route.ts
src/components/Dashboard.tsx
src/components/AppCard.tsx
src/components/LogViewer.tsx
src/components/RunHistory.tsx
tests/helpers.ts
tests/lib/*.test.ts
tests/api/*.test.ts
tests/e2e/*.spec.ts, tests/e2e/fixtures/*
```

---

### Task 1: Project scaffold

**Files:**
- Create: Next.js scaffold, `vitest.config.ts`, `.env.example`, `apps.example.yaml`
- Modify: `package.json`, `.gitignore`, `next.config.ts`

**Interfaces:**
- Produces: working `npm run dev`, `npm run build`, `npx vitest run`; path alias `@/*` to `src/*`.

- [ ] **Step 1: Create the branch and scaffold**

```bash
cd /Users/end51160/Developer/me/shipyard
git switch -c mvp
npx create-next-app@latest . --ts --app --src-dir --eslint --no-tailwind --import-alias "@/*" --use-npm --yes
```

Expected: scaffold files appear and `docs/` is untouched. If it refuses because the directory is not empty, scaffold into `/tmp/shipyard-scaffold` and copy everything except `.git` into the repo.

- [ ] **Step 2: Install dependencies**

```bash
npm install better-sqlite3 drizzle-orm yaml zod next-auth@beta
npm install -D vitest @types/better-sqlite3 @playwright/test
```

- [ ] **Step 3: Configure Next, Vitest, scripts and ignores**

`next.config.ts`:

```ts
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["better-sqlite3"],
};

export default nextConfig;
```

`vitest.config.ts`:

```ts
import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    fileParallelism: false,
    pool: "forks",
    poolOptions: { forks: { singleFork: true } },
    testTimeout: 15_000,
  },
});
```

In `package.json` add scripts `"test": "vitest run"` and `"test:e2e": "playwright test"`.

Append to `.gitignore`:

```
data/
.e2e-data/
tests/e2e/fixtures/out.txt
.env
.env.local
apps.yaml
test-results/
playwright-report/
```

`.env.example`:

```
AUTH_SECRET=generate-with-openssl-rand-base64-32
AUTH_GITHUB_ID=github-oauth-app-client-id
AUTH_GITHUB_SECRET=github-oauth-app-client-secret
AUTH_URL=https://shipyard.example.com
AUTH_TRUST_HOST=true
SHIPYARD_ALLOWED_GITHUB_ID=
SHIPYARD_ALLOWED_GITHUB_LOGIN=saneag
SHIPYARD_CONFIG=./apps.yaml
SHIPYARD_BIN_DIR=~/bin
SHIPYARD_DATA_DIR=./data
```

`apps.example.yaml`:

```yaml
apps:
  - id: blog
    name: Blog
    script: ~/bin/deploy-blog.sh
    versionUrl: https://blog.example.com/version
```

- [ ] **Step 4: Verify**

Run: `npx tsc --noEmit && npm run lint`
Expected: no errors.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "chore: scaffold Next.js app with Vitest"
```

---

### Task 2: Config loader

**Files:**
- Create: `src/lib/config.ts`, `tests/helpers.ts`
- Test: `tests/lib/config.test.ts`

**Interfaces:**
- Produces:
  - `type AppConfig = { id: string; name: string; script: string; versionUrl: string }`
  - `loadConfig(configPath: string, binDir: string): AppConfig[]`, which throws `Error` with a clear message on any invalid entry. Returned `script` is an absolute path.
  - Test helpers: `tmpDir(): string`, `makeScript(dir: string, name: string, body: string): string` (writes an executable bash script, returns its path), `waitFor(fn: () => boolean | Promise<boolean>, timeoutMs?: number): Promise<void>`.

- [ ] **Step 1: Write helpers**

`tests/helpers.ts`:

```ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function tmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "shipyard-"));
}

export function makeScript(dir: string, name: string, body: string): string {
  const file = path.join(dir, name);
  fs.writeFileSync(file, `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  return file;
}

export async function waitFor(
  fn: () => boolean | Promise<boolean>,
  timeoutMs = 5000,
): Promise<void> {
  const start = Date.now();
  while (!(await fn())) {
    if (Date.now() - start > timeoutMs) throw new Error("waitFor timed out");
    await new Promise((r) => setTimeout(r, 25));
  }
}
```

- [ ] **Step 2: Write the failing tests**

`tests/lib/config.test.ts`:

```ts
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { makeScript, tmpDir } from "../helpers";

function setup(yaml: (script: string) => string) {
  const dir = tmpDir();
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  const script = makeScript(bin, "deploy.sh", "echo hi");
  const cfg = path.join(dir, "apps.yaml");
  fs.writeFileSync(cfg, yaml(script));
  return { dir, bin, script, cfg };
}

const app = (script: string, id = "blog") =>
  `  - id: ${id}\n    name: Blog\n    script: ${script}\n    versionUrl: http://localhost:1/version\n`;

describe("loadConfig", () => {
  it("loads a valid app", () => {
    const { cfg, bin, script } = setup((s) => `apps:\n${app(s)}`);
    expect(loadConfig(cfg, bin)).toEqual([
      { id: "blog", name: "Blog", script, versionUrl: "http://localhost:1/version" },
    ]);
  });

  it("rejects duplicate ids", () => {
    const { cfg, bin } = setup((s) => `apps:\n${app(s)}${app(s)}`);
    expect(() => loadConfig(cfg, bin)).toThrow(/Duplicate app id: blog/);
  });

  it("rejects a script outside the bin dir", () => {
    const { cfg, bin, dir } = setup((s) => `apps:\n${app(s)}`);
    const outside = makeScript(dir, "evil.sh", "echo no");
    fs.writeFileSync(cfg, `apps:\n${app(outside)}`);
    expect(() => loadConfig(cfg, bin)).toThrow(/must be inside/);
  });

  it("rejects a path that escapes with ..", () => {
    const { cfg, bin, dir } = setup((s) => `apps:\n${app(s)}`);
    makeScript(dir, "evil.sh", "echo no");
    fs.writeFileSync(cfg, `apps:\n${app(path.join(bin, "..", "evil.sh"))}`);
    expect(() => loadConfig(cfg, bin)).toThrow(/must be inside/);
  });

  it("rejects a missing script", () => {
    const { cfg, bin } = setup((s) => `apps:\n${app(s + ".missing")}`);
    expect(() => loadConfig(cfg, bin)).toThrow(/not found/);
  });

  it("rejects a non-executable script", () => {
    const { cfg, bin, script } = setup((s) => `apps:\n${app(s)}`);
    fs.chmodSync(script, 0o644);
    expect(() => loadConfig(cfg, bin)).toThrow(/not executable/);
  });

  it("rejects an invalid id", () => {
    const { cfg, bin } = setup((s) => `apps:\n${app(s, "Bad Id")}`);
    expect(() => loadConfig(cfg, bin)).toThrow();
  });
});
```

- [ ] **Step 3: Run to verify failure**

Run: `npx vitest run tests/lib/config.test.ts`
Expected: FAIL, module `@/lib/config` not found.

- [ ] **Step 4: Implement**

`src/lib/config.ts`:

```ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parse } from "yaml";
import { z } from "zod";

const AppSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/, "id must be lowercase letters, digits, dashes"),
  name: z.string().min(1),
  script: z.string().min(1),
  versionUrl: z.string().url(),
});
const FileSchema = z.object({ apps: z.array(AppSchema).min(1) });

export type AppConfig = z.infer<typeof AppSchema>;

function expandHome(p: string): string {
  return p === "~" || p.startsWith("~/") ? path.join(os.homedir(), p.slice(1)) : p;
}

export function loadConfig(configPath: string, binDir: string): AppConfig[] {
  const parsed = FileSchema.parse(parse(fs.readFileSync(configPath, "utf8")));
  const root = path.resolve(expandHome(binDir));
  const seen = new Set<string>();

  return parsed.apps.map((app) => {
    if (seen.has(app.id)) throw new Error(`Duplicate app id: ${app.id}`);
    seen.add(app.id);

    const script = path.resolve(expandHome(app.script));
    if (!script.startsWith(root + path.sep)) {
      throw new Error(`Script for ${app.id} must be inside ${root}`);
    }
    if (!fs.existsSync(script) || !fs.statSync(script).isFile()) {
      throw new Error(`Script not found for ${app.id}: ${script}`);
    }
    try {
      fs.accessSync(script, fs.constants.X_OK);
    } catch {
      throw new Error(`Script for ${app.id} is not executable: ${script}`);
    }
    return { ...app, script };
  });
}
```

- [ ] **Step 5: Run to verify pass**

Run: `npx vitest run tests/lib/config.test.ts`
Expected: PASS (7 tests).

- [ ] **Step 6: Commit**

```bash
git add src/lib/config.ts tests
git commit -m "feat: load and validate apps.yaml"
```

---

### Task 3: Database and store

**Files:**
- Create: `src/lib/schema.ts`, `src/lib/db.ts`, `src/lib/store.ts`
- Test: `tests/lib/store.test.ts`

**Interfaces:**
- Produces:
  - `RUN_STATUSES`, `type RunStatus`, `isTerminal(status: RunStatus): boolean`
  - `type BatchMode = "parallel" | "sequence"`
  - `type Run = { id: string; appId: string; batchId: string; status: RunStatus; exitCode: number | null; startedAt: number | null; finishedAt: number | null; logPath: string; createdAt: number }`
  - `openDb(file: string): Db` (`":memory:"` allowed)
  - `class Store` with: `createBatch(mode: BatchMode): string`, `getBatch(id): {id; mode; createdAt} | undefined`, `createRun(input: { appId: string; batchId: string; logDir: string }): Run`, `getRun(id): Run | undefined`, `updateRun(id, patch: Partial<Pick<Run, "status" | "exitCode" | "startedAt" | "finishedAt">>): void`, `listRuns(opts?: { appId?: string; limit?: number }): Run[]` (newest first), `listBatchRuns(batchId): Run[]` (oldest first), `activeRunForApp(appId): Run | undefined`, `lastRunForApp(appId): Run | undefined`, `failOrphans(): number`.

- [ ] **Step 1: Write the failing tests**

`tests/lib/store.test.ts`:

```ts
import { beforeEach, describe, expect, it } from "vitest";
import { openDb } from "@/lib/db";
import { Store } from "@/lib/store";

let store: Store;
beforeEach(() => {
  store = new Store(openDb(":memory:"));
});

describe("Store", () => {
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
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run tests/lib/store.test.ts`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement schema, db, store**

`src/lib/schema.ts`:

```ts
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const RUN_STATUSES = ["queued", "running", "success", "failed", "cancelled"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];
export type BatchMode = "parallel" | "sequence";

export function isTerminal(status: RunStatus): boolean {
  return status !== "queued" && status !== "running";
}

export const batches = sqliteTable("batches", {
  id: text("id").primaryKey(),
  mode: text("mode", { enum: ["parallel", "sequence"] }).notNull(),
  createdAt: integer("created_at").notNull(),
});

export const runs = sqliteTable("runs", {
  id: text("id").primaryKey(),
  appId: text("app_id").notNull(),
  batchId: text("batch_id").notNull(),
  status: text("status", { enum: RUN_STATUSES }).notNull(),
  exitCode: integer("exit_code"),
  startedAt: integer("started_at"),
  finishedAt: integer("finished_at"),
  logPath: text("log_path").notNull(),
  createdAt: integer("created_at").notNull(),
});

export type Run = typeof runs.$inferSelect;
```

`src/lib/db.ts`:

```ts
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import * as schema from "./schema";

export function openDb(file: string) {
  const sqlite = new Database(file);
  sqlite.pragma("journal_mode = WAL");
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS batches (
      id TEXT PRIMARY KEY,
      mode TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS runs (
      id TEXT PRIMARY KEY,
      app_id TEXT NOT NULL,
      batch_id TEXT NOT NULL,
      status TEXT NOT NULL,
      exit_code INTEGER,
      started_at INTEGER,
      finished_at INTEGER,
      log_path TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS runs_app_idx ON runs (app_id);
    CREATE INDEX IF NOT EXISTS runs_batch_idx ON runs (batch_id);
  `);
  return drizzle(sqlite, { schema });
}

export type Db = ReturnType<typeof openDb>;
```

`src/lib/store.ts`:

```ts
import { randomUUID } from "node:crypto";
import path from "node:path";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "./db";
import { batches, runs, type BatchMode, type Run } from "./schema";

export type { Run } from "./schema";

type RunPatch = Partial<Pick<Run, "status" | "exitCode" | "startedAt" | "finishedAt">>;

export class Store {
  constructor(private db: Db) {}

  createBatch(mode: BatchMode): string {
    const id = randomUUID();
    this.db.insert(batches).values({ id, mode, createdAt: Date.now() }).run();
    return id;
  }

  getBatch(id: string) {
    return this.db.select().from(batches).where(eq(batches.id, id)).get();
  }

  createRun(input: { appId: string; batchId: string; logDir: string }): Run {
    const id = randomUUID();
    const row: Run = {
      id,
      appId: input.appId,
      batchId: input.batchId,
      status: "queued",
      exitCode: null,
      startedAt: null,
      finishedAt: null,
      logPath: path.join(input.logDir, `${id}.log`),
      createdAt: Date.now(),
    };
    this.db.insert(runs).values(row).run();
    return row;
  }

  getRun(id: string): Run | undefined {
    return this.db.select().from(runs).where(eq(runs.id, id)).get();
  }

  updateRun(id: string, patch: RunPatch): void {
    this.db.update(runs).set(patch).where(eq(runs.id, id)).run();
  }

  listRuns(opts: { appId?: string; limit?: number } = {}): Run[] {
    return this.db
      .select()
      .from(runs)
      .where(opts.appId ? eq(runs.appId, opts.appId) : undefined)
      .orderBy(desc(runs.createdAt), desc(sql`rowid`))
      .limit(opts.limit ?? 50)
      .all();
  }

  listBatchRuns(batchId: string): Run[] {
    return this.db
      .select()
      .from(runs)
      .where(eq(runs.batchId, batchId))
      .orderBy(asc(runs.createdAt), asc(sql`rowid`))
      .all();
  }

  activeRunForApp(appId: string): Run | undefined {
    return this.db
      .select()
      .from(runs)
      .where(and(eq(runs.appId, appId), inArray(runs.status, ["queued", "running"])))
      .get();
  }

  lastRunForApp(appId: string): Run | undefined {
    return this.listRuns({ appId, limit: 1 })[0];
  }

  failOrphans(): number {
    return this.db
      .update(runs)
      .set({ status: "failed", finishedAt: Date.now() })
      .where(inArray(runs.status, ["queued", "running"]))
      .run().changes;
  }
}
```

- [ ] **Step 4: Run to verify pass**

Run: `npx vitest run tests/lib/store.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add src/lib tests
git commit -m "feat: add SQLite store for runs and batches"
```

---

### Task 4: Runner

**Files:**
- Create: `src/lib/runner.ts`
- Test: `tests/lib/runner.test.ts`

**Interfaces:**
- Consumes: `Store`, `Run` (Task 3); `makeScript`, `tmpDir`, `waitFor` (Task 2).
- Produces: `class Runner` with:
  - `constructor(store: Store, killGraceMs = 10_000)`
  - `start(runId: string, script: string): Promise<void>` sets the run `running`, spawns detached, appends stdout and stderr to `run.logPath`, resolves after the run reaches a terminal status. Cancelled runs end `cancelled` and the log gets the line `--- cancelled by user ---`.
  - `cancel(runId: string): boolean` returns `true` if the run was active.
  - `isActive(runId: string): boolean`
- The log directory must exist before `start` is called (the Scheduler creates it).

- [ ] **Step 1: Write the failing tests**

`tests/lib/runner.test.ts`:

```ts
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { openDb } from "@/lib/db";
import { Runner } from "@/lib/runner";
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

describe("Runner", () => {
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
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run tests/lib/runner.test.ts`
Expected: FAIL, `@/lib/runner` not found.

- [ ] **Step 3: Implement**

`src/lib/runner.ts`:

```ts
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
```

- [ ] **Step 4: Run to verify pass**

Run: `npx vitest run tests/lib/runner.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
git add src/lib/runner.ts tests/lib/runner.test.ts
git commit -m "feat: add script runner with process-group cancel"
```

---

### Task 5: Scheduler (parallel, sequence, cancel)

**Files:**
- Create: `src/lib/scheduler.ts`
- Test: `tests/lib/scheduler.test.ts`

**Interfaces:**
- Consumes: `Store`, `Runner`, `AppConfig`, `BatchMode`.
- Produces:
  - `class ValidationError extends Error`, `class ConflictError extends Error`
  - `class Scheduler` with:
    - `constructor(store: Store, runner: Runner, apps: AppConfig[], logDir: string)` (creates `logDir`)
    - `startBatch(appIds: string[], mode: BatchMode): { batchId: string; runIds: string[]; done: Promise<void> }`. Throws `ValidationError` for empty or unknown ids, `ConflictError` if any app already has a queued or running run. Duplicate ids are collapsed.
    - `cancelRun(runId: string): "cancelled" | "not_found" | "not_active"`
    - `cancelBatch(batchId: string): "cancelled" | "not_found"`
  - Sequence semantics: runs go in the order of `appIds`. After a run that actually ran ends in anything but `success`, all remaining queued runs in the batch become `cancelled`. A queued run cancelled on its own is skipped and the batch continues.

- [ ] **Step 1: Write the failing tests**

`tests/lib/scheduler.test.ts`:

```ts
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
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
  it("validates input", () => {
    setup((o) => [app("a", `echo a >> ${o}`)]);
    expect(() => scheduler.startBatch([], "parallel")).toThrow(ValidationError);
    expect(() => scheduler.startBatch(["zzz"], "parallel")).toThrow(ValidationError);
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
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run tests/lib/scheduler.test.ts`
Expected: FAIL, `@/lib/scheduler` not found.

- [ ] **Step 3: Implement**

`src/lib/scheduler.ts`:

```ts
import fs from "node:fs";
import type { AppConfig } from "./config";
import type { Runner } from "./runner";
import type { BatchMode } from "./schema";
import type { Run, Store } from "./store";

export class ValidationError extends Error {}
export class ConflictError extends Error {}

export class Scheduler {
  constructor(
    private store: Store,
    private runner: Runner,
    private apps: AppConfig[],
    private logDir: string,
  ) {
    fs.mkdirSync(this.logDir, { recursive: true });
  }

  startBatch(appIds: string[], mode: BatchMode) {
    const unique = [...new Set(appIds)];
    if (unique.length === 0) throw new ValidationError("No apps selected");
    const configs = unique.map((id) => {
      const found = this.apps.find((a) => a.id === id);
      if (!found) throw new ValidationError(`Unknown app: ${id}`);
      return found;
    });
    for (const a of configs) {
      if (this.store.activeRunForApp(a.id)) {
        throw new ConflictError(`${a.name} already has a run in progress`);
      }
    }

    const batchId = this.store.createBatch(mode);
    const runs = configs.map((a) =>
      this.store.createRun({ appId: a.id, batchId, logDir: this.logDir }),
    );
    const execution =
      mode === "parallel" ? this.runParallel(configs, runs) : this.runSequence(batchId, configs, runs);
    const done = execution.catch((err) => console.error("Batch failed", err));
    return { batchId, runIds: runs.map((r) => r.id), done };
  }

  cancelRun(runId: string): "cancelled" | "not_found" | "not_active" {
    const run = this.store.getRun(runId);
    if (!run) return "not_found";
    if (run.status === "queued") {
      this.markCancelled(run.id);
      return "cancelled";
    }
    if (run.status === "running") {
      this.runner.cancel(run.id);
      return "cancelled";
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

  private async runParallel(configs: AppConfig[], runs: Run[]): Promise<void> {
    await Promise.all(runs.map((run, i) => this.runOne(run.id, configs[i].script)));
  }

  private async runSequence(batchId: string, configs: AppConfig[], runs: Run[]): Promise<void> {
    for (let i = 0; i < runs.length; i++) {
      const ran = await this.runOne(runs[i].id, configs[i].script);
      if (!ran) continue;
      if (this.store.getRun(runs[i].id)?.status !== "success") {
        this.cancelQueued(batchId);
        return;
      }
    }
  }

  private async runOne(runId: string, script: string): Promise<boolean> {
    if (this.store.getRun(runId)?.status !== "queued") return false;
    try {
      await this.runner.start(runId, script);
    } catch (err) {
      console.error("Run failed to start", err);
      this.store.updateRun(runId, { status: "failed", finishedAt: Date.now() });
    }
    return true;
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
```

- [ ] **Step 4: Run to verify pass**

Run: `npx vitest run tests/lib/scheduler.test.ts`
Expected: PASS (8 tests).

- [ ] **Step 5: Commit**

```bash
git add src/lib/scheduler.ts tests/lib/scheduler.test.ts
git commit -m "feat: add batch scheduler with sequence and cancel semantics"
```

---

### Task 6: Version fetch and log tail

**Files:**
- Create: `src/lib/version.ts`, `src/lib/log-tail.ts`
- Test: `tests/lib/version.test.ts`, `tests/lib/log-tail.test.ts`

**Interfaces:**
- Produces:
  - `type VersionInfo = { ok: true; data: Record<string, unknown> } | { ok: false; error: string }`
  - `fetchVersion(url: string, timeoutMs = 3000): Promise<VersionInfo>`
  - `class LogTail` with `constructor(path: string)` and `read(): string`, which returns text appended since the last call (UTF-8 safe across chunk boundaries) and `""` if the file does not exist yet.

- [ ] **Step 1: Write the failing tests**

`tests/lib/version.test.ts`:

```ts
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { fetchVersion } from "@/lib/version";

let server: http.Server;
afterEach(() => new Promise<void>((r) => server.close(() => r())));

async function serve(handler: http.RequestListener): Promise<string> {
  server = http.createServer(handler);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/version`;
}

describe("fetchVersion", () => {
  it("returns the parsed JSON object", async () => {
    const url = await serve((_, res) => res.end(JSON.stringify({ commit: "abc", environment: "prod" })));
    expect(await fetchVersion(url)).toEqual({ ok: true, data: { commit: "abc", environment: "prod" } });
  });

  it("reports a non-200 response", async () => {
    const url = await serve((_, res) => {
      res.statusCode = 500;
      res.end("boom");
    });
    expect(await fetchVersion(url)).toEqual({ ok: false, error: "HTTP 500" });
  });

  it("reports invalid JSON and non-object JSON", async () => {
    let body = "not json";
    const url = await serve((_, res) => res.end(body));
    expect((await fetchVersion(url)).ok).toBe(false);
    body = "[1,2]";
    expect((await fetchVersion(url)).ok).toBe(false);
  });

  it("times out", async () => {
    const url = await serve(() => {});
    expect((await fetchVersion(url, 150)).ok).toBe(false);
    server.closeAllConnections();
  });

  it("reports an unreachable host", async () => {
    server = http.createServer();
    expect((await fetchVersion("http://127.0.0.1:1/version", 500)).ok).toBe(false);
  });
});
```

`tests/lib/log-tail.test.ts`:

```ts
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LogTail } from "@/lib/log-tail";
import { tmpDir } from "../helpers";

describe("LogTail", () => {
  it("returns empty text for a missing file", () => {
    expect(new LogTail(path.join(tmpDir(), "nope.log")).read()).toBe("");
  });

  it("returns only new text on each read", () => {
    const file = path.join(tmpDir(), "a.log");
    const tail = new LogTail(file);
    fs.writeFileSync(file, "one\n");
    expect(tail.read()).toBe("one\n");
    expect(tail.read()).toBe("");
    fs.appendFileSync(file, "two\n");
    expect(tail.read()).toBe("two\n");
  });

  it("keeps multi-byte characters split across reads intact", () => {
    const file = path.join(tmpDir(), "b.log");
    const tail = new LogTail(file);
    fs.writeFileSync(file, Buffer.from([0xc3]));
    expect(tail.read()).toBe("");
    fs.appendFileSync(file, Buffer.from([0xa9]));
    expect(tail.read()).toBe("é");
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run tests/lib/version.test.ts`, then `npx vitest run tests/lib/log-tail.test.ts`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement**

`src/lib/version.ts`:

```ts
export type VersionInfo =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; error: string };

export async function fetchVersion(url: string, timeoutMs = 3000): Promise<VersionInfo> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), cache: "no-store" });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const data: unknown = await res.json();
    if (typeof data !== "object" || data === null || Array.isArray(data)) {
      return { ok: false, error: "Unexpected /version response" };
    }
    return { ok: true, data: data as Record<string, unknown> };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Request failed" };
  }
}
```

`src/lib/log-tail.ts`:

```ts
import fs from "node:fs";

export class LogTail {
  private offset = 0;
  private decoder = new TextDecoder();

  constructor(private path: string) {}

  read(): string {
    let fd: number;
    try {
      fd = fs.openSync(this.path, "r");
    } catch {
      return "";
    }
    try {
      const size = fs.fstatSync(fd).size;
      if (size <= this.offset) return "";
      const buf = Buffer.alloc(size - this.offset);
      fs.readSync(fd, buf, 0, buf.length, this.offset);
      this.offset = size;
      return this.decoder.decode(buf, { stream: true });
    } finally {
      fs.closeSync(fd);
    }
  }
}
```

- [ ] **Step 4: Run to verify pass**

Run: `npx vitest run tests/lib/version.test.ts`, then `npx vitest run tests/lib/log-tail.test.ts`
Expected: PASS (5 and 3 tests).

- [ ] **Step 5: Commit**

```bash
git add src/lib/version.ts src/lib/log-tail.ts tests/lib
git commit -m "feat: add /version fetcher and log tail"
```

---

### Task 7: Auth and request guards

**Files:**
- Create: `src/lib/allowlist.ts`, `src/lib/origin.ts`, `src/lib/rate-limit.ts`, `src/lib/guard.ts`, `src/auth.ts`, `src/middleware.ts`, `src/app/api/auth/[...nextauth]/route.ts`, `src/app/login/page.tsx`
- Test: `tests/lib/allowlist.test.ts`, `tests/lib/origin.test.ts`, `tests/lib/rate-limit.test.ts`

**Interfaces:**
- Produces:
  - `type GithubIdentity = { id?: string | number | null; login?: string | null }`
  - `isAllowedGithubUser(identity: GithubIdentity | null | undefined, env?: Record<string, string | undefined>): boolean`
  - `isSameOrigin(origin: string | null, host: string | null): boolean`
  - `class RateLimiter` with `constructor(limit: number, windowMs: number, now?: () => number)` and `hit(key: string): boolean` (`false` when over the limit)
  - `guardRequest(req: Request): Promise<Response | null>` returns a 401, 403 or 429 `Response`, or `null` when the request may proceed. Session identity is `{ id, login }` on `session.user`.
  - `@/auth` exports `handlers`, `auth`, `signIn`, `signOut`.

- [ ] **Step 1: Write the failing tests**

`tests/lib/allowlist.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { isAllowedGithubUser } from "@/lib/allowlist";

describe("isAllowedGithubUser", () => {
  it("denies everyone when nothing is configured", () => {
    expect(isAllowedGithubUser({ id: 1, login: "me" }, {})).toBe(false);
  });

  it("matches by id when SHIPYARD_ALLOWED_GITHUB_ID is set, ignoring login", () => {
    const env = { SHIPYARD_ALLOWED_GITHUB_ID: "42", SHIPYARD_ALLOWED_GITHUB_LOGIN: "other" };
    expect(isAllowedGithubUser({ id: 42, login: "x" }, env)).toBe(true);
    expect(isAllowedGithubUser({ id: "42" }, env)).toBe(true);
    expect(isAllowedGithubUser({ id: 7, login: "other" }, env)).toBe(false);
  });

  it("matches by login case-insensitively", () => {
    const env = { SHIPYARD_ALLOWED_GITHUB_LOGIN: "Saneag" };
    expect(isAllowedGithubUser({ login: "saneag" }, env)).toBe(true);
    expect(isAllowedGithubUser({ login: "intruder" }, env)).toBe(false);
  });

  it("denies missing identities", () => {
    const env = { SHIPYARD_ALLOWED_GITHUB_LOGIN: "saneag" };
    expect(isAllowedGithubUser(null, env)).toBe(false);
    expect(isAllowedGithubUser({}, env)).toBe(false);
  });
});
```

`tests/lib/origin.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { isSameOrigin } from "@/lib/origin";

describe("isSameOrigin", () => {
  it("accepts a matching host", () => {
    expect(isSameOrigin("https://ship.example.com", "ship.example.com")).toBe(true);
  });
  it("rejects a different host, missing values and garbage", () => {
    expect(isSameOrigin("https://evil.com", "ship.example.com")).toBe(false);
    expect(isSameOrigin(null, "ship.example.com")).toBe(false);
    expect(isSameOrigin("https://ship.example.com", null)).toBe(false);
    expect(isSameOrigin("not a url", "ship.example.com")).toBe(false);
  });
});
```

`tests/lib/rate-limit.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { RateLimiter } from "@/lib/rate-limit";

describe("RateLimiter", () => {
  it("blocks after the limit and resets after the window", () => {
    let now = 0;
    const limiter = new RateLimiter(2, 1000, () => now);
    expect(limiter.hit("a")).toBe(true);
    expect(limiter.hit("a")).toBe(true);
    expect(limiter.hit("a")).toBe(false);
    expect(limiter.hit("b")).toBe(true);
    now = 1001;
    expect(limiter.hit("a")).toBe(true);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run tests/lib/allowlist.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement the pure helpers**

`src/lib/allowlist.ts`:

```ts
export type GithubIdentity = { id?: string | number | null; login?: string | null };

export function isAllowedGithubUser(
  identity: GithubIdentity | null | undefined,
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (!identity) return false;
  const allowedId = env.SHIPYARD_ALLOWED_GITHUB_ID?.trim();
  const allowedLogin = env.SHIPYARD_ALLOWED_GITHUB_LOGIN?.trim().toLowerCase();
  if (allowedId) return identity.id != null && String(identity.id) === allowedId;
  if (allowedLogin) return identity.login?.toLowerCase() === allowedLogin;
  return false;
}
```

`src/lib/origin.ts`:

```ts
export function isSameOrigin(origin: string | null, host: string | null): boolean {
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
```

`src/lib/rate-limit.ts`:

```ts
export class RateLimiter {
  private windows = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private limit: number,
    private windowMs: number,
    private now: () => number = Date.now,
  ) {}

  hit(key: string): boolean {
    const now = this.now();
    if (this.windows.size > 1000) {
      for (const [k, w] of this.windows) if (w.resetAt <= now) this.windows.delete(k);
    }
    const current = this.windows.get(key);
    if (!current || current.resetAt <= now) {
      this.windows.set(key, { count: 1, resetAt: now + this.windowMs });
      return true;
    }
    current.count += 1;
    return current.count <= this.limit;
  }
}
```

- [ ] **Step 4: Run to verify pass**

Run each: `npx vitest run tests/lib/allowlist.test.ts`, `npx vitest run tests/lib/origin.test.ts`, `npx vitest run tests/lib/rate-limit.test.ts`
Expected: PASS (4, 2 and 1 tests).

- [ ] **Step 5: Implement Auth.js, guard, middleware, login**

`src/auth.ts`:

```ts
import NextAuth from "next-auth";
import GitHub from "next-auth/providers/github";
import { isAllowedGithubUser } from "@/lib/allowlist";

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [GitHub],
  session: { strategy: "jwt", maxAge: 60 * 60 * 24 * 7 },
  pages: { signIn: "/login", error: "/login" },
  callbacks: {
    signIn({ profile }) {
      return isAllowedGithubUser({
        id: profile?.id as number | undefined,
        login: profile?.login as string | undefined,
      });
    },
    jwt({ token, profile }) {
      if (profile) {
        token.githubId = String(profile.id);
        token.login = profile.login;
      }
      return token;
    },
    session({ session, token }) {
      Object.assign(session.user, { id: token.githubId, login: token.login });
      return session;
    },
  },
});
```

`src/app/api/auth/[...nextauth]/route.ts`:

```ts
import { handlers } from "@/auth";

export const { GET, POST } = handlers;
```

`src/middleware.ts`:

```ts
import { auth } from "@/auth";
import { isAllowedGithubUser } from "@/lib/allowlist";

export default auth((req) => {
  const { pathname } = req.nextUrl;
  if (pathname.startsWith("/api/auth") || pathname === "/login") return;
  if (isAllowedGithubUser(req.auth?.user)) return;
  if (pathname.startsWith("/api/")) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  return new Response(null, { status: 307, headers: { Location: "/login" } });
});

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
```

`src/lib/guard.ts`:

```ts
import { auth } from "@/auth";
import { isAllowedGithubUser } from "./allowlist";
import { isSameOrigin } from "./origin";
import { RateLimiter } from "./rate-limit";

const g = globalThis as unknown as { __shipyardLimiter?: RateLimiter };
const limiter = (g.__shipyardLimiter ??= new RateLimiter(600, 60_000));

export async function guardRequest(req: Request): Promise<Response | null> {
  const session = await auth();
  if (!session?.user || !isAllowedGithubUser(session.user)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
    if (!isSameOrigin(req.headers.get("origin"), host)) {
      return Response.json({ error: "Bad origin" }, { status: 403 });
    }
  }
  const key = (session.user as { login?: string }).login ?? "user";
  if (!limiter.hit(key)) {
    return Response.json({ error: "Too many requests" }, { status: 429 });
  }
  return null;
}
```

`src/app/login/page.tsx`:

```tsx
import { signIn } from "@/auth";

export default function LoginPage() {
  return (
    <main className="login">
      <h1>Shipyard</h1>
      <form
        action={async () => {
          "use server";
          await signIn("github", { redirectTo: "/" });
        }}
      >
        <button type="submit">Sign in with GitHub</button>
      </form>
    </main>
  );
}
```

- [ ] **Step 6: Verify**

Run: `npx tsc --noEmit`
Expected: no errors. If `session.user` typing complains in `guard.ts` or `middleware.ts`, cast with `as { id?: string; login?: string }`.

- [ ] **Step 7: Commit**

```bash
git add src tests
git commit -m "feat: GitHub OAuth with allowlist, origin check and rate limit"
```

---

### Task 8: Services and API routes

**Files:**
- Create: `src/lib/services.ts`, `src/lib/http.ts`, `src/app/api/apps/route.ts`, `src/app/api/batches/route.ts`, `src/app/api/batches/[id]/cancel/route.ts`, `src/app/api/runs/route.ts`, `src/app/api/runs/[id]/cancel/route.ts`, `src/app/api/runs/[id]/stream/route.ts`
- Test: `tests/api/batches.test.ts`, `tests/api/stream.test.ts`

**Interfaces:**
- Consumes: everything from Tasks 2 to 7.
- Produces (HTTP, all JSON, all require session):
  - `GET /api/apps` returns `{ apps: { id, name, version: VersionInfo, activeRun: PublicRun | null, lastRun: PublicRun | null }[] }`
  - `POST /api/batches` with body `{ appIds: string[], mode: "parallel" | "sequence" }` returns 202 `{ batchId, runIds }`; 400 on validation error; 409 on conflict.
  - `POST /api/batches/:id/cancel` returns `{ status: "cancelled" }` or 404.
  - `GET /api/runs?appId=&limit=` returns `{ runs: PublicRun[] }`
  - `POST /api/runs/:id/cancel` returns `{ status: "cancelled" }`, 404, or 409 when not active.
  - `GET /api/runs/:id/stream` is SSE with events `log` (JSON string of new text) and `end` (JSON string of final status).
  - `type PublicRun = { id; appId; batchId; status; exitCode; startedAt; finishedAt }` (no `logPath`, no `createdAt`).
  - `getServices(): { store: Store; runner: Runner; scheduler: Scheduler; apps: AppConfig[] }`, a singleton on `globalThis`.

- [ ] **Step 1: Write the failing API tests**

`tests/api/batches.test.ts`:

```ts
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { auth } from "@/auth";
import { openDb } from "@/lib/db";
import { Runner } from "@/lib/runner";
import { Scheduler } from "@/lib/scheduler";
import { Store } from "@/lib/store";
import { makeScript, tmpDir } from "../helpers";

const state = vi.hoisted(() => ({ services: null as unknown }));

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/services", () => ({ getServices: () => state.services }));

import { POST } from "@/app/api/batches/route";

beforeEach(() => {
  process.env.SHIPYARD_ALLOWED_GITHUB_LOGIN = "me";
  const dir = tmpDir();
  const store = new Store(openDb(":memory:"));
  const apps = [{ id: "a", name: "A", script: makeScript(dir, "a.sh", "echo a"), versionUrl: "http://x/v" }];
  const scheduler = new Scheduler(store, new Runner(store), apps, path.join(dir, "logs"));
  state.services = { store, scheduler, apps };
  vi.mocked(auth).mockResolvedValue({ user: { id: "1", login: "me" } } as never);
});

const call = (body: unknown, headers: Record<string, string> = {}) =>
  POST(
    new Request("http://shipyard.test/api/batches", {
      method: "POST",
      headers: { host: "shipyard.test", origin: "http://shipyard.test", "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
  );

describe("POST /api/batches", () => {
  it("rejects unauthenticated requests", async () => {
    vi.mocked(auth).mockResolvedValue(null as never);
    expect((await call({ appIds: ["a"], mode: "parallel" })).status).toBe(401);
  });

  it("rejects a user who is not on the allowlist", async () => {
    vi.mocked(auth).mockResolvedValue({ user: { id: "2", login: "intruder" } } as never);
    expect((await call({ appIds: ["a"], mode: "parallel" })).status).toBe(401);
  });

  it("rejects a foreign origin", async () => {
    const res = await call({ appIds: ["a"], mode: "parallel" }, { origin: "http://evil.test" });
    expect(res.status).toBe(403);
  });

  it("rejects malformed bodies and unknown apps with 400", async () => {
    expect((await call({ appIds: "a", mode: "parallel" })).status).toBe(400);
    expect((await call({ appIds: ["zzz"], mode: "parallel" })).status).toBe(400);
  });

  it("starts a batch and returns 202", async () => {
    const res = await call({ appIds: ["a"], mode: "parallel" });
    expect(res.status).toBe(202);
    expect((await res.json()).runIds).toHaveLength(1);
  });
});
```

`tests/api/stream.test.ts`:

```ts
import fs from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { auth } from "@/auth";
import { openDb } from "@/lib/db";
import { Store } from "@/lib/store";
import { tmpDir } from "../helpers";

const state = vi.hoisted(() => ({ services: null as unknown }));

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/services", () => ({ getServices: () => state.services }));

import { GET } from "@/app/api/runs/[id]/stream/route";

let store: Store;
let dir: string;

beforeEach(() => {
  process.env.SHIPYARD_ALLOWED_GITHUB_LOGIN = "me";
  dir = tmpDir();
  store = new Store(openDb(":memory:"));
  state.services = { store };
  vi.mocked(auth).mockResolvedValue({ user: { id: "1", login: "me" } } as never);
});

const call = (id: string) =>
  GET(new Request(`http://shipyard.test/api/runs/${id}/stream`), { params: Promise.resolve({ id }) });

describe("GET /api/runs/:id/stream", () => {
  it("returns 404 for an unknown run", async () => {
    expect((await call("nope")).status).toBe(404);
  });

  it("streams the log and ends when the run is finished", async () => {
    const run = store.createRun({ appId: "a", batchId: store.createBatch("parallel"), logDir: dir });
    fs.writeFileSync(run.logPath, "hello\n");
    store.updateRun(run.id, { status: "success", exitCode: 0 });
    const res = await call(run.id);
    expect(res.headers.get("content-type")).toBe("text/event-stream");
    const text = await res.text();
    expect(text).toContain('event: log\ndata: "hello\\n"');
    expect(text).toContain('event: end\ndata: "success"');
  });

  it("requires a session", async () => {
    vi.mocked(auth).mockResolvedValue(null as never);
    expect((await call("x")).status).toBe(401);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run tests/api/batches.test.ts`
Expected: FAIL, route modules not found.

- [ ] **Step 3: Implement services and http helpers**

`src/lib/services.ts`:

```ts
import fs from "node:fs";
import path from "node:path";
import { loadConfig, type AppConfig } from "./config";
import { openDb } from "./db";
import { Runner } from "./runner";
import { Scheduler } from "./scheduler";
import { Store } from "./store";

type Services = { store: Store; runner: Runner; scheduler: Scheduler; apps: AppConfig[] };

const g = globalThis as unknown as { __shipyardServices?: Services };

export function getServices(): Services {
  if (g.__shipyardServices) return g.__shipyardServices;
  const dataDir = path.resolve(process.env.SHIPYARD_DATA_DIR ?? "./data");
  fs.mkdirSync(dataDir, { recursive: true });
  const apps = loadConfig(
    process.env.SHIPYARD_CONFIG ?? "./apps.yaml",
    process.env.SHIPYARD_BIN_DIR ?? "~/bin",
  );
  const store = new Store(openDb(path.join(dataDir, "shipyard.db")));
  store.failOrphans();
  const runner = new Runner(store);
  const scheduler = new Scheduler(store, runner, apps, path.join(dataDir, "logs"));
  return (g.__shipyardServices = { store, runner, scheduler, apps });
}
```

`src/lib/http.ts`:

```ts
import { ConflictError, ValidationError } from "./scheduler";
import type { Run } from "./store";

export type PublicRun = Omit<Run, "logPath" | "createdAt">;

export function toPublicRun(run: Run | undefined | null): PublicRun | null {
  if (!run) return null;
  const { logPath: _logPath, createdAt: _createdAt, ...rest } = run;
  return rest;
}

export function errorResponse(err: unknown): Response {
  if (err instanceof ValidationError) return Response.json({ error: err.message }, { status: 400 });
  if (err instanceof ConflictError) return Response.json({ error: err.message }, { status: 409 });
  console.error(err);
  return Response.json({ error: "Internal error" }, { status: 500 });
}
```

- [ ] **Step 4: Implement the routes**

`src/app/api/batches/route.ts`:

```ts
import { z } from "zod";
import { guardRequest } from "@/lib/guard";
import { errorResponse } from "@/lib/http";
import { getServices } from "@/lib/services";

export const dynamic = "force-dynamic";

const Body = z.object({
  appIds: z.array(z.string()),
  mode: z.enum(["parallel", "sequence"]),
});

export async function POST(req: Request) {
  const denied = await guardRequest(req);
  if (denied) return denied;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid body" }, { status: 400 });
  try {
    const { batchId, runIds } = getServices().scheduler.startBatch(parsed.data.appIds, parsed.data.mode);
    return Response.json({ batchId, runIds }, { status: 202 });
  } catch (err) {
    return errorResponse(err);
  }
}
```

`src/app/api/batches/[id]/cancel/route.ts`:

```ts
import { guardRequest } from "@/lib/guard";
import { getServices } from "@/lib/services";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardRequest(req);
  if (denied) return denied;
  const { id } = await params;
  const result = getServices().scheduler.cancelBatch(id);
  if (result === "not_found") return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json({ status: "cancelled" });
}
```

`src/app/api/runs/[id]/cancel/route.ts`:

```ts
import { guardRequest } from "@/lib/guard";
import { getServices } from "@/lib/services";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardRequest(req);
  if (denied) return denied;
  const { id } = await params;
  const result = getServices().scheduler.cancelRun(id);
  if (result === "not_found") return Response.json({ error: "Not found" }, { status: 404 });
  if (result === "not_active") return Response.json({ error: "Run is not active" }, { status: 409 });
  return Response.json({ status: "cancelled" });
}
```

`src/app/api/runs/route.ts`:

```ts
import { guardRequest } from "@/lib/guard";
import { toPublicRun } from "@/lib/http";
import { getServices } from "@/lib/services";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const denied = await guardRequest(req);
  if (denied) return denied;
  const url = new URL(req.url);
  const appId = url.searchParams.get("appId") ?? undefined;
  const limit = Math.min(Number(url.searchParams.get("limit") ?? 50) || 50, 200);
  const runs = getServices().store.listRuns({ appId, limit });
  return Response.json({ runs: runs.map(toPublicRun) });
}
```

`src/app/api/apps/route.ts`:

```ts
import { guardRequest } from "@/lib/guard";
import { toPublicRun } from "@/lib/http";
import { getServices } from "@/lib/services";
import { fetchVersion } from "@/lib/version";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const denied = await guardRequest(req);
  if (denied) return denied;
  const { apps, store } = getServices();
  const result = await Promise.all(
    apps.map(async (app) => ({
      id: app.id,
      name: app.name,
      version: await fetchVersion(app.versionUrl),
      activeRun: toPublicRun(store.activeRunForApp(app.id)),
      lastRun: toPublicRun(store.lastRunForApp(app.id)),
    })),
  );
  return Response.json({ apps: result });
}
```

`src/app/api/runs/[id]/stream/route.ts`:

```ts
import { guardRequest } from "@/lib/guard";
import { LogTail } from "@/lib/log-tail";
import { isTerminal } from "@/lib/schema";
import { getServices } from "@/lib/services";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardRequest(req);
  if (denied) return denied;
  const { id } = await params;
  const { store } = getServices();
  const run = store.getRun(id);
  if (!run) return Response.json({ error: "Not found" }, { status: 404 });

  const tail = new LogTail(run.logPath);
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: string) =>
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      while (!req.signal.aborted) {
        // Status first: a terminal status means the log was already flushed.
        const current = store.getRun(id);
        const text = tail.read();
        if (text) send("log", text);
        if (!current || isTerminal(current.status)) {
          send("end", current?.status ?? "unknown");
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 400));
      }
      try {
        controller.close();
      } catch {
        // client already disconnected
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
```

- [ ] **Step 5: Run to verify pass**

Run: `npx vitest run tests/api/batches.test.ts`, then `npx vitest run tests/api/stream.test.ts`, then `npx tsc --noEmit`
Expected: PASS (5 and 3 tests), no type errors.

- [ ] **Step 6: Commit**

```bash
git add src tests
git commit -m "feat: add API routes for apps, batches, runs, cancel and log stream"
```

---

### Task 9: UI

**Files:**
- Create: `src/components/Dashboard.tsx`, `src/components/AppCard.tsx`, `src/components/LogViewer.tsx`, `src/components/RunHistory.tsx`
- Modify: `src/app/page.tsx`, `src/app/layout.tsx`, `src/app/globals.css`

**Interfaces:**
- Consumes: HTTP API from Task 8.
- Produces test hooks used by Task 10: each app card has `data-testid="app-<id>"`; inside it `data-testid="status"` shows the run status text (`idle` when there is no run); buttons named `Deploy`, `Stop`, `Logs`; checkbox labelled `Select <name>`; page-level buttons `Run selected`, `Stop all`; select labelled `Run mode` with values `parallel` and `sequence`.

- [ ] **Step 1: Layout, page, styles**

`src/app/layout.tsx` (replace the scaffold's content, dropping its font imports):

```tsx
import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = { title: "Shipyard" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
```

`src/app/page.tsx`:

```tsx
import { redirect } from "next/navigation";
import { auth, signOut } from "@/auth";
import { Dashboard } from "@/components/Dashboard";
import { isAllowedGithubUser } from "@/lib/allowlist";

export default async function Home() {
  const session = await auth();
  if (!isAllowedGithubUser(session?.user)) redirect("/login");
  return (
    <main>
      <header className="top">
        <h1>Shipyard</h1>
        <form
          action={async () => {
            "use server";
            await signOut({ redirectTo: "/login" });
          }}
        >
          <button type="submit">Sign out</button>
        </form>
      </header>
      <Dashboard />
    </main>
  );
}
```

`src/app/globals.css` (replace the scaffold contents):

```css
* { box-sizing: border-box; }
body { margin: 0; font-family: system-ui, sans-serif; background: #0f1115; color: #e6e8eb; }
main { max-width: 960px; margin: 0 auto; padding: 24px 16px; }
.login { display: grid; place-items: center; align-content: center; gap: 16px; min-height: 100vh; }
.top, .toolbar, .card-head, .actions { display: flex; align-items: center; gap: 12px; }
.top { justify-content: space-between; }
.toolbar { margin: 16px 0; flex-wrap: wrap; }
button, select { background: #1c2028; color: inherit; border: 1px solid #343a46; border-radius: 6px; padding: 6px 12px; cursor: pointer; }
button:disabled { opacity: 0.45; cursor: not-allowed; }
button.primary { background: #2f6feb; border-color: #2f6feb; }
button.danger { background: #b3261e; border-color: #b3261e; }
.card { border: 1px solid #2a2f3a; border-radius: 8px; padding: 12px 16px; margin-bottom: 12px; background: #151922; }
.card-head { justify-content: space-between; }
.title { display: flex; align-items: center; gap: 10px; font-weight: 600; }
.badge { font-size: 12px; padding: 2px 8px; border-radius: 999px; background: #2a2f3a; }
.badge.running { background: #7a5b00; }
.badge.success { background: #1b5e20; }
.badge.failed { background: #8b1a1a; }
.badge.cancelled { background: #4a4f5a; }
.version { font-size: 13px; color: #9aa3b2; margin-top: 8px; display: flex; gap: 14px; flex-wrap: wrap; }
.warn { color: #f0b429; font-size: 13px; margin-top: 6px; }
.error { color: #ff7b72; margin: 8px 0; }
pre.log { background: #0a0c10; border: 1px solid #2a2f3a; border-radius: 6px; padding: 10px; max-height: 320px; overflow: auto; font-size: 12px; white-space: pre-wrap; margin: 10px 0 0; }
table { width: 100%; border-collapse: collapse; font-size: 13px; }
th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid #2a2f3a; }
```

- [ ] **Step 2: LogViewer and RunHistory**

`src/components/LogViewer.tsx`:

```tsx
"use client";

import { useEffect, useRef, useState } from "react";

export function LogViewer({ runId }: { runId: string }) {
  const [text, setText] = useState("");
  const ref = useRef<HTMLPreElement>(null);

  useEffect(() => {
    setText("");
    const source = new EventSource(`/api/runs/${runId}/stream`);
    source.addEventListener("log", (e) => setText((t) => t + JSON.parse((e as MessageEvent).data)));
    source.addEventListener("end", () => source.close());
    source.onerror = () => source.close();
    return () => source.close();
  }, [runId]);

  useEffect(() => {
    ref.current?.scrollTo({ top: ref.current.scrollHeight });
  }, [text]);

  return (
    <pre className="log" ref={ref}>
      {text || "Waiting for output..."}
    </pre>
  );
}
```

`src/components/RunHistory.tsx`:

```tsx
"use client";

import { useEffect, useState } from "react";

type Run = {
  id: string;
  appId: string;
  status: string;
  exitCode: number | null;
  startedAt: number | null;
  finishedAt: number | null;
};

const fmt = (ms: number | null) => (ms ? new Date(ms).toLocaleString() : "-");
const duration = (r: Run) =>
  r.startedAt && r.finishedAt ? `${Math.round((r.finishedAt - r.startedAt) / 1000)}s` : "-";

export function RunHistory({ names }: { names: Record<string, string> }) {
  const [runs, setRuns] = useState<Run[]>([]);

  useEffect(() => {
    const load = () =>
      fetch("/api/runs?limit=30")
        .then((r) => r.json())
        .then((d) => setRuns(d.runs ?? []))
        .catch(() => undefined);
    load();
    const timer = setInterval(load, 10_000);
    return () => clearInterval(timer);
  }, []);

  return (
    <section>
      <h2>History</h2>
      <table>
        <thead>
          <tr><th>App</th><th>Status</th><th>Started</th><th>Duration</th><th>Exit</th></tr>
        </thead>
        <tbody>
          {runs.map((r) => (
            <tr key={r.id}>
              <td>{names[r.appId] ?? r.appId}</td>
              <td>{r.status}</td>
              <td>{fmt(r.startedAt)}</td>
              <td>{duration(r)}</td>
              <td>{r.exitCode ?? "-"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
```

- [ ] **Step 3: AppCard**

`src/components/AppCard.tsx`:

```tsx
"use client";

import { useState } from "react";
import { LogViewer } from "./LogViewer";

export type RunInfo = { id: string; batchId: string; status: string };
export type AppInfo = {
  id: string;
  name: string;
  version: { ok: true; data: Record<string, unknown> } | { ok: false; error: string };
  activeRun: RunInfo | null;
  lastRun: RunInfo | null;
};

type Props = {
  app: AppInfo;
  selected: boolean;
  onSelect: (checked: boolean) => void;
  onDeploy: () => void;
  onStop: (runId: string) => void;
};

export function AppCard({ app, selected, onSelect, onDeploy, onStop }: Props) {
  const [showLogs, setShowLogs] = useState(false);
  const current = app.activeRun ?? app.lastRun;
  const status = current?.status ?? "idle";

  return (
    <div className="card" data-testid={`app-${app.id}`}>
      <div className="card-head">
        <label className="title">
          <input
            type="checkbox"
            aria-label={`Select ${app.name}`}
            checked={selected}
            disabled={!!app.activeRun}
            onChange={(e) => onSelect(e.target.checked)}
          />
          {app.name}
          <span className={`badge ${status}`} data-testid="status">{status}</span>
        </label>
        <div className="actions">
          <button onClick={() => setShowLogs((v) => !v)} disabled={!current}>Logs</button>
          {app.activeRun ? (
            <button className="danger" onClick={() => onStop(app.activeRun!.id)}>Stop</button>
          ) : (
            <button className="primary" onClick={onDeploy}>Deploy</button>
          )}
        </div>
      </div>
      <div className="version">
        {app.version.ok
          ? Object.entries(app.version.data)
              .filter(([, v]) => typeof v !== "object")
              .map(([k, v]) => <span key={k}>{k}: {String(v)}</span>)
          : <span>/version unavailable: {app.version.error}</span>}
      </div>
      {!app.activeRun && app.lastRun?.status === "cancelled" && (
        <div className="warn">Cancelled, state unknown. Check the version above.</div>
      )}
      {showLogs && current && <LogViewer runId={current.id} />}
    </div>
  );
}
```

- [ ] **Step 4: Dashboard**

`src/components/Dashboard.tsx`:

```tsx
"use client";

import { useCallback, useEffect, useState } from "react";
import { AppCard, type AppInfo } from "./AppCard";
import { RunHistory } from "./RunHistory";

async function post(url: string, body?: unknown): Promise<string | null> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.ok) return null;
  const data = await res.json().catch(() => ({}));
  return data.error ?? `Request failed (${res.status})`;
}

export function Dashboard() {
  const [apps, setApps] = useState<AppInfo[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [mode, setMode] = useState<"parallel" | "sequence">("sequence");
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/apps");
      if (res.ok) setApps((await res.json()).apps);
    } catch {
      // network error, retry on the next poll
    }
  }, []);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 4000);
    return () => clearInterval(timer);
  }, [refresh]);

  const act = async (fn: () => Promise<string | null>) => {
    setError(await fn());
    refresh();
  };

  const deploy = (id: string) =>
    act(() => post("/api/batches", { appIds: [id], mode: "parallel" }));

  const runSelected = () =>
    act(async () => {
      const ids = apps.filter((a) => selected.has(a.id)).map((a) => a.id);
      const err = await post("/api/batches", { appIds: ids, mode });
      if (!err) setSelected(new Set());
      return err;
    });

  const stopAll = () =>
    act(async () => {
      const batchIds = [...new Set(apps.flatMap((a) => (a.activeRun ? [a.activeRun.batchId] : [])))];
      const errors = await Promise.all(batchIds.map((id) => post(`/api/batches/${id}/cancel`)));
      return errors.find(Boolean) ?? null;
    });

  const anyActive = apps.some((a) => a.activeRun);
  const names = Object.fromEntries(apps.map((a) => [a.id, a.name]));

  return (
    <>
      <div className="toolbar">
        <button
          onClick={() => setSelected(new Set(apps.filter((a) => !a.activeRun).map((a) => a.id)))}
        >
          Select all
        </button>
        <button onClick={() => setSelected(new Set())}>Clear</button>
        <select aria-label="Run mode" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
          <option value="sequence">sequence</option>
          <option value="parallel">parallel</option>
        </select>
        <button className="primary" disabled={selected.size === 0} onClick={runSelected}>Run selected</button>
        <button className="danger" disabled={!anyActive} onClick={stopAll}>Stop all</button>
      </div>
      {error && <div className="error">{error}</div>}
      {apps.map((app) => (
        <AppCard
          key={app.id}
          app={app}
          selected={selected.has(app.id)}
          onSelect={(checked) =>
            setSelected((prev) => {
              const next = new Set(prev);
              if (checked) next.add(app.id);
              else next.delete(app.id);
              return next;
            })
          }
          onDeploy={() => deploy(app.id)}
          onStop={(runId) => act(() => post(`/api/runs/${runId}/cancel`))}
        />
      ))}
      <RunHistory names={names} />
    </>
  );
}
```

- [ ] **Step 5: Verify**

Run: `npx tsc --noEmit && npm run lint`
Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add src
git commit -m "feat: add dashboard UI with live logs, history and cancel"
```

---

### Task 10: E2E tests, deployment files, README

**Files:**
- Create: `playwright.config.ts`, `tests/e2e/shipyard.spec.ts`, `tests/e2e/stub-version.mjs`, `tests/e2e/fixtures/apps.yaml`, `tests/e2e/fixtures/bin/{fast-a,fast-b,slow}.sh`, `deploy/shipyard.service`, `deploy/nginx.conf`, `README.md`

**Interfaces:**
- Consumes: UI test hooks from Task 9.

- [ ] **Step 1: Fixtures**

`tests/e2e/fixtures/bin/fast-a.sh`:

```bash
#!/bin/bash
OUT="$(dirname "$0")/../out.txt"
echo "fast-a start" >> "$OUT"
echo "fast-a done"
sleep 0.5
echo "fast-a end" >> "$OUT"
```

`tests/e2e/fixtures/bin/fast-b.sh`:

```bash
#!/bin/bash
OUT="$(dirname "$0")/../out.txt"
echo "fast-b start" >> "$OUT"
echo "fast-b done"
echo "fast-b end" >> "$OUT"
```

`tests/e2e/fixtures/bin/slow.sh`:

```bash
#!/bin/bash
echo "slow started"
sleep 60
```

Run `chmod +x tests/e2e/fixtures/bin/*.sh`.

`tests/e2e/fixtures/apps.yaml`:

```yaml
apps:
  - id: fast-a
    name: Fast A
    script: tests/e2e/fixtures/bin/fast-a.sh
    versionUrl: http://127.0.0.1:4010/version
  - id: fast-b
    name: Fast B
    script: tests/e2e/fixtures/bin/fast-b.sh
    versionUrl: http://127.0.0.1:4010/version
  - id: slow
    name: Slow
    script: tests/e2e/fixtures/bin/slow.sh
    versionUrl: http://127.0.0.1:4010/version
```

`tests/e2e/stub-version.mjs`:

```js
import http from "node:http";

http
  .createServer((_, res) => {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ environment: "test", commit: "abc1234" }));
  })
  .listen(4010, "127.0.0.1");
```

Script paths in the fixture yaml are relative to the repo root. `loadConfig` resolves them with `path.resolve`, which uses the process working directory, so the E2E server must start from the repo root with `SHIPYARD_BIN_DIR=tests/e2e/fixtures/bin`.

- [ ] **Step 2: Playwright config**

`playwright.config.ts`:

```ts
import { defineConfig } from "@playwright/test";

const env = {
  AUTH_SECRET: "e2e-secret-e2e-secret-e2e-secret-1234",
  AUTH_URL: "http://localhost:3100",
  AUTH_TRUST_HOST: "true",
  AUTH_GITHUB_ID: "x",
  AUTH_GITHUB_SECRET: "x",
  SHIPYARD_ALLOWED_GITHUB_LOGIN: "e2e-user",
  SHIPYARD_CONFIG: "tests/e2e/fixtures/apps.yaml",
  SHIPYARD_BIN_DIR: "tests/e2e/fixtures/bin",
  SHIPYARD_DATA_DIR: ".e2e-data",
};

export default defineConfig({
  testDir: "tests/e2e",
  testMatch: /.*\.spec\.ts/,
  workers: 1,
  use: { baseURL: "http://localhost:3100" },
  webServer: [
    { command: "node tests/e2e/stub-version.mjs", port: 4010, reuseExistingServer: false },
    {
      command:
        "rm -rf .e2e-data tests/e2e/fixtures/out.txt && npm run build && npm run start -- -p 3100",
      port: 3100,
      timeout: 240_000,
      reuseExistingServer: false,
      env,
    },
  ],
});
```

- [ ] **Step 3: E2E tests**

`tests/e2e/shipyard.spec.ts`:

```ts
import fs from "node:fs";
import { encode } from "next-auth/jwt";
import { expect, test } from "@playwright/test";

const secret = "e2e-secret-e2e-secret-e2e-secret-1234";
const cookieName = "authjs.session-token";

test.beforeEach(async ({ context }) => {
  const token = await encode({
    token: { name: "E2E", sub: "1", githubId: "1", login: "e2e-user" },
    secret,
    salt: cookieName,
  });
  await context.addCookies([{ name: cookieName, value: token, url: "http://localhost:3100" }]);
});

test("redirects to login without a session", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto("http://localhost:3100/");
  await expect(page).toHaveURL(/\/login/);
  await context.close();
});

test("deploys one app and shows its log", async ({ page }) => {
  await page.goto("/");
  const card = page.getByTestId("app-fast-a");
  await card.getByRole("button", { name: "Deploy" }).click();
  await expect(card.getByTestId("status")).toHaveText("success", { timeout: 15_000 });
  await card.getByRole("button", { name: "Logs" }).click();
  await expect(card.locator("pre.log")).toContainText("fast-a done");
});

test("runs selected apps in sequence", async ({ page }) => {
  fs.rmSync("tests/e2e/fixtures/out.txt", { force: true });
  await page.goto("/");
  await page.getByLabel("Select Fast A").check();
  await page.getByLabel("Select Fast B").check();
  await page.getByLabel("Run mode").selectOption("sequence");
  await page.getByRole("button", { name: "Run selected" }).click();
  await expect(page.getByTestId("app-fast-a").getByTestId("status")).toHaveText("success", { timeout: 20_000 });
  await expect(page.getByTestId("app-fast-b").getByTestId("status")).toHaveText("success", { timeout: 20_000 });
  const lines = fs.readFileSync("tests/e2e/fixtures/out.txt", "utf8").trim().split("\n");
  expect(lines).toEqual(["fast-a start", "fast-a end", "fast-b start", "fast-b end"]);
});

test("stops a running deploy", async ({ page }) => {
  await page.goto("/");
  const card = page.getByTestId("app-slow");
  await card.getByRole("button", { name: "Deploy" }).click();
  await expect(card.getByTestId("status")).toHaveText("running", { timeout: 10_000 });
  await card.getByRole("button", { name: "Stop" }).click();
  await expect(card.getByTestId("status")).toHaveText("cancelled", { timeout: 15_000 });
  await expect(card.getByText("Cancelled, state unknown")).toBeVisible();
});
```

If `next-auth/jwt` cannot be imported by Playwright, import `encode` from `@auth/core/jwt` instead (a dependency of `next-auth`).

- [ ] **Step 4: Run E2E**

```bash
npx playwright install chromium
npm run test:e2e
```

Expected: 4 tests pass. If a failure is a real bug, fix the code, not the test. The sequence test deletes `out.txt` first, because the earlier `fast-a` test also appends to it.

- [ ] **Step 5: Deployment files**

`deploy/shipyard.service` (systemd user unit, so scripts run as my user):

```ini
[Unit]
Description=Shipyard
After=network.target

[Service]
WorkingDirectory=%h/shipyard
EnvironmentFile=%h/shipyard/.env
ExecStart=/usr/bin/npm run start -- -p 3000 -H 127.0.0.1
Restart=on-failure

[Install]
WantedBy=default.target
```

`deploy/nginx.conf`:

```nginx
limit_req_zone $binary_remote_addr zone=shipyard_auth:10m rate=10r/m;

server {
  listen 443 ssl;
  server_name shipyard.example.com;
  # ssl_certificate / ssl_certificate_key: managed by certbot

  location /api/auth/ {
    limit_req zone=shipyard_auth burst=10 nodelay;
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
  }

  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;
    proxy_read_timeout 1h;
  }
}
```

- [ ] **Step 6: README**

`README.md` covers, in this order: what Shipyard is; requirements (Node 20+, Ubuntu); creating the GitHub OAuth app (callback `https://<your-domain>/api/auth/callback/github`); finding your numeric GitHub ID (`gh api user --jq .id`); copying `.env.example` to `.env` and `apps.example.yaml` to `apps.yaml`; `npm ci && npm run build`; installing the unit (`mkdir -p ~/.config/systemd/user && cp deploy/shipyard.service ~/.config/systemd/user/ && systemctl --user enable --now shipyard && loginctl enable-linger $USER`); nginx setup; running tests (`npx vitest run tests/lib/<file>` one file at a time, `npm run test:e2e`); and a note that Shipyard must not deploy itself in v1, because restarting its own service would kill the running script.

- [ ] **Step 7: Final checks**

Run each test file one at a time (one worker):

```bash
for f in tests/lib/*.test.ts tests/api/*.test.ts; do npx vitest run "$f" || break; done
npx tsc --noEmit && npm run lint
```

Expected: all pass.

- [ ] **Step 8: Commit**

```bash
git add -A
git commit -m "test: add E2E suite, systemd/nginx deployment files and README"
```

Do not push. Ask me before pushing `mvp` and opening a PR.

---

## Self-review

- **Spec coverage:** architecture and stack (Tasks 1, 3, 8); config validation inside `~/bin` (2); runner, process groups, logs (4); parallel and sequence batches, failure stops sequence, cancel semantics, Stop all (5, 9); `/version` status (6, 8, 9); SSE logs (6, 8, 9); GitHub OAuth allowlist, middleware, origin check, rate limiting, secrets (7, 10); history (3, 9); cancelled warning (9); testing layers: unit, integration, API, E2E (2 to 10); deployment behind a reverse proxy as my user (10); self-deploy risk documented (10 README).
- **Gap fixed:** the spec's data model had no per-app conflict rule, so `Scheduler.startBatch` rejects an app that already has an active run (`ConflictError`, HTTP 409).
- **Type consistency:** `Run`, `RunStatus`, `BatchMode`, `AppConfig`, `PublicRun`, `VersionInfo` and the `Store`, `Runner`, `Scheduler` method names are used identically across tasks.
