import { isDeepStrictEqual } from 'node:util'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { zstdCompressSync, zstdDecompressSync } from 'node:zlib'
import { join } from 'node:path'
import { mkdirSync, readFileSync, readdirSync, existsSync, rmSync, statSync } from 'node:fs'
import {
  check,
  id,
  digest,
  thread,
  scene,
  question,
  type Item,
  type Question,
  type Thread,
  type Scene,
  type Grant,
  type Ref,
  type Rect,
} from './contract'
import { anchor, contains, overlaps, place, visible, type Placed } from './geometry'
import { Blobs, hash, json, media, sums, pack, verify, unpack, type Files } from './files'
import { readSystem, systemFiles, importSystem, type System } from './systems'
import { z } from 'zod'

const metadata = z.object({
  name: z.string().trim().min(1).max(180),
  tags: z.array(z.string().trim().min(1).max(50)).max(64),
})
export const manifest = metadata
  .extend({
    format: z.literal('workmat/1'),
    revision: z.number().int().positive(),
    assets: z.record(digest, z.string().min(1).max(180)),
    revisions: z
      .array(z.strictObject({ revision: z.number().int().positive(), summary: z.string().min(1).max(180) }))
      .min(1)
      .max(2000),
    checksums: z.record(z.string(), digest),
  })
  .strict()
export type Project = z.infer<typeof metadata> & {
  id: string
  revision: number
  updated: number
  archived: boolean
  system?: Ref
  questions?: Pending
}
type Pending = { waitingOnUser?: string[]; answered?: string[] }
export const ref = (s: Ref) => ({ id: s.id, version: s.version, digest: s.digest })
export const unique = (tags: string[]) => [
  ...new Map(tags.map((t) => [t.trim().toLowerCase(), t.trim()])).values(),
]
// A rebind must keep the published variables a page uses, unless it has a local fallback.
export function checkSystemChange(db: Store, before: Scene, next: Scene) {
  if (!before.system || before.system.digest === next.system?.digest) return
  const variables = (pin?: Ref) => {
    if (!pin) return new Set<string>()
    const system = db.system(pin.id, pin.version, pin.digest)
    const css = db.blobs.get(system.files['tokens.css']).toString()
    return new Set(Array.from(css.matchAll(/--([\w-]+)\s*:/g), (m) => m[1]))
  }
  const source = variables(before.system),
    target = variables(next.system)
  for (const item of next.items)
    if (item.html) {
      const local = new Set(Array.from(item.html.matchAll(/--([\w-]+)\s*:/g), (m) => m[1]))
      for (const [, key] of item.html.matchAll(/var\(\s*--([\w-]+)\s*\)/g)) {
        check(
          !source.has(key) || target.has(key) || local.has(key),
          'Missing token --' + key + ' in ' + item.id,
          'MISSING_TOKEN',
        )
      }
    }
}
export const refs = (s: Scene) =>
  [
    ...new Set(
      s.items
        .flatMap((i) => [
          i.assetId,
          i.style?.fontAsset,
          ...Array.from(i.html?.matchAll(/wm-asset:([\da-f]{64})/g) || [], (m) => m[1]),
        ])
        .filter(Boolean),
    ),
  ] as string[]
export const changed = (old: Scene, next: Scene, oldPlaced?: Placed[], nextPlaced?: Placed[]) => {
  const left = new Map((oldPlaced || place(old)).map((i) => [i.id, i])),
    right = new Map((nextPlaced || place(next)).map((i) => [i.id, i]))
  const systemChanged = old.system?.digest !== next.system?.digest
  const ids = [...new Set([...left.keys(), ...right.keys()])].filter(
    (key) =>
      !isDeepStrictEqual(left.get(key), right.get(key)) || (systemChanged && right.get(key)?.kind === 'html'),
  )
  return {
    ids,
    changedBounds: ids.map((id) => ({ id, before: left.get(id)?.world, after: right.get(id)?.world })),
    systemChanged,
    layoutChanged: JSON.stringify({ ...old, items: null }) !== JSON.stringify({ ...next, items: null }),
  }
}
export function page<T>(items: T[], a: any, version = 'list') {
  const [v, offset] = a.cursor?.split(':') || [version, '0']
  check(v === version && /^\d+$/.test(offset), 'Stale or invalid cursor', 'STALE_CURSOR')
  const end = Number(offset) + (a.limit || 100)
  return {
    items: items.slice(Number(offset), end),
    cursor: items.length > end ? version + ':' + end : undefined,
  }
}
export type SceneView = {
  revision: number
  scene: Scene
  byId: Map<string, Item>
  placed: Placed[]
  paints?: Map<string, string>
  bytes: number
}
export function itemPaint(i: Placed, systemDigest?: string) {
  const {
    html,
    text,
    id: _id,
    name: _n,
    parent: _p,
    world: _w,
    masked: _m,
    depth: _d,
    rect,
    z: _z,
    visible: _v,
    ...paint
  } = i
  return hash(json([html, text, paint, i.viewport || rect.slice(2), systemDigest]))
}
// A revision holds the whole canvas. Version 2 of the library compresses each one.
const unzip = (data: string | Uint8Array) =>
  typeof data === 'string' ? data : zstdDecompressSync(data).toString()
