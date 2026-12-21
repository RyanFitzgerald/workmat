import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { owner, check, type Scene } from '../core/contract'
import { Store, ref, refs } from '../core/store'
import { hash } from '../core/files'
export function examples(db: Store, assets: string, dataDirectory = __dirname) {
  const { samples, assets: files } = JSON.parse(readFileSync(join(dataDirectory, 'examples.json'), 'utf8'))
  return db.transaction(() => {
    let first = ''
    for (const p of samples) {
      const key = randomUUID()
      if (!first) first = key
      const sys = p.system ? ref(db.system(p.system.id, p.system.version)) : undefined
      for (const [index, boards] of p.scenes.entries()) {
        const s: Scene = {
          system: sys,
          items: boards.map((b: any, n: number) => ({
            id: 'frame-' + (n + 1),
            kind: b.type,
            name: b.name,
            rect: [b.x, b.y, b.w, b.h],
            assetId: b.assetId,
            text: b.text,
            html: b.html,
            style: b.text ? { size: 30, lineHeight: 1.36 } : undefined,
            fit: b.type === 'image' ? 'cover' : undefined,
          })),
        }
        if (p.kind === 'Slides') s.slides = s.items.map((i) => i.id)
        for (const h of refs(s))
          if (files[h]) {
            const b = readFileSync(join(assets, files[h]))
            check(hash(b) === h, 'Sample asset mismatch')
            db.addAsset(key, files[h], b)
          }
        if (index === 0) db.create({ name: p.title, tags: p.tags }, owner, s, key)
        else db.commit(key, s, p.versions[index], owner)
      }
      for (const [x, y, w, h, body] of p.notes)
        db.comment({ projectId: key, action: 'add', area: [x, y, w, h], body }, owner)
      db.run('UPDATE projects SET updated=? WHERE id=?', Date.now() - p.ageMinutes * 60000, key)
    }
    return first
  })
}
