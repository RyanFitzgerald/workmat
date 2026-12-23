import { flight, type View } from './flight'

type Point = { x: number; y: number }
type Rect = Point & { w: number; h: number }
type Note = Rect & { body: string; done: boolean; pin: HTMLButtonElement }
const demo = document.querySelector<HTMLElement>('#demo')!
const $ = <T extends HTMLElement = HTMLElement>(selector: string) => demo.querySelector<T>(selector)!
const all = (selector: string) => [...demo.querySelectorAll<HTMLElement>(selector)]
const viewport = $('.viewport')
const boards = $('.boards')
const workspace = $('.workspace')
const drawer = $('.drawer')
const motion = $('#motion')
const search = $<HTMLInputElement>('.search input')
const composer = $<HTMLFormElement>('#composer')
const input = $<HTMLTextAreaElement>('textarea')
const check = $<HTMLButtonElement>('#check')
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const compact = matchMedia('(max-width: 960px)')
const narrow = matchMedia('(max-width: 760px)')
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(v, max))
const ease = (u: number) => (u < 0.5 ? 4 * u ** 3 : 1 - (2 - 2 * u) ** 3 / 2)
const pressed = (element: HTMLElement, value: boolean) => element.setAttribute('aria-pressed', String(value))
function label(element: HTMLElement, text: string) {
  element.title = text
  element.setAttribute('aria-label', text)
}

// Frame coordinates stay fixed as the window, zoom and sidebars change.
const frames = all('.page').map((page) => {
  const parent = page.parentElement!
  return {
    x: parent.offsetLeft,
    y: parent.offsetTop + page.offsetTop,
    w: page.offsetWidth,
    h: page.offsetHeight,
  }
})
const [desktop, mobile, poster] = frames
const world = {
  x: 0,
  y: 0,
  w: Math.max(...frames.map((r) => r.x + r.w)),
  h: Math.max(...frames.map((r) => r.y + r.h)),
}
const zoomIn = $<HTMLButtonElement>('#in')
const zoomOut = $<HTMLButtonElement>('#out')
let view: View
let trip: { at: (u: number) => View; start: number } | undefined
let scale = 1
let origin: Point = { x: 0, y: 0 }
let width = 0,
  height = 0
let playing = false,
  touring = true,
  visible = false
let time = 0,
  last = 0,
  frame = 0
let draft: Rect | undefined
let selected: Note | undefined
let resolved = false
let panel = ''
let checking = 0

function fit(r: Rect): View {
  const w = Math.max(r.w / 0.9, (r.h * width) / Math.max(130, height - 119))
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 + (16 * w) / width, w }
}
function home() {
  return fit(width < 560 ? desktop : { x: 0, y: desktop.y, w: 1000, h: desktop.h })
}
function detail(withDrawer = false): View {
  const side = withDrawer && !narrow.matches ? drawer.offsetWidth : 0
  const w = Math.max((1.35 * mobile.w * width) / (width - side), (width * mobile.w) / (height * 0.64))
  return {
    x: mobile.x + mobile.w / 2 + (side * w) / width / 2,
    y: mobile.y + mobile.h * (withDrawer ? 0.42 : 0.48),
    w,
  }
}
function screen(p: Point) {
  return { x: origin.x + p.x * scale, y: origin.y + p.y * scale }
}
function draw() {
  scale = width / view.w
  origin = { x: width / 2 - view.x * scale, y: height / 2 - view.y * scale }
  boards.style.transform = `translate(${origin.x}px,${origin.y}px) scale(${scale})`
  const dots = 20 * 2 ** (Math.log2(scale) - Math.round(Math.log2(scale)))
  viewport.style.backgroundSize = `${dots}px ${dots}px`
  viewport.style.backgroundPosition = `${origin.x}px ${origin.y}px`
  const percent = Math.round((desktop.w * scale) / 12.8) + '%'
  if ($('#percent').textContent !== percent) $('#percent').textContent = percent
  zoomIn.disabled = view.w <= 180
  zoomOut.disabled = view.w >= fit(world).w * 1.3
  for (const note of notes) {
    const { x, y } = screen({ x: note.x + note.w, y: note.y })
    note.pin.style.left = x + 'px'
    note.pin.style.top = y + 'px'
    note.pin.hidden = (note.done && note !== selected) || x < 0 || x > width || y < 0 || y > height
  }
  const area = $('.area')
  const rect = draft ?? selected
  area.hidden = !rect || !rect.w
  if (rect) {
    const { x, y } = screen(rect)
    Object.assign(area.style, {
      left: x + 'px',
      top: y + 'px',
      width: rect.w * scale + 'px',
      height: rect.h * scale + 'px',
    })
    if (!composer.hidden) {
      composer.style.left = clamp(x, 6, width - composer.offsetWidth - 6) + 'px'
      const below = y + rect.h * scale + 12
      const above = y - composer.offsetHeight - 12
      composer.style.top =
        clamp(
          below > height - composer.offsetHeight - 60 && above > 0 ? above : below,
          6,
          height - composer.offsetHeight - 6,
        ) + 'px'
    }
  }
}
function flyTo(target: View) {
  if (reduced.matches) {
    view = target
    draw()
    return
  }
  trip = { at: flight(view, target), start: performance.now() }
  run()
}

