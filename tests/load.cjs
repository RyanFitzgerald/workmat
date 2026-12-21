// Time from scene_apply until every HTML frame on a fitted canvas shows a tile.
const { setup } = require('./harness.cjs')
;(async () => {
  const { page, connect, close } = await setup()
  try {
    const c = await connect(0)
    const projectId = (await c('project_manage', { action: 'create', name: 'Load benchmark' })).id
    const n = Number(process.env.FRAMES || 60)
    const operations = Array.from({ length: n }, (_, i) => ({
      op: 'create',
      id: 'f' + i,
      kind: 'html',
      name: 'Frame ' + i,
      rect: [(i % 10) * 1500, Math.floor(i / 10) * 1000, 1440, 900],
      html: `<style>body{margin:0;font:20px system-ui;padding:40px;background:hsl(${i * 7},40%,92%)}</style>
        <h1>Screen ${i}</h1>${'<p>Lorem ipsum dolor sit amet, consectetur adipiscing elit.</p>'.repeat(12)}`,
    }))
    const start = performance.now()
    await c('scene_apply', { projectId, baseRevision: 1, operations, requestId: 'load' })
    await page.waitForFunction(
      (n) =>
        document.querySelectorAll('#world .frame.html').length === n &&
        [...document.querySelectorAll('#world .frame.html')].every((f) => f.querySelector('img.tile')),
      n,
      { timeout: 300000, polling: 100 },
    )
    console.log(JSON.stringify({ frames: n, allTilesMs: Math.round(performance.now() - start) }))
  } finally {
    await close()
  }
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
