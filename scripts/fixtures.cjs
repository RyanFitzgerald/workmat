const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { Store, examples, owner } = require('../test-results/core.cjs')
const temp = mkdtempSync(join(tmpdir(), 'workmat-examples-'))
const db = new Store(temp, resolve('dist/systems'))
try {
  mkdirSync('examples', { recursive: true })
  examples(db, resolve('resources/assets'), resolve('dist'))
  for (const p of db.list({}, owner).items) {
    if (!['Roam website', 'Terrain identity'].includes(p.name)) continue
    const file = p.name.toLowerCase().replaceAll(' ', '-') + '.workmat'
    const zip = db.exportProject({ projectId: p.id, history: true, comments: true })
    writeFileSync(join('examples', file), zip)
    console.log(file, zip.length, 'bytes')
  }
} finally {
  db.close()
  rmSync(temp, { recursive: true, force: true })
}
