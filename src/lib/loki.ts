import { z } from "zod";
import type { LogRange, ServiceLogs } from "./service-logs";

const maxEntries = 200;
const maxLineLength = 16_000;
const timestamp = z.string().regex(/^\d{1,19}$/).transform((value) => value.padStart(19, "0"));
const responseSchema = z.object({
  status: z.literal("success"),
  data: z.object({
    resultType: z.literal("streams"),
    result: z.array(z.object({
      values: z.array(z.tuple([timestamp, z.string()]).rest(z.unknown())),
    })),
  }),
});

export async function queryServiceLogs(
  service: string,
  range: LogRange,
  search: string,
  signal: AbortSignal,
): Promise<ServiceLogs> {
  const url = new URL("/loki/api/v1/query_range", process.env.SHIPYARD_LOKI_URL || "http://127.0.0.1:3102");
  const selector = `{service_name=${JSON.stringify(service)}}`;
  const query = search ? `${selector} |= ${JSON.stringify(search)}` : selector;
  url.search = new URLSearchParams({
    query,
    since: range,
    direction: "backward",
    limit: String(maxEntries + 1),
  }).toString();
  const response = await fetch(url, {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
  });
  if (!response.ok) throw new Error(`Loki query failed with HTTP ${response.status}`);

  const { data } = responseSchema.parse(await response.json());
  const rows = data.result.flatMap((stream) => stream.values);
  rows.sort(([left], [right]) => right.localeCompare(left));
  return {
    entries: rows.slice(0, maxEntries).map(([timestamp, line]) => ({
      timestamp: new Date(Number(timestamp.slice(0, -6))).toISOString(),
      line: line.length > maxLineLength ? `${line.slice(0, maxLineLength)}…` : line,
    })),
    hasMore: rows.length > maxEntries,
  };
}
