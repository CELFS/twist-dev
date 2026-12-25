# Twist Dev

Twist Dev is a local development workspace for the browser and desktop. Both clients use the same React interface and connect to one local service.

The workspace shows the host, operating system, CPU architecture, Node.js version, and number of connected browser and desktop clients. Language, theme, panel sizes, and panel visibility sync across connected windows.

## Workbench

Use the gear button to change the language or theme. Use the three panel buttons to show or hide the sidebars and bottom panel. Drag a divider to resize a panel, or focus it and use the arrow keys. Hold Shift for larger steps. Choose **Layout → Reset layout** to restore the default sizes and visibility.

| Toggle | macOS | Windows and Linux keyboards |
| --- | --- | --- |
| Left sidebar | ⌘B | Ctrl+B |
| Bottom panel | ⌘J | Ctrl+J |
| Right sidebar | ⌘⌥B | Ctrl+Alt+B |

Narrow windows stack the panels without overwriting saved widths. Project, file, Git, review, and terminal views currently show empty states.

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
2. Open workspace preferences and switch from English to Simplified Chinese. The other window should update without a refresh.
3. Choose Dark, Light, or System. With System selected, each client follows its operating system's appearance.
4. Resize a sidebar and hide the bottom panel. Both clients should reflect the changes.
5. Close and reopen a client. The service keeps running and restores the saved preferences.

## Run a local build

Stop the development processes with Ctrl+C before starting the built service. Both modes use port `4311`. Build once, then launch the desktop app.

```sh
pnpm build
pnpm start:desktop
```

The desktop command starts the service in the background or reuses the running build. Open [the web app](http://127.0.0.1:4311) to connect to the same workspace. Closing every window leaves the service running.

### Manage the service

| Command | Behavior |
| --- | --- |
| `pnpm service:start` | Start the built service in the background without opening a window, or show the running build's address. |
| `pnpm service:status` | Show the current mode and address, or report that the service is stopped. |
| `pnpm service:stop` | Stop the service and disconnect its clients. Saved preferences remain on disk. |
| `pnpm start` | Run the built service in the foreground and print its output. Press Ctrl+C to stop it. |

Stop the background service before switching to development mode or replacing a running build. Open clients reconnect when the service returns. Reload the page to pick up a new web build.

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

The service listens on `127.0.0.1:4311`. During development, Vite forwards API requests and WebSocket connections from port `4312`. The command line uses a private Unix socket at `local/twist-dev.sock` to check status and stop the service.

Language, theme, and layout preferences are stored in `local/twist.sqlite`. A new workspace starts in English with the dark theme. Git ignores the `local/` directory.

See the [changelog](CHANGELOG.md) for updates.
