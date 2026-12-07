import { describe, expect, it, vi } from "vitest";
import { revokeGithubGrant } from "@/lib/github-grant";

const env = { AUTH_GITHUB_ID: "client", AUTH_GITHUB_SECRET: "secret" };

describe("revokeGithubGrant", () => {
  it("deletes the grant with app credentials", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }));
    expect(await revokeGithubGrant("gho_x", env, fetchImpl as never)).toBe(true);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.github.com/applications/client/grant");
    expect(init.method).toBe("DELETE");
    expect(init.body).toBe(JSON.stringify({ access_token: "gho_x" }));
  });

  it("returns false without a token or on failure", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 401 }));
    expect(await revokeGithubGrant(undefined, env, fetchImpl as never)).toBe(false);
    expect(await revokeGithubGrant("gho_x", env, fetchImpl as never)).toBe(false);
  });
});
