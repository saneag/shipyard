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
    CREATE TABLE IF NOT EXISTS auth_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      sessions_valid_after INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS app_versions (
      app_id TEXT PRIMARY KEY,
      cache_key TEXT NOT NULL,
      version TEXT NOT NULL
    );
  `);
  return drizzle(sqlite, { schema });
}

export type Db = ReturnType<typeof openDb>;
