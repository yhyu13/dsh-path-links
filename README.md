# dsh-path-links

Clickable file paths in DeepSeek Harness. No prompt changes, no extra panel, no DOM rewriting. Since v0.2.0, validated paths also stay visibly marked with a dotted underline and a soft tint so users can tell which paths are clickable before hovering.

| Gesture | Result |
| --- | --- |
| Existing path at rest | Persistent dotted underline + soft tint (CSS Custom Highlight API) |
| Hover a path that resolves to an existing regular file | Stronger highlight and pointer cursor |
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
- Paths split across adjacent inline nodes by a chat renderer (for example `C:\Program` + ` Files\Git\LICENSE.txt`), reconstructed from the nearest block text

Relative paths are resolved against the current session working directory (falling back to its workspace root). A path only becomes clickable after the host's own `workspaceFiles.stat` confirms the file exists, so prose that merely looks like a path stays ordinary text.

## Safety and scope

- Does not modify any React-rendered node: the persistent marker uses the browser's CSS Custom Highlight API over DOM Ranges, and hover feedback uses a fixed-position overlay. Clients without CSS Custom Highlight support get a fixed overlay-box fallback; supported hosts use only the native highlight, so scrolling does not wait on a requestAnimationFrame loop.
- Resolves the current chat session from the conversation DOM's `data-conversation-session` (falling back to `sidebarRight.mounted`), prioritizes visible and newest blocks within the decoration budget, and re-scans after scroll. This keeps long sessions and dsh-structured/PersonaMode cards covered.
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
npm run test:browser
```

`npm test` covers path token extraction, suffix and address construction, and browser-event behavior. `npm run test:browser` runs a real Chromium fixture covering hover, left click -> sidebar, Ctrl+click -> default app, split inline-node paths, persistent CSS Highlight decoration, editable/composer exclusion, file-chip modifier click, missing/URL no-op, and cleanup.
