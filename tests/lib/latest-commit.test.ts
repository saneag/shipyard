import { afterEach, describe, expect, it, vi } from "vitest";
import { isLatestCommit } from "@/lib/latest-commit";

const FULL = "a58a6e9c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f60";

afterEach(() => vi.unstubAllGlobals());

describe("isLatestCommit", () => {
  it("matches a short deployed hash against the repo head", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(FULL)));
    expect(await isLatestCommit("o/match", "a58a6e9")).toBe(true);
    expect(await isLatestCommit("o/match", "b58a6e9")).toBe(false);
  });

  it("is false when GitHub fails or the commit is missing", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 403 })));
    expect(await isLatestCommit("o/fail", "a58a6e9")).toBe(false);
    expect(await isLatestCommit("o/fail", undefined)).toBe(false);
  });
});
