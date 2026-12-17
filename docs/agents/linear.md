# Linear

Your Linear issues and projects in the side panel, beside Files, Search, Git and Databases. It shows the issues assigned to you that are still open, grouped by state, and the open projects you are a member of, with their progress. A click on an issue opens it in a dialog, where you read it in full and edit it. From an issue you can also open it in Linear, change its status, copy its ID or branch name, check out its branch in the focused space, or start an agent on it in a new tab. It is not a clone of anything of Herdr's. The `linear` feature switch gates it.

## Files

- `mod.json`: `place: "none"`, the launcher's 1 px frameless popup, and the palette's Linear entry (`mod.open` on this mod).
- `main.js`: one mod in four roles, picked in `init` from `props()` and kept: the panel (no props, or only `bare`), an issue's menu (`{ menu }`), an issue's dialog (`{ dialog }`), and the palette launcher (`{ overlay }` only). Its `close()` passes on to the role, so the dialog frees its text fields. The panel holds the key, syncs, draws, and runs what the menu asks for.
- `dialog.js`: `IssueDialog`, an issue in a dialog (`{ dialog: { issue, identifier } }`, 760×680). It reads the key from the Keychain itself and loads the issue with `issueDetail`. The title is a field and the description a Markdown preview (`forView`) with an Edit button that shows a textarea: Save (or Cmd+Enter, or Enter in the title) sends only what changed (`edits()`), Discard puts the loaded text back. Status, Priority and Assignee are chips that open a list under them and save the pick at once, keeping unsaved title and description edits. Comments show oldest first, as Markdown, each with a Copy button, with a box to add one (Cmd+Enter or Comment). Labels, the project, the team and who created it are shown, not edited. The header copies the ID, opens the issue in Linear and closes.
- `overlays.js`: `openIssue()` (opens the dialog with the issue's id and identifier only), `Menu` (the issue popup, with Open issue first) and `Launch` (shows the panel from the palette, as Database Explorer's does: `layout.select` on each stack on the way, `layout.show` on each hidden node, then it closes itself).
- `api.js`: Linear's GraphQL API over Herdr's `fetch`, at `https://api.linear.app/graphql` with the key in `Authorization`. `SYNC` gets the viewer, their open issues (`assignedIssues`, state type not completed or canceled, first 100) and their open projects (`members.some.isMe`, status type not completed or canceled, first 50). `PROJECT_ISSUES` gets a project's open issues when it is unfolded. `TEAM_STATES` gets a team's workflow states for the menu, once per team. `SET_STATE` is `issueUpdate`. For the dialog: `ISSUE_DETAIL` (the issue in full, with its team's states and active members and up to 100 comments, parsed by `parseDetail()`), `UPDATE_ISSUE` (`issueUpdate` with any of `title`, `description`, `stateId`, `priority`, `assigneeId`, answering the issue in full) and `ADD_COMMENT` (`commentCreate`). `readResponse()` turns a 401, a 403 or an `AUTHENTICATION_ERROR` into a `LinearError` of kind `auth`. The field names were checked against Linear's published `schema.graphql`: `Project.state` is deprecated, so the mod uses `status { name type color }`.
- `secret.js`: the key in the macOS Keychain (service `herdr-powertools-linear`, account `api-key`).
- `model.js`: pure logic, tested in node: `panelPath()` and `panelShown()`, grouping and sorting, the filter, the priority mark, `safeBranch()`, `taskFor()`, `validRequest()`, and for the dialog `PRIORITIES`, `edits()` and `forView()`.
- `ui.js`: the controls of `database-explorer/ui.js` (button, icon, segmented, field, finder, heading, empty), copied so the look matches. It is not a shared file: the copies may drift.
- `sh.js`: the shared copy (see AGENTS.md).
- Icons, drawn here in the panels' 24 px stroke: `linear.svg` (a checked task list, not the vendor's logo; the tab bar's button uses it too), `open`, `copy`, `key`, `more`, `refresh`. Herdr's `workspace-chrome` icons are used by path: chevrons, search, spinner, check, git-branch, terminal.

## Where state lives

- **The API key**: the macOS Keychain, and the panel's memory. Never in `localStorage`, shared state, a file or a log. `exec` has no stdin and a program's arguments show in `ps`, so `saveKey()` writes the `security` command into a file in `<home>/data/linear/`. It runs `chmod 700` on that folder before writing, runs `security -i` with the file on stdin, and removes the file in a `finally`. The key is checked against `lin_api_[A-Za-z0-9]{16,}` before it is written, so it cannot break the command's quoting. `connect()` tries the key against Linear first, saves it only when Linear takes it, and reads it back to be sure.
- **Issues, projects and team states**: in memory only. The dialog's issue too: its props carry only the id and identifier, never the issue's text.
- **The panel's `localStorage`**: `tab` ("issues" or "projects") and `folded` (the state groups folded, as `type:name` keys).
- **Shared `linear.request`**: `{ op, issue, stateId?, time }`, written by the menu. `op` is `status`, `checkout`, `agent` or `refresh` (from the dialog, after it changed the issue: the panel syncs). `issue` is the issue's id, never its text. No key.

## How it behaves

- The panel is a hidden child of `panel-body`, after `database`. `hide-names`' `feature-blocks.js` shows it when the `linear` feature is on and the mod is installed, and hides it when it is off. The tab bar's Linear button (`tabs-names/panels.js`, after Databases) and `tabs-names.toggle-linear` (Ctrl+Cmd+I) toggle it. The palette's Linear entry only shows it.
- **Syncing.** At start the panel reads the Keychain, then syncs. A 60 s timer syncs again only while the window is visible, the feature is on and the panel is on screen (`panelShown()`: nothing hidden on its path and every stack showing its child). When the panel is drawn and the last sync is over 60 s old, it syncs after `sleep(0)`. The refresh button syncs at once. An opened project's issues are asked again on each sync.
- **Errors.** A refused key drops the key from memory and shows the connect form ("Linear refused the saved key"). The Keychain entry stays until Disconnect, so a key that was revoked and then restored works after a restart. Other failures are shown in the footer with the time of the last good sync, and the last data stays.
- **Issues** are grouped by state type in this order: started, unstarted, triage, backlog. Two teams' states with the same type and name share a group. Within a group, issues sort by priority (urgent first, none last), then most recently updated. A row shows a priority mark, the ID, the title and the project. A click opens the issue's dialog. A right-click or ⋯ opens the menu. A group's heading folds it, except while the filter has text.
- **Projects** show a status dot, the name (click opens it in Linear), the target date, a percent and a progress bar. The chevron lists the project's open issues under it, with their assignee.
- **The dialog** asks Linear itself, with the key read from the Keychain into its memory and dropped in `close()`. It writes nothing but the `refresh` request, so the issue's text never goes through shared state (Herdr saves `shared.json` to disk). Escape closes it, and unsaved title and description edits go with it.
- **The menu** does Open issue, Open in Linear and the two Copy items itself (`cx.open_url`, `cx.write_to_clipboard`). Everything else goes through `linear.request`. The panel takes the request after `sleep(0)`, clears it, and acts only when `validRequest()` passes: a known op, at most 10 s old, an issue the panel has, and a `stateId` for `status`.
  - `status`: `issueUpdate`. The new state is put in place at once, a toast confirms it, and a sync follows.
  - `checkout`: in the focused terminal's cwd, else the space's folder, on the space's machine. It checks `git rev-parse --is-inside-work-tree`, then runs `git switch <branch>`, and `git switch -c <branch>` if that fails. `safeBranch()` refuses an empty name, a name starting with `-`, whitespace, `..`, `~^:?*[\`, `@{`, `.lock` at the end and a trailing `/`.
  - `agent`: the first installed agent from `knownAgents()` (most picked first), started with `tab.new { space, folder, name: <ID>, argv, task }`. The task names the issue, its link and its suggested branch.
- **Hide names**: while `names.hidden` is set, the panel shows only counts, the account row says "Signed in", and an open menu shows "Names hidden · Esc to close".
- **Feature off**: the panel says so, the timer does nothing, and the toggle key and the launcher do nothing (the launcher shows a notification).

## Behavior to preserve

- Never put the key in an argument to a program, in `localStorage`, in shared state or in an error message. Keep the command file's folder `chmod 700` before the file is written, and keep the `finally` that removes it.
- The menu copy never holds the key. Keep it asking through `linear.request` with an id, and keep `validRequest()` between the request and any write.
- The dialog holds the key in memory only, read from the Keychain, and never puts it, or the issue's text, in its props, shared state or `localStorage`.
- The dialog sends only the fields that changed (`edits()`), and never an empty title.
- Keep `safeBranch()` before any git call: the branch name comes from Linear.
- Poll only while the panel is on screen and the window is visible.

## Tried and not tried

- `node --test` covers `model.js` and the response parsing (17 tests).
- The dialog was opened in the running app on a real issue (from a throwaway mod, with `herdr-app shot`): it loads the issue and draws the title, chips, labels, the description as Markdown with a collapsible section's title, and the comment box. Clicking and typing in it (the pickers, Edit, Save, a comment) was not tried by hand. `herdr-app check` passes for this mod, `tabs-names`, `hide-names` and `powertools-settings`.
- The Keychain path (`security -i` reading a command file, read back, delete, exit 44 when missing) was tried in a shell with a throwaway entry. Doing it from inside Herdr was not tried.
- Not yet tried in the running app: a real sync against Linear, the menu's actions, the checkout and agent paths, physical clicks and typing, and the look next to the Databases panel. Windows and Linux are untested. The Keychain is macOS only, so on those platforms the key cannot be saved.
