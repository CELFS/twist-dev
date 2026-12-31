# Changelog

## 0.1.82

- Reduce CPU and memory use when refreshing background Git counts for projects and worktrees with many changed files.
- Discard pending input at the macOS zsh prompt with the toolbar eraser. Clearing from the context menu keeps the input.

## 0.1.81

- Save panel sizes and visibility under a name and apply them from the Layout menu.
- Resume files, cursor positions, scrolling and bottom panel tabs across projects and worktrees. Reload each window independently.
- Warn before closing with a pending commit message and ignore superseded client transfers.

## 0.1.80

- Keep multi-project checklist progress across reloads, restarts and changes in display order.
- Link a point to release checks in affected projects and worktrees. Reopen the exact check for a retest with its page, captures and fix history.
- Save a project file and line with feedback and revisit earlier locations from the review history.

## 0.1.79

- Review script problems across files, inspect the checked paths and jump between errors and warnings.
- Find references with Shift+F12, including unopened callers in the search results and unsaved edits in other tabs.
- Check JavaScript according to project settings and file directives. Refresh diagnostics after changes to type declarations.

## 0.1.78

- Compare both sides of a text conflict, edit the result, save it and stage it separately.
- Review staged files before continuing a paused rebase or confirm an abort to return to the original branch.
- Filter projects and worktrees by Git status and jump to changes or history from the project list.

## 0.1.77

- Choose between matching workspace paths in terminal output, including reports that abbreviate a project name. Keep line and column information when opening the file.
- Drag files and folders into a terminal to insert quoted paths without running a command.
- Jump between completed commands, find failures, select or copy an entire output and fold individual outputs in a read-only history for each pane.

## 0.1.76

- Introduce the first stable open-source version under the MIT License, with a link to the repository on first launch.
- Check for newer stable releases on desktop startup, every six hours and from About. Open the status bar badge to review an update.
- Verify Mac updates with the project's signing key before downloading. Confirm installation separately after the package checks pass. Windows supports update checks only.
- Inspect line history in read-only diffs and open compact commit details in the editor or diff.
- Keep wrapped command input when clearing the terminal. Hover over links and use Command-click or Ctrl-click to open URLs or navigate to workspace files and folders.

## 0.1.75

- Publish a local Git repository with no remotes to GitHub from the Git panel.
- Review the signed-in account and edit the repository name before choosing private or public. Only the current branch is pushed and set to track its upstream.

## 0.1.74

- Check JavaScript and TypeScript syntax and TypeScript types as you edit, including unsaved drafts.
- Hover over an underline for details or click an error or warning count in the status bar to jump to its first occurrence.
- Enable local ESLint for a trusted project until the service stops.
- Follow definitions into verified pnpm declarations and use them for type checking.

## 0.1.73

- See the author, time and commit summary for the current line, even when unsaved edits shift the original text.
- Hover over the line details to copy the full hash, view the file diff or locate the commit in the graph.

## 0.1.72

- Open modules and follow JavaScript and TypeScript symbols through imports, aliases and re-exports with Command-click, Ctrl-click or F12.
- Navigate back and forward between definitions with the original selections and scroll positions.

## 0.1.71

- Preview README and Markdown files in the editor, including unsaved edits, tables, code blocks, links and images.
- Load external images automatically in Markdown previews and read local images within the project.

## 0.1.70

- Group search matches by project and file, highlight matches and open results in a separate tab.
- Refine searches with inline match options and scope filters, dismiss results and load additional batches.

## 0.1.69

- Highlight the current branch, remember collapsed folders per project, copy branch names and show shared commit labels and unpublished branches.
- Start new branches from the current branch by default and browse local and remote branches by folder.
- Press and hold a Focus row to reorder it independently of Projects.
- Show checklist group progress, filter by status and resume focused reviews with guarded navigation.

## 0.1.68

- Simplify graph labels, copy commit information and jump between both sides of partially staged files.

## 0.1.67

- Keep file searches, commit graph layouts and terminal reading positions across project and client switches.

## 0.1.66

- Sample terminal process trees on demand and share file refresh subscriptions across expanded folders.

## 0.1.65

- Align project branches, compact inactive service states and counts, and explain available output and preview actions.

## 0.1.64

