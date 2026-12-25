import { channel } from "node:diagnostics_channel";
import type { IncomingMessage, ServerResponse } from "node:http";

const staticRoutes = new Set([
  "/api/apps",
  "/api/batches",
  "/api/docker",
  "/api/docker/start",
  "/api/runs",
  "/api/stats",
  "/api/version",
]);

const dynamicRoutes: [RegExp, string][] = [
  [/^\/api\/apps\/[^/]+\/logs$/, "/api/apps/[id]/logs"],
  [/^\/api\/auth\/.+$/, "/api/auth/[...nextauth]"],
  [/^\/api\/batches\/[^/]+\/cancel$/, "/api/batches/[id]/cancel"],
  [/^\/api\/runs\/[^/]+\/cancel$/, "/api/runs/[id]/cancel"],
  [/^\/api\/runs\/[^/]+\/stream$/, "/api/runs/[id]/stream"],
];

type ServerRequest = { request: IncomingMessage; response: ServerResponse };
const registration = globalThis as typeof globalThis & { shipyardHttpLoggingRegistered?: boolean };

export function registerRequestLogging() {
  if (registration.shipyardHttpLoggingRegistered) return;
  registration.shipyardHttpLoggingRegistered = true;

  channel("http.server.request.start").subscribe((message) => {
    const { request, response } = message as ServerRequest;
    const path = (request.url ?? "").split("?", 1)[0].replace(/\/$/, "");
    if (path !== "/api" && !path.startsWith("/api/")) return;

    const startedAt = performance.now();
    const route = staticRoutes.has(path) ? path : dynamicRoutes.find(([pattern]) => pattern.test(path))?.[1];
    response.once("finish", () => {
      const status = response.statusCode;
      if (status < 400 && path === "/api/version") return;

      console.log(JSON.stringify({
        event: "http_request",
        method: request.method,
        route,
        status,
        latencyMs: Math.round((performance.now() - startedAt) * 100) / 100,
      }));
    });
  });
}
