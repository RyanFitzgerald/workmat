# Changelog

## 0.1.11

- On Mac, select the arrow at the bottom right of the **Settings** sidebar to check for updates. If an update is available, select **Download**. You can see the download progress and select **Restart** when you are ready. Workmat still downloads updates automatically in the background.
- The Mac installer has a new mountain background and a clearer arrow. Drag Workmat to the Applications folder to install it.

## 0.1.10

- Workmat for Mac updates itself. It downloads a new version in the background and tells you when it is ready. Restart then, or it installs the next time Workmat quits. Select **File → Check for Updates…** to check sooner. Install this version from the download once to start receiving updates.

## 0.1.9

- **Plugins** add actions to Workmat. Open **Plugins** beside Comments to turn one on, run it on the selected frame and see the result. Agents can run the same actions with `plugin_call`.
- Two plugins are included, both off. **Screen sizes** copies a page at 390, 768, 1024 and 1440 px. **Ready to ship** checks contrast, alt text, overflow and placeholder copy, and marks each problem on the page. It can run each time the page changes.
- Ask your agent to make a plugin. It tests the plugin on a copy of your project. Nothing runs for real until you turn it on, and each update waits for your approval. A plugin is one `.js` file that you can share.
- `inspect` accepts `text: true` to list each visible element that has its own text, with the box around the words.

## 0.1.8

- Canvases can show video. Play, scrub, or step through it with the arrow keys. Agents add H.264 MP4 or MOV files and WebM files up to 64 MiB.
- Comments on a video belong to a frame. Press **C** to pause, then click or drag over an area. Select the comment later to return to that frame. Agents get the time and an image of the frame.
- Agents can copy videos, images and fonts into the local inbox and pass `file` to `asset_put` instead of base64.

## 0.1.7

- Agents can connect on Windows. The `workmat` command no longer passes MCP messages through Electron, which cannot read them there. Open Workmat once after you update to refresh the command.

## 0.1.6

- The sidebar shows the 7 latest projects and design systems. Select **Load more** to see the rest. The open item always stays in the list.
- Codex can use every Workmat tool. It hid `scene_read`, `scene_apply`, `render`, `comment_write`, `preview_interact`, `view_set` and `project_export` because it could not read their schemas.
- `workmat mcp --stdio` no longer crashes on macOS in an agent's sandboxed shell. It reports an error if the sandbox blocks Workmat.

## 0.1.5

- Canvases with many frames load faster. Workmat renders frame previews in parallel and reuses a frame's page across tiles and zoom levels.
- **Copy ID** and **Copy link** in the project and design system menus copy an ID or `workmat://` link to give an agent.

## 0.1.4

- Frame names and dimensions shrink with the canvas when you zoom out. Workmat hides the label if there is too little space above the frame for both the label and the canvas text.

## 0.1.3

- `workmat_link` also returns a `web` link on `http://127.0.0.1:47392`. Terminals and chat apps that do not open `workmat://` links make it clickable. It opens the app only for a link the user opened.
- The `workmat` command answers `--help` and unknown arguments itself. Agents that tried it in a sandboxed shell no longer crash the app.

## 0.1.2

- Component approval covers the script and its exports. Changes to styles, tokens, the README or the version no longer need a new approval.
- Design systems accept transparent colours (`#RRGGBBAA`) and a `gradient` token group.
- Text on the canvas no longer shows a name tag that covered the item above it.
- Workmat and its MCP server report the version from `package.json`.

## 0.1.0

Initial source release for macOS on Apple silicon and Windows x64.

- View HTML pages, text, images, and slide decks on one canvas. Pan, zoom, and interact with HTML controls.
- Connect local MCP clients. Limit each client to specific projects, design systems, and actions.
- Review revisions and leave a comment on a point or area. Agents can read the comment and resolve it after a change.
- Share design tokens, fonts, artwork, and components across projects. Pin a version to keep past revisions consistent.
- Export editable projects, design systems, PNG images, and slide PDFs.
- Select a library folder, back up the database, and restore projects and design systems from Trash.
