import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LogTail } from "@/lib/log-tail";
import { tmpDir } from "../helpers";

describe("LogTail", () => {
  it("returns empty text for a missing file", () => {
    expect(new LogTail(path.join(tmpDir(), "nope.log")).read()).toBe("");
  });

  it("returns only new text on each read", () => {
    const file = path.join(tmpDir(), "a.log");
    const tail = new LogTail(file);
    fs.writeFileSync(file, "one\n");
    expect(tail.read()).toBe("one\n");
    expect(tail.read()).toBe("");
    fs.appendFileSync(file, "two\n");
    expect(tail.read()).toBe("two\n");
  });

  it("keeps multi-byte characters split across reads intact", () => {
    const file = path.join(tmpDir(), "b.log");
    const tail = new LogTail(file);
    fs.writeFileSync(file, Buffer.from([0xc3]));
    expect(tail.read()).toBe("");
    fs.appendFileSync(file, Buffer.from([0xa9]));
    expect(tail.read()).toBe("é");
  });
});