function setPanel(name = '') {
  panel = name
  drawer.hidden = !name
  $('.drawer-head strong').textContent = name
  $('#checks').hidden = name !== 'Plugins'
  $('#threads').hidden = name !== 'Comments'
  pressed($('#plugins'), name === 'Plugins')
  pressed($('#comments'), name === 'Comments')
  if (name !== 'Comments') selected = undefined
  drawer.scrollTop = 0
}
function setPage(page: 'project' | 'campaign' | 'roam') {
  setPanel()
  for (const id of ['project', 'campaign', 'roam']) pressed($('#' + id), page === id)
  $('#name').textContent = { project: 'Roam website', campaign: 'Roam campaign', roam: 'Roam' }[page]
  demo.classList.toggle('system', page === 'roam')
  $('#design').hidden = page !== 'roam'
  viewport.inert = page === 'roam'
  if (compact.matches) demo.classList.add('collapsed')
}
function setTab(name: string) {
  all('[data-tab]').forEach((tab) => pressed(tab, tab.dataset.tab === name))
  all('[data-panel]').forEach((content) => (content.hidden = content.dataset.panel !== name))
  $('#design .content').scrollTop = 0
}
function tool(name: string) {
  viewport.dataset.tool = name
  for (const id of ['pan', 'comment', 'select']) pressed($('#' + id), id === name)
  $('.hint').hidden = name !== 'comment' || !!draft
}
const notes: Note[] = []
function addNote(rect: Rect, body: string) {
  const pin = document.createElement('button')
  pin.className = 'pin'
  const note = { ...rect, body, done: false, pin }
  pin.onclick = () => focusNote(note)
  $('.marks').append(pin)
  notes.push(note)
  return note
}
function focusNote(note: Note) {
  manual()
  selected = note
  resolved = note.done
  setPanel('Comments')
  renderNotes()
  const w = Math.max(view.w, note.w * 2.2)
  flyTo({
    x: note.x + note.w / 2 + (narrow.matches ? 0 : (drawer.offsetWidth * w) / width / 2),
    y: note.y + note.h / 2,
    w,
  })
}
function renderNotes() {
  const open = notes.filter((note) => !note.done).length
  $('#count').textContent = String(open)
  $('#open').textContent = 'Open · ' + open
  $('#resolved').textContent = 'Resolved · ' + (notes.length - open)
  pressed($('#open'), !resolved)
  pressed($('#resolved'), resolved)
  const entries = $('.entries')
  entries.replaceChildren()
  notes.forEach((note, i) => {
    note.pin.textContent = String(i + 1)
    note.pin.setAttribute('aria-label', 'Read comment ' + (i + 1))
    note.pin.classList.toggle('chosen', note === selected)
    if (note.done !== resolved) return
    const row = document.createElement('div')
    row.className = 'entry' + (note === selected ? ' active' : '')
    const action = document.createElement('button')
    action.textContent = note.done ? 'Reopen' : 'Resolve'
    action.onclick = () => {
      manual()
      note.done = !note.done
      selected = undefined
      renderNotes()
      draw()
    }
    const author = document.createElement('button')
    const number = document.createElement('span')
    number.textContent = String(i + 1)
    author.append(number, 'You')
    author.onclick = () => focusNote(note)
    const body = document.createElement('p')
    body.textContent = note.body
    const status = document.createElement('small')
    status.textContent = note.done ? 'Resolved · Revision ' + $('#revision').textContent : coordinates(note)
    row.append(author, action, body, status)
    entries.append(row)
  })
  if (!entries.childElementCount)
    entries.textContent = resolved ? 'No resolved comments.' : 'Click the comment tool to add a pin.'
}
function coordinates(rect: Rect) {
  const page = frames.find((r) => rect.x >= r.x && rect.x < r.x + r.w && rect.y >= r.y && rect.y < r.y + r.h)
  const ratio = page === mobile ? 390 / mobile.w : page === desktop ? 1280 / desktop.w : 1
  return (
    [rect.x - (page?.x ?? 0), rect.y - (page?.y ?? 0), rect.w, rect.h]
      .map((n) => Math.round(n * ratio))
      .join(', ') + ' px'
  )
}
function compose(rect: Rect) {
  draft = rect
  composer.hidden = false
  $('.hint').hidden = true
  $('#coords').textContent = coordinates(rect)
  input.value = ''
}
function cancelDraft() {
  composer.hidden = true
  draft = undefined
  tool('pan')
}
function result(state: 'idle' | 'running' | 'done') {
  check.disabled = state === 'running'
  check.textContent = check.disabled ? 'Running…' : 'Check page'
  $('#results').hidden = state !== 'done'
}

