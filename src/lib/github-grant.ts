export async function revokeGithubGrant(
  accessToken: unknown,
  env: Record<string, string | undefined> = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const id = env.AUTH_GITHUB_ID;
  const secret = env.AUTH_GITHUB_SECRET;
  if (typeof accessToken !== "string" || !id || !secret) return false;
  try {
    const res = await fetchImpl(`https://api.github.com/applications/${id}/grant`, {
      method: "DELETE",
      headers: {
        Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ access_token: accessToken }),
    });
    return res.status === 204 || res.status === 404;
  } catch {
    return false;
  }
}
