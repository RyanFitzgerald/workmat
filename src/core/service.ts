import { randomUUID } from 'node:crypto'
import {
  descriptions,
  schemas,
  check,
  failure,
  item,
  type Grant,
  type Args,
  type Tool,
  type Scene,
  type Item,
} from './contract'
import { place, overlaps } from './geometry'
import { Store, page, changed, unique, ref, checkSystemChange } from './store'
import { hash, json, bytes, MAX } from './files'
import { addStarter, starterFiles } from './starter'
import { version } from '../../package.json'
import { bundleApproved } from './components'
import { HtmlInboxes } from './inbox'
import { workmatLink } from './links'
import { linkColors } from './link-colors'
import { type System, buildSystem, exportSystem, importSystem, systemGuide } from './systems'

export type Preview = (tool: string, args: any, client: string) => Promise<any>
const writes = new Set([
  'project_manage',
  'system_bind',
  'system_apply',
  'system_publish',
  'scene_apply',
  'asset_put',
  'revision_restore',
  'comment_write',
  'project_import',
  'system_import',
])
export function allow(g: Grant, tool: Tool, a: any) {
  const need = (r: string) => check(g.rights.includes(r), 'This connection needs ' + r, 'FORBIDDEN')
  if (tool === 'workmat_info' || tool === 'system_guide') return
  if (a.projectId && g.projects) check(g.projects.includes(a.projectId), 'Project access denied', 'FORBIDDEN')
  const sid = a.systemId || a.manifest?.id || a.system?.id
  if (sid && g.systems) check(g.systems.includes(sid), 'System access denied', 'FORBIDDEN')
  if (tool === 'workmat_link') {
    if (a.systemId || (!a.projectId && g.rights.includes('systemRead'))) need('systemRead')
    else need('read')
    return
  }
  if (tool.startsWith('system_')) {
    need('systemRead')
    if (tool === 'system_apply' || a.draft) need('draft')
    if (tool === 'system_publish' || tool === 'system_import') need('publish')
    if (tool === 'system_export') need('systemExport')
    if (tool !== 'system_bind') return
  }
  if (tool.startsWith('asset_') && a.systemId) {
    check(!a.projectId, 'Choose a single asset scope')
    need('systemRead')
    need('draft')
    return
  }
  if (tool.startsWith('asset_') && !a.projectId) {
    check(!g.projects && !g.systems, 'Use a project-scoped asset', 'FORBIDDEN')
    if (g.rights.includes('draft')) return
  }
  need('read')
  if (tool === 'project_import' || (tool === 'project_manage' && ['create', 'duplicate'].includes(a.action)))
    check(!g.projects, 'Cannot create outside the project grant', 'FORBIDDEN')
  if (tool === 'comment_write') need('review')
  else if (writes.has(tool)) need('write')
  if (tool === 'project_export') need('export')
}
// A tool is discoverable when at least one of its operations is allowed.
// Actual calls still validate every argument, resource and revision in Service.call.
export function toolsFor(g?: Grant) {
  if (!g) return []
  return descriptions
    .filter(({ name }) => {
      const can = (args: object) => {
        try {
          allow(g, name as Tool, args)
          return true
        } catch (error) {
          if ((error as { code?: string }).code === 'FORBIDDEN') return false
          throw error
        }
      }
      if (name.startsWith('asset_')) {
        return (
          can({ projectId: g.projects?.[0] ?? 'project' }) || can({ systemId: g.systems?.[0] ?? 'system' })
        )
      }
      return can({})
    })
    .map((tool) => {
      if (tool.name === 'system_read' && !g.rights.includes('draft')) {
        const inputSchema = structuredClone(tool.inputSchema)
        delete inputSchema.properties!.draft
        return { ...tool, inputSchema }
      }
      if (tool.name !== 'project_manage' || !g.projects) return tool
      // A project-scoped client cannot add a project to its own grant.
      const inputSchema = structuredClone(tool.inputSchema)
      const action = inputSchema.properties!.action as { enum: string[] }
      action.enum = action.enum.filter((v) => !['create', 'duplicate'].includes(v))
      return {
        ...tool,
        description: 'Update, archive or recover a project in your current scope.',
        inputSchema,
      }
    })
}
export class Service {
  inboxes = new HtmlInboxes()
  views = new Map<string, any>()
  jobs = new Map<string, { client: string; projectId: string; status: string; result?: any }>()
  uploads = new Map<string, Buffer>()
  preview?: Preview
  changed?: (kind: string, subject?: string) => void
  linkOrigin?: string
  busy = false
  constructor(
    public store: Store,
    public componentPrefs: () => { approved: string[]; disabledStarters?: string[] } = () => ({
      approved: [],
    }),
  ) {}
  componentRuntime(s: System) {
    if (!s.manifest.components) return 'none'
    const prefs = this.componentPrefs()
    if (starterFiles(s)) return prefs.disabledStarters?.includes(s.digest) ? 'disabled' : 'built-in'
    return bundleApproved(prefs.approved, s) ? 'approved' : 'needs-approval'
  }
  call(tool: Tool, args: unknown, g: Grant, crop?: Buffer): any {
    check(!this.busy, 'Workspace is moving', 'BUSY')
    check(Object.hasOwn(schemas, tool), 'Unknown command')
    const a = schemas[tool].parse(args) as any
    allow(g, tool, a)
    const db = this.store,
      key = a.projectId
    if (!writes.has(tool) || a.preview) return this.read(tool, a, g)
    let notify = false
    const started = performance.now()
    const result = db.transaction(() => {
      const request = a.requestId ? hash(json([tool, a])) : ''
      if (request) {
        const row = db.one('SELECT hash,data FROM receipts WHERE client=? AND id=?', g.id, a.requestId)
        if (row) {
          check(row.hash === request, 'This request ID has different arguments', 'REQUEST_CONFLICT')
          return JSON.parse(row.data)
        }
      }
      const data = this.write(tool, a, g, crop)
      if (tool === 'scene_apply') data.elapsedMs = Math.round((performance.now() - started) * 100) / 100
      if (request)
        db.run('INSERT INTO receipts VALUES(?,?,?,?)', g.id, a.requestId, request, JSON.stringify(data))
      db.run(
        'INSERT INTO events(kind,subject,actor,created) VALUES(?,?,?,?)',
        tool,
        key || data.id || '',
        g.label,
        Date.now(),
      )
      notify = true
      return data
    })
    if (notify) this.changed?.(tool, key || result.id)
    return result
  }
  read(tool: Tool, a: any, g: Grant): any {
    const db = this.store,
      key = a.projectId,
      viewKey = g.id + ':' + key
    if (key) db.getProject(key)
    switch (tool) {
      case 'workmat_link': {
        const url = workmatLink(db, a)
        return { url, ...(this.linkOrigin && { web: this.linkOrigin + url.slice('workmat:/'.length) }) }
      }
      case 'workmat_info':
        return {
          version,
          protocol: 'workmat/1',
          sequence: db.sequence,
          permissions: g,
          limits: { items: 10000, operations: 2000, assetBytes: MAX, sceneBytes: 16000000 },
          ...(g.rights.includes('read') && g.rights.includes('write')
            ? {
                htmlInbox: this.inboxes.folder(g.id),
                htmlFiles:
                  'Copy UTF-8 .html files here. Use htmlFile with the filename only in scene_apply. Limit 4 MB each. Temporary copies are removed when Workmat quits.',
                assetFiles:
                  'Copy video, image or font files to the same folder. Use file with the filename only in asset_put. Limit 64 MiB each.',
              }
            : {}),
          coordinates: 'CSS pixels. Right and down are positive. Rectangles use x, y, width, height.',
          features: {
            systemVersioning: true,
            render: !!this.preview,
            network: false,
            pageScripts: false,
            components:
              'Workmat loads enabled bundles automatically. Use data-wm-component without script tags. Built-in components run with page scripts off. Check system_read.componentRuntime.',
          },
          help: 'Use workmat_link to share a desktop link. Start with project_list or project_manage. Read system_guide before you create a design system.',
        }
      case 'project_list':
        return db.list(a, g)
      case 'revision_list':
        return page(db.history(key), a, String(db.getProject(key).revision))
      case 'revision_diff':
        return changed(db.scene(key, a.from), db.scene(key, a.to))
      case 'scene_read': {
        const p = db.getProject(key),
          revision = a.revision || p.revision
        const { items, ...settings } = db.scene(key, revision)
        const rows = place({ items })
          .filter((i) => (!a.ids || a.ids.includes(i.id)) && (!a.region || overlaps(i.world, a.region)))
          .map(({ html, text, ...i }) => {
            if (a.source) return { ...i, html, text }
            if (g.id !== 'desktop') return i
            const { id, name, parent, world, masked, depth, rect, z, visible, ...paint } = i
            return {
              ...i,
              text,
              paint: hash(json([html, text, paint, i.viewport || rect.slice(2), settings.system?.digest])),
            }
          })
        return { ...settings, projectId: key, name: p.name, revision, ...page(rows, a, String(revision)) }
      }
      case 'comment_list':
        return page(
          db
            .threads(key)
            .filter(
              (c) =>
                (!a.itemId || c.itemId === a.itemId) &&
                (!a.revision || c.revision === a.revision) &&
                (a.done === undefined || a.done === c.done),
            ),
          a,
          String(db.sequence),
        )
      case 'comment_context': {
        const ctx = db.context(key, a.commentId)
        return this.preview ? this.preview(tool, { ...a, ctx }, g.id) : ctx
      }
      case 'view_get':
        return this.views.get(viewKey) || { camera: [0, 0, 1], tool: 'pan', overlays: true }
      case 'view_set': {
        const next = { ...this.views.get(viewKey), ...a }
        const scene = db.scene(key)
        if (a.camera || a.focus === null) {
          delete next.focus
          delete next.slide
        }
        if (a.focus) {
          check(
            scene.items.some((i: Item) => i.id === a.focus && i.kind !== 'group'),
            'Unknown frame',
          )
          delete next.slide
        }
        if (a.slide !== undefined) {
          check(scene.slides?.[a.slide], 'Unknown slide')
          delete next.focus
        }
        if (a.focus !== undefined || a.slide !== undefined || a.camera) next.scroll = a.scroll
        next.tool ??= 'pan'
        next.overlays ??= true
        this.views.set(viewKey, next)
        return next
      }
      case 'asset_read': {
        const row = db.asset(key || (a.systemId ? 'system:' + a.systemId : ''), a.assetId)
        const data = a.bytes
          ? db.blobs
              .get(a.assetId)
              .subarray(a.offset || 0, (a.offset || 0) + (a.length || 1000000))
              .toString('base64')
          : undefined
        const references = key
          ? db
              .scene(key)
              .items.filter((i) => JSON.stringify(i).includes(a.assetId))
              .map((i) => i.id)
          : []
        return { ...row, scope: undefined, base64: data, references }
      }
      case 'system_guide':
        return systemGuide
      case 'system_list':
        return db.systems(a, g)
      case 'system_read': {
        const s = a.draft ? db.draft(a.systemId) : db.system(a.systemId, a.version, a.digest)
        check(
          s,
          'No draft found. Publishing removes the draft. For the latest published version call system_read with systemId only. For a specific version include version and digest.',
        )
        if (a.file) {
          check(Object.hasOwn(s.files, a.file), 'Unknown file')
          return { file: a.file, base64: db.blobs.get(s.files[a.file]).toString('base64') }
        }
        return { ...s, componentRuntime: this.componentRuntime(s) }
      }
      case 'system_diff': {
        const first = db.system(a.systemId, a.from),
          second = db.system(a.systemId, a.to)
        const changes = (l: any, r: any) =>
          Array.from(new Set([...Object.keys(l), ...Object.keys(r)])).filter((k) => l[k] !== r[k])
        const vars = (o: any) => Object.assign({}, ...Object.values(o.tokens))
        const affected = db
          .all(
            "SELECT p.id,r.data FROM projects p JOIN revisions r ON p.id=r.project AND p.revision=r.revision WHERE json_extract(r.data,'$.system.digest')=?",
            first.digest,
          )
          .filter((p) => !g.projects || g.projects.includes(p.id))
          .map((p) => ({
            projectId: p.id,
            frames: JSON.parse(p.data)
              .items.filter((i: Item) => i.kind === 'html')
              .map((i: Item) => i.id),
          }))
        return {
          files: changes(first.files, second.files),
          tokens: changes(vars(first), vars(second)),
          affected,
        }
      }
      case 'system_bind':
        return this.bind(a, g)
      case 'system_export':
        return {
          mime: 'application/zip',
          base64: exportSystem(db.blobs, db.system(a.systemId, a.version)).toString('base64'),
        }
      case 'project_export':
        if (!a.format || a.format === 'workmat') {
          for (const r of a.history ? db.history(key) : [{ revision: a.revision }]) {
            const sys = db.scene(key, r.revision).system
            if (sys) allow(g, 'system_export', { systemId: sys.id })
          }
          return { mime: 'application/zip', base64: db.exportProject(a).toString('base64') }
        }
      // fall through for PNG and PDF
      case 'preview_interact':
      case 'inspect':
      case 'render': {
        check(this.preview, 'Preview service is offline')
        const view = tool === 'project_export' ? undefined : this.views.get(viewKey)
        const payload = { ...a, view, revision: a.revision || db.getProject(key).revision }
        if (tool === 'render' && view) {
          if (!a.itemId && !a.region) {
            payload.itemId = view.focus ?? db.scene(key, payload.revision).slides?.[view.slide]
            if (!payload.itemId && view.camera) {
              const [x, y, z] = view.camera
              payload.region = [x, y, 1440 / z, 900 / z]
              payload.scale = a.scale || z
            }
          }
        }
        if (a.async) {
          check(this.jobs.size < 100, 'Too many jobs')
          const jobId = randomUUID(),
            job = { client: g.id, projectId: key, status: 'running' }
          this.jobs.set(jobId, job)
          this.preview(tool, payload, g.id).then(
            (result) => {
              if (job.status === 'running') Object.assign(job, { result, status: 'ready' })
            },
            (err) => Object.assign(job, { status: 'failed', result: failure(err) }),
          )
          setTimeout(() => this.jobs.delete(jobId), 120000).unref()
          return { jobId }
        }
        return this.preview(tool, payload, g.id)
      }
      case 'job_get': {
        const job = this.jobs.get(a.jobId)
        check(job?.client === g.id && (!g.projects || g.projects.includes(job.projectId)), 'Unknown job')
        if (a.cancel) {
          job.status = 'cancelled'
          delete job.result
        }
        return { status: job.status, result: job.result }
      }
    }
  }
  private bind(a: Args<'system_bind'>, g: Grant) {
    const db = this.store
    db.checkBase(a.projectId, a.baseRevision)
    const before = db.scene(a.projectId)
    const next = {
      ...before,
      items: before.items.map((item) => ({ ...item })),
      system: a.system || undefined,
    }
    checkSystemChange(db, before, next)
    const pin = next.system
    check(!a.linkColors || pin, 'Color linking requires a design system')
    const colors =
      a.linkColors && pin
        ? linkColors(next, db.system(pin.id, pin.version, pin.digest).tokens.color || {})
        : undefined
    const result = a.preview
      ? changed(before, db.validate(a.projectId, next))
      : db.commit(a.projectId, next, a.summary || 'Change design system', g)
    if (!pin) return result
    const framesWithoutVariables = next.items
      .filter(
        (i) => i.kind === 'html' && !/var\(\s*--/i.test(i.html!) && !i.html!.includes('data-wm-component'),
      )
      .map((i) => i.id)
    return { ...result, colors, framesWithoutVariables }
  }
  write(tool: Tool, a: any, g: Grant, crop?: Buffer): any {
    const db = this.store,
      key = a.projectId
    switch (tool) {
      case 'project_manage': {
        if (a.action === 'create') return db.create(a, g, undefined, key)
        check(key, 'Supply projectId')
        const p = db.getProject(key)
        if (a.action === 'duplicate') {
          const copy = { id: randomUUID() }
          for (const row of db.all('SELECT * FROM assets WHERE scope=?', key))
            db.run(
              'INSERT OR IGNORE INTO assets VALUES(?,?,?,?,?)',
              row.id,
              copy.id,
              row.name,
              row.mime,
              row.size,
            )
          return db.create(
            { ...p, name: a.name || p.name.slice(0, 170) + ' · Copy' },
            g,
            db.scene(key),
            copy.id,
          )
        }
        if (a.action === 'archive' || a.action === 'recover') p.archived = a.action === 'archive'
        if (a.name) p.name = a.name
        p.tags = unique([...(a.tags || p.tags), ...(a.addTags || [])]).filter(
          (t) => !a.removeTags?.some((s: string) => s.toLowerCase() === t.toLowerCase()),
        )
        db.metadata(p)
        return db.getProject(key)
      }
      case 'system_bind':
        return this.bind(a, g)
      case 'scene_apply':
      case 'revision_restore': {
        db.checkBase(key, a.baseRevision)
        const s = db.scene(key, tool === 'revision_restore' ? a.revision : undefined)
        if (tool === 'scene_apply') apply(s, a.operations, (name) => this.inboxes.html(g.id, name))
        return db.commit(
          key,
          s,
          a.summary ||
            (
              {
                scene_apply: 'Update canvas',
                revision_restore: 'Restore revision ' + a.revision,
              } as any
            )[tool],
          g,
        )
      }
      case 'asset_put': {
        if (key) db.getProject(key)
        const scope = key || (a.systemId ? 'system:' + a.systemId : '')
        check((a.file === undefined) !== (a.base64 === undefined), 'Supply base64 or file, not both')
        if (a.file !== undefined) {
          check(!a.uploadId, 'Send chunks as base64')
          return db.addAsset(scope, a.name, this.inboxes.read(g.id, a.file, MAX))
        }
        const part = bytes(a.base64),
          upload = g.id + ':' + scope + ':' + a.uploadId
        let data = part
        if (a.uploadId) {
          const before = this.uploads.get(upload) || Buffer.alloc(0)
          check(
            before.length === (a.offset || 0) && before.length + part.length <= MAX,
            'Wrong offset or size',
          )
          data = Buffer.concat([before, part])
          if (!a.final) {
            check(this.uploads.has(upload) || this.uploads.size < 4, 'Too many uploads')
            this.uploads.set(upload, data)
            return { offset: data.length }
          }
          this.uploads.delete(upload)
        }
        return db.addAsset(scope, a.name, data)
      }
      case 'comment_write':
        return db.comment(a, g, crop)
      case 'system_apply': {
        const old = db.draft(a.manifest.id)
        check((old?.draft || 0) === a.baseDraft, 'Draft changed', 'REVISION_CONFLICT')
        for (const h of Object.values(a.files || {})) {
          const scoped = 'system:' + a.manifest.id
          const global =
            !g.systems && !g.projects && db.one("SELECT 1 FROM assets WHERE id=? AND scope=''", h)
          db.asset(global ? '' : scoped, h as string)
        }
        const input = a.starterComponents ? addStarter(db, old, a) : a
        const s = buildSystem(db.blobs, { ...input, files: input.files || {} })
        s.draft = a.baseDraft + 1
        db.run('INSERT OR REPLACE INTO drafts VALUES(?,?)', s.id, JSON.stringify(s))
        return { ...ref(s), draft: s.draft, warnings: s.warnings }
      }
      case 'system_publish': {
        if (a.action && a.action !== 'publish') {
          db.system(a.systemId)
          db.run('UPDATE systems SET archived=? WHERE id=?', a.action === 'archive' ? 1 : 0, a.systemId)
          return { id: a.systemId, action: a.action }
        }
        const s = db.draft(a.systemId)
        check(s && s.draft === a.baseDraft, 'Draft changed', 'REVISION_CONFLICT')
        const result = db.publish(s)
        db.run('DELETE FROM drafts WHERE id=?', s.id)
        return result
      }
      case 'project_import': {
        const copy = db.importProject(bytes(a.base64), g)
        for (const { revision } of db.history(copy.id)) {
          const sys = db.scene(copy.id, revision).system
          if (sys) allow(g, 'system_import', { systemId: sys.id })
        }
        return copy
      }
      case 'system_import': {
        const s = importSystem(db.blobs, bytes(a.base64))
        allow(g, tool, { systemId: s.id })
        return db.publish(s)
      }
    }
  }
}
function apply(s: Scene, ops: any[], readHtml: (name: string) => string) {
  let fileBytes = 0
  const items = new Map(s.items.map((i) => [i.id, i]))
  for (const { op, htmlFile, ...v } of ops) {
    if (htmlFile !== undefined) {
      check(v.html === undefined, 'Supply html or htmlFile, not both')
      check((op === 'create' ? v.kind : items.get(v.id)?.kind) === 'html', 'htmlFile requires an HTML frame')
      v.html = readHtml(htmlFile)
      fileBytes += Buffer.byteLength(v.html)
      check(fileBytes <= 16_000_000, 'HTML files exceed 16 MB per batch')
    }
    if (op === 'layout') {
      Object.assign(s, v)
      continue
    }
    if (op === 'create') {
      const i = item.parse({ ...v, id: v.id || randomUUID() })
      check(!items.has(i.id), 'Item already exists')
      items.set(i.id, i)
      continue
    }
    const i = items.get(v.id)
    check(i, 'Unknown item ' + v.id)
    check(!i.locked || (op === 'update' && v.locked === false), 'Unlock this item before changing it')
    if (op === 'remove') items.delete(v.id)
    if (op === 'update') Object.assign(i, v)
    if (op === 'patch') {
      check(
        i.html && i.html.indexOf(v.find) >= 0 && i.html.indexOf(v.find) === i.html.lastIndexOf(v.find),
        'Expected one literal match',
        'PATCH_CONFLICT',
      )
      i.html = i.html.replace(v.find, () => v.replace)
    }
  }
  s.items = [...items.values()]
}
