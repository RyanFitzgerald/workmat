const { setup } = require('./harness.cjs')
const assert = require('node:assert/strict')
const { join } = require('node:path')
const { unpack } = require('../test-results/core.cjs')

;(async () => {
  const { app, page, connect, close } = await setup()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url())
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const item = (name) => page.locator('.component-example[aria-label="' + name + '"]')
  const preview = (name) => item(name).frameLocator('iframe')
  const shot = async (name) => {
    await page.mouse.move(110, 90)
    await page.waitForTimeout(200)
    await page.screenshot({
      path: join(__dirname, '../test-results/screenshots/', name + '.png'),
      scale: 'css',
    })
  }
  const resize = async (w, h) => {
    await app.evaluate(
      ({ BrowserWindow }, size) =>
        BrowserWindow.getAllWindows()
          .find((w) => w.webContents.getURL().startsWith('wmapp:'))
          .setContentSize(...size),
      [w, h],
    )
    await page.waitForFunction((width) => Math.abs(innerWidth - width) < 4, w)
  }
  const approval = page.getByRole('switch', { name: 'Live previews' })
  const find = page.getByLabel('Find a component')
  const category = page.getByLabel('Filter by category')
  try {
    await page.waitForSelector('.welcome')
    await resize(1210, 844)
    await app.evaluate(({ dialog, clipboard }) => {
      dialog.showMessageBox = async () => ({ response: 0 })
      clipboard.writeText = (text) => {
        globalThis.testHTML = text
      }
    })
    const agent = await connect(0)
    const { example, componentStarter } = await agent('system_guide')
    assert.equal(componentStarter.components.length, 16)
    assert.equal(
      componentStarter.components.find((c) => c.export === 'Base.tabs').exampleProps.selected,
      'Overview',
    )
    assert(componentStarter.components.find((c) => c.export === 'Base.badge').choices.tone.includes('error'))
    const systemId = 'north'
    const { manifest, tokens, readme } = example
    Object.assign(manifest, { id: systemId, name: 'North' })
    Object.assign(tokens.color, {
      action: '#264C46',
      'on-action': '#FFFFFF',
      'action-hover': '#163835',
      ink: '#202424',
      'surface-100': '#FFFFFF',
      'surface-200': '#F3F6F5',
    })
    const draft = await agent('system_apply', {
      manifest,
      tokens,
      readme:
        readme +
        '\n\n## Colour pairs\n\n| Foreground | Background | Use |\n|---|---|---|\n| `ink` | surface-100 | **Body text** |\n\n- One\n- Two\n\n<img src="https://example.invalid" onerror="throw 1">',
      starterComponents: true,
      requestId: 'starter',
      baseDraft: 0,
    })
    const initial = await agent('system_read', { systemId, draft: true })
    assert.deepEqual(
      initial.manifest.components.exports,
      componentStarter.components.map((c) => c.export),
    )
    const pin = await agent('system_publish', { systemId, baseDraft: draft.draft, requestId: 'publish' })
    const exported = await agent('system_export', { systemId })
    const files = unpack(Buffer.from(exported.base64, 'base64'))
    assert(files['components.js'] && files['components.css'])
    await page.locator('.systemRow', { hasText: 'North' }).click()
    await page.locator('.rules td strong').getByText('Body text').waitFor()
    assert.equal(await page.locator('.rules td code').textContent(), 'ink')
    assert.equal(await page.locator('.rules li').count(), 2)
    assert.equal(await page.locator('.rules img').count(), 0)
    await button('Components').click()
    await item('Data table').waitFor()
    assert.equal(await page.locator('.component-example').count(), 16)
    assert.equal(initial.componentRuntime, 'built-in')
    assert.equal(await approval.getAttribute('aria-checked'), 'true')
    assert.equal(await button('Review and allow').count(), 0)
    await preview('Text input').locator('input').waitFor()
    const live = preview('Button').locator('button')
    await live.waitFor()
    assert.equal(await live.evaluate((el) => getComputedStyle(el).backgroundColor), 'rgb(38, 76, 70)')
    assert.equal(await live.evaluate(() => typeof window.workmat), 'undefined')
    assert((await page.locator('.spec').count()) < 6, 'Offscreen previews loaded')
    await shot('starter-components')
    const sample = item('Button')
    await sample.getByText('Properties').click()
    await sample.getByLabel('Variant').selectOption({ label: 'Secondary' })
    await sample.getByLabel('Label').fill('Save draft')
    await preview('Button').getByRole('button', { name: 'Save draft' }).waitFor()
    assert.equal(await live.evaluate((el) => getComputedStyle(el).backgroundColor), 'rgb(255, 255, 255)')
    await sample.getByRole('heading').click()
    await shot('component-properties')
    const tricky = `Sam's "A&B" <offer> wm-system:label`
    await sample.getByLabel('Label').fill(tricky)
    await preview('Button').getByRole('button', { name: tricky }).waitFor()
    await sample.getByText('Copy HTML').click()
    await page.getByText('Copied HTML for Button.').waitFor()
    const html = await app.evaluate(() => globalThis.testHTML)
    await sample.getByText('Reset').click()
    await preview('Button').getByRole('button', { name: 'Save changes' }).waitFor()
    await sample.getByText('Properties').click()
    assert.equal((await agent('system_read', { systemId })).digest, pin.digest)
    const { id: projectId } = await agent('project_manage', { action: 'create', name: 'Review' })
    const { id, version, digest } = pin
    await agent('system_bind', {
      projectId,
      system: { id, version, digest },
      baseRevision: 1,
      requestId: 'bind',
    })
    const all = componentStarter.components
      .map(({ export: key }) => '<div data-wm-component="' + key + '"></div>')
      .join('')
    await agent('scene_apply', {
      projectId,
      requestId: 'demo',
      baseRevision: 2,
      operations: [{ op: 'create', id: 'controls', kind: 'html', rect: [0, 0, 900, 2400], html: html + all }],
    })
    const inspect = await agent('inspect', {
      projectId,
      itemId: 'controls',
      selector: '.wm-base,textarea,select,table,progress,[data-wm-error]',
    })
    assert.equal(inspect.elements[0].text, tricky)
    assert.equal(inspect.elements.filter((n) => n.error).length, 0)
    for (const key of [
      'button',
      'input',
      'textarea',
      'select',
      'table',
      'fieldset',
      'article',
      'progress',
      'nav',
    ]) {
      assert(
        inspect.elements.some((el) => el.tag === key),
        key,
      )
    }

    await agent('scene_apply', {
      projectId,
      baseRevision: 3,
      requestId: 'wrong-props',
      operations: [
        {
          op: 'create',
          id: 'invalid',
          kind: 'html',
          rect: [1000, 0, 500, 300],
          html: `<div data-wm-component="Base.badge" data-wm-props='{"tone":"danger"}'></div><div data-wm-component="Base.tabs" data-wm-props='{"selected":0}'></div>`,
        },
      ],
    })
    const invalid = await agent('inspect', { projectId, itemId: 'invalid' })
    assert.equal(invalid.elements.filter((el) => el.error).length, 2)
    assert.match(invalid.elements[0].text, /tone.*warning, error/)
    assert.match(invalid.elements[1].text, /selected must be a string/)
    await category.selectOption('Data display')
    const table = preview('Data table')
    await table.locator('table').waitFor()
    assert.equal(await table.locator('tbody tr').count(), 3)
    await page.waitForSelector('#notice', { state: 'hidden' })
    await shot('component-table')
    await item('Data table').getByText('Properties').click()
    await item('Data table').getByLabel('Rows').fill('[]')
    await table.getByText('No projects yet.').waitFor()
    await find.fill('ZZZmissing')
    await button('Clear filters').click()
    assert.equal(await category.inputValue(), '')
    for (const { export: key, title } of componentStarter.components) {
      await find.fill(key)
      const row = item(title)
      await row.waitFor()
      const frame = preview(title)
      await frame.locator('#sample > .wm-base').waitFor()
      assert.equal(await frame.locator('[data-wm-error]').count(), 0)
      assert.equal(
        await frame.locator('body').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        true,
        title,
      )
      if (title === 'Switch') {
        const sw = frame.getByRole('switch')
        await sw.focus()
        await page.keyboard.press('Space')
        assert.equal(await sw.getAttribute('aria-checked'), 'false')
      }
      if (title === 'Dialog') {
        await frame.getByText('Review changes').click()
        await frame.getByRole('dialog').waitFor()
        await frame.getByText('Cancel').click()
      }
      if (title === 'Pagination') {
        await frame.getByText('Next').click()
        await frame.getByText('3 of 8').waitFor()
      }
    }
    await find.fill('')
    await category.selectOption('Navigation')
    await button('Settings').click()
    await button('Dark').click()
    await page.waitForSelector('html[data-theme=dark]')
    await button('Back to workspace').click()
    await preview('Pagination').locator('output').waitFor()
    await shot('component-navigation')
    await resize(780, 510)
    await preview('Tabs').getByText('Overview').waitFor()
    assert(await page.locator('#systemScroll').evaluate((el) => el.scrollWidth <= el.clientWidth))
    await approval.click()
    await page.waitForFunction(() => !document.querySelector('iframe.spec'))
    assert.equal(
      (await agent('inspect', { projectId, itemId: 'controls' })).warnings.includes(
        'Component bundle blocked',
      ),
      true,
    )
    assert.equal((await agent('system_read', { systemId })).componentRuntime, 'disabled')
    await approval.click()
    await preview('Tabs').getByText('Overview').waitFor()
    await resize(1210, 844)
    if (await page.locator('.systemReveal').isVisible()) await button('Show sidebar').click()
    await page.locator('.systemRow', { hasText: 'Roam' }).click()
    await button('Components').click()
    await approval.click()
    await button('Review and allow').waitFor()
    assert.equal((await agent('system_read', { systemId: 'roam' })).componentRuntime, 'needs-approval')
    await approval.click()
    assert.equal(await approval.getAttribute('aria-checked'), 'false')
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 1 })
    })
    await button('Review and allow').click()
    await page.frameLocator('iframe[title="Button preview"]').locator('button').waitFor()
    assert.equal((await agent('system_read', { systemId: 'roam' })).componentRuntime, 'approved')
    await page.locator('.systemRow', { hasText: 'Workmat' }).click()
    await button('Components').click()
    await page.getByText('No component bundle').waitFor()
    assert.equal(await page.locator('.component-example').count(), 0)
    assert.deepEqual(errors, [])
    console.log(
      '16 starter components, local approval, property previews, copied HTML, token styling, keyboard and filtering passed',
    )
  } finally {
    await close()
  }
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
