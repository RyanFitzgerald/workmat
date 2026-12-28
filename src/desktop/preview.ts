import { srgb } from './color'
import { BrowserWindow, session, type WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
import { join, dirname } from 'node:path'
import { availableParallelism } from 'node:os'
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { PNG } from 'pngjs'
import { Documents, viewport, type DocumentData } from './document'
import { anchor, bounds, intersect, visible, overlaps } from '../core/geometry'
import { check, type Item, type Scene, type Rect } from '../core/contract'
import { hash, json } from '../core/files'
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
  blank?: NodeJS.Timeout
  win: BrowserWindow
  doc?: DocumentData
  key: string
  last: number
  vw: number
  vh: number
  scheme: string
  tile?: Rect
  scale: number
  busy: boolean
  stale?: boolean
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

const settleScript = `(async()=>{
  await document.fonts.ready;
  const imgs=document.images;
  if(imgs.length)await Promise.all([...imgs].map(i=>i.decode().catch(()=>{})));
  await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
  return true;
})()`

type TileJob = {
  pageKey: string
  signal?: AbortSignal
  run: (w: Worker) => Promise<Buffer>
  resolve: (b: Buffer) => void
  reject: (e: unknown) => void
}

const cacheDirs = new Set<string>()
let cacheWrites = 0
let pruning = false
async function writeCache(file: string, data: Buffer) {
  const dir = dirname(file)
  if (!cacheDirs.has(dir)) {
    await mkdir(dir, { recursive: true, mode: 0o700 })
    cacheDirs.add(dir)
  }
  const temp = file + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temp, data, { mode: 0o600 })
    await rename(temp, file)
  } catch {
    await unlink(temp).catch(() => {})
    return
  }
  if (++cacheWrites % 200 === 0 && !pruning) void pruneCache(dir)
}
async function pruneCache(dir: string) {
  pruning = true
  try {
    const names = await readdir(dir)
    if (names.length <= 1500) return
    const entries = await Promise.all(
      names.map(async (name) => {
        const path = join(dir, name)
        try {
          const st = await stat(path)
          return { path, mtime: st.mtimeMs }
        } catch {
          return null
        }
      }),
    )
    const valid = entries.filter((e): e is { path: string; mtime: number } => !!e)
    if (valid.length <= 1500) return
    valid.sort((a, b) => a.mtime - b.mtime)
    const remove = valid.slice(0, valid.length - 1000)
    await Promise.all(remove.map((e) => unlink(e.path).catch(() => {})))
  } finally {
    pruning = false
  }
}

