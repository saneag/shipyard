import { getToken } from "next-auth/jwt";
import { revokeGithubGrant } from "./github-grant";
import { getServices } from "./services";

export async function logoutEverywhere(headers: Headers): Promise<void> {
  const secureCookie = (process.env.AUTH_URL ?? "").startsWith("https:");
  const salt = `${secureCookie ? "__Secure-" : ""}authjs.session-token`;
  const token = await getToken({
    req: { headers },
    secret: process.env.AUTH_SECRET,
    secureCookie,
    salt,
  });
  await revokeGithubGrant(token?.accessToken);
  getServices().store.revokeSessions();
}
