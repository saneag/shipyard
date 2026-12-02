import fs from "node:fs";
import os from "node:os";

export type CpuTimes = { idle: number; total: number };
export type DiskCounters = { ioMs: number; readBytes: number; writeBytes: number };
export type RawSample = { at: number; cpu: CpuTimes; disk: DiskCounters };

export type ServerStats = {
  cpu: { percent: number; cores: number; temperatureC: number | null };
  memory: { usedBytes: number; totalBytes: number; percent: number };
  disk: {
    activePercent: number;
    readBytesPerSec: number;
    writeBytesPerSec: number;
    usedBytes: number;
    totalBytes: number;
    percent: number;
  };
};

export function parseCpuTimes(procStat: string): CpuTimes {
  const line = procStat.split("\n").find((l) => l.startsWith("cpu "));
  if (!line) throw new Error("no cpu line in /proc/stat");
  const f = line.trim().split(/\s+/).slice(1).map(Number);
  // idle + iowait count as idle; guest time is already included in user/nice
  const idle = f[3] + (f[4] ?? 0);
  const total = f.slice(0, 8).reduce((a, b) => a + (b || 0), 0);
  return { idle, total };
}

export function parseMemInfo(meminfo: string): { totalBytes: number; usedBytes: number } {
  const kb = (key: string) => {
    const m = meminfo.match(new RegExp(`^${key}:\\s+(\\d+)`, "m"));
    return m ? Number(m[1]) * 1024 : 0;
  };
  const totalBytes = kb("MemTotal");
  return { totalBytes, usedBytes: Math.max(0, totalBytes - kb("MemAvailable")) };
}

const PHYSICAL_DISK = /^(sd[a-z]+|vd[a-z]+|xvd[a-z]+|nvme\d+n\d+|mmcblk\d+)$/;

export function parseDiskStats(diskstats: string): DiskCounters {
  const sum: DiskCounters = { ioMs: 0, readBytes: 0, writeBytes: 0 };
  for (const line of diskstats.split("\n")) {
    const f = line.trim().split(/\s+/);
    if (!PHYSICAL_DISK.test(f[2] ?? "")) continue;
    // io_ticks (ms the device was busy) is the 10th stat field; sectors are 512 bytes
    sum.ioMs = Math.max(sum.ioMs, Number(f[12]));
    sum.readBytes += Number(f[5]) * 512;
    sum.writeBytes += Number(f[9]) * 512;
  }
  return sum;
}

export function parseTemperature(milliCelsius: string[]): number | null {
  const temps = milliCelsius.map((s) => Number(s.trim()) / 1000).filter((t) => Number.isFinite(t) && t > 0 && t < 150);
  return temps.length ? Math.max(...temps) : null;
}

const clampPercent = (n: number) => Math.min(100, Math.max(0, Number.isFinite(n) ? n : 0));
const round1 = (n: number) => Math.round(n * 10) / 10;

export function computeRates(prev: RawSample, next: RawSample) {
  const seconds = Math.max(0.001, (next.at - prev.at) / 1000);
  const totalDelta = next.cpu.total - prev.cpu.total;
  const idleDelta = next.cpu.idle - prev.cpu.idle;
  return {
    cpuPercent: round1(clampPercent(totalDelta > 0 ? (1 - idleDelta / totalDelta) * 100 : 0)),
    diskActivePercent: round1(clampPercent(((next.disk.ioMs - prev.disk.ioMs) / (seconds * 1000)) * 100)),
    readBytesPerSec: Math.max(0, (next.disk.readBytes - prev.disk.readBytes) / seconds),
    writeBytesPerSec: Math.max(0, (next.disk.writeBytes - prev.disk.writeBytes) / seconds),
  };
}

function readTemperature(): number | null {
  const values: string[] = [];
  for (const base of ["/sys/class/thermal", "/sys/class/hwmon"]) {
    let entries: string[] = [];
    try {
      entries = fs.readdirSync(base);
    } catch {
      continue;
    }
    for (const entry of entries) {
      const dir = `${base}/${entry}`;
      const files = base.endsWith("thermal") ? ["temp"] : fs.readdirSync(dir).filter((f) => /^temp\d+_input$/.test(f));
      for (const f of files) {
        try {
          values.push(fs.readFileSync(`${dir}/${f}`, "utf8"));
        } catch {
          // sensor not readable
        }
      }
    }
  }
  return parseTemperature(values);
}

const hasProc = fs.existsSync("/proc/stat");

// Dev fallback for hosts without /proc (macOS): no disk activity or temperature
function takeSample(): RawSample {
  if (!hasProc) {
    const times = os.cpus().reduce(
      (acc, c) => ({ idle: acc.idle + c.times.idle, total: acc.total + Object.values(c.times).reduce((a, b) => a + b, 0) }),
      { idle: 0, total: 0 },
    );
    return { at: Date.now(), cpu: times, disk: { ioMs: 0, readBytes: 0, writeBytes: 0 } };
  }
  return {
    at: Date.now(),
    cpu: parseCpuTimes(fs.readFileSync("/proc/stat", "utf8")),
    disk: parseDiskStats(fs.readFileSync("/proc/diskstats", "utf8")),
  };
}

const g = globalThis as unknown as { __shipyardStatsSample?: RawSample };

export async function readServerStats(): Promise<ServerStats> {
  let prev = g.__shipyardStatsSample;
  if (!prev) {
    prev = takeSample();
    await new Promise((r) => setTimeout(r, 250));
  }
  const next = takeSample();
  // keep the baseline at least a second old so concurrent polls don't get noisy deltas
  if (next.at - prev.at >= 1000 || !g.__shipyardStatsSample) g.__shipyardStatsSample = next;
  const rates = computeRates(prev, next);

  const mem = hasProc
    ? parseMemInfo(fs.readFileSync("/proc/meminfo", "utf8"))
    : { totalBytes: os.totalmem(), usedBytes: os.totalmem() - os.freemem() };
  const fsStat = fs.statfsSync("/");
  const diskTotal = fsStat.blocks * fsStat.bsize;
  const diskUsed = (fsStat.blocks - fsStat.bfree) * fsStat.bsize;

  return {
    cpu: {
      percent: rates.cpuPercent,
      cores: os.cpus().length,
      temperatureC: hasProc ? readTemperature() : null,
    },
    memory: {
      usedBytes: mem.usedBytes,
      totalBytes: mem.totalBytes,
      percent: round1(mem.totalBytes ? (mem.usedBytes / mem.totalBytes) * 100 : 0),
    },
    disk: {
      activePercent: rates.diskActivePercent,
      readBytesPerSec: rates.readBytesPerSec,
      writeBytesPerSec: rates.writeBytesPerSec,
      usedBytes: diskUsed,
      totalBytes: diskTotal,
      percent: round1(diskTotal ? (diskUsed / diskTotal) * 100 : 0),
    },
  };
}
