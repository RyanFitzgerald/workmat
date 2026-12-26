const assert = require('node:assert/strict')
const { join } = require('node:path')
const { setup, watch } = require('./harness.cjs')

const plans = [
  ['Weekender', '$290', 'Two days, one guide'],
  ['Explorer', '$640', 'Five days, all meals'],
  ['Expedition', '$1,480', 'Ten days, private group'],
]
const page = (body) =>
  `<!doctype html><style>
    body{margin:0;padding:56px 64px;font-family:Inter,system-ui,sans-serif;background:#f7f5ef;color:#1d2a22}
    h1{font-size:44px;letter-spacing:-.04em;margin:0 0 28px}
    .cards{display:grid;grid-template-columns:repeat(3,1fr);gap:20px}
    .cards div{background:#fff;border-radius:16px;padding:28px}
    .cards div:nth-child(2){background:#1f4d38;color:#fff}
    b{display:block;font-size:34px;margin:14px 0}
    table{width:100%;border-collapse:collapse;font-size:18px}
    td{padding:22px 8px;border-top:1px solid #cfd3c8}
  </style><h1>Pick your trip</h1>${body}`
const cards = page(
  `<div class="cards">${plans.map(([a, b, c]) => `<div>${a}<b>${b}</b>${c}</div>`).join('')}</div>`,
)
const table = page(
  `<table>${plans.map((row) => `<tr>${row.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</table>`,
)
;(async () => {
  const { app, page: first, connect, close } = await setup({ labels: ['Claude Code', 'Codex'] })
  let p = first
  const shot = async (name) => {
    await p.mouse.move(10, 40)
    await p.waitForTimeout(500)
    await p.screenshot({ scale: 'css', path: join(__dirname, '../test-results/screenshots', name + '.png') })
  }
  const resize = async (width, height) => {
    await (await app.browserWindow(p)).evaluate((win, size) => win.setContentSize(...size), [width, height])
    await p.waitForFunction((width) => innerWidth === width, width)
  }
  const theme = async (theme) => {
    await p.evaluate((theme) => window.workmat.local('theme', { theme }), theme)
    await p.reload()
    await p.waitForSelector('html[data-theme=' + theme + ']')
  }
  // Every version is on screen above the card.
  const clear = () =>
    p.waitForFunction(() => {
      const card = document.querySelector('#question')?.getBoundingClientRect()
      const area = document.querySelector('#canvas').getBoundingClientRect()
      const tiles = [...document.querySelectorAll('.tile')].map((t) => t.getBoundingClientRect())
      return (
        card &&
        tiles.length >= 2 &&
        tiles.every(
          (t) => t.bottom <= card.top && t.top >= area.top && t.left >= area.left && t.right <= area.right,
        )
      )
    })
  const card = () => p.locator('#question')
  const send = () => p.getByRole('button', { name: 'Send answer' })
  try {
    await p.waitForSelector('.welcome')
    const [claude, codex] = await Promise.all([connect(0), connect(1)])
    assert.match(claude.api.getInstructions(), /Make design decisions yourself/)
    const create = async (projectId, name) => {
      await claude('project_manage', { action: 'create', name, projectId })
      await claude('scene_apply', {
        projectId,
        baseRevision: 1,
        requestId: projectId,
        operations: [
          { op: 'create', kind: 'html', id: 'cards', name: 'Cards', rect: [0, 0, 1100, 560], html: cards },
          { op: 'create', kind: 'html', id: 'table', name: 'Table', rect: [1180, 0, 1100, 560], html: table },
        ],
      })
    }
    await create('other', 'Roam campaign')
    await create('pricing', 'Roam pricing')
    await p.locator('.project', { hasText: 'Roam pricing' }).click()
    await p.waitForFunction(() => document.querySelectorAll('.tile').length >= 2)
    const camera = () => p.locator('#world').evaluate((el) => getComputedStyle(el).transform)
    const still = await camera()

    const ask = (call, projectId, extra = {}) =>
      call('question_ask', {
        projectId,
        question: 'Cards or a comparison table?',
        why: 'Your brief asks for a simple page and for every detail of the three trips.',
        options: ['cards', 'table'],
        ...extra,
      })
    const { questionId } = await ask(claude, 'pricing')
    await card().getByText('Claude Code asks').waitFor()
    assert.equal(await camera(), still, 'A new question must not move the canvas')
    assert.equal(await p.locator('.project .asks').count(), 1)
    await card().getByText('Show all versions').click()
    // Both versions fit above the card.
    await clear()
    await shot('question')
    assert(await send().isDisabled())

    // Mark a detail, then pick. Claude is waiting, so it gets both at once.
    const wait = claude('question_list', { projectId: 'pricing', questionId, wait: true })
    // Report the step that fails, not the connection that closes after it.
    wait.catch(() => {})
    // The comments panel opens. It must not cover the card in a small window.
    await resize(1000, 640)
    await card().getByText('Show all versions').click()
    await clear()
    await p.keyboard.press('c')
    const tile = await p.locator('.tile').first().boundingBox()
    await p.mouse.move(tile.x + tile.width * 0.4, tile.y + tile.height * 0.4)
    await p.mouse.down()
    await p.mouse.move(tile.x + tile.width * 0.6, tile.y + tile.height * 0.8, { steps: 5 })
    await p.mouse.up()
    await p.locator('.composer textarea').fill('Tone this down')
    await p.locator('.composer button.primary').click()
    await card().getByLabel('Cards').check()
    await card().getByLabel('Reason').fill('The table feels like software')
    await shot('question-comment')
    await send().click()
    await p.getByText('Claude Code has your answer.').waitFor()
    await card().waitFor({ state: 'hidden' })
    const [heard] = (await wait).items
    assert.deepEqual(
      [heard.answer.picked, heard.answer.reason, heard.comments[0].itemId, heard.comments[0].body],
      ['cards', 'The table feels like software', 'cards', 'Tone this down'],
    )
    await claude('question_ask', { projectId: 'pricing', action: 'close', questionId })

    // No agent waits for this one. Codex finds the answer later.
    await p.getByLabel('Close comments').click()
    await ask(claude, 'pricing')
    await theme('dark')
    await clear()
    await card().getByLabel('None of these').check()
    assert(await send().isDisabled())
    await card().getByLabel('Reason').fill('Both feel flat')
    await shot('question-dark')
    await send().click()
    await p.getByText('Answer saved.').waitFor()
    await theme('light')
    const [{ answered }] = (await codex('workmat_info')).questions
    const [found] = (await codex('question_list', { projectId: 'pricing', questionId: answered[0] })).items
    assert.deepEqual(
      [found.author, found.answer.choice, found.answer.reason],
      ['Claude Code', 'none', 'Both feel flat'],
    )
    await codex('question_ask', { projectId: 'pricing', action: 'close', questionId: found.id })

    // A question in another project says where it is.
    const { questionId: later } = await ask(codex, 'other')
    await p.getByText('A question is waiting in Roam campaign.').waitFor()
    assert.equal(await card().count(), 0)
    await p.locator('.project', { hasText: 'Roam campaign' }).click()
    await card().getByText('Codex asks').waitFor()
    await card().getByLabel('Minimize question').click()
    await p.getByText('Codex has a question').click()
    await codex('scene_apply', {
      projectId: 'other',
      baseRevision: 2,
      requestId: 'gone',
      operations: [{ op: 'remove', id: 'table' }],
    })
    await card().getByText('Some versions changed').waitFor()
    await card().getByText('Show them as they were').click()
    await p.getByText('Viewing revision 2').waitFor()
    await resize(780, 620)
    await card().getByText('Show all versions').click()
    await clear()
    await shot('question-narrow')
    assert(await card().evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    // The user answered in chat, so the agent closes it.
    await codex('question_ask', {
      projectId: 'other',
      action: 'close',
      questionId: later,
      note: 'Cards, in chat',
    })
    await card().waitFor({ state: 'hidden' })

    // With the window closed, the tray leads to the question.
    await app.evaluate(({ Tray }) => {
      const set = Tray.prototype.setContextMenu
      Tray.prototype.setContextMenu = function (menu) {
        globalThis.trayMenu = menu
        return set.call(this, menu)
      }
    })
    await p.close()
    await ask(claude, 'pricing')
    const next = app.waitForEvent('window')
    await app.evaluate(() =>
      setImmediate(() => globalThis.trayMenu.items.find((i) => i.label === '1 question waiting').click()),
    )
    p = await next
    await watch(p)
    await p.getByRole('heading', { name: 'Roam pricing' }).waitFor()
    await clear()
    await card().getByLabel('You decide').check()
    await send().click()
    await card().waitFor({ state: 'hidden' })
    console.log('Questions: ask, comment, answer, hand off, close and tray passed')
  } catch (e) {
    await shot('question-failed').catch(() => {})
    throw e
  } finally {
    await close()
  }
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
