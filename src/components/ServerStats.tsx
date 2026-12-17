"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { ServerStats as Stats } from "@/lib/stats";

function formatBytes(n: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n.toFixed(i < 2 ? 0 : 1)} ${units[i]}`;
}

function useStats(intervalMs: number) {
  const [stats, setStats] = useState<Stats | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    let stopped = false;
    const load = async () => {
      try {
        const res = await fetch("/api/stats");
        if (stopped) return;
        if (res.ok) {
          setStats(await res.json());
          setUnavailable(false);
        } else if (res.status === 503) {
          setUnavailable(true);
        }
      } catch {
        // network error, retry on the next poll
      }
    };
    const first = setTimeout(load, 0);
    const timer = setInterval(load, intervalMs);
    return () => {
      stopped = true;
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [intervalMs]);
  return { stats, unavailable };
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </div>
  );
}

export function ServerStats() {
  const [open, setOpen] = useState(false);
  const { stats, unavailable } = useStats(3000);
  if (unavailable) return null;

  return (
    <>
      <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-sm text-muted-foreground tabular-nums" data-testid="stats-strip">
        <span>CPU {stats ? `${stats.cpu.percent.toFixed(0)}%` : "…"}</span>
        <span>RAM {stats ? `${stats.memory.percent.toFixed(0)}%` : "…"}</span>
        <span>Disk {stats ? `${stats.disk.activePercent.toFixed(0)}%` : "…"}</span>
        <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
          Server stats
        </Button>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Server stats</DialogTitle>
            <DialogDescription>Live, refreshed every few seconds.</DialogDescription>
          </DialogHeader>
          {stats && (
            <div className="space-y-4">
              <Section title="CPU">
                <Row label="Load" value={`${stats.cpu.percent.toFixed(0)}% (${stats.cpu.cores} cores)`} />
                <Row
                  label="Temperature"
                  value={stats.cpu.temperatureC === null ? "n/a" : `${stats.cpu.temperatureC.toFixed(0)} °C`}
                />
              </Section>
              <Section title="Memory">
                <Row label="Load" value={`${stats.memory.percent.toFixed(0)}%`} />
                <Row label="Used" value={`${formatBytes(stats.memory.usedBytes)} of ${formatBytes(stats.memory.totalBytes)}`} />
              </Section>
              <Section title="Disk">
                <Row label="Active time" value={`${stats.disk.activePercent.toFixed(0)}%`} />
                <Row label="Read" value={`${formatBytes(stats.disk.readBytesPerSec)}/s`} />
                <Row label="Write" value={`${formatBytes(stats.disk.writeBytesPerSec)}/s`} />
                <Row
                  label="Used space"
                  value={`${formatBytes(stats.disk.usedBytes)} of ${formatBytes(stats.disk.totalBytes)} (${stats.disk.percent.toFixed(0)}%)`}
                />
              </Section>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
