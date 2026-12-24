# Workmat website

The Astro site is an npm workspace. Run the commands below from the repository root. Use Node.js 24.14 or later.

## Local development

```sh
npm ci --workspace site
npm run site:dev
```

Use `npm ci` instead if you also work on the desktop app. The site reads the app version history from [CHANGELOG.md](../CHANGELOG.md). It also uses the photos, fonts, logos, licenses, and screenshots in the repository.

## Site settings

Copy [the example settings](.env.example) to `site/.env` or set these public variables in your hosting service.

| Variable | Target |
| --- | --- |
| `PUBLIC_SITE_URL` | Public HTTPS address of the site for social previews |
| `PUBLIC_MACOS_DOWNLOAD_URL` | macOS disk image for Apple silicon |
| `PUBLIC_WINDOWS_DOWNLOAD_URL` | Windows installer for x64 |

All pages use the same [share image](src/assets/workmat-share.png). The build uses `https://workmat.dev` for page and image URLs by default. Set `PUBLIC_SITE_URL` only if you publish the site on a different domain.

Set each download variable to the full public HTTPS URL of the installer. Do not include access tokens. The guide shows a download link for each configured URL, and the main page shows a button for macOS. After the first release, set the macOS URL to `https://github.com/RyanFitzgerald/workmat/releases/latest/download/Workmat-arm64.dmg`. It always serves the latest release. It also explains how to build a local installer and how to run from source for development. Without a macOS URL, the main page button links to GitHub. Rebuild the site after you change a URL.

## Static build

```sh
npm run site:build
npm run site:preview
```

Use the repository root as the build directory. Publish only `site/dist` at the root of the domain. No server process is necessary after the build.

The site declares `cookie` directly because the Astro renderer needs version 2. The desktop SDK uses an older version at the repository root.
