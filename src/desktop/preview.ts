import { srgb } from './color'
import { BrowserWindow, session, type WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { availableParallelism } from 'node:os'
import { existsSync, readFileSync } from 'node:fs'
import { PDFDocument } from 'pdf-lib'
import { PNG } from 'pngjs'
import { Documents, viewport, type DocumentData } from './document'
import { anchor, bounds, intersect, visible, overlaps } from '../core/geometry'
import { check, type Item, type Scene, type Rect } from '../core/contract'
import { hash, json, atomic } from '../core/files'
import type { Store } from '../core/store'
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms))
function size(w: number, h: number) {
  check(
    w > 0 && h > 0 && w <= 16384 && h <= 16384 && w * h <= 16000000,
    'Capture is too large. Request a smaller region.',
  )
}
export function restrict(wc: WebContents) {
  wc.setWindowOpenHandler(() => ({ action: 'deny' }))
  wc.on('will-navigate', (e) => e.preventDefault())
  wc.on('will-attach-webview', (e) => e.preventDefault())
}
type Worker = {
  expire?: NodeJS.Timeout
  win: BrowserWindow
  doc: DocumentData
  key: string
  last: number
  tile?: Rect
  scale: number
}
function inspection(selector?: string, elementId?: string, text?: boolean) {
  const root = document.documentElement
  const own = (el: Element) =>
    Array.from(el.childNodes).filter((n) => n.nodeType === 3 && n.nodeValue!.trim())
  const found = elementId
    ? Array.from(document.querySelectorAll('[data-wm-id]')).filter(
        (n) => n.getAttribute('data-wm-id') === elementId,
      )
    : Array.from(
        document.querySelectorAll(
          selector || (text ? 'body *' : '[data-wm-id],button,input,a,h1,h2,img,[data-wm-error]'),
        ),
      )
  const nodes = text
    ? found.filter(
        (el) =>
          !['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE'].includes(el.tagName) &&
          own(el).length &&
          el.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
      )
    : found
  // The box around the words themselves, not the whole block they sit in.
  const textBounds = (el: Element) => {
    const boxes = own(el).flatMap((n) => {
      const range = document.createRange()
      range.selectNodeContents(n)
      return Array.from(range.getClientRects())
    })
    if (!boxes.length) return [0, 0, 0, 0]
    const x = Math.min(...boxes.map((b) => b.left)),
      y = Math.min(...boxes.map((b) => b.top))
    return [x, y, Math.max(...boxes.map((b) => b.right)) - x, Math.max(...boxes.map((b) => b.bottom)) - y]
  }
  const elements = nodes.slice(0, text ? 1000 : 250).map((el) => {
    const r = el.getBoundingClientRect(),
      s = getComputedStyle(el)
    return {
      id: el.getAttribute('data-wm-id'),
      error: el.hasAttribute('data-wm-error') || undefined,
      tag: el.tagName.toLowerCase(),
      text: (text
        ? own(el)
            .map((n) => n.nodeValue)
            .join(' ')
        : el.textContent
      )?.slice(0, 140),
      bounds: [r.x, r.y, r.width, r.height],
      textBounds: text ? textBounds(el) : undefined,
      overflow: el.scrollWidth > el.clientWidth + 1,
      style: {
        color: s.color,
        background: s.backgroundColor,
        font: s.fontFamily,
        fontSize: s.fontSize,
        fontWeight: s.fontWeight,
        borderRadius: s.borderRadius,
        padding: s.padding,
        display: s.display,
      },
    }
  })
  return {
    viewport: [innerWidth, innerHeight],
    scroll: [scrollX, scrollY],
    documentSize: [root.scrollWidth, root.scrollHeight],
    overflow: root.scrollWidth > innerWidth,
    missingImages: Array.from(document.images)
      .filter((i) => !i.naturalWidth)
      .map((i) => i.getAttribute('src')?.slice(0, 150)),
    fonts: Array.from(document.fonts).map((f) => ({ family: f.family, status: f.status })),
    total: nodes.length,
    elements,
  }
}
// Runs in the preview page. The capture shows the frame at this time.
function seek(time: number) {
  return new Promise<void>((done, fail) => {
    const v = document.querySelector('video')!
    const error = () => fail(Error('Workmat cannot play this video. Use H.264 MP4 or WebM.'))
    const go = () => {
      v.onseeked = () => requestAnimationFrame(() => requestAnimationFrame(() => done()))
      v.currentTime = Math.min(time, v.duration)
    }
    if (v.error) return error()
    v.onerror = error
    if (v.readyState) go()
    else v.onloadedmetadata = go
  })
}
export class Preview {
  pool: Worker[] = []
  active = 0
  private renderSession = session.fromPartition('workers-' + randomUUID())
  constructor(
    public store: () => Store,
    public docs: Documents,
  ) {
    docs.install(this.renderSession)
  }
  destroy(w: Worker) {
    clearTimeout(w.expire)
    this.pool = this.pool.filter((i) => i !== w)
    this.docs.drop(w.doc.url)
    if (!w.win.isDestroyed()) w.win.destroy()
  }
  clear() {
    for (const w of this.pool) this.destroy(w)
    for (const l of this.lanes) l.clear()
  }
  busy() {
    return this.active > 0 || this.lanes.some((l) => l.active > 0)
  }
  // Canvas tiles render in parallel lanes, apart from agent renders. Each frame keeps its lane so its page is reused.
  private lanes: Preview[] = []
  private lane = new Map<string, Preview>()
  tile(projectId: string, s: Scene, i: Item, scale: number, tile?: Rect, scroll?: number[]) {
    if (!this.lanes.length)
      this.lanes = Array.from(
        { length: Math.max(2, Math.min(6, availableParallelism() >> 1)) },
        () => new Preview(this.store, this.docs),
      )
    const id = projectId + '/' + i.id
    let l = this.lane.get(id)
    if (!l) this.lane.set(id, (l = this.lanes[this.lane.size % this.lanes.length]))
    return l.run(() => l.frame(projectId, s, i, 'viewer', scale, tile, scroll))
  }
  // Serialize tasks that share an interactive page. Two workers retain the most recent states.
  private tail = Promise.resolve()
  run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.tail.then(async () => {
      this.active++
      try {
        return await fn()
      } finally {
        this.active--
      }
    })
    this.tail = next.then(
      () => {},
      () => {},
    )
    return next
  }
  async withPage<T>(
    projectId: string,
    s: Scene,
    i: Item,
    client: string,
    fn: (w: Worker) => Promise<T>,
    reset = false,
    tile?: Rect,
    scale = 1,
  ) {
    const [vw, vh] = viewport(i)
    const [, , tw, th] = tile || [0, 0, vw, vh]
    const width = Math.round(tw * scale) || 1,
      height = Math.round(th * scale) || 1
    size(width, height)
    const key = hash(json([projectId, i, s.system, client]))
    let worker = this.pool.find((w) => w.key === key && !w.win.isDestroyed())
    if (reset && worker) {
      this.destroy(worker)
      worker = undefined
    }
    const fresh = !worker
    if (!worker) {
      const old = this.pool.length >= 2 ? this.pool.sort((a, b) => a.last - b.last).shift() : undefined
      if (old) {
        clearTimeout(old.expire)
        this.docs.drop(old.doc.url)
      }
      const doc = this.docs.create(projectId, s, i)
      const reuse = old && !old.win.isDestroyed()
      const win = reuse
        ? old.win
        : new BrowserWindow({
            show: false,
            width: Math.max(1, width),
            height: Math.max(1, height),
            useContentSize: true,
            frame: false,
            transparent: true,
            skipTaskbar: true,
            webPreferences: {
              session: this.renderSession,
              backgroundThrottling: false,
              sandbox: true,
              contextIsolation: true,
              nodeIntegration: false,
              webSecurity: true,
              disableDialogs: true,
            },
          })
      if (!reuse) restrict(win.webContents)
      worker = { win, doc, key, last: Date.now(), tile, scale }
      this.pool.push(worker)
    }
    const w = worker,
      wc = w.win.webContents
    clearTimeout(w.expire)
    w.last = Date.now()
    w.tile = tile
    let timeout: ReturnType<typeof setTimeout>
    const work = async () => {
      if (fresh) {
        await wc.loadURL(w.doc.url)
        if (!wc.debugger.isAttached()) wc.debugger.attach('1.3')
        await wc.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {
          width: vw,
          height: vh,
          deviceScaleFactor: 1,
          mobile: false,
        })
        await wc.debugger.sendCommand('Emulation.setEmulatedMedia', {
          features: [{ name: 'prefers-color-scheme', value: i.scheme || 'light' }],
        })
        await wc.executeJavaScript(
          'document.fonts.ready.then(()=>Promise.all([...document.images].map(i=>i.decode().catch(()=>{})))).then(()=>true)',
        )
        await wc.executeJavaScript(
          'new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))',
        )
      }
      return fn(w)
    }
    try {
      return await Promise.race([
        work(),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(Error('Preview timed out')), 12000)
        }),
      ])
    } catch (e) {
      this.destroy(w)
      throw e
    } finally {
      clearTimeout(timeout!)
      if (this.pool.includes(w) && (client === 'viewer' || client === 'static'))
        w.expire = setTimeout(() => this.destroy(w), 3200)
    }
  }
  async capture(w: Worker, width: number, height: number, keepProfile = false) {
    const [x, y, tw, th] = w.tile || [0, 0, width / w.scale, height / w.scale]
    const wc = w.win.webContents
    const [sx, sy] = await wc.executeJavaScript('[scrollX,scrollY]')
    const { data } = await wc.debugger.sendCommand('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      captureBeyondViewport: true,
      clip: { x: x + sx, y: y + sy, width: tw, height: th, scale: w.scale },
    })
    check(data, 'Empty preview')
    const png = Buffer.from(data, 'base64')
    return keepProfile ? png : srgb(png)
  }
  async frame(
    key: string,
    s: Scene,
    i: Item,
    client: string,
    scale = 1,
    tile?: Rect,
    scroll?: number[],
    reset = false,
    time = 0,
  ) {
    const [vw, vh] = viewport(i),
      [, , tw, th] = tile || [0, 0, vw, vh]
    const width = Math.max(1, Math.round(tw * scale)),
      height = Math.max(1, Math.round(th * scale))
    const cache = (client === 'static' || client === 'viewer') && !scroll && !time
    const d = this.store(),
      sys = s.system ? d.system(s.system.id, s.system.version) : null
    const keyHash = hash(
      json([
        3,
        client === 'viewer',
        this.docs.hostedKeys(),
        { ...i, rect: [0, 0, vw, vh], z: 0, parent: null },
        sys?.digest,
        sys && this.docs.approved(sys),
        scale,
        tile,
        process.versions.chrome,
      ]),
    )
    const file = join(d.root, 'previews', keyHash + '.png')
    if (cache && existsSync(file)) return readFileSync(file)
    const data = await this.withPage(
      key,
      s,
      i,
      client,
      async (w) => {
        if (i.kind === 'video') await w.win.webContents.executeJavaScript(`(${seek})(${Number(time)})`)
        if (scroll || client === 'viewer') {
          await w.win.webContents.executeJavaScript(
            `scrollTo(${Number(scroll?.[0] || 0)},${Number(scroll?.[1] || 0)})`,
          )
          if (scroll) await delay(42)
        }
        return this.capture(w, width, height, client === 'viewer')
      },
      reset,
      tile,
      scale,
    )
    if (cache) atomic(file, data)
    return data
  }
  async composite(key: string, s: Scene, region?: Rect, scale?: number) {
    const items = visible(s),
      r = region || bounds(items.map((i) => i.masked || i.world))
    const z = scale || Math.min(1, 2048 / Math.max(r[2], r[3]))
    const width = Math.max(1, Math.round(r[2] * z)),
      height = Math.max(1, Math.round(r[3] * z))
    size(width, height)
    const out = new PNG({ width, height })
    if (s.background) out.data.fill(Buffer.from((s.background.slice(1) + 'ff').slice(0, 8), 'hex'))
    for (const i of items) {
      const clipped = intersect(i.masked || i.world, r)
      if (!clipped[2] || !clipped[3]) continue
      const [x, y, w, h] = i.world,
        [vw, vh] = viewport(i)
      const [l, t, cw, ch] = clipped
      const tile: Rect = [((l - x) * vw) / w, ((t - y) * vh) / h, (cw * vw) / w, (ch * vh) / h]
      const ratio = Math.min(2, Math.max((z * w) / vw, (z * h) / vh))
      const data = PNG.sync.read(await this.frame(key, s, i, 'static', ratio, tile))
      const dw = Math.max(1, Math.round(cw * z)),
        dh = Math.max(1, Math.round(ch * z)),
        ox = Math.round((l - r[0]) * z),
        oy = Math.round((t - r[1]) * z)
      for (let row = 0; row < dh && row + oy < height; row++)
        for (let col = 0; col < dw && col + ox < width; col++) {
          const a =
              (Math.floor((row * data.height) / dh) * data.width + Math.floor((col * data.width) / dw)) * 4,
            b = ((oy + row) * width + ox + col) * 4
          const alpha = data.data[a + 3] / 255,
            back = ((1 - alpha) * out.data[b + 3]) / 255,
            total = alpha + back
          if (total)
            for (let c = 0; c < 3; c++)
              out.data[b + c] = Math.round((data.data[a + c] * alpha + out.data[b + c] * back) / total)
          out.data[b + 3] = Math.round(total * 255)
        }
    }
    return { data: PNG.sync.write(out), region: r, scale: z }
  }
  async perform(tool: string, a: any, client: string) {
    const db = this.store(),
      key = a.projectId,
      // A plugin test supplies an unsaved scene.
      s: Scene = a.scene ? structuredClone(a.scene) : db.scene(key, a.revision)
    if (tool === 'comment_context') {
      const ctx = a.ctx,
        c = ctx.thread
      const crop = async (scene: Scene, r: Rect) => {
        const i = visible(scene).find((v) => v.id === c.itemId)
        if (i?.kind === 'video') {
          const scale = Math.min(1, 1280 / Math.max(...viewport(i)))
          return {
            data: await this.frame(key, scene, i, 'static', scale, undefined, undefined, false, c.time),
          }
        }
        if (i?.kind === 'html' && c.scroll) {
          const [x, y, w, h] = i.world,
            [vw, vh] = viewport(i)
          const part = intersect(
            [0, 0, vw, vh],
            [
              ((r[0] - x) * vw) / w - 32,
              ((r[1] - y) * vh) / h - 32,
              Math.max(20, (r[2] * vw) / w) + 64,
              Math.max(20, (r[3] * vh) / h) + 64,
            ],
          )
          if (part[2] > 0 && part[3] > 0)
            return {
              data: await this.frame(
                key,
                scene,
                i,
                'review',
                Math.min(1, 900 / Math.max(part[2], part[3])),
                part,
                c.scroll,
              ),
            }
        }
        return this.composite(key, scene, [
          r[0] - 32,
          r[1] - 32,
          Math.max(r[2], 32) + 64,
          Math.max(r[3], 32) + 64,
        ])
      }
      const original = c.crop ? db.blobs.get(c.crop) : (await crop(db.scene(key, c.revision), c.area)).data
      const current = await crop(s, ctx.current)
      return { ...ctx, originalPng: original.toString('base64'), currentPng: current.data.toString('base64') }
    }
    if (a.format === 'pdf') {
      check(s.slides?.length, 'Set the slide order with a layout operation')
      const pdf = await PDFDocument.create()
      for (const id of s.slides) {
        const i = s.items.find((i) => i.id === id)!
        const image = await pdf.embedPng(await this.frame(key, s, i, 'static', a.scale || 1))
        const width = i.rect[2] * 0.75,
          height = i.rect[3] * 0.75
        pdf.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height })
      }
      return { mime: 'application/pdf', base64: Buffer.from(await pdf.save()).toString('base64') }
    }
    if (a.view?.scheme) for (const frame of s.items) if (frame.kind === 'html') frame.scheme = a.view.scheme
    const i = s.items.find((i) => i.id === a.itemId)
    if (a.itemId) check(i && i.kind !== 'group', 'Unknown frame')
    check(!a.time || (i?.kind === 'video' && !a.region), 'time needs the itemId of a video')
    if (tool === 'inspect' || tool === 'preview_interact') {
      check(i?.kind === 'html', 'An HTML item is required')
      return this.withPage(key, s, i, client, async (w) => {
        const wc = w.win.webContents,
          [width, height] = viewport(i)
        if (a.view?.scroll && a.action !== 'scroll')
          await wc.executeJavaScript(
            'scrollTo(' + Number(a.view.scroll[0]) + ',' + Number(a.view.scroll[1]) + ')',
          )
        const inspect = () =>
          wc.executeJavaScript(
            '(' +
              inspection.toString() +
              ')(' +
              JSON.stringify(a.selector) +
              ',' +
              JSON.stringify(a.elementId) +
              ',' +
              (tool === 'inspect' && !!a.text) +
              ')',
          )
        if (tool === 'inspect') return { ...(await inspect()), warnings: w.doc.warnings }
        let [x, y] = a.position || [0, 0]
        if (a.elementId) {
          const el = (await inspect()).elements[0]
          check(el, 'Unknown element')
          x = el.bounds[0] + el.bounds[2] / 2
          y = el.bounds[1] + el.bounds[3] / 2
        }
        x = Math.round(x)
        y = Math.round(y)
        if (a.action === 'scroll')
          await wc.executeJavaScript(`scrollTo(${Number(a.scroll?.[0] || 0)},${Number(a.scroll?.[1] || 0)})`)
        else {
          check(x >= 0 && y >= 0 && x < width && y < height, 'Outside the viewport')
          wc.sendInputEvent({ type: 'mouseMove', x, y })
          if (['click', 'focus'].includes(a.action) || (a.action === 'type' && (a.position || a.elementId))) {
            wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
            wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 })
          }
          if (a.action === 'type') await wc.insertText(a.text || '')
        }
        await delay(120)
        return { ...(await inspect()), png: (await this.capture(w, width, height)).toString('base64') }
      })
    }
    const output =
      i && !a.region
        ? {
            data: await this.frame(
              key,
              s,
              i,
              tool === 'render' ? client : 'static',
              a.scale || 1,
              undefined,
              a.view?.scroll,
              a.reset,
              a.time,
            ),
            scale: a.scale || 1,
            region: placeRect(s, i),
          }
        : await this.composite(key, s, a.region, a.scale)
    const anchored = tool === 'render' && a.view?.overlays ? visible(s) : undefined
    const overlays = anchored
      ? db
          .threads(key)
          .filter((t) => !t.done)
          .map((t) => ({ commentId: t.id, area: anchor(t, anchored), time: t.time }))
          .filter((t) => overlaps(output.region, t.area))
      : undefined
    return {
      overlays,
      mime: 'image/png',
      scale: output.scale,
      region: output.region,
      [tool === 'render' ? 'png' : 'base64']: output.data.toString('base64'),
    }
  }
}
const placeRect = (s: Scene, i: Item) => visible(s).find((v) => v.id === i.id)?.world || i.rect
