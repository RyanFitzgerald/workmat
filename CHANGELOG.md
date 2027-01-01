# Changelog

## 0.2.5

- **Connect Antigravity directly from Agent access.** Select **Antigravity** in **Settings → Agent access → New connection** to add Workmat to `~/.gemini/config/mcp_config.json` with protected key storage, key rotation and revocation. Antigravity also reads the Workmat skill installed under **Codex and other agents**.

## 0.2.4

- **Your library takes much less space.** Workmat now compresses every saved revision. In our test, a 248 MB database became 10 MB. Nothing is removed, and you and your agents still get the full HTML of every revision.
- **The first start after this update converts your library.** It takes a few seconds, or longer for a large library. Workmat saves a backup of the database first and deletes that backup after 14 days, so the space becomes free then. If the conversion cannot finish, for example on a full disk, Workmat opens as before and tries again at the next start.
- Workmat 0.2.3 and earlier cannot open a converted library. Exported `.workmat` files work in both.
- **See which projects use the most space.** **Settings → Storage** lists each project with its size, last change and number of revisions. Sort by size or by age, and select a project to open it.
- **Delete projects permanently.** Projects in Trash still use disk space. Select **Delete permanently** in **Settings → Storage** to free it. Agents can move a project to Trash, but only you can delete it permanently.

## 0.2.3

- **Workmat links no longer open to a blank canvas.** A link to the project you already had open, or to your last project when Workmat was starting, could clear the canvas until you switched to another project and back. Selecting a waiting question in the menu bar had the same problem.

## 0.2.2

- **Faster canvas loading and smoother panning.** Image frames now render directly instead of through offscreen captures, HTML tiles stream as binary WebP with async decoding and automatic cancellation when you pan away, and zooming keeps the previous resolution visible so frames no longer flash white.
- **Smoother 120Hz pan and zoom.** Moving around the canvas now stays on the GPU without repainting the dot grid or recalculating styles on every frame.
- **Lower memory usage.** Workmat shares a single compact preview worker pool that scales back down when idle, trims old disk preview caches automatically, and caches immutable project revisions in memory.
- **Faster startup and live agent updates.** Opening Workmat loads the initial workspace in one step with a smaller, minified main bundle and lazy PDF export, while live edits from agents update the active canvas without reloading the whole library.
- **Faster exports and database operations.** Slide deck PDFs and canvas composites render frames in parallel, and SQLite queries avoid scanning full revision payloads when listing projects and design systems.

## 0.2.1

- **Close the window and Workmat keeps running**, so your agents can still use it. Select the Workmat icon in the menu bar to open it again, see how many agents are connected, or restart to update. Select **Quit completely** there, or press **⌘Q**, to stop Workmat and disconnect your agents.
- **Agents can ask you to choose.** Ask for a few options, and your agent places them side by side and asks its question in Workmat. Select a version, add a reason, and select **Send answer**. You can also select **None of these** or **You decide**. The agent then finishes the version you chose. Earlier revisions keep the others.
- Agents are told to decide small things themselves. They ask when you request options, or when versions lead to different results and your brief does not settle it. Each project has one open question at a time.
- Workmat saves your answer. If the agent has stopped, tell it to continue, or give the project to another agent. A dot in the sidebar and a count in the menu bar show questions that wait for you.
- Agents see how many comments are open when they read a project.
- The **Review comments** permission is now **Review comments and ask questions**. Connections that already have it can ask questions. To stop that, select **Revoke connection** in **Settings → Agent access** and connect the agent again without this permission.
- Restart your agents after you update so that they find the new tools. If you installed the Workmat skill, select **Replace…** beside it in **Settings → Agent access**.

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
