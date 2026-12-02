const TTL_MS = 60_000;
const cache = new Map<string, { sha: string | null; at: number }>();

async function fetchHeadSha(repo: string): Promise<string | null> {
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/commits/HEAD`, {
      headers: { Accept: "application/vnd.github.sha" },
      signal: AbortSignal.timeout(3000),
      cache: "no-store",
    });
    return res.ok ? (await res.text()).trim() : null;
  } catch {
    return null;
  }
}

async function headSha(repo: string): Promise<string | null> {
  const hit = cache.get(repo);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.sha;
  const sha = await fetchHeadSha(repo);
  cache.set(repo, { sha, at: Date.now() });
  return sha;
}

export async function isLatestCommit(repo: string, deployed: unknown): Promise<boolean> {
  if (typeof deployed !== "string" || deployed.length < 7) return false;
  const sha = await headSha(repo);
  return !!sha && sha.startsWith(deployed.toLowerCase());
}
