"use client";

import { useEffect, useState } from "react";
import { RefreshCw, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  defaultLogRange,
  logRanges,
  maxLogSearchLength,
  type LogRange,
  type ServiceLogs,
} from "@/lib/service-logs";

type Result = { logs: ServiceLogs } | { error: string };

export function ServiceLogViewer({ appId }: { appId: string }) {
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<{ q: string; range: LogRange }>({ q: "", range: defaultLogRange });
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams(filters);

    async function load() {
      try {
        const res = await fetch(`/api/apps/${encodeURIComponent(appId)}/logs?${params}`, {
          signal: controller.signal,
          cache: "no-store",
        });
        const data = await res.json();
        if (controller.signal.aborted) return;
        if (res.ok) setResult({ logs: data as ServiceLogs });
        else setResult({ error: data.error ?? "Could not load logs." });
      } catch {
        if (!controller.signal.aborted) setResult({ error: "Could not load logs." });
      }
    }

    void load();
    return () => controller.abort();
  }, [appId, filters]);

  function loadFilters(next: typeof filters) {
    setResult(null);
    setFilters(next);
  }

  const logs = result && "logs" in result ? result.logs : null;

  return (
    <>
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          loadFilters({ ...filters, q: search.trim() });
        }}
      >
        <Input
          aria-label="Search log text"
          type="search"
          placeholder="Search log text"
          value={search}
          maxLength={maxLogSearchLength}
          onChange={(event) => setSearch(event.target.value)}
          className="min-w-40 flex-1"
        />
        <Select
          value={filters.range}
          onValueChange={(range) => loadFilters({ ...filters, range: range as LogRange })}
        >
          <SelectTrigger aria-label="Log time range">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            {logRanges.map(({ value, label }) => (
              <SelectItem key={value} value={value}>{label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button variant="outline" type="submit">
          <Search /> Search
        </Button>
        <Button
          variant="outline"
          size="icon"
          type="button"
          aria-label="Refresh logs"
          title="Refresh logs"
          onClick={() => loadFilters({ ...filters })}
        >
          <RefreshCw />
        </Button>
      </form>
      <div
        role="region"
        aria-label="Log results"
        aria-busy={!result}
        tabIndex={0}
        className="min-h-32 flex-1 overflow-auto rounded-md border bg-black/60"
      >
        {!result && <p role="status" className="p-3 text-sm text-muted-foreground">Loading logs…</p>}
        {result && "error" in result && <p role="alert" className="p-3 text-sm text-red-400">{result.error}</p>}
        {logs?.entries.length === 0 && (
          <p role="status" className="p-3 text-sm text-muted-foreground">No logs match this search and time range.</p>
        )}
        {!!logs?.entries.length && (
          <ul className="divide-y divide-border font-mono text-xs">
            {logs.entries.map(({ timestamp, line }, index) => (
              <li key={`${timestamp}-${index}`} className="flex flex-col gap-x-4 gap-y-1 p-2 sm:flex-row">
                <time dateTime={timestamp} className="shrink-0 whitespace-nowrap text-muted-foreground">
                  {new Date(timestamp).toLocaleString()}
                </time>
                <span className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{line}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {!!logs?.entries.length && (
        <p role="status" className="text-xs text-muted-foreground">
          {logs.hasMore ? `Showing the newest ${logs.entries.length} matches. Narrow the search or time range to see specific entries.`
            : `${logs.entries.length} ${logs.entries.length === 1 ? "entry" : "entries"} · Newest first`}
        </p>
      )}
    </>
  );
}
