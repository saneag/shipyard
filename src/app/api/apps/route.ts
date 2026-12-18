import { guardRequest } from "@/lib/guard";
import { toPublicRun } from "@/lib/http";
import { getServices } from "@/lib/services";
import { fetchVersion } from "@/lib/version";
import { readMaintenance } from "@/lib/maintenance";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const denied = await guardRequest(req);
  if (denied) return denied;
  const { apps, store, scheduler } = getServices();
  scheduler.reconcile();
  const result = await Promise.all(
    apps.map(async (app) => ({
      id: app.id,
      name: app.name,
      url: app.url ?? null,
      repos: [app.repo ?? []].flat().map((repo) => ({ name: repo.split("/")[1], url: `https://github.com/${repo}` })),
      selfDeploy: app.selfDeploy ?? false,
      maintenance: readMaintenance(app),
      version: await fetchVersion(app.versionUrl),
      activeRun: toPublicRun(store.activeRunForApp(app.id)),
      lastRun: toPublicRun(store.lastRunForApp(app.id)),
    })),
  );
  return Response.json({ apps: result });
}
