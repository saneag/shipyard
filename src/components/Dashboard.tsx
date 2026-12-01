"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AppCard, type AppInfo } from "./AppCard";
import { RunHistory } from "./RunHistory";

async function post(url: string, body?: unknown): Promise<string | null> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.ok) return null;
  const data = await res.json().catch(() => ({}));
  return data.error ?? `Request failed (${res.status})`;
}

export function Dashboard() {
  const [apps, setApps] = useState<AppInfo[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [mode, setMode] = useState<"parallel" | "sequence">("sequence");
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/apps");
      if (res.ok) setApps((await res.json()).apps);
    } catch {
      // network error, retry on the next poll
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(refresh, 0);
    const timer = setInterval(refresh, 4000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [refresh]);

  const act = async (fn: () => Promise<string | null>) => {
    try {
      setError(await fn());
    } catch {
      setError("Network error");
    }
    refresh();
  };

  const deploy = (id: string) =>
    act(() => post("/api/batches", { appIds: [id], mode: "parallel" }));

  const runSelected = () =>
    act(async () => {
      const ids = apps.filter((a) => selected.has(a.id)).map((a) => a.id);
      const err = await post("/api/batches", { appIds: ids, mode });
      if (!err) setSelected(new Set());
      return err;
    });

  const stopService = (ids: string[], label: string) => {
    if (!window.confirm(`Stop ${label}? This takes the service down.`)) return;
    act(async () => {
      const err = await post("/api/batches", { appIds: ids, mode: "parallel", action: "stop" });
      if (!err) setSelected(new Set());
      return err;
    });
  };

  const stopSelectedServices = () => {
    const chosen = apps.filter((a) => selected.has(a.id));
    stopService(chosen.map((a) => a.id), chosen.length === 1 ? chosen[0].name : `${chosen.length} services`);
  };

  const stopAllDeployments = () =>
    act(async () => {
      const batchIds = [...new Set(apps.flatMap((a) => (a.activeRun ? [a.activeRun.batchId] : [])))];
      const errors = await Promise.all(batchIds.map((id) => post(`/api/batches/${id}/cancel`)));
      return errors.find(Boolean) ?? null;
    });

  const selectable = apps.filter((a) => !a.activeRun);
  const selectedCount = selectable.filter((a) => selected.has(a.id)).length;
  const allSelected = selectable.length > 0 && selectedCount === selectable.length;
  const selectAllRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = selectedCount > 0 && !allSelected;
    }
  }, [selectedCount, allSelected]);

  const anyActive = apps.some((a) => a.activeRun);
  const names = Object.fromEntries(apps.map((a) => [a.id, a.name]));

  return (
    <>
      <div className="toolbar">
        <input
          ref={selectAllRef}
          type="checkbox"
          aria-label="Select all"
          checked={allSelected}
          disabled={selectable.length === 0}
          onChange={() => setSelected(allSelected ? new Set() : new Set(selectable.map((a) => a.id)))}
        />
        <select aria-label="Run mode" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
          <option value="sequence">Sequence</option>
          <option value="parallel">Parallel</option>
        </select>
        <button className="primary" disabled={selected.size === 0} onClick={runSelected}>Run selected</button>
        <button className="danger" disabled={selected.size === 0} onClick={stopSelectedServices}>Stop all</button>
        <button className="danger" disabled={!anyActive} onClick={stopAllDeployments}>Stop deployments</button>
      </div>
      {error && <div className="error">{error}</div>}
      {apps.map((app) => (
        <AppCard
          key={app.id}
          app={app}
          selected={selected.has(app.id)}
          onSelect={(checked) =>
            setSelected((prev) => {
              const next = new Set(prev);
              if (checked) next.add(app.id);
              else next.delete(app.id);
              return next;
            })
          }
          onDeploy={() => deploy(app.id)}
          onStopService={() => stopService([app.id], app.name)}
          onStopDeployment={(runId) => act(() => post(`/api/runs/${runId}/cancel`))}
        />
      ))}
      <RunHistory names={names} />
    </>
  );
}
