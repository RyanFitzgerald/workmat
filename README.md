<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="resources/assets/dark.svg">
    <img src="resources/assets/light.svg" alt="Workmat" width="272">
  </picture>
</p>

<h3 align="center">One collaborative canvas for you and your agents.</h3>

<p align="center">
  Combine websites, mockups, images, videos, text, and slide decks on a local canvas.<br>
  Connect any AI agent that supports MCP. Pin comments, answer questions, and build plugins together.<br>
  Share your canvas in one editable file.
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#connect-an-agent">Connect an agent</a> ·
  <a href="#share-a-canvas">Share a canvas</a> ·
  <a href="#create-a-plugin">Create a plugin</a> ·
  <a href="docs/MCP.md">MCP reference</a> ·
  <a href="CONTRIBUTING.md">Contribute</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dark.png">
  <img src="docs/screenshots/canvas.png" alt="Workmat shows the same travel site at desktop and mobile widths, with two comment pins on the canvas." width="100%">
</picture>

Put a working website next to its original mockup, a launch video, and a pitch deck. Test the page, pause the video, or present the slides without leaving Workmat.

Workmat connects to agents from any provider through the **Model Context Protocol (MCP)**. Your feedback stays with the project when you switch agents.

- **Answer questions on the canvas.** One agent can show you two layouts side by side and [ask which one to use](docs/screenshots/question.png). Another agent with project access can read your answer and finish the layout you chose.
- **Pin a comment to the exact spot.** [Mark an area](docs/screenshots/comment.png) on a page. Your agent can see the area and the revision you reviewed. On a video, it can also see the frame and timestamp.
- **[Share a canvas](#share-a-canvas).** Export a single `.workmat` file. A teammate can import it and edit their own copy, complete with assets and the linked design system.
- **[Create a plugin](#create-a-plugin).** Write one in JavaScript or ask your agent to build and test it. Once you turn it on, you and your agents can run it.

Workmat is open source and runs on macOS and Windows. It keeps your library on your computer. You can explore the examples without an account or an agent.

## Quick start

**For everyday use, build and install Workmat once.** After installation, open it from Applications on macOS or the Start menu on Windows. You can close the terminal and remove the source folder. To work on the code, [run from source](#run-from-source) instead.

### Get the source files

1. Install [Node.js](https://nodejs.org/en/download) 24.14 or later with npm. On Windows, also install [Go 1.26](https://go.dev/dl/) for the launcher.
2. [Download the source ZIP](https://github.com/RyanFitzgerald/workmat/archive/refs/heads/main.zip) and extract it. If you use Git, run `git clone https://github.com/RyanFitzgerald/workmat.git` instead.
3. Open a terminal in the folder that contains `package.json` and `package-lock.json`. Run `npm ci` to install the dependencies.

### Build and install

Run the command for your computer in the same terminal. It builds the app and creates the installation files in `release/`.

| Computer | Command | Install |
| --- | --- | --- |
| macOS on Apple silicon | `npm run package:mac:local` | Open the `.dmg` in `release/`. Drag **Workmat** to **Applications**. Eject the disk image. |
| Windows x64 | `npm run package:windows` | Run `Workmat-Setup-<version>-x64.exe` in `release/` and follow the prompts. |

Open the installed app before you [connect an agent](#connect-an-agent). These packages are for local use. See [Verification and packaging](docs/VERIFICATION.md) if you plan to distribute a build.

### Run from source

For development, [get the source files](#get-the-source-files) and skip the packaging step. Keep the source folder and run this command there each time you want to test a change.

```sh
npm start
```

- `npm run build` compiles the app into `dist/`. It does not open Workmat or create an installer.
- `npm start` runs that build and opens Workmat in Electron. It leaves the installed app unchanged.
- The installed app and the source app use the same library by default. See [Keep development separate](CONTRIBUTING.md#keep-development-separate) to use a test library.

### Update Workmat

A Mac app from [Releases](https://github.com/RyanFitzgerald/workmat/releases) downloads updates automatically. To check sooner, select the arrow at the bottom right of the **Settings** sidebar. If an update is available, select **Download**. You can also select **File → Check for Updates…** to check and download in one step.

When the update is ready, select **Restart now** or **Later**. If you select **Later**, you can select **Restart** in Settings or **Restart to update** in the menu bar at any time. Workmat also installs the update the next time it quits. Closing the window does not quit Workmat.

If you built Workmat yourself, quit Workmat and close connected clients. Extract a fresh source ZIP into a new folder, or run `git pull --ff-only` in your Git checkout. Run `npm ci` again.

- **Installed app** — Repeat [Build and install](#build-and-install) to replace the old app. Open the new copy once to refresh the agent launcher.
- **Development** — Run `npm start` from the updated folder.

### Try a review

Select **Load example projects** and open **Roam website**. You can do this without an agent.

1. Press **V** and hover over a trip.
2. Press **C** and drag around the mobile headline to leave a comment.
3. Press **0** to fit both pages on the canvas.

## Connect an agent

1. Open **Settings → Agent access → New connection**. Choose Claude Code, Codex, Cursor, VS Code, or Antigravity. For another MCP client, use [manual setup](docs/MCP.md#manual-setup).
2. Check the destination and permissions. For the task below, allow **View projects**, **Edit projects**, and **Review comments and ask questions** for **All projects**. Allow **Read systems** for the Workmat design system.
3. Select **Connect**. In **Agent access → Workmat skill**, select **Install** beside your agent if you want the included instructions. This step is optional.
4. Restart the client. Approve the server in the client if it asks. Ask the agent to try this task.

> Create a Workmat project called Launch page. Read the Workmat design system README and use its tokens and logos. Make a desktop page at 1280 × 900 and a mobile page at 390 × 844. Leave 96 px between them. Render both pages and check for overflow.

After you add a comment, ask the agent to read it, update the page, and resolve the thread. Use the revision menu to compare the change.

[Connection screen](docs/screenshots/connect-codex.png) · [Tool reference](docs/MCP.md) · [Optional agent skill](skills/workmat/SKILL.md)

**Privacy** — Your agent can send content to its provider. Limit each connection to the projects and tools it needs. Keep connection details private. Review component code before you approve it. See [Security](SECURITY.md).

### Choose between options

Ask your agent for a few options. It places them side by side and [asks you to choose](docs/screenshots/question.png). Select a version, add a reason if you want, and select **Send answer**. To mark a detail, press **C** and comment on it first. You can also reject every version or let the agent decide.

A dot in the sidebar and a count in the menu bar show a question that waits for you. If your agent has stopped, tell it to continue. Any agent with access to the project can use your answer.

## Keep Workmat running

Close the window and Workmat keeps running, so agents can still use it. Select the Workmat icon in the macOS menu bar or the Windows system tray to open it again. Select **Quit completely** there to stop it and disconnect your agents. On a Mac, **⌘Q** does the same. The next time an agent connects, it starts Workmat in the background.

## Share a canvas

1. Right-click the project and select **Export → .workmat**.
2. Choose whether to include comments, saved comment captures, and earlier revisions. Select **Save file**.
3. Send the file to a teammate. They select **Import file** in Workmat to open an editable copy.

Agent questions and answers stay in your library. For a preview, export a frame or the whole canvas as a PNG, or save a slide deck as a PDF.

## Use plugins

Open **Roam website** and select **Plugins** beside **Comments**. Both included plugins start turned off. You can run them without an agent.

| Task | Steps | Result |
| --- | --- | --- |
| [Check an HTML page](docs/screenshots/roam-check.png) | Select **Home · Mobile**, turn on **Ready to ship**, and select **Check page**. | Review contrast, missing alt text, overflow, and placeholder text. Select a finding to see it on the page. |
| [Compare screen widths](docs/screenshots/roam-sizes.png) | Select **Home · Desktop**, turn on **Screen sizes**, enter `390, 768, 1024`, and select **Make sizes**. | Workmat adds copies below the originals. Select **Show on canvas** to see them. |

### Create a plugin

Each plugin is one JavaScript file. Start with the [working example](docs/MCP.md#plugins) and select **Plugins → +** to add your file. You can also ask your agent to build one.

> Make a Workmat plugin that lists the headings on the selected page in reading order. Test it on a copy of Home · Mobile and show me the results.

Review the requested access and select **View code** before you select **Turn on** or **Accept update**. Agents can run enabled actions within their project permissions. Use **Save a copy** to share the plugin file.

## Explore the workspace

| Task | What to try |
| --- | --- |
| Review a layout | Press **H** to pan or hold **Space**. Press **V** to interact with a page. Press **C** to [mark a point or area](docs/screenshots/comment.png). |
| Find a project | Press **⌘K** or **Ctrl+K**. Search by name or use `#tag`. |
| Use a design system | Open **Design systems** in the sidebar. Review its README, CSS variables, fonts, assets, and [live components](docs/screenshots/starter-components.png). |
| Present a deck | Open **Forma pitch deck** and select **Present**. Use the arrow keys to change slides. |
| Set up your library | Open **Settings** to select the theme, change the storage folder, back up the database, find the projects that use the most space, or restore an item from Trash. |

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
