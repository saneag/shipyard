const TTL_MS = 60_000;
const cache = new Map<string, { sha: string | null; etag: string | null; at: number }>();

// Conditional requests answered with 304 do not count against GitHub's rate limit.
async function refresh(repo: string, prev?: { sha: string | null; etag: string | null }) {
  const headers: Record<string, string> = { Accept: "application/vnd.github.sha" };
  if (prev?.etag) headers["If-None-Match"] = prev.etag;
  const token = process.env.SHIPYARD_GITHUB_TOKEN;
  if (token) headers.Authorization = `Bearer ${token}`;
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/commits/HEAD`, {
      headers,
      signal: AbortSignal.timeout(3000),
      cache: "no-store",
    });
    if (res.status === 304 && prev) return prev;
    if (res.ok) return { sha: (await res.text()).trim(), etag: res.headers.get("etag") };
  } catch {
    // keep the previous value below
  }
  return prev ?? { sha: null, etag: null };
}

async function headSha(repo: string): Promise<string | null> {
  const hit = cache.get(repo);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.sha;
  const next = await refresh(repo, hit);
  cache.set(repo, { ...next, at: Date.now() });
  return next.sha;
}

export async function isLatestCommit(repo: string, deployed: unknown): Promise<boolean> {
  if (typeof deployed !== "string" || deployed.length < 7) return false;
  const sha = await headSha(repo);
  return !!sha && sha.startsWith(deployed.toLowerCase());
}