export class Store {
  db: DatabaseSync
  blobs: Blobs
  private stmts = new Map<string, ReturnType<DatabaseSync['prepare']>>()
  private scenes = new Map<string, SceneView>()
  private sceneBytes = 0
  private systemCache = new Map<string, System>()
  private latestSystem = new Map<string, System>()
  private compressed: boolean
  // True if opening this library converts it, which can take a while.
  static outdated(root: string) {
    const file = join(root, 'workmat.sqlite')
    if (!existsSync(file)) return false
    let db: DatabaseSync | undefined
    try {
      db = new DatabaseSync(file, { readOnly: true })
      return (
        db.prepare('PRAGMA user_version').get()!.user_version === 1 &&
        !!db.prepare('SELECT 1 FROM revisions LIMIT 1').get()
      )
    } catch {
      return false
    } finally {
      db?.close()
    }
  }
  constructor(
    public root: string,
    samples?: string,
  ) {
    mkdirSync(root, { recursive: true, mode: 0o700 })
    this.blobs = new Blobs(join(root, 'assets'))
    this.db = new DatabaseSync(join(root, 'workmat.sqlite'))
    this.db.exec(
      `PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA synchronous=NORMAL; PRAGMA temp_store=MEMORY; PRAGMA cache_size=-32000;`,
    )
    const version = Number(this.one('PRAGMA user_version').user_version)
    if (version > 2) {
      this.db.close()
      throw Error('Workspace needs a newer Workmat version')
    }
    this.db
      .exec(`CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, name TEXT NOT NULL,tags TEXT NOT NULL,revision INTEGER,updated INTEGER,archived INTEGER DEFAULT 0,system TEXT);
  CREATE INDEX IF NOT EXISTS recent ON projects(archived,updated DESC);
  CREATE TABLE IF NOT EXISTS tags(tag TEXT, project TEXT, PRIMARY KEY(tag,project));
  CREATE TABLE IF NOT EXISTS revisions(project TEXT,revision INTEGER,summary TEXT,actor TEXT,created INTEGER,data TEXT,PRIMARY KEY(project,revision));
  CREATE TABLE IF NOT EXISTS threads(project TEXT,id TEXT,data TEXT,PRIMARY KEY(project,id));
  CREATE INDEX IF NOT EXISTS threads_open ON threads(project) WHERE NOT json_extract(data,'$.done');
  CREATE TABLE IF NOT EXISTS questions(project TEXT,id TEXT,data TEXT,PRIMARY KEY(project,id));
  CREATE INDEX IF NOT EXISTS questions_open ON questions(project) WHERE json_extract(data,'$.closed') IS NULL;
  CREATE TABLE IF NOT EXISTS systems(id TEXT,version TEXT,digest TEXT UNIQUE,data TEXT,updated INTEGER,archived INTEGER DEFAULT 0,name TEXT,PRIMARY KEY(id,version));
  CREATE TABLE IF NOT EXISTS drafts(id TEXT PRIMARY KEY,data TEXT);
  CREATE TABLE IF NOT EXISTS assets(id TEXT,scope TEXT,name TEXT,mime TEXT,size INTEGER,PRIMARY KEY(id,scope));
  CREATE TABLE IF NOT EXISTS receipts(client TEXT,id TEXT,hash TEXT,data TEXT,PRIMARY KEY(client,id));
  CREATE TABLE IF NOT EXISTS plugins(id TEXT PRIMARY KEY,digest TEXT,actor TEXT,client TEXT,updated INTEGER);
  CREATE TABLE IF NOT EXISTS events(sequence INTEGER PRIMARY KEY,kind TEXT,subject TEXT,actor TEXT,created INTEGER);
  PRAGMA user_version=${version || 1};`)
    const projectCols = new Set(this.all('PRAGMA table_info(projects)').map((c: any) => c.name))
    if (!projectCols.has('system')) {
      this.db.exec(
        `ALTER TABLE projects ADD COLUMN system TEXT; UPDATE projects SET system=(SELECT json_extract(r.data,'$.system') FROM revisions r WHERE r.project=projects.id AND r.revision=projects.revision);`,
      )
    }
    const systemCols = new Set(this.all('PRAGMA table_info(systems)').map((c: any) => c.name))
    if (!systemCols.has('name')) {
      this.db.exec(
        `ALTER TABLE systems ADD COLUMN name TEXT; UPDATE systems SET name=json_extract(data,'$.name');`,
      )
    }
    this.compressed = version === 2 || this.compress()
    if (version === 2) this.dropUpgradeBackup()
    if (samples && !this.one('SELECT 1 FROM systems LIMIT 1')) {
      this.transaction(() => {
        for (const name of ['workmat', 'orbit', 'roam']) {
          const file = join(samples, name + '.zip')
          if (existsSync(file)) this.publish(importSystem(this.blobs, readFileSync(file)))
        }
      })
    }
  }
  // Runs once for a library from Workmat 0.2.3 or earlier. If it fails, for example on a full
  // disk, the library stays in the old format and the next start tries again.
  private compress() {
    const folder = join(this.root, 'backups')
    const backup = join(folder, new Date().toISOString().replaceAll(':', '-') + '.upgrade.sqlite')
    try {
      if (this.one('SELECT 1 FROM revisions LIMIT 1')) {
        mkdirSync(folder, { recursive: true })
        this.run('VACUUM INTO ?', backup)
      }
      this.transaction(() => {
        for (const { id } of this.all('SELECT rowid id FROM revisions')) {
          const { data } = this.one('SELECT data FROM revisions WHERE rowid=?', id)
          const small = zstdCompressSync(data)
          check(unzip(small) === data, 'Compression check failed')
          this.run('UPDATE revisions SET data=? WHERE rowid=?', small, id)
        }
        this.db.exec('PRAGMA user_version=2')
      })
    } catch (e) {
      console.error('Workmat could not compress the library.', e)
      // Nothing changed. Do not collect a full copy at each start.
      if (existsSync(backup)) rmSync(backup)
      return false
    }
    try {
      this.shrink()
    } catch (e) {
      console.error('Workmat could not shrink the database.', e)
    }
    return true
  }
  // The upgrade saves a full copy of the old database. Two weeks later it only takes up space.
  private dropUpgradeBackup() {
    const folder = join(this.root, 'backups')
    try {
      for (const name of existsSync(folder) ? readdirSync(folder) : []) {
        const file = join(folder, name)
        if (name.endsWith('.upgrade.sqlite') && Date.now() - statSync(file).mtimeMs > 14 * 86400000)
          rmSync(file)
      }
    } catch (e) {
      console.error('Workmat could not remove an old upgrade backup.', e)
    }
  }
  // The first call rewrites the whole database. Later calls only trim it.
  private shrink() {
    if (this.one('PRAGMA auto_vacuum').auto_vacuum !== 2)
      this.db.exec('PRAGMA auto_vacuum=INCREMENTAL; VACUUM')
    this.db.exec('PRAGMA incremental_vacuum; PRAGMA wal_checkpoint(TRUNCATE)')
  }
  private stmt(sql: string) {
    let s = this.stmts.get(sql)
    if (!s) this.stmts.set(sql, (s = this.db.prepare(sql)))
    return s
  }
  one(sql: string, ...params: any[]): any {
    return this.stmt(sql).get(...params)
  }
  all(sql: string, ...params: any[]): any[] {
    return this.stmt(sql).all(...params)
  }
  run(sql: string, ...params: any[]) {
    return this.stmt(sql).run(...params)
  }
  transaction<T>(fn: () => T) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  close() {
    this.stmts.clear()
    this.scenes.clear()
    this.sceneBytes = 0
    this.systemCache.clear()
    this.latestSystem.clear()
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    this.db.close()
  }
  private cacheScene(key: string, view: SceneView) {
    const old = this.scenes.get(key)
    if (old) {
      this.sceneBytes -= old.bytes
      this.scenes.delete(key)
    }
    this.scenes.set(key, view)
    this.sceneBytes += view.bytes
    while ((this.scenes.size > 6 || this.sceneBytes > 16 * 1024 * 1024) && this.scenes.size > 1) {
      const [firstKey, firstVal] = this.scenes.entries().next().value!
      this.sceneBytes -= firstVal.bytes
      this.scenes.delete(firstKey)
    }
  }
  get sequence() {
    return Number(this.one('SELECT max(sequence) v FROM events').v || 0)
  }
  getProject(key: string): Project {
    const p = this.one('SELECT * FROM projects WHERE id=?', key)
    check(p, 'Project not found', 'NOT_FOUND')
    return {
      ...p,
      tags: JSON.parse(p.tags),
      archived: !!p.archived,
      system: p.system ? JSON.parse(p.system) : undefined,
    }
  }
  list(a: any, g: Grant) {
    const query = (a.query || '').toLowerCase().split(/\s+/).filter(Boolean)
    const rows = this.all(
      `SELECT * FROM projects WHERE archived=? ${a.tag ? 'AND id IN (SELECT project FROM tags WHERE tag=?)' : ''} ORDER BY updated DESC,id`,
      a.archived ? 1 : 0,
      ...(a.tag ? [a.tag.toLowerCase()] : []),
    )
    const pending = this.pending()
    const projects = rows
      .filter((p) => !g.projects || g.projects.includes(p.id))
      .map((p) => ({
        ...p,
        tags: JSON.parse(p.tags),
        archived: !!p.archived,
        system: p.system ? JSON.parse(p.system) : undefined,
        questions: pending.get(p.id),
      }))
      .filter((p) => query.every((q: string) => [p.name, ...p.tags].some((t) => t.toLowerCase().includes(q))))
    return page(projects, a, String(this.sequence))
  }
  metadata(p: Project) {
    const { name, tags } = metadata.parse(p)
    this.run(
      'UPDATE projects SET name=?,tags=?,archived=?,updated=? WHERE id=?',
      name,
      JSON.stringify(tags),
      p.archived ? 1 : 0,
      Date.now(),
      p.id,
    )
    this.run('DELETE FROM tags WHERE project=?', p.id)
    for (const tag of unique(tags)) this.run('INSERT INTO tags VALUES(?,?)', tag.toLowerCase(), p.id)
  }
  // Bytes of saved revisions and assets by project. Projects that share an asset each count it.
  sizes(): Record<string, number> {
    const rows = this.all(
      `SELECT project,sum(n) size FROM (SELECT project,octet_length(data) n FROM revisions UNION ALL SELECT scope,size FROM assets) GROUP BY project`,
    )
    return Object.fromEntries(rows.map((r) => [r.project, r.size]))
  }
  // Removes a project in Trash for good. inUse reports files that the preferences still need.
  purge(key: string, g: Grant, inUse: (digest: string) => boolean) {
    const files = this.transaction(() => {
      check(this.getProject(key).archived, 'Move this project to Trash first.', 'CONFLICT')
      const own = this.all(
        `SELECT id FROM assets WHERE scope=? UNION SELECT json_extract(data,'$.crop') FROM threads WHERE project=? AND json_extract(data,'$.crop') IS NOT NULL`,
        key,
        key,
      )
      for (const table of ['revisions', 'threads', 'questions', 'tags'])
        this.run(`DELETE FROM ${table} WHERE project=?`, key)
      this.run('DELETE FROM assets WHERE scope=?', key)
      this.run('DELETE FROM projects WHERE id=?', key)
      this.run(
        'INSERT INTO events(kind,subject,actor,created) VALUES(?,?,?,?)',
        'project_manage',
        key,
        g.label,
        Date.now(),
      )
      // Files are stored once by digest. Keep each one that anything else in the library uses.
      return own
        .map((r) => r.id as string)
        .filter(
          (h) =>
            !inUse(h) &&
            !this.one(
              `SELECT 1 FROM assets WHERE id=?1 UNION ALL SELECT 1 FROM plugins WHERE digest=?1 UNION ALL SELECT 1 FROM threads WHERE instr(data,?1) UNION ALL SELECT 1 FROM systems WHERE instr(data,?1) UNION ALL SELECT 1 FROM drafts WHERE instr(data,?1) LIMIT 1`,
              h,
            ),
        )
    })
    this.scenes.clear()
    this.sceneBytes = 0
    // The project is already gone. A locked file or a full disk must not report a failed deletion.
    try {
      for (const h of files) rmSync(this.blobs.file(h), { force: true })
      this.shrink()
    } catch (e) {
      console.error('Workmat could not free all the space of a deleted project.', e)
    }
  }
  create(data: any, g: Grant, initial: Scene = { items: [] }, key = randomUUID() as string) {
    const { name, tags } = metadata.parse({ name: data.name, tags: unique(data.tags || []) })
    check(!this.one('SELECT 1 FROM projects WHERE id=?', key), 'Project ID is in use', 'CONFLICT')
    this.run(
      'INSERT INTO projects(id,name,tags,revision,updated) VALUES(?,?,?,?,?)',
      id.parse(key),
      name,
      '[]',
      0,
      Date.now(),
    )
    this.metadata({ ...this.getProject(key), tags })
    this.commit(key, initial, 'Initial revision', g)
    return this.getProject(key)
  }
  sceneView(key: string, rev?: number): SceneView {
    const revision = rev || this.getProject(key).revision
    const cacheKey = key + ':' + revision
    const hit = this.scenes.get(cacheKey)
    if (hit) {
      this.scenes.delete(cacheKey)
      this.scenes.set(cacheKey, hit)
      return hit
    }
    const row = this.one('SELECT data FROM revisions WHERE project=? AND revision=?', key, revision)
    check(row, 'Revision not found', 'NOT_FOUND')
    const data = unzip(row.data)
    const parsed: Scene = JSON.parse(data)
    const view: SceneView = {
      revision,
      scene: parsed,
      byId: new Map(parsed.items.map((i) => [i.id, i])),
      placed: place(parsed),
      bytes: data.length,
    }
    this.cacheScene(cacheKey, view)
    return view
  }
  scene(key: string, rev?: number): Scene {
    const row = this.one(
      'SELECT data FROM revisions WHERE project=? AND revision=?',
      key,
      rev || this.getProject(key).revision,
    )
    check(row, 'Revision not found', 'NOT_FOUND')
    return JSON.parse(unzip(row.data))
  }
  history(key: string) {
    return this.all(
      'SELECT revision,summary,actor,created FROM revisions WHERE project=? ORDER BY revision DESC',
      key,
    )
  }
  checkBase(key: string, base: number) {
    const { revision } = this.getProject(key)
    if (revision !== base) {
      const from = base < revision ? this.sceneView(key, base) : undefined
      const to = base < revision ? this.sceneView(key, revision) : undefined
      check(false, 'Read the new revision and retry with a new request ID', 'REVISION_CONFLICT', {
        revision,
        ids: from && to ? changed(from.scene, to.scene, from.placed, to.placed).ids : [],
      })
    }
  }
  private validateFull(key: string, s: Scene) {
    const result = scene.parse(s)
    const serialized = JSON.stringify(result)
    check(Buffer.byteLength(serialized) <= 16000000, 'Scene exceeds 16 MB')
    const byId = new Map(result.items.map((i) => [i.id, i]))
    check(byId.size === result.items.length, 'Duplicate item ID')
    const placed = place(result)
    const sys = result.system
      ? this.system(result.system.id, result.system.version, result.system.digest)
      : undefined
    const assetRefs = refs(result)
    const known = new Map<string, any>()
    if (assetRefs.length) {
      const rows = this.all('SELECT id,mime FROM assets WHERE scope=?', key)
      const byHash = new Map(rows.map((r: any) => [r.id, r]))
      for (const h of assetRefs) {
        const row = byHash.get(h)
        check(row && this.blobs.has(h), 'Asset unavailable ' + h, 'MISSING_ASSET')
        known.set(h, row)
      }
    }
    for (const i of result.items) {
      if (i.kind === 'html') {
        check(i.html !== undefined, 'Missing HTML')
        for (const m of i.html.matchAll(/wm-system:([\w.-]+)/g))
          check(sys && Object.hasOwn(sys.files, m[1]), 'Missing system file ' + m[1])
        for (const m of i.html.matchAll(/data-wm-component\s*=\s*["']([^"']+)["']/gi))
          check(sys?.manifest.components?.exports.includes(m[1]), 'Missing component ' + m[1])
        for (const m of i.html.matchAll(/wm-asset:([\w-]+)/g))
          check(/^[\da-f]{64}$/.test(m[1]), 'Invalid asset ID')
      }
      if (i.kind === 'image')
        check(i.assetId && known.get(i.assetId)?.mime.startsWith('image/'), 'Missing image')
      if (i.kind === 'video')
        check(
          i.assetId && known.get(i.assetId)?.mime.startsWith('video/'),
          'Missing video. Upload an H.264 MP4 or a WebM file.',
        )
      if (i.kind === 'text') check(i.text !== undefined, 'Missing text')
      if (i.style?.fontAsset) check(known.get(i.style.fontAsset)?.mime === 'font/woff2', 'Invalid font')
    }
    for (const slide of s.slides || [])
      check(byId.has(slide) && byId.get(slide)?.kind !== 'group', 'Unknown slide or group')
    return { result, serialized, placed, byId }
  }
  validate(key: string, s: Scene) {
    return this.validateFull(key, s).result
  }
  commit(key: string, s: Scene, summary: string, g: Grant, oldView?: SceneView) {
    const p = this.getProject(key)
    const prev = oldView || (p.revision ? this.sceneView(key, p.revision) : undefined)
    const { result: next, serialized, placed, byId } = this.validateFull(key, s)
    const diff = changed(prev?.scene || { items: [] }, next, prev?.placed, placed),
      revision = p.revision + 1,
      now = Date.now()
    const data = this.compressed ? zstdCompressSync(serialized) : serialized
    this.run('INSERT INTO revisions VALUES(?,?,?,?,?,?)', key, revision, summary, g.label, now, data)
    this.run(
      'UPDATE projects SET revision=?,updated=?,system=? WHERE id=?',
      revision,
      now,
      next.system ? JSON.stringify(next.system) : null,
      key,
    )
    this.cacheScene(key + ':' + revision, {
      revision,
      scene: next,
      byId,
      placed,
      bytes: serialized.length,
    })
    return { projectId: key, revision, ...diff }
  }
  asset(scope: string, h: string) {
    const row = this.one('SELECT * FROM assets WHERE id=? AND scope=? LIMIT 1', h, scope)
    check(row && this.blobs.has(h), 'Asset unavailable ' + h, 'MISSING_ASSET')
    return row
  }
  addAsset(scope: string, name: string, b: Buffer) {
    const mime = media(b),
      assetId = this.blobs.put(b)
    // An older version may have stored the same bytes without recognizing the type.
    this.run(
      'INSERT INTO assets VALUES(?,?,?,?,?) ON CONFLICT(id,scope) DO UPDATE SET mime=excluded.mime',
      assetId,
      scope,
      name,
      mime,
      b.length,
    )
    return { assetId, name, mime, size: b.length }
  }
  system(key: string, version?: string, sha?: string): System {
    const hit = version ? this.systemCache.get(key + '\0' + version) : this.latestSystem.get(key)
    if (hit) {
      check(!sha || sha === hit.digest, 'System digest mismatch', 'CONFLICT')
      return hit
    }
    const row = version
      ? this.one('SELECT data FROM systems WHERE id=? AND version=?', key, version)
      : this.one('SELECT data FROM systems WHERE id=? ORDER BY updated DESC,rowid DESC LIMIT 1', key)
    check(row, 'System not found', 'NOT_FOUND')
    const sys: System = JSON.parse(row.data)
    check(!sha || sha === sys.digest, 'System digest mismatch', 'CONFLICT')
    this.systemCache.set(sys.id + '\0' + sys.version, sys)
    if (!version) this.latestSystem.set(sys.id, sys)
    return sys
  }
  publish(s: System, source: 'system' | 'project' = 'system') {
    const existing = this.one('SELECT digest FROM systems WHERE id=? AND version=?', s.id, s.version)
    check(
      !existing || existing.digest === s.digest,
      'A different package has this version',
      'VERSION_CONFLICT',
    )
    const { draft, ...data } = s
    // Trash applies to the whole system. Importing a project may add another pinned
    // version, but only an explicit system import or publish restores the system.
    const archived = source === 'project' && this.one('SELECT 1 FROM systems WHERE id=? AND archived=1', s.id)
    if (source === 'system') this.run('UPDATE systems SET archived=0 WHERE id=? AND archived=1', s.id)
    this.run(
      'INSERT OR IGNORE INTO systems(id,version,digest,data,updated,archived,name) VALUES(?,?,?,?,?,?,?)',
      s.id,
      s.version,
      s.digest,
      JSON.stringify(data),
      Date.now(),
      archived ? 1 : 0,
      s.name,
    )
    this.systemCache.delete(s.id + '\0' + s.version)
    this.latestSystem.delete(s.id)
    return ref(s)
  }
  draft(key: string): System | undefined {
    const row = this.one('SELECT data FROM drafts WHERE id=?', key)
    return row ? JSON.parse(row.data) : undefined
  }
  systems(a: any, g: Grant) {
    const rows = this.all(
      'SELECT id,version,digest,updated,name FROM systems WHERE archived=? ORDER BY updated DESC,rowid DESC',
      a.archived ? 1 : 0,
    )
    const entries = rows.filter(
      (r) =>
        (!g.systems || g.systems.includes(r.id)) &&
        r.name.toLowerCase().includes((a.query || '').toLowerCase()),
    )
    const drafts = g.rights.includes('draft')
      ? this.all('SELECT data FROM drafts')
          .map((d) => JSON.parse(d.data))
          .filter((d) => !g.systems || g.systems.includes(d.id))
          .map(({ id, name, draft, version }) => ({ id, name, draft, version }))
      : []
    return { items: entries, drafts }
  }
  threads(key: string): Thread[] {
    return this.all('SELECT data FROM threads WHERE project=? ORDER BY rowid', key).map((r) =>
      JSON.parse(r.data),
    )
  }
  writeThread(key: string, t: Thread) {
    this.run('INSERT OR REPLACE INTO threads VALUES(?,?,?)', key, t.id, JSON.stringify(thread.parse(t)))
    this.run('UPDATE projects SET updated=? WHERE id=?', Date.now(), key)
    return t
  }
  questions(key: string): Question[] {
    return this.all('SELECT data FROM questions WHERE project=? ORDER BY rowid DESC', key).map((r) =>
      JSON.parse(r.data),
    )
  }
  writeQuestion(key: string, q: Question) {
    this.run(
      'INSERT INTO questions VALUES(?,?,?) ON CONFLICT(project,id) DO UPDATE SET data=excluded.data',
      key,
      q.id,
      JSON.stringify(question.parse(q)),
    )
    this.run('UPDATE projects SET updated=? WHERE id=?', Date.now(), key)
    return q
  }
  openComments(key: string): number {
    return this.one("SELECT count(*) n FROM threads WHERE project=? AND NOT json_extract(data,'$.done')", key)
      .n
  }
  // Question IDs that need the user or an agent, by project.
  pending(key?: string) {
    const rows = this.all(
      `SELECT q.project,q.id,json_extract(q.data,'$.answer') IS NOT NULL AS answered FROM questions q JOIN projects p ON p.id=q.project WHERE p.archived=0 AND json_extract(q.data,'$.closed') IS NULL ${key ? 'AND q.project=?' : ''} ORDER BY q.rowid DESC`,
      ...(key ? [key] : []),
    )
    const found = new Map<string, Pending>()
    for (const { project, id, answered } of rows) {
      const entry = found.get(project) || {}
      ;(entry[answered ? 'answered' : 'waitingOnUser'] ??= []).push(id)
      found.set(project, entry)
    }
    return found
  }
  comment(a: any, g: Grant, crop?: Buffer) {
    const key = a.projectId,
      p = this.getProject(key),
      revision = a.revision || p.revision
    const t: Thread =
      a.action === 'add'
        ? {
            id: randomUUID(),
            author: g.label,
            body: a.body,
            created: Date.now(),
            done: false,
            replies: [],
            revision,
            area: a.area,
          }
        : this.threads(key).find((c) => c.id === a.commentId)!
    check(t, 'Unknown comment')
    if (a.action === 'add' || a.action === 'reattach') {
      check(a.area, 'Supply an area or point')
      const s = this.scene(key, revision)
      const i = visible(s)
        .reverse()
        .find((i) => contains(i.masked || i.world, a.area))
      check(a.time === undefined || i?.kind === 'video', 'time needs an area inside a video')
      const [x, y, w, h] = a.area
      let local: Rect | undefined, normalized: Rect | undefined
      if (i) {
        const [l, b, dx, dy] = i.world,
          [vw, vh] = i.viewport || [dx, dy]
        normalized = [(x - l) / dx, (y - b) / dy, w / dx, h / dy]
        local = [
          (x - l) * (vw / dx) + (a.scroll?.[0] || 0),
          (y - b) * (vh / dy) + (a.scroll?.[1] || 0),
          w * (vw / dx),
          h * (vh / dy),
        ]
      }
      Object.assign(t, {
        revision,
        area: a.area,
        itemId: i?.id,
        local,
        normalized,
        source: i ? hash(json(i)) : undefined,
        scroll: a.scroll,
        time: i?.kind === 'video' ? a.time || 0 : undefined,
        elementId: a.elementId,
        crop: crop ? this.blobs.put(crop) : undefined,
      })
    } else if (a.action === 'reply') t.replies.push({ author: g.label, body: a.body, at: Date.now() })
    else t.done = a.action === 'resolve'
    return this.writeThread(key, t)
  }
  context(key: string, cid: string) {
    const thread = this.threads(key).find((t) => t.id === cid)
    check(thread, 'Unknown comment')
    const items = this.sceneView(key).placed.filter((i) => !i.hidden && i.kind !== 'group'),
      i = items.find((i) => i.id === thread.itemId)
    const current = anchor(thread, items),
      [x, y, w, h] = current
    return {
      thread,
      current,
      revision: this.getProject(key).revision,
      missing: !!thread.itemId && !i,
      changed: !!i && hash(json(i)) !== thread.source,
      nearby: items
        .filter((i) => overlaps(i.world, [x - 100, y - 100, w + 200, h + 200]))
        .slice(0, 25)
        .map(({ id, name, world }) => ({ id, name, world })),
    }
  }

