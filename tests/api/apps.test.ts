import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { auth } from "@/auth";
import { GET } from "@/app/api/apps/route";
import type { AppConfig } from "@/lib/config";
import { openDb } from "@/lib/db";
import { Store } from "@/lib/store";
import { VersionCache } from "@/lib/version-cache";
import { tmpDir, waitFor } from "../helpers";

const state = vi.hoisted(() => ({ services: null as unknown }));
vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/services", () => ({ getServices: () => state.services }));

let db: ReturnType<typeof openDb>;
let store: Store;
let apps: AppConfig[];
let dbPath: string;
const fetchApp = vi.fn<typeof fetch>();
const load = () => GET(new Request("http://shipyard.test/api/apps"));

function connect() {
  db = openDb(dbPath);
  store = new Store(db);
  state.services = { apps, store, versions: new VersionCache(store), scheduler: { reconcile() {} } };
}

function run(appId: string) {
  return store.createRun({ appId, batchId: store.createBatch("parallel"), logDir: "/tmp/logs" });
}

beforeEach(() => {
  vi.stubEnv("SHIPYARD_ALLOWED_GITHUB_ID", "1");
  vi.mocked(auth).mockResolvedValue({ user: { id: "1", login: "me" } } as never);
  apps = ["a", "b"].map((id) => ({ id, name: id, script: "/bin/true", versionUrl: `http://${id}/version` }));
  dbPath = path.join(tmpDir(), "shipyard.db");
  connect();
  fetchApp.mockReset().mockImplementation(async () => Response.json({ commit: "old" }));
  vi.stubGlobal("fetch", fetchApp);
});

afterEach(() => {
  db.$client.close();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("GET /api/apps version caching", () => {
  it("requires authorization before checking versions", async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never);
    expect((await load()).status).toBe(401);
    expect(fetchApp).not.toHaveBeenCalled();
  });

  it("reuses versions while keeping deployment progress fresh", async () => {
    expect((await load()).headers.get("cache-control")).toBe("no-store");
    const deployment = run("a");
    expect((await (await load()).json()).apps[0].activeRun.status).toBe("queued");
    store.updateRun(deployment.id, { status: "running", startedAt: Date.now() });
    expect((await (await load()).json()).apps[0].activeRun.status).toBe("running");
    expect(fetchApp).toHaveBeenCalledTimes(2);
  });

  it.each(["success", "failed", "cancelled"] as const)("refreshes only the affected app after a %s attempt", async (status) => {
    await load();
    const deployment = run("a");
    store.updateRun(deployment.id, { status, finishedAt: Date.now() });
    fetchApp.mockImplementation(async () => Response.json({ commit: "new" }));
    const response = await (await load()).json();
    expect(response.apps.map((app: { version: { data: { commit: string } } }) => app.version.data.commit))
      .toEqual(["new", "old"]);
    await load();
    expect(fetchApp.mock.calls.map(([url]) => url)).toEqual(["http://a/version", "http://b/version", "http://a/version"]);
  });

  it("retains versions across a database reopen and Shipyard restart", async () => {
    await load();
    db.$client.close();
    connect();
    await load();
    expect(fetchApp).toHaveBeenCalledTimes(2);
  });

  it("caches failed version checks until the next completed attempt", async () => {
    fetchApp.mockImplementation(async () => new Response("Unavailable", { status: 503 }));
    await load();
    await load();
    expect(fetchApp).toHaveBeenCalledTimes(2);
    const stop = run("a");
    store.updateRun(stop.id, { status: "success", finishedAt: Date.now() });
    fetchApp.mockImplementation(async () => Response.json({ commit: "recovered" }));
    const response = await (await load()).json();
    expect(response.apps[0].version).toEqual({ ok: true, data: { commit: "recovered" } });
    expect(response.apps[1].version).toEqual({ ok: false, error: "HTTP 503" });
  });

  it("refreshes an app when its version URL changes", async () => {
    await load();
    apps[0].versionUrl = "http://a/new-version";
    await load();
    expect(fetchApp.mock.calls.map(([url]) => url)).toEqual(["http://a/version", "http://b/version", "http://a/new-version"]);
  });

  it("shares in-flight lookups between concurrent dashboard requests", async () => {
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => { finish = resolve; });
    fetchApp.mockImplementation(() => pending.then(() => Response.json({ commit: "same" })));
    const first = load();
    const second = load();
    await waitFor(() => fetchApp.mock.calls.length === 2);
    finish(Response.json({}));
    await Promise.all([first, second]);
    expect(fetchApp).toHaveBeenCalledTimes(2);
  });

  it("does not let a pre-deploy lookup overwrite the new version", async () => {
    let finish!: (response: Response) => void;
    fetchApp.mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve; }));
    const first = load();
    await waitFor(() => fetchApp.mock.calls.length === 2);
    const deployment = run("a");
    store.updateRun(deployment.id, { status: "success", finishedAt: Date.now() });
    fetchApp.mockImplementation(async () => Response.json({ commit: "new" }));
    await load();
    finish(Response.json({ commit: "old" }));
    await first;
    const response = await (await load()).json();
    expect(response.apps[0].version.data.commit).toBe("new");
    expect(fetchApp).toHaveBeenCalledTimes(3);
  });
});
