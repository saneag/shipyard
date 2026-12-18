import fs from "node:fs";
import type { AppConfig } from "./config";

export type MaintenanceStatus =
  | { configured: false }
  | { configured: true; enabled: boolean; error?: string };

export function readMaintenance(app: AppConfig): MaintenanceStatus {
  if (!app.maintenance || app.selfDeploy || app.id === "shipyard") return { configured: false };
  try {
    const stat = fs.lstatSync(app.maintenance.flagFile);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("Maintenance flag is not a regular file");
    return { configured: true, enabled: true };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { configured: true, enabled: false };
    return { configured: true, enabled: false, error: "Cannot read maintenance flag" };
  }
}

// The flag is the source of truth used by Nginx too. No reload or app restart is needed.
export function setMaintenance(app: AppConfig, enabled: boolean): MaintenanceStatus {
  const status = readMaintenance(app);
  if (!status.configured) throw new Error("Maintenance is not configured for this app");
  if (status.error) throw new Error(status.error);
  const flag = app.maintenance!.flagFile;
  if (enabled) {
    try {
      fs.writeFileSync(flag, "Under construction\n", { flag: "wx", mode: 0o644 });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
  } else {
    try {
      fs.unlinkSync(flag);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
  }
  const next = readMaintenance(app);
  if (!next.configured || next.error || next.enabled !== enabled) throw new Error("Maintenance flag could not be updated");
  return next;
}
