# Security and local data

## Report a vulnerability

Use [GitHub private vulnerability reporting](https://github.com/RyanFitzgerald/workmat/security/advisories/new) if it is available. If the form is unavailable, ask a maintainer for a private contact method. Do not put vulnerability details in a public issue or pull request.

Include the version or commit, operating system, expected behavior, and steps to reproduce the problem with sample data. Remove credentials, local paths, personal data, and client files. Reports for the latest version on `main` are the first priority.

## Safe use

Keep project data and keys on a trusted local account. Review component code before you enable it. Use a disposable library for unfamiliar packages. Keep release signing material and connection keys outside the repository.

## Boundaries

- The main process owns the library. The app exposes a small IPC bridge to its top-level window. It checks the caller. A page has no Workmat preload API or Node integration.
- The preview uses isolated origins, sandboxed frames and restricted browser sessions. It removes page scripts, inline event handlers, child frames and external navigation. A content security policy limits allowed files and executable code. The session denies permissions, external requests and downloads. The preview protocol resolves declared assets by name.
- Ordinary HTML controls and CSS work without page scripts. A system can declare a JavaScript and CSS bundle. Workmat runs its built-in starter files in the sandbox when both file hashes and the entire component manifest match. The user can turn off live previews for that version. Custom bundles require local approval for one digest. Imported approvals are never accepted. The app has trusted interaction handlers for exact built-in examples. Hosted font downloads require a separate local confirmation.
- Standard input and output connections use a per-user socket on macOS or a named pipe on Windows. Calls require a random client key. Optional HTTP accepts authorized requests on IPv4 loopback and checks Host and Origin. Each client has a grant. Only the local user can change grants, component approval, plugins that are on, the HTTP setting, the workspace or the theme.
- Release builds for macOS ask GitHub for a newer version at launch and every four hours. The request contains no library content. The updater checks the file hash and that the new app has the same signing identity before it replaces the old one. Local builds and source runs never check.
- Desktop links select projects, revisions, visible frames or published systems in the current library. They cannot import files, change approvals or run commands.
- Each connection with project read and write access gets a temporary HTML inbox. The caller supplies only a filename. Workmat rejects directories, links and files larger than 4 MB. It removes the temporary folders on normal exit.
- An agent can ask the user to choose between options. No tool can answer. Only the Workmat window can, and an agent that closes a question cannot record a choice for the user.
- An agent can save a plugin, which is a JavaScript file. Saved and imported plugins start off. Only the local user can turn one on, and that covers the exact file by its digest. A new version needs a new approval. Before approval, an agent with edit access can only test its own plugin on an in-memory copy of a project. A test saves nothing.
- Plugin code runs in a Web Worker in its own sandboxed process with a new origin for each run. It has no DOM, Node, Electron or WebRTC. A content security policy and the session block network requests, `eval` and other scripts. Its only channel is a list of Workmat commands. The main process checks each one. A run gets the access that the plugin and its caller share, limited to one project. Automatic runs can only read. A run stops after 45 seconds.
- Render and inspection requests use a fixed set of operations. Captures have pixel and time limits. Test archives for size, hashes and safe names before loading. A digest checks integrity. It does not identify an author.

## Connection keys

Workmat uses the [Electron safeStorage API](https://www.electronjs.org/docs/latest/api/safe-storage) for managed clients and protected manual connections. The service uses macOS Keychain or Windows DPAPI to protect a random key. The user profile holds encrypted key material, a verifier and the hash of the local reference. Client settings contain the local reference. Treat the reference as a credential on this computer. The stdio adapter sends the reference through local IPC. It does not open the key store. Workmat rejects an alternate macOS home directory before it opens the key store. It does not silently fall back to an unprotected key.

Explicit bearer-token connections support HTTP and older clients. Their configuration contains a plain key. The user must choose this option for a new connection. Managed setup does not copy a key to the clipboard. Rotation invalidates old sessions on their next call. Revocation takes effect even if the client file has changed. Already delivered material cannot be withdrawn.

## Residual risks

A local process running with the same account can read unencrypted files, the clipboard or client configuration. A client with read access may send page content, images or feedback to its service provider. Do not put secrets in artboards. An imported README or comment is data and cannot authorize a tool call. A hostile or defective approved bundle or plugin can consume resources. A plugin with edit access can change the project you run it in. Use the revision history to compare or recover earlier work. A plugin that reads a project can return its content to the agent that called it. The desktop preview is not a general web browser.