- Add a Windows x64 installer with a bundled local runtime, PowerShell terminals and process tracking for project services.

## 0.1.63

- Expand the CPU and memory panel to inspect the app, local service, managed project tasks and terminal processes. Each process contributes once to the total. The status bar keeps its original scope.

## 0.1.62

- Restore open terminals, working directories and output after quitting or restarting. Stopped services leave an interactive prompt in the same tab. Each launch gets a new tab. Turn restoration off in workspace preferences.
- Drag pane titles to split vertically or horizontally. Reorder sessions in the list, see connected pairs and separate panes without ending sessions.
- View service and installation output in Terminal. Open the commit graph from project rows and copy directory names on desktop.

## 0.1.61

- Open Commit, Pull, Push, Fetch, Branch, Merge and Stash from the commit graph toolbar. Only the selected commit has an outer ring.
- Browse local and remote branches by folder in the commit graph. Filter history by branch without switching the checkout, hide remote branches, and choose topological or date order.
- Resize the graph, description, commit, author and date columns. Switch to compact rows and see shorter local dates with full timestamps on hover.
- Jump to a branch tip or tag. Search, file details and comparisons follow the selected history across pages.

## 0.1.60

- Collapsing a panel from the toolbar keeps it closed until the pointer leaves the button and returns.
- Collapsed note previews fade at the bottom. Click anywhere on the arrow row to expand or collapse a note.
- The terminal eraser and context menu clear scrollback in the current view while keeping the current input line.
- The Notes editor grows to about seven lines as you type. Drag its top edge to resize it further. The project and shortcut symbols appear inside the editor. **New** replaces **Next**, and empty notes no longer show **Saved**.
- The left sidebar button now sits beside the logo. Hover over the logo to see the app name and version.
- Add project shows the chosen folders in the drop area and marks duplicates. Add all available folders without selecting them again.
- Hover near the left, right or bottom edge of the window to preview a collapsed panel without resizing the workspace. The left and right edges have wider targets. Click the pin in the top right of a floating sidebar to keep it open.
- Keep the Git diff toolbar at a stable height so scrolling past a change in a narrow panel no longer makes the view jump or flicker.
- Select a project in Projects or Focus to preview the collapsed left sidebar without changing the layout. The preview closes when you interact elsewhere or after 3 seconds if the pointer stays outside.
- Split a terminal or remove a session without a confirmation dialog. Removing a live session stops it for all connected windows.
- The terminal icon in each project row turns green while the project has an active terminal and returns to its usual color when the last one closes. Hovering over the icon no longer adds a background.
- Group imported and generated checks under collapsible headings in Review and Focus review, with optional nesting. Review remembers expanded and collapsed groups separately for each project and version in the same window.
- Copy the title, description, page path, steps and expected result from an expanded check in Review.
- A cyan-to-mint gradient flows across the current default zsh prompt. Commands and their output keep their own colors.
- A slim accent marks the active terminal pane beside the project name. Session numbers and names stay on one line. A green dot marks running services in the session list. Hover over a session or focus it with the keyboard to split the current pane or show another session alongside it.
- In Projects, the Focus icon appears next to the plus or minus sign. Projects in Focus keep the minus button visible even when the pointer moves away.

## 0.1.59

- Restart from the app menu, About or a ready update without confirming individual terminals. Unsubmitted lines are discarded and managed commands and services stop before the app reopens.
- Check for unsaved edits across desktop and browser windows and leave independent processes running. Closing a shared window still leaves the workspace available.

## 0.1.58

- Keep the selected sidebar tab across projects and switch between current and all project notes with counts and search.
- Write at the bottom, edit a note in place or open it in an editor tab. Save status stays in a fixed footer.
- Insert code blocks and preserve indentation when copying notes or exporting Markdown.

## 0.1.57

- Add projects and worktrees to Focus from their service rows without changing groups or order.
- Control source file auto save in Workspace preferences. It starts off. Save manually with the toolbar icon or keyboard shortcut.
- Show a compact, right-aligned partial staging label in both Git lists.

## 0.1.56

