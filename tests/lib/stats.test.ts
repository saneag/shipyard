import { describe, expect, it } from "vitest";
import {
  computeRates,
  parseCpuTimes,
  parseDiskStats,
  parseMemInfo,
  parseTemperature,
  type RawSample,
} from "@/lib/stats";

describe("stats parsers", () => {
  it("parses cpu times", () => {
    const t = parseCpuTimes("cpu  100 0 50 800 50 0 0 0 0 0\ncpu0 1 1 1 1 1 1 1 1 0 0");
    expect(t).toEqual({ idle: 850, total: 1000 });
  });

  it("uses MemAvailable for used memory", () => {
    const m = parseMemInfo("MemTotal: 1000 kB\nMemFree: 100 kB\nMemAvailable: 400 kB\n");
    expect(m).toEqual({ totalBytes: 1024000, usedBytes: 614400 });
  });

  it("sums physical disks only, ignoring partitions and loop devices", () => {
    const d = parseDiskStats(
      [
        "   8 0 sda 10 0 100 5 20 0 200 7 0 500 12 0 0 0 0 0 0",
        "   8 1 sda1 10 0 100 5 20 0 200 7 0 400 12 0 0 0 0 0 0",
        "   7 0 loop0 1 0 8 1 0 0 0 0 0 9 1 0 0 0 0 0 0",
      ].join("\n"),
    );
    expect(d).toEqual({ ioMs: 500, readBytes: 100 * 512, writeBytes: 200 * 512 });
  });

  it("picks the hottest valid temperature", () => {
    expect(parseTemperature(["45000\n", "61500\n", "0", "junk"])).toBe(61.5);
    expect(parseTemperature([])).toBeNull();
  });

  it("computes cpu and disk activity from deltas", () => {
    const a: RawSample = { at: 0, cpu: { idle: 800, total: 1000 }, disk: { ioMs: 0, readBytes: 0, writeBytes: 0 } };
    const b: RawSample = {
      at: 2000,
      cpu: { idle: 1000, total: 1400 },
      disk: { ioMs: 1000, readBytes: 4096, writeBytes: 2048 },
    };
    expect(computeRates(a, b)).toEqual({
      cpuPercent: 50,
      diskActivePercent: 50,
      readBytesPerSec: 2048,
      writeBytesPerSec: 1024,
    });
  });
});
