"use client";

import { useEffect, useState } from "react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

type Run = {
  id: string;
  appId: string;
  status: string;
  exitCode: number | null;
  startedAt: number | null;
  finishedAt: number | null;
};

const fmt = (ms: number | null) => (ms ? new Date(ms).toLocaleString() : "-");
const duration = (r: Run) =>
  r.startedAt && r.finishedAt ? `${Math.round((r.finishedAt - r.startedAt) / 1000)}s` : "-";

export function RunHistory({ names }: { names: Record<string, string> }) {
  const [runs, setRuns] = useState<Run[]>([]);

  useEffect(() => {
    const load = () =>
      fetch("/api/runs?limit=30")
        .then((r) => r.json())
        .then((d) => setRuns(d.runs ?? []))
        .catch(() => undefined);
    load();
    const timer = setInterval(load, 10_000);
    return () => clearInterval(timer);
  }, []);

  return (
    <section>
      <h2 className="mb-2 text-lg font-semibold">History</h2>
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
    </section>
  );
}
