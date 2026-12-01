"use client";

import { useEffect, useState } from "react";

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
      <h2>History</h2>
      <table>
        <thead>
          <tr><th>App</th><th>Status</th><th>Started</th><th>Duration</th><th>Exit</th></tr>
        </thead>
        <tbody>
          {runs.map((r) => (
            <tr key={r.id}>
              <td>{names[r.appId] ?? r.appId}</td>
              <td>{r.status}</td>
              <td>{fmt(r.startedAt)}</td>
              <td>{duration(r)}</td>
              <td>{r.exitCode ?? "-"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
