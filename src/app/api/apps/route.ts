import { guardRequest } from "@/lib/guard";
import { toPublicRun } from "@/lib/http";
import { getServices } from "@/lib/services";
import { isLatestCommit } from "@/lib/latest-commit";
import { fetchVersion } from "@/lib/version";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const denied = await guardRequest(req);
  if (denied) return denied;
  const { apps, store, scheduler } = getServices();
  scheduler.reconcile();
  const result = await Promise.all(
    apps.map(async (app) => {
      const version = await fetchVersion(app.versionUrl);
      return {
        id: app.id,
        name: app.name,
        url: app.url ?? null,
        selfDeploy: app.selfDeploy ?? false,
        version,
        isLatest: app.repo && version.ok ? await isLatestCommit(app.repo, version.data.commit) : false,
        activeRun: toPublicRun(store.activeRunForApp(app.id)),
        lastRun: toPublicRun(store.lastRunForApp(app.id)),
      };
    }),
  );
  return Response.json({ apps: result });
}
