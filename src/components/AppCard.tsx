"use client";

import { useState } from "react";
import { LogViewer } from "./LogViewer";

export type RunInfo = { id: string; batchId: string; status: string; startedAt: number | null };
export type AppInfo = {
  id: string;
  name: string;
  version: { ok: true; data: Record<string, unknown> } | { ok: false; error: string };
  activeRun: RunInfo | null;
  lastRun: RunInfo | null;
};

type Props = {
  app: AppInfo;
  selected: boolean;
  onSelect: (checked: boolean) => void;
  onDeploy: () => void;
  onStopService: () => void;
  onStopDeployment: (runId: string) => void;
};

function serviceState(version: AppInfo["version"]): "up" | "error" | "down" {
  if (version.ok) return "up";
  return /^HTTP |^Unexpected/.test(version.error) ? "error" : "down";
}

export function AppCard({ app, selected, onSelect, onDeploy, onStopService, onStopDeployment }: Props) {
  const [showLogs, setShowLogs] = useState(false);
  const current = app.activeRun ?? app.lastRun;
  const status = current?.status ?? "idle";
  const service = serviceState(app.version);

  return (
    <div className="card" data-testid={`app-${app.id}`}>
      <div className="card-head">
        <label className="title">
          <input
            type="checkbox"
            aria-label={`Select ${app.name}`}
            checked={selected}
            disabled={!!app.activeRun}
            onChange={(e) => onSelect(e.target.checked)}
          />
          {app.name}
          <span className={`badge ${status}`} data-testid="status" title="Deployment status">
            Deployment: {status}
          </span>
          <span className={`badge service-${service}`} data-testid="service-status" title="Service status">
            Service: {service}
          </span>
        </label>
        <div className="actions">
          <button onClick={() => setShowLogs((v) => !v)} disabled={!current}>Logs</button>
          {app.activeRun ? (
            <button className="danger" onClick={() => onStopDeployment(app.activeRun!.id)}>Stop deployment</button>
          ) : (
            <>
              <button className="danger" onClick={onStopService}>Stop service</button>
              <button className="primary" onClick={onDeploy}>Deploy</button>
            </>
          )}
        </div>
      </div>
      <div className="version">
        {app.version.ok
          ? Object.entries(app.version.data)
              .filter(([, v]) => typeof v !== "object")
              .map(([k, v]) => <span key={k}>{k}: {String(v)}</span>)
          : <span>/version unavailable: {app.version.error}</span>}
      </div>
      {!app.activeRun && app.lastRun?.status === "cancelled" && app.lastRun.startedAt && (
        <div className="warn">Cancelled, state unknown. Check the version above.</div>
      )}
      {showLogs && current && <LogViewer key={current.id} runId={current.id} />}
    </div>
  );
}
