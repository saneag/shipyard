import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { VersionInfo } from "./version";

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

export const authState = sqliteTable("auth_state", {
  id: integer("id").primaryKey(),
  sessionsValidAfter: integer("sessions_valid_after").notNull(),
});

export const appVersions = sqliteTable("app_versions", {
  appId: text("app_id").primaryKey(),
  cacheKey: text("cache_key").notNull(),
  version: text("version", { mode: "json" }).$type<VersionInfo>().notNull(),
});

export type Run = typeof runs.$inferSelect;
