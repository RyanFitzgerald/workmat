const { setup } = require('./harness.cjs')
const { join } = require('node:path')
const fs = require('node:fs')
const assert = require('node:assert/strict')
;(async () => {
  const { app, page, close, connect, sys } = await setup()
  try {
    await page.waitForSelector('.welcome')
    await page.evaluate(
      (sys) =>
        window.workmat.local('approve', {
          systemId: sys.id,
          version: sys.version,
          digest: sys.digest,
          allow: false,
        }),
      { id: sys.id, version: sys.version, digest: sys.digest },
    )
    const importProject = async (file) => {
      await app.evaluate(
        ({ dialog }, path) => {
          dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
          dialog.showMessageBox = async () => ({ response: 0 })
        },
        join(__dirname, '../examples', file + '.workmat'),
      )
      await page.getByText('Import file', { exact: true }).first().click()
    }
    await importProject('terrain-identity')
    await page.waitForSelector('#world .frame.text')
    await page.waitForFunction(
      () =>
        document.querySelectorAll('#world img.tile').length === 3 &&
        [...document.querySelectorAll('#world img.tile')].every((i) => i.complete && i.naturalWidth > 0),
      null,
      { timeout: 18000 },
    )
    await page.waitForTimeout(300)
    await page.screenshot({ scale: 'css', path: join(__dirname, '../test-results/screenshots/terrain.png') })
    await importProject('roam-website')
    await page.waitForFunction(() => document.querySelector('#name')?.textContent.includes('Roam website'))
    const c = await connect(0)
    const projects = (await c('project_list')).items
    assert.equal(projects.length, 2)
    const projectId = projects.find((p) => p.name.startsWith('Roam website')).id
    const report = await c('inspect', { projectId, itemId: 'frame-1' })
    assert(report.warnings.includes('Component bundle blocked'))
    await page.waitForFunction(
      () =>
        document.querySelectorAll('#world img.tile').length === 2 &&
        [...document.querySelectorAll('#world img.tile')].every((i) => i.complete && i.naturalWidth > 0),
      null,
      { timeout: 18000 },
    )
    await page.screenshot({ scale: 'css', path: join(__dirname, '../test-results/screenshots/imported.png') })
    const times = await page.evaluate(async () => {
      const raf = () => new Promise((resolve) => requestAnimationFrame(resolve))
      const open = async (name) => {
        const start = performance.now()
        const target = [...document.querySelectorAll('.project')].find((b) => b.textContent.includes(name))
        target.click()
        const frames = name === 'Terrain' ? 4 : 2
        while (performance.now() - start < 5000) {
          await raf()
          const images = [...document.querySelectorAll('#world img.tile')]
          if (
            document.querySelector('#name')?.textContent.includes(name) &&
            document.querySelectorAll('#world .frame').length === frames &&
            images.some((i) => i.complete && i.naturalWidth > 0)
          ) {
            await raf()
            return performance.now() - start
          }
        }
        throw Error('Timed out waiting for ' + name)
      }
      const ms = []
      for (let i = 0; i < 20; i++) ms.push(await open(i % 2 ? 'Roam' : 'Terrain'))
      return ms
    })
    const p95 = times.slice().sort((a, b) => a - b)[18]
    console.log('Two file imports, approvals blocked. Warm project switches p95', p95.toFixed(1), 'ms')
    if (process.env.WORKMAT_BINARY)
      fs.writeFileSync(
        'test-results/warm-switch.json',
        JSON.stringify(
          {
            projects: ['Terrain identity', 'Roam website'],
            p95Ms: +p95.toFixed(1),
            ms: times.map((t) => +t.toFixed(1)),
          },
          null,
          2,
        ) + '\n',
      )
  } finally {
    await close()
  }
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
