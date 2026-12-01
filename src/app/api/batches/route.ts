import { z } from "zod";
import { guardRequest } from "@/lib/guard";
import { errorResponse } from "@/lib/http";
import { getServices } from "@/lib/services";

export const dynamic = "force-dynamic";

const Body = z.object({
  appIds: z.array(z.string()),
  mode: z.enum(["parallel", "sequence"]),
  action: z.enum(["deploy", "stop"]).default("deploy"),
});

export async function POST(req: Request) {
  const denied = await guardRequest(req);
  if (denied) return denied;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid body" }, { status: 400 });
  try {
    const { batchId, runIds } = getServices().scheduler.startBatch(
      parsed.data.appIds,
      parsed.data.mode,
      parsed.data.action,
    );
    return Response.json({ batchId, runIds }, { status: 202 });
  } catch (err) {
    return errorResponse(err);
  }
}
