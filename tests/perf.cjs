const { setup } = require('./harness.cjs')
const fs = require('node:fs')
const os = require('node:os')
const assert = require('node:assert/strict')
const p95 = (a) => a.slice().sort((l, r) => l - r)[Math.floor(0.95 * a.length)]
;(async () => {
  const { app, page, connect, close } = await setup()
  const result = {
    os: os.release(),
    platform: process.platform,
    cpu: os.cpus()[0].model,
    ram: Math.round(os.totalmem() / 2 ** 30),
    scale: await page.evaluate(() => devicePixelRatio),
  }
  try {
    const c = await connect(0)
    const projectId = (await c('project_manage', { action: 'create', name: 'Canvas benchmark' })).id
    const assets = []
    for (const img of ['valley', 'hills', 'clouds', 'sunset', 'summit'])
      assets.push(
        (
          await c('asset_put', {
            projectId,
            name: img + '.jpg',
            base64: fs.readFileSync('resources/assets/' + img + '.jpg').toString('base64'),
          })
        ).assetId,
      )
    const operations = Array.from({ length: 1000 }, (_, i) => {
      const x = (i % 40) * 700,
        y = Math.floor(i / 40) * 480
      const base = { op: 'create', id: 'id' + i, name: 'Item ' + i, rect: [x, y, 640, 420] }
      if (i % 10 === 0)
        return {
          ...base,
          kind: 'html',
          html:
            '<style>body{background:#ebefd7;font:24px system-ui;padding:38px}</style><h1>Route ' +
            i +
            '</h1><p>A walking guide to the Alps.</p>',
        }
      if (i % 10 < 3) return { ...base, kind: 'image', assetId: assets[i % 5], fit: 'cover' }
      return {
        ...base,
        kind: 'text',
        text: 'Field notes · ' + i + '\nExplore the route.',
        style: { font: 'Inter', size: 32 },
      }
    })
    let start = performance.now()
    await c('scene_apply', { projectId, baseRevision: 1, operations, requestId: 'layout' })
    await page.waitForSelector('#world .frame', { timeout: 12000 })
    await page.waitForSelector('#world img.tile', { timeout: 20000 })
    result.firstVisibleMs = Math.round(performance.now() - start)
    const draw = async () =>
      page.evaluate(async () => {
        const el = document.querySelector('#canvas'),
          input = (deltaX, deltaY, ctrlKey = false) =>
            el.dispatchEvent(
              new WheelEvent('wheel', {
                deltaX,
                deltaY,
                ctrlKey,
                clientX: el.getBoundingClientRect().left + el.clientWidth / 2,
                clientY: el.getBoundingClientRect().top + el.clientHeight / 2,
                cancelable: true,
              }),
            )
        const raf = () => new Promise((r) => requestAnimationFrame(r))
        const frames = []
        let t = await raf(),
          start = t,
          lastX = 0,
          lastY = 0,
          lastZ = 0,
          mounted = 0
        while (t - start < 30000) {
          const f = (2 * Math.PI * (t - start)) / 30000,
            x = 1450 * Math.sin(f),
            y = 960 * Math.sin(2 * f),
            z = 0.15 * Math.sin(2 * f)
          input(x - lastX, y - lastY)
          input(0, (lastZ - z) * 100, true)
          lastX = x
          lastY = y
          lastZ = z
          const n = await raf()
          frames.push(n - t)
          t = n
          if (frames.length % 30 === 0)
            mounted = Math.max(mounted, document.querySelectorAll('.frame').length)
        }
        return { frames, mounted }
      })
    await page.click('#scale')
    await page
      .locator('#popup button')
      .filter({ hasText: /^100%$/ })
      .click()
    await page.waitForTimeout(1400)
    const metrics = () =>
      app.evaluate(({ app }) => app.getAppMetrics().reduce((s, p) => s + p.memory.workingSetSize / 1024, 0))
    const timings = [],
      commits = []
    for (let i = 0; i < 50; i++) {
      const t = performance.now()
      const updated = await c('scene_apply', {
        projectId,
        baseRevision: i + 2,
        requestId: 'shift' + i,
        operations: operations
          .slice(0, 100)
          .map(({ id, rect }) => ({ op: 'update', id, rect: [rect[0] + i, rect[1], 640, 420] })),
      })
      timings.push(performance.now() - t)
      commits.push(updated.elapsedMs)
    }
    result.batches = 50
    result.applyP95Ms = +p95(commits).toFixed(1)
    result.roundTripP95Ms = +p95(timings).toFixed(1)
    result.maxRoundTripMs = +Math.max(...timings).toFixed(1)
    console.log('first draw and updates', result)
    const runs = [
      'cold',
      'warm',
      ...(process.env.WORKMAT_EXTENDED ? Array.from({ length: 8 }, (_, i) => 'pass' + (i + 3)) : []),
    ]
    for (const run of runs) {
      const { frames, mounted } = await draw()
      result[run] = {
        frames: frames.length,
        p95Ms: +p95(frames).toFixed(1),
        maxMs: +Math.max(...frames).toFixed(1),
        mounted,
        memoryMiB: Math.round(await metrics()),
      }
      console.log(run, result[run])
    }
    const tall = await c('scene_apply', {
      projectId,
      requestId: 'tall',
      baseRevision: 52,
      operations: [
        {
          op: 'create',
          id: 'long',
          kind: 'html',
          rect: [0, -21000, 960, 20000],
          html: '<style>body{background:#007653}</style><h1>Long page</h1>',
        },
      ],
    })
    const tile = await c('render', { projectId, region: [0, -2200, 960, 600], scale: 0.5 })
    assert(tile.images[0].length > 0)
    result.tallTile = true
    const slides = operations
      .filter((i) => i.kind === 'html')
      .slice(0, 60)
      .map((i) => i.id)
    const deck = await c('scene_apply', {
      projectId,
      requestId: 'slides',
      baseRevision: tall.revision,
      operations: [{ op: 'layout', slides }],
    })
    assert.equal((await c('scene_read', { projectId, revision: deck.revision })).slides.length, 60)
    result.slides = 60
    if (process.env.WORKMAT_EXTENDED) {
      const pdf = await c('project_export', { projectId, format: 'pdf' })
      result.pdfPages = (
        await require('pdf-lib').PDFDocument.load(Buffer.from(pdf.base64, 'base64'))
      ).getPageCount()
      assert.equal(result.pdfPages, 60)
      result.growthPercent = +(100 * (result.pass10.memoryMiB / result.warm.memoryMiB - 1)).toFixed(1)
    }
    fs.writeFileSync(
      process.env.WORKMAT_EXTENDED
        ? 'test-results/extended-results.json'
        : 'test-results/desktop-results.json',
      JSON.stringify(result, null, 2) + '\n',
    )
  } finally {
    await close()
  }
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
