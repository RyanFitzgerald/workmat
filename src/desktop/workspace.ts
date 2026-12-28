import {
  statSync,
  statfsSync,
  readFileSync,
  renameSync,
  mkdirSync,
  existsSync,
  readdirSync,
  copyFileSync,
  realpathSync,
  rmSync,
} from 'node:fs'
import { join, relative, isAbsolute, dirname } from 'node:path'
import { randomUUID, randomBytes } from 'node:crypto'
import { check, rights, type Grant } from '../core/contract'
import { atomic, json, hash } from '../core/files'
import type { ClientInfo } from '../core/clients'
import type { PluginPrefs } from '../core/service'
import { Store } from '../core/store'

export type Credential = Grant & {
  key: string
  connection?: ClientInfo
  handle?: string
  sealed?: string
  entry?: string
}
export function permissions({ id, label, rights, projects, systems }: Grant): Grant {
  return { id, label, rights, projects, systems }
}
type Settings = {
  root: string
  theme: 'light' | 'dark' | 'system'
  clients: Credential[]
  launcher?: { digest: string; target: string; packaged: boolean }
  approved: string[]
  disabledStarters?: string[]
  // The digest is the version the user accepted on this computer.
  plugins?: PluginPrefs
  hosted: Record<string, string>
  port: number
}
export class Workspace {
  conf: Settings
  path: string
  constructor(public profile: string) {
    mkdirSync(profile, { recursive: true, mode: 0o700 })
    this.path = join(profile, 'preferences.json')
    this.conf = existsSync(this.path)
      ? JSON.parse(readFileSync(this.path, 'utf8'))
      : { root: join(profile, 'Library'), theme: 'system', clients: [], approved: [], hosted: {}, port: 0 }
  }
  save(patch: Partial<Settings> = {}) {
    const next = { ...this.conf, ...patch }
    atomic(this.path, json(next))
    this.conf = next
  }
  open(samples?: string) {
    const root = this.conf.root
    check(
      !existsSync(this.path) || existsSync(join(root, 'workmat.sqlite')),
      'The Workmat library is missing. Reconnect the drive or locate the library.',
    )
    const db = new Store(root, samples)
    if (!existsSync(this.path)) this.save()
    return db
  }
  auth(token: string) {
    if (!/^[a-f0-9]{64}$/.test(token)) return
    const client = this.conf.clients.find((g) => g.key === hash(token))
    if (client) return permissions(client)
  }
  prepare(input: Omit<Grant, 'id'>, id = randomUUID() as string) {
    check(
      input.label.trim().length && input.label.length < 90 && input.rights.every((r) => rights.includes(r)),
      'Invalid connection',
    )
    const token = randomBytes(32).toString('hex')
    const g = {
      id,
      key: hash(token),
      label: input.label.trim(),
      rights: input.rights,
      projects: input.projects,
      systems: input.systems,
    }
    return { token, credential: g as Credential }
  }
  grant(input: Grant) {
    const { token, credential } = this.prepare(input)
    this.save({ clients: [...this.conf.clients, credential] })
    return token
  }
  private backups(db: Store) {
    const folder = join(db.root, 'backups')
    if (!existsSync(folder)) return []
    return readdirSync(folder)
      .filter((name) => /^\d{4}-.*\.sqlite$/.test(name))
      .sort()
      .reverse()
      .map((name) => join(folder, name))
  }
  latestBackup(db: Store) {
    const latest = this.backups(db)[0]
    return latest ? statSync(latest).mtimeMs : undefined
  }
  backup(db: Store) {
    const folder = join(db.root, 'backups')
    mkdirSync(folder, { recursive: true })
    const dest = join(folder, new Date().toISOString().replaceAll(':', '-') + '.sqlite')
    db.run('VACUUM INTO ?', dest)
    for (const path of this.backups(db).slice(5)) rmSync(path)
    return dest
  }
  move(db: Store, parent: string, beforeCommit?: () => void) {
    const src = realpathSync(db.root),
      dest = join(realpathSync(parent), 'Workmat Library')
    const inside = (a: string, b: string) => {
      const r = relative(a, b)
      return !r || (!r.startsWith('..') && !isAbsolute(r))
    }
    check(
      !inside(src, dest) && !inside(dest, src) && !existsSync(dest),
      'Choose a separate folder without a Workmat Library.',
    )
    const stage = dest + '.' + randomUUID() + '.tmp'
    const files = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        check(entry.isDirectory() || entry.isFile(), 'Links and special files are not supported')
        const path = join(dir, entry.name)
        return entry.isDirectory() ? files(path) : [path]
      })
    const stats = statfsSync(parent)
    check(
      files(src).reduce((sum, f) => sum + statSync(f).size, 0) < stats.bavail * stats.bsize,
      'Insufficient disk space',
    )
    db.close()
    let opened: Store | undefined
    try {
      mkdirSync(stage, { mode: 0o700 })
      for (const f of files(src)) {
        const to = join(stage, relative(src, f))
        mkdirSync(dirname(to), { recursive: true })
        copyFileSync(f, to)
        check(hash(readFileSync(f)) === hash(readFileSync(to)), 'Copy verification failed')
      }
      beforeCommit?.()
      renameSync(stage, dest)
      opened = new Store(dest)
      check(opened.one('PRAGMA integrity_check').integrity_check === 'ok', 'Database verification failed')
      this.save({ root: dest })
      return opened
    } catch (e) {
      opened?.close()
      rmSync(stage, { force: true, recursive: true })
      throw e
    }
  }
}
