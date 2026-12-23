<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="resources/assets/dark.svg">
    <img src="resources/assets/light.svg" alt="Workmat" width="272">
  </picture>
</p>

<h3 align="center">See what your agent builds.</h3>

<p align="center">
  A local canvas for websites, mockups, and slide decks on macOS and Windows.<br>
  Test a page, mark an area, and ask your agent to revise it.
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#connect-an-agent">Connect an agent</a> ·
  <a href="docs/MCP.md">MCP reference</a> ·
  <a href="CONTRIBUTING.md">Contribute</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dark.png">
  <img src="docs/screenshots/canvas.png" alt="Workmat shows the same travel site at desktop and mobile widths, with two comment pins on the canvas." width="100%">
</picture>

Your agent puts HTML pages, images, videos, and text on a canvas through the **Model Context Protocol (MCP)**. You can try a hover state, scroll through a page, or compare two revisions. When you leave a comment, the agent gets the revision and the coordinates of the point or area you marked. On a video, it also gets the time and an image of that frame.

Workmat keeps your library on your computer. You can explore the examples without an account or an agent.

## Quick start

Use **macOS on Apple silicon** or **Windows x64**. Install [Git](https://git-scm.com/downloads) and [Node.js](https://nodejs.org/en/download) 24.14 or later with npm. On Windows, also install [Go 1.26](https://go.dev/dl/) for the native launcher.

```sh
git clone https://github.com/RyanFitzgerald/workmat.git
cd workmat
npm ci
npm start
```

The first run downloads Electron. To try a review without an agent, select **Load example projects** and open **Roam website**.

1. Press **V** and hover over a trip.
2. Press **C** and drag around the mobile headline to leave a comment.
3. Press **0** to fit both pages on the canvas.

To update, quit Workmat and run these commands from the `workmat` folder.

```sh
git pull --ff-only
npm ci
npm start
```

## Connect an agent

1. Open **Settings → Agent access → New connection**. Choose Claude Code, Codex, Cursor, or VS Code. For another MCP client, use [manual setup](docs/MCP.md#manual-setup).
2. Check the destination and permissions. For the task below, allow **View projects**, **Edit projects**, and **Review comments** for **All projects**. Allow **Read systems** for the Workmat design system.
3. Select **Connect**. In **Agent access → Workmat skill**, select **Install** beside your agent if you want the included instructions. This step is optional.
4. Restart the client. Approve the server in the client if it asks. Ask the agent to try this task.

> Create a Workmat project called Launch page. Read the Workmat design system README and use its tokens and logos. Make a desktop page at 1280 × 900 and a mobile page at 390 × 844. Leave 96 px between them. Render both pages and check for overflow.

After you add a comment, ask the agent to read it, update the page, and resolve the thread. Use the revision menu to compare the change.

[Connection screen](docs/screenshots/connect-codex.png) · [Tool reference](docs/MCP.md) · [Optional agent skill](skills/workmat/SKILL.md)

**Privacy** — Your agent can send content to its provider. Limit each connection to the projects and tools it needs. Keep connection details private. Review component code before you approve it. See [Security](SECURITY.md).

## Explore the workspace

| Task | What to try |
| --- | --- |
| Review a layout | Press **H** to pan or hold **Space**. Press **V** to interact with a page. Press **C** to [mark a point or area](docs/screenshots/comment.png). |
| Find a project | Press **⌘K** or **Ctrl+K**. Search by name or use `#tag`. |
| Use a design system | Open **Design systems** in the sidebar. Review its README, CSS variables, fonts, assets, and [live components](docs/screenshots/starter-components.png). |
| Add actions | Open **Plugins** and turn on **Ready to ship** or **Screen sizes**. Ask your agent to [make a plugin](docs/MCP.md#plugins) for steps you repeat. |
| Present a deck | Open **Forma pitch deck** and select **Present**. Use the arrow keys to change slides. |
| Share a project | Right-click its name and select **Export**. Save a portable `.workmat` archive, a PNG, or a slide PDF. Choose whether to include history and feedback. |
| Set up your library | Open **Settings** to select the theme, change the storage folder, back up the database, or restore an item from Trash. |

### Sample files

Select **Import file** to open a copy of any example from the repository.

| Example | What it shows |
| --- | --- |
| [Roam website](examples/roam-website.workmat) | Desktop and mobile HTML pages with review comments |
| [Terrain identity](examples/terrain-identity.workmat) | A [brand board](docs/screenshots/terrain.png) with artwork, colors, and text |
| [Starter UI](examples/starter-ui.zip) | A design system with 16 working controls, including buttons, inputs, and a table |

## Development

Workmat uses Electron, TypeScript, React, and SQLite. Run `npm run verify` in a desktop session to check the app and MCP server. See [Contributing](CONTRIBUTING.md) for the source layout and [Verification](docs/VERIFICATION.md) for packaging and platform checks.

[Changelog](CHANGELOG.md) · [Project format and recovery](docs/FORMAT.md) · [Design system guide](resources/systems/guide.json) · [MCP tool schemas](docs/schemas/mcp-tools.json)

### Website

The [Astro site](site/README.md) is an npm workspace. After `npm ci`, run `npm run site:dev` from the repository root. Run `npm run site:build` to create the static files in `site/dist`.

## License

The source code is available under the [MIT License](LICENSE). See [Third-party notices](THIRD_PARTY_NOTICES.md) for the Workmat marks, fonts, icons, sample photos, and software dependencies.
