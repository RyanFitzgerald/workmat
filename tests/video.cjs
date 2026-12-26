const { setup } = require('./harness.cjs')
const assert = require('node:assert/strict')
const { copyFileSync, readFileSync } = require('node:fs')
const { join } = require('node:path')
const { PNG } = require('pngjs')
// Frame n of clip.mp4 (640 × 360, 30 fps, 3 s) is a flat grey that brightens with n.
const grey = (png, x = 0.5) => {
  const { width, height, data } = PNG.sync.read(png)
  return data[(Math.floor(height / 2) * width + Math.floor(width * x)) * 4]
}
;(async () => {
  const { page: p, connect, close } = await setup()
  const shot = (name) =>
    p.screenshot({ scale: 'css', path: join(__dirname, '../test-results/screenshots', name + '.png') })
  try {
    await p.waitForSelector('#shell')
    const call = await connect(0)
    const { id: projectId } = await call('project_manage', { action: 'create', name: 'Video review' })
    copyFileSync(join(__dirname, 'clip.mp4'), join((await call('workmat_info')).htmlInbox, 'clip.mp4'))
    const { assetId } = await call('asset_put', { projectId, name: 'Clip', file: 'clip.mp4' })
    const broken = Buffer.concat([
      readFileSync(join(__dirname, 'clip.mp4')).subarray(0, 24),
      Buffer.alloc(500),
    ])
    const bad = await call('asset_put', { projectId, name: 'Broken', base64: broken.toString('base64') })
    await call('scene_apply', {
      projectId,
      baseRevision: 1,
      requestId: 'clip',
      operations: [
        { op: 'create', id: 'backdrop', kind: 'html', html: '<p>Page</p>', rect: [-40, -40, 720, 460] },
        { op: 'create', id: 'clip', name: 'Intro', kind: 'video', assetId, rect: [0, 0, 640, 360] },
        { op: 'create', id: 'broken', kind: 'video', assetId: bad.assetId, rect: [700, 0, 320, 180] },
      ],
    })

    // Agents render exact, distinct frames in any order.
    const at = async (time) => grey((await call('render', { projectId, itemId: 'clip', time })).images[0])
    const shades = []
    for (const n of [45, 0, 89, 44, 46]) shades[n] = await at((n + 0.5) / 30)
    assert(shades[0] < shades[44] && shades[44] < shades[45], 'Frames out of order')
    assert(shades[45] < shades[46] && shades[46] < shades[89], 'Frames out of order')
    assert.equal(await at(3), shades[89], 'The end shows the last frame')
    assert.equal(await at(500), shades[89])
    await assert.rejects(call('render', { projectId, itemId: 'broken' }), /cannot play this video/)
    await assert.rejects(call('render', { projectId, time: 1 }), /itemId of a video/)

    await p.locator('.project').filter({ hasText: 'Video review' }).click()
    await p.getByText('Workmat cannot play this video').waitFor()
    const video = p.locator('[data-frame="clip"] video')
    const bar = p.locator('.transport')
    await bar.waitFor()
    assert.equal(await bar.count(), 1)
    const time = () => video.evaluate((v) => v.currentTime)
    const paused = (state) =>
      p.waitForFunction((s) => document.querySelector('[data-frame="clip"] video').paused === s, state)

    // Play with the pointer and pause with the keyboard. Space must not start a pan.
    await bar.getByRole('button', { name: 'Play' }).click()
    await paused(false)
    await p.waitForFunction(() => document.querySelector('[data-frame="clip"] video').currentTime > 0.3)
    await p.keyboard.press(' ')
    await paused(true)
    const stopped = await time()
    await p.keyboard.press('ArrowRight')
    await p.waitForFunction(
      (t) => document.querySelector('[data-frame="clip"] video').currentTime > t,
      stopped,
    )
    assert(Math.abs((await time()) - stopped - 1 / 30) < 0.001)

    // Scrub, then press C while the slider has focus.
    const slider = await bar.getByRole('slider').boundingBox()
    await p.mouse.click(slider.x + slider.width / 2, slider.y + slider.height / 2)
    await p.waitForFunction(
      () => Math.abs(document.querySelector('[data-frame="clip"] video').currentTime - 1.5) < 0.1,
    )
    await bar.getByRole('button', { name: 'Play' }).click()
    await p.keyboard.press('c')
    await p.waitForSelector('#canvas.comment')
    await paused(true)
    // Drag past the right edge. The comment keeps the part inside the video.
    const box = await video.boundingBox()
    await p.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.25)
    await p.mouse.down()
    await p.mouse.move(box.x + box.width + 12, box.y + box.height * 0.75, { steps: 5 })
    await p.mouse.up()
    await p.getByPlaceholder('Leave a comment').fill('Hold this frame longer.')
    // Read this late. On CI the time moved by 0.1 ms just after the pause.
    const chosen = await time()
    await shot('video-comment')
    await p.getByRole('button', { name: 'Comment', exact: true }).click()
    await p.waitForSelector('#drawer .thread.focus')
    const thread = (await call('comment_list', { projectId })).items[0]
    assert.equal(thread.itemId, 'clip')
    assert.equal(thread.time, chosen)
    assert(Math.abs(thread.local[0] - 480) < 2 && Math.abs(thread.local[2] - 160) < 2, thread.local.join())
    const context = await call('comment_context', { projectId, commentId: thread.id })
    const [original, current] = context.images
    assert.equal(PNG.sync.read(current).width, 640)
    const expected = await at(chosen)
    assert.equal(grey(current), expected)
    // The screen capture passes through the display color profile.
    assert(Math.abs(grey(original, 0.4) - expected) < 12, grey(original, 0.4) + ' and ' + expected)

    // The pin belongs to its frame. Its thread returns to that frame.
    const pin = p.locator('#world .pin')
    await pin.waitFor()
    const s = await bar.getByRole('slider').boundingBox()
    await p.mouse.click(s.x + 9, s.y + s.height / 2)
    await pin.waitFor({ state: 'detached' })
    await p.locator('.thread .hint').click()
    await pin.waitFor()
    assert.equal(await time(), chosen)
    await shot('video')

    // A new revision that leaves the video alone does not interrupt it.
    await video.evaluate((v) => (v.dataset.same = '1'))
    await call('scene_apply', {
      projectId,
      baseRevision: 2,
      requestId: 'note',
      operations: [{ op: 'create', id: 'note', kind: 'text', text: 'Note', rect: [0, 460, 300, 40] }],
    })
    await p.locator('[data-frame="note"]').waitFor()
    assert.equal(await video.getAttribute('data-same'), '1')
    assert.equal(await time(), chosen)
    console.log('video checks passed')
  } catch (e) {
    await shot('video-failure')
    throw e
  } finally {
    await close()
  }
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
