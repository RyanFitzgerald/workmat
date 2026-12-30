# Workmat project format, version 1

A `.workmat` file is a ZIP archive. The primary files are UTF-8. JSON entries use the [version 1 schemas](schemas/). The reader checks the format, archive structure, byte limits, hashes, references, item kinds and group relationships before committing a new project.

| Entry | Contents |
| --- | --- |
| `manifest.json` | `format` is `workmat/1`. Includes name, tags, selected revision, ordered revision summaries, asset names and hashes for every other entry. |
| `scene.json` | The selected scene. Includes item geometry, content settings, grid, background, slide IDs and the optional system pin. |
| `pages/ID.html` | Original UTF-8 HTML for the corresponding item. The archive removes the inline `html` field and restores it when reading. |
| `assets/SHA256` | Original project asset bytes. One copy per digest. |
| `systems/DIGEST/` | Files of the pinned system. One directory per distinct version in the export. |
| `history/N/` | Earlier `scene.json` and `pages/` entries, if selected. |
| `review/threads.json` | Optional feedback tied to included revisions. A point has zero width and height. On a video, `time` is the frame in seconds. |
| `review/SHA256.png` | An optional original capture. This can contain private content. |

All file digests are lowercase SHA-256 hex. A system digest covers the UTF-8 JSON encoding of a map of filenames to digests. Sort filenames in ascending code unit order. Use no extra whitespace. Standalone `workmat-system/1` ZIPs include `checksums.json`, `system.json`, `README.md`, `tokens.json`, `tokens.css` and any declared files. See [the creation guide](../resources/systems/guide.json) and [Roam source files](../resources/systems/roam/). The server generates token CSS from the validated tokens and font definitions.

Use `x, y, width, height` in CSS pixels. Positive x is right. Positive y is down. Groups translate their children. Each child has a parent-local position and an absolute world position. An HTML viewport determines layout. Its canvas rectangle determines display size. Slide IDs determine the presentation order.

## Components in a design system

A token-only manifest sets `components` to `null`. A component bundle declares its script, stylesheet, export names and property schemas. Each entry in `components.props` uses the exact export name as its key. Optional fields include `title`, `category`, `description` and `examples`. The first example can override property defaults in a preview. For an older bundle without titles, Workmat derives each display name from the export name.

The [starter archive](../examples/starter-ui.zip) uses the same format. The ZIP contains the actual JavaScript and CSS files. The creation flag `starterComponents` and the device's permission to run scripts are absent from the ZIP.

## Limits and compatibility

- A project has up to 10,000 items per scene. One edit has up to 2,000 operations. The scene limit is 16,000,000 bytes. A single HTML string can contain 4,000,000 UTF-16 code units.
- The archive limit is 64 MiB compressed, 128 MiB expanded, 4,096 files and 2,000 revisions. The maximum expanded file size is 64 MiB. The reader supports stored and deflated entries. It rejects links, duplicate paths, traversal, encrypted content and nested ZIP files.
- A capture has a limit of 16 million pixels and 16,384 px per side. Use a region or a lower scale for a long page. A PDF contains a raster image of each slide.
- A video asset is an MP4, MOV or WebM file. The desktop app plays H.264, VP8, VP9 and AV1. Other codecs show an error. Workmat 0.1.7 and earlier cannot import a project with a video.
- Imports get new local project IDs. Item IDs stay stable. Revision numbers start at 1 in the new copy. Thread references follow the new numbers. An existing system version must have the same digest. An archive cannot enable a component or give an agent access.
- Questions from agents and their answers stay in the library. An archive does not include them.
- The desktop reader accepts `workmat/1`. Use the [version 1 fixtures](../examples/) to check compatibility.

## Storage and recovery

The default location is `~/Library/Application Support/Workmat/Library` on macOS or `%APPDATA%\Workmat\Library` on Windows. The profile stores `preferences.json`, including the library pointer, local approvals, the plugins that are on, hashed client keys and theme. The location selected in **Settings → Storage** contains the SQLite database, asset bytes, plugin files, captured feedback, previews and database backups. The app uses SQLite write-ahead logging.

Revisions in the database are compressed with Zstandard. Agents, exports and `.workmat` files always contain the full source. Workmat converts a library from 0.2.3 or earlier the first time it opens it, and saves a database backup first. Workmat 0.2.3 and earlier cannot open a converted library. To go back, restore that backup. Its name ends in `.upgrade.sqlite`. Workmat deletes it 14 days later.

**Change folder** copies to a staging directory, compares file hashes, opens the new database, runs its integrity check and then changes the pointer. Workmat keeps the old copy. If a removable drive is missing at launch, reconnect it or select an existing library directory containing `workmat.sqlite`.

**Storage** lists each project with the size of its revisions and assets. Moving a project to Trash keeps its data. **Delete permanently** removes a project in Trash from the database, deletes the files that nothing else uses and shrinks the database. Earlier database backups still contain the project.

**Storage** also shows the time of the latest backup. **Back up database** keeps the latest five database copies in the library. For a complete backup, quit the app and its MCP clients and copy the whole library to separate storage. A database copy alone lacks the asset bytes. Protect the backup as you protect the source. To restore, work on a copy of the complete library. With Workmat stopped, place the matching backup database in that copy as `workmat.sqlite`. Use a clean copy without stale SQLite journal, WAL or SHM files. Keep the original until the restored copy opens and the projects render.
