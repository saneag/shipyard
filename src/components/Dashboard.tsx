"use client";

import { useCallback, useEffect, useRef, useState } from "react";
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
import { arrangeApps } from "@/lib/app-list";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Layers, ListOrdered } from "lucide-react";
import { cn } from "@/lib/utils";
import { ServerStats } from "./ServerStats";
import { DockerControl } from "./DockerControl";
import { AppCard, serviceState, type AppInfo } from "./AppCard";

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
  const [query, setQuery] = useState("");
  const [pendingStop, setPendingStop] = useState<{ ids: string[]; label: string } | null>(null);

  const selfDeployRun = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/apps");
      if (!res.ok) return;
      const next: AppInfo[] = (await res.json()).apps;
      // Shipyard restarts itself on deploy, so the open page runs the old UI until it is reloaded.
      const self = next.find((a) => a.selfDeploy);
      if (self?.activeRun) selfDeployRun.current = self.activeRun.id;
      else if (selfDeployRun.current && self?.lastRun?.id === selfDeployRun.current) {
        const succeeded = self.lastRun.status === "success";
        selfDeployRun.current = null;
        if (succeeded) {
          window.location.reload();
          return;
        }
      }
      setApps(next);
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
    act(() => post("/api/batches", { appIds: [id], mode }));

  const runSelected = () =>
    act(async () => {
      const err = await post("/api/batches", { appIds: deployable.map((a) => a.id), mode });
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

  const { showSearch, visible: visibleApps } = arrangeApps(apps, query);
  const chosenApps = visibleApps.filter((a) => selected.has(a.id));
  const deployable = chosenApps.filter((a) => !a.activeRun);
  const deploying = chosenApps.filter((a) => a.activeRun && !a.selfDeploy);
  const runningSelected = deployable.filter((a) => serviceState(a.version) !== "down" && !a.selfDeploy);

  const stopSelectedServices = () => {
    const chosen = runningSelected;
    stopService(chosen.map((a) => a.id), chosen.length === 1 ? chosen[0].name : `${chosen.length} services`);
  };

  const stopAllDeployments = () =>
    act(async () => {
      const errors = await Promise.all(deploying.map((a) => post(`/api/runs/${a.activeRun!.id}/cancel`)));
      return errors.find(Boolean) ?? null;
    });

  const selectable = visibleApps.filter((a) => !a.selfDeploy);
  const selectedCount = selectable.filter((a) => selected.has(a.id)).length;
  const allSelected = selectable.length > 0 && selectedCount === selectable.length;
  const selectAllState = allSelected ? true : selectedCount > 0 ? "indeterminate" : false;


  return (
    <div>
      <div className="my-4 flex flex-wrap items-center gap-3">
        <Checkbox
          aria-label="Select all"
          checked={selectAllState}
          disabled={selectable.length === 0}
          onCheckedChange={() => setSelected(allSelected ? new Set() : new Set(selectable.map((a) => a.id)))}
        />
        <div role="radiogroup" aria-label="Run mode" className="inline-flex rounded-lg border bg-muted/40 p-0.5">
          {(
            [
              { value: "sequence", label: "Sequence", Icon: ListOrdered },
              { value: "parallel", label: "Parallel", Icon: Layers },
            ] as const
          ).map(({ value, label, Icon }) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={mode === value}
              onClick={() => setMode(value)}
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                mode === value ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="size-4" />
              {label}
            </button>
          ))}
        </div>
        {deployable.length > 0 && <Button onClick={runSelected}>Deploy selected</Button>}
        {runningSelected.length > 0 && (
          <Button variant="destructive" onClick={stopSelectedServices}>Stop service</Button>
        )}
        {deploying.length > 0 && (
          <Button variant="destructive" onClick={stopAllDeployments}>Stop deployments</Button>
        )}
        <div className="ml-auto flex w-full flex-wrap items-center justify-end gap-x-4 gap-y-2 sm:w-auto">
          <DockerControl />
          <ServerStats />
        </div>
      </div>
      {error && <div className="my-2 text-sm text-red-400">{error}</div>}
      <div>
      {showSearch && (
        <Input
          type="search"
          aria-label="Search apps"
          placeholder="Search apps"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="mb-3"
        />
      )}
      {visibleApps.map((app) => (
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
          queueDeploy={mode === "sequence"}
          onStopService={() => stopService([app.id], app.name)}
          onStopDeployment={(runId) => act(() => post(`/api/runs/${runId}/cancel`))}
          onMaintenanceChange={refresh}
        />
      ))}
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
