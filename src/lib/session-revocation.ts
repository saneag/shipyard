import { getServices } from "./services";

// Sessions without an issue time predate this feature and count as issued at 0.
export function isSessionRevoked(issuedAt: number | undefined): boolean {
  return (issuedAt ?? 0) < getServices().store.sessionsValidAfter();
}