// Cues are shared by automatic playback, chapter jumps and reduced-motion stills.
const request = 'Make this button full width on mobile.'
const button = $('.mobile .explore')
const example = {
  x: mobile.x + button.offsetLeft - 5,
  y: mobile.y + button.offsetTop - 5,
  w: button.offsetWidth + 10,
  h: button.offsetHeight + 10,
}
const start = { x: desktop.x + desktop.w * 0.63, y: desktop.y + desktop.h * 0.4 }
const finish = { x: example.x + example.w, y: example.y + example.h }
const length = 17
const chapters = all('[data-chapter]')
const starts = [0, 1, 6.35, 9.4, 12.25, length]
const stills = [0, 4.12, 8.5, 10.2, 15.9]
const cursors = all('.cursor')
let sample: Note | undefined
let saved: Note[] = []
const progress = (a: number, b: number) => clamp((time - a) / (b - a), 0, 1)
function travel(from: View, to: View, a: number, b: number) {
  if (time <= a) return from
  if (time >= b) return to
  return flight(from, to)(ease(progress(a, b)))
}
function target(selector: string): Point {
  const rect = $(selector).getBoundingClientRect()
  const base = viewport.getBoundingClientRect()
  return { x: rect.x - base.x + rect.width / 2, y: rect.y - base.y + rect.height / 2 }
}
function move(from: Point, to: Point, a: number, b: number) {
  const u = ease(progress(a, b))
  return { x: from.x + (to.x - from.x) * u, y: from.y + (to.y - from.y) * u }
}
function cursor(i: number, p: Point, press = false) {
  const el = cursors[i]
  const base = viewport.getBoundingClientRect()
  const outer = workspace.getBoundingClientRect()
  const x = p.x + base.left - outer.left
  const y = p.y + base.top - outer.top
  el.style.transform = `translate(${x - 3}px,${y - 3}px)`
  el.style.opacity = '1'
  el.classList.toggle('press', press)
  el.classList.toggle('reverse', x > workspace.clientWidth - 110)
}

