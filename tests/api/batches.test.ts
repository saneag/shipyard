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