- Preview and apply checklist changes for a project or group from the local CLI or HTTP API. Replace a release checklist, update individual checks, reorder, merge or remove them.
- Review merged checks alongside their original feedback, fixes and linked captures. Changes to completed checks require a retest.
- Restore earlier checklists from local backups while keeping newer review decisions. Revision checks prevent stale updates, and retries return the original receipt.

## 0.1.55

- A border highlights the pull and push counts in the project list when local commits are ahead of the upstream. It stays still when reduced motion is enabled.
- Switching projects in the list keeps your scroll position, group filter and expanded worktrees.
- See syntax highlighting in both hunks and full files when reviewing commit history, staged changes and unstaged changes.
- Open **Keyboard shortcuts** in workspace preferences to see which keys work in each area on your platform.
- The fixed project list tab now shows a pointer over the entire button, including its folder icon, whenever it is enabled.

## 0.1.54

- Pull or push directly from the matching count and arrow in the Git sidebar, project list, history and status bar. Compare commits in the commit graph.

- Remember the selected diff view across files and projects on this device. Size line numbers to fit each side and reduce the space between change cards.
- Right-click a project, file, tab, search result or Git entry to open it, copy its path or show it in Finder. Available actions follow the selected item and its permissions.
- Use editing commands in text fields and the code editor without losing the selection. Open a context menu with Shift+F10 and dismiss it with Escape.
- Copy selected terminal or log output. Paste into the chosen terminal with multiline protection, or clear and restore a log view.

## 0.1.53

- Expand a review item to see its page link between the description and the steps.
- Edit source files directly, scroll long paths horizontally and copy the relative path. Use ⌘F or Ctrl+F to find text across pages in read-only diffs.
- Switch between hunks and the full file from the same toolbar in staged changes, unstaged changes and commit history.
- Commit staged changes in one click. The index is checked again before committing, and unstaged edits stay in the working tree.
- Unstage files from the changes list. The staged diff toolbar no longer includes an unstage button.
- Restore the compact Git sidebar. Select a count to inspect changes, or use the separate fetch, fast-forward pull and push buttons. Push directly to the matching upstream. Sync Changes requires a clean working tree and one clear direction to the same target.
- Preview multiple folders or a workspace file before importing. Check paths, Git roots and branches, skip duplicate or unavailable entries and choose a destination group.
- Inspect changes and diffs in repository subfolders. Files and commands stay in the selected folder. Open the repository or worktree root for Git actions.
- Move projects between groups in batches or choose Ungrouped. Worktrees follow their projects, and saved workspaces keep their own group order.

## 0.1.52

- Open workspace preferences to change the theme and language, check or restore terminal removal prompts, and choose how desktop previews and review links open.
- Choose an existing group, create one or select Ungrouped in project settings. Projects move with their worktrees, and saved workspaces keep their own groups.

## 0.1.51

- Open incoming and outgoing counts to inspect commits and diffs. Refresh local status, fetch a remote, push to a verified destination or pull by fast-forward only.
- Review staged paths before committing. Unstage protected files and renames without changing the working copy. See how many tracked files were restored when discarding unstaged edits.
- Carry compatible edits across branch switches, open occupied worktrees separately and optionally highlight main in the status bar.
- Align Git counts after the action buttons and inset the pinned Projects tab evenly.
- Animate sidebar sections and right tab labels with reduced motion support. Show a compact status dot on checklist rows and the full state names in the menu. Read the full title above the expanded instructions.
- Close content tabs with a middle click, keep Projects as a compact folder tab and move Back and Forward next to the version.
- Scroll continuously through the commit graph and resume around a search result or bookmark.
- Choose whether desktop review links open in the background or switch to the browser.
- Undo the latest unpublished single-parent commit after checking all configured remotes. Keep changes staged and restore the commit message. Revert commit remains a separate action that creates a new commit.
- Show commit details below or above the hovered row so Undo and the commit menu stay accessible.
- Give icon tooltips rounder corners and more space around their labels.
- Group right sidebar tabs on the left and show labels on selection, hover or keyboard focus.
- Identify the running macOS build by its eight-character signature hash in About.
- Check remotes automatically when undoing a local commit and shorten Git warnings.
- Use the desktop browser preference for project links, batch previews and review links.
- Close idle terminals and managed services automatically on desktop exit or restart and show only the first blocker.
- Remember removal choices separately for idle shells and service terminals and restore prompts from preferences.
- Copy an entire note from its preview, clear a saved note without losing the card, or delete it from the note menu.

