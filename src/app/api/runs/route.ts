import { guardRequest } from "@/lib/guard";
import { toPublicRun } from "@/lib/http";
import { getServices } from "@/lib/services";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const denied = await guardRequest(req);
  if (denied) return denied;
  const url = new URL(req.url);
  const appId = url.searchParams.get("appId") ?? undefined;
  const limit = Math.max(1, Math.min(200, Math.trunc(Number(url.searchParams.get("limit") ?? 100)) || 100));
  const page = Math.max(1, Math.trunc(Number(url.searchParams.get("page") ?? 1)) || 1);
  const { store } = getServices();
  const runs = store.listRuns({ appId, limit, offset: (page - 1) * limit });
  return Response.json({ runs: runs.map(toPublicRun), total: store.countRuns({ appId }), page, limit });
}
