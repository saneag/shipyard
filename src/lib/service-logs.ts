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

export type ServiceLogs = {
  entries: { timestamp: string; line: string }[];
  hasMore: boolean;
};
