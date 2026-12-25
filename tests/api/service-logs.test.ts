import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { auth } from "@/auth";
import { GET } from "@/app/api/apps/[id]/logs/route";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/services", () => ({
  getServices: () => ({
    apps: [{ id: "cv" }, { id: "intercon", logService: "custom-api" }],
    store: { sessionsValidAfter: () => 0 },
  }),
}));

const fetchLoki = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubEnv("SHIPYARD_ALLOWED_GITHUB_ID", "1");
  vi.stubEnv("SHIPYARD_LOKI_URL", "http://127.0.0.1:3102");
  vi.mocked(auth).mockResolvedValue({ user: { id: "1", login: "me" } } as never);
  fetchLoki.mockReset();
  vi.stubGlobal("fetch", fetchLoki);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function searchLogs(id: string, query = "") {
  return GET(new Request(`http://shipyard.test/api/apps/${id}/logs?${query}`), {
    params: Promise.resolve({ id }),
  });
}

describe("app runtime logs", () => {
  it("requires authorization and rejects unknown apps and unsupported time ranges", async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never);
    expect((await searchLogs("cv")).status).toBe(401);
    expect((await searchLogs("not-configured")).status).toBe(404);
    expect((await searchLogs("cv", "range=30d")).status).toBe(400);
    expect(fetchLoki).not.toHaveBeenCalled();
  });

  it("queries the app's label and treats search text as a literal", async () => {
    const search = '" |~ ".+';
    fetchLoki.mockResolvedValueOnce(Response.json({
      status: "success",
      data: {
        resultType: "streams",
        result: [
          { values: [["1700000000000000011", "older entry"]] },
          { values: [["1700000000000000012", "newer entry", { level: "error" }]] },
        ],
      },
    }));
    const response = await searchLogs("cv", new URLSearchParams({ q: search, range: "15m" }).toString());
    const url = new URL(String(fetchLoki.mock.calls[0][0]));

    expect(url.pathname).toBe("/loki/api/v1/query_range");
    expect(url.searchParams.get("query")).toBe(`{service_name="personal-cv"} |= ${JSON.stringify(search)}`);
    expect(url.searchParams.get("since")).toBe("15m");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      entries: [
        { timestamp: "2023-11-14T22:13:20.000Z", line: "newer entry" },
        { timestamp: "2023-11-14T22:13:20.000Z", line: "older entry" },
      ],
      hasMore: false,
    });
  });

  it("uses a configured label and handles an unavailable Loki instance", async () => {
    fetchLoki.mockRejectedValueOnce(new Error("unreachable"));
    const response = await searchLogs("intercon");

    expect(new URL(String(fetchLoki.mock.calls[0][0])).searchParams.get("query"))
      .toBe('{service_name="custom-api"}');
    expect(response.status).toBe(502);
  });
});
