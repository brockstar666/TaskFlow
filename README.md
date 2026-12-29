# TaskFlow

A personal kanban board for the Mac, built with Glaze. It keeps your boards in a local file, can be opened from an iPhone over Tailscale, and includes an MCP server so AI assistants can read and update your cards.

## Features

- **Boards and columns:** drag cards between columns, and archive boards or cards you're finished with.
- **Cards:** Markdown descriptions and comments, priorities, due dates, colored labels and file attachments.
- **Subtasks:** one level deep. Subtasks can sit in different columns from each other and can be collapsed into their parent.
- **Smart lists:** saved filters that span every board, by label, priority, due date, status or text.
- **Calendar view:** see scheduled cards by due date.
- **Browser version:** an installable web app for iPhone or desktop browsers, read-only when offline.
- **MCP server:** 25 tools for working with boards, columns, cards, labels, comments and attachments.

## Requirements

- A Mac with Glaze installed. The Glaze SDK is not included in this repo, and the app won't build without it.
- Node 24 or later. The scripts use the copy that comes with Glaze when they find one.
- Tailscale, only if you want to open TaskFlow from your phone.

## Getting started

This is a personal project, and setting it up from a fresh clone hasn't been tested. The build expects the source to be in a Glaze projects folder, laid out like this:

```
<Glaze projects folder>/
  .sdk/                 # supplied by Glaze
  TaskFlow/
    sources/            # this repo
```

From `sources/`, install the dependencies, then build and check the app:

```sh
npm install
npm run verify
```

### MCP server

`.mcp.json` registers the server for MCP clients that read project configuration. For other clients, use the full path to `mcp/run-server.sh` as the command. Open TaskFlow once first so its data folder exists.

The server works whether or not the app is open. It can edit and delete your real boards, so only connect assistants you trust.

### Browser version

See [web/README.md](web/README.md) for how it works and how to run it. The build also needs an `app-icon.png` in the project folder, which Glaze generates and this repo leaves out.

The web server listens only on your Mac. Share it with your own devices using `tailscale serve`, and never `tailscale funnel`, which would put your boards on the public internet.

## Your data

Boards are stored in `workspace.json`, with attachments beside it, in the app's folder under `~/Library/Application Support/`. The desktop app, browser version and MCP server all use that same file. None of it is stored in this repo.

## Project layout

| Path | Contents |
|---|---|
| `main/` | Desktop backend: windows, storage and attachments |
| `renderer/` | The interface, shared by the desktop and browser versions |
| `renderer/web/` | Browser-only interface code |
| `web/` | Browser build and local web server |
| `mcp/` | MCP server |

## License

[MIT](LICENSE), covering the original TaskFlow code. Files that came from Glaze's app template, such as `glaze.ts`, `glaze-node.sh` and `mcp/glaze-data.mjs`, and the Glaze SDK itself remain subject to Glaze's own terms.

TaskFlow is an independent project and is not affiliated with Glaze.
