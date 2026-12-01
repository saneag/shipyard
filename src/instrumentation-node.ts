import { getServices } from "./lib/services";

// Load the config at startup so a bad apps.yaml stops the server instead of failing the first request.
export function validateConfigOrExit() {
  try {
    getServices();
  } catch (err) {
    console.error("Shipyard cannot start:", err instanceof Error ? err.message : err);
    process.exit(1);
  }
}
