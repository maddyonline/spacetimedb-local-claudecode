# Claude Code Viewer with SpacetimeDB

This project is a local-first Claude Code viewer built with React, Vite, and SpacetimeDB.

It has three moving parts:

- a SpacetimeDB module in `spacetimedb/`
- a background runner in `runner.ts` that claims queued commands and invokes `claude`
- a browser UI in `src/` that streams shared conversation state in real time

The app is configured for a single shared workspace across devices and browsers. If you open it on your Mac and on your iPhone, both clients see the same conversations and command history.

## Features

- Shared conversation state across browsers and devices
- Mobile-responsive UI with a slide-in conversation drawer
- Local SpacetimeDB backend for realtime sync
- Tailscale-friendly browser access for remote use from iPhone/iPad
- One-command local stack startup with `just up`

## Requirements

- Node.js 22+
- `npm`
- `spacetime` CLI 2.1.x
- `just`
- `claude` CLI available on `PATH` if you want the runner to execute prompts

Optional:

- Tailscale, if you want to access the UI securely from another device

## Quick Start

From the repo root:

```bash
just up
```

This will:

1. stop any existing stack started by this repo
2. start a dedicated SpacetimeDB instance on port `3100`
3. publish the module to that local database
4. start the runner
5. start the Vite UI on port `5173`
6. print the local and Tailscale URLs

To stop the stack:

```bash
just down
```

## URLs

By default `just up` prints:

- local UI: `http://127.0.0.1:5173`
- local SpacetimeDB HTTP: `http://127.0.0.1:3100`
- local SpacetimeDB WS: `ws://127.0.0.1:3100`
- Tailscale UI: `http://<tailnet-ip>:5173`
- Tailscale WS: `ws://<tailnet-ip>:3100`

The launcher uses `3100` for SpacetimeDB so it does not collide with other local apps commonly using `3000`.

## Logs

Runtime logs are written to `.run/`:

- `.run/db.log`
- `.run/publish.log`
- `.run/runner.log`
- `.run/ui.log`

## Manual Development

If you do not want to use `just`, the equivalent flow is:

```bash
spacetime start --listen-addr 0.0.0.0:3100 --data-dir .run/spacetime-data --non-interactive
spacetime publish personal-dev-g2z43 --module-path spacetimedb --server http://127.0.0.1:3100 -y
SPACETIMEDB_URI=ws://127.0.0.1:3100 SPACETIMEDB_DB_NAME=personal-dev-g2z43 npm run runner
VITE_SPACETIMEDB_HOST=ws://127.0.0.1:3100 VITE_SPACETIMEDB_DB_NAME=personal-dev-g2z43 npm run dev -- --host 0.0.0.0 --port 5173
```

For remote access over Tailscale, point `VITE_SPACETIMEDB_HOST` at the Mac's Tailscale IP instead of `127.0.0.1`.

## Repo Structure

```text
spacetimedb/   SpacetimeDB module schema + reducers
src/           React client
runner.ts      Claude worker process
scripts/       Local dev launcher helpers
Justfile       One-command stack management
```

## Notes

- The checked-in `spacetime:publish:local` npm script is stale; use `just up` or the manual publish command above.
- The app is intentionally in shared single-user mode right now. It is not modeling separate accounts or private per-user conversations.
