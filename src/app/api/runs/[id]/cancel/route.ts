import { guardRequest } from "@/lib/guard";
import { getServices } from "@/lib/services";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardRequest(req);
  if (denied) return denied;
  const { id } = await params;
  const result = getServices().scheduler.cancelRun(id);
  if (result === "not_found") return Response.json({ error: "Not found" }, { status: 404 });
  if (result === "not_active") return Response.json({ error: "Run is not active" }, { status: 409 });
  return Response.json({ status: "cancelled" });
}
