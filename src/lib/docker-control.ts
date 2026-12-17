import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { renderActionEmail } from "./email-template";
import type { Mailer } from "./notify";

export type DockerStatus = { docker: "active" | "inactive"; hdd: "mounted" | "unmounted" | "unknown" };
export type StartResult =
  | { status: "started"; output: string }
  | { status: "busy" }
  | { status: "failed"; output: string };

type RunCommand = (file: string, args: string[], timeoutMs: number) => Promise<{ code: number; output: string }>;

const START_TIMEOUT_MS = 60_000;

const runCommand: RunCommand = (file, args, timeoutMs) =>
  new Promise((resolve) => {
    execFile(file, args, { timeout: timeoutMs }, (err, stdout, stderr) => {
      const output = `${stdout}${stderr}`.trim() || (err ? err.message : "");
      const code = err ? (typeof err.code === "number" ? err.code : 1) : 0;
      resolve({ code, output });
    });
  });

// The drive that Docker volumes are bind-mounted from; set SHIPYARD_HDD_MOUNT to empty to skip the check.
function hddMountPoint(env: Record<string, string | undefined>): string {
  return env.SHIPYARD_HDD_MOUNT ?? "/srv/hdd";
}

export function isMounted(mountPoint: string, mountsFile = "/proc/mounts"): DockerStatus["hdd"] {
  if (!mountPoint) return "unknown";
  try {
    const mounts = fs.readFileSync(mountsFile, "utf8").split("\n");
    const escaped = mountPoint.replace(/ /g, "\\040");
    return mounts.some((line) => line.split(" ")[1] === escaped) ? "mounted" : "unmounted";
  } catch {
    return "unknown";
  }
}

export async function readDockerStatus(
  env: Record<string, string | undefined> = process.env,
  run: RunCommand = runCommand,
): Promise<DockerStatus> {
  const { code } = await run("systemctl", ["is-active", "--quiet", "docker"], 5000);
  return { docker: code === 0 ? "active" : "inactive", hdd: isMounted(hddMountPoint(env)) };
}

const g = globalThis as unknown as { __shipyardDockerStart?: Promise<StartResult> };

export type StartOptions = {
  user: string;
  logPath: string;
  mailer?: Mailer;
  baseUrl?: string;
  run?: RunCommand;
  now?: () => Date;
};

function audit(logPath: string, user: string, result: StartResult, now: () => Date) {
  const output = "output" in result ? ` ${JSON.stringify(result.output)}` : "";
  try {
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    fs.appendFileSync(logPath, `${now().toISOString()} user=${user} start-docker ${result.status}${output}\n`);
  } catch (err) {
    console.error("Failed to write the docker audit log", err);
  }
}

function failureMail(user: string, output: string, baseUrl: string | undefined) {
  const root = baseUrl?.replace(/\/+$/, "");
  const detail = output || "(no output)";
  return {
    subject: "Shipyard: starting Docker failed",
    text: `${user} tried to start Docker from Shipyard and it failed.\n\nOutput:\n${detail}${root ? `\n\nOpen Shipyard: ${root}` : ""}`,
    html: renderActionEmail({
      preheader: "Starting Docker from Shipyard failed.",
      heading: "Starting Docker failed",
      paragraphs: [`${user} tried to start Docker from Shipyard and it failed. Output:`],
      details: detail,
      buttonLabel: root ? "Open Shipyard" : undefined,
      url: root,
      footnote: "You receive this because failure emails are enabled for this Shipyard instance.",
      webUrl: root,
    }),
  };
}

// Only one start runs at a time; a second request while one is running gets "busy".
export async function startDocker(options: StartOptions): Promise<StartResult> {
  if (g.__shipyardDockerStart) return { status: "busy" };
  const { user, logPath, mailer, baseUrl, run = runCommand, now = () => new Date() } = options;
  const attempt = (async (): Promise<StartResult> => {
    const { code, output } = await run("sudo", ["-n", "systemctl", "start", "docker"], START_TIMEOUT_MS);
    const result: StartResult = code === 0 ? { status: "started", output } : { status: "failed", output };
    audit(logPath, user, result, now);
    if (result.status === "failed") await mailer?.(failureMail(user, output, baseUrl));
    return result;
  })();
  g.__shipyardDockerStart = attempt;
  try {
    return await attempt;
  } finally {
    g.__shipyardDockerStart = undefined;
  }
}
