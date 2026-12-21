# Workmat assets and notices

The [source license](LICENSE) applies to Workmat code. The following assets and dependencies have separate terms.

## Workmat identity

The Workmat name, wordmark, and symbol identify this project. The source license does not grant trademark rights. Keep the original proportions when you refer to the project. Use your own branding for an independent product. Do not imply that an unofficial build is an official release.

## Bundled assets

| Asset | Terms and credits |
| --- | --- |
| Inter | [Inter Project Authors, SIL Open Font License 1.1](resources/licenses/inter.txt) |
| DM Mono | [DM Mono Project Authors, SIL Open Font License 1.1](resources/licenses/dm-mono.txt) |
| Phosphor Icons | [Phosphor Icons, MIT](resources/licenses/core.txt) |
| Example photography | [Photo sources](resources/licenses/photos.md) and [Unsplash License](https://unsplash.com/license) |
| fflate | [Arjun Barrett, MIT](resources/licenses/fflate.txt) |

Keep the applicable notices with copies of these assets. Example archives can include images, fonts, and icons. Check the terms before you use them in a different project.

## Desktop software

The [lockfile](package-lock.json) lists the exact dependency versions. Each build collects the license files for the npm packages in the main, preload, and renderer bundles in `dist/DEPENDENCY-LICENSES.txt`. The desktop package includes that file and the notices in [resources/licenses](resources/licenses/).

Electron and Chromium include additional notices with the runtime. Keep the runtime notices when you redistribute a build. The Windows launcher uses the [Go standard library](resources/licenses/go.txt).
