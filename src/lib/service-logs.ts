export const logRanges = [
  { value: "15m", label: "Last 15 minutes" },
  { value: "1h", label: "Last hour" },
  { value: "6h", label: "Last 6 hours" },
  { value: "24h", label: "Last 24 hours" },
  { value: "7d", label: "Last 7 days" },
] as const;

export const defaultLogRange = "1h";
export const maxLogSearchLength = 200;
export type LogRange = (typeof logRanges)[number]["value"];

export const requestStatuses = [
  { value: "2xx", label: "Success" },
  { value: "3xx", label: "Redirects" },
  { value: "4xx", label: "Client errors" },
  { value: "5xx", label: "Server errors" },
] as const;
export type RequestStatus = (typeof requestStatuses)[number]["value"];
export type LogView = "requests" | "runtime";

export type ServiceLogs = {
  entries: { timestamp: string; line: string; status?: number }[];
  hasMore: boolean;
  requestCounts?: Partial<Record<RequestStatus, number>>;
};
