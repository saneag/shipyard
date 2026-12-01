export type VersionInfo =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; error: string };

export async function fetchVersion(url: string, timeoutMs = 3000): Promise<VersionInfo> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), cache: "no-store" });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const data: unknown = await res.json();
    if (typeof data !== "object" || data === null || Array.isArray(data)) {
      return { ok: false, error: "Unexpected /version response" };
    }
    return { ok: true, data: data as Record<string, unknown> };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Request failed" };
  }
}
