import { describe, expect, it } from "vitest";
import { isAllowedGithubUser } from "@/lib/allowlist";

describe("isAllowedGithubUser", () => {
  it("denies everyone when nothing is configured", () => {
    expect(isAllowedGithubUser({ id: 1, login: "me" }, {})).toBe(false);
  });

  it("matches by id when SHIPYARD_ALLOWED_GITHUB_ID is set, ignoring login", () => {
    const env = { SHIPYARD_ALLOWED_GITHUB_ID: "42", SHIPYARD_ALLOWED_GITHUB_LOGIN: "other" };
    expect(isAllowedGithubUser({ id: 42, login: "x" }, env)).toBe(true);
    expect(isAllowedGithubUser({ id: "42" }, env)).toBe(true);
    expect(isAllowedGithubUser({ id: 7, login: "other" }, env)).toBe(false);
  });

  it("matches by login case-insensitively", () => {
    const env = { SHIPYARD_ALLOWED_GITHUB_LOGIN: "Saneag" };
    expect(isAllowedGithubUser({ login: "saneag" }, env)).toBe(true);
    expect(isAllowedGithubUser({ login: "intruder" }, env)).toBe(false);
  });

  it("denies missing identities", () => {
    const env = { SHIPYARD_ALLOWED_GITHUB_LOGIN: "saneag" };
    expect(isAllowedGithubUser(null, env)).toBe(false);
    expect(isAllowedGithubUser({}, env)).toBe(false);
  });
});
