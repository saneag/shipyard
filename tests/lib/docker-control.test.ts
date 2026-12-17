import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { isMounted, readDockerStatus, startDocker } from "@/lib/docker-control";
import { tmpDir } from "../helpers";

describe("isMounted", () => {
  it("matches the exact mount point in a mounts file", () => {
    const file = path.join(tmpDir(), "mounts");
    fs.writeFileSync(file, "/dev/sda1 /srv/hdd ext4 rw 0 0\n/dev/sdb1 /srv/hdd2 ext4 rw 0 0\n");
    expect(isMounted("/srv/hdd", file)).toBe("mounted");
    expect(isMounted("/srv/other", file)).toBe("unmounted");
    expect(isMounted("", file)).toBe("unknown");
    expect(isMounted("/srv/hdd", path.join(tmpDir(), "missing"))).toBe("unknown");
  });
});

describe("readDockerStatus", () => {
  it("reports docker from systemctl is-active", async () => {
    const env = { SHIPYARD_HDD_MOUNT: "" };
    expect((await readDockerStatus(env, async () => ({ code: 0, output: "" }))).docker).toBe("active");
    expect((await readDockerStatus(env, async () => ({ code: 3, output: "" }))).docker).toBe("inactive");
  });
});

describe("startDocker", () => {
  const options = () => ({ user: "saneag", logPath: path.join(tmpDir(), "docker.log"), now: () => new Date(0) });

  it("starts docker through sudo and writes an audit line", async () => {
    const run = vi.fn().mockResolvedValue({ code: 0, output: "" });
    const opts = options();
    expect(await startDocker({ ...opts, run })).toEqual({ status: "started", output: "" });
    expect(run).toHaveBeenCalledWith("sudo", ["-n", "systemctl", "start", "docker"], expect.any(Number));
    expect(fs.readFileSync(opts.logPath, "utf8")).toBe('1970-01-01T00:00:00.000Z user=saneag start-docker started ""\n');
  });

  it("emails and reports a failure", async () => {
    const mailer = vi.fn().mockResolvedValue(undefined);
    const run = vi.fn().mockResolvedValue({ code: 1, output: "sudo: a password is required" });
    const result = await startDocker({ ...options(), run, mailer });
    expect(result).toEqual({ status: "failed", output: "sudo: a password is required" });
    expect(mailer.mock.calls[0][0].subject).toBe("Shipyard: starting Docker failed");
    expect(mailer.mock.calls[0][0].text).toContain("a password is required");
  });

  it("refuses a second start while one is running and allows it afterwards", async () => {
    let release!: () => void;
    const slow = vi.fn(() => new Promise<{ code: number; output: string }>((r) => (release = () => r({ code: 0, output: "" }))));
    const first = startDocker({ ...options(), run: slow });
    expect(await startDocker({ ...options(), run: slow })).toEqual({ status: "busy" });
    release();
    await first;
    const run = vi.fn().mockResolvedValue({ code: 0, output: "" });
    expect((await startDocker({ ...options(), run })).status).toBe("started");
  });
});
