# Shipyard Design

Shipyard is a web app that deploys my other websites on my home Ubuntu server. Each app has a button that runs its deploy script. Apps can run in parallel, or selected apps can run in sequence. Running deploys can be stopped.

## Decisions

- Shipyard runs on the same Ubuntu server as the sites it deploys.
- Deploy scripts live in each app's repo. Wrapper scripts in `~/bin` call them. Shipyard calls only the `~/bin` wrappers.
- Each app already exposes `/version` with deploy time, environment and commit hash.
- Access is over the public internet behind a reverse proxy, with GitHub OAuth for one allowed user.
- Persistence is SQLite for run history and logs.

## Architecture

A single Next.js app (App Router, TypeScript) with route handlers. No separate backend service.

- **Database:** SQLite through Drizzle.
- **Auth:** Auth.js with the GitHub provider.
- **Config:** `apps.yaml` lists each app: `id`, `name`, `script` (a path in `~/bin`), `versionUrl`.
- **Runtime:** systemd service on the server, running as my normal user, behind Caddy or nginx with HTTPS.

## Components

- **Config loader:** parses and validates `apps.yaml` at startup. Each script must exist, be executable, and resolve inside `~/bin`.
- **Runner:** spawns a script with `spawn` and an argument array, no shell. The script gets its own process group. Stdout and stderr go to a log file and to the DB. Records the exit code.
- **Batch scheduler:** starts a set of runs in `parallel` or `sequence` mode. In sequence mode, a failure stops the batch by default.
- **Version poller:** fetches each app's `/version` and shows environment, commit hash and deploy time.
- **Stream endpoint:** `GET /api/runs/:id/stream` sends log lines over SSE.
- **UI:** an app list with a Deploy button, a checkbox per app, "Run selected" with a parallel or sequence choice, live logs, run history, and Stop buttons.

## Data model

- `run`: id, appId, batchId, status, exitCode, startedAt, finishedAt, logPath.
- `batch`: id, mode (`parallel` or `sequence`), createdAt.
- Run status values: `queued`, `running`, `success`, `failed`, `cancelled`.

## Data flow

1. The user clicks Deploy, or "Run selected", in the UI.
2. The API receives only `appId` values. The server looks up the script path from `apps.yaml`.
3. The batch scheduler creates `run` rows and hands them to the runner.
4. The runner writes output to the log and DB. The UI follows it over SSE.
5. The run ends with `success`, `failed` or `cancelled`.

## Cancel

- A Stop button on each running app calls `POST /api/runs/:id/cancel`.
- The runner sends `SIGTERM` to the whole process group. If the group is still alive after about 10 seconds, it sends `SIGKILL`.
- The run ends as `cancelled`. The log is kept and gets a "cancelled by user" line.
- Cancelling one run in a parallel batch leaves the others running.
- Cancelling the current run in a sequence batch stops the batch. The remaining runs become `cancelled`.
- "Stop all" cancels the whole batch.
- A cancelled deploy can leave the app half-deployed. The UI shows a "cancelled, state unknown" warning. The `/version` status shows what is actually live.

## Security

- The GitHub sign-in callback accepts only my GitHub username or ID, set through env vars.
- Middleware requires a session on every page and API route, including the SSE stream.
- The API takes only `appId`. The client never sends a path or a command.
- POST routes check the `Origin` header. Session cookies are `Secure` and `SameSite=Lax`.
- Rate limiting applies to login and the API.
- OAuth secrets and `AUTH_SECRET` live in `.env` and are never committed.
- Shipyard runs as my normal user because the scripts need my permissions. The OAuth allowlist is the main protection.

## Risk: Shipyard deploying itself

A deploy script that restarts Shipyard would kill its own child process. If Shipyard ever deploys itself, spawn scripts detached (`setsid`) and write logs to files, so the run survives the restart.

## Testing

- **Unit (Vitest):** config parsing and validation, run state machine, batch logic for both modes, cancel semantics.
- **Integration:** real fake scripts (success, failure, slow, ignores `SIGTERM`) run through the runner. Checks log capture, exit codes and process-group kill.
- **API:** unauthenticated rejection, allowlist, unknown `appId`, SSE streaming.
- **E2E (Playwright):** deploy one app, run selected in sequence, and cancel, all against stub scripts.

## Out of scope

- Editing apps and scripts from the UI. Apps are defined in `apps.yaml`.
- Job queues such as Redis or BullMQ.
- A separate runner service.
- Multiple users or roles.
