# TaskFlow web (PWA)

The same TaskFlow renderer, running in a browser (Safari on iPhone, any browser on the Mac), served from this Mac and reachable only over Tailscale. It edits the same `workspace.json` and `attachments/` as the desktop app and the MCP server.

- Phone / tailnet: **https://<your-mac>.<your-tailnet>.ts.net/**
- On this Mac: http://127.0.0.1:7410/

**Install on iPhone:** open the address in Safari → Share → **Add to Home Screen**. It then opens full-screen like an app, with the TaskFlow icon.

## Layout

| Path | What it is |
|---|---|
| `renderer/web/` | Browser-only renderer code, type-checked and linted with the renderer but never imported by the desktop build. `entry.ts` + `index.html` are the browser entry; `glaze-web-shim.ts` installs a `window.glazeAPI` that turns IPC into HTTP; `components.tsx` swaps the SDK's native menus for DOM ones and gives SplitView a sidebar toggle (collapsed on phones); `router.ts` switches memory history to hash history; `web.css` covers what the native web view draws; `pwa.ts` + `service-worker.js` are the installable/offline side. |
| `web/vite.config.mjs` | The browser build: bundles what the Glaze host normally supplies, swaps the two modules above in, fails if the renderer starts using an SDK export nobody has tried in a browser (`WEB_CHECKED_EXPORTS`), and emits the manifest, Home Screen icons (from `app-icon.png`, via `sips`) and `sw.js` with its precache list. |
| `web/server.mjs` | Loopback-only HTTP server: static `web/dist`, `GET/PUT /api/workspace`, attachment upload/download/delete. |
| `web/run.sh` | Runs `build` / `serve` under Glaze's managed Node. |

`renderer/styles.css` keeps `renderer/web/` out of the desktop CSS (`@source not "./web/**/*"`); the web build drops that line for itself.

## Everyday commands

```sh
sh web/run.sh build                                                      # after any renderer change
launchctl kickstart -k gui/$(id -u)/com.brockalexander.taskflow-web      # restart the server
tail -f ~/Library/Logs/taskflow-web/server.log                           # requests and errors
tailscale serve status                                                   # should proxy / to 127.0.0.1:7410
```

The server runs from `~/Library/LaunchAgents/com.brockalexander.taskflow-web.plist` (RunAtLoad, KeepAlive). `TASKFLOW_WEB_ALLOWED_LOGINS` there lists the Tailscale logins allowed in; requests through `tailscale serve` from anyone else get 403. `tailscale serve --bg 7410` was set once and persists. Never use `tailscale funnel` — that would publish TaskFlow to the internet.

## Saving and conflicts

Every save replaces the whole document, so a writer working from an old copy could undo someone else's edits:

- **Browser → server:** each `PUT` carries the ETag it was built on; the server answers 409 if the file changed since, and the page shows "changed elsewhere… redo your last change" and reloads.
- **Desktop app:** `main/services/workspace-store.ts` refuses a save when `workspace.json`'s mtime changed since the window last read it, with the same message.
- **MCP server:** reads fresh before every tool call, so it never writes from a stale copy.

## Offline and updates

- The app itself is cached on the phone, so it opens without the Mac. The board document always comes from the Mac first; if the Mac doesn't answer within 4 seconds, the last copy it sent is shown with a banner — "Can't reach the Mac… changes won't save." — and edits fail with a toast instead of being queued. The app retries every 15 seconds, when the network comes back, and whenever it's brought to the front, and drops the banner once the Mac answers.
- Saves and attachments are never cached.
- After `sh web/run.sh build`, an open app notices the new `sw.js` (its version is a hash of every file) and shows "TaskFlow was updated" with a Reload button; it also picks the new build up on its next launch.

## Limits

- The Mac must be awake and online for the phone to edit anything (offline is read-only).
- Dragging cards is unreliable on iPhone; use the card menu (long-press) or the card's dialog.
- Show in Finder is Mac-app only; Open downloads or previews the file in the browser.

## After a Glaze update

Glaze updates can change SDK internals the web build relies on (vendor bundle names, the `glaze-core://fonts/` URL, native menu markers, class names in `web.css`). Rebuild, then load the site and try a card's context menu, the board "…" menu, a column select and the due-date picker.
