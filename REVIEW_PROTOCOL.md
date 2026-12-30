# Local review protocol

**Twist Dev 0.1.81** · Use the running local service on the same machine. Run the CLI from a matching source checkout with its dependencies available (Node 24.22.1 and pnpm). Keep input files and responses local. Only a person can approve checks in the review UI. Checklist edits never run scripts or follow links.

## Choose a scope and transport

Run `pnpm review:import --list`. Match the display name in `scopes` to its exact `scope` string. Use `project:<id>` for one registered project or worktree and `group:<id>` for one configured review group. Group changes affect only the group checklist. Choose an existing `{scope, version}` from `archives` or specify a new three-part version, up to 40 characters. The `app` scope, built-in checks and generated pages are outside the editable checklist.

Run `pnpm review:import` with the arguments below. Except for listing scopes and generating pages, supply one JSON object on standard input. Success prints JSON. Errors go to standard error with a nonzero exit code. For HTTP, send the same object with the indicated top-level `action` to `POST /api/review-archives`. Use the loopback address and headers below, omit `Sec-Fetch-Site` and reject redirects. The local headers identify the caller type. Do not expose this service over a network.

```sh
curl --fail-with-body http://127.0.0.1:4311/api/review-archives \
  -H 'Origin: http://127.0.0.1:4311' -H 'Content-Type: application/json' \
  -H 'X-Twist-Dev: 1' -H 'X-Twist-Import: 1' \
  --data '{"action":"query","scope":"group:demo","version":"1.2.3"}'
```

| `pnpm review:import` arguments | HTTP action | Input → response |
| --- | --- | --- |
| `--list` | `list` | No input → `scopes` with names and IDs, `archives` with available versions and optional `appProject`. |
| `--query` | `query` | `scope, version` → current `revision, items`. Add `backup` to read historical `backup, items` instead. |
| `--preview` | `preview` | `scope, version, revision, requestId, change` → current `revision, diff`. |
| `--apply` | `apply` | Same input as preview → resulting `revision, changed, diff` and a prior `backup` if anything changed. |
| `--backups` | `backups` | `scope, version`, optional `before` → `backups` with `sequence, backup, created` (Unix milliseconds), `mode, count`. |
| `< checklist.json` | `import` | `scope, version, items` → `scope, version, changed`. Legacy upsert without revision checks. |
| `--fix` | `fix` | `scope, version, id, revision, taskId, commit` → numeric item `revision`. |
| `--generate config.json` | CLI only | Trusted local file → `scope, version, changed, gaps, proofs`. |

For HTTP discovery, send `{"action":"list"}`. Use only the actions listed above. Review feedback, status changes and page generation internals belong to the app. Batch points and their links to release checks are local UI records. They never set a release verdict. Queries and checklist backups exclude these links, feedback file locations and screenshots.

## Query, preview and apply

The examples use fictional data. Save the intended scope and version as `scope.json`.

```json
{"scope":"group:demo","version":"1.2.3"}
```

Run `pnpm review:import --query < scope.json`. A new version starts with an empty list. Each row in `items` contains the editable `item`, numeric `revision`, `status` (`open`, `processing` or `passed`), boolean `passed` and merged source IDs in `sources`. Only send the inner `item` back when editing. Use the **top-level** revision string for the whole change. The response omits feedback text, task IDs, fixes and attachments.

Save the following as `change.json`. Replace the zeroes with the revision you just read. Use a unique request ID per change.

```json
{
  "scope": "group:demo",
  "version": "1.2.3",
  "revision": "0000000000000000000000000000000000000000000000000000000000000000",
  "requestId": "demo-update-01",
  "change": {
    "mode": "upsert",
    "items": [
      {"id":"search","title":"Search","page":"/search","note":"Use the sample catalog.","steps":"Enter blue.","expected":"Only blue entries appear.","groupPath":["Filters"]},
      {"id":"clear","title":"Clear filters","page":"/search","note":"Apply a filter.","steps":"Select Clear.","expected":"All entries return.","groupPath":["Filters"]}
    ]
  }
}
```

Run `pnpm review:import --preview < change.json` and inspect `diff`. It lists IDs in `added`, `updated`, `removed` and `retest`, a boolean `reordered` and the final `order`. Preview writes nothing. To commit the reviewed change, run `pnpm review:import --apply < change.json`. The update is atomic. `changed` counts affected checks. Both clients refresh.

If the response is lost, retry exactly the same request. A replay returns the original receipt with `replayed: true` even if later edits exist. Query again before making another change.

## Nested groups

For both AI-generated and manually written checklists, we recommend at most one level of grouping by default. A version can have several peer groups with checks directly under each heading. Leave any or all checks ungrouped if that reads better. Keep the project and version in `scope` and `version`.

Use the optional `groupPath` array on each imported or updated item, including a merge destination. Omit the field on a complete item to place it at the top level. For deeper checklists, ask the AI to generate nested groups or supply a path such as `"groupPath":["Catalog","Filters"]`. Supply one nonblank name per level, outermost first. Names are literal.

Adjacent checks share headings for the common part of their paths. A path that resumes after an unrelated row starts a new section so the row order and numbering stay intact. Only checks count toward progress. Changing only the path appears in `updated` and preserves feedback and completed status. Queries and backups include the path.

