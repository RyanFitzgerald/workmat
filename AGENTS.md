# Instructions for agents

Read [CONTRIBUTING.md](CONTRIBUTING.md) before you change code. `npm run verify` runs every check.

## Release

Release only when the maintainer asks. A release is public, and installed Mac apps update to it automatically.

1. Commit the finished changes to `main`. This project does not use pull requests for the maintainer's own work.
2. Run `npm run verify`.
3. Run `npm version patch --no-git-tag-version`. Add a section for the new version at the top of `CHANGELOG.md`. Write it for users, because it becomes the release notes. Commit both as `vX.Y.Z`.
4. Run `npm run release` on a Mac. It pushes `main` and the tag, waits for the release workflow, and checks the public download. Allow about 20 minutes and run it in the background.

Report success only after the script prints that the version is live. [Publish a release](docs/VERIFICATION.md#publish-a-release) covers the secrets, failures, and withdrawing a release.

- Do not change `appId` or the signing team in `package.json`. Installed apps would reject every later update.
- Do not rename the files in a release. The website and the updater use those names.
- Do not move or reuse a tag after its release is public.
- Do not print, commit, or copy signing files or secrets.
- Do not publish Windows builds until the Windows job in `desktop.yml` passes.
