import { guardRequest } from "@/lib/guard";
import { readServerStats } from "@/lib/stats";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const denied = await guardRequest(req);
  if (denied) return denied;
  try {
    return Response.json(await readServerStats());
  } catch {
    return Response.json({ error: "Stats unavailable on this host" }, { status: 503 });
  }
}