  exportProject(a: any) {
    const key = a.projectId,
      p = this.getProject(key),
      revision = a.revision || p.revision
    const files: Files = Object.create(null),
      assets: Record<string, string> = {}
    const revisions = this.history(key)
      .filter((r) => r.revision === revision || (a.history && r.revision < revision))
      .reverse()
    check(revisions.at(-1)?.revision === revision, 'Unknown revision')
    for (const r of revisions) {
      const s = this.scene(key, r.revision)
      for (const h of refs(s)) {
        const row = this.asset(key, h)
        assets[h] = row.name
        files['assets/' + h] = this.blobs.get(h)
      }
      if (s.system) {
        const sys = this.system(s.system.id, s.system.version, s.system.digest)
        for (const [name, file] of Object.entries(systemFiles(this.blobs, sys)))
          files['systems/' + sys.digest + '/' + name] = file
      }
      const prefix = r.revision === revision ? '' : 'history/' + r.revision + '/'
      for (const i of s.items)
        if (i.html !== undefined) {
          const name = prefix + 'pages/' + i.id + '.html'
          files[name] = Buffer.from(i.html)
          delete i.html
        }
      files[prefix + 'scene.json'] = json(s)
    }
    if (a.comments) {
      const comments = this.threads(key).filter((t) => revisions.some((r) => r.revision === t.revision))
      for (const t of comments) {
        if (t.crop && a.captures) files['review/' + t.crop + '.png'] = this.blobs.get(t.crop)
        else delete t.crop
      }
      files['review/threads.json'] = json(comments)
    }
    files['manifest.json'] = json({
      format: 'workmat/1',
      name: p.name,
      tags: p.tags,
      revision,
      assets,
      revisions: revisions.map(({ revision, summary }) => ({ revision, summary })),
      checksums: sums(files),
    })
    return pack(files)
  }
  importProject(b: Buffer, g: Grant) {
    const files = unpack(b)
    const read = (k: string) => {
      check(Object.hasOwn(files, k), 'Missing ' + k)
      return JSON.parse(files[k].toString())
    }
    const m = manifest.parse(read('manifest.json'))
    check(m.format === 'workmat/1', 'Unsupported Workmat archive')
    delete files['manifest.json']
    verify(files, m.checksums)
    const meta = metadata.parse(m)
    const versions = m.revisions
    check(
      versions.every((entry, n) => n === 0 || entry.revision > versions[n - 1].revision),
      'History must be in revision order',
    )
    check(m.revision === versions.at(-1)?.revision, 'Invalid revision history')
    const key = randomUUID(),
      remap = new Map<number, number>()
    for (const [h, name] of Object.entries(m.assets)) {
      const data = files['assets/' + h]
      check(
        data && hash(data) === h && typeof name === 'string' && name.length <= 180,
        'Invalid project asset',
      )
      this.addAsset(key, name, data)
    }
    for (const r of versions) {
      const prefix = r.revision === m.revision ? '' : 'history/' + r.revision + '/'
      const s = scene.parse(read(prefix + 'scene.json'))
      for (const i of s.items)
        if (i.kind === 'html') {
          const page = files[prefix + 'pages/' + i.id + '.html']
          check(page, 'Missing HTML page')
          i.html = page.toString()
        }
      for (const h of refs(s)) check(Object.hasOwn(m.assets, h), 'Missing bundled asset')
      if (s.system) {
        const folder = 'systems/' + s.system.digest + '/'
        const sf = Object.fromEntries(
          Object.entries(files)
            .filter(([k]) => k.startsWith(folder))
            .map(([k, v]) => [k.slice(folder.length), v]),
        )
        const sys = readSystem(this.blobs, sf)
        check(
          sys.digest === s.system.digest && sys.id === s.system.id && sys.version === s.system.version,
          'System reference mismatch',
        )
        this.publish(sys, 'project')
      }
      if (!remap.size) this.create({ ...meta, name: meta.name.slice(0, 171) + ' · Copy' }, g, s, key)
      else this.commit(key, s, r.summary, g)
      check(!remap.has(r.revision), 'Duplicate revision')
      remap.set(r.revision, remap.size + 1)
    }
    if (files['review/threads.json']) {
      for (const t of z.array(thread).max(10000).parse(read('review/threads.json'))) {
        check(remap.has(t.revision), 'Invalid comment revision')
        t.revision = remap.get(t.revision)!
        if (t.crop) {
          const b = files['review/' + t.crop + '.png']
          check(b && media(b) === 'image/png' && this.blobs.put(b) === t.crop, 'Invalid capture')
        }
        this.writeThread(key, t)
      }
    }
    return this.getProject(key)
  }
}
