# dsh-path-links

Clickable file paths in DeepSeek Harness. No prompt changes, no extra panel, no DOM rewriting.

| Gesture | Result |
| --- | --- |
| Hover a path that resolves to an existing regular file | Subtle highlight and pointer cursor |
| Left click | Opens the file in DSH's built-in right sidebar preview |
| Ctrl / Cmd / Shift + click | Opens the file with the operating system's default application |
| Right click, editable boxes | Left untouched (host / browser behavior) |

## What it recognizes

- Windows absolute paths: `C:\Users\me\report.xlsx`, `D:/work/out.pdf`
- UNC paths: `\\server\share\file.txt`
- POSIX absolute paths: `/home/me/note.md`
- Relative paths: `src/app.ts`, `./docs/readme.md`, `..\logs\run.log`
- Bare file names with an extension: `README.md`
- Paths with a line suffix: `src/app.ts:42`, `src/app.ts#L42` (the sidebar preview receives the line)
- Paths inside inline code, including names with spaces

Relative paths are resolved against the current session working directory (falling back to its workspace root). A path only becomes clickable after the host's own `workspaceFiles.stat` confirms the file exists, so prose that merely looks like a path stays ordinary text.

## Safety and scope

- Does not modify any React-rendered node: it reads the text under the pointer and draws its own fixed overlay.
- Ignores editable fields, links, buttons, menus and text selections; text inside the composer is never intercepted.
- Executable and script extensions (for example `.exe`, `.dll`, `.bat`, `.cmd`, `.ps1`, `.vbs`, `.lnk`, `.js`) are never opened with the default app; left-click preview in the sidebar still works.
- Uses only official client services: `remote.workspaceFiles.stat`, `remote.session.openWorkspacePath`, and `sidebarRight.openResource`. No custom HTTP routes, no prompt injection, no network calls.
- Existing host file chips keep their normal left-click behavior; Ctrl/Cmd/Shift+click on a chip opens it with the default app.

## Install (desktop profile, manual)

1. Copy this folder to `%USERPROFILE%\.dsh\local-plugins\dsh-path-links`.
2. In `%USERPROFILE%\.dsh\profiles\desktop\package.json`, add
   `"dsh-path-links": "link:C:/Users/<you>/.dsh/local-plugins/dsh-path-links"`
   to `dependencies`, and append `"dsh-path-links"` to `dsh.profile.bundles`.
3. Create a junction (or let npm install it) at
   `%USERPROFILE%\.dsh\profiles\desktop\node_modules\dsh-path-links`
   pointing to the folder from step 1.
4. Fully restart DeepSeek Harness (client bundles are loaded at startup).

## Tests

```sh
npm test
```

The test suite covers path token extraction, suffix and address construction, and browser-event behavior (left click -> sidebar, Ctrl+click -> default app, editable/composer exclusion, file-chip modifier click).
