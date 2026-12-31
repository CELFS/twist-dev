<p align="center">
  <img src="apps/web/public/twist-dev.svg" width="80" alt="Twist Dev icon">
</p>

<h1 align="center">Twist Dev</h1>

<p align="center">A local workspace for managing Git worktrees, running development servers and reviewing changes across projects. Use it on your desktop or in your browser.</p>

[Download and install](#download-and-install) · [Get started](#get-started) · [User guide](#user-guide) · [Build from source](#build-from-source) · [MIT License](LICENSE)

## Why Twist Dev?

I often work on several projects at once. Every time I switched repositories, I’d find myself asking the same questions. Which branch am I on? Which terminal is running the server? Which browser tab shows the page I just changed? When a fix came back for another round of review, I had to piece it all together again.

I built Twist Dev so I could keep just the projects I’m working on in view. I can tuck away panels to make room for the code and save memory by running only the servers I need. When I come back to a fix, I can check the diff, reopen the affected page and repeat the steps I saved with my feedback.

I’ve enjoyed building Twist Dev. I hope it makes it easier for you to pick up where you left off, too.

## Highlights

- **Projects and worktrees.** Keep a short list in Focus. See each checkout’s branch, port and service status together.
- **Git and editing.** Compare staged and unstaged changes, inspect a line’s history and jump to the commit that changed it.
- **Shared terminals.** Split panes or switch between desktop and browser while the same local service keeps your shells running.
- **Page reviews.** Open the same path across selected projects, record what went wrong and revisit the steps after a fix.

![A partially staged file in Twist Dev with Git history for a single line in the read-only diff](docs/images/partial-staging.png)

## Download and install

**0.1.76 is the first stable open-source version of Twist Dev under the [MIT License](LICENSE).** Check [GitHub Releases](https://github.com/CELFS/twist-dev/releases) for available builds and installation notes. Choose the download for your operating system and CPU under **Assets**.

On a **Mac with Apple silicon**, download the ZIP ending in `-mac-arm64.zip`, extract it to a writable folder and open **Twist Dev.app**. This build is ad hoc signed and has no Apple notarization. macOS may prevent it from opening. The app includes Node.js and starts the local service automatically. Make sure Git and your project’s package manager are on your PATH.

**Coming from 0.1.75?** The Apple silicon ZIP for [v0.1.75](https://github.com/CELFS/twist-dev/releases/tag/v0.1.75) cannot update itself. Quit the old app and install 0.1.76 manually.

On **Windows x64**, use the unsigned installer ending in `-win-x64.exe`. You can also [build the installer from source](#package-for-windows-x64).

### Desktop updates

The desktop app checks GitHub Releases on startup and every six hours. On macOS, choose **Twist Dev → Check for Updates…** to check manually. On Windows, click the toolbar logo and choose **Check for updates** in About. A newer stable release with a matching download appears in the lower-left status bar. Select **New version** to see the details. Closing the card or choosing **Later** keeps the badge in place.

On macOS, **Update now** downloads the ZIP only when the app can verify its release manifest with the built-in project key. Twist Dev checks the file size, SHA-256 digest, app signature, identifier, architecture and version. Save your work and finish running tasks before choosing **Restart and install**. Installation requires a writable, extracted copy of the app. Local build archives stay untouched.

Windows checks for updates only. Install a new version manually from GitHub Releases. The browser client has no desktop update controls.

## Get started

1. Choose **Add project** and select a trusted folder or `.code-workspace` file. Adding a project leaves its services stopped.
2. Check the branch and [service settings](#running-services). Choose **Open in browser** to start a configured service and preview the page. Open the project terminal to run commands in that checkout.
3. Select the branch to inspect changes in **Git**. To check a page across projects, choose **Review**, select the projects and path, then choose **Open selected**.
4. Use **Switch to Browser** or **Switch to Desktop** in the top bar to continue in the other client. You can also open [the local workspace](http://127.0.0.1:4311) while the service is running.

## User guide

[Projects](#projects-and-worktrees) · [Git and files](#git-and-files) · [Services](#running-services) · [Reviews](#reviewing-multiple-projects) · [Notes](#project-notes) · [Terminals](#terminals) · [Local data](#local-data)

This guide covers Twist Dev 0.1.82. The v0.1.75 download predates the line history and compact commit details shown above, the updated terminal eraser, and the links that underline on hover in terminal output.

### Workbench

The workspace shows the host, operating system, CPU architecture, Node.js version, and number of connected browser and desktop clients. Language, theme, panel sizes, and panel visibility sync across connected windows.

Open **Workspace preferences** from the gear to change the theme, language and source file auto save or restore terminal removal prompts. On desktop, choose whether project previews, batch previews and external review links open in the background or switch to the browser.

Hover over a project or worktree and choose **+** next to its service status to add it to **Focus**. Switch between **Projects** and **Focus** above the list. Choose **−** to remove a row from Focus. Membership is shared across clients and does not change project groups or their order.

Choose **Keyboard shortcuts** in workspace preferences to browse the keys for your platform and client. The list groups shortcuts by where they work, including the editor, read-only Git diffs and the terminal. Press Esc to return to preferences.

The top bar switches clients without closing the original window. It carries the current project or worktree, open folder, file or Git diff, panel tabs, selected terminal and review selection. Both clients attach to the same running processes. You can still navigate each window independently.

Switching copies the current file draft and commit message through the local service. The receiving editor starts with auto save off for an unsaved draft. A different unsaved file draft requires confirmation, and a nonempty commit message in the destination takes priority. Drafts do not merge as you type. The handoff expires after 30 seconds or the first successful claim. The browser URL carries only a one-time ticket.

Use the gear button to change the language or theme. Use the three panel buttons to show or hide the sidebars and bottom panel. Hover near the corresponding window edge to preview a hidden panel without changing the layout. Drag a divider to resize a panel, or focus it and use the arrow keys. Hold Shift for larger steps. Choose **Layout → Saved layouts** to name the current panel sizes and visibility or select a saved name to apply it. Each client keeps its own list. A narrow window fits the panels to the available space without changing saved sizes. **Reset layout** restores the default sizes and visibility and keeps your saved layouts.

| Toggle | macOS | Windows and Linux keyboards |
| --- | --- | --- |
| Left sidebar | ⌘B | Ctrl+B |
| Bottom panel | ⌘J | Ctrl+J |
| Right sidebar | ⌘⌥B | Ctrl+Alt+B |

### Projects and worktrees

On macOS, choose **Add project** and select one or more local folders or a `.code-workspace` file. On desktop you can also drop folders and workspace files onto the project list. Review the paths, Git roots and branches in the drop area. Choose a group and add the available folders in one step. Duplicate and unavailable entries are marked and excluded. The importer reads local folder entries only. Adding a project leaves its services stopped.

- Use the sidebar project picker to return to the last file or history graph in a project or worktree. Selecting a row in the project list keeps the list in view.
- Reload a window to resume its own tabs, cursor, scroll positions and bottom panel. A newly opened window reads the locally saved view. Files are read again with current permissions. Save edits and commit or copy branch messages before closing.
- Select a project name to see its details. Use the folder button to reveal its directory in Finder or the copy button to copy the directory name.
- Use project settings to change the display name, select an existing group, create a group or choose **Ungrouped**. Save the workspace to keep its group changes separate from other workspaces. Drag the handle to reorder a project and its worktrees together. The order and port assignments are stored independently.
- Choose **Move projects** from the add menu to move projects from multiple groups together. Pick an existing group, create one or choose **Ungrouped**.
- Expand **Worktrees** on a root project to see registered worktrees in sibling directories. Each has its own service settings. Switching branches preserves its assigned port.
- Removing a project clears its registration and associated worktree settings. Stop managed processes first. Files and Git registrations stay on disk.

Right-click a project, tree item, file tab, search result or Git file to see its available actions. You can copy a name or path or show an existing item in Finder without opening it. With a row focused, press Shift+F10 to open its menu and Escape to close it.

### Git and files

Choose **Git** beside **Projects** and **Focus** to compare branches, package versions, changed file counts, recent commits and upstream counts across projects and worktrees. Filter by changes, incoming or outgoing commits, conflicts, issues or missing upstreams. Select a name or file count to open its Git sidebar. The arrows use local tracking data and the same pull and push checks as the project list. Opening this view does not fetch.

Background refreshes count changed paths without building file details for every project. A partially staged file appears in both groups but counts once in the total. Open the Git sidebar to inspect individual changes.

When you add a subfolder, files, terminals and commands use that folder. Git shows only changes and diffs inside it. A rename across the folder boundary appears as an addition or deletion. Other worktrees are not added automatically. Choose **Open root project** or add the displayed root to view history, switch branches or write Git changes.

Select the branch in a project row to open **Git**. The sidebar lists staged, unstaged, and conflicting files for that checkout. Use the status bar branch menu to switch branches in place or open the worktree using a branch. Compatible local edits follow the switch. Resolve conflicting edits and save drafts in other windows first. Project settings can highlight main in orange.

- Use **+** to stage the current file and **−** to unstage it while keeping the working copy. A partially staged file appears in both groups. The buttons beside the group counts apply to all eligible entries in that group.
- Select a file to view its diff. Use the two-way arrow in the toolbar to switch between hunks and the full file in staged changes, unstaged changes or commit history. The file and pencil icon opens the current working copy.
- Click a line in a read-only diff to see its history. Removed lines show the earlier version. Added and unchanged lines use the newer version. Hover over the hint for a compact view of the commit, author, time and original file location. Select the short hash to copy the full one, or open the commit diff or graph. Uncommitted lines have no commit links.
- Both diff views use the editor’s syntax colors for supported languages. Search matches stay visible when you switch themes.
- In the Git sidebar, project list, history and status bar, select the count or arrow to pull (↓) or push (↑). Use the commit graph for read-only comparisons. Refresh reads local data. Fetch updates tracking information for the selected remote. Hover or focus the remote actions to see the last fetch time, the pull target and the push destination with its own counts. When the working tree is clean, **Sync Changes** is available only for one unambiguous direction with matching upstream and push targets.
- Discard restores the listed tracked files from the index and moves the listed untracked files to the Trash or Recycle Bin after confirmation. Staged versions stay intact. Unstage protected paths before committing here.
- If a local Git repository has commits and no remotes, click **Publish to GitHub**. Check the account signed in to GitHub CLI on this machine and edit the suggested repository name. Choose the private or public option to create the repository immediately, add `origin` and push the current branch with upstream tracking. Uncommitted changes stay local. Cancel to leave both GitHub and the local repository unchanged.
- Click **Commit** once to commit the staged snapshot. If the index changes before the commit, check the refreshed list and retry. Commit drafts stay in the current window, separately for each checkout and branch. Fetch, pull, push, and branch publication require explicit actions. Click **Publish Branch** once to publish to the selected remote. Pushing to the matching upstream runs directly. Pushing to a different target requires confirmation. Undo checks all remotes before moving the latest unpublished commit back to the index. Revert commit in the history menu creates a separate commit.
- Pull fast-forwards when possible and keeps compatible local changes. If the branch has diverged, confirm **Pull with Rebase** to replay unshared local commits on the upstream. Git requires a clean index and no unstaged changes to tracked files for this rebase. This rewrites commit IDs and leaves pushing to you. If Git pauses, open **Resolve conflict** beside a conflicted file. During a rebase the first side is the new base including commits already replayed. The second side is the commit being replayed.
- Compare both versions and edit the working copy in **Result**. Taking a side replaces the entire draft. **Save result** writes only the file. Reopen it and choose **Stage saved result** after reviewing it. Handle binary, deletion and unsupported conflicts in Git.
- For a paused pick, review the staged files and confirm **Continue rebase**. Repeat for each stop. **Abort rebase** discards conflict resolutions and returns to the original branch after confirmation. Save drafts and set aside unrelated changes first. Use the terminal for other rebase operations.
- Select the project name to browse **Files**. Type directly in a source file, then use the save icon or press ⌘S or Ctrl+S. Source file auto save is off by default. Enable it in **Workspace preferences** for subsequent edits. If another editor changes the file, compare the disk version with your draft before saving or discarding it.
- In TypeScript and JavaScript files, including TSX and JSX, hold Command on macOS or Ctrl on other platforms to highlight a link. Click an import path to open the module or a symbol to go to its definition. F12 follows the link at the cursor. Use Back and Forward to return to earlier selections and scroll positions.
- In a Git project, move the cursor to a line to see who last changed it, when and in which commit. Hover over the hint to copy the full hash, view the file diff or locate the commit in the graph. The hint follows unsaved edits and marks new or modified lines as **Uncommitted**.
- In JS, JSX, TS and TSX files up to 2 MiB, hover over an underline for syntax details or click the status bar count to jump to the first error. TypeScript also checks types using the current draft and readable imports, including unsaved changes in other tabs. For pnpm packages, verified declaration files open read-only. Protected declarations may appear as missing modules.
- Select **Project problems** in the status bar to check open scripts and all pages of searchable JS, JSX, TS and TSX files, including module variants. Expand the scope to see the checked paths. File search skips ignored and protected paths and files over 1 MiB. Open scripts can be up to 2 MiB. Search limits and the 64 MiB input budget can restrict the analysis. The panel also shows current-file JSON diagnostics and authorized ESLint results. Choose a row or use the arrows to move between locations.
- Press Shift+F12 on an identifier to **Find references** in the same scope and readable imports, including declarations and unsaved edits. The results use TypeScript symbols and can include unopened callers. The panel reports partial results when a limit is reached. Refresh after changes to drafts, configuration or installed declarations. JavaScript type checks follow project settings and file directives.
- Choose **Enable ESLint** in the status bar to allow a trusted project’s local ESLint, configuration and plugins to run on your computer. Permission applies to that project across clients until the local service stops. ESLint checks the current draft without installing dependencies or applying fixes.
- Scroll a long path horizontally or copy its relative path from the toolbar. Use ⌘F or Ctrl+F to find text in the current diff view, including rows outside the visible area. Enter and Shift+Enter move between matches. Esc closes the search.
- The editor and its workers load locally. File bodies and drafts are not stored in the workspace database. The file browser skips symbolic links and protected paths. A root `.env.local` is accessible only when Git ignores it and it is untracked.

File system notifications trigger version checks in connected windows. Visible panels also recheck on focus and periodically. Closing the preview returns to the project list.

### Editor shortcuts

Focus the editor and press F1 or use the keyboard button to search commands and see their shortcuts. Use the button if the browser or operating system takes a shortcut.

| Action | macOS | Windows |
| --- | --- | --- |
| Search commands | ⌘⇧P | Ctrl+Shift+P |
| Go to definition | ⌘-click or F12 | Ctrl-click or F12 |
| Toggle line comment | ⌘/ | Ctrl+/ |
| Move or copy lines | ⌥↑/↓ or ⇧⌥↑/↓ | Alt+↑/↓ or Shift+Alt+↑/↓ |
| Find or replace | ⌘F or ⌘⌥F | Ctrl+F or Ctrl+H |
| Add a cursor above or below | ⌘⌥↑/↓ | Ctrl+Alt+↑/↓ |
| Select next or all matches | ⌘D or ⌘⇧L | Ctrl+D or Ctrl+Shift+L |
| Undo the last cursor change | ⌘U | Ctrl+U |
| Jump to the matching bracket | ⌘⇧\ | Ctrl+Shift+\ |
| Set a selection anchor | ⌘K then ⌘B | Ctrl+K then Ctrl+B |
| Select from the anchor | ⌘K then ⌘K | Ctrl+K then Ctrl+K |
| Next or previous problem | F8 or ⇧F8 | F8 or Shift+F8 |
| Quick fix at a JSON trailing comma | ⌘. | Ctrl+. |

Option-click on macOS or Alt-click on Windows to add a cursor. The status bar shows the cursor count. Press Esc to return to one cursor. Multiple selections stay with the tab in the current window. Switching clients carries the primary cursor.

TOML, Vue, Svelte and Makefiles have syntax highlighting. Vue and Svelte use HTML highlighting with embedded scripts and styles. JSON also supports local diagnostics, formatting and a quick fix for trailing commas.

### Running services

Projects with a `dev` script of exactly `next dev` receive an available port starting at 3101 for projects and 3200 for worktrees. The launcher uses the locally installed Next.js binary and passes the port and localhost binding explicitly. An occupied port stays assigned until you change it.

For a custom service, select a package manager, script, and listening port in project settings. The service runs the selected script without extra arguments. Check the script, hooks, and network binding before starting it. Changes to package scripts require another review in settings.

Choose **Start** on a project row to run its service or **Open in browser** to start it if needed and open the selected preview page. Choose **Stop** to end a managed service. Memory shows the listening process's resident size in MiB. External listeners with a verified directory can be opened but cannot be stopped from the workbench. Stopping the local service ends its managed process groups.

### Reviewing multiple projects

Choose **Review** to select projects by group or individually. The project list filter does not change this selection. Only main projects with a configured service participate in group actions. Individual project and worktree open buttons use the same page and language as the review panel.

- Choose **Home** or enter a path such as `/about/?tab=info`. The default page language has no prefix. Other languages add their code before the path.
- **Open selected** starts stopped services as needed and reuses verified listeners. The local service processes up to two projects at a time. On desktop, your preview preference controls whether the browser comes to the foreground. Browser settings determine tab placement.
- **Start selected** starts services without opening pages. **Stop selected** cancels pending previews and stops managed services for the selection. **Stop all managed services** includes worktrees. External services and terminal sessions are left running.
- Expand a checklist and choose a page under a check to select its projects and page. Opening the pages is a separate action. Page and project selections stay in the window. Checked points and links are saved locally across windows and restarts. Reordering versions, checks, points or targets preserves progress. A different version name, page path or project binding has its own progress. Give sections distinct names and points distinct wording so repeated entries remain identifiable.
- Choose **Link a release check** beside a point. Pick the affected project or worktree, the release and the check. **Retest** opens its Focus review, where you can visit the page, review feedback and open linked captures. Unlinking leaves the check and its history intact. Completing a check and ticking a batch point are separate manual decisions.

#### Review configuration

Open **Review settings** to edit JSON or import a single review file. You can also select `projects.json` and `versions.json` together. The first file contains the site, group, language and page fields below. The second contains the array shown under `versions`. Group selectors by `kind` are resolved to site IDs on import.

Add trusted projects first. Check the suggested matches by folder name and select the correct project for each site before saving. Unlinked sites are listed in the panel and skipped during selection. Saving replaces shared review settings in SQLite and updates connected windows. It does not register folders, change ports or scripts, or run commands.

```json
{
  "sites": [{ "id": "sample", "name": "Sample", "dir": "sample" }],
  "groups": [{ "id": "main", "name": "Main", "sites": ["sample"] }],
  "languages": { "en": "English", "zh": "中文" },
  "defaultLanguage": "en",
  "pages": [
    { "id": "home", "name": "Home", "path": "/" },
    { "id": "custom", "name": "Custom", "path": "" }
  ],
  "defaultPage": "home",
  "versions": [{
    "name": "Navigation",
    "checks": [{
      "name": "Home link", "groups": ["main"], "pages": ["home"],
      "points": ["Check that the home link returns to the first page."]
    }]
  }]
}
```

Checks can reference groups, individual sites, or both. Each project is selected once. Use an empty `versions` array when there is no checklist. **Export JSON** saves the review definitions without local project bindings, progress, feedback, file locations or captures. Review names, folder names, paths and notes before sharing the file.

### Project notes

Open **Notes** in the right sidebar. The selected sidebar tab stays the same across projects. Choose **Current project** or **All projects** to scope the list and its count. Use the pencil to edit a card in place, or click the body to open it in an editor tab. Editing a note keeps it in its original project.

Write a new note for the selected project at the bottom. The editor grows from about three to seven lines as you type. Drag the top edge to adjust its height. Type or paste text, paste or drop images, insert tasks or use **{}** to insert a code block. Press Shift+Enter for a new line. Changes save automatically. Use **New** or Command/Ctrl+Enter to start another note. Clearing a saved note keeps its card. The copy icon copies the full note even when the preview is collapsed. Use the note menu to edit the title, journal date and links, archive the note or permanently delete it with **Remove**.

Search by content or group by **Created** or **Updated**. An older journal date can be edited and does not establish when a note was created. The sidebar menu opens archived notes, image notes, workflows and the weekly report. Choose **Collect notes** to copy or download selected notes or blocks as Markdown in selection order. Images are embedded. Private notes stay out of this selection and the weekly report.

### Page reviews and preflight checks

Open a release in **Review**. Use the page icon to visit a sample or expand the row for its prerequisites, steps, expected results and sources. **Not started**, **In progress** and **Completed** apply to the whole row. Save feedback in **Focus review** and use the linked capture notebook to add screenshots. Keep an issue in progress through rework and retesting. Only a person marks it completed. Earlier feedback and retest events remain in the history.

With the local service running, use `pnpm review:import --list` from the source checkout to identify the project or release group. The existing checklist import still accepts JSON on standard input. To generate page reviews, run `pnpm review:import --generate <config.json>` with a trusted local JSON file. Keep it outside shared source control. Use one configuration per target and release.

| Field | Value |
| --- | --- |
| `scope`, `project`, `version` | The listed `project:<id>` or `group:<id>`, numeric project or worktree ID and three-part release number. |
| `root`, `site`, `language` | Registered folder relative to the configuration file or absolute. Supply a bound site ID for groups. A worktree uses its parent's site. An optional configured language controls the preview prefix. |
| `requirements`, `tasks`, `delivery` | Arrays of Markdown file names relative to the project root, read in this order. Use ordinary files without symbolic links. |
| `base`, `pages` | Full ancestor commit ID and an array of page rules. Give each rule a local `page` path and optional `title`, `template`, `risk`, `groupPath` and `files` array of exact project-relative paths. Changed files add matching pages and commit references. Without a base, only local changes since HEAD are matched. |
| `uploads`, `assets` | A project-relative JSON file listing uploaded URLs for the release and an array of assets. Each asset has a source `file`, an exact public HTTPS `url` and an optional expected lowercase `sha256`. |
| `typecheck`, `build` | Names of reviewed package scripts for the two checks. |

For each version, we recommend at most one level of grouping by default. Put checks directly under each heading, use multiple groups side by side or leave checks ungrouped. Add `"groupPath": ["Filters"]` to related checklist items or page rules. Keep the project and version in their own fields. For a deeper checklist, ask the AI for nested groups or supply a path such as `"groupPath": ["Catalog", "Filters"]`.

Select a heading in **Review** or **Focus review** to expand or collapse adjacent checks in their original order. **Review** remembers which groups are open when you switch projects or versions in the same window. Moving a check between groups preserves its progress and feedback.

Use a Markdown heading with a relative page link, a quoted prerequisite and one action and observable result per bullet. Append ` | risk` to the heading to separate an independent scenario.

```markdown
## [Search](/search)
> Start with an empty query.
- Enter a matching term => Matching rows appear.
- Clear the query => All rows return.
```

The first page with a shared template represents that set. Reuse the same template and risk identifiers on later runs. New steps and sources join existing rows, including when only part of the release is supplied. Missing information and unmapped files are listed for review. Documents and Git changes never specify commands to run.

Generation checks the upload list and exact URL references locally. Each run replaces the target's preflight summary without changing manual progress. Expand **Preflight checks** for the version, commit when available, time, location and evidence. Skipped and unverified checks do not count as passes.

- Add `--run` only after reviewing the project, scripts, hooks and their permissions. This runs the configured scripts with the registered package manager. Scripts can change files or access the network. If the script signature changes, review and save the project settings again.
- Add `--fetch` only to authorize requests to the configured public asset URLs found in the specified source files. Use direct HTTPS links without credentials, query strings or fragments. Requests do not follow redirects. Hash comparison reads up to 64 MiB per asset.

See the [local review protocol](REVIEW_PROTOCOL.md) for CLI and HTTP examples, checklist updates and recovery.

#### Feedback and retests

In **Focus review**, open **Reproduction steps and links** and expand **Original task ID** to link a check to the task that introduced the change. Save the issue with its reproduction steps and actual result. Keep it in progress while work continues. Saving is local to this workspace. It does not send feedback or attachments, open a task or notify anyone.

To link code, enter a project-relative file path and a positive line number under **Reproduction steps and links**. Save the feedback, then use the file icon beside the location to open the registered checkout. Earlier locations remain in the feedback history. Missing files and lines cannot be opened. The file link does not replace an editor draft.

To record a fix, use `pnpm review:import --fix < fix.json` with the local service running. Supply a JSON object with the check’s `scope`, `version`, `id` and numeric `revision` shown under **Original task ID**, the saved `taskId` and the full Git object ID in `commit`. Use the revision the fix addresses.

The importer links the fix to that task and check after confirming that the commit is reachable from the registered checkout’s HEAD. A group check needs a specific project or worktree. The importer does not infer fixes from commit messages. Retrying the same input returns the original receipt without adding a record. If the revision has changed, review the latest feedback before linking another fix.

Expand **Feedback and retest history** to inspect earlier results and fixes. Save another result if the problem persists. Only mark the check complete after verifying the fix yourself.

### Preparing a worktree

For automatic Next.js worktrees, review the target and branch before confirming either action.

- **Copy .env.local** creates a missing file from the main checkout. Both paths must be ignored and untracked. Only copy into a trusted worktree, since its code can read the file.
- **Install dependencies** runs `pnpm install --frozen-lockfile` when Next.js is missing and the worktree specifies an exact pnpm version and a single pnpm lockfile. This may run lifecycle scripts. Installation status appears in **Tasks**.

### Terminals

Choose **Standalone terminal** or the terminal button on a project or worktree. Check the starting directory before launching a shell. Standalone sessions start in your home folder unless you choose a different default in terminal settings. A changed default applies to new sessions only.

- Select a terminal tab to join its live session from the browser or desktop. Both windows can type into the same shell. The shared screen fits the smaller viewport. Use **+** to create another session and choose its starting directory.
- The eraser and **Clear terminal view** remove earlier output and scrollback from this window. At the macOS zsh prompt, the toolbar eraser also discards the entire pending command, including pasted or wrapped lines. The cursor returns to an empty prompt in the current directory. Use **Clear terminal view** in the context menu to keep your input and cursor position. Other live windows keep their output. Cleared output stays out of the next restored session.
- Hover over an HTTP or HTTPS URL or a matching workspace path to underline it. Hold Command on macOS or Ctrl on Windows to see a hand pointer, then click to open the link. A file path such as `src/index.ts:12:4` opens at the specified line and column. A folder expands in the file tree. A plain click leaves the link closed.
- A single exact match opens directly. If several projects match or a report uses an unknown project prefix, choose a project and path or cancel. For an unknown prefix, Twist Dev checks the entire remaining path in each workspace project. Even a single suggestion requires confirmation.
- Drag a file or folder from the file tree into a shell to insert its quoted path at the cursor. Desktop also accepts files and folders from Finder or File Explorer. Press Enter yourself when ready.
- Right-click a completed command or its output to jump between commands, find a failed command, select or copy its output, or fold it in a read-only snapshot of this pane. Use the disclosure arrows to toggle individual outputs. Choose **Back to terminal** or press Esc to resume typing. Live output continues in the background.
- Command actions require shell markers and a complete command in scrollback. They are unavailable for unmarked logs, including service output, or after the command scrolls out of history.
- Switching tabs, hiding the panel, or disconnecting a window leaves the shell running. Reconnecting restores the screen and up to 10,000 lines of scrollback. **End session** stops the shell for all connected windows. Stopping the local service ends all sessions.
- Split the current terminal directly in its working directory when available. Use the split button on another session to show it alongside the current one. Drag a pane title to an edge to arrange panes vertically or horizontally. A line connects grouped sessions in the list. Drag to reorder or choose **Remove from split group** to separate them.
- Removing a session takes effect immediately in all connected windows. It stops the shell or service and discards pending input. Closing a pane leaves its session running.
- Terminals run as the local user. macOS uses interactive zsh with a minimal environment and without user startup files. Windows uses Windows PowerShell. Only connect trusted clients.
- **Run tasks** opens the corresponding service or installation output in **Terminal**. When a service stops, its tab shows the final output and status, then accepts shell commands. Starting the service again opens a new tab. The commit graph button in each Git project row opens its history.
- **Restore open terminals and output on startup** is on by default in **Workspace preferences**. After a normal quit or restart, open shells start in their last working directory with previous output above a new prompt. Commands are never replayed. Service output also ends with a fresh shell prompt. Services stay stopped until you start them again. Removing a session deletes its history.

## Build from source

### Requirements

- macOS with the Xcode Command Line Tools for development and local desktop packaging
- Node.js 24.22.1 or a newer 24.x release with Node.js headers
- pnpm 10.34.7

Run the following commands from the repository root.

### Development

Install the dependencies and start the local service and Vite together.

```sh
pnpm install
pnpm dev
```

If installation scripts were disabled, run `pnpm --filter @twist/server run postinstall` to prepare the macOS terminal helper before starting the service.

Open [the web app](http://127.0.0.1:4312) in your browser. To use the desktop app alongside it, keep the first terminal open and run the following command in a second terminal.

```sh
pnpm dev:desktop
```

The desktop app checks the local service before opening its window. The first launch may need to download the Electron binary.

#### Check synchronization

1. Open the browser and desktop clients. The connection counts should reflect both windows.
2. Open workspace preferences and switch from English to Simplified Chinese. The other window should update without a refresh.
3. Choose Dark, Light, or System. With System selected, each client follows its operating system's appearance.
4. Resize a sidebar and hide the bottom panel. Both clients should reflect the changes.
5. Close and reopen a client. The service keeps running and restores the saved preferences.

### Run a local build

Stop the development processes with Ctrl+C before starting the built service. Both modes use port `4311`. Build once, then launch the desktop app.

```sh
pnpm build
pnpm start:desktop
```

The desktop command starts the service in the background or reuses the running build. Open [the web app](http://127.0.0.1:4311) to connect to the same workspace. Closing every window leaves the service running.

#### Manage the service

| Command | Behavior |
| --- | --- |
| `pnpm service:start` | Start the built service in the background without opening a window, or show the running build's address. |
| `pnpm service:status` | Show the current mode and address, or report that the service is stopped. |
| `pnpm service:stop` | Stop the service and disconnect its clients. Saved preferences remain on disk. |
| `pnpm start` | Run the built service in the foreground and print its output. Press Ctrl+C to stop it. |

Stop the background service before switching to development mode or replacing a running build. Open clients reconnect when the service returns. Reload the page to pick up a new web build.

`pnpm build` checks TypeScript and builds the web app, local service, and Electron main process. Run `pnpm typecheck` for a type check alone.

### Package for Windows x64

On macOS, use the Node.js version in `.nvmrc`, Clang and a Rust toolchain with LLD.

```sh
pnpm package:win
```

The build verifies the Windows Node.js and Electron downloads, compiles the process helper and creates an unsigned per-user NSIS installer under `dist/<version>/`.

To test the installer on Windows x64, run it and open **Twist Dev**. The app includes Node.js. Add Git and your project's package manager to PATH. Try adding a folder, opening a PowerShell terminal and restarting the service. Workspace data lives in `%LOCALAPPDATA%\Twist Dev\workspace`. Use **Quit completely** before uninstalling from Windows Settings.

### Package for macOS

Run the following from the workspace root on a Mac using the official Node.js distribution with its license file. The build uses the current Node.js executable and CPU architecture.

```sh
pnpm package:mac
```

The build prints the paths to the launcher, application bundle and ZIP. Use `dist/current/Twist Dev.app` to launch the current local build. The app bundle and ZIP are under `dist/<version>/`. The local build uses an ad hoc signature and has no Apple notarization. Quit the desktop app and stop its background service before replacing the bundle.

Open **Twist Dev** to start the packaged service. Open [the workspace](http://127.0.0.1:4311) in a browser to join it. The app includes its own Node.js runtime, web assets and terminal helper. Git and project package managers must be available on the host.

The packaged service stores its workspace under `~/Library/Application Support/Twist Dev/workspace`. Source builds keep their own workspace in `local/`. Both use the same port, so stop one before starting the other. Installing an update leaves the packaged workspace in place.

Choose **Restart Twist Dev** in the app menu or About to end the workspace’s terminals, running commands and managed services in one step. Unsubmitted terminal input is discarded. Save edits in all connected windows first. Pending writes, installations and workspace transfers must finish before the app can restart. Connected browsers reconnect when the service returns.

Closing the last desktop window ends idle shells and stops managed services. Active shell commands and unsubmitted input still block an ordinary quit. If another client is connected, closing the window leaves the workspace running.

After the last client disconnects, the packaged background service checks for work every five seconds and releases port 4311 when idle. Project processes, installations, terminal sessions, pending handoffs and ongoing operations keep it alive. If no client connects after launch, the initial grace period is 20 seconds. Manually started source services keep their existing lifecycle.

Opening a different build replaces an idle packaged service, even when both builds have the same version number. If the service is busy, the app alerts you and keeps the existing workspace available. Finish the work, close all clients and reopen the new app after the service exits. For older builds without idle detection, stop the old service manually once.

To check or stop the packaged service, run these commands from the folder containing the actual app bundle. For the local launcher, use `dist/current/build/`. Stopping the service ends its managed processes and terminal sessions.

```sh
runtime="$PWD/Twist Dev.app/Contents/Resources/runtime"
"$runtime/bin/node" "$runtime/apps/server/dist/cli.js" status
"$runtime/bin/node" "$runtime/apps/server/dist/cli.js" stop
```

### Workspace layout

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

### Local data

The service listens on `127.0.0.1:4311`. During development, Vite forwards API requests and WebSocket connections from port `4312`. The command line uses a private Unix socket at `local/twist-dev.sock` to check status and stop the service.

Language, theme, layout, project paths, groups, display order, service settings, and the default terminal directory are stored in `local/twist.sqlite`. A new workspace starts in English with the dark theme. Git ignores the `local/` directory.

With terminal restoration enabled, the local database stores terminal screens between shutdown and the next connection. Output may contain sensitive information. Session order and split layout are stored in each client. Only attached clients receive terminal output.

See the [changelog](CHANGELOG.md) for updates.

## License

Twist Dev is released under the [MIT License](LICENSE). Copyright © 2026 CELFS.

Third-party components retain their own licenses and copyright notices.
