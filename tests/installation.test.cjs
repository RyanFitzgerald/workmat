const { test } = require('node:test')
const assert = require('node:assert/strict')
const { mkdirSync, writeFileSync, readFileSync, existsSync, mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { execFileSync, spawnSync } = require('node:child_process')
const {
  Workspace,
  checkKeychainHome,
  registration,
  installLauncher,
  installSkill,
  skillStatus,
  launcherPath,
  pathTarget,
  enableCommand,
  issue,
  unlock,
  configPaths,
  revoke,
  connectionSettings,
  owner,
  descriptions,
} = require('../test-results/core.cjs')
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "workmat's test "))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const ws = new Workspace(join(root, 'profile'))
  const rt = {
    home: join(root, 'home'),
    appData: join(root, 'app data'),
    isolated: true,
    packaged: false,
    executable: process.execPath,
    source: resolve(__dirname, '..'),
    resources: resolve('test-results'),
  }
  mkdirSync(rt.home)
  const mem = new Map()
  const vault = {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (s) => {
      const k = String(mem.size)
      mem.set(k, s)
      return Buffer.from(k)
    },
    decryptStringAsync: async (b) => ({ result: mem.get(b.toString()) }),
  }
  return { ws, rt, root, vault }
}
test('launcher keeps the same executable path after a move and respects other commands', async (t) => {
  const { ws, rt, root } = fixture(t)
  const bin = launcherPath(ws, rt)
  if (process.platform !== 'win32') {
    const first = join(root, "Version one's app"),
      second = join(root, 'Version two')
    for (const [name, version] of [
      [first, 'one'],
      [second, 'two'],
    ]) {
      writeFileSync(name, '#!/bin/sh\nprintf "%s" "' + version + ' $ELECTRON_RUN_AS_NODE $1 $2"\n', {
        mode: 0o700,
      })
      const cmd = installLauncher(ws, { ...rt, packaged: true, executable: name })
      assert.equal(cmd, bin)
      assert.equal(
        execFileSync(cmd, ['mcp', '--stdio'], { encoding: 'utf8' }),
        [version, 1, join(rt.source, 'dist', 'adapter.cjs'), ws.profile].join(' '),
      )
    }
    // Agents probe the command from sandboxes where Electron aborts: answer before launching it.
    assert.match(execFileSync(bin, ['--help'], { encoding: 'utf8' }), /^Usage: workmat/)
    assert.throws(() => execFileSync(bin, ['--version'], { stdio: 'pipe' }), { status: 2 })
    assert.equal(
      execFileSync(bin, ['workmat://project/a'], {
        encoding: 'utf8',
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      }),
      'two  workmat://project/a ',
    )
    const saved = process.env.PATH
    try {
      await enableCommand(ws, rt)
      await enableCommand(ws, rt)
      assert.equal(readFileSync(pathTarget(rt), 'utf8').match(/export PATH/g).length, 1)
    } finally {
      process.env.PATH = saved
    }
  } else {
    const first = installLauncher(ws, rt)
    const second = installLauncher(ws, { ...rt, packaged: true, executable: process.execPath })
    assert.equal(first, second)
    assert.equal(execFileSync(second, ['-p', '"moved"'], { encoding: 'utf8' }).trim(), 'moved')
    // The MCP command runs the relay and passes on its exit code.
    const env = { ...process.env, WORKMAT_CONNECTION: '', WORKMAT_TOKEN: '' }
    const relay = spawnSync(second, ['mcp', '--stdio'], { encoding: 'utf8', env })
    assert.equal(relay.status, 1)
    assert.match(relay.stderr, /Missing Workmat connection/)
  }
  writeFileSync(bin, 'unrelated command')
  assert.throws(() => installLauncher(ws, rt), /another installation/)
  assert.equal(readFileSync(bin, 'utf8'), 'unrelated command')
})
test(
  'the MCP command reports an error instead of crashing in a sandboxed shell',
  { skip: process.platform !== 'darwin' },
  (t) => {
    const { ws, rt } = fixture(t)
    const cmd = installLauncher(ws, { ...rt, executable: require('electron') })
    const run = (rules, env) =>
      spawnSync(
        '/usr/bin/sandbox-exec',
        ['-p', '(version 1)(allow default)' + rules, cmd, 'mcp', '--stdio'],
        {
          encoding: 'utf8',
          timeout: 20000,
          env: { ...process.env, ...env },
        },
      )
    const rules = '(deny mach-lookup)(deny network*)'
    const missing = run(rules, { WORKMAT_CONNECTION: '', WORKMAT_TOKEN: '' })
    assert.deepEqual([missing.status, missing.signal], [1, null])
    assert.match(missing.stderr, /Missing Workmat connection/)
    // Without a running app the relay must fail to start one, not abort.
    for (const extra of ['', '(deny file-write*)']) {
      const result = run(rules + extra, { WORKMAT_TOKEN: 'a'.repeat(64) })
      assert.deepEqual([result.status, result.signal], [1, null])
      assert.match(result.stderr, /outside the sandbox/)
    }
  },
)
test('tool schemas have no item lists, which make Codex hide the tool', () => {
  assert(!/"items":\[/.test(JSON.stringify(descriptions)))
  const { region } = descriptions.find((d) => d.name === 'render').inputSchema.properties
  assert.deepEqual(region, { type: 'array', items: { type: 'number' }, minItems: 4, maxItems: 4 })
})
test('registration preserves comments, detects edits and refuses an existing server', (t) => {
  const { root } = fixture(t)
  const file = join(root, 'mcp.json')
  const cfg = { command: '/a path/workmat', args: ['mcp', '--stdio'], env: { WORKMAT_CONNECTION: 'local' } }
  const before = '{\r\n  // Keep this\r\n  "servers": { "other": { "command": "other" }, },\r\n}'
  writeFileSync(file, before)
  const pending = registration('vscode', file, cfg)
  writeFileSync(file, before + ' ')
  assert.throws(() => pending.apply(), /settings changed/)
  const add = registration('vscode', file, cfg)
  const undo = add.apply()
  assert.match(readFileSync(file, 'utf8'), /Keep this/)
  assert.throws(() => registration('vscode', file, cfg), /different Workmat entry/)
  undo()
  assert.equal(readFileSync(file, 'utf8'), before + ' ')
  writeFileSync(file, '{"servers":')
  assert.throws(() => registration('vscode', file, cfg), /syntax/)
  assert.equal(readFileSync(file, 'utf8'), '{"servers":')
})
test('protected reference, raw HTTP opt-in, old key rotation and fail-closed vault', async (t) => {
  const { ws, rt, vault } = fixture(t)
  await assert.rejects(
    issue(ws, rt, { isAsyncEncryptionAvailable: async () => false }, { ...owner, kind: 'manual' }),
    /Unlock/,
  )
  assert.equal(ws.conf.clients.length, 0)
  assert(!existsSync(launcherPath(ws, rt)))
  const first = await issue(ws, rt, vault, { ...owner, kind: 'manual' })
  const reference = first.config.mcpServers.workmat.env.WORKMAT_CONNECTION
  const key = await unlock(ws, vault, reference)
  assert.equal(ws.auth(reference), undefined)
  assert(ws.auth(key))
  assert(!JSON.stringify(connectionSettings(ws, rt)).includes(key))
  assert(!JSON.stringify(ws.conf).includes(key))
  const id = ws.conf.clients[0].id
  const second = await issue(ws, rt, vault, null, id)
  await assert.rejects(unlock(ws, vault, reference), /expired/)
  assert(!ws.auth(key))
  assert.equal(
    ws.auth(await unlock(ws, vault, second.config.mcpServers.workmat.env.WORKMAT_CONNECTION)).id,
    id,
  )
  const raw = ws.grant({ ...owner, label: 'Old HTTP' })
  const old = ws.auth(raw)
  const rotated = await issue(ws, rt, vault, null, old.id)
  assert.equal(ws.auth(raw), undefined)
  assert.deepEqual(ws.auth(rotated.config.mcpServers.workmat.env.WORKMAT_TOKEN), old)
})
test('changes to a client profile block rotation and do not block revocation', async (t) => {
  const { ws, rt, vault } = fixture(t)
  await issue(ws, rt, vault, { ...owner, kind: 'cursor' })
  const file = configPaths(rt).cursor
  const original = JSON.parse(readFileSync(file, 'utf8'))
  const ref = original.mcpServers.workmat.env.WORKMAT_CONNECTION
  const key = await unlock(ws, vault, ref)
  const c = ws.auth(key)
  const updated = JSON.stringify({ mcpServers: { workmat: { command: 'custom' } } })
  writeFileSync(file, updated)
  await assert.rejects(issue(ws, rt, vault, null, c.id), /different Workmat entry/)
  assert.deepEqual(ws.auth(key), c)
  assert.match(revoke(ws, rt, c.id), /Access revoked/)
  assert.equal(ws.auth(key), undefined)
  assert.equal(readFileSync(file, 'utf8'), updated)
})
test('failed preference writes restore the previous client configuration', async (t) => {
  const { ws, rt, vault } = fixture(t)
  installLauncher(ws, rt)
  const file = configPaths(rt).claude
  const original = '{"other":true}'
  writeFileSync(file, original)
  ws.save = () => {
    throw Error('No storage')
  }
  await assert.rejects(issue(ws, rt, vault, { ...owner, kind: 'claude' }), /No storage/)
  assert.equal(readFileSync(file, 'utf8'), original)
  assert.equal(ws.conf.clients.length, 0)
})

test('antigravity registration writes mcp_config.json, preserves other servers, rotates and revokes', async (t) => {
  const { ws, rt, vault } = fixture(t)
  const file = configPaths(rt).antigravity
  assert.equal(file, join(rt.home, '.gemini', 'config', 'mcp_config.json'))
  mkdirSync(join(rt.home, '.gemini', 'config'), { recursive: true })
  writeFileSync(file, JSON.stringify({ mcpServers: { other: { url: 'https://example.com/mcp' } } }, null, 2))
  const created = await issue(ws, rt, vault, { ...owner, kind: 'antigravity' })
  assert.equal(created.client, 'Antigravity')
  const added = JSON.parse(readFileSync(file, 'utf8'))
  assert.deepEqual(added.mcpServers.other, { url: 'https://example.com/mcp' })
  assert.equal(added.mcpServers.workmat.command, launcherPath(ws, rt))
  assert.deepEqual(added.mcpServers.workmat.args, ['mcp', '--stdio'])
  assert(!('type' in added.mcpServers.workmat))
  const firstRef = added.mcpServers.workmat.env.WORKMAT_CONNECTION
  assert(firstRef)
  const id = ws.conf.clients[0].id
  await issue(ws, rt, vault, null, id)
  const rotated = JSON.parse(readFileSync(file, 'utf8'))
  assert.notEqual(rotated.mcpServers.workmat.env.WORKMAT_CONNECTION, firstRef)
  assert.deepEqual(rotated.mcpServers.other, { url: 'https://example.com/mcp' })
  assert.equal(revoke(ws, rt, id), undefined)
  const removed = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(removed.mcpServers.workmat, undefined)
  assert.deepEqual(removed.mcpServers.other, { url: 'https://example.com/mcp' })
})

test('a replacement HOME is rejected before the OS key store is contacted', (t) => {
  const { root, rt } = fixture(t)
  assert.throws(() => checkKeychainHome(rt.home, root), /different home/)
  assert.doesNotThrow(() => checkKeychainHome(rt.home, rt.home))
})

test('skill installation protects existing files and stays inside the selected agent folder', async (t) => {
  const { rt, root } = fixture(t)
  const state = () => skillStatus(rt).map((s) => s.state)
  assert.deepEqual(state(), ['available', 'available'])
  const noPrompt = async () => assert.fail('Unexpected replacement')
  await assert.rejects(installSkill(rt, '../other', noPrompt))
  await installSkill(rt, 'agents', noPrompt)
  await installSkill(rt, 'agents', noPrompt)
  assert.deepEqual(state(), ['available', 'installed'])
  const path = join(rt.home, '.agents', 'skills', 'workmat', 'SKILL.md')
  writeFileSync(path, 'Custom')
  assert.deepEqual(state(), ['available', 'different'])
  await assert.rejects(
    installSkill(rt, 'agents', async (file) => {
      assert.equal(file, path)
      writeFileSync(path, 'New edit')
      return true
    }),
    /changed/,
  )
  assert.equal(readFileSync(path, 'utf8'), 'New edit')
  const other = join(root, 'other')
  mkdirSync(other)
  require('node:fs').symlinkSync(
    other,
    join(rt.home, '.claude'),
    process.platform === 'win32' ? 'junction' : 'dir',
  )
  assert.deepEqual(state(), ['blocked', 'different'])
  await assert.rejects(installSkill(rt, 'claude', noPrompt), /link/)
  assert(!existsSync(join(other, 'skills')))
})
