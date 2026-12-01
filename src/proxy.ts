import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { isAllowedGithubUser } from "@/lib/allowlist";

export default auth((req) => {
  const { pathname } = req.nextUrl;
  if (pathname === "/api/auth" || pathname.startsWith("/api/auth/") || pathname === "/login" || pathname === "/api/version") return;
  if (isAllowedGithubUser(req.auth?.user as { id?: string; login?: string } | undefined)) return;
  if (pathname.startsWith("/api/")) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.redirect(new URL("/login", process.env.AUTH_URL ?? req.nextUrl));
});

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.png|logo.png).*)"] };
