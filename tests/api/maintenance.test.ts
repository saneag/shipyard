import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { auth } from "@/auth";
import { readMaintenance } from "@/lib/maintenance";
import { tmpDir } from "../helpers";

const state = vi.hoisted(() => ({ apps: [] as import("@/lib/config").AppConfig[], store: { sessionsValidAfter: () => 0 } }));
vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/services", () => ({ getServices: () => state }));
import { POST } from "@/app/api/apps/[id]/maintenance/route";

beforeEach(() => {
  process.env.SHIPYARD_ALLOWED_GITHUB_LOGIN = "me";
  process.env.SHIPYARD_DATA_DIR = tmpDir();
  state.apps = [
    { id: "blog", name: "Blog", script: "/bin/deploy", versionUrl: "http://localhost/version",
      maintenance: { flagFile: path.join(tmpDir(), "blog.enabled") } },
    { id: "shipyard", name: "Shipyard", script: "/bin/shipyard", versionUrl: "http://localhost/version", selfDeploy: true },
    { id: "unset", name: "Unset", script: "/bin/deploy", versionUrl: "http://localhost/version" },
  ];
  vi.mocked(auth).mockResolvedValue({ user: { id: "1", login: "me" } } as never);
});

const call = (id: string, body: unknown, origin = "http://shipyard.test") => POST(new Request(`http://shipyard.test/api/apps/${id}/maintenance`, {
  method: "POST", headers: { host: "shipyard.test", origin, "Content-Type": "application/json" }, body: JSON.stringify(body),
}), { params: Promise.resolve({ id }) });

describe("maintenance API", () => {
  it("requires authentication and the same origin before changing state", async () => {
    expect((await call("blog", { enabled: true }, "http://evil.test")).status).toBe(403);
    vi.mocked(auth).mockResolvedValue(null as never);
    expect((await call("blog", { enabled: true })).status).toBe(401);
    expect(readMaintenance(state.apps[0])).toEqual({ configured: true, enabled: false });
  });
  it("rejects malformed bodies, unknown apps, Shipyard and unconfigured apps", async () => {
    expect((await call("blog", { enabled: "true" })).status).toBe(400);
    expect((await call("missing", { enabled: true })).status).toBe(404);
    expect((await call("shipyard", { enabled: true })).status).toBe(400);
    expect((await call("unset", { enabled: true })).status).toBe(409);
  });
  it("closes and reopens public access without leaking flag paths", async () => {
    const closed = await call("blog", { enabled: true });
    expect(closed.status).toBe(200);
    expect(await closed.json()).toEqual({ maintenance: { configured: true, enabled: true } });
    expect((await call("blog", { enabled: false })).status).toBe(200);
    expect(readMaintenance(state.apps[0])).toEqual({ configured: true, enabled: false });
  });
});
