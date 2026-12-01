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
