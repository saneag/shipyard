import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parse } from "yaml";
import { z } from "zod";

const RepoSchema = z.string().regex(/^[\w.-]+\/[\w.-]+$/, "repo must look like owner/name");

const AppSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/, "id must be lowercase letters, digits, dashes"),
  name: z.string().min(1),
  script: z.string().min(1),
  versionUrl: z.string().url(),
  url: z.string().url().optional(),
  repo: z.union([RepoSchema, z.array(RepoSchema).min(1)]).optional(),
  selfDeploy: z.boolean().optional(),
  maintenance: z.object({ flagFile: z.string().min(1) }).optional(),
});
const FileSchema = z.object({ apps: z.array(AppSchema).min(1) });

export type AppConfig = z.infer<typeof AppSchema>;

function expandHome(p: string): string {
  return p === "~" || p.startsWith("~/") ? path.join(os.homedir(), p.slice(1)) : p;
}

export function loadConfig(configPath: string, binDir: string): AppConfig[] {
  const parsed = FileSchema.parse(parse(fs.readFileSync(configPath, "utf8")));
  const root = path.resolve(expandHome(binDir));
  const seen = new Set<string>();
  const maintenanceFlags = new Set<string>();

  return parsed.apps.map((app) => {
    if (seen.has(app.id)) throw new Error(`Duplicate app id: ${app.id}`);
    seen.add(app.id);

    if (app.maintenance) {
      if (app.selfDeploy || app.id === "shipyard") {
        throw new Error("Shipyard cannot be put under construction");
      }
      if (!path.isAbsolute(expandHome(app.maintenance.flagFile))) {
        throw new Error(`Maintenance flag for ${app.id} must be an absolute path`);
      }
      app.maintenance.flagFile = path.resolve(expandHome(app.maintenance.flagFile));
      if (maintenanceFlags.has(app.maintenance.flagFile)) {
        throw new Error(`Duplicate maintenance flag for ${app.id}`);
      }
      maintenanceFlags.add(app.maintenance.flagFile);
    }

    const script = path.resolve(expandHome(app.script));
    if (!script.startsWith(root + path.sep)) {
      throw new Error(`Script for ${app.id} must be inside ${root}`);
    }
    if (!fs.existsSync(script) || !fs.statSync(script).isFile()) {
      throw new Error(`Script not found for ${app.id}: ${script}`);
    }
    try {
      fs.accessSync(script, fs.constants.X_OK);
    } catch {
      throw new Error(`Script for ${app.id} is not executable: ${script}`);
    }
    return { ...app, script };
  });
}
