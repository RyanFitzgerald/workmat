const { Workspace, rights } = require('../test-results/core.cjs')
const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js')
const { mkdtempSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { _electron } = require('playwright-core')
const root = join(__dirname, '..')
// Starts the relay as the installed launcher does.
function adapter(profile, token) {
  const binary = process.env.WORKMAT_BINARY
  const env = { ...process.env, WORKMAT_PROFILE: profile, WORKMAT_TOKEN: token }
  if (!binary)
    return { command: process.execPath, args: [join(root, 'scripts/cli.cjs'), 'mcp', '--stdio'], env }
  const resources = join(binary, process.platform === 'darwin' ? '../../Resources' : '../resources')
  return {
    command: binary,
    args: [join(resources, 'app.asar', 'dist', 'adapter.cjs'), profile],
    env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
  }
}
async function watch(page) {
  // Let Electron drive prefers-color-scheme. Playwright normally forces light media.
  await page.emulateMedia({ colorScheme: null })
  page.setDefaultTimeout(5500)
  page.on('pageerror', (e) => console.log('renderer error', e))
  page.on('console', (l) => {
    if (l.type() === 'error') console.log('renderer log', l.text().slice(0, 200))
  })
}
async function setup({ labels = ['Author', 'Reviewer'], grants = [], launchArgs = [] } = {}) {
  const profile = mkdtempSync(join(tmpdir(), 'wm-test-'))
  const ws = new Workspace(profile)
  const db = ws.open(join(root, 'dist/systems'))
  const sys = db.system('roam')
  ws.save({ approved: [sys.digest], theme: 'light' })
  db.close()
  const env = { ...process.env, WORKMAT_PROFILE: profile }
  delete env.ELECTRON_RUN_AS_NODE
  const tokens = labels.map((label, i) =>
    ws.grant({ label, rights, projects: null, systems: null, ...grants[i] }),
  )
  const app = await _electron.launch({
    executablePath: process.env.WORKMAT_BINARY || require('electron'),
    args: process.env.WORKMAT_BINARY ? launchArgs : [root, ...launchArgs],
    env,
    timeout: 15000,
  })
  // Keep test credentials in this disposable Electron process. No test builds,
  // profile switches or environment flags can disable encryption in the app.
  await app.evaluate(({ safeStorage }) => {
    const entries = new Map()
    safeStorage.isAsyncEncryptionAvailable = async () => true
    safeStorage.encryptStringAsync = async (value) => {
      const id = String(entries.size + 1)
      entries.set(id, value)
      return Buffer.from(id)
    }
    safeStorage.decryptStringAsync = async (data) => {
      const result = entries.get(data.toString())
      if (!result) throw Error('Unrecognized test credential')
      return { result, shouldReEncrypt: false }
    }
  })
  // An agent starts Workmat without a window.
  const page = launchArgs.includes('--service') ? undefined : await app.firstWindow()
  if (page) await watch(page)
  const clients = []
  async function connect(i) {
    const client = new Client({ name: 'wm-test-' + i, version: '1.0' })
    const transport = new StdioClientTransport(adapter(profile, tokens[i] || 'invalid'))
    await client.connect(transport)
    clients.push(client)
    const call = async (name, args = {}) => {
      const response = await client.callTool({ name, arguments: args })
      if (response.isError) throw Error(response.content[0].text)
      return {
        ...response.structuredContent,
        images: response.content.filter((c) => c.type === 'image').map((c) => Buffer.from(c.data, 'base64')),
      }
    }
    call.api = client
    return call
  }
  const close = async () => {
    for (const c of clients) await c.close()
    await app.close()
    require('node:fs').rmSync(profile, { recursive: true, force: true, maxRetries: 5 })
  }
  return { app, profile, tokens, token: tokens[0], page, connect, close, sys }
}
module.exports = { setup, adapter, watch }
