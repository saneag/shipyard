export const SEARCH_MIN_APPS = 10;

type Listed = { name: string; selfDeploy: boolean };

// Shipyard (the self-deploying app) always comes first; the search only exists for long lists.
export function arrangeApps<T extends Listed>(apps: T[], query: string) {
  const showSearch = apps.length > SEARCH_MIN_APPS;
  const needle = showSearch ? query.trim().toLowerCase() : "";
  const visible = [...apps]
    .sort((a, b) => Number(b.selfDeploy) - Number(a.selfDeploy))
    .filter((a) => !needle || a.name.toLowerCase().includes(needle));
  return { showSearch, visible };
}
