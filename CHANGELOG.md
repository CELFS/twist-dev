# Changelog

## 0.1.0 (Unreleased)

- Open the same local workspace in a browser and an Electron desktop window.
- View the local service address, platform, Node.js version, and active connection counts for each client type.
- Switch between English and Simplified Chinese and choose a dark, light, or system theme. Preferences sync across connected windows and persist between sessions.
- Launch the desktop app with a shared background service, or start, inspect, and stop the service from the command line.
- Restore live updates after a connection drops or a page resumes, and remove unresponsive clients from the connection counts.
- Preserve existing language and theme preferences during the first SQLite schema upgrade.
- Resize and toggle the sidebars and bottom panel with the mouse or keyboard. Layout changes sync across windows and persist after restart.
- Open language and theme settings from the toolbar and restore the default panel layout from the layout menu.
- Import local projects from folders or workspace files, organize them into groups, and reorder them without changing their ports.
- Discover sibling Git worktrees and manage each service independently. View listener status and memory across connected windows.
- Review and confirm worktree environment setup and dependency installation.
- Inspect live Git changes, stage or unstage files and groups, commit staged changes, and work with remotes from each checkout.
- Review large diffs with paged loading, virtual scrolling, and optional line wrapping.
- Browse and edit text files, compare external changes with unsaved drafts, and save manually or enable auto save.
- Start standalone, project, and worktree terminals in separate tabs and set a default folder for new standalone sessions.
- Share a live shell between windows and restore its screen after reconnecting while the local service stays running.
- Stream service and installation logs with search, local clearing, and follow controls.
- Select projects by group or checklist, preview pages in a chosen language, and start or stop services in batches.
- Import, edit and export review settings, link sites to existing projects, and sync saved settings across windows.
- Build a macOS app and ZIP with a bundled Node.js service, local web assets and terminal helper. Keep workspace data outside the app across upgrades.
- Load diffs and dialogs on demand, serve compressed assets and send only changed service readings to connected clients that support incremental updates.
- Use the same Twist Dev icon in the workbench, browser tab and macOS app.
- Release the packaged service port when idle, preserve active sessions across upgrades and reduce the size of the bundled Node.js executable.
- Switch between desktop and browser from the top bar with the current project, editor, Git view, terminal, logs and review selection.
- Label the start, stop and browser actions on project and worktree rows.
