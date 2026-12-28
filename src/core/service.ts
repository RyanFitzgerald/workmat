import { randomUUID } from 'node:crypto'
import {
  getDescriptions,
  schemas,
  check,
  failure,
  item,
  tools,
  answer,
  owner,
  type Question,
  type Grant,
  type Args,
  type Tool,
  type Scene,
  type Item,
} from './contract'
import { bounds, place, overlaps } from './geometry'
import { Store, page, changed, unique, ref, checkSystemChange, itemPaint } from './store'
import { hash, json, bytes, MAX } from './files'
import { answerWait, nextStep, optionItems, status } from './questions'
import { addStarter, starterFiles } from './starter'
import { version } from '../../package.json'
import { bundleApproved, isRecord } from './components'
import { HtmlInboxes } from './inbox'
import { workmatLink } from './links'
import { linkColors } from './link-colors'
import { type System, buildSystem, exportSystem, importSystem, systemGuide } from './systems'
import {
  builtIns,
  maxSource,
  parsePlugin,
  pluginGuide,
  pluginInput,
  pluginResult,
  pluginTools,
  type Plugin,
  type PluginRun,
  type PluginState,
} from './plugins'

export type Preview = (tool: string, args: any, client: string) => Promise<any>
// Runs one action in the sandbox. Every command it sends comes back through tool.
export type Runner = (
  source: string,
  payload: { action: string; [key: string]: unknown },
  tool: (name: string, args: unknown) => Promise<any>,
) => Promise<{ result: unknown; logs: string[] }>
export type PluginPrefs = Record<string, { digest: string; on: boolean; auto: string[] }>
const writes = new Set([
  'project_manage',
  'system_bind',
  'system_apply',
  'system_publish',
  'scene_apply',
  'asset_put',
  'revision_restore',
  'comment_write',
  'question_ask',
  'project_import',
  'system_import',
  'plugin_apply',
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
  if (tool === 'plugin_guide' || (tool === 'plugin_call' && a.draft)) need('write')
  if (tool === 'project_import' || (tool === 'project_manage' && ['create', 'duplicate'].includes(a.action)))
    check(!g.projects, 'Cannot create outside the project grant', 'FORBIDDEN')
  if (tool === 'comment_write' || tool === 'question_ask') need('review')
  else if (writes.has(tool)) need('write')
  if (tool === 'project_export') need('export')
}
// A tool is discoverable when at least one of its operations is allowed.
// Actual calls still validate every argument, resource and revision in Service.call.
export function toolsFor(g?: Grant) {
  if (!g) return []
  return getDescriptions()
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
  runner?: Runner
  // The latest run of each action in a project. Kept until Workmat quits.
  runs = new Map<string, PluginRun & { plugin: string; action: string; projectId: string }>()
  changed?: (kind: string, subject?: string) => void
  linkOrigin?: string
  busy = false
  constructor(
    public store: Store,
    public componentPrefs: () => {
      approved: string[]
      disabledStarters?: string[]
      plugins?: PluginPrefs
    } = () => ({ approved: [] }),
  ) {}
  componentRuntime(s: System) {
    if (!s.manifest.components) return 'none'
    const prefs = this.componentPrefs()
    if (starterFiles(s)) return prefs.disabledStarters?.includes(s.digest) ? 'disabled' : 'built-in'
    return bundleApproved(prefs.approved, s) ? 'approved' : 'needs-approval'
  }
  call(tool: Tool, args: unknown, g: Grant, crop?: Buffer, signal?: AbortSignal): any {
    check(!this.busy, 'Workspace is moving', 'BUSY')
    check(Object.hasOwn(schemas, tool), 'Unknown command')
    const a = schemas[tool].parse(args) as any
    allow(g, tool, a)
    const db = this.store,
      key = a.projectId
    if (!writes.has(tool) || a.preview) return this.read(tool, a, g, signal)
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
  read(tool: Tool, a: any, g: Grant, signal?: AbortSignal): any {
    const db = this.store,
      key = a.projectId,
      viewKey = g.id + ':' + key
    if (key) db.getProject(key)
    switch (tool) {
      case 'workmat_link':
        return this.link(a)
      case 'workmat_info':
        return {
          version,
          protocol: 'workmat/1',
          sequence: db.sequence,
          permissions: g,
          questions: g.rights.includes('read')
            ? [...db.pending()]
                .filter(([projectId]) => !g.projects || g.projects.includes(projectId))
                .map(([projectId, pending]) => ({ projectId, ...pending }))
            : undefined,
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
      case 'revision_diff': {
        const from = db.sceneView(key, a.from),
          to = db.sceneView(key, a.to)
        return changed(from.scene, to.scene, from.placed, to.placed)
      }
      case 'scene_read': {
        const p = db.getProject(key),
          revision = a.revision || p.revision
        const view = a.scene ? undefined : db.sceneView(key, revision)
        const s = (a.scene as Scene) || view!.scene
        const { items: _items, ...settings } = s
        const placed = view ? view.placed : place(s)
        const paints = view ? (view.paints ??= new Map()) : undefined
        const rows = placed
          .filter((i) => (!a.ids || a.ids.includes(i.id)) && (!a.region || overlaps(i.world, a.region)))
          .map((placedItem) => {
            const { html, text, ...i } = placedItem
            if (a.source) return { ...i, html, text }
            if (g.id !== 'desktop') return i
            let paint = paints?.get(placedItem.id)
            if (!paint) {
              paint = itemPaint(placedItem, settings.system?.digest)
              paints?.set(placedItem.id, paint)
            }
            return { ...i, text, paint }
          })
        // Agents see what needs attention without a separate call.
        const feedback = g.id !== 'desktop' && {
          openComments: db.openComments(key) || undefined,
          questions: db.pending(key).get(key),
        }
        return {
          ...settings,
          projectId: key,
          name: p.name,
          revision,
          ...feedback,
          ...page(rows, a, String(revision)),
        }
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
      case 'question_list': {
        const rows = db.questions(key).filter((q) => !a.questionId || q.id === a.questionId)
        check(!a.questionId || rows.length, 'Unknown question', 'NOT_FOUND')
        check(!a.wait || a.questionId, 'Supply questionId to wait for an answer')
        if (a.wait && status(rows[0]) === 'waiting')
          return this.untilAnswered(a.questionId, g.label, signal).then(() =>
            this.read(tool, { ...a, wait: false }, g),
          )
        const { items, cursor } = page(rows, a, String(db.sequence))
        return { items: items.map((q) => this.describe(key, q)), cursor }
      }
      case 'comment_context': {
        const ctx = db.context(key, a.commentId)
        return this.preview ? this.preview(tool, { ...a, ctx }, g.id) : ctx
      }
      case 'view_get':
        return this.views.get(viewKey) || { camera: [0, 0, 1], tool: 'pan', overlays: true }
      case 'view_set': {
        const next = { ...this.views.get(viewKey), ...a }
        const scene = db.sceneView(key).scene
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
        this.views.delete(viewKey)
        this.views.set(viewKey, next)
        if (this.views.size > 500) this.views.delete(this.views.keys().next().value!)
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
      case 'plugin_guide':
        return pluginGuide
      case 'plugin_list': {
        const items = this.plugins(g).filter((p) => !a.pluginId || p.id === a.pluginId)
        check(!a.pluginId || items.length, 'Unknown plugin', 'NOT_FOUND')
        return {
          items: items.map(({ id, manifest, digest, on, builtIn, review }) => {
            const { name, description, access, actions } = manifest
            return {
              id,
              name,
              description,
              access,
              on,
              builtIn,
              digest,
              waiting: review && (review.update ? 'Update needs approval' : 'Needs approval'),
              actions: Object.entries(actions).map(([action, spec]) => ({ action, ...spec })),
              source: a.pluginId ? this.saved(id).source : undefined,
            }
          }),
        }
      }
      case 'plugin_call':
        return this.runPlugin(a, g)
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
  private link(a: Args<'workmat_link'>) {
    const url = workmatLink(this.store, a)
    return { url, ...(this.linkOrigin && { web: this.linkOrigin + url.slice('workmat:/'.length) }) }
  }
  private ask(a: Args<'question_ask'>, g: Grant) {
    const db = this.store,
      key = a.projectId
    check(a.question && a.why && a.options, 'Supply question, why and options')
    check(new Set(a.options).size === a.options.length, 'Each option must be a different item')
    const [open] = db.pending(key).get(key)?.waitingOnUser || []
    check(
      !open,
      'This project has an open question. Read it with question_list. Close it if the user answered in chat.',
      'QUESTION_OPEN',
      { questionId: open },
    )
    const { revision } = db.getProject(key),
      items = place(db.scene(key))
    for (const option of a.options)
      check(
        items.some((i) => i.id === option && !i.hidden),
        'Unknown or hidden option ' + option,
      )
    const q = db.writeQuestion(key, {
      id: randomUUID(),
      question: a.question,
      why: a.why,
      options: a.options,
      revision,
      author: g.label,
      created: Date.now(),
    })
    return { questionId: q.id, status: 'waiting', ...this.link({ projectId: key }), next: nextStep(q) }
  }
  private closeQuestion(a: Args<'question_ask'>, g: Grant) {
    const q = this.store.questions(a.projectId).find((q) => q.id === a.questionId)
    check(q, 'Unknown question', 'NOT_FOUND')
    check(!q.closed, 'This question is closed')
    // Only the user can answer. A note records an answer they gave somewhere else.
    check(
      q.answer || a.note,
      'The user has not answered here. Add a note that says why you are closing this.',
    )
    q.closed = { by: g.label, at: Date.now(), note: a.note }
    this.store.writeQuestion(a.projectId, q)
    this.settle(q.id)
    return { questionId: q.id, status: 'closed' }
  }
  // Only the desktop window calls this. No tool can answer a question.
  answer(projectId: string, questionId: string, input: unknown) {
    check(!this.busy, 'Workspace is moving', 'BUSY')
    const db = this.store
    const q = db.questions(projectId).find((q) => q.id === questionId)
    check(q, 'Unknown question', 'NOT_FOUND')
    check(status(q) === 'waiting', 'This question is no longer open')
    const given = answer.parse(input)
    check(!given.picked || q.options.includes(given.picked), 'Unknown option')
    db.transaction(() => {
      db.writeQuestion(projectId, { ...q, answer: { ...given, at: Date.now() } })
      db.run(
        'INSERT INTO events(kind,subject,actor,created) VALUES(?,?,?,?)',
        'question_answer',
        projectId,
        owner.label,
        Date.now(),
      )
    })
    this.changed?.('question_answer', projectId)
    return { received: this.settle(questionId) }
  }
  // Agents that are waiting for an answer now.
  private waiting = new Map<string, Map<() => void, string>>()
  private settle(questionId: string) {
    const agents = [...(this.waiting.get(questionId) || [])]
    for (const [done] of agents) done()
    return unique(agents.map(([, label]) => label))
  }
  private untilAnswered(questionId: string, label: string, signal?: AbortSignal) {
    return new Promise<void>((resolve) => {
      const agents = this.waiting.get(questionId) || new Map<() => void, string>()
      this.waiting.set(questionId, agents)
      const done = () => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', done)
        agents.delete(done)
        if (!agents.size) this.waiting.delete(questionId)
        resolve()
      }
      const timer = setTimeout(done, answerWait)
      timer.unref?.()
      agents.set(done, label)
      // The agent left or cancelled the call.
      if (signal?.aborted) done()
      else signal?.addEventListener('abort', done)
    })
  }
  private describe(key: string, q: Question) {
    const db = this.store,
      state = status(q)
    if (state === 'closed') return { ...q, status: state }
    const asked = db.sceneView(key, q.revision),
      now = db.sceneView(key),
      ids = new Set(
        [...optionItems(asked.scene, q.options), ...optionItems(now.scene, q.options)].map((i) => i.id),
      )
    return {
      ...q,
      status: state,
      // Options that were edited, moved or removed after the question.
      changed: changed(asked.scene, now.scene, asked.placed, now.placed).ids.filter((id) => ids.has(id)),
      comments: db
        .threads(key)
        .filter((t) => !t.done && t.itemId && ids.has(t.itemId))
        .map(({ id, itemId, body, local, elementId }) => ({ commentId: id, itemId, body, local, elementId })),
      ...(state === 'waiting' && this.link({ projectId: key })),
      next: nextStep(q),
    }
  }
  private pluginRow(id: string) {
    return this.store.one('SELECT * FROM plugins WHERE id=?', id)
  }
  private loadPlugin(digest: string): Plugin | undefined {
    if (!this.store.blobs.has(digest)) return
    const data = this.store.blobs.get(digest)
    // The user accepted these exact bytes. Never run a file that changed on disk.
    return hash(data) === digest ? parsePlugin(data.toString()) : undefined
  }
  // The latest version on this computer. The user may not have accepted it.
  saved(id: string): Plugin {
    const plugin =
      builtIns.find((p) => p.manifest.id === id) || this.loadPlugin(this.pluginRow(id)?.digest || '')
    check(plugin, 'Unknown plugin', 'NOT_FOUND')
    return plugin
  }
  // The version that may run. A plugin that is off has none.
  private accepted(id: string): Plugin | undefined {
    const pref = this.componentPrefs().plugins?.[id]
    if (!pref?.on) return
    return builtIns.find((p) => p.manifest.id === id) || this.loadPlugin(pref.digest)
  }
  // An agent sees the plugins that are on and the ones it saved itself.
  plugins(g: Grant, projectId?: string, revision?: number): PluginState[] {
    const prefs = this.componentPrefs().plugins || {}
    const rows = [
      ...builtIns.map((p) => ({ id: p.manifest.id, digest: p.digest, actor: 'Workmat', client: '' })),
      ...this.store.all('SELECT id,digest,actor,client FROM plugins ORDER BY updated DESC'),
    ]
    return rows.flatMap((row) => {
      const saved = row.client === '' ? this.saved(row.id) : this.loadPlugin(row.digest)
      if (!saved) return []
      const builtIn = row.client === '',
        live = this.accepted(row.id),
        known = builtIn || prefs[row.id]?.digest === row.digest
      if (g.id !== 'desktop' && !live && row.client !== g.id) return []
      const runs = projectId
        ? [...this.runs.values()].filter((r) => r.plugin === row.id && r.projectId === projectId)
        : []
      return {
        id: row.id,
        manifest: (live || saved).manifest,
        digest: saved.digest,
        builtIn,
        on: !!live,
        auto: (live && prefs[row.id]?.auto) || [],
        by: row.actor,
        review: known ? undefined : { manifest: saved.manifest, update: !!prefs[row.id]?.digest },
        runs: Object.fromEntries(
          runs.map(({ plugin: _plugin, action, projectId, ...run }) => {
            const item = (r?: number) => {
              const found = this.store.sceneView(projectId, r).byId.get(run.itemId!) ?? null
              return hash(json(found))
            }
            return [action, { ...run, stale: !!run.itemId && item(run.revision) !== item(revision) }]
          }),
        ),
      }
    })
  }
  // A run can do only what both the plugin and its caller may do, and only in this project.
  // An automatic run cannot edit, so a page change never starts a loop.
  async runPlugin(a: Args<'plugin_call'>, g: Grant, auto = false) {
    const db = this.store
    check(this.runner, 'Plugins are offline')
    check(
      !a.draft || this.plugins(g).some((p) => p.id === a.pluginId),
      'Unknown plugin. Save it with plugin_apply first.',
      'NOT_FOUND',
    )
    const plugin = a.draft ? this.saved(a.pluginId) : this.accepted(a.pluginId)
    check(
      plugin,
      'This plugin is off or does not exist. The user can turn it on in the Plugins sidebar.',
      'PLUGIN_OFF',
    )
    const { manifest, digest, source } = plugin
    check(Object.hasOwn(manifest.actions, a.action), 'Unknown action ' + a.action)
    const action = manifest.actions[a.action]
    check(!auto || action.auto, 'This action cannot run automatically')
    const project = db.getProject(a.projectId),
      before = db.scene(a.projectId, a.revision)
    let revision = a.revision || project.revision
    const found = a.itemId ? place(before).find((i) => i.id === a.itemId) : undefined
    check(found || !action.frame, a.itemId ? 'Unknown frame' : 'Supply itemId, the frame to run on')
    check(found?.kind !== 'group', 'Choose a frame, not a group')
    const input = pluginInput(action.input, a.input)
    const access = new Set(auto ? ['read'] : ['read', ...manifest.access])
    if (auto && manifest.access.includes('systemRead')) access.add('systemRead')
    const pin = before.system
    const grant: Grant = {
      id: 'plugin-' + manifest.id + (a.draft ? '-test' : ''),
      // The suffix stops a plugin from signing its edits as a person or an agent.
      label: manifest.name + ' · plugin',
      rights: g.rights.filter((r) => access.has(r)),
      projects: [a.projectId],
      systems: pin && (!g.systems || g.systems.includes(pin.id)) ? [pin.id] : [],
    }
    let scene = a.draft ? before : undefined,
      calls = 0
    const touched = new Set<string>()
    const tool = async (name: string, args: unknown) => {
      check(pluginTools.includes(name as Tool), 'Plugins cannot use ' + name, 'FORBIDDEN')
      check(++calls <= 300, 'A run can use up to 300 commands')
      check(isRecord(args), 'Pass an object to ' + name)
      const need = {
        scene_apply: 'write',
        asset_put: 'write',
        comment_write: 'review',
        system_read: 'systemRead',
      }
      const right = (need as Record<string, string>)[name]
      check(!right || access.has(right), 'Add "' + right + '" to access to use ' + name, 'FORBIDDEN')
      check(
        a.draft || this.accepted(a.pluginId)?.digest === digest,
        'This plugin was turned off',
        'PLUGIN_OFF',
      )
      const command = name as Tool,
        fields = tools[command][1]
      let next: Record<string, unknown> = { ...args }
      if (command === 'system_read') {
        check(pin, 'This project has no design system')
        next = { file: args.file, systemId: pin.id, version: pin.version, digest: pin.digest }
      } else next.projectId = a.projectId
      if ('baseRevision' in fields)
        Object.assign(next, {
          baseRevision: revision,
          requestId: randomUUID(),
          summary: args.summary ?? action.title,
        })
      else if ('revision' in fields && command !== 'comment_list') next.revision ??= revision
      if (!scene) {
        const result = await this.call(command, next, grant)
        if (command === 'scene_apply') {
          revision = result.revision
          for (const id of result.ids) touched.add(id)
        }
        return result
      }
      // A test works on a copy in memory. Nothing reaches the library.
      const parsed = schemas[command].parse(next) as any
      allow(grant, command, parsed)
      check(command !== 'asset_put', 'A test cannot add files. Turn the plugin on to try this.')
      if (command === 'comment_write') return { id: randomUUID(), ...parsed, done: false, replies: [] }
      if (command !== 'scene_apply') return this.read(command, { ...parsed, scene }, grant)
      const draft = structuredClone(scene)
      apply(draft, parsed.operations, (file) => this.inboxes.html(grant.id, file))
      const valid = db.validate(a.projectId, draft),
        diff = changed(scene, valid)
      scene = valid
      for (const id of diff.ids) touched.add(id)
      return { projectId: a.projectId, revision, ...diff }
    }
    const run: PluginRun = {
      by: g.label,
      auto: auto || undefined,
      at: Date.now(),
      itemId: a.itemId,
      revision,
      changed: [],
    }
    try {
      const frame = found && {
        ...found,
        viewport: found.viewport || [Math.ceil(found.rect[2]), Math.ceil(found.rect[3])],
      }
      const { result, logs } = await this.runner(
        source,
        { action: a.action, frame, input, project: { id: project.id, name: project.name, revision } },
        tool,
      )
      const output = pluginResult.safeParse(result)
      check(output.success, 'Invalid result. ' + (output.error && failure(output.error).message))
      Object.assign(run, output.data)
      run.findings = run.findings?.map((f) => ({ ...f, itemId: f.itemId ?? a.itemId }))
      run.changed = [...touched]
      if (!scene) return { ...run, revision }
      const areas = place(scene).filter((i) => touched.has(i.id) && !i.hidden && i.kind !== 'group')
      const image =
        areas.length && this.preview
          ? await this.preview(
              'render',
              { projectId: a.projectId, scene, region: bounds(areas.map((i) => i.world)) },
              grant.id,
            )
          : undefined
      return { ...run, draft: true, saved: false, logs, png: image?.png }
    } catch (e) {
      run.error = failure(e).message
      run.changed = [...touched]
      throw e
    } finally {
      if (!a.draft) {
        const slot = [a.pluginId, a.action, a.projectId].join('/')
        // An older run can finish last. Keep the newer result.
        if ((this.runs.get(slot)?.at ?? 0) <= run.at) {
          this.runs.delete(slot)
          this.runs.set(slot, { ...run, plugin: a.pluginId, action: a.action, projectId: a.projectId })
          if (this.runs.size > 500) this.runs.delete(this.runs.keys().next().value!)
        }
        this.changed?.('plugin_call', a.projectId)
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
        if (a.action === 'archive' || a.action === 'recover') {
          p.archived = a.action === 'archive'
          if (p.archived) {
            for (const k of this.views.keys()) if (k.endsWith(':' + key)) this.views.delete(k)
            for (const [k, v] of this.runs) if (v.projectId === key) this.runs.delete(k)
          }
        }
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
        const prev = db.sceneView(key, a.baseRevision)
        const s = structuredClone(
          tool === 'revision_restore' ? db.sceneView(key, a.revision).scene : prev.scene,
        )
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
          prev,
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
      case 'question_ask':
        return a.action === 'close' ? this.closeQuestion(a, g) : this.ask(a, g)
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
      case 'plugin_apply': {
        check((a.file === undefined) !== (a.source === undefined), 'Supply source or file, not both')
        const source: string = a.source ?? this.inboxes.read(g.id, a.file, maxSource * 4).toString()
        const { manifest, digest } = parsePlugin(source),
          { id, name } = manifest
        check(
          !builtIns.some((p) => p.manifest.id === id),
          'Workmat includes a plugin with this ID. Choose another.',
        )
        const old = this.pluginRow(id)
        check(
          !old || old.digest === digest || old.digest === a.base,
          'This plugin exists. Pass its digest from plugin_list as base, or choose another ID.',
          'REVISION_CONFLICT',
        )
        check(old || db.one('SELECT count(*) n FROM plugins').n < 200, 'Too many plugins')
        db.blobs.put(Buffer.from(source))
        db.run('INSERT OR REPLACE INTO plugins VALUES(?,?,?,?,?)', id, digest, g.label, g.id, Date.now())
        const accepted = this.componentPrefs().plugins?.[id]
        return {
          id,
          name,
          digest,
          on: !!accepted?.on && accepted.digest === digest,
          next: 'Test it with plugin_call and draft:true. Then ask the user to review it in the Plugins sidebar.',
        }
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
