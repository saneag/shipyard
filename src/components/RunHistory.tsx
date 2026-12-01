"use client";

import { useEffect, useState } from "react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Button } from "@/components/ui/button";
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

export function RunHistory({ names }: { names: Record<string, string> }) {
  const [runs, setRuns] = useState<Run[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  useEffect(() => {
    const load = () =>
      fetch(`/api/runs?limit=${PAGE_SIZE}&page=${page}`)
        .then((r) => r.json())
        .then((d) => {
          setRuns(d.runs ?? []);
          setTotal(d.total ?? 0);
        })
        .catch(() => undefined);
    load();
    const timer = setInterval(load, 10_000);
    return () => clearInterval(timer);
  }, [page]);

  if (total === 0) return null;

  return (
    <section className="flex max-h-[35vh] min-h-0 shrink-0 flex-col lg:max-h-none">
      <h2 className="mb-2 shrink-0 text-lg font-semibold">History</h2>
      <ScrollArea className="min-h-0 flex-1">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>App</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Started</TableHead>
            <TableHead>Duration</TableHead>
            <TableHead>Exit</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {runs.map((r) => (
            <TableRow key={r.id}>
              <TableCell>{names[r.appId] ?? r.appId}</TableCell>
              <TableCell>{r.status}</TableCell>
              <TableCell>{fmt(r.startedAt)}</TableCell>
              <TableCell>{duration(r)}</TableCell>
              <TableCell>{r.exitCode ?? "-"}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      </ScrollArea>
      {pages > 1 && (
        <div className="mt-3 flex shrink-0 items-center justify-end gap-3 text-sm">
          <Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <span>Page {page} of {pages}</span>
          <Button variant="outline" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      )}
    </section>
  );
}
