const assert = require('node:assert/strict')
const { setup, watch } = require('./harness.cjs')

// Keeps the latest tray menu and records when Workmat plans to exit by itself.
const spy = (app) =>
  app.evaluate(({ Tray }) => {
    const set = Tray.prototype.setContextMenu
    Tray.prototype.setContextMenu = function (menu) {
      globalThis.trayMenu = menu
      return set.call(this, menu)
    }
    globalThis.exits = 0
    const timer = globalThis.setTimeout
    globalThis.setTimeout = (fn, ms, ...args) => {
      if (ms === 20000) globalThis.exits++
      return timer(fn, ms, ...args)
    }
  })
const labels = (app) => app.evaluate(() => globalThis.trayMenu.items.map((i) => i.label).filter(Boolean))
const choose = (app, label) =>
  app.evaluate(
    (_, label) =>
      globalThis.setImmediate(() => globalThis.trayMenu.items.find((i) => i.label === label).click()),
    label,
  )
const exits = (app) => app.evaluate(() => globalThis.exits)
async function until(test) {
  for (let i = 0; i < 80; i++) {
    if (await test()) return
    await new Promise((r) => setTimeout(r, 60))
  }
  assert.fail('Timed out: ' + test)
}
async function windowed() {
  const { app, page, connect, close } = await setup()
  let quit = false
  try {
    await spy(app)
    await page.waitForSelector('.welcome')
    const call = await connect(0)
    await call('project_manage', { action: 'create', name: 'First', projectId: 'first' })
    await call('project_manage', { action: 'create', name: 'Second', projectId: 'second' })
    await page.locator('.project', { hasText: 'First' }).click()
    await page.getByRole('heading', { name: 'First' }).waitFor()
    const pid = app.process().pid
    await page.close()
    await until(async () => (await labels(app)).includes('1 agent connected'))
    assert.deepEqual(await labels(app), ['Open Workmat', '1 agent connected', 'Quit completely'])
    if (process.platform === 'darwin') await until(() => app.evaluate(({ app }) => !app.dock.isVisible()))
    // Agents keep working with no window.
    assert.equal((await call('project_list')).items.length, 2)
    await call.api.close()
    await until(async () => (await labels(app)).includes('No agents connected'))
    assert.equal(await exits(app), 0, 'Workmat must stay open after the last agent leaves')

    const next = app.waitForEvent('window')
    await choose(app, 'Open Workmat')
    const reopened = await next
    await watch(reopened)
    // It returns to the open project, not the one that changed last.
    await reopened.getByRole('heading', { name: 'First' }).waitFor()
    assert.equal(app.process().pid, pid)
    if (process.platform === 'darwin') await until(() => app.evaluate(({ app }) => app.dock.isVisible()))
    await reopened.close()

    const ended = new Promise((done) => app.process().once('exit', done))
    await choose(app, 'Quit completely')
    quit = true
    assert.equal(await ended, 0)
    console.log('Tray: close, reopen and quit passed')
  } finally {
    if (!quit) await close()
  }
}
async function service() {
  const { app, connect, close } = await setup({ launchArgs: ['--service'] })
  try {
    await spy(app)
    const call = await connect(0)
    await call('workmat_info')
    await until(async () => (await labels(app)).includes('1 agent connected'))
    await call.api.close()
    await until(async () => (await exits(app)) === 1)
    console.log('Tray: a copy that an agent started still exits')
  } finally {
    await close()
  }
}
windowed()
  .then(service)
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
