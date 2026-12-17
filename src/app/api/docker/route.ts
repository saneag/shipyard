import { guardRequest } from "@/lib/guard";
import { readDockerStatus } from "@/lib/docker-control";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const denied = await guardRequest(req);
  if (denied) return denied;
  if (process.platform !== "linux") {
    return Response.json({ error: "Docker control unavailable on this host" }, { status: 503 });
  }
  return Response.json(await readDockerStatus());
}
