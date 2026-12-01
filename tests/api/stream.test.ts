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
