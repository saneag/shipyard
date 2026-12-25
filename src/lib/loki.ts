import { z } from "zod";
import type { LogRange, LogView, RequestStatus, ServiceLogs } from "./service-logs";

const maxEntries = 200;
const maxLineLength = 16_000;
const requestMarker = '"event":"http_request"';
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

const countsSchema = z.object({
  status: z.literal("success"),
  data: z.object({
    resultType: z.literal("vector"),
    result: z.array(z.object({
      metric: z.object({ status_class: z.enum(["2xx", "3xx", "4xx", "5xx"]) }),
      value: z.tuple([z.number(), z.string()]),
    })),
  }),
});

const requestSchema = z.object({
  method: z.string(),
  route: z.string().nullish(),
  status: z.number().int().min(100).max(599),
  latencyMs: z.number().nonnegative().nullish(),
});

async function queryLoki(path: string, params: Record<string, string>, signal: AbortSignal) {
  const url = new URL(path, process.env.SHIPYARD_LOKI_URL || "http://127.0.0.1:3102");
  url.search = new URLSearchParams(params).toString();
  const response = await fetch(url, {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
  });
  if (!response.ok) throw new Error(`Loki query failed with HTTP ${response.status}`);
  return response.json();
}

type QueryOptions = {
  range: LogRange;
  search: string;
  view: LogView;
  status?: RequestStatus;
  signal: AbortSignal;
};

export async function queryServiceLogs(
  service: string,
  { range, search, view, status, signal }: QueryOptions,
): Promise<ServiceLogs> {
  const selector = `{service_name=${JSON.stringify(service)}}`;
  const marker = JSON.stringify(requestMarker);
  const requests = view === "requests";
  const time = new Date().toISOString();
  const requestQuery = `${selector} |= ${marker}`;
  const counts = requests
    ? queryLoki("/loki/api/v1/query", {
        query: `sum by (status_class) (count_over_time(${requestQuery} | json status="status" | status =~ "[2345][0-9][0-9]" | label_format status_class="{{ substr 0 1 .status }}xx" | __error__="" [${range}]))`,
        time,
      }, signal)
    : undefined;

  let query = requests ? requestQuery : `${selector} != ${marker}`;
  if (search) query += ` |= ${JSON.stringify(search)}`;
  if (status) query += ` | json status="status" | status =~ "${status[0]}[0-9][0-9]"`;
  const [logs, totals] = await Promise.all([queryLoki("/loki/api/v1/query_range", {
    query, end: time,
    since: range,
    direction: "backward",
    limit: String(maxEntries + 1),
  }, signal), counts]);

  const { data } = responseSchema.parse(logs);
  const rows = data.result.flatMap((stream) => stream.values);
  rows.sort(([left], [right]) => right.localeCompare(left));
  return {
    entries: rows.slice(0, maxEntries).map(([timestamp, line]) => {
      const date = new Date(Number(timestamp.slice(0, -6))).toISOString();
      if (requests) {
        try {
          const parsed = requestSchema.parse(JSON.parse(line));
          const elapsed = parsed.latencyMs == null ? "" : ` · ${parsed.latencyMs} ms`;
          return { timestamp: date, status: parsed.status, line: `${parsed.method} ${parsed.route ?? "Unmatched route"}${elapsed}` };
        } catch {
          return { timestamp: date, line: "Could not parse request log" };
        }
      }
      return {
        timestamp: date,
        line: line.length > maxLineLength ? `${line.slice(0, maxLineLength)}…` : line,
      };
    }),
    hasMore: rows.length > maxEntries,
    ...(totals && { requestCounts: Object.fromEntries(
      countsSchema.parse(totals).data.result.map(({ metric, value }) => [metric.status_class, Number(value[1])]),
    ) }),
  };
}
