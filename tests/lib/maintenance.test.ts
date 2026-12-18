import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { readMaintenance, setMaintenance } from "@/lib/maintenance";
import { tmpDir } from "../helpers";

const app = () => ({ id: "blog", name: "Blog", script: "/bin/deploy", versionUrl: "http://localhost/version",
  maintenance: { flagFile: path.join(tmpDir(), "blog.enabled") } });

describe("maintenance flags", () => {
  it("persists mode across readers, is idempotent, and leaves other projects alone", () => {
    const a = app();
    const b = app();
    expect(readMaintenance(a)).toEqual({ configured: true, enabled: false });
    expect(setMaintenance(a, true)).toEqual({ configured: true, enabled: true });
    expect(setMaintenance(a, true)).toEqual({ configured: true, enabled: true });
    expect(readMaintenance({ ...a })).toEqual({ configured: true, enabled: true });
    expect(readMaintenance(b)).toEqual({ configured: true, enabled: false });
    expect(setMaintenance(a, false)).toEqual({ configured: true, enabled: false });
    expect(setMaintenance(a, false)).toEqual({ configured: true, enabled: false });
  });

  it("refuses Shipyard and apps without a gate", () => {
    for (const a of [{ ...app(), selfDeploy: true }, { ...app(), id: "shipyard" }, { ...app(), maintenance: undefined }]) {
      expect(readMaintenance(a)).toEqual({ configured: false });
      expect(() => setMaintenance(a, true)).toThrow(/not configured/);
    }
  });

  it("reports filesystem errors without claiming the site is open", () => {
    const a = app();
    fs.mkdirSync(a.maintenance.flagFile);
    expect(readMaintenance(a)).toHaveProperty("error");
    expect(() => setMaintenance(a, false)).toThrow();
    expect(fs.statSync(a.maintenance.flagFile).isDirectory()).toBe(true);
  });
});