For `--generate`, add the path to the matching `pages` rule. Match the Markdown page and risk exactly, or list the changed files for the rule. Keep the same path for samples merged into one template and risk. A partial generation without a path keeps the existing group.

```json
{"pages":[{"page":"/search","groupPath":["Filters"]},{"page":"/cart","groupPath":["Checkout"]}]}
```

## Change modes

| Change mode | Fields and behavior |
| --- | --- |
| `upsert` | Supply complete `items` to update by stable ID and append new checks. Omitted rows stay in place. |
| `replace` | Supply the complete nonempty `items` array in display order. Omitted checks leave the active list. |
| `remove` | Supply active `ids`, for example `["clear"]`. To empty a list, explicitly name all its checks. |
| `reorder` | Supply all active IDs exactly once in `ids`, for example `["clear","search"]`. Reordering preserves progress. |
| `merge` | Supply source `ids` and one complete destination `item`. Exclude the destination ID from the sources. An existing destination keeps its position. A new destination requires at least two sources and is appended. |
| `restore` | Supply the `backup` token from the same scope and version. Use the current checklist revision and a fresh request ID. |

For example, to combine both checks, replace just the `change` object and refresh the revision and request ID.

```json
{
  "mode": "merge",
  "ids": ["clear"],
  "item": {"id":"search","title":"Filter and reset","page":"/search","note":"Use the sample catalog.","steps":"Enter blue and then select Clear.","expected":"Matching entries appear first, then all entries return."}
}
```

## Backups and recovery

Run `pnpm review:import --backups < scope.json` for the latest 50 backups. Add `before` with the last numeric `sequence` to page back. Add `backup` to the scope input for `--query` to inspect a snapshot. To recover, query the current revision, choose a new request ID and set `change` to `{"mode":"restore","backup":"<token>"}` with the selected token. Preview and apply it like any other edit.

Every checklist change, including a restore, backs up the previous content and order in the local workspace. No-op edits create no backup.

Archived IDs stay reserved. Recover them by restoring a backup. Earlier rounds, fixes and captures retain their original keys. In **Focus review**, expand **Merged checks and feedback history** to inspect the sources. Linked captures include their screenshots. Changes to the content of completed checks and changes to merge sources require retesting. Restore never writes a saved verdict over a newer human decision. An unchanged archived check keeps its own result.

## Fixes and page generation

- **Record a fix** with `pnpm review:import --fix < fix.json`. Use the check ID and numeric item revision shown under **Original task ID** in **Focus review**, its saved `taskId` (1–256 characters) and the full lowercase Git commit ID (40 or 64 hex digits). The check must have an unresolved issue and a specific registered checkout. The commit must be reachable from its HEAD. A group check needs a known project target. Retrying the same fix returns the original revision receipt. A fix leaves the item pending human verification.
- **Generate page reviews** with `pnpm review:import --generate config.json` using one trusted file per target. Include `scope`, `version`, a numeric `project` ID and `root` (registered folder, absolute or relative to the file). Add the bound `site` for groups and optional configured `language`. Supply project-relative Markdown file arrays in `requirements`, `tasks` and `delivery`. A heading such as `## [Search](/search)` starts a check. Use `> Setup` and `- Action => Result`. Optional `pages` rules map `page` to exact `files` with optional `title, template, risk, groupPath`. Use `base` for a full ancestor commit ID. Generation merges up to 200 page inputs and reports missing sources in `gaps` and preflight results in `proofs`. Proofs do not approve checks.
- **Separate permissions** apply only to generation. `--run` authorizes the configured `typecheck` and `build` package scripts, which may change files or use the network. `--fetch` authorizes direct requests to configured public HTTPS assets referenced in source files. Use `uploads` for a project-relative JSON URL list and `assets` for entries with `file, url` and optional lowercase `sha256`. Omit both flags for local inspection without script execution or asset requests.

## Limits and errors

Requests accept up to 512 KiB of JSON. Checklist arrays accept 1–500 items or IDs. Each item requires `id, title, page, note, steps, expected` and optionally accepts a nonempty `groupPath` array. Text fields and group names must be nonblank and at most 4,096 characters. Use a local page path beginning with one slash. Check and request IDs accept 1–96 ASCII letters, digits, dots, underscores or hyphens. IDs matching `page-` plus 64 lowercase hex digits are reserved. Checklist revisions and backup tokens are 64 lowercase hex digits. For failed edits, check the HTTP status and the JSON `error` or validation `message`.

| HTTP result | What to do |
| --- | --- |
| 400 | Check the JSON fields, scope, version and local paths. Resolve duplicate, unknown or reserved IDs. For a reorder, include every active ID. |
| 403 | Check the local client headers. Manual feedback and completion belong to the review UI. |
| 404 `unknownBackup` | Look up the backup in the selected scope and release. |
| 409 `revisionConflict` | Read the latest checklist, reconcile the change and preview it again. Manual decisions also advance the revision. |
| 409 `requestIdConflict` | Reuse an ID only to replay the same request. |
| 409 on a fix | Recheck the item revision, task ID and commit against the registered checkout. |
| 413 | Reduce the JSON size. Splitting a replacement into separate replacements would archive earlier batches. |
