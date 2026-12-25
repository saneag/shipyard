import { randomUUID } from "node:crypto";
import path from "node:path";
import { and, asc, desc, eq, inArray, lt, notInArray, sql } from "drizzle-orm";
import type { Db } from "./db";
import { appVersions, authState, batches, runs, type BatchMode, type Run } from "./schema";
import type { VersionInfo } from "./version";

export type { Run } from "./schema";

type RunPatch = Partial<Pick<Run, "status" | "exitCode" | "startedAt" | "finishedAt">>;

export class Store {
  constructor(private db: Db) {}

  createBatch(mode: BatchMode): string {
    const id = randomUUID();
    this.db.insert(batches).values({ id, mode, createdAt: Date.now() }).run();
    return id;
  }

  sessionsValidAfter(): number {
    return this.db.select().from(authState).get()?.sessionsValidAfter ?? 0;
  }

  revokeSessions(now = Date.now()): void {
    this.db
      .insert(authState)
      .values({ id: 1, sessionsValidAfter: now })
      .onConflictDoUpdate({ target: authState.id, set: { sessionsValidAfter: now } })
      .run();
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

  listRuns(opts: { appId?: string; limit?: number; offset?: number } = {}): Run[] {
    return this.db
      .select()
      .from(runs)
      .where(opts.appId ? eq(runs.appId, opts.appId) : undefined)
      .orderBy(desc(runs.createdAt), desc(sql`rowid`))
      .limit(opts.limit ?? 50)
      .offset(opts.offset ?? 0)
      .all();
  }

  countRuns(opts: { appId?: string } = {}): number {
    return this.db
      .select({ count: sql<number>`count(*)` })
      .from(runs)
      .where(opts.appId ? eq(runs.appId, opts.appId) : undefined)
      .get()!.count;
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

  lastCompletedRunForApp(appId: string): Run | undefined {
    return this.db.select().from(runs)
      .where(and(eq(runs.appId, appId), inArray(runs.status, ["success", "failed", "cancelled"])))
      .orderBy(desc(runs.createdAt), desc(sql`rowid`))
      .get();
  }

  cachedVersion(appId: string) {
    return this.db.select().from(appVersions).where(eq(appVersions.appId, appId)).get();
  }

  cacheVersion(appId: string, cacheKey: string, version: VersionInfo): void {
    this.db.insert(appVersions).values({ appId, cacheKey, version })
      .onConflictDoUpdate({ target: appVersions.appId, set: { cacheKey, version } }).run();
  }

  listActiveRuns(): Run[] {
    return this.db.select().from(runs).where(inArray(runs.status, ["queued", "running"])).all();
  }

  // Apps listed in keepAppIds (self-deploys) keep running across a restart and are settled separately.
  failOrphans(keepAppIds: string[] = []): number {
    const active = inArray(runs.status, ["queued", "running"]);
    return this.db
      .update(runs)
      .set({ status: "failed", finishedAt: Date.now() })
      .where(keepAppIds.length ? and(active, notInArray(runs.appId, keepAppIds)) : active)
      .run().changes;
  }

  // Finished runs created before the cutoff, except the newest run of every app.
  listRunsOlderThan(cutoff: number): Run[] {
    const newest = this.db
      .select({ id: sql<string>`(select r2.id from runs r2 where r2.app_id = ${runs.appId} order by r2.created_at desc, r2.rowid desc limit 1)` })
      .from(runs)
      .all()
      .map((r) => r.id);
    return this.db
      .select()
      .from(runs)
      .where(and(lt(runs.createdAt, cutoff), notInArray(runs.status, ["queued", "running"]), notInArray(runs.id, newest)))
      .all();
  }

  deleteRuns(ids: string[]): void {
    if (ids.length === 0) return;
    this.db.delete(runs).where(inArray(runs.id, ids)).run();
    this.db.delete(batches).where(notInArray(batches.id, this.db.select({ id: runs.batchId }).from(runs))).run();
  }
}
