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
import { Button } from "@/components/ui/button";
import type { DockerStatus } from "@/lib/docker-control";

export function DockerControl() {
  const [status, setStatus] = useState<DockerStatus | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const stopped = useRef(false);
  const [confirming, setConfirming] = useState(false);
  const [starting, setStarting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (stopped.current) return;
    try {
      const res = await fetch("/api/docker");
      if (res.ok) {
        setStatus(await res.json());
        setUnavailable(false);
      } else if (res.status === 503) {
        stopped.current = true;
        setUnavailable(true);
      }
    } catch {
      // network error, retry on the next poll
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(load, 0);
    const timer = setInterval(load, 10_000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [load]);

  async function start() {
    setStarting(true);
    setMessage(null);
    try {
      const res = await fetch("/api/docker/start", { method: "POST" });
      const body = await res.json().catch(() => ({}));
      setMessage(res.ok ? "Docker started" : (body.output || body.error || "Failed to start Docker"));
    } catch {
      setMessage("Failed to start Docker");
    } finally {
      setStarting(false);
      await load();
    }
  }

  if (unavailable || !status) return null;
  const active = status.docker === "active";

  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground" data-testid="docker-control">
        <span className={active ? undefined : "text-red-400"}>Docker {status.docker}</span>
        {status.hdd !== "unknown" && (
          <span className={status.hdd === "mounted" ? undefined : "text-red-400"}>HDD {status.hdd}</span>
        )}
        {!active && (
          <Button variant="outline" size="sm" disabled={starting} onClick={() => setConfirming(true)}>
            {starting ? "Starting…" : "Start Docker"}
          </Button>
        )}
        {message && <span className="max-w-full truncate sm:max-w-xs" title={message}>{message}</span>}
      </div>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Start Docker?</AlertDialogTitle>
            <AlertDialogDescription>
              {status.hdd === "unmounted"
                ? "The HDD is not mounted, so containers that use it may fail until it is back. Start Docker anyway?"
                : "This starts the Docker service on the server."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={start}>Start Docker</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
