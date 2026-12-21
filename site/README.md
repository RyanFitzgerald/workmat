# Workmat website

The Astro site is an npm workspace. Run the commands below from the repository root. Use Node.js 24.14 or later.

## Local development

```sh
npm ci --workspace site
npm run site:dev
```

Use `npm ci` instead if you also work on the desktop app. The site reads the app version history from [CHANGELOG.md](../CHANGELOG.md). It also uses the photos, fonts, logos, licenses, and screenshots in the repository.

## Downloads

Copy [the example settings](.env.example) to `site/.env` or set these public variables in your hosting service.

| Variable | Target |
| --- | --- |
| `PUBLIC_MACOS_DOWNLOAD_URL` | macOS disk image for Apple silicon |
| `PUBLIC_WINDOWS_DOWNLOAD_URL` | Windows installer for x64 |

Set each variable to the full public HTTPS URL of the installer. Do not include access tokens. The installer links appear in the docs. If a URL is empty, the docs direct users to the source setup instructions. The main page links to GitHub. Rebuild the site after you change a URL.

## Static build

```sh
npm run site:build
npm run site:preview
```

Use the repository root as the build directory. Publish only `site/dist` at the root of the domain. No server process is necessary after the build.

The site declares `cookie` directly because the Astro renderer needs version 2. The desktop SDK uses an older version at the repository root.
