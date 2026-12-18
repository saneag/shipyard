import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tmpDir } from "../helpers";

// Run against an actual Nginx binary, locally or in CI: SHIPYARD_TEST_NGINX=/path/to/nginx.
const binary = process.env.SHIPYARD_TEST_NGINX;
describe.skipIf(!binary)("Nginx maintenance gate", () => {
  const dir = tmpDir();
  const flag = path.join(dir, "blog.enabled").replaceAll("\\", "/");
  let child: ChildProcess;
  let port: number;
  let apiPort: number;
  let untrustedPort: number;

  const freePort = () => new Promise<number>((resolve) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const value = (server.address() as net.AddressInfo).port;
      server.close(() => resolve(value));
    });
  });
  const request = (uri = "/", options: RequestInit = {}, target = port) => fetch(`http://127.0.0.1:${target}${uri}`, {
    ...options, redirect: "manual", headers: { "CF-Connecting-IP": "203.0.113.10", ...options.headers },
  });

  beforeAll(async () => {
    port = await freePort();
    apiPort = await freePort();
    untrustedPort = await freePort();
    const gate = fs.readFileSync("deploy/maintenance-server.conf", "utf8")
      .replaceAll("/var/lib/shipyard-maintenance/blog.enabled", flag);
    const apiGate = fs.readFileSync("deploy/maintenance-api-server.conf", "utf8")
      .replaceAll("/var/lib/shipyard-maintenance/blog.enabled", flag);
    fs.mkdirSync(path.join(dir, "logs"));
    fs.mkdirSync(path.join(dir, "temp"));
    const server = (listen: number, trusted = true) => `server {
      listen 127.0.0.1:${listen};
      ${trusted ? "set_real_ip_from 127.0.0.1;" : ""}
      real_ip_header CF-Connecting-IP;
      ${listen === apiPort ? apiGate : gate}
      location / { return 200 'app'; }
      location ^~ /api/ { return 200 'api'; }
      location ~* \\.js$ { return 200 'asset'; }
    }`;
    fs.writeFileSync(path.join(dir, "nginx.conf"), `daemon off; worker_processes 1;
      events { worker_connections 64; }
      http {
        geo $shipyard_home_network { default 0; 192.168.0.0/24 1; 198.51.100.7/32 1; }
        ${server(port)}
        ${server(apiPort)}
        ${server(untrustedPort, false)}
      }`);
    const args = ["-p", `${dir.replaceAll("\\", "/")}/`, "-c", "nginx.conf"];
    const check = spawnSync(binary!, [...args, "-t"], { windowsHide: true, encoding: "utf8" });
    if (check.status !== 0) throw new Error(check.stderr || check.error?.message);
    child = spawn(binary!, args, { windowsHide: true, stdio: "ignore" });
    for (let i = 0; i < 50; i++) {
      try { await request(); return; } catch { await new Promise((resolve) => setTimeout(resolve, 50)); }
    }
    throw new Error("Nginx did not start");
  });

  afterAll(() => {
    if (child) spawnSync(binary!, ["-p", `${dir.replaceAll("\\", "/")}/`, "-c", "nginx.conf", "-s", "stop"], { windowsHide: true });
    child?.kill();
  });

  it("allows public traffic while live", async () => {
    expect((await request()).status).toBe(200);
    expect((await request("/api/private", { method: "POST" }, apiPort)).status).toBe(200);
  });

  it("blocks public pages, assets, APIs and every API method on both listeners", async () => {
    fs.writeFileSync(flag, "closed");
    for (const target of [port, apiPort]) {
      const page = await request("/settings?secret=1", { headers: { Accept: "text/html" } }, target);
      expect(page.status).toBe(target === apiPort ? 503 : 302);
      expect(page.headers.get("location")).toBe(target === apiPort ? null : "/under-construction");
      expect(page.headers.get("cache-control")).toBe("no-store");
      const construction = await request("/under-construction", { headers: { Accept: "text/html" } }, target);
      expect(construction.status).toBe(503);
      expect(await construction.text()).toContain("Under construction");
      expect((await request("/assets/main.js", {}, target)).status).toBe(503);
      for (const method of ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
        expect((await request("/api/private", { method, headers: { Accept: "text/html" } }, target)).status).toBe(503);
      }
      expect((await request("/rpc", { method: "POST" }, target)).status).toBe(503);
      if (target === apiPort) {
        const sdk = await request("/sdk/v1/flags", { headers: { Accept: "text/html" } }, target);
        expect(sdk.status).toBe(503);
        expect(await sdk.json()).toEqual({ error: "Under construction" });
      }
      expect((await request("/private", { headers: { "X-Forwarded-For": "192.168.0.16" } }, target)).status).toBe(503);
    }
  });

  it("allows home clients to use pages and APIs during maintenance", async () => {
    for (const target of [port, apiPort]) {
      for (const method of ["GET", "POST", "OPTIONS"]) {
        const res = await request("/api/private", { method, headers: { "CF-Connecting-IP": "192.168.0.25" } }, target);
        expect(res.status).toBe(200);
        expect(await res.text()).toBe("api");
      }
      expect((await request("/", { headers: { "CF-Connecting-IP": "198.51.100.7" } }, target)).status).toBe(200);
    }
    expect((await request("/api/private", { headers: { "CF-Connecting-IP": "192.168.0.25" } }, untrustedPort)).status).toBe(503);
  });

  it("restores public traffic immediately when the flag is removed", async () => {
    fs.unlinkSync(flag);
    expect((await request("/api/private", { method: "POST" })).status).toBe(200);
  });
});
