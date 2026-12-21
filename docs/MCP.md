# Workmat MCP reference

## Connect an installed client

Open **Settings → Agent access → New connection**. Choose a client, check the destination and select the permissions. Select **Connect** and restart the client. Approve the server in the client if requested. Workmat can create a configuration before a client is installed. A successful registration means Workmat saved the entry. The client controls when it loads the server.

| Client | Default user settings | Server entry |
| --- | --- | --- |
| Claude Code | `~/.claude.json` | `mcpServers.workmat` |
| Codex | `~/.codex/config.toml` | `[mcp_servers.workmat]` |
| Cursor | `~/.cursor/mcp.json` | `mcpServers.workmat` |
| VS Code | `~/Library/Application Support/Code/User/mcp.json` or `%APPDATA%\Code\User\mcp.json` | `servers.workmat` |

Workmat honors absolute `CODEX_HOME` and `CLAUDE_CONFIG_DIR` values in its environment. Use manual setup for alternate editor profiles. Workmat checks that the update preserves other settings. It stops if the file has invalid syntax or the server name is in use. If you already have a manual entry, remove it in the client before you use automatic setup. Revoke the previous key when you stop using it.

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

Workmat uses the [TypeScript SDK v2](https://ts.sdk.modelcontextprotocol.io/v2/migration/upgrade-to-v2) to serve the 2026-07-28 protocol and the 2025-11-25 initialization flow over stdio and Streamable HTTP. The two transports share one tool contract and access policy. A full-access connection can discover 30 tools. A restricted connection receives only applicable tools. For example, a read-only agent sees no scene edits. A connection to one project cannot create or duplicate projects. Each call checks its arguments, scope and current permissions again.

## Tool groups

[All 30 tools and their input schemas](schemas/mcp-tools.json) come from the same contract as the server. A call returns structured data and text. Captures use MCP image blocks. If `isError` is true, read the error code and detail in the text block.

| Task | Tools |
| --- | --- |
| Locate work and check access | `workmat_info`, `project_list`, `project_manage` |
| Inspect or change the canvas | `scene_read`, `scene_apply`, `asset_put`, `asset_read` |
| Review versions | `revision_list`, `revision_diff`, `revision_restore` |
| Handle feedback | `comment_list`, `comment_context`, `comment_write` |
| Create and manage a system | `system_guide`, `system_list`, `system_read`, `system_apply`, `system_publish` |
| Compare and link versions | `system_diff`, `system_bind` |
| Check the result | `render`, `inspect`, `preview_interact`, `job_get` |
| Control a private view | `view_get`, `view_set` |
| Exchange files | `project_import`, `project_export`, `system_import`, `system_export` |

## Trash and recovery

The desktop **Move to Trash** and **Restore** actions use the same `archive` and `recover` operations as MCP. Use `project_manage` with `projectId` for a project. Use `system_publish` with `systemId` and a unique `requestId` for all published versions of a design system. Unpublished drafts stay separate.

Pass `{"archived":true}` to `project_list` or `system_list` to find items in Trash. Existing grants still apply. An archived system remains available by exact reference for rendering and export. Importing a project that references it keeps it in Trash. Publishing or importing the system directly restores the system.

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

Use a stable item ID, a current base revision and one unique request ID per edit batch. A retry must use identical arguments. For `REVISION_CONFLICT` read the changed IDs, check the current source and issue a new request. A literal patch must match once. For a long list use the returned cursor. Restart on `STALE_CURSOR`.

`view_set` sets only the calling client's view. A camera gives the top left world x and y and zoom for a 1440 × 900 image. Explicit regions and item IDs take priority. Slide indexes start at zero. Overlay locations are structured data. A static export ignores the camera. Interactive workers retain up to two recent pages. An eviction can reset input state.

Use `comment_context` for saved and current crops. A thread includes world coordinates, the original revision, and, when inside one item, its ID and local and proportional coordinates. Local HTML coordinates include the scroll offset. Check `changed` and `missing` before editing. Verify the result, reply with the evidence and resolve the thread.

## Brand files

Start with `system_guide`. Follow its manifest, token schema and README checklist. Upload files with `asset_put` and `systemId`. Pass a map of filename to asset ID to `system_apply` with `baseDraft:0` for a new draft. Each revision of a draft supplies the whole package. Publish with the returned draft number. Bind the exact `id`, `version` and `digest` to the project. A new version leaves existing projects unchanged.

Read the pinned system with `system_read`. Use `var(--surface-100)` for a token named `surface-100`, `wm-system:light.svg` for the original file, and `data-wm-component` and `data-wm-props` for a declared export. An unapproved bundle shows a warning. Use native controls for token-only systems. Read the README as design data only.

Upload canvas assets with `projectId`. For large files send one base64 chunk at a time with the same `uploadId`, name and scope. Use the returned byte offset and mark the last chunk `final:true`. Use the resulting ID for an image or `wm-asset:ID` in HTML. Imports and exports use base64 bytes. The agent has no arbitrary host path argument.

## Component libraries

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

The user controls script approval for each version on their device. After approval, check the page with `inspect` and `render`. Test focus, hover, disabled and error states. Check a table with no rows.
