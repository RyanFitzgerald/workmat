import Ajv, { type ValidateFunction } from 'ajv'
import { componentStarter } from './starter'
import guide from '../../resources/systems/guide.json'
import { check, type Ref } from './contract'
import { Blobs, hash, json, media, pack, sums, unpack, verify, type Files } from './files'
let ajv: Ajv | undefined
let validateFn: ValidateFunction | undefined
let tokensValidFn: ValidateFunction | undefined
function validators() {
  if (!ajv) {
    ajv = new Ajv()
    validateFn = ajv.compile(guide.manifestSchema)
    tokensValidFn = ajv.compile(guide.tokenSchema)
  }
  return { ajv, validate: validateFn!, tokensValid: tokensValidFn! }
}
export const systemGuide = { ...guide, componentStarter }
export type System = Ref & {
  name: string
  manifest: any
  tokens: any
  readme: string
  files: Record<string, string>
  warnings: string[]
  draft?: number
  updated: number
}
export function buildSystem(
  blobs: Blobs,
  input: { manifest: any; tokens: any; readme: string; files: Record<string, string> },
  original?: Files,
): System {
  const { ajv, validate, tokensValid } = validators()
  const { manifest: m, tokens, readme } = input
  check(Boolean(validate(m)), ajv.errorsText(validate.errors))
  check(Boolean(tokensValid(tokens)), ajv.errorsText(tokensValid.errors))
  check(readme.trim() && readme.length <= 150000, 'README is required')
  const files: Files = Object.create(null),
    warnings: string[] = []
  const load = (name: string) => {
    check(/^[\w-]+\.[a-zA-Z0-9]+$/.test(name), 'Invalid filename')
    const data = original ? original[name] : blobs.get(input.files[name])
    check(data?.length, 'Missing ' + name)
    files[name] = data
    return data
  }
  const seen = new Set<string>(),
    vars: string[] = [],
    faces: string[] = []
  for (const group of Object.values(tokens))
    for (const [key, value] of Object.entries(group as any)) {
      check(!seen.has(key) && !key.startsWith('font-'), 'Duplicate or reserved token ' + key)
      seen.add(key)
      vars.push('  --' + key + ': ' + value + ';')
    }
  for (const [index, font] of m.fonts.entries()) {
    check(/^[\w .-]+$/.test(font.family), 'Unsupported font name')
    if (font.file) {
      check(media(load(font.file)) === 'font/woff2', 'Expected a WOFF2 file')
      faces.push(
        '@font-face{font-family:"' +
          font.family +
          '";src:url("./' +
          font.file +
          '") format("woff2");font-weight:' +
          font.weight +
          ';font-display:swap}',
      )
    } else warnings.push('Hosted font needs local approval or a licensed file: ' + font.family)
    const key = index === 0 ? 'primary' : index === 1 ? 'mono' : String(index + 1)
    vars.push(
      '  --font-' + key + ': "' + font.family + '", ' + (index === 1 ? 'monospace' : 'sans-serif') + ';',
    )
  }
  for (const asset of m.assets)
    check(media(load(asset.file)).startsWith('image/'), 'Expected an image for ' + asset.file)
  const c = m.components
  if (c) {
    check(c.script.endsWith('.js') && c.stylesheet.endsWith('.css'), 'Components require .js and .css files')
    load(c.script)
    load(c.stylesheet)
    for (const key of c.exports)
      check(
        /^[A-Za-z]\w*(\.[A-Za-z]\w*)*$/.test(key) && Object.hasOwn(c.props, key),
        'Missing or invalid component definition: ' + key,
      )
  }
  for (const name of Object.keys(original || input.files)) {
    if (/\.(txt|md)$/i.test(name) && name !== m.readme) load(name)
  }
  if (m.fonts.length && !Object.keys(files).some((k) => k.endsWith('.txt')))
    warnings.push('Check font distribution rights and include the license.')
  const css = Buffer.from([...faces, ':root {', ...vars, '}'].join('\n') + '\n')
  files['system.json'] = original?.['system.json'] || json(m)
  files[m.readme] = Buffer.from(readme)
  files[m.tokens] = original?.[m.tokens] || json(tokens)
  files[m.css] = css
  if (original) {
    check(original[m.css]?.equals(css), 'Generated CSS does not match the tokens')
    check(Object.keys(original).length === Object.keys(files).length, 'Unexpected system file')
  }
  const map = sums(files)
  for (const [key, file] of Object.entries(files)) check(blobs.put(file) === map[key], 'Asset write failed')
  return {
    id: m.id,
    version: m.version,
    name: m.name,
    digest: hash(json(map)),
    manifest: m,
    tokens,
    files: map,
    readme,
    warnings,
    updated: Date.now(),
  }
}
export function systemFiles(blobs: Blobs, s: System): Files {
  return Object.fromEntries(Object.entries(s.files).map(([k, h]) => [k, blobs.get(h)]))
}
export function readSystem(blobs: Blobs, files: Files) {
  const m = JSON.parse(files['system.json'].toString())
  return buildSystem(
    blobs,
    {
      manifest: m,
      tokens: JSON.parse(files['tokens.json'].toString()),
      readme: files['README.md'].toString(),
      files: {},
    },
    files,
  )
}
export function importSystem(blobs: Blobs, b: Buffer) {
  const files = unpack(b),
    checks = JSON.parse(files['checksums.json'].toString())
  delete files['checksums.json']
  verify(files, checks)
  return readSystem(blobs, files)
}
export function exportSystem(blobs: Blobs, s: System) {
  const files = systemFiles(blobs, s)
  return pack({ ...files, 'checksums.json': json(sums(files)) })
}
