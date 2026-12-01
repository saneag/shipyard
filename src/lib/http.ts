import { ConflictError, ValidationError } from "./scheduler";
import type { Run } from "./store";

export type PublicRun = Omit<Run, "logPath" | "createdAt">;

export function toPublicRun(run: Run | undefined | null): PublicRun | null {
  if (!run) return null;
  return {
    id: run.id,
    appId: run.appId,
    batchId: run.batchId,
    status: run.status,
    exitCode: run.exitCode,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
  };
}

export function errorResponse(err: unknown): Response {
  if (err instanceof ValidationError) return Response.json({ error: err.message }, { status: 400 });
  if (err instanceof ConflictError) return Response.json({ error: err.message }, { status: 409 });
  console.error(err);
  return Response.json({ error: "Internal error" }, { status: 500 });
}
