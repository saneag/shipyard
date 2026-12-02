import { defineConfig } from "@playwright/test";

const env = {
  AUTH_SECRET: "e2e-secret-e2e-secret-e2e-secret-1234",
  AUTH_URL: "http://localhost:3100",
  AUTH_TRUST_HOST: "true",
  AUTH_GITHUB_ID: "x",
  AUTH_GITHUB_SECRET: "x",
  SHIPYARD_ALLOWED_GITHUB_ID: "1",
  SHIPYARD_ALLOWED_GITHUB_LOGIN: "e2e-user",
  SHIPYARD_CONFIG: "tests/e2e/fixtures/apps.yaml",
  SHIPYARD_BIN_DIR: "tests/e2e/fixtures/bin",
  SHIPYARD_DATA_DIR: ".e2e-data",
};

export default defineConfig({
  testDir: "tests/e2e",
  testMatch: /.*\.spec\.ts/,
  workers: 1,
  use: { baseURL: "http://localhost:3100" },
  webServer: [
    { command: "node tests/e2e/stub-version.mjs", port: 4010, reuseExistingServer: false },
    {
      command:
        "rm -rf .e2e-data tests/e2e/fixtures/out.txt && npm run build && npm run start -- -p 3100",
      port: 3100,
      timeout: 240_000,
      reuseExistingServer: false,
      env,
    },
  ],
});
