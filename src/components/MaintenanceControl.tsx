"use client";

import { useState } from "react";
import { Construction, Globe } from "lucide-react";
import type { MaintenanceStatus } from "@/lib/maintenance";
import { Button } from "./ui/button";

export function MaintenanceControl({ id, name, status, onChange }: {
  id: string;
  name: string;
  status?: MaintenanceStatus;
  onChange: () => void | Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const enabled = status?.configured && status.enabled;
  const unavailable = !status?.configured || !!status.error;

  const switchMode = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/apps/${encodeURIComponent(id)}/maintenance`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: !enabled }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? `Request failed (${res.status})`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error");
    } finally {
      await onChange();
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col items-start gap-1">
      <Button
        variant="outline"
        disabled={busy || unavailable}
        aria-label={`${enabled ? "Open to public" : "Under construction"}: ${name}`}
        aria-pressed={!!enabled}
        title={status?.configured
          ? status.error ?? (enabled ? "Restore public access" : "Block public access; your home network keeps access")
          : "Set up the Nginx maintenance gate in apps.yaml first"}
        onClick={switchMode}
      >
        {enabled ? <Globe /> : <Construction />}
        {busy ? "Switching…" : unavailable ? "Maintenance: setup required" : enabled ? "Open to public" : "Under construction"}
      </Button>
      {error && <span role="alert" className="max-w-64 text-xs text-red-400">{error}</span>}
    </div>
  );
}
