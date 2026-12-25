import { guardRequest } from "@/lib/guard";
import { queryServiceLogs } from "@/lib/loki";
import { defaultLogRange, logRanges, maxLogSearchLength } from "@/lib/service-logs";
import { getServices } from "@/lib/services";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardRequest(req);
  if (denied) return denied;

  const { id } = await params;
  const app = getServices().apps.find((app) => app.id === id);
  const headers = { "Cache-Control": "no-store" };
  if (!app) return Response.json({ error: "App not found" }, { status: 404, headers });

  const { searchParams } = new URL(req.url);
  const range = searchParams.get("range") ?? defaultLogRange;
  const selectedRange = logRanges.find(({ value }) => value === range);
  const search = (searchParams.get("q") ?? "").trim();
  if (!selectedRange || search.length > maxLogSearchLength) {
    return Response.json({ error: "Invalid log search or time range" }, { status: 400, headers });
  }

  const defaultService = id === "cv" ? "personal-cv" : id === "intercon" ? "commercial-review" : id;
  try {
    const logs = await queryServiceLogs(app.logService ?? defaultService, selectedRange.value, search, req.signal);
    return Response.json(logs, { headers });
  } catch {
    return Response.json({ error: "Logs are unavailable. Check that Loki is running." }, { status: 502, headers });
  }
}