function resetScene() {
  for (const note of notes) note.pin.remove()
  notes.length = 0
  sample = undefined
  addNote(
    { x: desktop.w * 0.7, y: desktop.y + desktop.h * 0.3, w: 0, h: 0 },
    'Keep the ridge visible when we crop this for a laptop screen.',
  )
  cancelDraft()
  search.value = ''
  all('.library>button').forEach((el) => (el.hidden = false))
  demo.classList.toggle('collapsed', compact.matches)
  demo.classList.remove('filled', 'fixed')
  $('#revision').textContent = '3'
  setPage('project')
  setTab('Tokens')
  result('idle')
  resolved = false
  renderNotes()
}
const cues: [number, () => void][] = [
  [1.15, () => tool('comment')],
  [2.1, () => ($('.hint').hidden = true)],
  [2.8, () => compose(example)],
  [
    4.35,
    () => {
      cancelDraft()
      sample = selected = addNote(example, request)
      if (!narrow.matches) setPanel('Comments')
      renderNotes()
    },
  ],
  [
    5.18,
    () => {
      demo.classList.add('fixed')
      $('#revision').textContent = '4'
    },
  ],
  [
    5.56,
    () => {
      sample!.done = resolved = true
      selected = undefined
      renderNotes()
    },
  ],
  [6.35, () => setPanel('Plugins')],
  [7.36, () => result('running')],
  [7.94, () => result('done')],
  [
    9,
    () => {
      setPanel()
      demo.classList.remove('collapsed')
    },
  ],
  [9.4, () => setPage('roam')],
  [10.85, () => setTab('Components')],
  [12.25, () => setPage('campaign')],
  [14.03, () => demo.classList.add('filled')],
  [16.25, () => setPage('project')],
]
// Replay only the cues we cross. Interpolate the camera and cursors between them.
function tour(previous: number) {
  if (previous > time) resetScene()
  for (const [at, action] of cues) if (at > previous && time >= at) action()
  chapters.forEach((el, i) => {
    const active = time >= starts[i] && time < starts[i + 1]
    if (active !== (el.ariaCurrent === 'true')) el.ariaCurrent = String(active)
    el.style.setProperty(
      '--progress',
      String(active ? (playing ? progress(starts[i], starts[i + 1]) : 1) : 0),
    )
  })
  for (const cursor of cursors) cursor.style.opacity = '0'
  const drag = ease(progress(2.1, 2.8))
  if (time >= 2.1 && time < 2.8) draft = { ...example, w: example.w * drag, h: example.h * drag }
  if (!composer.hidden) {
    const text = request.slice(0, Math.round(request.length * progress(2.85, 4)))
    if (input.value !== text) input.value = text
  }
  const reveal = ease(progress(13.22, 14.03))
  boards.style.setProperty('--draw', String(reveal))
  boards.style.willChange =
    playing &&
    [
      [1.2, 2],
      [4.35, 4.72],
      [12.25, 13.03],
      [14.85, 15.65],
      [16.25, length],
    ].some(([a, b]) => time > a && time < b)
      ? 'transform'
      : ''
  if (time < 4.35) view = travel(home(), detail(), 1.2, 2)
  else if (time < 9) view = travel(detail(), detail(!narrow.matches), 4.35, 4.72)
  else if (time < 12.25) view = detail()
  else if (time < 14.85) view = travel(fit(world), fit(poster), 12.25, 13.03)
  else if (time < 16.25) view = travel(fit(poster), fit(world), 14.85, 15.65)
  else view = travel(fit(world), home(), 16.25, length)
  draw()
  if (time < 1.14 && !narrow.matches)
    cursor(
      1,
      move(screen({ x: mobile.x + mobile.w * 0.8, y: mobile.y + mobile.h * 0.358 }), screen(finish), 0, 1.08),
    )
  if (time < 1.15) cursor(0, move(screen(start), target('#comment'), 0.55, 1.08), time > 1.04)
  else if (time < 2.8)
    cursor(0, move(target('#comment'), screen(move(example, finish, 2.1, 2.8)), 1.24, 2.05), time >= 2.1)
  else if (time < 4.35) cursor(0, move(screen(finish), target('#composer .submit'), 3.8, 4.23), time > 4.23)
  else if (time < 5.95)
    cursor(
      2,
      move(
        screen({ x: example.x - 72, y: example.y + 80 }),
        screen({ x: example.x + 158, y: example.y + 18 }),
        4.42,
        5.22,
      ),
      time > 5.1 && time < 5.3,
    )
  else if (time < 6.35)
    cursor(0, move({ x: width * 0.55, y: height * 0.4 }, target('#plugins'), 5.95, 6.29), time > 6.27)
  else if (time < 9)
    cursor(0, move(target('#plugins'), target('#check'), 6.48, 7.23), time > 7.23 && time < 7.41)
  else if (time < 9.4)
    cursor(0, move({ x: width * 0.45, y: height * 0.45 }, target('#roam'), 9, 9.34), time > 9.3)
  else if (time < 10.85)
    cursor(0, move(target('[data-tab=Tokens]'), target('[data-tab=Components]'), 10.38, 10.78), time > 10.74)
  else if (time < 12.25)
    cursor(
      0,
      move(target('[data-tab=Components]'), target(compact.matches ? '#back' : '#campaign'), 11.78, 12.21),
      time > 12.17,
    )
  else if (time < 16.25)
    cursor(
      3,
      screen(
        move(
          { x: poster.x + poster.w * reveal, y: poster.y + poster.h * reveal },
          { x: poster.x + poster.w * 0.72, y: poster.y + poster.h * 0.55 },
          14.05,
          14.55,
        ),
      ),
      time > 13.22 && time < 14.03,
    )
}