## 0.1.50

- Keep menu icons, spacing and form states consistent across themes and fit menus to narrow windows.
- Return focus after closing dialogs and cancel tab reordering or pane resizing with Escape.

## 0.1.49

- Open output from service, terminal and task status indicators. Check startup details and revisit the end of the previous run after a restart.
- Search and copy terminal output, copy filtered logs and split a shell in its current directory.
- Keep focus on the selected pane and avoid duplicate quit prompts while protecting active work.

## 0.1.48

- Create, rename, move and copy files from the project tree. Copy names and paths or reveal items in Finder.
- Keep folders expanded per project, locate an open file in the tree, close other unpinned tabs and reopen recently closed files.
- See when a file moves or disappears, with checks for conflicting drafts and existing destinations.

## 0.1.47

- Search local and remote branches, switch to a tracking branch or jump to its linked worktree.
- Find commits across graph pages and compare any two branches or commits in either direction.
- Follow renamed files and stage, unstage or review changes before discarding them from the diff view. See clearer conflict and sync errors.

## 0.1.46

- See which branches the current branch includes and how far each local branch is ahead of or behind its upstream, using local Git data.
- Select a branch to highlight its track or open a count to inspect commits and read-only diffs in either direction. Resume the comparison when switching clients.

## 0.1.45

- Access common editing commands from the context menu and command palette, toggle column selection and jump back to the last edit in a file.
- Defer automatic saves and disk comparisons during input composition, and keep save shortcuts scoped to the active editor.

## 0.1.44

- Distinguish variables, parameters, types and functions in JavaScript, TypeScript, JSX and TSX.
- Match editor and history diff backgrounds to the workspace, with clearer selections and search matches in light and dark themes.

## 0.1.43

- Keep the project list at the start of the tab strip and navigate back and forward across files, diffs and the commit graph.
- Resume project lists, file trees, editor selections, graph comparisons and panel layouts when switching projects or clients.
- Keep local undo history for up to eight inactive editor models while preserving unsaved edits independently.

## 0.1.42

- Capture text, images and checklists in the Notes sidebar with automatic saving across desktop and web.
- Search project notes, group them by creation or update date, archive them and restore them.
- Combine selected notes or blocks into Markdown with embedded images and task states. Private notes stay out of exports and weekly reports.
- Show review progress with labeled status dots and keep detailed instructions, links and history folded in Focus review.

## 0.1.41

- Render review instructions only when a checklist row is expanded on desktop and web.
- Reuse unchanged rows during workspace updates while keeping page actions tied to the current project.
- Skip change indexing when displaying unchanged file contents in history.
- Add built-in checks for long checklists, workspace handoffs and terminal cleanup.

## 0.1.40

- Link review feedback to the original task locally and record verified fix commits from the matching checkout.
- Browse earlier feedback and retests with the steps and expected results for each round.
- Keep issues in progress until manual approval and protect newer feedback from stale or repeated submissions.

## 0.1.39

- Group release checks by representative page using local Markdown and Git changes, with separate rows for independent risks.
- Track manual reviews with three states and keep earlier feedback, retests and linked screenshots.
- Inspect upload records, asset links, hashes, type checks and builds separately from manual progress.

## 0.1.38

- Restore panel layouts, project groups and file tabs when switching workspaces or continuing in another client.
- Bind projects and their worktrees individually on import and reuse terminal templates without running commands.
- Keep workspace groups separate from the default list and detect conflicting bindings or outdated saves.

## 0.1.37

- Follow each shell’s current directory and check its starting directory in the pane and session list.
- Restore split panes, focus, pane proportions and the session list after reloading or switching clients.
- Recheck viewers before removing a session and keep the last service screen read-only.

## 0.1.36

- Navigate the commit graph with the keyboard and compare the current commit with a local or remote-tracking branch.
- Open a file’s history from the editor or a working tree diff, follow renames and jump between changes in long diffs.
- Recheck drafts across connected clients before pulling or reverting a commit.

## 0.1.35

