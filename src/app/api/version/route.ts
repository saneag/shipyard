export const dynamic = "force-dynamic";

// Public like the other apps' /version: only the commit and build time.
export function GET() {
  return Response.json({
    commit: process.env.GIT_COMMIT ?? "unknown",
    builtAt: process.env.BUILT_AT ?? "unknown",
    environment: process.env.NODE_ENV,
  });
}
