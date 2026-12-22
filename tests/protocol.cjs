const { setup, adapter } = require('./harness.cjs')
const assert = require('node:assert/strict')
const { Client, StreamableHTTPClientTransport } = require('@modelcontextprotocol/client')
const { StdioClientTransport } = require('@modelcontextprotocol/client/stdio')
const net = require('node:net')
const root = require('node:path').resolve(__dirname, '..')
async function test() {
  const { page, connect, profile, tokens, close } = await setup({
    labels: ['Reader', 'Builder', 'Editor'],
    grants: [
      { rights: ['read'], systems: [] },
      { rights: ['systemRead', 'draft'], projects: [], systems: ['workmat'] },
      { rights: ['read', 'write'], projects: ['test'], systems: [] },
    ],
  })
  const clients = []
  const modern = async (transport) => {
    const c = new Client(
      { name: 'workmat-current', version: '1' },
      { versionNegotiation: { mode: { pin: '2026-07-28' } } },
    )
    clients.push(c)
    await c.connect(transport)
    assert.equal(c.getNegotiatedProtocolVersion(), '2026-07-28')
    return c
  }
  const stdio = (i) =>
    new StdioClientTransport({
      ...(process.platform === 'win32'
        ? adapter(profile, tokens[i])
        : {
            // Clients set up before 0.1.6 start the app itself until it refreshes the launcher.
            command: process.env.WORKMAT_BINARY || require('electron'),
            args: [...(process.env.WORKMAT_BINARY ? [] : [root]), 'mcp', '--stdio'],
            env: { WORKMAT_PROFILE: profile, WORKMAT_TOKEN: tokens[i] },
          }),
      stderr: 'pipe',
    })
  const names = async (c) => (await c.listTools()).tools.map((t) => t.name)
  const local = async (name, a) =>
    page.evaluate(
      async ([n, a]) => {
        const result = await window.workmat.local(n, a)
        if (result.error) throw Error(result.error.message)
        return result.data
      },
      [name, a],
    )
  try {
    const legacy = await connect(0)
    const reader = await modern(stdio(0))
    const tools = await names(reader)
    assert.deepEqual(tools, await names(legacy.api))
    assert(tools.includes('project_list') && tools.includes('asset_read'))
    for (const op of [
      'scene_apply',
      'system_apply',
      'project_export',
      'comment_write',
      'project_manage',
      'asset_put',
      'system_list',
    ])
      assert(!tools.includes(op), op)
    const denied = await reader.callTool({
      name: 'project_manage',
      arguments: { action: 'create', name: 'Denied' },
    })
    assert.equal(denied.isError, true)
    assert.match(denied.content[0].text, /FORBIDDEN/)
    const builder = await modern(stdio(1))
    const bt = await names(builder)
    assert(
      bt.includes('system_apply') &&
        bt.includes('asset_put') &&
        !bt.includes('project_list') &&
        !bt.includes('system_publish'),
    )
    const scoped = await connect(2)
    const list = (await scoped.api.listTools()).tools
    assert(!list.some((t) => t.name === 'project_import'))
    assert.deepEqual(list.find((t) => t.name === 'project_manage').inputSchema.properties.action.enum, [
      'update',
      'archive',
      'recover',
    ])
    const port = await new Promise((resolve, reject) => {
      const srv = net.createServer()
      srv.on('error', reject)
      srv.listen(0, '127.0.0.1', () => {
        const port = srv.address().port
        srv.close(() => resolve(port))
      })
    })
    await local('http', { port })
    const url = new URL('http://127.0.0.1:' + port + '/mcp')
    const headers = { Authorization: 'Bearer ' + tokens[0] }
    const web = await modern(new StreamableHTTPClientTransport(url, { requestInit: { headers } }))
    assert.deepEqual(await names(web), tools)
    const info = (await web.callTool({ name: 'workmat_info', arguments: {} })).structuredContent
    assert.equal(info.permissions.label, 'Reader')
    await local('revoke', { id: info.permissions.id })
    assert.deepEqual(await names(reader), [])
    assert.deepEqual(await names(legacy.api), [])
    assert.equal((await fetch(url, { method: 'POST', headers })).status, 401)
    assert.deepEqual(await names(builder), bt)
    await local('http', { port: 0 })
    console.log('2026-07-28 stdio and HTTP, legacy discovery, role and scope filters, live revocation passed')
  } finally {
    await Promise.allSettled(clients.map((c) => c.close()))
    await close()
  }
}
test().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
