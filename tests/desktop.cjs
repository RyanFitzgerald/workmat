const { setup } = require('./harness.cjs')
const assert = require('node:assert/strict')
const { join } = require('node:path')
;(async () => {
  const { app, profile, page: p, connect, close } = await setup()
  const shot = async (name) => {
    await p.waitForTimeout(240)
    await p.screenshot({ scale: 'css', path: join(__dirname, '../test-results/screenshots', name + '.png') })
  }
  try {
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 0 })
    })
    await p.waitForSelector('#shell')
    await shot('start')
    await p.getByText('Load example projects').click()
    await p.waitForSelector('.tile', { timeout: 12000 })
    await p.waitForFunction(
      () =>
        document.querySelectorAll('.tile').length >= 2 &&
        [...document.querySelectorAll('.tile')].every((i) => i.complete && i.naturalWidth > 0),
      null,
      { timeout: 10000 },
    )
    await p.waitForTimeout(200)
    await shot('canvas')
    assert.equal(await p.locator('.project').count(), 5)
    assert.equal(await p.locator('.systemRow').count(), 3)
    const brand = await p.locator('.brand img:visible').boundingBox()
    const checkHeader = async (theme) => {
      const logo = await p.locator('.brand img:visible').boundingBox()
      const bar = await p.locator('.titlebar').boundingBox()
      assert.equal(bar.height, 32)
      assert(logo.x <= 24 && logo.y > bar.height)
      assert.equal(logo.x, brand.x)
      const backgrounds = await p.evaluate(() =>
        ['.titlebar', '#side'].map(
          (selector) => getComputedStyle(document.querySelector(selector)).backgroundColor,
        ),
      )
      assert.equal(backgrounds[0], backgrounds[1])
      if (process.platform === 'darwin') {
        const controls = await app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()
            .find((w) => w.webContents.getURL().startsWith('wmapp:'))
            .getWindowButtonPosition(),
        )
        assert(controls.y + 14 <= bar.height)
        console.log('header', theme, { controls, logo, background: backgrounds[0] })
      }
    }
    await checkHeader('light')
    const pin = await p.locator('#world .pin').first()
    const initial = await pin.evaluate((el) => [el.style.left, el.style.top].map(parseFloat))
    const setZoom = async (percent) => {
      await p.click('#scale')
      await p
        .locator('#popup button')
        .filter({ hasText: new RegExp('^' + percent + '%$') })
        .click()
      await p.waitForFunction((z) => document.querySelector('#scale').textContent === z + '%', percent)
    }
    for (const percent of [5, 100, 400]) {
      await setZoom(percent)
      const actual = await pin.evaluate((el) => {
        const world = document.getElementById('world')
        const parent = world.getBoundingClientRect(),
          r = el.getBoundingClientRect()
        const scale = new DOMMatrix(getComputedStyle(world).transform).a
        return [(r.left + 4 - parent.x) / scale, (r.bottom - parent.y) / scale]
      })
      for (const n of [0, 1]) assert(Math.abs(actual[n] - initial[n]) < 1, 'Pin moved at ' + percent + '%')
    }
    await p.getByTitle('Fit canvas (0)').click()
    await p.waitForTimeout(350)
    await p.click('#history')
    await shot('revisions')
    await p.getByText('Compare', { exact: true }).first().click()
    await p.locator('.compare button').first().click()
    await p.getByText('Back to latest').click()
    await p.click('#editTags')
    await p.getByPlaceholder('Add a tag').fill('Summer')
    await p.getByText('Save tags').click()
    await p.locator('dialog').waitFor({ state: 'hidden' })
    const search = p.getByPlaceholder('Find by name or tag')
    await search.fill('Summer')
    await p.waitForFunction(() => document.querySelectorAll('.project').length === 1)
    await shot('filter')
    await search.fill('')
    await p.click('#top .action-trigger')
    await p.getByRole('menuitem', { name: 'Export' }).click()
    await p.getByLabel('Include comments').check()
    await p.getByLabel('Include earlier revisions').check()
    await shot('export')
    const file = join(profile, 'test.workmat')
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath })
    }, file)
    await p.getByText('Save file').click()
    await p.getByText('Save file').waitFor({ state: 'hidden' })
    assert(require('node:fs').statSync(file).size > 1000)
    await p.locator('#linkedSystem').click()
    await p.waitForSelector('.systemHero img')
    await shot('guidelines')
    await p.getByLabel('Hide sidebar').click()
    await shot('collapsed')
    await p.locator('.systemReveal').click()
    await p.getByText('Tokens', { exact: true }).click()
    await shot('tokens')
    await p.getByText('Components', { exact: true }).click()
    await p.frameLocator('iframe[title="Button preview"]').locator('button').waitFor()
    await p.frameLocator('iframe[title="Search preview"]').locator('input').waitFor()
    await p.waitForSelector('#notice', { state: 'hidden' })
    await shot('components')
    await p.locator('#workspaceSettings').click()
    await p.waitForSelector('#settingsPage')
    assert.equal(await p.locator('dialog[open]').count(), 0)
    assert(!(await p.locator('#systemView').isVisible()))
    await shot('settings-light')
    await p.getByText('System', { exact: true }).click()
    await p.waitForFunction(() =>
      Array.from(document.querySelectorAll('.theme-choices button')).some(
        (b) => b.textContent === 'System' && b.getAttribute('aria-pressed') === 'true',
      ),
    )
    for (const theme of ['dark', 'light']) {
      await app.evaluate(({ nativeTheme }, mode) => {
        nativeTheme.themeSource = mode
      }, theme)
      await p.waitForSelector('html[data-theme=' + theme + ']')
    }
    await p.getByText('Dark', { exact: true }).click()
    await p.waitForSelector('html[data-theme=dark]')
    await shot('settings')
    await p.getByRole('button', { name: /Back to workspace/ }).click()
    await p.waitForSelector('#systemView')
    await p.frameLocator('iframe[title="Search preview"]').locator('input').waitFor()
    assert.equal(await p.locator('#systemView .spec').count(), 2)
    await p.locator('.systemRow').filter({ hasText: 'Workmat' }).click()
    await p.getByText('Assets', { exact: true }).click()
    await shot('assets')
    await p.getByText('Roam website', { exact: true }).first().click()
    await p.waitForSelector('#canvas')
    await checkHeader('dark')
    await shot('dark')
    await p.getByTitle('Interact with HTML (V)').click()
    const frame = p.frameLocator('#world iframe')
    assert.equal(await frame.locator('body').evaluate(() => typeof window.workmat), 'undefined')
    const button = frame.getByText('Explore trips', { exact: true })
    await button.waitFor()
    const pos = await button.evaluate((el) => {
      const r = el.getBoundingClientRect()
      return [(r.x + r.width / 2) / innerWidth, (r.y + r.height / 2) / innerHeight]
    })
    const box = await p.locator('#world iframe').boundingBox()
    await p.mouse.move(box.x + box.width * pos[0], box.y + box.height * pos[1])
    await p.waitForTimeout(300)
    assert.equal(await button.evaluate((b) => b.matches(':hover')), true)
    await shot('hover')
    await p.mouse.click(box.x + box.width * pos[0], box.y + box.height * pos[1])
    await p.waitForTimeout(900)
    await shot('scroll')
    await p.getByTitle('Add a pin or drag over an area (C)').click()
    const area = await p.locator('.frame').first().boundingBox()
    const x = area.x + area.width * 0.15,
      y = area.y + area.height * 0.3
    await p.mouse.move(x, y)
    await p.mouse.down()
    await p.mouse.move(x + 120, y + 65, { steps: 6 })
    await p.mouse.up()
    await p.getByPlaceholder('Leave a comment').fill('Increase contrast here.')
    await p.getByRole('button', { name: 'Comment', exact: true }).click()
    await p.waitForSelector('#drawer .thread.focus')
    await p.waitForTimeout(1200)
    await shot('comment')
    const client = await connect(0)
    const projectId = (await client('project_list', { query: 'Roam website' })).items[0].id
    const feedback = (await client('comment_list', { projectId })).items.at(-1)
    console.log('desktop feedback', feedback.area, feedback.scroll)
    assert.equal(feedback.body, 'Increase contrast here.')
    assert(feedback.scroll?.[1] > 0)
    assert(feedback.crop)
    assert.equal((await client('comment_context', { projectId, commentId: feedback.id })).images.length, 2)
    await p.getByLabel('Close comments').click()
    const deck = (await client('project_list', { query: 'Forma pitch deck' })).items[0]
    await client('scene_apply', {
      projectId: deck.id,
      baseRevision: deck.revision,
      requestId: 'layout',
      operations: [{ op: 'layout', background: '#E9EBEF', grid: false }],
    })
    await p.getByText('Forma pitch deck', { exact: true }).first().click()
    await p.waitForSelector('#present')
    await p.waitForFunction(() => document.querySelectorAll('.tile').length >= 4)
    await p.waitForTimeout(450)
    const canvas = () =>
      p
        .locator('#canvas')
        .evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).backgroundImage])
    const editor = await canvas()
    assert.equal(editor[0], 'rgb(20, 22, 26)')
    assert.match(editor[1], /radial-gradient/)
    await shot('deck')
    await p.click('#present')
    await p.keyboard.press('ArrowRight')
    await p.waitForTimeout(550)
    assert.deepEqual(await canvas(), ['rgb(233, 235, 239)', 'none'])
    await shot('present')
    await p.keyboard.press('Escape')
    await p.waitForSelector('#canvas:not(.showing)')
    assert.deepEqual(await canvas(), editor)
    const labels = await client('project_manage', { action: 'create', name: 'Label spacing' })
    await client('scene_apply', {
      projectId: labels.id,
      baseRevision: labels.revision,
      requestId: 'labels',
      operations: [
        { op: 'create', kind: 'text', id: 'note', rect: [0, -80, 1440, 40], text: '01 / Upcoming' },
        { op: 'create', kind: 'html', id: 'desktop', rect: [0, 0, 1440, 320], html: '<p>Upcoming</p>' },
        { op: 'create', kind: 'text', id: 'caption', rect: [1500, -48, 390, 40], text: 'Mobile' },
        { op: 'create', kind: 'html', id: 'mobile', rect: [1500, 0, 390, 320], html: '<p>Mobile</p>' },
      ],
    })
    await p.locator('.project').filter({ hasText: 'Label spacing' }).click()
    const tag = p.locator('#world .tag').filter({ hasText: 'desktop' })
    await setZoom(100)
    const normal = await tag.boundingBox()
    for (const percent of [200, 100, 50, 25]) {
      await setZoom(percent)
      const label = await tag.boundingBox()
      const note = await p.locator('[data-frame="note"]').boundingBox()
      assert.equal(label.height, normal.height * Math.min(1, percent / 100))
      assert(label.y >= note.y + note.height, 'Frame label covered text at ' + percent + '%')
      assert.equal(await p.locator('#world .tag').count(), 1, 'No room for a label above the mobile frame')
    }
    await p.getByText('Agent access', { exact: true }).first().click()
    await p.waitForSelector('.client-list')
    await shot('access')
    await p.getByRole('button', { name: 'New connection' }).click()
    await p.getByRole('button', { name: 'Connect Claude Code' }).waitFor()
    await p.getByRole('heading', { name: 'Permissions' }).click()
    await shot('new-connection')
    console.log('desktop checks passed')
  } catch (e) {
    await shot('failure')
    throw e
  } finally {
    await close()
  }
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
