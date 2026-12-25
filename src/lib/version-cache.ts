import type { AppConfig } from "./config";
import type { Store } from "./store";
import { fetchVersion, type VersionInfo } from "./version";

export class VersionCache {
  private pending = new Map<string, Promise<VersionInfo>>();

  constructor(private store: Store) {}

  private key(app: AppConfig): string {
    const run = this.store.lastCompletedRunForApp(app.id);
    // Include the result so a corrected self-deploy result also refreshes the version.
    return JSON.stringify([app.id, app.versionUrl, run?.id, run?.status, run?.exitCode]);
  }

  get(app: AppConfig): Promise<VersionInfo> {
    const key = this.key(app);
    const cached = this.store.cachedVersion(app.id);
    if (cached?.cacheKey === key) return Promise.resolve(cached.version);
    const pending = this.pending.get(key);
    if (pending) return pending;

    const request = fetchVersion(app.versionUrl).then((version) => {
      // A deploy may finish while this request is in flight. Never overwrite its newer result.
      if (this.key(app) === key) this.store.cacheVersion(app.id, key, version);
      return version;
    }).finally(() => this.pending.delete(key));
    this.pending.set(key, request);
    return request;
  }
}
