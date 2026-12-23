const { setup } = require('./harness.cjs')
const assert = require('node:assert/strict')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const manifest = (extra = {}) => ({
  id: 'mobile',
  name: 'Mobile version',
  description: 'Makes a phone-sized copy of a page',
  icon: 'device-mobile',
  access: ['read', 'write'],
  actions: {
    make_mobile: {
      title: 'Make mobile version',
      input: { width: { type: 'number', default: 390, min: 200 } },
    },
  },
  ...extra,
})
const file = (header, code) => `/* workmat-plugin/1\n${JSON.stringify(header)}\n*/\n${code}`
const mobile = (note) => `export async function make_mobile({ frame, input, workmat }) {
  const [x, y, w, h] = frame.world
  await workmat.scene_apply({ operations: [{ op: 'create', id: 'phone-' + input.width, kind: 'html', name: 'Phone',
    html: frame.html, rect: [x + w + 40, y, input.width, h] }] })
  console.log('made', input.width)
  return { message: '${note}' }
}`
;(async () => {
  const {
    app,
    page: p,
    connect,
    close,
    profile,
  } = await setup({
    labels: ['Claude Code', 'Reader', 'Scoped'],
    grants: [{}, { rights: ['read'] }, { projects: ['other'] }],
  })
  const shot = async (name) => {
    await p.mouse.move(700, 80)
    await p.waitForTimeout(250)
    await p.screenshot({ scale: 'css', path: join(__dirname, '../test-results/screenshots', name + '.png') })
  }
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  const row = (id) => p.locator(`[data-plugin="${id}"]`)
  const button = (id, name) => row(id).getByRole('button', { name, exact: true })
  try {
    await p.waitForSelector('#shell')
    const [call, reader, scoped] = await Promise.all([connect(0), connect(1), connect(2)])
    const { id: projectId } = await call('project_manage', { action: 'create', name: 'Trips' })
    const html = (
      color,
    ) => `<style>body{margin:0;padding:40px;font:18px/1.5 sans-serif;color:#1b2420;background:#fff}
      h1{font-size:44px;margin:0}</style><h1>Beyond the ordinary</h1><p id="intro" style="color:${color}">Small group trips</p>
      <p>Lorem ipsum dolor sit amet</p><img width="200" height="120" src="data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAAC">`
    await call('scene_apply', {
      projectId,
      baseRevision: 1,
      requestId: 'home',
      operations: [
        {
          op: 'create',
          id: 'home',
          name: 'Home',
          kind: 'html',
          rect: [0, 0, 800, 600],
          html: html('#c4c9c6'),
        },
        {
          op: 'create',
          id: 'about',
          name: 'About',
          kind: 'html',
          rect: [900, 0, 800, 600],
          html: '<h1>About</h1>',
        },
      ],
    })

    // Both included plugins start off. Agents cannot see or run them.
    assert.deepEqual((await call('plugin_list')).items, [])
    const check = { projectId, pluginId: 'ready-to-ship', action: 'ready_to_ship', itemId: 'home' }
    await assert.rejects(call('plugin_call', check), /PLUGIN_OFF/)
    await p.locator('.project', { hasText: 'Trips' }).click()
    await p.locator('#plugins').click()
    await p.locator('.plugin').nth(1).waitFor()
    assert.equal(await p.getByRole('switch', { checked: true }).count(), 0)
    await shot('plugins-off')

    // The user turns a check on and runs it. Marks land on the page.
    await p.getByRole('switch', { name: 'Ready to ship' }).focus()
    await p.keyboard.press(' ')
    await button('ready-to-ship', 'Check page').click()
    await row('ready-to-ship').getByText('3 problems').waitFor()
    assert.equal(await p.locator('#world .mark').count(), 3)
    const frame = await p.locator('[data-frame="home"]').boundingBox()
    const mark = await p.locator('#world .mark').first().boundingBox()
    const scale = frame.width / 800
    assert(
      Math.abs((mark.x - frame.x) / scale - 40) < 4 && (mark.y - frame.y) / scale > 100,
      JSON.stringify(mark),
    )
    await shot('plugins')

    // A problem in the list brings its spot into view.
    await row('ready-to-ship')
      .getByRole('button', { name: /Image has no alt text/ })
      .click()
    await p.waitForFunction(
      (w) => document.querySelector('[data-frame="home"]').getBoundingClientRect().width > w,
      frame.width,
    )
    await p.keyboard.press('0')

    // A read-only agent gets the same answer. The sidebar says who ran it.
    const report = await reader('plugin_call', check)
    assert.deepEqual(
      report.findings.map((f) => [f.title, !!f.pass]),
      [
        ['“Small group trips” is hard to read', false],
        ['“Lorem ipsum dolor sit amet” looks like placeholder copy', false],
        ['Image has no alt text', false],
        ['Overflow', true],
      ],
    )
    await row('ready-to-ship').getByText('Reader ran this just now').waitFor()

    // A check can follow edits by itself. It never edits, so nothing loops.
    await p.getByLabel('Run when the selected page changes').check()
    const fixed = html('#4a5a53')
      .replace('Lorem ipsum dolor sit amet', 'Leave soon')
      .replace('<img', '<img alt="Hills"')
    await call('scene_apply', {
      projectId,
      baseRevision: 2,
      requestId: 'fix',
      operations: [{ op: 'update', id: 'home', html: fixed }],
    })
    await row('ready-to-ship').getByText('Ready to ship', { exact: true }).nth(1).waitFor()
    assert.equal(await p.locator('#world .mark').count(), 0)
    await row('ready-to-ship').getByText('Ran when the page changed, just now').waitFor()

    // Click a frame to select it, or use the list. A narrow window puts the sidebar over the frame's right side.
    const about = await p.locator('[data-frame="about"]').boundingBox()
    await p.mouse.click(about.x + 12, about.y + about.height / 2)
    assert.equal(await p.getByLabel('Selected frame').inputValue(), 'about')
    await p.getByLabel('Selected frame').selectOption('home')

    // An agent saves a plugin and tests it on a copy. The project does not change.
    const guide = await call('plugin_guide')
    assert(guide.example.startsWith('/* workmat-plugin/1') && guide.manifest.properties.actions)
    const first = await call('plugin_apply', { source: file(manifest(), mobile('Version one')) })
    assert.equal(first.on, false)
    const live = { projectId, pluginId: 'mobile', action: 'make_mobile', itemId: 'home' }
    await assert.rejects(call('plugin_call', live), /PLUGIN_OFF/)
    await assert.rejects(reader('plugin_call', { ...live, draft: true }), /FORBIDDEN/)
    const draft = await call('plugin_call', { ...live, draft: true, input: { width: 400 } })
    assert.deepEqual([draft.changed, draft.logs, draft.images.length], [['phone-400'], ['made 400'], 1])
    assert.equal((await call('scene_read', { projectId })).revision, 3)

    // Only the user can turn it on. The card says who made it and what it can do.
    await row('mobile').getByText('New, made by Claude Code').waitFor()
    assert.match(await row('mobile').innerText(), /It can view and edit the project you run it in/)
    assert.equal(await p.locator('#plugins b').innerText(), '1')
    await button('mobile', 'View code').click()
    await p.locator('.codeDialog pre', { hasText: 'Version one' }).waitFor()
    await p.getByRole('button', { name: 'Close', exact: true }).click()
    await shot('plugin-new')
    await button('mobile', 'Turn on').click()
    await p.getByLabel('width').fill('420')
    await button('mobile', 'Make mobile version').click()
    await row('mobile').getByText('Version one').waitFor()
    await p.locator('[data-frame="phone-420"]').waitFor()
    const [last] = (await call('revision_list', { projectId })).items
    assert.equal(last.actor, 'Mobile version · plugin')

    // The plugin can edit. A caller that cannot edit still cannot, and neither reaches other projects.
    await assert.rejects(reader('plugin_call', live), /needs write/)
    await assert.rejects(scoped('plugin_call', live), /Project access denied/)

    // An update waits for the user while the accepted version keeps running.
    const next = file(manifest({ access: ['read', 'write', 'review'] }), mobile('Version two'))
    await assert.rejects(call('plugin_apply', { source: next }), /REVISION_CONFLICT/)
    await call('plugin_apply', { source: next, base: first.digest })
    assert.equal((await call('plugin_call', live)).message, 'Version one')
    await row('mobile').getByText('Updated by Claude Code').waitFor()
    assert.match(await row('mobile').innerText(), /view, edit and comment on/)
    await button('mobile', 'Accept update').click()
    await p.locator('#plugins b').waitFor({ state: 'detached' })
    const again = await call('plugin_call', { ...live, input: { width: 430 } })
    assert.equal(again.message, 'Version two')

    // Off means off for everyone.
    await p.getByRole('switch', { name: 'Mobile version' }).click()
    await p.locator('[data-plugin="mobile"] [aria-checked="false"]').waitFor()
    await assert.rejects(call('plugin_call', live), /PLUGIN_OFF/)
    assert(!(await reader('plugin_list')).items.some((i) => i.id === 'mobile'))

    // The sandbox has no network, files or app access. Errors carry the line.
    const probe = manifest({ id: 'probe', name: 'Probe', actions: { go: { title: 'Go', frame: false } } })
    let base
    const run = async (code) => {
      base = (await call('plugin_apply', { source: file(probe, code), base })).digest
      return call('plugin_call', { projectId, pluginId: 'probe', action: 'go', draft: true })
    }
    const blocked = await run(
      `const tries = {
        fetch: () => fetch('https://example.com'),
        import: () => import('https://example.com/a.js'),
        eval: () => eval('1'),
        socket: () => new Promise((_, no) => { new WebSocket('wss://example.com').onerror = () => no() }),
        worker: () => new Promise((_, no) => { new Worker('/plugin.js').onerror = (e) => { e.preventDefault(); no() } }),
      }
      export async function go({ workmat }) {
        const open = []
        for (const [name, fn] of Object.entries(tries)) await fn().then(() => open.push(name), () => {}).catch(() => {})
        for (const name of ['document', 'RTCPeerConnection', 'process', 'require']) if (name in self) open.push(name)
        const other = await workmat.scene_read({ projectId: 'other' })
        return { message: 'Open: ' + open.join() + '. ' + other.projectId }
      }`.replace("eval: () => eval('1')", "eval: async () => eval('1')"),
    )
    assert.equal(blocked.message, 'Open: . ' + projectId)
    await assert.rejects(
      run(`export async function go() {\n  throw Error('Too wide')\n}`),
      /Too wide \(line 5\)/,
    )
    await assert.rejects(run(`export const go = () => ({ message: 'Hi', html: '<b>' })`), /Invalid result/)

    // One plugin is one file. A shared copy starts off.
    const path = join(profile, 'shared.plugin.js')
    await app.evaluate(({ dialog }, path) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: path })
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
      dialog.showMessageBox = async () => ({ response: 0 })
    }, path)
    await row('mobile').locator('.pluginHead > button').first().click()
    await button('mobile', 'Save a copy').click()
    for (let i = 0; i < 40 && !require('node:fs').existsSync(path); i++) await p.waitForTimeout(50)
    assert.equal(readFileSync(path, 'utf8'), next)
    await button('mobile', 'Remove').click()
    await row('mobile').waitFor({ state: 'detached' })
    writeFileSync(path, next.replace('Version two', 'Version three'))
    await p.getByRole('button', { name: 'Add a plugin file' }).click()
    await row('mobile').getByText('New, added from a file').waitFor()
    await assert.rejects(call('plugin_call', live), /PLUGIN_OFF/)

    // The included sizes plugin makes ordinary frames.
    await p.getByRole('switch', { name: 'Screen sizes' }).click()
    await p.getByLabel('Widths in px').fill('390, wide')
    await button('screen-sizes', 'Make sizes').click()
    await row('screen-sizes').getByRole('alert').getByText('Enter up to 12 whole numbers').waitFor()
    await p.getByLabel('Widths in px').fill('390, 768')
    await button('screen-sizes', 'Make sizes').click()
    await row('screen-sizes').getByText('Added 2 sizes').waitFor()
    await p.locator('.textLink', { hasText: 'Show on canvas' }).click()
    await p.locator('[data-frame="home-768px"] .tile').first().waitFor()
    await shot('plugin-sizes')
    // The link only moves the view. It must not run the action again.
    await row('screen-sizes').getByText('Added 2 sizes').waitFor()
    await p.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
    await shot('plugins-dark')
    assert.deepEqual(errors, [])
    console.log('plugin checks passed')
  } catch (e) {
    await shot('plugins-failure')
    throw e
  } finally {
    await close()
  }
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
