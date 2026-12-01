"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

type Run = {
  id: string;
  appId: string;
  status: string;
  exitCode: number | null;
  startedAt: number | null;
  finishedAt: number | null;
};

const PAGE_SIZE = 100;

const fmt = (ms: number | null) => (ms ? new Date(ms).toLocaleString() : "-");
const duration = (r: Run) =>
  r.startedAt && r.finishedAt ? `${Math.round((r.finishedAt - r.startedAt) / 1000)}s` : "-";

function AppHistory({
  appId,
  name,
  onTotal,
}: {
  appId: string;
  name: string;
  onTotal: (appId: string, total: number) => void;
}) {
  const [runs, setRuns] = useState<Run[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  useEffect(() => {
    const load = () =>
      fetch(`/api/runs?appId=${encodeURIComponent(appId)}&limit=${PAGE_SIZE}&page=${page}`)
        .then((r) => r.json())
        .then((d) => {
          setRuns(d.runs ?? []);
          setTotal(d.total ?? 0);
          onTotal(appId, d.total ?? 0);
        })
        .catch(() => undefined);
    load();
    const timer = setInterval(load, 10_000);
    return () => clearInterval(timer);
  }, [appId, page, onTotal]);

  if (total === 0) return null;

  return (
    <div className="mb-6">
      <h3 className="mb-1 font-medium">
        {name} <span className="text-sm text-muted-foreground">({total})</span>
      </h3>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Status</TableHead>
            <TableHead>Started</TableHead>
            <TableHead>Duration</TableHead>
            <TableHead>Exit</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {runs.map((r) => (
            <TableRow key={r.id}>
              <TableCell>{r.status}</TableCell>
              <TableCell>{fmt(r.startedAt)}</TableCell>
              <TableCell>{duration(r)}</TableCell>
              <TableCell>{r.exitCode ?? "-"}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {pages > 1 && (
        <div className="mt-2 flex items-center justify-end gap-3 text-sm">
          <Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <span>Page {page} of {pages}</span>
          <Button variant="outline" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      )}
    </div>
  );
}

export function RunHistory({ names }: { names: Record<string, string> }) {
  const [totals, setTotals] = useState<Record<string, number>>({});
  const empty = Object.values(totals).every((t) => t === 0);
  const onTotal = useCallback(
    (appId: string, total: number) =>
      setTotals((prev) => (prev[appId] === total ? prev : { ...prev, [appId]: total })),
    [],
  );

  return (
    <section className={empty ? "hidden" : "flex max-h-[35vh] min-h-0 shrink-0 flex-col lg:max-h-none"}>
      <h2 className="mb-2 shrink-0 text-lg font-semibold">History</h2>
      <ScrollArea className="min-h-0 flex-1">
        {Object.entries(names).map(([id, name]) => (
          <AppHistory key={id} appId={id} name={name} onTotal={onTotal} />
        ))}
      </ScrollArea>
    </section>
  );
}
