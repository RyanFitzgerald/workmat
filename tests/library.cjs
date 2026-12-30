const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { unpack } = require('../test-results/core.cjs')
const { setup } = require('./harness.cjs')

;(async () => {
  const { app, profile, page, connect, close } = await setup()
  const project = (name) => page.locator('.project').filter({ hasText: name })
  const system = (name) => page.locator('.systemRow').filter({ hasText: name })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const action = (name) => page.getByRole('menuitem', { name, exact: true })
  const confirm = button('Move to Trash')
  const shot = async (name) => {
    await page.waitForTimeout(180)
    await page.screenshot({
      scale: 'css',
      path: join(__dirname, '../test-results/screenshots', name + '.png'),
    })
  }
  const resize = async (width, height) => {
    await app.evaluate(
      ({ BrowserWindow }, size) =>
        BrowserWindow.getAllWindows()
          .find((w) => w.webContents.getURL().startsWith('wmapp:'))
          .setContentSize(...size),
      [width, height],
    )
    await page.waitForFunction((w) => Math.abs(innerWidth - w) < 4, width)
  }
  const rightClick = async (row) => {
    await row.click({ button: 'right' })
    await action('Export').waitFor()
  }
  const projectName = () => page.locator('#name').textContent()
  const settings = async () => {
    await button('Settings').click()
    await page.locator('#settingsPage').waitFor()
  }
  const file = join(profile, 'export')
  try {
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showMessageBox = async () => ({ response: 0 })
      dialog.showSaveDialog = async () => ({ canceled: false, filePath })
    }, file)
    await page.waitForSelector('.welcome')
    await resize(1210, 824)
    await button('Load example projects').click()
    await page.waitForFunction(
      () =>
        document.querySelectorAll('.tile').length >= 2 &&
        [...document.querySelectorAll('.tile')].every((el) => el.naturalWidth > 0),
      null,
      { timeout: 15000 },
    )
    const agent = await connect(0)
    const projects = (await agent('project_list')).items
    const roam = projects.find((p) => p.name === 'Roam website')
    const deck = projects.find((p) => p.name === 'Forma pitch deck')
    const threads = (await agent('comment_list', { projectId: roam.id })).items
    const trigger = page.locator('#projects').getByRole('button', { name: 'Actions for Roam website' })
    await project(roam.name).hover()
    await trigger.click()
    await shot('project-menu')
    await action('Delete').click()
    await confirm.waitFor()
    assert(!(await confirm.evaluate((el) => document.activeElement === el)))
    await shot('delete-project')
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click()
    assert.equal(await projectName(), roam.name)
    assert.equal((await agent('project_list', { archived: true })).items.length, 0)
    await trigger.click()
    await page.mouse.click(450, 60)
    assert.equal(await page.getByRole('menu').count(), 0)
    const clip = () => app.evaluate(({ clipboard }) => clipboard.readText())
    await rightClick(project(deck.name))
    await action('Copy ID').click()
    assert.equal(await clip(), deck.id)
    await rightClick(project(deck.name))
    await action('Copy link').click()
    assert.equal(await clip(), 'workmat://project/' + deck.id)
    await rightClick(system('Roam'))
    await action('Copy link').click()
    assert.match(await clip(), /^workmat:\/\/system\/roam\/\d+\.\d+\.\d+$/)
    await rightClick(project(deck.name))
    await action('Export').click()
    await page.getByText(deck.name + ' · Revision ' + deck.revision).waitFor()
    await button('PDF').waitFor()
    await button('PNG').click()
    const frames = (await agent('scene_read', { projectId: deck.id })).items
    assert.deepEqual(await page.locator('select[aria-label="Frame"] option').allTextContents(), [
      'Whole canvas',
      ...frames.map((i) => i.name || i.id),
    ])
    await button('.workmat').click()
    await button('Save file').click()
    await page.locator('dialog').waitFor({ state: 'detached' })
    assert.equal(JSON.parse(unpack(readFileSync(file))['manifest.json']).name, deck.name)
    assert.equal(await projectName(), roam.name)

    // An inactive item can be deleted without navigating away or changing the review.
    await page.click('#history')
    await page.locator('.revisionRow .rev').nth(1).click()
    await page.getByText('Viewing revision 2').waitFor()
    await project(deck.name).focus()
    await page.keyboard.press('Shift+F10')
    await action('Export').waitFor()
    await page.keyboard.press('End')
    assert(await action('Delete').evaluate((el) => el === document.activeElement))
    await page.keyboard.press('Enter')
    await confirm.waitFor()
    await page.keyboard.press('Escape')
    await page.locator('dialog').waitFor({ state: 'detached' })
    assert(await project(deck.name).isVisible())
    await rightClick(project(deck.name))
    await action('Delete').click()
    await confirm.click()
    await project(deck.name).waitFor({ state: 'detached' })
    assert.equal(await projectName(), roam.name)
    assert(await page.getByText('Viewing revision 2').isVisible())
    assert.equal((await agent('project_list', { archived: true })).items[0].id, deck.id)
    await page.click('#top .action-trigger')
    await action('Export').click()
    await page.getByText(roam.name + ' · Revision 2').waitFor()
    await button('Save file').click()
    await page.locator('dialog').waitFor({ state: 'detached' })
    assert.equal(JSON.parse(unpack(readFileSync(file))['manifest.json']).revision, 2)

    await settings()
    await button('Dark').click()
    await page.waitForSelector('html[data-theme=dark]')
    await button('Back to workspace').click()
    await system('Roam').click()
    await page.waitForSelector('.systemHero img')
    await page.waitForSelector('#notice', { state: 'hidden' })
    await page.click('#systemTop .action-trigger')
    await shot('system-menu')
    await page.keyboard.press('Escape')
    assert(await page.locator('#systemView').isVisible())
    await rightClick(system('Orbit'))
    await action('Export').click()
    await page.getByText('Export complete.').waitFor()
    assert.equal(JSON.parse(unpack(readFileSync(file))['system.json']).id, 'orbit')
    assert.equal(await page.locator('#systemName').textContent(), 'Roam')
    await rightClick(system('Roam'))
    await action('Delete').click()
    await confirm.waitFor()
    assert.match(await page.locator('.delete-dialog').innerText(), /Linked projects/)
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click()
    assert(await page.locator('#systemView').isVisible())
    await page.click('#systemTop .action-trigger')
    await action('Delete').click()
    await page.waitForSelector('#notice', { state: 'hidden' })
    await shot('delete-system')
    await confirm.click()
    await system('Roam').waitFor({ state: 'detached' })
    await page.waitForSelector('#canvas')
    assert.equal((await agent('system_list', { archived: true })).items[0].id, 'roam')
    assert.equal(await projectName(), roam.name)
    assert(await page.getByText('Viewing revision 2').isVisible())
    // Older revisions still load the deleted system and can travel with their dependencies.
    const exported = await agent('project_export', { projectId: roam.id, history: true })
    assert(unpack(Buffer.from(exported.base64, 'base64'))['systems/' + roam.system.digest + '/system.json'])

    await settings()
    await button('Storage').click()
    await button('Restore Roam').waitFor()
    await page.waitForSelector('#notice', { state: 'hidden' })
    const sizes = page.locator('.project-sizes li')
    const listed = () => sizes.locator('data').evaluateAll((all) => all.map((el) => +el.value))
    await page.waitForFunction(() => +document.querySelector('.project-sizes data')?.value > 0)
    assert.equal(await sizes.count(), 4)
    assert.deepEqual(
      await listed(),
      (await listed()).sort((a, b) => b - a),
    )
    await shot('trash')
    const oldest = (await agent('project_list')).items.sort((a, b) => a.updated - b.updated)[0]
    await page.getByLabel('Sort projects').selectOption('oldest')
    assert((await sizes.first().textContent()).startsWith(oldest.name))
    // Escape closes the dialog and keeps Settings open.
    await page.locator('.project-sizes').getByRole('button', { name: 'Actions for Roam website' }).click()
    await action('Delete').click()
    await confirm.waitFor()
    await page.keyboard.press('Escape')
    await page.locator('dialog').waitFor({ state: 'detached' })
    assert(await page.locator('#settingsPage').isVisible())
    await button('Restore Roam').click()
    await button('Restore Forma pitch deck').click()
    await page.getByText('No deleted projects or design systems.').waitFor()
    await button('Back to workspace').click()
    await system('Roam').waitFor()
    await project(deck.name).waitFor()
    assert(await page.getByText('Viewing revision 2').isVisible())
    await page.click('#threads')
    await page.waitForSelector('#drawer')
    await page.click('#top .action-trigger')
    await action('Delete').click()
    await confirm.click()
    await project(roam.name).waitFor({ state: 'detached' })
    await page.waitForSelector('#canvas')
    assert.equal(await projectName(), deck.name)
    assert.equal(await page.locator('.compare, #drawer').count(), 0)
    await settings()
    await button('Storage').click()
    await button('Restore Roam website').click()
    await button('Back to workspace').click()
    await project(roam.name).waitFor()
    assert.equal(await projectName(), deck.name)
    assert.deepEqual((await agent('comment_list', { projectId: roam.id })).items, threads)
    assert.equal((await agent('revision_list', { projectId: roam.id })).items.length, roam.revision)

    await resize(780, 510)
    await page.locator('#top .reveal').click()
    await rightClick(system('Workmat'))
    const menu = await page.getByRole('menu').boundingBox()
    assert(menu.y >= 32 && menu.y + menu.height <= 510 && menu.x >= 0 && menu.x + menu.width <= 780)
    await page.keyboard.press('Escape')
    await page.click('#side [aria-label="Hide sidebar"]')
    // The same updates can arrive from MCP, including while reviewing a design system.
    for (const pr of projects) await agent('project_manage', { projectId: pr.id, action: 'archive' })
    await page.waitForSelector('.welcome')
    const longName = 'Darkroom ' + 'x'.repeat(160)
    const extra = await agent('project_manage', { action: 'create', name: longName, tags: ['Long'] })
    await page.waitForSelector('#canvas')
    await page.locator('#top .reveal').click()
    await page.getByPlaceholder('Find by name or tag').fill('#long')
    await project(longName).waitFor()
    assert.equal(await page.locator('.project').count(), 1)
    await settings()
    await button('Storage').click()
    await page.locator('.project-sizes li').waitFor()
    for (const selector of ['.settings-scroll', '.project-sizes'])
      assert(await page.locator(selector).evaluate((el) => el.scrollWidth <= el.clientWidth + 1), selector)
    await shot('storage-narrow')
    // Selecting a project opens it.
    await page.locator('.project-sizes li button').first().click()
    await page.locator('#settingsPage').waitFor({ state: 'detached' })
    await page.locator('#top .reveal').click()
    await rightClick(project(longName))
    await action('Delete').click()
    await confirm.waitFor()
    assert(await page.locator('.delete-dialog').evaluate((el) => el.scrollWidth <= el.clientWidth))
    await confirm.click()
    await page.waitForSelector('.welcome')
    assert((await agent('project_list', { archived: true })).items.some((p) => p.id === extra.id))
    await page.getByPlaceholder('Find by name or tag').fill('')
    await settings()
    await button('Storage').click()
    const purge = button('Permanently delete ' + longName)
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 1 })
    })
    await purge.click()
    await page.waitForFunction(() => !document.querySelector('.trash-list .purge').disabled)
    assert((await agent('project_list', { archived: true })).items.some((p) => p.id === extra.id))
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 0 })
    })
    await purge.click()
    await purge.waitFor({ state: 'detached' })
    assert(!(await agent('project_list', { archived: true })).items.some((p) => p.id === extra.id))
    await button('Back to workspace').click()
    if (await page.locator('#shell.collapsed').count()) await page.locator('.reveal').click()
    await system('Roam').click()
    await page.waitForSelector('#systemView')
    await agent('system_publish', { systemId: 'roam', action: 'archive', requestId: 'archive-roam' })
    await page.waitForSelector('.welcome')
    await resize(1210, 824)
    if (await page.locator('#shell.collapsed').count()) await page.locator('.reveal').click()
    // The first project stays open, so it shows below the cap once newer ones pass it.
    for (let i = 1; i <= 13; i++) {
      await agent('project_manage', { action: 'create', name: 'Growing ' + i })
      if (i === 1) await page.waitForSelector('.project.active')
    }
    const base = await agent('system_read', { systemId: 'workmat' })
    for (let i = 1; i <= 7; i++) {
      const systemId = 'growing-' + i
      const draft = await agent('system_apply', {
        baseDraft: 0,
        requestId: 'draft-' + i,
        manifest: {
          format: 'workmat-system/1',
          id: systemId,
          name: 'Growing ' + i,
          version: '1.0.0',
          readme: 'README.md',
          tokens: 'tokens.json',
          css: 'tokens.css',
          fonts: [],
          assets: [],
          components: null,
        },
        tokens: base.tokens,
        readme: '# Growing',
      })
      await agent('system_publish', { systemId, baseDraft: draft.draft, requestId: 'publish-' + i })
    }
    const rows = async (selector, count) => {
      await page.waitForFunction(([s, n]) => document.querySelectorAll(s).length === n, [selector, count])
    }
    await rows('.project', 8)
    await rows('.systemRow', 7)
    assert.equal(await page.locator('.loadMore').count(), 2)
    assert.match(await page.locator('.project.active').textContent(), /^Growing 1\D/)
    await shot('sidebar-capped')
    await button('Load more projects').click()
    await rows('.project', 13)
    await button('Load more design systems').click()
    await rows('.systemRow', 9)
    assert.equal(await page.locator('.loadMore').count(), 0)
    await shot('sidebar-expanded')
    console.log(
      'Library menus, export targets, cancel, sizes, Trash, restoration, permanent deletion, pinned systems and MCP updates passed',
    )
  } finally {
    await close()
  }
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
