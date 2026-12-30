const assert = require('node:assert/strict')
const { mkdtempSync, existsSync, readdirSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const { zstdDecompressSync } = require('node:zlib')
const { _electron } = require('playwright-core')
const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js')
const { Workspace, Service, Store, owner, rights, upgradeMarker } = require('../test-results/core.cjs')
const { adapter, watch } = require('./harness.cjs')
const root = join(__dirname, '..')

;(async () => {
  const profile = mkdtempSync(join(tmpdir(), 'wm-upgrade-'))
  let app, client
  try {
    const ws = new Workspace(profile)
    const db = ws.open(join(root, 'dist/systems'))
    const service = new Service(db)
    const { id } = service.call('project_manage', { action: 'create', name: 'Before' }, owner)
    const html = '<p>Older library</p>'.repeat(1000)
    service.call(
      'scene_apply',
      {
        projectId: id,
        baseRevision: 1,
        requestId: 'page',
        operations: [{ op: 'create', id: 'page', kind: 'html', rect: [0, 0, 800, 600], html }],
      },
      owner,
    )
    const token = ws.grant({ label: 'Author', rights, projects: null, systems: null })
    db.close()
    // Put the library back in the format of 0.2.3.
    const raw = new DatabaseSync(join(ws.conf.root, 'workmat.sqlite'))
    for (const { rowid, data } of raw.prepare('SELECT rowid,data FROM revisions').all())
      raw.prepare('UPDATE revisions SET data=? WHERE rowid=?').run(zstdDecompressSync(data).toString(), rowid)
    raw.exec('PRAGMA user_version=1')
    raw.close()
    assert(Store.outdated(ws.conf.root))

    const env = { ...process.env, WORKMAT_PROFILE: profile }
    delete env.ELECTRON_RUN_AS_NODE
    app = await _electron.launch({
      executablePath: process.env.WORKMAT_BINARY || require('electron'),
      args: process.env.WORKMAT_BINARY ? [] : [root],
      env,
      timeout: 15000,
    })
    const main = (page) => page.url().startsWith('wmapp:')
    // The notice comes first and goes away when Workmat opens.
    const page = app.windows().find(main) || (await app.waitForEvent('window', { predicate: main }))
    await watch(page)
    await page.waitForSelector('#canvas')
    assert.equal(await page.locator('#name').textContent(), 'Before')
    await page.waitForTimeout(500)
    const titles = () =>
      app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.getTitle()))
    assert(!(await titles()).some((title) => title.startsWith('Updating')))
    assert(!existsSync(upgradeMarker(profile)))
    assert(!Store.outdated(ws.conf.root))
    assert.equal(readdirSync(join(ws.conf.root, 'backups')).length, 1)
    client = new Client({ name: 'wm-upgrade', version: '1.0' })
    await client.connect(new StdioClientTransport(adapter(profile, token)))
    const read = await client.callTool({
      name: 'scene_read',
      arguments: { projectId: id, source: true },
    })
    assert.equal(read.structuredContent.items[0].html, html)
    console.log('Older library conversion, backup, notice and agent access passed')
  } finally {
    await client?.close()
    await app?.close()
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 })
  }
})().catch((error) => {
  console.error(error)
  process.exit(1)
})
