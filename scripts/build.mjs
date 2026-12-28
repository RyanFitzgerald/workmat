import { writeNotices } from './notices.mjs'
import { build } from 'esbuild'
import { mkdirSync, readdirSync, copyFileSync, writeFileSync, readFileSync } from 'node:fs'
import { Resvg } from '@resvg/resvg-js'
import pngToIco from 'png-to-ico'
for (const dir of ['dist', 'branding', 'test-results/screenshots']) mkdirSync(dir, { recursive: true })
const ext = {
  bundle: true,
  target: 'node24',
  platform: 'node',
  format: 'cjs',
  external: ['electron'],
  legalComments: 'eof',
  loader: { '.plugin.js': 'text' },
}
const [desktop, , renderer] = await Promise.all([
  build({
    ...ext,
    minify: true,
    metafile: true,
    entryPoints: [
      'src/desktop/main.ts',
      'src/desktop/preload.ts',
      'src/desktop/plugin-preload.ts',
      'src/desktop/adapter.ts',
      'src/desktop/pdf-export.ts',
    ],
    outdir: 'dist',
    outExtension: { '.js': '.cjs' },
  }),
  build({ ...ext, entryPoints: ['tests/entry.ts'], outfile: 'test-results/core.cjs' }),
  build({
    bundle: true,
    metafile: true,
    entryPoints: ['src/renderer/ui.tsx'],
    outfile: 'dist/ui.js',
    external: ['*.woff2', '*.jpg'],
    minify: true,
    define: { 'process.env.NODE_ENV': '"production"' },
  }),
])
writeNotices(desktop, renderer)
for (const f of readdirSync('resources/assets').filter((f) => /\.(jpg|svg|woff2)$/.test(f)))
  copyFileSync('resources/assets/' + f, 'dist/' + f)
copyFileSync('src/renderer/index.html', 'dist/index.html')
const mark = readFileSync('resources/assets/mark.svg', 'utf8').match(/<path [^>]+>/)[0]
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="1024" height="1024"><rect x="8" y="8" width="240" height="240" rx="53" fill="#101716"/><g transform="translate(52 80)">${mark}</g></svg>`
writeFileSync('branding/icon.png', new Resvg(svg).render().asPng())
writeFileSync(
  'branding/icon.ico',
  await pngToIco(
    [16, 32, 48, 64, 128, 256].map((width) =>
      new Resvg(svg, { fitTo: { mode: 'width', value: width } }).render().asPng(),
    ),
  ),
)

// The macOS menu bar needs a transparent shape. Other systems show the app icon.
const shape = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -30 156 156">${mark.replace(/fill="[^"]*"/, 'fill="#000"')}</svg>`
for (const [name, source, width] of [
  ['trayTemplate', shape, 18],
  ['tray', svg, 16],
])
  for (const [suffix, scale] of [
    ['', 1],
    ['@2x', 2],
  ])
    writeFileSync(
      'dist/' + name + suffix + '.png',
      new Resvg(source, { fitTo: { mode: 'width', value: width * scale } }).render().asPng(),
    )

writeFileSync(
  'dist/icons.js',
  readFileSync('resources/assets/icons.js', 'utf8').replace('const icons=', 'window.icons='),
)

await import('./examples.mjs')

if (process.platform === 'win32') await import('./launcher.mjs')
