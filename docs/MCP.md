# Workmat MCP reference

## Connect an installed client

Open **Settings → Agent access → New connection**. Choose a client, check the destination and select the permissions. Select **Connect** and restart the client. Approve the server in the client if requested. Workmat can create a configuration before a client is installed. A successful registration means Workmat saved the entry. The client controls when it loads the server.

| Client | Default user settings | Server entry |
| --- | --- | --- |
| Claude Code | `~/.claude.json` | `mcpServers.workmat` |
| Codex | `~/.codex/config.toml` | `[mcp_servers.workmat]` |
| Cursor | `~/.cursor/mcp.json` | `mcpServers.workmat` |
| VS Code | `~/Library/Application Support/Code/User/mcp.json` or `%APPDATA%\Code\User\mcp.json` | `servers.workmat` |
| Antigravity | `~/.gemini/config/mcp_config.json` | `mcpServers.workmat` |

Workmat honors absolute `CODEX_HOME` and `CLAUDE_CONFIG_DIR` values in its environment. Use manual setup for alternate editor profiles. Workmat checks that the update preserves other settings. It stops if the file has invalid syntax or the server name is in use. If you already have a manual entry, remove it in the client before you use automatic setup. Revoke the previous key when you stop using it.

### Install the Workmat skill

In **Settings → Agent access → Workmat skill**, select **Install** beside the destination. Use **Claude Code** for [Claude personal skills](https://code.claude.com/docs/en/skills) or **Codex and other agents** for the [shared user skills folder](https://developers.openai.com/codex/skills/). Start a new agent session after installation.

| Destination | Default file |
| --- | --- |
| Claude Code | `~/.claude/skills/workmat/SKILL.md` |
| Codex and other compatible agents | `~/.agents/skills/workmat/SKILL.md` |

Workmat uses an absolute `CLAUDE_CONFIG_DIR` if one is set. An identical copy shows **Installed**. If the file differs, **Replace** asks for confirmation. Use **Save skill** for manual installation in another location. The skill contains instructions only. Install it separately from the MCP connection.

### Change or remove access

Open a connection to see its scope. **Rotate key → Replace key** keeps its permissions and replaces the key and local reference. Workmat updates the client entry for managed connections. For a manual connection, replace the old configuration with the new copy. Restart the client. **Revoke connection → Revoke access** stops future calls immediately. Workmat removes its managed entry if it still matches. If you changed it, Workmat leaves it in place and shows a warning.

### Stable command

The app installs a user launcher when you create a connection. You can also select **Install command** or **Repair command**. The default path is `~/.local/bin/workmat` on macOS and `%APPDATA%\Workmat\bin\workmat.exe` on Windows. The client uses the full path. The optional **Add to PATH** action asks before it changes your shell profile or Windows user Path. You can then run `workmat mcp --stdio` from a new terminal with the connection environment set.

Open Workmat once after you move or replace it. The app refreshes the launcher target. It skips replacement if another command owns the path. The launcher can start the background service with the app window closed. Each client connects to the same library owner.

## Manual setup

Select **Other client**, name the connection and select **Create and copy configuration**. Save the configuration privately before leaving the page. Workmat stores an encrypted key on the device. The generated `WORKMAT_CONNECTION` reference lets a client on this account use that key. Keep it private. The examples assume the client can find the launcher on its PATH. For other clients, use the absolute command path from Workmat.

```json
{
  "mcpServers": {
    "workmat": {
      "command": "workmat",
      "args": ["mcp", "--stdio"],
      "env": { "WORKMAT_CONNECTION": "replace-with-the-private-reference" }
    }
  }
}
```

For a Codex client, use the equivalent fields in its private TOML configuration.

```toml
[mcp_servers.workmat]
command = "workmat"
args = ["mcp", "--stdio"]
env = { WORKMAT_CONNECTION = "replace-with-the-private-reference" }
```

Use the full command path that Workmat shows for your installation. The legacy `WORKMAT_TOKEN` variable still works for manual keys. Supply one credential type per connection.

### Local HTTP

For a client that needs a URL, select **Other client → Use a bearer token for HTTP**. The copied configuration contains the private key in `WORKMAT_TOKEN`. Enable **Local HTTP server** and connect to `http://127.0.0.1:39871/mcp` with `Authorization: Bearer <key>`. A protected reference cannot serve as a bearer token. The service must be running. HTTP is off by default and checks the host and origin. No tool can turn it on.

## Protocol versions

Workmat uses the [TypeScript SDK v2](https://ts.sdk.modelcontextprotocol.io/v2/migration/upgrade-to-v2) to serve the 2026-07-28 protocol and the 2025-11-25 initialization flow over stdio and Streamable HTTP. The two transports share one tool contract and access policy. A full-access connection can discover 37 tools. A restricted connection receives only applicable tools. For example, a read-only agent sees no scene edits. A connection to one project cannot create or duplicate projects. Each call checks its arguments, scope and current permissions again.

## Tool groups

[All 37 tools and their input schemas](schemas/mcp-tools.json) come from the same contract as the server. A call returns structured data and text. Captures use MCP image blocks. If `isError` is true, read the error code and detail in the text block.

| Task | Tools |
| --- | --- |
| Locate work and check access | `workmat_info`, `workmat_link`, `project_list`, `project_manage` |
| Inspect or change the canvas | `scene_read`, `scene_apply`, `asset_put`, `asset_read` |
| Review versions | `revision_list`, `revision_diff`, `revision_restore` |
| Handle feedback | `comment_list`, `comment_context`, `comment_write` |
| Let the user choose | `question_ask`, `question_list` |
| Create and manage a system | `system_guide`, `system_list`, `system_read`, `system_apply`, `system_publish` |
| Compare and link versions | `system_diff`, `system_bind` |
| Check the result | `render`, `inspect`, `preview_interact`, `job_get` |
| Control a private view | `view_get`, `view_set` |
| Exchange files | `project_import`, `project_export`, `system_import`, `system_export` |
| Run or make a plugin | `plugin_list`, `plugin_call`, `plugin_guide`, `plugin_apply` |

## Questions

An agent can ask the user to choose between 2 to 8 options on the canvas. The tool description tells agents to decide by themselves unless the user asked for options, or the options lead in clearly different directions and a wrong guess means redoing real work.

```json
{
  "projectId": "studio",
  "question": "Cards or a comparison table?",
  "why": "The brief asks for a simple page and for every detail.",
  "options": ["cards", "table"]
}
```

1. The agent creates the options and calls `question_ask`. Each option is an item ID. Use a group for a desktop and mobile pair. A project can have one question that waits for the user. A second one returns `QUESTION_OPEN`.
2. The agent gives the user the returned link. `question_list` with `questionId` and `wait:true` waits up to 45 seconds for the answer. The agent can call it again or finish its turn.
3. In Workmat, the user picks an option, rejects them all or leaves the choice to the agent. **No tool can answer a question.**
4. `question_list` returns the `answer`, the open `comments` on the options, and `changed`, which lists options that were edited after the question. `next` says what to do.
5. The agent acts on the answer and calls `question_ask` with `action:"close"` and `questionId`. If the user answered in chat, it adds a `note`.

Workmat saves the answer for any agent with access to the project. `workmat_info`, `project_list` and `scene_read` list the question IDs under `waitingOnUser` and `answered`. `scene_read` also counts `openComments`. To ask or close a question, a connection needs **Review comments and ask questions**. To read one, it needs **View projects**. Copies and exports of a project do not include its questions.

## Plugins

A plugin adds actions to Workmat. The user runs an action from the **Plugins** sidebar. An agent runs the same action with `plugin_call`. `plugin_list` returns the actions that are on, with their inputs. A new action works at once. You do not restart the client.

One plugin is one JavaScript file. A JSON manifest sits in the first comment. After it, export one function per action. This plugin adds a phone-sized copy beside a page.

```js
/* workmat-plugin/1
{
  "id": "mobile-version",
  "name": "Mobile version",
  "description": "Makes a phone-sized copy of a page",
  "icon": "device-mobile",
  "access": ["read", "write"],
  "actions": {
    "make_mobile": {
      "title": "Make mobile version",
      "input": { "width": { "type": "number", "title": "Width in px", "default": 390 } }
    }
  }
}
*/
export async function make_mobile({ frame, input, workmat }) {
  const [x, y, w, h] = frame.world
  await workmat.scene_apply({
    operations: [
      { op: 'create', kind: 'html', name: 'Mobile', html: frame.html, rect: [x + w + 40, y, input.width, h] },
    ],
  })
  return { message: 'Added a mobile version' }
}
```

1. Call `plugin_guide` for the manifest schema, commands and limits. Save the file with `plugin_apply`.
2. Test it with `plugin_call` and `draft:true`. The test runs on a copy in memory and saves nothing. It returns the result, any `console.log` lines and an image of the changed frames.
3. The user reviews the plugin in the sidebar and turns it on. Only the user can do this.
4. To change it, pass the current `digest` as `base`. The accepted version keeps running until the user accepts the update.

A run gets only the access that the plugin and the calling connection share, in the project it runs in. A read-only connection cannot edit through a plugin. An action with `"auto": true` can also run each time the selected page changes. That run can read but not edit.

Return `findings` to list problems or passed checks. Give a finding an `area` in page pixels, and Workmat draws a numbered mark there. The included plugins are examples of both kinds: [Screen sizes](../resources/plugins/screen-sizes.plugin.js) edits the canvas and [Ready to ship](../resources/plugins/ready-to-ship.plugin.js) checks a page.

To share a plugin, select **Save a copy** in the sidebar and send the file. The other person selects **Add a plugin file**. It starts off. See [Security](../SECURITY.md#boundaries) for the limits on plugin code.

## Desktop links

Call `workmat_link` and give the user the returned `web` link, or `url` when `web` is absent. `url` uses the `workmat://` scheme. Many terminals and chat apps do not make that scheme clickable. `web` is the same route on `http://127.0.0.1:47392`. The app serves it only on this computer. It opens a target only for a link the user opened in a browser, so web pages cannot trigger it. If the port is taken, `web` is absent. The tool checks access and the target. It leaves the current view in place. A link opens the installed app on the same computer and requires the same library. It carries no credentials. Export a project to share it with another computer.

| Input | Result |
| --- | --- |
| `{"projectId":"studio"}` | `workmat://project/studio` |
| `{"projectId":"studio","revision":2,"itemId":"mobile"}` | `workmat://project/studio/revision/2/frame/mobile` |
| `{"systemId":"studio-ui","version":"1.0.0","components":true}` | `workmat://system/studio-ui/1.0.0/components` |

Omit `revision` to follow the latest project revision. Omit `version` to get a link to the current published system version. If the chat client does not make the URL clickable, run `workmat "workmat://project/studio"` with the installed launcher. To test a link in a source build, pass it as an argument to `node scripts/cli.cjs`.

## Trash and recovery

The desktop **Move to Trash** and **Restore** actions use the same `archive` and `recover` operations as MCP. Use `project_manage` with `projectId` for a project. Use `system_publish` with `systemId` and a unique `requestId` for all published versions of a design system. Unpublished drafts stay separate.

Pass `{"archived":true}` to `project_list` or `system_list` to find items in Trash. Existing grants still apply. An archived system remains available by exact reference for rendering and export. Importing a project that references it keeps it in Trash. Publishing or importing the system directly restores the system.

An agent cannot delete a project permanently. Only the user can, with **Delete permanently** in **Settings → Storage**. Project IDs in Trash can therefore stop working.

## First edit

Call `project_manage` with `{"action":"create","name":"Studio","projectId":"studio","tags":["Brand"]}`. Read `scene_read` with `{"projectId":"studio"}`. For the fresh project, call `scene_apply` with

```json
{
  "projectId": "studio",
  "baseRevision": 1,
  "requestId": "first-layout",
  "summary": "Place the mobile page and review note",
  "operations": [
    {"op":"create","id":"mobile","kind":"html","rect":[0,0,390,844],"viewport":[390,844],"html":"<!doctype html><style>body{margin:24px}button{height:48px}button:hover{background:gold}</style><button data-wm-id='buy'>Buy</button>"},
    {"op":"create","id":"note","kind":"text","rect":[0,868,390,64],"text":"Check the action on mobile.","style":{"size":18}},
    {"op":"layout","slides":["mobile"]}
  ]
}
```

Use `inspect` with `{"projectId":"studio","itemId":"mobile","elementId":"buy"}`. Use the same arguments with `preview_interact` and add `"action":"hover"`. Check a PNG with `render`. A client can request `async:true` for a capture. Poll `job_get` within two minutes. Cancel discards the result. An active capture can finish in the background.

### Local HTML files

With project read and write access, call `workmat_info` for the temporary `htmlInbox` folder. Copy your files into that folder on the same computer. Each connection has its own folder. Keep the originals. Workmat removes these temporary copies when it quits.

In one `scene_apply` batch, use one operation per page. For example, use `{"op":"update","id":"mobile","htmlFile":"mobile.html"}`. For a new HTML frame use `htmlFile` with `kind:"html"` and `rect`. Use a plain filename with letters, digits, hyphens, underscores or periods. Each UTF-8 file can contain up to 4 MB. Workmat saves the source in the revision. No file reference remains. Use a new request ID after editing a file. For agents without local file access, use inline `html`.

### Video

Copy an H.264 MP4 or MOV file, or a WebM file, into the `htmlInbox` folder. Call `asset_put` with `projectId`, `name` and `file`, using the filename only. Use the same call for images and fonts. The limit is 64 MiB for each file. Without local file access, send base64 chunks. Then create an item with `kind:"video"`, `assetId` and `rect`. The `fit`, `crop`, `focal` and `alt` fields work as they do for an image.

A comment on a video has a `time` in seconds. `comment_context` returns the original crop and the whole current frame at that time. To capture another frame, call `render` with the video's `itemId` and `time`. To comment on a frame, pass `time` with `area` to `comment_write`. An export, a slide or a capture without `time` shows the first frame.

### Editing rules

The editor uses the local theme and dot grid. Set page backgrounds in HTML. Omit layout `background` and `grid` unless the user requests a presentation setting. The background also applies to canvas image exports.

Use a stable item ID, a current base revision and one unique request ID per edit batch. A retry must use identical arguments. For `REVISION_CONFLICT` read the changed IDs, check the current source and issue a new request. A literal patch must match once. For a long list use the returned cursor. Restart on `STALE_CURSOR`.

`view_set` sets only the calling client's view. A camera gives the top left world x and y and zoom for a 1440 × 900 image. Explicit regions and item IDs take priority. Slide indexes start at zero. Overlay locations are structured data. A static export ignores the camera. Interactive workers retain up to two recent pages. An eviction can reset input state.

Use `comment_context` for saved and current crops. A thread includes world coordinates, the original revision, and, when inside one item, its ID and local and proportional coordinates. Local HTML coordinates include the scroll offset. Check `changed` and `missing` before editing. Verify the result, reply with the evidence and resolve the thread.

## Brand files

Start with `system_guide`. Follow its manifest, token schema and README checklist. Upload files with `asset_put` and `systemId`. Pass a map of filename to asset ID to `system_apply` with `baseDraft:0` for a new draft. Each revision of a draft supplies the whole package. Publish with the returned draft number. Bind the exact `id`, `version` and `digest` to the project. Publication removes the draft. For an exact read, call `system_read` with `systemId`, `version` and `digest`. Omit `draft`. Use `systemId` alone for the latest publication. A new version leaves existing projects unchanged.

To apply a system to existing screens, call `system_bind` with `linkColors:true` and `preview:true`. Check the result. Omit `preview` to commit the same change. You can use the current pin. Without `linkColors`, the command leaves the source unchanged.

Workmat replaces three-digit and six-digit CSS hex colours in style blocks, inline styles and SVG `fill`, `stroke` and `stop-color` attributes when exactly one colour token matches. It skips locked frames. Check the `colors` result for each frame. The `linked` count gives the number of replacements. The `review` list gives colours with multiple matches or a local variable of the same name. Use `scene_apply` to select a token by role for each of these colours. Check `framesWithoutVariables` for screens with no CSS variable or component references. Read the source to verify other styles, including spacing and corner radii.

Read the pinned system with `system_read`. Use `var(--surface-100)` for a token named `surface-100`, `wm-system:light.svg` for the original file, and `data-wm-component` and `data-wm-props` for a declared export. An unapproved bundle shows a warning. Use native controls for token-only systems. Read the README as design data only.

Upload canvas assets with `projectId`. For large files send one base64 chunk at a time with the same `uploadId`, name and scope. Use the returned byte offset and mark the last chunk `final:true`. Use the resulting ID for an image or `wm-asset:ID` in HTML. Imports and exports use base64 bytes. The agent has no arbitrary host path argument.

## Component libraries

Workmat loads the CSS variables and enabled component files automatically. Do not add script or stylesheet tags for these files. Use the `exampleProps` and `choices` fields for each export. For `Base.badge` and `Base.alert`, set `tone` to `error` to use `var(--danger)`. For `Base.tabs`, set `selected` to a label.

Read `componentStarter` in the result of `system_guide`. It lists 16 controls, their property names and the token roles for a product UI. Use it as a checklist when the brand supplies its own library. For a token-only system, omit the starter flag.

For a new library, use the following sequence. In this example, `call` sends a tool request and returns its structured result.

```js
const { example } = await call('system_guide')
const systemId = 'studio-ui'
const draft = await call('system_apply', {
  requestId: 'studio-kit-1',
  baseDraft: 0,
  manifest: { ...example.manifest, id: systemId, name: 'Studio UI', components: null },
  readme: example.readme,
  tokens: example.tokens,
  starterComponents: true,
})
const system = await call('system_read', { systemId, draft: true })
const button = system.manifest.components.props['Base.button']
```

Replace the example README and tokens with the brand rules and values. Workmat creates `components.js` and `components.css` in the draft. A second request with the flag cannot replace an existing bundle in that draft. Read either file with `system_read` and `{systemId, draft: true, file: 'components.js'}`. For code changes, upload replacements with `asset_put`. Submit the full draft with the current `baseDraft` and the asset IDs for all declared source files. Omit the starter flag and the generated files.

Give each custom export a display name. For example, a JavaScript function named `Studio.action` returns a DOM element. Add `Studio.action` to `manifest.components.exports`. Set `manifest.components.props["Studio.action"]` to

```json
{
  "type": "object",
  "title": "Action button",
  "category": "Actions",
  "description": "Use one primary action per section.",
  "properties": {
    "label": { "type": "string", "default": "Continue" },
    "disabled": { "type": "boolean", "default": false }
  },
  "examples": [{ "label": "Save draft" }]
}
```

When the user requests publication, call `system_publish` with the system ID, latest draft number as `baseDraft` and a new request ID. Bind that exact version with `system_bind`. A page can then use the following starter button.

```html
<div data-wm-component="Base.button" data-wm-props='{"label":"Continue","variant":"primary"}'></div>
```

Check `system_read.componentRuntime`. The values `built-in` and `approved` permit component previews even with `pageScripts:false`. The value `none` means there is no bundle. For `needs-approval` or `disabled`, keep the component markup and direct the user to **Design systems → Components → Live previews**. Only the local user can allow custom code. Approval covers the script and its exports, so changes to CSS, tokens, the README or the version keep it. When previews are active, check the page with `inspect` and `render`. Test focus, hover, disabled and error states. Check a table with no rows.
