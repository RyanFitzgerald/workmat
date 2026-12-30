const { setup } = require('./harness.cjs')
const assert = require('node:assert/strict')
const { PNG } = require('pngjs')
const { PDFDocument } = require('pdf-lib')
;(async () => {
  const { connect, close, sys, token, page, app } = await setup({
    launchArgs: ['workmat://system/roam/1.0.0/components'],
  })
  try {
    await page.locator('#systemTabs button[aria-current="true"]', { hasText: 'Components' }).waitFor()
    const [a, b] = await Promise.all([connect(0), connect(1)])
    const list = await a.api.listTools()
    assert.equal(list.tools.length, 37)
    assert.deepEqual(
      list.tools.map((t) => t.name),
      require('../docs/schemas/mcp-tools.json').tools.map((t) => t.name),
    )
    const p = await a('project_manage', { action: 'create', name: 'Roam' })
    const projectId = p.id
    console.log('connected', list.tools.length, (await b('project_list')).items[0].name)
    await a('system_bind', {
      projectId,
      system: { id: sys.id, version: sys.version, digest: sys.digest },
      baseRevision: 1,
      requestId: 'bind',
    })
    const html = `<style>body{margin:0;background:#80b5ff}button{height:50px}button:hover{background:#ee7788}</style><button data-wm-id="action">Hello</button><input data-wm-id="name"><details><summary data-wm-id="open">Show</summary>Details</details><div data-wm-id="brand" data-wm-component="Roam.button"></div><script>document.body.textContent='FAIL'</script><img src="http://127.0.0.1:45678/never"><iframe src="file:///etc/passwd"></iframe>`
    const { htmlInbox } = await a('workmat_info')
    require('node:fs').writeFileSync(require('node:path').join(htmlInbox, 'mobile.html'), html)
    const edit = {
      projectId,
      baseRevision: 2,
      requestId: 'edit',
      operations: [
        { op: 'create', kind: 'html', rect: [0, 0, 900, 660], id: 'desktop', html },
        { op: 'create', kind: 'html', rect: [950, 0, 390, 660], id: 'mobile', htmlFile: 'mobile.html' },
        { op: 'layout', slides: ['desktop', 'mobile'] },
      ],
    }
    const result = await a('scene_apply', edit)
    assert.equal(result.revision, 3)
    assert.deepEqual(await a('scene_apply', edit), result)
    await assert.rejects(b('scene_apply', edit), /REVISION_CONFLICT/)
    const target = { projectId, itemId: 'mobile' }
    const report = await b('inspect', target)
    console.log(
      'inspection',
      report.viewport,
      report.warnings,
      report.elements.map((e) => [e.id, e.bounds]),
    )
    assert.deepEqual(report.viewport, [390, 660])
    assert(report.warnings.includes('Blocked script') && report.warnings.includes('Blocked iframe'))
    assert(report.elements.some((e) => e.id === 'brand' && e.tag === 'button'))
    const png = await b('render', target)
    const { jobId } = await b('render', { ...target, async: true })
    let job
    do {
      await new Promise((r) => setTimeout(r, 60))
      job = await b('job_get', { jobId })
    } while (job.status === 'running')
    assert.equal(job.status, 'ready')
    assert.equal(job.images.length, 1)
    const image = PNG.sync.read(png.images[0])
    console.log('PNG', image.width, image.height, image.data.subarray(-4))
    assert.equal(image.width, 390)
    assert([128, 181, 255, 255].every((c, i) => Math.abs(c - image.data[image.data.length - 4 + i]) <= 2))
    require('node:fs').writeFileSync('test-results/mobile.png', png.images[0])
    await a('view_set', { projectId, camera: [950, 0, 2], scheme: 'dark', overlays: false })
    const area = await a('render', { projectId })
    assert.deepEqual(area.region, [950, 0, 720, 450])
    assert.equal(PNG.sync.read(area.images[0]).width, 1440)
    await a('view_set', { projectId, slide: 1 })
    assert.deepEqual((await a('render', { projectId })).region, [950, 0, 390, 660])
    assert.deepEqual((await b('view_get', { projectId })).camera, [0, 0, 1])
    const hover = await b('preview_interact', { ...target, action: 'hover', elementId: 'action' })
    console.log('hover', hover.elements[0].style.background)
    const t = await b('comment_write', {
      projectId,
      action: 'add',
      area: [950, 0, 62, 50],
      body: 'Use a height of 56 px',
    })
    const ctx = await a('comment_context', { projectId, commentId: t.id })
    assert.deepEqual(ctx.thread.local, [0, 0, 62, 50])
    assert.equal(ctx.images.length, 2)
    await a('scene_apply', {
      projectId,
      baseRevision: 3,
      requestId: 'fix',
      operations: [{ op: 'patch', id: 'mobile', find: 'height:50px', replace: 'height:56px' }],
    })
    assert.equal((await a('inspect', { ...target, elementId: 'action' })).elements[0].bounds[3], 56)
    assert.equal(
      (await b('inspect', { projectId, itemId: 'desktop', elementId: 'action' })).elements[0].bounds[3],
      50,
    )
    await a('comment_write', { projectId, action: 'resolve', commentId: t.id })
    const { web } = await a('workmat_link', { ...target, revision: 3 })
    const follow = (url) =>
      app.evaluate(({ app }, url) => app.emit('open-url', { preventDefault() {} }, url), url)
    assert.equal((await fetch(web)).status, 200)
    await page.getByText('Viewing revision 3').waitFor()
    await page.waitForFunction(() => {
      const world = document.querySelector('#world')
      const canvas = document.querySelector('#canvas').getBoundingClientRect()
      const matrix = new DOMMatrix(getComputedStyle(world).transform)
      return Math.abs(matrix.e + 1145 * matrix.a - canvas.width / 2) < 1
    })
    const { url: systemLink } = await a('workmat_link', { systemId: 'roam', components: true })
    assert.equal(systemLink, 'workmat://system/roam/1.0.0/components')
    await app.evaluate(({ app }, url) => app.emit('second-instance', {}, ['Workmat', url]), systemLink)
    await page.locator('#systemTabs button[aria-current="true"]', { hasText: 'Components' }).waitFor()
    await follow('workmat://project/nonexistent')
    await page.getByText(/link is invalid/).waitFor()
    await follow((await b('workmat_link', { projectId })).url)
    await page.getByText('Revision 4', { exact: true }).waitFor()
    // A link to the project that is already open must keep its canvas.
    await follow(systemLink)
    await page.locator('#systemTabs').waitFor()
    await follow((await b('workmat_link', { projectId })).url)
    await page.locator('#systemTabs').waitFor({ state: 'detached' })
    await page.locator('[data-frame="mobile"]').waitFor()
    const pkg = await a('project_export', { projectId, history: true, comments: true })
    const copy = await b('project_import', { base64: pkg.base64 })
    assert.notEqual(copy.id, projectId)
    assert.equal((await a('comment_list', { projectId: copy.id })).items[0].done, true)
    const pdf = await b('project_export', { projectId, format: 'pdf' })
    assert.equal((await PDFDocument.load(Buffer.from(pdf.base64, 'base64'))).getPageCount(), 2)
    const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
    const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js')
    const port = await new Promise((resolve) => {
      const listener = require('node:net')
        .createServer()
        .listen(0, '127.0.0.1', () => {
          const { port } = listener.address()
          listener.close(() => resolve(port))
        })
    })
    const local = async (action, args) => {
      const r = await page.evaluate(([action, args]) => window.workmat.local(action, args), [action, args])
      assert(!r.error, r.error?.message)
      return r.data
    }
    await local('approve', { systemId: sys.id, version: sys.version, digest: sys.digest, allow: false })
    const blocked = await b('inspect', target)
    assert(blocked.warnings.includes('Component bundle blocked'))
    assert(!blocked.elements.some((e) => e.id === 'brand' && e.tag === 'button'))
    await local('http', { port })
    const url = new URL('http://127.0.0.1:' + port + '/mcp')
    const headers = { Authorization: 'Bearer ' + token }
    assert.equal((await fetch(url, { method: 'POST' })).status, 401)
    assert.equal(
      (await fetch(url, { method: 'POST', headers: { ...headers, Origin: 'https://example.invalid' } }))
        .status,
      403,
    )
    const http = new Client({ name: 'http', version: '1' })
    await http.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers } }))
    const info = await http.callTool({ name: 'workmat_info', arguments: {} })
    assert.equal(info.structuredContent.permissions.label, 'Author')
    assert(!('key' in info.structuredContent.permissions))
    await http.close()
    await local('revoke', { id: info.structuredContent.permissions.id })
    await assert.rejects(a('project_list'), /UNAUTHORIZED/)
    await local('http', { port: 0 })
    console.log('MCP, two-client review, exchange, PDF, blocked bundles, HTTP and revocation passed')
  } finally {
    await close()
  }
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
