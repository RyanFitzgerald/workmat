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
| `npm run test:tray` | Closing the window, the tray menu, and quitting |
| `npm run test:questions` | Questions, answers, comments, and hand-off between two agents |
| `npm run test:video` | Playback, exact frames, frame comments, and unsupported files |
| `npm run test:settings` | Agent access, backups, and library moves |
| `npm run test:upgrade` | Conversion of an older library and the wait for agents |
| `npm run test:library` | Export, project sizes, Trash, restoration, permanent deletion, and version pins |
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

## Publish a release

The [release workflow](../.github/workflows/release.yml) builds the macOS app. It does not publish Windows builds.

1. Set the version in `package.json` and add a section for it to `CHANGELOG.md`.
2. Commit to `main` and run `npm run release` on a Mac with the GitHub CLI signed in.

The script pushes `main` and a matching `vX.Y.Z` tag. The tag starts the workflow, which runs the checks, signs and notarizes the app, and publishes a GitHub release. The script then downloads the public disk image and checks its version, signature, and notarization. Run `npm run release -- --check` to repeat only that last part. Installed copies find the release within about four hours.

- **The workflow fails before it publishes** — Read the log with `gh run view --log-failed`. For a temporary fault, run `gh run rerun <run> --failed`, then the check. For a code fix, use a new version.
- **A public release is defective** — Publish a fix with a higher version. The updater does not install older versions. To stop new downloads of the defective version in the meantime, delete its release with `gh release delete`. Keep the tag.

The workflow needs these repository secrets:

| Secret | Value |
| --- | --- |
| `CSC_LINK` | Developer ID Application certificate and private key, as a base64 `.p12` file |
| `CSC_KEY_PASSWORD` | Password of the `.p12` file |
| `APPLE_API_KEY_P8` | Contents of an App Store Connect team key (`.p8`) |
| `APPLE_API_KEY_ID` | ID of that key |
| `APPLE_API_ISSUER` | Issuer ID from the same page |

The Developer ID certificate expires on January 23, 2028. Before then, create a new one for the same team and replace `CSC_LINK` and `CSC_KEY_PASSWORD`. Released apps keep working.

Do not change `appId` or the signing team. Installed copies reject an update with a different identity.

## Before distributing binaries

- Check the installer, launch, update, and removal on each target operating system. Check that existing libraries still open.
- Test managed connections with macOS Keychain and Windows DPAPI. The automated desktop tests use an in-memory credential store in a temporary profile.
- Run `npm audit` and review dependency licenses. Check [asset notices](../THIRD_PARTY_NOTICES.md) and distribution rights for branding and examples.
- Sign release builds and notarize the macOS app. Keep private keys outside the repository. Verify the signatures and download checksums before you distribute the packages.
