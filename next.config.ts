import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["better-sqlite3"],
  env: {
    GIT_COMMIT: process.env.GIT_COMMIT ?? "unknown",
    BUILT_AT: process.env.BUILT_AT ?? "unknown",
  },
};

export default nextConfig;
