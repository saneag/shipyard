import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { makeScript, tmpDir } from "../helpers";

function setup(yaml: (script: string) => string) {
  const dir = tmpDir();
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  const script = makeScript(bin, "deploy.sh", "echo hi");
  const cfg = path.join(dir, "apps.yaml");
  fs.writeFileSync(cfg, yaml(script));
  return { dir, bin, script, cfg };
}

const app = (script: string, id = "blog") =>
  `  - id: ${id}\n    name: Blog\n    script: ${script}\n    versionUrl: http://localhost:1/version\n`;

describe("loadConfig", () => {
  it("loads a valid app", () => {
    const { cfg, bin, script } = setup((s) => `apps:\n${app(s)}`);
    expect(loadConfig(cfg, bin)).toEqual([
      { id: "blog", name: "Blog", script, versionUrl: "http://localhost:1/version" },
    ]);
  });

  it("loads an optional public url and rejects an invalid one", () => {
    const withUrl = setup((s) => `apps:\n${app(s)}    url: https://blog.example.com\n`);
    expect(loadConfig(withUrl.cfg, withUrl.bin)[0].url).toBe("https://blog.example.com");
    const bad = setup((s) => `apps:\n${app(s)}    url: not-a-url\n`);
    expect(() => loadConfig(bad.cfg, bad.bin)).toThrow();
  });

  it("rejects duplicate ids", () => {
    const { cfg, bin } = setup((s) => `apps:\n${app(s)}${app(s)}`);
    expect(() => loadConfig(cfg, bin)).toThrow(/Duplicate app id: blog/);
  });

  it("validates maintenance flag paths and excludes Shipyard", () => {
    const valid = setup((s) => `apps:\n${app(s)}    maintenance:\n      flagFile: ${s}.enabled\n`);
    expect(loadConfig(valid.cfg, valid.bin)[0].maintenance?.flagFile).toBe(`${valid.script}.enabled`);
    const relative = setup((s) => `apps:\n${app(s)}    maintenance:\n      flagFile: relative.enabled\n`);
    expect(() => loadConfig(relative.cfg, relative.bin)).toThrow(/absolute path/);
    const self = setup((s) => `apps:\n${app(s)}    selfDeploy: true\n    maintenance:\n      flagFile: ${s}.enabled\n`);
    expect(() => loadConfig(self.cfg, self.bin)).toThrow(/Shipyard/);
    const duplicate = setup((s) => `apps:\n${app(s)}    maintenance:\n      flagFile: ${s}.enabled\n${app(s, "other")}    maintenance:\n      flagFile: ${s}.enabled\n`);
    expect(() => loadConfig(duplicate.cfg, duplicate.bin)).toThrow(/Duplicate maintenance flag/);
  });

  it("rejects a script outside the bin dir", () => {
    const { cfg, bin, dir } = setup((s) => `apps:\n${app(s)}`);
    const outside = makeScript(dir, "evil.sh", "echo no");
    fs.writeFileSync(cfg, `apps:\n${app(outside)}`);
    expect(() => loadConfig(cfg, bin)).toThrow(/must be inside/);
  });

  it("rejects a sibling directory that shares the bin dir name as prefix", () => {
    const { cfg, bin } = setup((s) => `apps:\n${app(s)}`);
    const evilDir = `${bin}-evil`;
    fs.mkdirSync(evilDir);
    fs.writeFileSync(cfg, `apps:\n${app(makeScript(evilDir, "x.sh", "echo no"))}`);
    expect(() => loadConfig(cfg, bin)).toThrow(/must be inside/);
  });

  it("rejects a path that escapes with ..", () => {
    const { cfg, bin, dir } = setup((s) => `apps:\n${app(s)}`);
    makeScript(dir, "evil.sh", "echo no");
    fs.writeFileSync(cfg, `apps:\n${app(path.join(bin, "..", "evil.sh"))}`);
    expect(() => loadConfig(cfg, bin)).toThrow(/must be inside/);
  });

  it("rejects a missing script", () => {
    const { cfg, bin } = setup((s) => `apps:\n${app(s + ".missing")}`);
    expect(() => loadConfig(cfg, bin)).toThrow(/not found/);
  });

  it("rejects a non-executable script", () => {
    const { cfg, bin, script } = setup((s) => `apps:\n${app(s)}`);
    fs.chmodSync(script, 0o644);
    expect(() => loadConfig(cfg, bin)).toThrow(/not executable/);
  });

  it("rejects an invalid id", () => {
    const { cfg, bin } = setup((s) => `apps:\n${app(s, "Bad Id")}`);
    expect(() => loadConfig(cfg, bin)).toThrow();
  });
});
