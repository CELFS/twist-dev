# Twist Dev

Twist Dev is a local development workspace for the browser and desktop. Both clients use the same React interface and connect to one local service.

The workspace shows the host, operating system, CPU architecture, Node.js version, and number of connected browser and desktop clients. Change the language or theme in one window and the other windows update automatically.

## Requirements

- Node.js 24.22.1 or a newer 24.x release
- pnpm 10.34.7

Run the following commands from the repository root.

## Development

Install the dependencies and start the local service and Vite together.

```sh
pnpm install
pnpm dev
```

Open [the web app](http://127.0.0.1:4312) in your browser. To use the desktop app alongside it, keep the first terminal open and run the following command in a second terminal.

```sh
pnpm dev:desktop
```

The desktop app checks the local service before opening its window. The first launch may need to download the Electron binary.

### Check synchronization

1. Open the browser and desktop clients. The connection counts should reflect both windows.
2. Switch from English to Simplified Chinese in either window. The other window should update without a refresh.
3. Choose Dark, Light, or System. With System selected, each client follows its operating system's appearance.
4. Close and reopen a client. The service keeps running and restores the saved preferences.

## Run a local build

Stop the development processes with Ctrl+C before starting the built service. Both modes use port `4311`.

```sh
pnpm build
pnpm start
```

Open [the built web app](http://127.0.0.1:4311). To open the desktop client, run `pnpm start:desktop` in a second terminal.

`pnpm build` checks TypeScript and builds the web app, local service, and Electron main process. Run `pnpm typecheck` for a type check alone.

## Workspace layout

| Path | Role |
| --- | --- |
| `apps/web` | Browser entry point and Vite development server |
| `apps/desktop` | Electron window and application lifecycle |
| `apps/server` | Fastify service, WebSocket connections, and SQLite storage |
| `packages/app` | Shared workspace interface |
| `packages/ui` | Reusable controls |
| `packages/client` | Preference updates and live workspace snapshots |
| `packages/core` | Shared routes, ports, and supported settings |
| `packages/types` | Client and service contracts |
| `packages/platform` | Browser and desktop identification |
| `packages/i18n` | English and Simplified Chinese resources |

## Local data

The service listens on `127.0.0.1:4311`. During development, Vite forwards API requests and WebSocket connections from port `4312`. Closing a window disconnects that client. To stop the service, press Ctrl+C in the terminal running it.

Language and theme preferences are stored in `local/twist.sqlite`. A new workspace starts in English with the dark theme. Git ignores the `local/` directory.

See the [changelog](CHANGELOG.md) for updates.