- Search editor commands with F1 or the keyboard button, jump between matching brackets and see the cursor count when editing multiple lines.
- Navigate JSON errors, remove a trailing comma with a quick fix and undo the change.
- Highlight TOML, Vue, Svelte and Makefiles in preview and edit mode.
- Pause auto save and editor shortcuts while composing text with an input method.

## 0.1.34

- Review startup, shutdown, terminal controls and Git changes in separate built-in checklists for 0.1.32 and 0.1.33. Existing results and feedback stay with their original releases.
- See a distinct timeout message when the local service takes too long to start or respond.

## 0.1.33

- Follow branches in the commit graph with distinct colors that stay with each line through merges, column shifts and page changes.
- Switch between full paths and a folder tree for a commit’s changed files. Drag the divider to resize the list or open it in a larger dialog.
- See staged and working tree counts in the Git project picker. Close file, history and graph tabs without a redundant tooltip.
- The commit message field grows and shrinks with wrapped text up to five lines. Scroll through longer messages or expand the field to see the full draft.

## 0.1.32

- Drag the divider to resize the terminal session list. Hover over a session or focus it with the keyboard to reveal split and remove actions.
- Release an empty local service when the desktop disconnects before closing. Keep other clients, unfinished writes and active terminals safe during shutdown and reconnection.
- Track remaining processes when a service exits on its own. Release terminal and log subscriptions, file watchers and pending reads on shutdown.
- Include the packaged startup fix and bounded retry dialog in the macOS download. Report a failed health request separately from a port conflict.

## 0.1.31

- Clear a command line or customize the prompt without leaving an idle shell marked busy. On macOS, Ctrl+C interrupts the focused command even with text selected, and Command+C still copies.
- Recheck connections when removing a session. Reconnecting the same window no longer looks like a second viewer. The removal button stays available with the session list hidden.
- Protect writes and track processes still exiting. Release macOS terminal resources when sessions end, show only relevant actions before quitting and keep an update ready if you cancel or locate a task.
- Keep both Git arrows in the status bar. A direction with no commits hides its count and stays disabled. Open the current worktree’s commit graph next to Sync.
- Recheck macOS full-screen spacing when showing, restoring or reloading a window. The logo uses the space reserved for window controls only in full screen.
- Fix a startup crash in the packaged local service. Distinguish early exits from port conflicts and limit the startup dialog to one manual retry.

## 0.1.30

- Review active sessions and tasks when quitting or restarting. Confirm idle shells together, keep shared sessions safe and leave read-only logs and exited screens out of the check.
- Switch sessions from the right side of Terminal. Split two sessions, resize their panes and close a view without stopping the session. Use the trash button to end a session or remove an exited screen.
- See the current directory in the shell prompt, interrupt a focused command with Ctrl+C and start a terminal in the directory of an exited service.

## 0.1.29

- Open the current worktree file from a commit’s file list or the history toolbar. Keep the read-only history tab available when editing the source.
- Review each change in a separate hunk with old and new line numbers. Switch to Full file to see all unchanged lines from the same comparison, even when the working copy has changed.

## 0.1.28

- Click in a file preview or editor, or switch file tabs, to reveal the active file in the project tree. The tree expands its parent folders and scrolls only when needed. Git and Search stay open until you return to Files.

## 0.1.27

- Middle-click a file tab to close it. Keep selections across tabs and use editor shortcuts for comments, line operations, multiple selections, navigation and search.
- Highlight supported environment files in preview and edit mode. Cancel edits to return to preview or save directly, with conflict checks for external changes.
- Keep custom macOS menu items in the native menu language and shorten the English Git button to Commit.
- Inspect commit details on hover or focus. Green arrows mark commits missing from the current upstream. Use upstream counts to pull or push from the corresponding checkout.
- Jump to a changed project from its group heading. See selected names in green, with a branch icon and aligned service status for linked worktrees.

## 0.1.26

- Discard unstaged edits to one tracked file or all eligible files in the current checkout. Review the affected paths before restoring from the index. Staged content and untracked files stay intact.
- See projects with changes rotate through each group heading, with separate staged and unstaged counts even when the group is collapsed.

## 0.1.25

- Detect Python scripts, type stubs and Python shebangs when opening a file, with matching highlighting in preview and edit mode.
- Use the bundled Monaco language registry and load tokenizers on demand for source files, build scripts and configuration files. Keep unknown files as plain text.

