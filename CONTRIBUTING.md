# Contributing to Workmat

[Get the source files](README.md#get-the-source-files) and [run Workmat from source](README.md#run-from-source). Use a desktop session for the Electron tests. You can run the main test suite without a connected agent, API key, or signing certificate.

## Make a change

1. Fork the repository and create a branch from `main`. Keep each pull request focused on one change.
2. Reproduce the problem with a sample project. Add a test for the behavior you expect.
3. Run `npm run verify`. If you change a tool or a file format, run `npm run schemas` and include the updated schemas.
4. Explain what changed and how you tested it. For interface changes, include light and dark screenshots with sample data.

To report a bug, include the app version, operating system, and steps to reproduce it. Remove personal data and connection details. Follow the [private reporting instructions](SECURITY.md#report-a-vulnerability) for security issues.

## Keep development separate

By default, a source build uses the same library as the installed app. To try a change with a separate library, quit Workmat and start a development profile from the repository root.

On macOS, use a terminal.

```sh
WORKMAT_PROFILE="$PWD/.workmat-dev" npm start
```

On Windows, use PowerShell.

```powershell
$env:WORKMAT_PROFILE = Join-Path $PWD ".workmat-dev"
npm start
Remove-Item Env:WORKMAT_PROFILE
```

The tests create temporary profiles. Screenshots and benchmark output go to `test-results/`. Review each screenshot before you copy it into the documentation. Do not commit a profile, an agent configuration, or real project data.

## Source map

| Directory | Contents |
| --- | --- |
| [src/core](src/core/) | Tool definitions, access checks, SQLite storage, geometry, and file formats |
| [src/desktop](src/desktop/) | Electron lifecycle, MCP transports, client setup, and preview isolation |
| [src/renderer](src/renderer/) | Canvas, review controls, design systems, and settings |
| [src/launcher](src/launcher/) | Native Windows command |
| [resources](resources/) | Artwork, fonts, sample sources, design systems, and licenses |
| [scripts](scripts/) | Build, launcher, examples, and schema generation |
| [tests](tests/) | Unit, desktop, MCP, import, and performance tests |

## Development checks

- Use the same commands for the desktop app and MCP. Check access before you read or change data. Test one allowed case and one denied case for each new permission.
- Treat project HTML, comments, and design system files as untrusted input. Keep device settings and code approval under local user control.
- Keep the [example archives](examples/) for compatibility tests. The fixture and starter scripts replace these files. Run them only when you intend to update the reference files.
- Keep the bytes of published sample systems stable. A change to a font, license, token file, or README can change a version's digest.
- Format TypeScript and JavaScript with `npm run format`. Use `gofmt` for the Windows launcher.
- The project [npm settings](.npmrc) disable automatic peer installation. Declare any required peer packages directly. Test both packaging targets after you update the build tools.

See [Verification](docs/VERIFICATION.md) for individual tests and local packages. Contributions follow the [MIT License](LICENSE). Include the source and license for any third-party material you add.