function run() {
  if (!frame && (trip || (playing && visible))) frame = requestAnimationFrame(tick)
}
function tick(now: number) {
  frame = 0
  const previous = time
  if (trip) {
    const u = clamp((now - trip.start) / 420, 0, 1)
    view = trip.at(ease(u))
    if (u === 1) trip = undefined
    draw()
  } else if (playing && visible) {
    time = (time + clamp((now - last) / 1000, 0, 0.08)) % length
    tour(previous)
  }
  last = now
  run()
}
function play(active: boolean) {
  playing = active
  if (!active) boards.style.willChange = ''
  motion.classList.toggle('paused', !active)
  label(motion, active ? 'Pause tour' : 'Play tour')
  last = performance.now()
  run()
}
function seek(t: number, active: boolean) {
  clearTimeout(checking)
  trip = undefined
  if (!touring) saved = notes.slice(1).filter((note) => note !== sample)
  touring = true
  demo.classList.add('touring')
  time = t
  resetScene()
  play(active)
  tour(-1)
}
// Keep visitor comments separate from the tour so replay never deletes them.
function manual() {
  trip = undefined
  if (!touring) return
  touring = false
  play(false)
  demo.classList.remove('touring')
  for (const cursor of cursors) cursor.style.opacity = '0'
  for (const el of chapters) {
    el.ariaCurrent = 'false'
    el.style.removeProperty('--progress')
  }
  if (check.disabled) result('done')
  cancelDraft()
  for (const note of saved) {
    notes.push(note)
    $('.marks').append(note.pin)
  }
  renderNotes()
  draw()
}
function resize() {
  width = viewport.clientWidth
  height = viewport.clientHeight
  trip = undefined
  if (touring) tour(time)
  else {
    view = home()
    draw()
  }
}
demo.classList.toggle('collapsed', compact.matches)
width = viewport.clientWidth
height = viewport.clientHeight
seek(0, !reduced.matches)
new ResizeObserver(resize).observe(viewport)
new IntersectionObserver(
  ([entry]) => {
    visible = entry.intersectionRatio >= 0.42 || entry.intersectionRect.height >= window.innerHeight * 0.75
    last = performance.now()
    run()
  },
  { threshold: [0, 0.25, 0.42, 0.75, 1] },
).observe(workspace)
compact.onchange = () => demo.classList.toggle('collapsed', compact.matches)
reduced.onchange = () => {
  if (reduced.matches) play(false)
}
function showDemo() {
  if (demo.getBoundingClientRect().bottom > window.innerHeight || !visible)
    demo.scrollIntoView({ block: 'center', behavior: reduced.matches ? 'instant' : 'smooth' })
}
motion.onclick = () => {
  if (!playing) showDemo()
  if (touring) play(!playing)
  else seek(0, true)
}
chapters.forEach(
  (el, i) =>
    (el.onclick = () => {
      showDemo()
      seek(reduced.matches ? stills[i] : starts[i], !reduced.matches)
    }),
)
function expand() {
  const expanded = demo.classList.toggle('expanded')
  label($('#expand'), expanded ? 'Shrink demo' : 'Expand demo')
  $('#expand').setAttribute('aria-expanded', String(expanded))
  for (const el of document.querySelectorAll<HTMLElement>(
    'body > header, body > footer, .hero, #features, .start',
  ))
    el.inert = expanded
  $('#expand').focus({ preventScroll: true })
}
$('#expand').onclick = expand
all('[data-sidebar]').forEach(
  (button) =>
    (button.onclick = () => {
      manual()
      demo.classList.toggle('collapsed')
    }),
)
search.onfocus = manual
search.oninput = () => {
  all('.library>button').forEach(
    (el) => (el.hidden = !el.textContent?.toLowerCase().includes(search.value.trim().toLowerCase())),
  )
}
function openPage(page: Parameters<typeof setPage>[0]) {
  manual()
  cancelDraft()
  setPage(page)
  if (page === 'roam') setTab('Tokens')
  else flyTo(page === 'campaign' ? fit(world) : home())
}
$('#roam').onclick = $('#linked').onclick = () => openPage('roam')
$('#project').onclick = $('#back').onclick = () => openPage('project')
$('#campaign').onclick = () => openPage('campaign')
all('[data-tab]').forEach(
  (tab) =>
    (tab.onclick = () => {
      manual()
      setTab(tab.dataset.tab!)
    }),
)
function togglePanel(name: string) {
  manual()
  cancelDraft()
  resolved = false
  setPanel(panel === name ? '' : name)
  renderNotes()
  flyTo(panel === 'Plugins' ? detail(true) : home())
}
$('#comments').onclick = () => togglePanel('Comments')
$('#plugins').onclick = () => togglePanel('Plugins')
$('#close').onclick = () => togglePanel('')
check.onclick = () => {
  manual()
  result('running')
  checking = window.setTimeout(() => result('done'), 500)
}
for (const id of ['open', 'resolved'])
  $('#' + id).onclick = () => {
    manual()
    resolved = id === 'resolved'
    selected = undefined
    renderNotes()
    draw()
  }
