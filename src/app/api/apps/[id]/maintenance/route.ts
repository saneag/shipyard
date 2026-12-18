import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { auth } from "@/auth";
import { guardRequest } from "@/lib/guard";
import { setMaintenance } from "@/lib/maintenance";
import { getServices } from "@/lib/services";

export const dynamic = "force-dynamic";

const Body = z.object({ enabled: z.boolean() }).strict();

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const denied = await guardRequest(req);
  if (denied) return denied;
  const { id } = await context.params;
  const app = getServices().apps.find((candidate) => candidate.id === id);
  if (!app) return Response.json({ error: "Unknown app" }, { status: 404 });
  if (app.selfDeploy || app.id === "shipyard") {
    return Response.json({ error: "Shipyard cannot be put under construction" }, { status: 400 });
  }
  if (!app.maintenance) return Response.json({ error: "Set up the Nginx maintenance gate first" }, { status: 409 });
  const body = Body.safeParse(await req.json().catch(() => null));
  if (!body.success) return Response.json({ error: "Expected an enabled boolean" }, { status: 400 });
  try {
    const maintenance = setMaintenance(app, body.data.enabled);
    const session = await auth();
    const user = (session?.user as { login?: string } | undefined)?.login ?? "unknown";
    try {
      const dataDir = path.resolve(/*turbopackIgnore: true*/ process.env.SHIPYARD_DATA_DIR ?? "./data");
      fs.mkdirSync(dataDir, { recursive: true });
      fs.appendFileSync(path.join(dataDir, "maintenance.log"),
        `${new Date().toISOString()} user=${JSON.stringify(user)} app=${app.id} maintenance=${body.data.enabled}\n`);
    } catch (err) {
      console.error("Failed to write maintenance audit log", err);
    }
    return Response.json({ maintenance });
  } catch (err) {
    console.error("Failed to switch maintenance mode", err);
    return Response.json({ error: "Could not update maintenance mode; check the flag directory permissions" }, { status: 500 });
  }
}
