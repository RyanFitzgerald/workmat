import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { zipSync } from 'fflate'

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')

// Keep the original file order and byte encoding for the bundled v1 examples.
export function buildSystems() {
  mkdirSync('dist/systems', { recursive: true })
  return ['roam', 'orbit', 'workmat'].map((id) => {
    const dir = 'resources/systems/' + id + '/'
    const files = {}
    function add(name, from = dir) {
      files[name] = readFileSync(from + name)
    }
    add('system.json')
    const manifest = JSON.parse(files['system.json'])
    add(manifest.tokens)
    add(manifest.readme)
    for (const { file } of manifest.fonts) {
      add(file, 'resources/assets/')
      add(file === 'dm.woff2' ? 'dm-mono.txt' : 'inter.txt', 'resources/licenses/')
    }
    for (const { file } of manifest.assets) add(file, id === 'workmat' ? 'resources/assets/' : dir)
    if (manifest.components) {
      files['icons-license.txt'] = readFileSync('resources/licenses/core.txt')
      add(manifest.components.script)
      add(manifest.components.stylesheet)
    }
    add(manifest.css)
    const hashes = Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, sha(bytes)]))
    const checksums = Buffer.from(JSON.stringify(hashes, null, 2))
    files['checksums.json'] = checksums
    writeFileSync('dist/systems/' + id + '.zip', zipSync(files, { mtime: new Date(2020, 0, 1) }))
    return { id, version: manifest.version, digest: sha(checksums) }
  })
}