## 0.1.24

- Save reusable project workflows with the original text as a reference. Record ordered steps, file references, guidance and associated checks without running commands or changing source documents.
- Start a separate run for each version, track completion per step and attach image evidence. Existing runs keep their original steps when the template changes.

## 0.1.23

- Keep daily work, to-dos and private ideas with a project and version. Search titles and written notes, and reuse ordered blocks from saved image notes.
- Choose a week or date range, select work and to-dos across registered projects, and copy or export Markdown. Reports exclude private ideas and leave original notes unchanged.

## 0.1.22

- Save ordered text, markers and pasted screenshots by project and version. Link a record to a checklist item without changing its verdict.
- Copy a complete record or selected blocks as rich text with embedded images and a plain text representation. Nothing is sent automatically.

## 0.1.21

- Focus on a version checklist without changing the workspace layout. Step through a feature, open its configured page in the browser and compare the actual and expected results.
- Link local commits to a check and inspect their changed files in a read-only diff. Keep project and worktree history separate.
- Record reproduction steps and results, request rework, then retest and copy a report. Keep manual outcomes and issue history across imports and reject stale edits.
- Restart from the macOS application menu or About. Quit Completely asks before ending managed terminals, services, tasks and the local backend, and stops if drafts, writes or shared clients need attention. Standard Quit and Cmd+Q remain available.

## 0.1.20

- Hide zero incoming and outgoing counts in the status bar and Git panel while keeping pull and push available. Show staged files in teal and unstaged changes in amber in project rows.
- Give the Add Project drop area more room and align Add selected to its lower right. Keep dialog close buttons accessible without showing a tooltip.
- Use icon color alone for hover feedback in the main toolbar and left sidebar header, keeping active tabs underlined.
- Increase the click area of the Commit History heading across the Git panel, with a separate filter control when viewing all projects.
- Keep the local branch picker open when switching apps, preserve its scroll position and recheck the selected target on refresh. A green dot marks the current branch.
- Align project names beside the drag handles. Projects with additional worktrees show a branch icon, count and expand control next to Copy.
- Show the rename pencil only when moving over a project group name, count or edit control, or focusing it with the keyboard.
- Expand and collapse groups immediately, combining repeated clicks while the last change saves. Save visibility without rescanning projects or rewriting their order.
- Keep project rows in place while opening a running site. Show progress in the existing controls and report preview failures without pushing other projects down.
- Give icon-only project actions square click targets while keeping the existing button heights and full labels on wide lists.
- Load the editor icon font with the first file so folding arrows appear even before opening a JSON file.
- Let in-flight file and Git requests finish before restarting from About. Recheck active work and connected clients before closing.
- Bring the top-right tools closer together while keeping panel controls and search at their existing height.
- Wait for managed terminals and services to exit when closing the last desktop window. Keep shared sessions available for connected clients and protect drafts and ongoing writes.
- Keep service status and port together in project rows. Narrow lists pair the project name with its branch and Git counts above the service controls.
- Name a workspace and drop folders or a snapshot into its dialog. Review new projects before registration and bind imported folders before saving. Drop targets highlight as files enter.
- Click a file to preview it or double-click to keep it open. Use the tab menu to pin files or close unpinned tabs in that project. Reorder the tab strip, pinned files and open files independently. Reopen the workspace with the selected file, previews, closed pins and all three orders restored, without storing file contents.
- Open the HTTPS homepage shown in project details without starting the local service.
- Show brief project feedback above the status bar. Use the bell to revisit changed launch scripts until their settings are reviewed.
- Drop folders or .code-workspace files from Finder onto the project list or Add Project dialog. Review paths and duplicates before importing. The web client keeps the system picker.
- Use the project header’s plus menu to add a project or create a group. Hover over a group name or count, or tab to the pencil to rename. Expanding or collapsing a group no longer keeps the pencil visible.
- Stop a managed service directly from its red project button or its terminal. The last screen and exit status remain read-only until the next run. Independent shells still ask before ending.
- Open package.json and permitted .env.local files from Details for the selected project or worktree. Protected files stay locked. Environment contents stay out of session snapshots and require an explicit open after restart.
- Number review items from 1 within each version. Expanding or checking an item keeps its position and number.
- Keep right sidebar tabs left-aligned as the pane resizes. Reclaim the window controls’ space in native macOS full screen.
- Track CPU and resident memory in the status bar. Desktop includes Electron and the local service. Web identifies service-only samples.

