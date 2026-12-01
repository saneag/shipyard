import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["better-sqlite3"],
  // Releases are built inside the deploy checkout, which has its own lockfile.
  outputFileTracingRoot: process.cwd(),
  turbopack: { root: process.cwd() },
  env: {
    GIT_COMMIT: process.env.GIT_COMMIT ?? "unknown",
    BUILT_AT: process.env.BUILT_AT ?? "unknown",
  },
};

export default nextConfig;
