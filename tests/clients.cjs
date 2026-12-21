// Discovery only. Isolate both client configurations. No model calls or user settings.
const fs = require('node:fs'),
  path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')
const { createInterface } = require('node:readline')
const assert = require('node:assert/strict')
const { setup } = require('./harness.cjs')
const { rights } = require('../test-results/core.cjs')
async function run() {
  const { profile, page, close } = await setup({ labels: [] })
  const dir = path.join(profile, 'home')
  const codex = path.join(dir, '.codex')
  try {
    fs.mkdirSync(codex, { recursive: true })
    fs.writeFileSync(
      path.join(codex, 'config.toml'),
      'cli_auth_credentials_store = "file"\nmcp_oauth_credentials_store = "file"\n[analytics]\nenabled = false\n',
    )
    for (const kind of ['codex', 'claude']) {
      const connected = await page.evaluate(
        async ([kind, rights]) => {
          const result = await window.workmat.local('grant', {
            label: kind,
            kind,
            rights,
            projects: null,
            systems: null,
          })
          if (result.error) throw Error(result.error.message)
          return result.data.client
        },
        [kind, rights],
      )
      assert(connected)
    }
    const env = {
      ...process.env,
      CLAUDE_CONFIG_DIR: dir,
      CODEX_HOME: codex,
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      DISABLE_AUTOUPDATER: '1',
    }
    delete env.ELECTRON_RUN_AS_NODE
    delete env.WORKMAT_TOKEN
    delete env.WORKMAT_CONNECTION
    const options = { cwd: dir, env }
    const server = spawn('codex', ['app-server'], { ...options, stdio: ['pipe', 'pipe', 'ignore'] })
    const send = (id, method, params) => server.stdin.write(JSON.stringify({ id, method, params }) + '\n')
    const result = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        server.kill()
        reject(Error('MCP status timeout'))
      }, 25000)
      createInterface({ input: server.stdout }).on('line', (line) => {
        const resp = JSON.parse(line)
        if (resp.error) {
          clearTimeout(timer)
          reject(Error(resp.error.message))
          server.kill()
          return
        }
        if (resp.id === 1) {
          send(undefined, 'initialized')
          send(2, 'mcpServerStatus/list', { serverName: 'workmat' })
        }
        if (resp.id === 2) {
          clearTimeout(timer)
          resolve(resp.result.data)
          server.stdin.end()
          server.kill()
        }
      })
      send(1, 'initialize', {
        clientInfo: { name: 'workmat_test', title: 'Workmat', version: '0.1.0' },
        capabilities: { experimentalApi: true },
      })
    })
    const count = Object.keys(result.find((item) => item.name === 'workmat')?.tools || {}).length
    console.log('Codex tool discovery', count)
    assert.equal(count, 31)
    // Check just the test server, from the normal home directory. Preserve Claude's folder trust checks.
    const check = spawnSync('claude', ['mcp', 'get', 'workmat'], {
      ...options,
      cwd: require('node:os').homedir(),
      encoding: 'utf8',
      timeout: 25000,
    })
    assert.equal(check.status, 0, 'Claude Code could not read its temporary profile')
    const status = check.stdout.split('\n').find((l) => l.includes('Status:')) || ''
    assert.match(status, /Connected/i)
    console.log('Claude Code connected from its generated user configuration.')
  } finally {
    await close()
  }
}
run().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
