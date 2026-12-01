export type GithubIdentity = { id?: string | number | null; login?: string | null };

export function isAllowedGithubUser(
  identity: GithubIdentity | null | undefined,
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (!identity) return false;
  const allowedId = env.SHIPYARD_ALLOWED_GITHUB_ID?.trim();
  const allowedLogin = env.SHIPYARD_ALLOWED_GITHUB_LOGIN?.trim().toLowerCase();
  if (allowedId) return identity.id != null && String(identity.id) === allowedId;
  if (allowedLogin) return identity.login?.toLowerCase() === allowedLogin;
  return false;
}