## 0.1.19

- Browse a paginated commit graph with merge lanes, local and remote refs, grouped bookmarks and read-only file diffs.
- Navigate regular files with the minimap, line numbers and folding controls. Follow a locked diff to the current worktree file when available.
- Align service state and port details with project actions, expand worktrees from the name column and jump to editable port settings.

## 0.1.18

- Search within a relative directory or open tabs, including drafts. Filter paths and results with include and exclude patterns.
- Match case, whole words or regular expressions, count occurrences on the same line and navigate individual matches.
- Preview single or multiple replacements, including capture groups, and choose changes before applying them. Check for disk conflicts and limit long-running searches.

## 0.1.17

- Open a saved HTML page from the selected checkout in the external browser. Serve local assets from a separate loopback origin for up to 15 minutes.
- Create and switch named workspaces using registered folders and worktrees. Save groups, layout, file tabs and terminal templates.
- Export workspace settings, import folder lists and rebind paths locally. Drafts, running processes and commands stay out of the export.

## 0.1.16

- Run multiple named terminals per checkout, interact with managed services and reconnect to live sessions.
- Browse reviews by project and version, track individual checks and keep batch actions separate.
- Remember sidebar tab order and preserve panel widths after fast resizing.
- Switch local branches with worktree and draft checks, sync or publish branches and inspect services, tasks and editor diagnostics from the status bar.

## 0.1.15

- Keep console tools on the tab bar, compact dialogs and show editor position, selection counts and Git activity.
- Create groups explicitly, reorder projects by dragging and open reviews from project rows.
- Filter commit history by the selected checkout or all projects and show upstream counts on collapsed rows.

## 0.1.14

- Import versioned review checklists and keep existing results when updating a checklist.
- Open quick search below the toolbar and switch between the selected project and all projects.

## 0.1.13

- Organize projects into shared, collapsible groups with drag and drop.
- Show the application version beside the product name in the toolbar.

## 0.1.12

- Find files by name or path and search text within one project or across projects.
- Show incoming and outgoing commit counts on the pull and push controls and balance status bar spacing.

## 0.1.11

- Preview files in a reusable tab, keep individual drafts and pin files for later access.
- Collapse the bottom panel without ending sessions and share Git sync indicators across views.

## 0.1.10

- Launch verified local builds from a fixed entry point and switch builds on restart without overwriting a running app.
- Tighten workspace margins and blend the compact status bar into the window background.

## 0.1.9

- Check for compatible GitHub releases, verify downloaded updates and protect active work during app and service restarts.
- Prevent a crash when opening the macOS About dialog, reduce panel gaps and keep sidebar focus rings for keyboard navigation.

## 0.1.8

- Integrate native macOS window controls into the toolbar and share a gradient background across the workspace.
- Round the main panel, align panel gaps and keep resized widths stable while preferences sync.

## 0.1.7

- Inset the sidebars and bottom panel and move file refresh into the tab bar.

## 0.1.6

- Browse a filterable history tree across repositories and worktrees, compare branches and open read-only commit diffs.
- Indent nested staging actions beneath their change groups.

## 0.1.5

- Share loading indicators and Git status, show staged and unstaged counts separately and stage or unstage directories.
- Remember the selected sidebar tab across projects and show the app version.
- Browse commit history, recall commit messages with the arrow keys and confirm reverts before creating reverse commits.

## 0.1.4

- Expand folders in place, share file icons across views and preview hidden panels on hover.
- Show upstream counts for projects and worktrees, publish branches and sync clean branches from the Git panel.

## 0.1.3

- Show Git change counts, switch between tree and flat views and act on individual files.

## 0.1.2

- Select projects by clicking their rows, align project actions and move removal into project settings.

## 0.1.1

- Preserve the workspace layout in narrow windows and avoid accidental text selection in controls.
- Align desktop and workspace versions, simplify client switching and credit CELFS in the macOS app.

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
- Move local service details to the status bar, simplify project actions and allow narrower windows.
