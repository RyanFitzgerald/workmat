const { test } = require('node:test')
const assert = require('node:assert/strict')
const {
  mkdtempSync,
  existsSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  statSync,
  utimesSync,
  rmSync,
  mkdirSync,
} = require('node:fs')
const { tmpdir } = require('node:os')
const { join, basename } = require('node:path')
const { randomBytes } = require('node:crypto')
const { zstdDecompressSync } = require('node:zlib')
const { DatabaseSync } = require('node:sqlite')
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
  bundleKey,
  parsePlugin,
  pluginInput,
  upgrading,
  upgradeMarker,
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
test('tokens accept alpha colors and gradients but nothing that escapes the declaration', (t) => {
  const { call } = sandbox(t)
  const { example } = call('system_guide')
  const apply = (tokens) => call('system_apply', { ...example, tokens, requestId: 'tokens', baseDraft: 0 })
  for (const gradient of [
    'linear-gradient(#fff, #000);}body{display:none',
    'linear-gradient(red, var(--x))',
    'url(x)',
    'linear-gradient(#000 /* x */)',
  ])
    assert.throws(() => apply({ gradient: { hero: gradient } }), /must match pattern/)
  assert.throws(() => apply({ color: { ink: '#12345' } }), /must match pattern/)
  apply({
    color: { ink: '#1B211A80' },
    gradient: {
      hero: 'linear-gradient(135deg, #0F172A 0%, #1E3A8A80 100%)',
      glow: 'radial-gradient(circle at 30% 20%, #FFFFFF33, #00000000)',
    },
  })
  const { tokens } = call('system_read', { systemId: example.manifest.id, draft: true })
  assert.equal(tokens.gradient.hero, 'linear-gradient(135deg, #0F172A 0%, #1E3A8A80 100%)')
})
test('starter components are optional, editable, scoped and portable', (t) => {
  const { call, service } = sandbox(t),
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
  assert.equal(read().componentRuntime, 'built-in')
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
  for (const file of [c.script, c.stylesheet]) {
    const modified = read()
    modified.files[file] = hash('changed')
    assert.equal(service.componentRuntime(modified), 'needs-approval')
  }
  // Approval follows the script and exports. A restyle or a new version keeps it.
  const custom = read()
  custom.files[c.script] = hash('custom')
  const approved = [bundleKey(custom)]
  service.componentPrefs = () => ({ approved })
  Object.assign(custom.files, { [c.stylesheet]: hash('restyled') })
  custom.digest = hash('next version')
  assert.equal(service.componentRuntime(custom), 'approved')
  custom.files[c.script] = hash('new code')
  assert.equal(service.componentRuntime(custom), 'needs-approval')
  service.componentPrefs = () => ({ approved: [] })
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
  assert.equal(imported.componentRuntime, 'needs-approval')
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
test('an older library is backed up and compressed once, and survives a failed upgrade', (t) => {
  const { create, call, service, ws } = sandbox(t)
  const projectId = create()
  const system = call('system_guide').example
  const draft = call('system_apply', {
    baseDraft: 0,
    manifest: system.manifest,
    tokens: system.tokens,
    readme: system.readme,
    requestId: 'draft',
  })
  const pin = call('system_publish', { systemId: draft.id, baseDraft: draft.draft, requestId: 'publish' })
  const edit = (html, baseRevision) =>
    call('scene_apply', {
      projectId,
      baseRevision,
      requestId: 'edit-' + baseRevision,
      operations: [
        baseRevision === 1
          ? { op: 'create', id: 'page', kind: 'html', rect: [0, 0, 80, 60], html }
          : { op: 'update', id: 'page', html },
      ],
    })
  const html = '<p>Olá, 世界 🌍</p>'.repeat(20000)
  edit(html, 1)
  call('system_bind', { projectId, baseRevision: 2, system: pin, requestId: 'bind' })
  const read = () =>
    [1, 2, 3].map((revision) => call('scene_read', { projectId, revision, source: true }).items)
  const expected = read()
  const path = join(ws.conf.root, 'workmat.sqlite')
  const backups = () =>
    existsSync(join(ws.conf.root, 'backups')) ? readdirSync(join(ws.conf.root, 'backups')) : []
  const raw = (fn) => {
    const db = new DatabaseSync(path)
    try {
      return fn(db)
    } finally {
      db.close()
    }
  }
  const types = () =>
    raw((db) =>
      db
        .prepare('SELECT DISTINCT typeof(data) t FROM revisions')
        .all()
        .map((r) => r.t),
    )
  const reopen = () => {
    service.store.close()
    service.store = ws.open()
  }
  // Put the library back in the format of 0.2.3.
  service.store.close()
  raw((db) => {
    for (const { id, data } of db.prepare('SELECT rowid id,data FROM revisions').all())
      db.prepare('UPDATE revisions SET data=? WHERE rowid=?').run(zstdDecompressSync(data).toString(), id)
    db.exec('PRAGMA user_version=1; PRAGMA auto_vacuum=NONE; VACUUM')
  })
  const before = statSync(path).size
  assert.deepEqual(types(), ['text'])
  assert.deepEqual(backups(), [])
  // A file in place of the backup folder stops the upgrade. The library still opens and saves.
  writeFileSync(join(ws.conf.root, 'backups'), '')
  const { error } = console
  console.error = () => {}
  service.store = ws.open()
  console.error = error
  assert.deepEqual(read(), expected)
  edit(html + '4', 3)
  service.store.close()
  assert.deepEqual(types(), ['text'])
  rmSync(join(ws.conf.root, 'backups'))
  // A failure after the backup removes it and leaves every revision as it was.
  raw((db) =>
    db.exec(
      "CREATE TRIGGER stop BEFORE UPDATE ON revisions WHEN old.revision=3 BEGIN SELECT RAISE(ABORT,'stop'); END",
    ),
  )
  console.error = () => {}
  service.store = ws.open()
  console.error = error
  assert.deepEqual(read(), expected)
  service.store.close()
  assert.deepEqual(types(), ['text'])
  assert.deepEqual(backups(), [])
  raw((db) => db.exec('DROP TRIGGER stop'))
  service.store = ws.open()
  assert.deepEqual(read(), expected)
  assert.equal(call('scene_read', { projectId, source: true }).items[0].html, html + '4')
  assert.deepEqual(call('system_diff', { systemId: pin.id, from: pin.version, to: pin.version }).affected, [
    { projectId, frames: ['page'] },
  ])
  edit(html + '5', 4)
  assert.equal(backups().length, 1)
  reopen()
  assert.equal(backups().length, 1)
  assert.equal(call('scene_read', { projectId, source: true }).items[0].html, html + '5')
  assert.equal(service.store.one('PRAGMA integrity_check').integrity_check, 'ok')
  service.store.close()
  assert.deepEqual(types(), ['blob'])
  assert(statSync(path).size < before / 4)
  // The backup goes away two weeks after the upgrade. Backups that the user made stay.
  const kept = join(ws.conf.root, 'backups', backups()[0])
  assert.match(kept, /\.upgrade\.sqlite$/)
  const manual = join(ws.conf.root, 'backups', '2026-01-01T00-00-00.000Z.sqlite')
  writeFileSync(manual, '')
  const days = (n) => new Date(Date.now() - n * 86400000)
  utimesSync(manual, days(90), days(90))
  utimesSync(kept, days(13), days(13))
  service.store = ws.open()
  service.store.close()
  assert(existsSync(kept))
  // The backup keeps the old format, so an older Workmat can open it.
  const old = new DatabaseSync(kept)
  assert.equal(old.prepare('PRAGMA user_version').get().user_version, 1)
  assert.equal(
    JSON.parse(old.prepare('SELECT data FROM revisions WHERE revision=4').get().data).items[0].html,
    html + '4',
  )
  old.close()
  utimesSync(kept, days(15), days(15))
  service.store = ws.open()
  assert.deepEqual(backups(), [basename(manual)])
})
test('agents wait for a library upgrade, but not for a file that a crash left', (t) => {
  const { dir } = sandbox(t)
  assert(!upgrading(dir))
  writeFileSync(upgradeMarker(dir), '')
  assert(upgrading(dir))
  const old = new Date(Date.now() - 11 * 60000)
  utimesSync(upgradeMarker(dir), old, old)
  assert(!upgrading(dir))
})
test('permanent deletion needs Trash, frees space and keeps files that other data uses', (t) => {
  const { create, call, db } = sandbox(t)
  const image = (n) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg"><!--${n}--></svg>`)
  const projectId = create('Old'),
    other = create('Kept')
  const put = (args, n) =>
    call('asset_put', { ...args, name: n, base64: image(n).toString('base64') }).assetId
  const own = put({ projectId }, 'own'),
    shared = put({ projectId }, 'shared'),
    preferred = put({ projectId }, 'preferred'),
    inSystem = put({ projectId }, 'system')
  put({ projectId: other }, 'shared')
  // Random text barely compresses.
  const noise = randomBytes(1.5e6).toString('base64')
  const { example } = call('system_guide')
  put({ systemId: example.manifest.id }, 'system')
  call('scene_apply', {
    projectId,
    baseRevision: 1,
    requestId: 'large',
    operations: [
      { op: 'create', id: 'page', kind: 'html', rect: [0, 0, 80, 60], html: noise },
      { op: 'create', id: 'image', kind: 'image', rect: [90, 0, 80, 60], assetId: own },
    ],
  })
  const crop = (id, bytes) =>
    call('comment_write', {
      projectId: id,
      action: 'add',
      body: 'Look',
      area: [1, 1, 5, 5],
      requestId: id,
    }) && db.writeThread(id, { ...db.threads(id)[0], crop: db.blobs.put(bytes) }).crop
  const ownCrop = crop(projectId, image('crop'))
  const keptCrop = crop(other, image('kept crop'))
  const { size } = db.one('SELECT sum(octet_length(data)) size FROM revisions WHERE project=?', projectId)
  assert(size > 1.4e6)
  assert.equal(
    db.sizes()[projectId],
    size + ['own', 'shared', 'preferred', 'system'].reduce((n, k) => n + image(k).length, 0),
  )
  const pages = () => db.one('PRAGMA page_count').page_count
  const before = pages(),
    { sequence } = db
  const purge = () => db.purge(projectId, owner, (h) => h === preferred)
  assert.throws(purge, { code: 'CONFLICT' })
  assert.equal(call('project_list').items.length, 2)
  call('project_manage', { action: 'archive', projectId })
  purge()
  assert.throws(purge, { code: 'NOT_FOUND' })
  assert.throws(() => call('scene_read', { projectId, revision: 2 }), { code: 'NOT_FOUND' })
  assert.equal(call('project_list', { archived: true }).items.length, 0)
  assert(!db.blobs.has(own) && !db.blobs.has(ownCrop))
  for (const h of [shared, preferred, inSystem, keptCrop]) assert(db.blobs.has(h))
  assert(pages() < before / 4)
  assert(db.sequence > sequence)
  assert.equal(db.sizes()[projectId], undefined)
  // The next deletion only trims the file. The rest of the library stays intact.
  call('project_manage', { action: 'archive', projectId: other })
  db.purge(other, owner, () => false)
  assert(!db.blobs.has(shared) && !db.blobs.has(keptCrop) && db.blobs.has(inSystem))
  assert.equal(db.one('PRAGMA integrity_check').integrity_check, 'ok')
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
  current.db.exec('PRAGMA user_version=3')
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
test('binding can preview and link CSS colors without replacing unrelated source', (t) => {
  const { call, create } = sandbox(t)
  const projectId = create()
  const { example } = call('system_guide')
  const { id: systemId } = example.manifest
  const draft = call('system_apply', {
    ...example,
    tokens: { color: { ink: '#AABBCC', action: '#123456', surface: '#FFFFFF', 'on-action': '#FFFFFF' } },
    baseDraft: 0,
    requestId: 'draft',
  })
  const system = call('system_publish', { systemId, baseDraft: draft.draft, requestId: 'pub' })
  const html = `<style>/* #abc */ #abc{color:#AbC;background:linear-gradient(#123456,#fff);fill:url(#abc);content:"#abc";border-color:var(--custom,#abc)}</style>
<div style='border:1px solid #aabbcc' title="#abc">#abc</div><svg><path fill="#ABC" stroke="url(#abc)"/></svg>`
  const frame = { op: 'create', kind: 'html', rect: [0, 0, 100, 100], html }
  call('scene_apply', {
    projectId,
    baseRevision: 1,
    requestId: 'frames',
    operations: [
      { ...frame, id: 'home' },
      { ...frame, id: 'locked', locked: true },
      { ...frame, id: 'local', html: '<style>:root{--ink:#112233}p{color:#abc}</style>' },
      { ...frame, id: 'simple', html: '<p style="color:#abc">Text</p>' },
    ],
  })
  const bind = { projectId, baseRevision: 2, system, requestId: 'bind' }
  const pin = call('system_bind', bind)
  assert(pin.framesWithoutVariables.includes('simple'))
  const args = { ...bind, baseRevision: 3, linkColors: true, requestId: 'link' }
  const preview = call('system_bind', { ...args, preview: true })
  assert.deepEqual(preview.colors, [
    { id: 'home', linked: 4, review: ['#ffffff'] },
    { id: 'locked', locked: true },
    { id: 'local', linked: 0, review: ['#aabbcc'] },
    { id: 'simple', linked: 1, review: [] },
  ])
  const read = () => call('scene_read', { projectId, source: true })
  assert.equal(read().revision, 3)
  assert.equal(read().items[0].html, html)
  const result = call('system_bind', args)
  assert.deepEqual(result.colors, preview.colors)
  assert.deepEqual(result.ids, ['home', 'simple'])
  assert.deepEqual(call('system_bind', args), result)
  assert.equal(
    read().items[0].html,
    html
      .replace('#AbC', 'var(--ink)')
      .replace('#123456', 'var(--action)')
      .replace('#aabbcc', 'var(--ink)')
      .replace('#ABC', 'var(--ink)'),
  )
  assert.equal(read().items[1].html, html)
  assert.equal(read().items[3].html, '<p style="color:var(--ink)">Text</p>')
  assert.throws(() => call('system_bind', { ...args, system: null, baseRevision: 4, requestId: 'detach' }))
})

test('local HTML is scoped, bounded, atomic and copied into the revision', (t) => {
  const { writeFileSync, linkSync, symlinkSync } = require('node:fs')
  const { create, call, service } = sandbox(t)
  t.after(() => service.inboxes.clear())
  const projectId = create()
  const { htmlInbox } = call('workmat_info')
  assert.equal(call('workmat_info', {}, { ...owner, rights: ['read'] }).htmlInbox, undefined)
  const html = '<h1>Local 🎨</h1>'
  const path = join(htmlInbox, 'frame.html')
  writeFileSync(path, html)
  const args = {
    projectId,
    baseRevision: 1,
    requestId: 'local',
    operations: [{ op: 'create', id: 'home', kind: 'html', rect: [0, 0, 200, 200], htmlFile: 'frame.html' }],
  }
  assert.throws(() => call('scene_apply', args, { ...owner, id: 'another' }), /regular file/)
  const invalid = (op) =>
    assert.throws(() =>
      call('scene_apply', { ...args, operations: [...args.operations, { op: 'update', id: 'home', ...op }] }),
    )
  for (const htmlFile of ['../frame.html', 'C:\\frame.html', '/frame.html', 'file.txt', 'missing.html'])
    invalid({ htmlFile })
  invalid({ htmlFile: 'frame.html', html })
  if (process.platform !== 'win32') {
    symlinkSync(path, join(htmlInbox, 'alias.html'))
    invalid({ htmlFile: 'alias.html' })
  }
  const second = join(htmlInbox, 'second.html')
  linkSync(path, second)
  invalid({ htmlFile: 'second.html' })
  rmSync(second)
  writeFileSync(second, Buffer.alloc(4000001))
  invalid({ htmlFile: 'second.html' })
  writeFileSync(second, Buffer.from([255]))
  invalid({ htmlFile: 'second.html' })
  assert.equal(call('scene_read', { projectId }).revision, 1)
  const result = call('scene_apply', args)
  rmSync(path)
  assert.deepEqual(call('scene_apply', args), JSON.parse(JSON.stringify(result)))
  writeFileSync(second, 'Updated')
  call('scene_apply', {
    projectId,
    baseRevision: 2,
    requestId: 'updated',
    operations: [{ op: 'update', id: 'home', htmlFile: 'second.html' }],
  })
  service.inboxes.clear()
  assert(!existsSync(htmlInbox))
  const read = (revision) => call('scene_read', { projectId, revision, source: true }).items[0]
  assert.equal(read(2).html, html)
  assert.equal(read(3).html, 'Updated')
  assert(!('htmlFile' in read(3)))
})

test('video assets, inbox upload and comments on a frame', (t) => {
  const { writeFileSync } = require('node:fs')
  const { create, call, db, service } = sandbox(t)
  t.after(() => service.inboxes.clear())
  const projectId = create()
  const clip = readFileSync(join(__dirname, 'clip.mp4'))
  writeFileSync(join(call('workmat_info').htmlInbox, 'My clip.mp4'), clip)
  const put = (args) => call('asset_put', { projectId, name: 'Clip', ...args })
  for (const args of [{}, { file: 'My clip.mp4', base64: 'AAAA' }, { file: '../My clip.mp4' }])
    assert.throws(() => put(args))
  // A library from an older version recorded an unknown type for the same bytes.
  put({ file: 'My clip.mp4' })
  db.run("UPDATE assets SET mime='application/octet-stream'")
  const { assetId, mime } = put({ file: 'My clip.mp4' })
  assert.equal(mime, 'video/mp4')
  assert.equal(call('asset_read', { projectId, assetId }).mime, 'video/mp4')
  const webm = Buffer.from('1a45dfa39f4286810142f7810142f2810442f381084282847765626d', 'hex')
  assert.equal(put({ base64: webm.toString('base64') }).mime, 'video/webm')
  const text = put({ base64: Buffer.from('notes').toString('base64') }).assetId
  const add = (id, args) =>
    call('scene_apply', {
      projectId,
      requestId: id,
      baseRevision: call('scene_read', { projectId }).revision,
      operations: [{ op: 'create', id, ...args }],
    })
  assert.throws(() => add('bad', { kind: 'video', assetId: text, rect: [0, 0, 9, 9] }), /Missing video/)
  assert.throws(() => add('bad', { kind: 'image', assetId, rect: [0, 0, 9, 9] }), /Missing image/)
  add('clip', { kind: 'video', assetId, rect: [0, 0, 640, 360] })
  add('page', { kind: 'html', html: '<p>Hi</p>', rect: [700, 0, 100, 100] })
  const comment = (args) => call('comment_write', { projectId, action: 'add', body: 'Trim', ...args })
  const c = comment({ area: [64, 36, 64, 36], time: 1.5 })
  assert.equal(c.itemId, 'clip')
  assert.equal(c.time, 1.5)
  assert.deepEqual(c.normalized, [0.1, 0.1, 0.1, 0.1])
  assert.equal(comment({ area: [1, 1, 0, 0] }).time, 0)
  assert.throws(() => comment({ area: [710, 10, 0, 0], time: 1 }), /inside a video/)
  assert.throws(() => comment({ area: [1, 1, 0, 0], time: -1 }))
  const { base64 } = call('project_export', { projectId, comments: true })
  const copy = call('project_import', { base64 }).id
  assert.equal(call('comment_list', { projectId: copy }).items[0].time, 1.5)
  assert.equal(call('scene_read', { projectId: copy }).items[0].kind, 'video')
})

test('desktop links check grants, revision, visibility and route syntax', (t) => {
  const { parseLink } = require('../test-results/core.cjs')
  const { create, call } = sandbox(t)
  const projectId = create()
  call('scene_apply', {
    projectId,
    requestId: 'new',
    baseRevision: 1,
    operations: [{ op: 'create', id: 'main', kind: 'html', html: 'OK', rect: [0, 0, 100, 100] }],
  })
  const target = { projectId, itemId: 'main', revision: 2 }
  const { url } = call('workmat_link', target)
  assert.equal(url, 'workmat://project/' + projectId + '/revision/2/frame/main')
  assert.deepEqual(parseLink(url), target)
  for (const invalid of [
    url + '?open=1',
    url + '#fragment',
    url + '/..',
    url + '%2f',
    url.replace('project', 'approve'),
    url.replace('project', 'user@project'),
    'file:///tmp/a.workmat',
  ])
    assert.equal(parseLink(invalid), undefined)
  assert.throws(() => call('workmat_link', target, { ...owner, projects: [] }), { code: 'FORBIDDEN' })
  assert.throws(() => call('workmat_link', { ...target, revision: 1 }), /unavailable/)
  assert.throws(() => call('workmat_link', { projectId, systemId: 'roam' }))
  assert.throws(() => call('workmat_link', { systemId: 'roam' }, { ...owner, rights: ['read'] }), {
    code: 'FORBIDDEN',
  })
  call('project_manage', { projectId, action: 'archive' })
  assert.throws(() => call('workmat_link', { projectId }), /Trash/)
})
test('http links open the app only for a navigation a person started', async (t) => {
  const { linkServer } = require('../test-results/core.cjs')
  const { request } = require('node:http')
  const { service, create, call } = sandbox(t)
  const projectId = create()
  const opened = []
  const server = linkServer(0, (url) => opened.push(url))
  t.after(() => server.close())
  await new Promise((r) => server.once('listening', r))
  const origin = 'http://127.0.0.1:' + server.address().port
  assert.equal(call('workmat_link', { projectId }).web, undefined)
  service.linkOrigin = origin
  const { url, web } = call('workmat_link', { projectId })
  assert.equal(web, origin + '/project/' + projectId)
  const get = (path, headers = {}) =>
    new Promise((resolve, reject) =>
      request(origin + path, { headers }, (res) => resolve(res.resume().statusCode))
        .on('error', reject)
        .end(),
    )
  const path = web.slice(origin.length)
  const clicked = { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-user': '?1' }
  assert.equal(await get(path, { 'sec-fetch-site': 'none' }), 200)
  assert.equal(await get(path, clicked), 200)
  assert.equal(await get(path, { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors' }), 404)
  assert.equal(await get(path, { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' }), 404)
  assert.equal(await get(path, { host: 'evil.test:' + server.address().port }), 404)
  assert.equal(await get(path + '?x=1'), 404)
  assert.equal(await get('/approve/x'), 404)
  assert.deepEqual(opened, [url, url])
})

const pluginFile = (extra = {}, code = '') =>
  `/* workmat-plugin/1\n${JSON.stringify({
    id: 'tidy',
    name: 'Tidy',
    description: 'Tidies a page',
    access: ['read', 'write'],
    actions: { tidy: { title: 'Tidy', auto: true, input: { gap: { type: 'number', default: 8, min: 0 } } } },
    ...extra,
  })}\n*/\n${code}`
test('plugin files need a valid manifest and inputs match their types', () => {
  const { manifest, digest } = parsePlugin(pluginFile())
  assert.equal(digest, hash(Buffer.from(pluginFile())))
  assert.throws(() => parsePlugin('export const a = 1'), /workmat-plugin\/1/)
  assert.throws(() => parsePlugin('/* workmat-plugin/1 {nope} */'), /not valid JSON/)
  for (const bad of [
    { id: '../x' },
    { access: ['read', 'export'] },
    { access: ['network'] },
    { actions: {} },
    { actions: { 'bad name': { title: 'A' } } },
    { extra: true },
    { actions: { tidy: { title: 'Tidy', auto: true, input: { gap: { type: 'number' } } } } },
  ])
    assert.throws(() => parsePlugin(pluginFile(bad)))
  const { input } = manifest.actions.tidy
  assert.deepEqual(pluginInput(input), { gap: 8 })
  for (const bad of [{ gap: '8' }, { gap: -1 }, { gap: NaN }, { other: 1 }])
    assert.throws(() => pluginInput(input, bad))
})
test('a plugin never gets more access than its caller, its manifest or its project', async (t) => {
  const { create, call, service, db, ws } = sandbox(t)
  const projectId = create(),
    other = create('Other')
  service.componentPrefs = () => ws.conf
  const edit = { operations: [{ op: 'create', kind: 'text', text: 'Hi', rect: [0, 200, 80, 20] }] }
  let act
  service.runner = async (_source, payload, tool) => ({
    result: (await act(tool, payload)) || { message: 'Done' },
    logs: [],
  })
  call('scene_apply', {
    projectId,
    baseRevision: 1,
    requestId: 'home',
    operations: [{ op: 'create', id: 'home', kind: 'html', html: '<p>Hi</p>', rect: [0, 0, 80, 80] }],
  })
  const agent = { ...owner, id: 'agent', label: 'Agent' }
  const { digest } = call('plugin_apply', { source: pluginFile() }, agent)
  const accept = (digest, on = true) => ws.save({ plugins: { tidy: { digest, on, auto: [] } } })
  const run = async (client = agent, extra = {}) =>
    call('plugin_call', { projectId, pluginId: 'tidy', action: 'tidy', itemId: 'home', ...extra }, client)
  const revision = () => call('scene_read', { projectId }).revision

  // Saving does not turn it on. Another agent cannot see it.
  act = (tool) => tool('scene_apply', edit).then(() => {})
  await assert.rejects(run(), { code: 'PLUGIN_OFF' })
  assert.deepEqual(call('plugin_list', {}, { ...agent, id: 'two' }).items, [])
  assert.equal(call('plugin_list', {}, agent).items[0].waiting, 'Needs approval')
  await assert.rejects(run({ ...agent, id: 'two' }, { draft: true }), { code: 'NOT_FOUND' })

  // A test saves nothing.
  assert.equal((await run(agent, { draft: true })).changed.length, 1)
  assert.equal(revision(), 2)

  accept(digest)
  assert.equal((await run()).revision, 3)
  assert.equal(call('revision_list', { projectId }).items[0].actor, 'Tidy · plugin')
  await assert.rejects(run({ ...agent, rights: ['read'] }), { code: 'FORBIDDEN' })
  await assert.rejects(run({ ...agent, projects: [other] }), { code: 'FORBIDDEN' })
  // An automatic run cannot edit, even for the owner.
  const args = { projectId, pluginId: 'tidy', action: 'tidy', itemId: 'home' }
  await assert.rejects(service.runPlugin(args, owner, true), { code: 'FORBIDDEN' })
  assert.equal(revision(), 3)

  // Commands stay in the project and in the list a plugin may use.
  act = async (tool) => {
    assert.equal((await tool('scene_read', { projectId: other })).projectId, projectId)
    for (const name of ['project_list', 'project_manage', 'plugin_apply', 'plugin_call', 'project_export'])
      await assert.rejects(tool(name, {}), { code: 'FORBIDDEN' })
    await assert.rejects(tool('comment_write', { action: 'add', body: 'x', area: [0, 0, 0, 0] }), /review/)
    await assert.rejects(tool('system_read', {}), { code: 'FORBIDDEN' })
  }
  await run()
  // An edit made during the run wins. The plugin does not overwrite it.
  act = async (tool) => {
    call('scene_apply', { projectId, baseRevision: 3, requestId: 'mid', ...edit })
    await tool('scene_apply', edit)
  }
  await assert.rejects(run(), { code: 'REVISION_CONFLICT' })
  // Turning it off stops a run at its next command.
  act = async (tool) => {
    accept(digest, false)
    await tool('scene_read', {})
  }
  await assert.rejects(run(), { code: 'PLUGIN_OFF' })

  // The accepted bytes run. An update, or a file changed on disk, does not.
  accept(digest)
  const sources = []
  service.runner = async (source) => (sources.push(source), { result: { message: 'Done' }, logs: [] })
  assert.throws(() => call('plugin_apply', { source: pluginFile({}, '// 2') }, agent), {
    code: 'REVISION_CONFLICT',
  })
  call('plugin_apply', { source: pluginFile({}, '// 2'), base: digest }, agent)
  await run()
  assert.deepEqual(sources, [pluginFile()])
  require('node:fs').writeFileSync(db.blobs.file(digest), pluginFile({}, '// changed'))
  await assert.rejects(run(), { code: 'PLUGIN_OFF' })
  assert.throws(
    () => call('plugin_apply', { source: pluginFile({ id: 'ready-to-ship' }) }, agent),
    /includes a plugin/,
  )
  assert.throws(() => call('plugin_apply', { source: pluginFile() }, { ...agent, rights: ['read'] }), {
    code: 'FORBIDDEN',
  })
})
function asked(t) {
  const box = sandbox(t),
    { create, call } = box,
    projectId = create('Pricing')
  const agent = { ...owner, id: 'claude', label: 'Claude Code' }
  const page = (id, x, extra) => ({
    op: 'create',
    kind: 'html',
    id,
    rect: [x, 0, 400, 300],
    html: id,
    ...extra,
  })
  const edit = (operations, client = agent) =>
    call(
      'scene_apply',
      {
        projectId,
        baseRevision: call('scene_read', { projectId }).revision,
        requestId: 'edit-' + Math.random().toString(36).slice(2),
        operations,
      },
      client,
    )
  edit([
    page('cards', 0),
    page('table', 500),
    { op: 'create', kind: 'group', id: 'pair', rect: [1000, 0, 900, 300] },
    page('wide', 0, { parent: 'pair' }),
    page('small', 500, { parent: 'pair' }),
  ])
  const ask = (args = {}, client = agent) =>
    call(
      'question_ask',
      {
        projectId,
        question: 'Cards or table?',
        why: 'The brief fits both.',
        options: ['cards', 'table'],
        ...args,
      },
      client,
    )
  const read = (questionId, client = agent) =>
    call('question_list', { projectId, questionId }, client).items[0]
  return { ...box, projectId, agent, edit, ask, read }
}
test('a question reaches the user and any agent can use the answer', async (t) => {
  const { call, service, projectId, agent, edit, ask, read } = asked(t)
  const codex = { ...agent, id: 'codex', label: 'Codex' }
  const changes = []
  service.changed = (kind) => changes.push(kind)
  const { questionId, status, url } = ask()
  assert.equal(status, 'waiting')
  assert.equal(url, 'workmat://project/' + projectId)
  assert.throws(() => ask({}, codex), { code: 'QUESTION_OPEN', detail: { questionId } })
  const waiting = { waitingOnUser: [questionId] }
  assert.deepEqual(call('workmat_info', {}, codex).questions, [{ projectId, ...waiting }])
  assert.deepEqual(call('project_list', {}, codex).items[0].questions, waiting)
  assert.deepEqual(call('scene_read', { projectId }, codex).questions, waiting)

  const comment = call('comment_write', {
    projectId,
    action: 'add',
    area: [10, 10, 80, 40],
    body: 'Too loud',
  })
  call('comment_write', { projectId, action: 'add', area: [5000, 0, 10, 10], body: 'Elsewhere' })
  assert.equal(call('scene_read', { projectId }, codex).openComments, 2)
  edit([{ op: 'patch', id: 'table', find: 'table', replace: 'edited' }])

  const wait = call('question_list', { projectId, questionId, wait: true }, agent)
  const answer = { choice: 'pick', picked: 'cards', reason: 'The table feels like software' }
  assert.deepEqual(service.answer(projectId, questionId, answer), { received: ['Claude Code'] })
  const [heard] = (await wait).items
  assert.equal(heard.status, 'answered')
  assert.equal(heard.answer.picked, 'cards')
  assert.deepEqual(heard.changed, ['table'])
  assert.deepEqual(
    heard.comments.map((c) => [c.commentId, c.itemId, c.body]),
    [[comment.id, 'cards', 'Too loud']],
  )
  assert.match(heard.next, /Remove the other options/)
  assert(changes.includes('question_ask') && changes.includes('question_answer'))
  assert.throws(() => service.answer(projectId, questionId, answer), /no longer open/)

  // Another agent finds it, acts on it and closes it.
  assert.deepEqual(call('scene_read', { projectId }, codex).questions, { answered: [questionId] })
  assert.equal(read(questionId, codex).answer.reason, answer.reason)
  call('question_ask', { projectId, action: 'close', questionId }, codex)
  assert.equal(call('scene_read', { projectId }, codex).questions, undefined)
  assert.equal(read(questionId).closed.by, 'Codex')
  const second = ask({ options: ['cards', 'pair'] }).questionId
  assert.deepEqual(
    call('question_list', { projectId }, agent).items.map((q) => [q.id, q.status]),
    [
      [second, 'waiting'],
      [questionId, 'closed'],
    ],
  )
  // A comment on a page inside a group belongs to that option.
  call('comment_write', { projectId, action: 'add', area: [1510, 10, 20, 20], body: 'Use this one' })
  assert.deepEqual(
    read(second).comments.map((c) => c.itemId),
    ['cards', 'small'],
  )
})
test('question limits, access and answers the user gives in chat', async (t) => {
  const { call, service, projectId, agent, edit, ask, read } = asked(t)
  const reader = { ...agent, id: 'reader', rights: ['read'] },
    outsider = { ...agent, id: 'other', projects: ['elsewhere'] }
  assert.throws(() => ask({ options: ['cards'] }))
  assert.throws(() => ask({ options: ['cards', 'cards'] }), /different item/)
  assert.throws(() => ask({ options: ['cards', 'missing'] }), /Unknown or hidden/)
  assert.throws(() => ask({ why: undefined }), /Supply question, why and options/)
  assert.throws(() => ask({}, reader), { code: 'FORBIDDEN' })
  assert.throws(() => ask({}, outsider), { code: 'FORBIDDEN' })
  const { questionId } = ask()
  assert.equal(read(questionId, reader).status, 'waiting')
  assert.throws(() => read(questionId, outsider), { code: 'FORBIDDEN' })
  assert.deepEqual(call('workmat_info', {}, outsider).questions, [])
  assert.throws(() => call('question_list', { projectId, wait: true }), /Supply questionId/)
  // No tool can answer. Closing an open question needs a note, which never counts as a choice.
  assert.throws(() => call('question_ask', { projectId, questionId, answer: { choice: 'decide' } }, agent))
  assert.throws(() => call('question_ask', { projectId, action: 'close', questionId }, agent), /Add a note/)
  for (const bad of [
    { choice: 'pick' },
    { choice: 'pick', picked: 'pair' },
    { choice: 'none' },
    { choice: 'decide', picked: 'cards' },
  ])
    assert.throws(() => service.answer(projectId, questionId, bad), JSON.stringify(bad))

  // An agent that disconnects no longer counts as waiting.
  const gone = new AbortController()
  const left = service.call(
    'question_list',
    { projectId, questionId, wait: true },
    agent,
    undefined,
    gone.signal,
  )
  gone.abort()
  assert.equal((await left).items[0].status, 'waiting')
  edit([{ op: 'remove', id: 'table' }])
  assert.deepEqual(read(questionId).changed, ['table'])
  call('question_ask', { projectId, action: 'close', questionId, note: 'Chose cards in chat' }, agent)
  const closed = read(questionId)
  assert.deepEqual(
    [closed.status, closed.answer, closed.closed.note],
    ['closed', undefined, 'Chose cards in chat'],
  )
  assert.throws(() => service.answer(projectId, questionId, { choice: 'decide' }), /no longer open/)

  const next = ask({ options: ['cards', 'pair'] }).questionId
  assert.deepEqual(service.answer(projectId, next, { choice: 'none', reason: 'Both feel flat' }), {
    received: [],
  })
  assert.match(read(next).next, /rejected every option/)
  call('project_manage', { projectId, action: 'archive' })
  assert.deepEqual(call('workmat_info', {}, agent).questions, [])
})
