import { auth } from "@/auth";
import { isAllowedGithubUser } from "./allowlist";
import { isSameOrigin } from "./origin";
import { isSessionRevoked } from "./session-revocation";
import { RateLimiter } from "./rate-limit";

const g = globalThis as unknown as { __shipyardLimiter?: RateLimiter };
const limiter = (g.__shipyardLimiter ??= new RateLimiter(600, 60_000));

export async function guardRequest(req: Request): Promise<Response | null> {
  const session = await auth();
  const user = session?.user as { id?: string; login?: string; issuedAt?: number } | undefined;
  if (!user || !isAllowedGithubUser(user) || isSessionRevoked(user.issuedAt)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
    if (!isSameOrigin(req.headers.get("origin"), host)) {
      return Response.json({ error: "Bad origin" }, { status: 403 });
    }
  }
  if (!limiter.hit(user.login ?? "user")) {
    return Response.json({ error: "Too many requests" }, { status: 429 });
  }
  return null;
}
