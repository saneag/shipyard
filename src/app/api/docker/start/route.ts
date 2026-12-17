import path from "node:path";
import { auth } from "@/auth";
import { startDocker } from "@/lib/docker-control";
import { guardRequest } from "@/lib/guard";
import { createMailer } from "@/lib/notify";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const denied = await guardRequest(req);
  if (denied) return denied;
  if (process.platform !== "linux") {
    return Response.json({ error: "Docker control unavailable on this host" }, { status: 503 });
  }
  const session = await auth();
  const user = (session?.user as { login?: string } | undefined)?.login ?? "unknown";
  const dataDir = path.resolve(/*turbopackIgnore: true*/ process.env.SHIPYARD_DATA_DIR ?? "./data");
  const result = await startDocker({
    user,
    logPath: path.join(dataDir, "docker-control.log"),
    mailer: createMailer(),
    baseUrl: process.env.AUTH_URL,
  });
  if (result.status === "busy") return Response.json({ error: "A start is already running" }, { status: 409 });
  if (result.status === "failed") return Response.json({ error: "Failed to start Docker", output: result.output }, { status: 500 });
  return Response.json({ status: "started", output: result.output });
}
