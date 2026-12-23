# Verification and packaging

Start with a fresh [checkout](../README.md#get-the-source-files). Run the following commands in a desktop session. The tests open and close app windows. Let them finish before you use those windows.

```sh
npm ci
npm run verify
npm run schemas
git diff --exit-code
```

The [desktop workflow](../.github/workflows/desktop.yml) runs these checks on macOS and Windows. It also checks for unexpected files and runs the integration tests against packaged executables. It has read-only repository access and does not publish builds.

## Focused checks

| Command | Coverage |
| --- | --- |
| `npm test` | Core operations, authorization, storage recovery, formats, and client configuration |
| `npm run test:mcp` | Two clients, rendering, review, exchange, and revocation |
| `npm run test:protocol` | Protocol versions, stdio, HTTP, and tool discovery by permission |
| `npm run test:connections` | Client setup, command launch, key rotation, and removal |
| `npm run test:desktop` | Themes, interaction, comments, revision comparison, and slides |
| `npm run test:video` | Playback, exact frames, frame comments, and unsupported files |
| `npm run test:settings` | Agent access, backups, and library moves |
| `npm run test:library` | Export, Trash, restoration, and version pins |
| `npm run test:components` | All 16 starter controls, script approval, keyboard use, and properties |
| `npm run test:plugins` | Included plugins, review and updates, sandbox limits, marks, automatic checks, and sharing |
| `npm run test:clients` | Optional discovery check with installed Codex and Claude Code clients |
| `npm run test:benchmark` | Canvas timing, memory samples, and render checks |

The full suite also imports both [example projects](../examples/) and switches between them. Use `WORKMAT_EXTENDED=1` for a longer benchmark. Record the platform, display scale, and run count when you share results. Animation callback intervals do not measure GPU presentation time.

## Local packages

| Platform | Command | Output in `release/` |
| --- | --- | --- |
| macOS, Apple silicon | `npm run package:mac:local` | Ad hoc signed app, DMG, and ZIP |
| Windows, x64 | `npm run package:windows` | App folder, NSIS installer, and ZIP |

Use Go 1.26 for the Windows launcher. For a packaged test, set `WORKMAT_BINARY` to the absolute path of the app executable and run `npm run verify`. The [workflow](../.github/workflows/desktop.yml) shows both paths.

## Before distributing binaries

- Check the installer, launch, update, and removal on each target operating system. Check that existing libraries still open.
- Test managed connections with macOS Keychain and Windows DPAPI. The automated desktop tests use an in-memory credential store in a temporary profile.
- Run `npm audit` and review dependency licenses. Check [asset notices](../THIRD_PARTY_NOTICES.md) and distribution rights for branding and examples.
- Sign release builds and notarize the macOS app. Keep private keys outside the repository. Verify the signatures and download checksums before you distribute the packages.
