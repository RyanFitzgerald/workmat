import { readFileSync as read, writeFileSync as write } from 'node:fs'
import { buildSystems } from './systems.mjs'
import { runInNewContext } from 'node:vm'
import { createHash } from 'node:crypto'
const sha = (b) => createHash('sha256').update(b).digest('hex')
const text = (path) => read('resources/' + path, 'utf8')
const raw = text('samples/art.js')
const samples = runInNewContext(
  [
    text('assets/icons.js'),
    'const systems=' + JSON.stringify(buildSystems()) + ';',
    raw,
    'samples.map(({render,...p})=>({...p,scenes:[1,2,3].map(render)}))',
  ].join('\n'),
)
const css =
  text('samples/base.css') +
  '.row{justify-content:space-between}body{background:transparent;color:#131a16;letter-spacing:0}.frame{height:100vh;position:relative}' +
  text('samples/art.css')
const assets = {}
const resolve = (file) => {
  const b = read('resources/assets/' + file),
    id = sha(b)
  assets[id] = file
  return 'wm-asset:' + id
}
const rewrite = (s) =>
  s
    .replace(/assets\/([\w-]+\.(jpg|woff2))/g, (_, file) => resolve(file))
    .replaceAll('systems/roam/', 'wm-system:')
const trusted = {}
const bindings = `const icons={};${raw.slice(0, raw.indexOf('const board='))}\n${raw.slice(raw.indexOf('function wireOrbit'), raw.indexOf('function wireSamples'))}`
const behavior = rewrite(bindings)
  .replace(
    "['assets/'+img+'.jpg',",
    `[[${['highlands', 'rockies', 'paine'].map((n) => JSON.stringify(resolve(n + '.jpg')))}][routes.findIndex(r=>r[0]===img)],`,
  )
  .replace('frame.scrollTo', 'window.scrollTo')
  .replace(/const slot=page[\s\S]*?const menu=page/, 'const menu=page')
for (const sample of samples)
  for (const scene of sample.scenes)
    for (const b of scene) {
      if (b.type === 'image') {
        b.assetId = resolve(b.html.match(/assets\/([\w-]+\.jpg)/)[1]).slice(9)
        delete b.html
        continue
      }
      if (b.type === 'text') {
        b.text = b.html
          .replaceAll('</h3>', '\n\n')
          .replaceAll('</p>', '\n\n')
          .replace(/<[^>]+>/g, '')
          .trim()
        delete b.html
        continue
      }
      b.html = rewrite(`<!doctype html><style>${css}</style><div class="frame">${b.html}</div>`)
        .replace(
          /<span data-roam-button>(.*?)<\/span>/,
          (_, label) =>
            `<span data-wm-component="Roam.button" data-roam="trips" data-wm-id="explore" data-wm-props='${JSON.stringify({ label, compact: b.w < 500 })}'></span>`,
        )
        .replace('<span data-roam-search></span>', '<span data-wm-component="Roam.search"></span>')
      if (['roam', 'orbit'].includes(sample.id)) trusted[sha(b.html)] = sample.id
    }
write('dist/examples.json', JSON.stringify({ samples, assets }))
write(
  'dist/example-behavior.json',
  JSON.stringify({ trusted, script: behavior.replaceAll('wm-asset:', '/').replaceAll('wm-system:', '/') }),
)
