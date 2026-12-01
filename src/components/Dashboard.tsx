"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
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
  const [pendingStop, setPendingStop] = useState<{ ids: string[]; label: string } | null>(null);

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

  const stopService = (ids: string[], label: string) => setPendingStop({ ids, label });

  const confirmStop = () => {
    if (!pendingStop) return;
    const { ids } = pendingStop;
    setPendingStop(null);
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
  const selectAllState = allSelected ? true : selectedCount > 0 ? "indeterminate" : false;

  const anyActive = apps.some((a) => a.activeRun);
  const names = Object.fromEntries(apps.map((a) => [a.id, a.name]));

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="my-4 flex shrink-0 flex-wrap items-center gap-3">
        <Checkbox
          aria-label="Select all"
          checked={selectAllState}
          disabled={selectable.length === 0}
          onCheckedChange={() => setSelected(allSelected ? new Set() : new Set(selectable.map((a) => a.id)))}
        />
        <Select value={mode} onValueChange={(v) => setMode(v as typeof mode)}>
          <SelectTrigger aria-label="Run mode" className="w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="sequence">Sequence</SelectItem>
            <SelectItem value="parallel">Parallel</SelectItem>
          </SelectContent>
        </Select>
        <Button disabled={selected.size === 0} onClick={runSelected}>Run selected</Button>
        <Button variant="destructive" disabled={selected.size === 0} onClick={stopSelectedServices}>Stop all</Button>
        <Button variant="destructive" disabled={!anyActive} onClick={stopAllDeployments}>Stop deployments</Button>
      </div>
      {error && <div className="my-2 shrink-0 text-sm text-red-400">{error}</div>}
      <div className="flex min-h-0 flex-1 flex-col gap-3 lg:grid lg:grid-cols-[3fr_2fr] lg:grid-rows-[minmax(0,1fr)] lg:gap-6">
      <ScrollArea className="min-h-0 flex-1">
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
      </ScrollArea>
      <RunHistory names={names} />
      </div>
      <AlertDialog open={!!pendingStop} onOpenChange={(open) => !open && setPendingStop(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Stop {pendingStop?.label}?</AlertDialogTitle>
            <AlertDialogDescription>This takes the service down.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmStop}>Stop service</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
