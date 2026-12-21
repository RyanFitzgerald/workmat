const { test } = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync, existsSync, readFileSync, rmSync, mkdirSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { spawnSync } = require('node:child_process')
const {
  Store,
  Service,
  Workspace,
  owner,
  pack,
  unpack,
  hash,
  scene,
  anchor,
  visible,
} = require('../test-results/core.cjs')
function sandbox(t) {
  const dir = mkdtempSync(join(tmpdir(), 'workmat-'))
  const ws = new Workspace(join(dir, 'profile'))
  const db = ws.open()
  const service = new Service(db)
  const call = (tool, args = {}, client = owner) => service.call(tool, args, client)
  const create = (name = 'Brand') =>
    call('project_manage', { action: 'create', name, tags: ['UI', 'One'] }).id
  t.after(() => {
    if (service.store.db.isOpen) service.store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return { dir, db, ws, service, call, create }
}
test('atomic scene changes, revision conflicts, retries and groups', (t) => {
  const { create, call } = sandbox(t),
    projectId = create()
  const args = {
    projectId,
    baseRevision: 1,
    requestId: 'one',
    operations: [
      { op: 'create', kind: 'group', id: 'stack', rect: [-4, 25, 200, 300], clip: true },
      { op: 'create', kind: 'text', id: 'text', rect: [1.25, 4, 210, 40], parent: 'stack', text: 'Notes' },
      { op: 'create', id: 'card', kind: 'html', rect: [400, 0, 800, 600], html: '<b>hi</b>' },
      { op: 'layout', slides: ['card', 'text'], grid: false },
    ],
  }
  const a = call('scene_apply', args)
  assert.equal(a.revision, 2)
  assert.equal(call('scene_apply', args).revision, 2)
  assert.throws(() => call('scene_apply', { ...args, summary: 'test' }), { code: 'REQUEST_CONFLICT' })
  assert.throws(() => call('scene_apply', { ...args, requestId: 'two' }), { code: 'REVISION_CONFLICT' })
  const read = call('scene_read', { projectId, region: [-10, 10, 20, 40], source: true })
  assert.deepEqual(read.items[1].world, [-2.75, 29, 210, 40])
  assert.equal(read.items.length, 2)
  const ops = [
    { op: 'update', id: 'text', text: 'lost' },
    { op: 'remove', id: 'stack' },
  ]
  assert.throws(
    () => call('scene_apply', { ...args, baseRevision: 2, requestId: 'no', operations: ops }),
    /parent/,
  )
  assert.equal(call('scene_read', { projectId, ids: ['text'], source: true }).items[0].text, 'Notes')
  assert.equal(
    call('revision_restore', { projectId, baseRevision: 2, revision: 1, requestId: 'restore' }).revision,
    3,
  )
  assert.equal(call('scene_read', { projectId }).items.length, 0)
  assert.equal(call('revision_diff', { projectId, from: 1, to: 2 }).ids.length, 3)
  assert.equal(call('revision_list', { projectId }).items.length, 3)
})
test('asset chunks, merge-safe comments, tags, duplicates and camera isolation', (t) => {
  const { create, call, db } = sandbox(t),
    projectId = create()
  const image = readFileSync('resources/assets/valley.jpg')
  const limit = 5000
  for (let n = 0; n < image.length; n += limit) {
    const result = call('asset_put', {
      name: 'valley.jpg',
      projectId,
      uploadId: 'file',
      offset: n,
      base64: image.subarray(n, n + limit).toString('base64'),
      final: n + limit >= image.length,
    })
    if (n + limit >= image.length) assert.equal(result.assetId, hash(image))
  }
  const assetId = hash(image)
  call('scene_apply', {
    projectId,
    requestId: 'insert',
    baseRevision: 1,
    operations: [{ op: 'create', id: 'pic', kind: 'image', assetId, rect: [-40, 20, 100, 100] }],
  })
  const pin = call('comment_write', { projectId, action: 'add', body: 'Fix this', area: [0, 40, 10, 20] })
  assert.deepEqual(pin.local, [40, 20, 10, 20])
  call('scene_apply', {
    projectId,
    requestId: 'move',
    baseRevision: 2,
    operations: [{ op: 'update', id: 'pic', rect: [10, 20, 200, 200] }],
  })
  const ctx = call('comment_context', { projectId, commentId: pin.id })
  assert.deepEqual(ctx.current, [90, 60, 20, 40])
  assert(ctx.changed)
  const c = call('project_manage', { projectId, action: 'duplicate' })
  assert.equal(call('asset_read', { projectId: c.id, assetId }).size, image.length)
  call('project_manage', { projectId, action: 'update', tags: ['Demo', 'demo', 'Blue'] })
  assert.equal(call('project_list', { query: 'BRAND', tag: 'blue' }).items.length, 1)
  call('project_manage', { projectId, action: 'archive' })
  assert.equal(call('project_list', {}).items.length, 1)
  call('project_manage', { projectId, action: 'recover' })
  call('view_set', { projectId, camera: [44, 10, 0.75] })
  assert.equal(call('view_get', { projectId }, { ...owner, id: 'two' }).camera[0], 0)
  assert.throws(() => call('scene_read', { projectId }, { ...owner, projects: [c.id] }), {
    code: 'FORBIDDEN',
  })
  assert.throws(
    () => call('project_manage', { projectId, action: 'archive' }, { ...owner, rights: ['read'] }),
    { code: 'FORBIDDEN' },
  )
})
test('system authoring, upgrades, pins, CSS and independent archive import', (t) => {
  const { create, call, db } = sandbox(t),
    second = sandbox(t)
  const { example } = call('system_guide')
  const projectId = create()
  const publish = (version, ink) => {
    const manifest = { ...example.manifest, version }
    const tokens = { ...example.tokens, color: { ...example.tokens.color, ink } }
    const draft = call('system_apply', {
      requestId: 'draft' + ink.slice(1),
      baseDraft: 0,
      manifest,
      tokens,
      readme: example.readme,
    })
    return call('system_publish', {
      systemId: manifest.id,
      baseDraft: draft.draft,
      requestId: 'pub' + ink.slice(1),
    })
  }
  const a = publish('1.0.0', '#010203')
  call('system_bind', { projectId, baseRevision: 1, requestId: 'bind', system: a })
  const b = publish('2.0.0', '#abcdef')
  assert.equal(call('scene_read', { projectId }).system.digest, a.digest)
  const diff = call('system_diff', { systemId: a.id, from: a.version, to: b.version })
  assert.deepEqual(diff.tokens, ['ink'])
  assert.equal(diff.affected[0].projectId, projectId)
  call('system_bind', { projectId, baseRevision: 2, requestId: 'upgrade', system: b })
  assert.equal(call('scene_read', { projectId, revision: 2 }).system.digest, a.digest)
  const css = call('system_read', { systemId: b.id, version: b.version, file: 'tokens.css' })
  assert.match(Buffer.from(css.base64, 'base64').toString(), /--ink: #abcdef/)
  const archive = call('system_export', { systemId: b.id, version: b.version })
  assert.deepEqual(second.call('system_import', { base64: archive.base64 }), b)
  const result = call('project_export', { projectId, history: true })
  const copy = second.call('project_import', { base64: result.base64 })
  assert.equal(second.call('scene_read', { projectId: copy.id, revision: 2 }).system.digest, a.digest)
  assert.notEqual(copy.id, projectId)
  for (const name of ['roam', 'workmat', 'orbit']) {
    const base64 = readFileSync('dist/systems/' + name + '.zip').toString('base64')
    const ref = call('system_import', { base64 })
    assert.equal(ref.id, name)
  }
})
test('starter components are optional, editable, scoped and portable', (t) => {
  const { call } = sandbox(t),
    other = sandbox(t)
  const { example, componentStarter } = call('system_guide')
  const systemId = example.manifest.id
  const initial = { ...example, requestId: 'tokens', baseDraft: 0 }
  const tokenDraft = call('system_apply', initial)
  const read = () => call('system_read', { systemId, draft: true })
  assert.equal(read().manifest.components, null)
  assert.equal(read().files['components.js'], undefined)
  const args = { ...initial, baseDraft: tokenDraft.draft, requestId: 'kit', starterComponents: true }
  assert.throws(() => call('system_apply', args, { ...owner, rights: ['systemRead'] }), { code: 'FORBIDDEN' })
  const draft = call('system_apply', args)
  assert.deepEqual(call('system_apply', args), draft)
  const { manifest, files } = read()
  const c = manifest.components
  assert.equal(c.exports.length, 16)
  assert.deepEqual(
    c.exports,
    componentStarter.components.map((entry) => entry.export),
  )
  assert.equal(c.props['Base.button'].title, 'Button')
  assert.equal(c.props['Base.table'].category, 'Data display')
  const retry = { ...args, requestId: 'duplicate', baseDraft: draft.draft }
  assert.throws(() => call('system_apply', retry), /already exists/)
  assert.throws(() => call('system_apply', { ...retry, manifest }), /set to null/)
  const bundle = { [c.script]: files[c.script], [c.stylesheet]: files[c.stylesheet] }
  const edit = { ...initial, manifest, files: bundle, requestId: 'rename', baseDraft: draft.draft }
  assert.throws(() =>
    call('system_apply', { ...edit, baseDraft: 0, manifest: { ...manifest, id: 'different' } }),
  )
  c.props['Base.button'].title = 'Action button'
  const revised = call('system_apply', edit)
  const ref = call('system_publish', { systemId, requestId: 'publish', baseDraft: revised.draft })
  const { base64 } = call('system_export', { systemId })
  assert.deepEqual(other.call('system_import', { base64 }), ref)
  const imported = other.call('system_read', { systemId })
  assert.equal(imported.manifest.components.props['Base.button'].title, 'Action button')
  for (const name of Object.keys(bundle)) assert.equal(imported.files[name], bundle[name])
  const sample = other.call('system_import', {
    base64: readFileSync('examples/starter-ui.zip').toString('base64'),
  })
  assert.deepEqual(other.call('system_read', { systemId: sample.id }).manifest.components.exports, c.exports)
})
test('Trash survives a restart and keeps versions together across project and system imports', (t) => {
  const { create, call, service, ws } = sandbox(t)
  const other = sandbox(t)
  const { example } = call('system_guide')
  const projectId = create()
  for (const version of ['1.0.0', '2.0.0']) {
    const draft = call('system_apply', {
      baseDraft: 0,
      manifest: { ...example.manifest, version },
      tokens: example.tokens,
      readme: example.readme,
      requestId: 'draft-' + version[0],
    })
    const system = call('system_publish', {
      systemId: draft.id,
      baseDraft: draft.draft,
      requestId: 'publish-' + version[0],
    })
    call('system_bind', {
      projectId,
      baseRevision: Number(version[0]),
      system,
      requestId: 'bind-' + version[0],
    })
  }
  const systemId = example.manifest.id
  const { base64 } = call('system_export', { systemId, version: '1.0.0' })
  other.call('system_import', { base64 })
  other.call('system_publish', { systemId, action: 'archive', requestId: 'trash-system' })
  const portable = call('project_export', { projectId, history: true })
  const copy = other.call('project_import', { base64: portable.base64 })
  assert.equal(other.call('system_list').items.length, 0)
  assert.equal(other.call('system_list', { archived: true }).items.length, 2)
  assert(other.call('project_export', { projectId: copy.id, history: true }).base64)
  other.call('system_import', { base64 })
  assert.equal(other.call('system_list').items.length, 2)
  assert.equal(other.call('system_list', { archived: true }).items.length, 0)
  call('project_manage', { action: 'archive', projectId })
  call('system_publish', { systemId, action: 'archive', requestId: 'trash-system' })
  service.store.close()
  service.store = ws.open('dist/systems')
  assert.equal(call('project_list').items.length, 0)
  assert.equal(call('system_list').items.length, 0)
  assert.equal(call('project_list', { archived: true }).items[0].id, projectId)
  assert.equal(call('system_list', { archived: true }).items.length, 2)
  call('project_manage', { action: 'recover', projectId })
  call('system_publish', { systemId, action: 'recover', requestId: 'restore-system' })
  assert.equal(call('project_list').items[0].id, projectId)
  assert.equal(call('system_list').items.length, 2)
  assert.equal(call('scene_read', { projectId, revision: 2 }).system.version, '1.0.0')
})
test('portable project includes only selected data and detects a damaged entry', (t) => {
  const { call, create } = sandbox(t),
    second = sandbox(t),
    projectId = create('Offline')
  call('scene_apply', {
    projectId,
    baseRevision: 1,
    requestId: 'initial',
    operations: [
      { op: 'create', kind: 'html', rect: [0, 0, 390, 640], id: 'mobile', html: '<h1>Offline</h1>' },
    ],
  })
  call('comment_write', { projectId, action: 'add', body: 'Private', area: [34, 12, 0, 0] })
  const raw = Buffer.from(call('project_export', { projectId }).base64, 'base64')
  const files = unpack(raw)
  assert(!files['review/threads.json'])
  assert(files['pages/mobile.html'])
  const imported = second.call('project_import', { base64: raw.toString('base64') })
  assert.equal(
    second.call('scene_read', { projectId: imported.id, source: true }).items[0].html,
    '<h1>Offline</h1>',
  )
  files['pages/mobile.html'] = Buffer.from('damaged')
  assert.throws(() => second.call('project_import', { base64: pack(files).toString('base64') }), /mismatch/)
  assert.throws(() => unpack(pack({ '../outside': Buffer.from('no') })), /Unsafe/)
  assert.throws(() => unpack(pack({ 'inside.zip': raw })), /nested/)
  assert.equal(second.call('project_list').items.length, 1)
})
test('folder move, interrupted copy, database backup, key revocation and recovery', (t) => {
  const { ws, create, dir, service } = sandbox(t)
  const id = create()
  const token = ws.grant({ ...owner, label: 'Test' })
  assert.equal(ws.auth(token).label, 'Test')
  ws.save({ clients: [] })
  assert(!ws.auth(token))
  const backup = ws.backup(service.store)
  assert(existsSync(backup))
  const old = ws.conf.root,
    folder = join(dir, 'move')
  mkdirSync(folder)
  assert.throws(
    () =>
      ws.move(service.store, folder, () => {
        throw Error('interruption')
      }),
    /interruption/,
  )
  assert.equal(ws.conf.root, old)
  service.store = ws.open()
  assert.equal(service.store.getProject(id).revision, 1)
  service.store = ws.move(service.store, folder)
  assert(existsSync(join(old, 'workmat.sqlite')))
  assert.equal(service.store.getProject(id).name, 'Brand')
  assert.equal(new Workspace(ws.profile).conf.root, service.store.root)
})
test('SQLite recovers a committed revision after a process stops in a write transaction', (t) => {
  const { service, create, dir, ws } = sandbox(t)
  const projectId = create()
  service.store.close()
  const child = spawnSync(process.execPath, [
    '-e',
    `const {Store}=require('./test-results/core.cjs')
 const db=new Store(${JSON.stringify(ws.conf.root)});db.db.exec("BEGIN IMMEDIATE; DELETE FROM projects;");process.exit(19)`,
  ])
  assert.equal(child.status, 19)
  service.store = ws.open()
  assert.equal(service.store.getProject(projectId).revision, 1)
})

test('version 1 fixtures import offline, reopen and preserve their dependencies', (t) => {
  const { service, ws, call } = sandbox(t)
  const Ajv = require('ajv')
  const ajv = new Ajv({ strict: false })
  const valid = Object.fromEntries(
    ['scene', 'manifest', 'thread', 'system', 'tokens'].map((name) => [
      name,
      ajv.compile(require('../docs/schemas/' + name + '.schema.json')),
    ]),
  )
  const projects = []
  for (const file of ['roam-website', 'terrain-identity']) {
    const buf = readFileSync('examples/' + file + '.workmat')
    const files = unpack(buf)
    assert(valid.manifest(JSON.parse(files['manifest.json'])))
    const project = call('project_import', { base64: buf.toString('base64') })
    projects.push(project.id)
    assert.equal(project.revision, 3)
    const projectId = project.id
    const scene = service.store.scene(projectId)
    assert(valid.scene(scene))
    for (const t of call('comment_list', { projectId }).items) assert(valid.thread(t))
    if (scene.system) {
      const sys = call('system_read', { systemId: scene.system.id, digest: scene.system.digest })
      assert(valid.system(sys.manifest) && valid.tokens(sys.tokens))
      assert.equal(sys.id, 'roam')
      assert.equal(ws.conf.approved.length, 0)
    } else
      assert.deepEqual(
        scene.items.map((i) => i.kind),
        ['html', 'image', 'text', 'html'],
      )
  }
  service.store.close()
  service.store = ws.open()
  for (const projectId of projects) assert.equal(call('revision_list', { projectId }).items.length, 3)
  const current = service.store
  current.db.exec('PRAGMA user_version=2')
  current.close()
  assert.throws(() => ws.open(), /newer Workmat/)
})
test('rights restrict assets to the selected project or design system', (t) => {
  const { create, call } = sandbox(t)
  const projectId = create()
  const client = { ...owner, id: 'scoped', projects: [projectId], systems: ['brand'] }
  const brand = {
    systemId: 'brand',
    name: 'logo.svg',
    base64: readFileSync('resources/assets/light.svg').toString('base64'),
  }
  const { assetId } = call('asset_put', brand, client)
  assert.equal(call('asset_read', { systemId: 'brand', assetId }, client).mime, 'image/svg+xml')
  assert.throws(() => call('asset_read', { projectId, assetId }, client), { code: 'MISSING_ASSET' })
  assert.throws(() => call('asset_read', { systemId: 'other', assetId }, client), { code: 'FORBIDDEN' })
  assert.throws(
    () =>
      call(
        'scene_apply',
        {
          projectId,
          requestId: 'embed',
          baseRevision: 1,
          operations: [{ op: 'create', kind: 'image', rect: [0, 0, 10, 10], assetId }],
        },
        client,
      ),
    { code: 'MISSING_ASSET' },
  )
  assert.throws(() => call('asset_read', { assetId }, client), { code: 'FORBIDDEN' })
})
test('the stored tool schemas match the MCP server', () => {
  assert.deepEqual(
    JSON.parse(JSON.stringify(require('../test-results/core.cjs').descriptions)),
    require('../docs/schemas/mcp-tools.json').tools,
  )
})

test('a system upgrade checks the CSS variables on existing pages before committing', (t) => {
  const { create, call } = sandbox(t),
    projectId = create()
  const system = call('system_import', {
    base64: readFileSync('dist/systems/workmat.zip').toString('base64'),
  })
  call('system_bind', { projectId, system, requestId: 'set', baseRevision: 1 })
  call('scene_apply', {
    projectId,
    requestId: 'page',
    baseRevision: 2,
    operations: [
      {
        op: 'create',
        kind: 'html',
        id: 'card',
        rect: [0, 0, 320, 440],
        html: '<style>body{color:var(--pine)}</style>',
      },
    ],
  })
  for (const preview of [true, false]) {
    assert.throws(
      () => call('system_bind', { projectId, system: null, requestId: 'detach', baseRevision: 3, preview }),
      { code: 'MISSING_TOKEN' },
    )
  }
  assert.equal(call('scene_read', { projectId }).revision, 3)
})