export class Preview {
  pool: Worker[] = []
  private tileWorkers: Worker[] = []
  private tileQueue: TileJob[] = []
  private maxTileWorkers = Math.max(2, Math.min(4, availableParallelism() >> 1))
  active = 0
  private tileActive = 0
  private renderSession = session.fromPartition('workers-' + randomUUID())
  constructor(
    public store: () => Store,
    public docs: Documents,
  ) {
    docs.install(this.renderSession)
  }
  private createWindow(width: number, height: number): BrowserWindow {
    const win = new BrowserWindow({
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
    restrict(win.webContents)
    win.webContents.debugger.attach('1.3')
    return win
  }
  private dropDoc(w: Worker) {
    if (w.doc) {
      this.docs.drop(w.doc.url)
      w.doc = undefined
      w.key = ''
    }
  }
  destroy(w: Worker) {
    clearTimeout(w.expire)
    clearTimeout(w.blank)
    this.pool = this.pool.filter((i) => i !== w)
    this.tileWorkers = this.tileWorkers.filter((i) => i !== w)
    this.dropDoc(w)
    if (!w.win.isDestroyed()) w.win.destroy()
  }
  clear() {
    for (const w of [...this.pool]) {
      if (w.busy) w.stale = true
      else this.destroy(w)
    }
    for (const w of [...this.tileWorkers]) {
      if (w.busy) w.stale = true
      else this.destroy(w)
    }
    for (const job of this.tileQueue.splice(0)) job.reject(new DOMException('Aborted', 'AbortError'))
  }
  busy() {
    return this.active > 0 || this.tileActive > 0
  }
  private scheduleIdle(w: Worker, isTile: boolean) {
    clearTimeout(w.blank)
    clearTimeout(w.expire)
    if (isTile) {
      // Scale burst workers back down quickly so idle RSS stays low; keep one warm worker briefly.
      const extra = this.tileWorkers.length > 1
      w.blank = setTimeout(() => {
        if (w.busy || w.win.isDestroyed()) return
        this.dropDoc(w)
        void w.win.webContents.loadURL('about:blank').catch(() => {})
      }, 2500)
      w.expire = setTimeout(
        () => {
          if (!w.busy) this.destroy(w)
        },
        extra ? 3000 : 10000,
      )
    } else {
      w.expire = setTimeout(() => {
        if (!w.busy) this.destroy(w)
      }, 3200)
    }
  }
  private async prepareWorker(
    w: Worker,
    projectId: string,
    s: Scene,
    i: Item,
    pageKey: string,
    vw: number,
    vh: number,
    tile?: Rect,
    scale = 1,
    reset = false,
  ) {
    const fresh = reset || w.key !== pageKey || !w.doc
    w.last = Date.now()
    w.tile = tile
    w.scale = scale
    const wc = w.win.webContents
    if (fresh) {
      this.dropDoc(w)
      w.doc = this.docs.create(projectId, s, i)
      w.key = pageKey
      const scheme = i.scheme || 'light'
      if (!wc.debugger.isAttached()) wc.debugger.attach('1.3')
      await wc.loadURL(w.doc.url)
      const cdp: Promise<unknown>[] = []
      if (w.vw !== vw || w.vh !== vh) {
        w.vw = vw
        w.vh = vh
        cdp.push(
          wc.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {
            width: vw,
            height: vh,
            deviceScaleFactor: 1,
            mobile: false,
          }),
        )
      }
      if (w.scheme !== scheme) {
        w.scheme = scheme
        cdp.push(
          wc.debugger.sendCommand('Emulation.setEmulatedMedia', {
            features: [{ name: 'prefers-color-scheme', value: scheme }],
          }),
        )
      }
      if (cdp.length) await Promise.all(cdp)
      await wc.executeJavaScript(settleScript)
    }
    return fresh
  }
  private drainTiles() {
    // Drop any aborted jobs from the queue immediately before assigning workers.
    for (let idx = this.tileQueue.length - 1; idx >= 0; idx--) {
      if (this.tileQueue[idx].signal?.aborted) {
        const [aborted] = this.tileQueue.splice(idx, 1)
        aborted.reject(new DOMException('Aborted', 'AbortError'))
      }
    }
    while (this.tileQueue.length) {
      let worker = this.tileWorkers.find((w) => !w.busy && !w.win.isDestroyed())
      let jobIndex = -1
      if (worker) {
        // Prefer a queued job whose page is already loaded in any idle worker (multi-tile tall frames).
        for (const idle of this.tileWorkers) {
          if (idle.busy || idle.win.isDestroyed() || !idle.key) continue
          const match = this.tileQueue.findLastIndex((j) => j.pageKey === idle.key)
          if (match >= 0) {
            worker = idle
            jobIndex = match
            break
          }
        }
      } else if (this.tileWorkers.length < this.maxTileWorkers) {
        worker = {
          win: this.createWindow(640, 420),
          key: '',
          last: Date.now(),
          vw: 0,
          vh: 0,
          scheme: '',
          scale: 1,
          busy: false,
        }
        this.tileWorkers.push(worker)
      } else {
        return
      }
      if (jobIndex < 0) jobIndex = this.tileQueue.length - 1 // LIFO: newest viewport tiles first
      const [job] = this.tileQueue.splice(jobIndex, 1)
      if (job.signal?.aborted) {
        job.reject(new DOMException('Aborted', 'AbortError'))
        continue
      }
      worker.busy = true
      clearTimeout(worker.blank)
      clearTimeout(worker.expire)
      this.tileActive++
      let timeout: ReturnType<typeof setTimeout>
      Promise.race([
        job.run(worker),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(Error('Preview timed out')), 12000)
        }),
      ]).then(
        (buf) => {
          clearTimeout(timeout)
          worker!.busy = false
          this.tileActive--
          if (worker!.stale) this.destroy(worker!)
          else if (!worker!.win.isDestroyed()) this.scheduleIdle(worker!, true)
          job.resolve(buf)
          this.drainTiles()
        },
        (err) => {
          clearTimeout(timeout)
          this.tileActive--
          this.destroy(worker!)
          job.reject(err)
          this.drainTiles()
        },
      )
    }
  }
  private enqueueTile(pageKey: string, run: (w: Worker) => Promise<Buffer>, signal?: AbortSignal) {
    if (signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'))
    return new Promise<Buffer>((resolve, reject) => {
      const job: TileJob = { pageKey, signal, run, resolve, reject }
      this.tileQueue.push(job)
      if (signal) {
        signal.addEventListener(
          'abort',
          () => {
            const idx = this.tileQueue.indexOf(job)
            if (idx >= 0) {
              this.tileQueue.splice(idx, 1)
              reject(new DOMException('Aborted', 'AbortError'))
            }
          },
          { once: true },
        )
      }
      this.drainTiles()
    })
  }
  async tile(
    projectId: string,
    s: Scene,
    i: Item,
    scale: number,
    tile?: Rect,
    scroll?: number[],
    signal?: AbortSignal,
  ) {
    return this.renderTile(projectId, s, i, 'viewer', scale, tile, scroll, 0, signal)
  }
  private async renderTile(
    projectId: string,
    s: Scene,
    i: Item,
    client: 'viewer' | 'static',
    scale = 1,
    tile?: Rect,
    scroll?: number[],
    time = 0,
    signal?: AbortSignal,
  ) {
    const [vw, vh] = viewport(i),
      [, , tw, th] = tile || [0, 0, vw, vh]
    const width = Math.max(1, Math.round(tw * scale)),
      height = Math.max(1, Math.round(th * scale))
    size(width, height)
    const isViewer = client === 'viewer'
    const cacheable = !scroll && !time
    const d = this.store(),
      sys = s.system ? d.system(s.system.id, s.system.version) : null
    const ext = isViewer ? '.webp' : '.png'
    const keyHash = hash(
      json([
        4,
        isViewer,
        this.docs.hostedKeys(),
        { ...i, rect: [0, 0, vw, vh], z: 0, parent: null },
        sys?.digest,
        sys && this.docs.approved(sys),
        scale,
        tile,
        process.versions.chrome,
      ]),
    )
    const file = join(d.root, 'previews', keyHash + ext)
    if (cacheable) {
      try {
        return await readFile(file)
      } catch {
        // cache miss
      }
    }
    const pageKey = hash(json([projectId, i, s.system, client]))
    const data = await this.enqueueTile(
      pageKey,
      async (w) => {
        const fresh = await this.prepareWorker(w, projectId, s, i, pageKey, vw, vh, tile, scale)
        if (i.kind === 'video') await w.win.webContents.executeJavaScript(`(${seek})(${Number(time)})`)
        let sx = 0,
          sy = 0
        if (scroll) {
          sx = Number(scroll[0] || 0)
          sy = Number(scroll[1] || 0)
          await w.win.webContents.executeJavaScript(`scrollTo(${sx},${sy})`)
          await delay(42)
          ;[sx, sy] = await w.win.webContents.executeJavaScript('[scrollX,scrollY]')
        } else if (!fresh && isViewer) {
          // Reset scroll only if reusing a previously scrolled page
          await w.win.webContents.executeJavaScript('scrollTo(0,0)')
        }
        return this.capture(w, width, height, isViewer, [sx, sy])
      },
      signal,
    )
    if (cacheable) void writeCache(file, data)
    return data
  }
  // Serialize interactive agent tasks that share an interactive page. Two workers retain the most recent states.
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
    if (!worker) {
      const old = this.pool.length >= 2 ? this.pool.sort((a, b) => a.last - b.last).shift() : undefined
      if (old && !old.win.isDestroyed()) {
        clearTimeout(old.expire)
        clearTimeout(old.blank)
        this.dropDoc(old)
        worker = old
      } else {
        if (old) this.destroy(old)
        worker = {
          win: this.createWindow(width, height),
          key: '',
          last: Date.now(),
          vw: 0,
          vh: 0,
          scheme: '',
          scale,
          busy: false,
        }
      }
      this.pool.push(worker)
    }
    const w = worker
    clearTimeout(w.expire)
    clearTimeout(w.blank)
    w.busy = true
    let timeout: ReturnType<typeof setTimeout>
    const work = async () => {
      await this.prepareWorker(w, projectId, s, i, key, vw, vh, tile, scale, reset)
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
      w.busy = false
      if (w.stale) this.destroy(w)
      else if (this.pool.includes(w) && (client === 'viewer' || client === 'static'))
        this.scheduleIdle(w, false)
    }
  }
  async capture(w: Worker, width: number, height: number, isViewer = false, knownScroll?: [number, number]) {
    const [x, y, tw, th] = w.tile || [0, 0, width / w.scale, height / w.scale]
    const wc = w.win.webContents
    const [sx, sy] = knownScroll ?? (await wc.executeJavaScript('[scrollX,scrollY]'))
    const { data } = await wc.debugger.sendCommand('Page.captureScreenshot', {
      format: isViewer ? 'webp' : 'png',
      ...(isViewer && { quality: 92 }),
      fromSurface: true,
      captureBeyondViewport: true,
      clip: { x: x + sx, y: y + sy, width: tw, height: th, scale: w.scale },
    })
    check(data, 'Empty preview')
    const buf = Buffer.from(data, 'base64')
    return isViewer ? buf : srgb(buf)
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
    if ((client === 'static' || client === 'viewer') && !reset)
      return this.renderTile(key, s, i, client, scale, tile, scroll, time)
    const [vw, vh] = viewport(i),
      [, , tw, th] = tile || [0, 0, vw, vh]
    const width = Math.max(1, Math.round(tw * scale)),
      height = Math.max(1, Math.round(th * scale))
    return this.withPage(
      key,
      s,
      i,
      client,
      async (w) => {
        if (i.kind === 'video') await w.win.webContents.executeJavaScript(`(${seek})(${Number(time)})`)
        if (scroll) {
          await w.win.webContents.executeJavaScript(
            `scrollTo(${Number(scroll[0] || 0)},${Number(scroll[1] || 0)})`,
          )
          await delay(42)
        }
        return this.capture(w, width, height, false)
      },
      reset,
      tile,
      scale,
    )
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
    const layers = items
      .map((i) => {
        const clipped = intersect(i.masked || i.world, r)
        if (!clipped[2] || !clipped[3]) return null
        const [x, y, w, h] = i.world,
          [vw, vh] = viewport(i)
        const [l, t, cw, ch] = clipped
        const tile: Rect = [((l - x) * vw) / w, ((t - y) * vh) / h, (cw * vw) / w, (ch * vh) / h]
        const ratio = Math.min(2, Math.max((z * w) / vw, (z * h) / vh))
        return { i, tile, ratio, l, t, cw, ch }
      })
      .filter((x): x is NonNullable<typeof x> => !!x)
    const rendered = await Promise.all(
      layers.map((layer) => this.renderTile(key, s, layer.i, 'static', layer.ratio, layer.tile)),
    )
    const dst = out.data
    for (let idx = 0; idx < layers.length; idx++) {
      const { l, t, cw, ch } = layers[idx]
      const data = PNG.sync.read(rendered[idx])
      const src = data.data,
        sw = data.width,
        sh = data.height
      const dw = Math.max(1, Math.round(cw * z)),
        dh = Math.max(1, Math.round(ch * z)),
        ox = Math.round((l - r[0]) * z),
        oy = Math.round((t - r[1]) * z)
      const maxRow = Math.min(dh, height - oy),
        maxCol = Math.min(dw, width - ox)
      const scaleY = sh / dh,
        scaleX = sw / dw
      for (let row = 0; row < maxRow; row++) {
        const sy = Math.floor(row * scaleY) * sw
        const dy = (oy + row) * width + ox
        for (let col = 0; col < maxCol; col++) {
          const a = (sy + Math.floor(col * scaleX)) << 2
          const sa = src[a + 3]
          if (sa === 0) continue
          const b = (dy + col) << 2
          if (sa === 255) {
            dst[b] = src[a]
            dst[b + 1] = src[a + 1]
            dst[b + 2] = src[a + 2]
            dst[b + 3] = 255
          } else {
            const alpha = sa / 255,
              back = ((1 - alpha) * dst[b + 3]) / 255,
              total = alpha + back
            if (total > 0) {
              const inv = 1 / total
              dst[b] = Math.round((src[a] * alpha + dst[b] * back) * inv)
              dst[b + 1] = Math.round((src[a + 1] * alpha + dst[b + 1] * back) * inv)
              dst[b + 2] = Math.round((src[a + 2] * alpha + dst[b + 2] * back) * inv)
            }
            dst[b + 3] = Math.round(total * 255)
          }
        }
      }
    }
    return { data: PNG.sync.write(out), region: r, scale: z }
  }
  async perform(tool: string, a: any, client: string) {
    const db = this.store(),
      key = a.projectId
    // A plugin test supplies an unsaved scene. Only clone when scheme override mutates items.
    const baseScene = a.scene ? structuredClone(a.scene) : db.sceneView(key, a.revision).scene
    const s: Scene = a.view?.scheme ? structuredClone(baseScene) : baseScene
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
      const original = c.crop
        ? db.blobs.get(c.crop)
        : (await crop(db.sceneView(key, c.revision).scene, c.area)).data
      const current = await crop(s, ctx.current)
      return { ...ctx, originalPng: original.toString('base64'), currentPng: current.data.toString('base64') }
    }
    if (a.format === 'pdf') {
      check(s.slides?.length, 'Set the slide order with a layout operation')
      const byId = new Map(s.items.map((item) => [item.id, item]))
      const slideItems = s.slides.map((id) => byId.get(id)!)
      const pngs = await Promise.all(
        slideItems.map((i) => this.renderTile(key, s, i, 'static', a.scale || 1)),
      )
      const { buildPdf } = require(join(__dirname, 'pdf-export.cjs')) as typeof import('./pdf-export')
      const pdfBytes = await buildPdf(
        slideItems.map((i, idx) => ({ png: pngs[idx], width: i.rect[2], height: i.rect[3] })),
      )
      return { mime: 'application/pdf', base64: pdfBytes.toString('base64') }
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
        if (tool === 'inspect') return { ...(await inspect()), warnings: w.doc!.warnings }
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
