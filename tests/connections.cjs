const { setup } = require('./harness.cjs')
const { Client } = require('@modelcontextprotocol/client')
const { StdioClientTransport } = require('@modelcontextprotocol/client/stdio')
const { readFileSync, mkdirSync, writeFileSync } = require('node:fs')
const { parse } = require('smol-toml')
const { join } = require('node:path')
const assert = require('node:assert/strict')
async function run() {
  const { app, page, profile, close } = await setup({ labels: [] })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const heading = (name) => page.getByRole('heading', { name, level: 1, exact: true }).waitFor()
  const local = (name, args = {}) =>
    page.evaluate(
      async ([n, a]) => {
        const result = await window.workmat.local(n, a)
        if (result.error) throw Error(result.error.message)
        return result.data
      },
      [name, args],
    )
  const shot = async (name) => {
    await page.mouse.move(40, 55)
    await page.waitForTimeout(200)
    assert.equal(await page.locator('.connection-config').count(), 0)
    await page.screenshot({
      scale: 'css',
      path: join(__dirname, '../test-results/screenshots', name + '.png'),
    })
  }
  const clients = []
  const open = async (config) => {
    const client = new Client(
      { name: 'workmat-test', version: '1' },
      { versionNegotiation: { mode: { pin: '2026-07-28' } } },
    )
    clients.push(client)
    await client.connect(new StdioClientTransport({ ...config, stderr: 'ignore' }))
    return client
  }
  const count = async (client) => (await client.listTools()).tools.length
  const folder = join(profile, 'home', '.codex'),
    file = join(folder, 'config.toml')
  const read = () => parse(readFileSync(file, 'utf8')).mcp_servers?.workmat
  try {
    await app.evaluate(({ clipboard }) => {
      globalThis.copies = 0
      clipboard.writeText = () => globalThis.copies++
    })
    mkdirSync(folder, { recursive: true })
    const original = '# Keep this comment\n[analytics]\nenabled = false\n'
    writeFileSync(file, original)
    await page.waitForSelector('.welcome')
    await button('Connect an agent').click()
    await button('Codex').click()
    await shot('connect-codex')
    await button('Connect Codex').click()
    await heading('Agent access')
    assert.equal(await app.evaluate(() => globalThis.copies), 0)
    const initial = read()
    assert(initial.env.WORKMAT_CONNECTION && !initial.env.WORKMAT_TOKEN)
    const state = await local('prefs')
    const id = state.clients[0].id
    assert.equal(JSON.stringify(state).includes(initial.env.WORKMAT_CONNECTION), false)
    assert.equal(
      readFileSync(join(profile, 'preferences.json'), 'utf8').includes(initial.env.WORKMAT_CONNECTION),
      false,
    )
    const session = await open(initial)
    const info = (await session.callTool({ name: 'workmat_info', arguments: {} })).structuredContent
    assert.equal(info.permissions.id, id)
    assert(!('sealed' in info.permissions))
    assert((await count(session)) > 0)
    await page.locator('.client-summary').click()
    await page.waitForSelector('#notice', { state: 'hidden' })
    await shot('managed-connection')
    await button('Rotate key').click()
    await button('Replace key').click()
    await button('Rotate key').waitFor()
    const updated = read()
    assert.notEqual(initial.env.WORKMAT_CONNECTION, updated.env.WORKMAT_CONNECTION)
    assert.equal(updated.command, initial.command)
    assert.equal(await count(session), 0)
    const next = await open(updated)
    assert((await count(next)) > 0)
    assert.equal((await local('prefs')).clients[0].id, id)
    assert.equal(await app.evaluate(() => globalThis.copies), 0)
    await button('Revoke connection').click()
    await button('Revoke access').click()
    await page.waitForSelector('.no-clients')
    assert.equal(await count(next), 0)
    assert.equal(readFileSync(file, 'utf8'), original)
    await button('General').click()
    await button('Dark').click()
    await button('Agent access').click()
    await button('New connection').click()
    await button('VS Code').click()
    await page.waitForSelector('#notice', { state: 'hidden' })
    await shot('connect-vscode-dark')
    await button('Connect VS Code').click()
    await heading('Agent access')
    const settings = await local('prefs')
    assert.equal(settings.clients.length, 1)
    for (const kind of ['vscode', 'cursor', 'claude', 'antigravity']) {
      if (kind !== 'vscode')
        await local('grant', { kind, label: kind, rights: ['read'], projects: null, systems: [] })
      const client = (await local('prefs')).clients.find((c) => c.connection.kind === kind)
      const group = kind === 'vscode' ? 'servers' : 'mcpServers'
      const config = JSON.parse(readFileSync(client.connection.path, 'utf8'))[group].workmat
      assert.equal(config.command, initial.command)
      const mcp = await open(config)
      assert((await count(mcp)) > 0)
      await local('revoke', { id: client.id })
      assert(!JSON.parse(readFileSync(client.connection.path, 'utf8'))[group].workmat)
    }
    console.log(
      'All five generated client entries, vault interface, command launch, rotation and revocation passed',
    )
  } finally {
    await Promise.allSettled(clients.map((c) => c.close()))
    await close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