for (const id of ['pan', 'comment', 'select'])
  $('#' + id).onclick = () => {
    manual()
    setPanel()
    cancelDraft()
    tool(id)
    if (id === 'comment' && $('#comment').matches(':focus-visible')) {
      compose({ x: view.x, y: view.y, w: 0, h: 0 })
      input.focus({ preventScroll: true })
    }
    draw()
  }
$('#cancel').onclick = () => {
  manual()
  cancelDraft()
  draw()
}
composer.onsubmit = (event) => {
  event.preventDefault()
  const body = input.value.trim()
  if (!draft || !body) return
  const area = draft
  manual()
  cancelDraft()
  focusNote(addNote(area, body))
}
input.onfocus = () => {
  if (!touring || !draft) return
  const rect = draft,
    text = input.value
  manual()
  compose(rect)
  input.value = text
  input.focus({ preventScroll: true })
}
input.onkeydown = (e) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) composer.requestSubmit()
}
demo.onkeydown = (e) => {
  if (e.key !== 'Escape') return
  if (demo.classList.contains('expanded')) expand()
  else {
    manual()
    cancelDraft()
    setPanel()
    if (compact.matches) demo.classList.add('collapsed')
    draw()
  }
}
for (const button of [zoomIn, zoomOut]) {
  button.onclick = () => {
    manual()
    const w = clamp(view.w * (button === zoomIn ? 0.8 : 1.25), 180, fit(world).w * 1.3)
    flyTo({ ...view, w })
  }
}
$('#fit').onclick = () => {
  manual()
  cancelDraft()
  flyTo(fit(world))
}
viewport.ondragstart = () => false
viewport.onpointerdown = (e) => {
  if (e.button !== 0 || !e.isPrimary || (e.target as Element).closest('button, .zoom, .tools, form')) return
  if (compact.matches && !demo.classList.contains('collapsed')) {
    manual()
    demo.classList.add('collapsed')
    return
  }
  const base = viewport.getBoundingClientRect()
  const point = (event: PointerEvent) => ({
    x: (event.clientX - base.left - origin.x) / scale,
    y: (event.clientY - base.top - origin.y) / scale,
  })
  const from = point(e)
  if (viewport.dataset.tool === 'select') {
    const frame = frames.find(
      (r) => from.x >= r.x && from.x <= r.x + r.w && from.y >= r.y && from.y <= r.y + r.h,
    )
    if (frame) flyTo(fit(frame))
    return
  }
  const marking = !touring && viewport.dataset.tool === 'comment' && composer.hidden
  if (marking) {
    trip = undefined
    draft = { ...from, w: 0, h: 0 }
    $('.hint').hidden = true
  }
  let initial: View | undefined
  viewport.setPointerCapture(e.pointerId)
  viewport.onpointermove = (event) => {
    if (event.pointerId !== e.pointerId) return
    if (marking) {
      const to = point(event)
      draft = {
        x: Math.min(from.x, to.x),
        y: Math.min(from.y, to.y),
        w: Math.abs(to.x - from.x),
        h: Math.abs(to.y - from.y),
      }
    } else {
      if (e.pointerType === 'touch' && Math.abs(event.clientX - e.clientX) < 8) return
      if (!initial) {
        manual()
        cancelDraft()
        initial = view
      }
      view = {
        x: clamp(initial.x - (event.clientX - e.clientX) / scale, 0, world.w),
        y: clamp(initial.y - (event.clientY - e.clientY) / scale, 0, world.h),
        w: initial.w,
      }
    }
    draw()
  }
  viewport.onpointerup = () => {
    if (!marking || !draft) return
    compose(Math.min(draft.w, draft.h) * scale < 4 ? { ...from, w: 0, h: 0 } : draft)
    draw()
    input.focus({ preventScroll: true })
  }
  viewport.onlostpointercapture = () => {
    viewport.onpointermove = viewport.onpointerup = null
    if (marking && composer.hidden) {
      cancelDraft()
      draw()
    }
  }
}
