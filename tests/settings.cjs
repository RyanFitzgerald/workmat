const assert = require('node:assert/strict')
const { join } = require('node:path')
const { readFileSync, mkdirSync, existsSync, realpathSync, writeFileSync } = require('node:fs')
const { setup } = require('./harness.cjs')

;(async () => {
  const { app, profile, page, close } = await setup({ labels: [] })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const section = (name) =>
    page.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name, exact: true })
  const heading = (name) => page.getByRole('heading', { name, exact: true, level: 1 }).waitFor()
  const prefs = async () => page.evaluate(async () => (await window.workmat.local('prefs')).data)
  const shot = async (name) => {
    await page.mouse.move(10, 40)
    await page.waitForTimeout(180)
    assert.equal(await page.locator('.connection-config').count(), 0)
    await page.screenshot({
      scale: 'css',
      path: join(__dirname, '../test-results/screenshots', name + '.png'),
    })
  }
  const menu = async () =>
    app.evaluate(({ Menu }) => {
      const item = Menu.getApplicationMenu()
        .items.flatMap((top) => top.submenu?.items || [])
        .find((i) => i.accelerator === 'CmdOrCtrl+,')
      item.click()
    })
  const size = async (width, height) =>
    app.evaluate(
      ({ BrowserWindow }, dims) => {
        BrowserWindow.getAllWindows()
          .find((w) => w.webContents.getURL().startsWith('wmapp:'))
          .setContentSize(...dims)
      },
      [width, height],
    )
  const checkLayout = async () => {
    for (const selector of ['.settings-sidebar', '.settings-scroll', '.settings-content']) {
      assert(
        await page.locator(selector).evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        selector + ' is too wide',
      )
    }
  }
  try {
    const skill = join(profile, 'SKILL.md')
    const dest = join(profile, 'New location')
    mkdirSync(dest)
    // Test the actual grant flow without putting test secrets in the user's clipboard.
    await app.evaluate(
      ({ clipboard, dialog }, { dest, skill }) => {
        globalThis.testCopies = 0
        clipboard.writeText = () => {
          globalThis.testCopies++
        }
        dialog.showOpenDialog = async () => ({ filePaths: [dest], canceled: false })
        dialog.showMessageBox = async () => ({ response: 0 })
        dialog.showSaveDialog = async () => ({ filePath: skill, canceled: false })
      },
      { dest, skill },
    )
    await page.waitForSelector('.welcome')
    await menu()
    await heading('General')
    const settings = await prefs()
    const check = button('Check for updates')
    if (!settings.updatable) {
      assert(!(await check.isVisible()))
      const result = await page.evaluate(() => window.workmat.local('checkForUpdates'))
      assert.match(result.error.message, /Updates are unavailable/)
    }
    // Simulate a release build in this window without contacting the update server.
    const win = await app.browserWindow(page)
    await win.evaluate(({ webContents: contents }, settings) => {
      let updateState = { status: 'idle' }
      const update = (status, percent) => {
        updateState = { status, version: '1.2.3', percent }
        contents.send('event', { updateState })
      }
      contents.ipc.handle('local', (_, action, args) => {
        if (action === 'prefs' || action === 'theme')
          return { data: { ...settings, theme: args.theme || settings.theme, updatable: true } }
        if (action === 'updateState') return { data: updateState }
        if (action === 'checkForUpdates') update('checking')
        else if (action === 'downloadUpdate') update('downloading', 42)
        else if (action === 'restartToUpdate') globalThis.restartRequested = true
        else throw Error('Unexpected action ' + action)
        return {}
      })
      globalThis.updateStatus = update
      contents.send('event', { refresh: true })
    }, settings)
    const download = button('Download Workmat 1.2.3')
    const restart = button('Restart to install Workmat 1.2.3')
    const checkAlignment = async () => {
      const footer = await page.locator('.settings-sidebar small').boundingBox()
      const control = await page.locator('.settings-sidebar small > :last-child').boundingBox()
      assert(
        Math.abs(footer.x + footer.width - control.x - control.width) < 1,
        'Update control must align right',
      )
      assert(footer.height <= 68, 'Version and update control must fit on one line')
    }
    await check.waitFor()
    await checkAlignment()
    await shot('updates-light')
    await check.click()
    await button('Checking for updates…').waitFor()
    assert(await button('Checking for updates…').isDisabled())
    await win.evaluate(() => globalThis.updateStatus('available'))
    await download.waitFor()
    await checkAlignment()
    await shot('update-available-light')
    await button('Dark').click()
    await shot('update-available-dark')
    await size(780, 510)
    await page.waitForFunction(() => innerWidth <= 800)
    await checkAlignment()
    await shot('update-available-narrow')
    await download.click()
    await page.getByText('42%', { exact: true }).waitFor()
    await checkAlignment()
    await win.evaluate(() => globalThis.updateStatus('ready'))
    await restart.waitFor()
    await checkAlignment()
    await size(1440, 900)
    await page.waitForFunction(() => innerWidth > 1150)
    await shot('update-ready-dark')
    await restart.click()
    assert(await win.evaluate(() => globalThis.restartRequested))
    await button('Back to workspace').click()
    await menu()
    await restart.waitFor()
    await button('Light').click()
    await shot('update-ready-light')
    await win.evaluate(() => globalThis.updateStatus('idle'))
    await check.waitFor()
    assert(await check.isEnabled())
    await win.evaluate(({ webContents }) => {
      webContents.ipc.removeHandler('local')
      webContents.send('event', { refresh: true })
    })
    await check.waitFor({ state: settings.updatable ? 'visible' : 'hidden' })
    await button('Back to workspace').click()
    await button('Connect an agent').click()
    await heading('New connection')
    assert(!(await page.locator('#side').isVisible()))
    await page.keyboard.press('Escape')
    await heading('Agent access')
    await page.waitForSelector('.no-clients')
    await shot('access-empty')
    await button('New connection').click()
    await heading('New connection')
    await button('Other client').click()
    const submit = button('Create and copy configuration')
    assert(await submit.isDisabled())
    await page.getByLabel('Client name').fill('Codex')
    await page.getByLabel('View projects').uncheck()
    assert(await page.getByLabel('Edit projects').isDisabled())
    assert(!(await page.getByLabel('Review comments').isChecked()))
    await page.getByLabel('Read systems').uncheck()
    assert(await submit.isDisabled())
    await page.getByLabel('View projects').check()
    await page.getByLabel('Read systems').check()
    await page.locator('#scope-systems').selectOption('workmat')
    await page.getByLabel('Edit projects').check()
    await page.getByLabel('Review comments').check()
    await shot('connection-light')
    await submit.click()
    await heading('Connection created')
    assert(
      await page
        .getByLabel('MCP configuration')
        .evaluate((el) => JSON.parse(el.value).mcpServers.workmat.env.WORKMAT_CONNECTION.length === 64),
    )
    await button('Copy again').click()
    await page.waitForSelector('#notice')
    assert.equal(await app.evaluate(() => globalThis.testCopies), 2)
    const { clients } = await prefs()
    assert.equal(clients.length, 1)
    assert.deepEqual(clients[0].systems, ['workmat'])
    assert.deepEqual(clients[0].rights.sort(), ['read', 'review', 'systemRead', 'write'])
    assert(!('key' in clients[0]))
    await button('Done').click()
    await heading('Agent access')
    assert.equal(await page.locator('.connection-config').count(), 0)
    await page.locator('.client-summary').click()
    await button('Revoke connection').click()
    await button('Cancel').click()
    assert.equal((await prefs()).clients.length, 1)
    await button('Revoke connection').click()
    await button('Revoke access').click()
    await page.waitForSelector('.no-clients')
    assert.equal((await prefs()).clients.length, 0)
    const bundled = readFileSync(join(__dirname, '../skills/workmat/SKILL.md'), 'utf8')
    const claudeSkill = join(profile, 'home', '.claude', 'skills', 'workmat', 'SKILL.md')
    const agentsSkill = join(profile, 'home', '.agents', 'skills', 'workmat', 'SKILL.md')
    assert(!existsSync(claudeSkill) && !existsSync(agentsSkill))
    await button('Install skill for Claude Code').click()
    await page.locator('.skill-installed').waitFor()
    assert.equal(readFileSync(claudeSkill, 'utf8'), bundled)
    assert(!existsSync(agentsSkill))
    await button('Install skill for Codex and other agents').click()
    await page.locator('.skill-installed').nth(1).waitFor()
    assert.equal(readFileSync(agentsSkill, 'utf8'), bundled)
    assert.equal((await prefs()).clients.length, 0)
    writeFileSync(agentsSkill, 'My instructions')
    await section('General').click()
    await section('Agent access').click()
    const replace = button('Replace skill for Codex and other agents')
    await replace.click()
    await page.waitForFunction(() => !document.querySelector('.skill-target button')?.disabled)
    assert.equal(readFileSync(agentsSkill, 'utf8'), 'My instructions')
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 1 })
    })
    await replace.click()
    await page.locator('.skill-installed').nth(1).waitFor()
    assert.equal(readFileSync(agentsSkill, 'utf8'), bundled)
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 0 })
    })
    await button('Save skill').click()
    await page.getByText(/Saved SKILL.md/).waitFor()
    assert.equal(
      readFileSync(skill, 'utf8'),
      readFileSync(join(__dirname, '../skills/workmat/SKILL.md'), 'utf8'),
    )
    await button('Back to workspace').click()
    await page.waitForSelector('.welcome')
    await menu()
    await heading('General')
    await section('Storage').click()
    await page.getByText('No database backups yet').waitFor()
    await button('Back up database').click()
    await page.getByText(/Last backup/).waitFor()
    await button('Change folder').click()
    await page.getByText(join(realpathSync(dest), 'Workmat Library'), { exact: true }).waitFor()
    assert(existsSync(join(dest, 'Workmat Library', 'workmat.sqlite')))
    await page.waitForSelector('#notice', { state: 'hidden' })
    await shot('storage')
    await section('Keyboard shortcuts').click()
    await heading('Keyboard shortcuts')
    await shot('shortcuts')
    await size(1060, 820)
    await page.waitForFunction(() => innerWidth <= 1100)
    await checkLayout()
    const lines = await page.locator('.workspace-back').evaluate((el) => {
      const range = document.createRange()
      range.selectNodeContents(el.childNodes[1])
      return range.getClientRects().length
    })
    assert.equal(lines, 1)
    await size(780, 510)
    await page.waitForFunction(() => innerWidth <= 800)
    for (const name of ['Storage', 'General', 'Keyboard shortcuts', 'Agent access']) {
      await section(name).click()
      await heading(name)
      await checkLayout()
    }
    await button('New connection').click()
    await heading('New connection')
    await checkLayout()
    await button('Other client').click()
    await checkLayout()
    await button('Cancel').click()
    await heading('Agent access')
    await size(1440, 900)
    await page.waitForFunction(() => innerWidth > 940)
    await section('General').click()
    await button('Load examples').click()
    await page.waitForSelector('#canvas')
    await page.click('#history')
    await page.locator('.revisionRow .rev').nth(1).click()
    await page.getByText('Viewing revision 2').waitFor()
    await page.click('#scale')
    await page
      .locator('#popup button')
      .filter({ hasText: /^150%$/ })
      .click()
    await page.waitForFunction(() => document.querySelector('#scale').textContent === '150%')
    const camera = () => page.locator('#world').evaluate((el) => el.style.transform)
    const before = await camera()
    await button('Agent access').click()
    await heading('Agent access')
    await page.keyboard.press('0')
    await page.keyboard.press('c')
    await page.keyboard.press('Escape')
    await page.waitForSelector('#canvas.pan')
    assert.equal(await camera(), before)
    assert.equal(await page.locator('#scale').textContent(), '150%')
    assert(await page.getByText('Viewing revision 2').isVisible())
    console.log(
      'Settings page, client permissions, revocation, skill, backup, folder move, narrow layout and review state passed',
    )
  } finally {
    await close()
  }
})().catch((error) => {
  console.error(error)
  process.exit(1)
})
