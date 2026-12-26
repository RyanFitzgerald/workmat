import {
  useState,
  useRef,
  useMemo,
  useEffect,
  useLayoutEffect,
  forwardRef,
  useImperativeHandle,
  memo,
  type PointerEvent as Pointer,
} from 'react'
import RBush from 'rbush'
import type { Rect, Thread, Scene } from '../core/contract'
import { bounds, anchor, contains, intersect, itemStyle, mediaStyle, type Placed } from '../core/geometry'
import type { Mark } from './plugins'
import { Btn, clock, Icon, local, Modal, Popup, tell, uid, type Selection } from './common'
type Camera = { x: number; y: number; z: number }
type Tool = 'pan' | 'cursor' | 'comment'
const clamp = (x: number, l: number, h: number) => Math.max(l, Math.min(h, x))
type Index = { minX: number; minY: number; maxX: number; maxY: number; i: Placed }
const box = ([x, y, w, h]: Rect) => ({ minX: x, minY: y, maxX: x + w, maxY: y + h })
const caches = new Map<string, { url: string; size: number }>()
let memory = 0
function cache(key: string, url: string, size: number) {
  if (caches.has(key)) return
  caches.set(key, { url, size })
  memory += size
  while (memory > 128 * 1024 * 1024 && caches.size) {
    const [k, v] = caches.entries().next().value!
    memory -= v.size
    caches.delete(k)
  }
}
let running = 0
const requests: { run: () => Promise<void>; alive: boolean }[] = []
function next() {
  while (requests.length && running < 8) {
    const r = requests.shift()!
    if (!r.alive) continue
    running++
    r.run().finally(() => {
      running--
      next()
    })
  }
}
const Tile = memo(function Tile({
  request,
  x,
  y,
  w,
  h,
  cacheKey,
}: {
  request: any
  x: number
  y: number
  w: number
  h: number
  cacheKey: string
}) {
  const [url, set] = useState(caches.get(cacheKey)?.url)
  const [error, fail] = useState('')
  useEffect(() => {
    if (caches.has(cacheKey)) {
      set(caches.get(cacheKey)!.url)
      return
    }
    const job = {
      alive: true,
      run: async () => {
        try {
          const data = await local('tile', request)
          const src = 'data:image/png;base64,' + data
          cache(cacheKey, src, data.length + 4 * request.scale ** 2 * request.tile[2] * request.tile[3])
          if (job.alive) set(src)
        } catch (e: any) {
          if (job.alive) fail(e.message)
        }
      },
    }
    requests.push(job)
    next()
    return () => {
      job.alive = false
    }
  }, [cacheKey])
  return url ? (
    <img
      className="tile"
      draggable={false}
      style={{ left: x, top: y, width: w, height: h }}
      src={url}
      alt=""
    />
  ) : error ? (
    <p className="blank">{error}</p>
  ) : null
})
// Serves the item's document while it is on. A new version replaces it.
function useLive(
  on: boolean,
  selection: Selection,
  itemId: string,
  version: string | number,
  generation: number,
) {
  const [url, set] = useState<string>()
  useEffect(() => {
    if (!on) return
    let alive = true,
      src = ''
    local('live', { ...selection, itemId }).then((v) => {
      src = v.url
      if (!alive) {
        void local('drop', { url: src })
        return
      }
      set(src)
      if (v.warnings.length) tell(v.warnings[0])
    })
    return () => {
      alive = false
      set(undefined)
      if (src) void local('drop', { url: src })
    }
  }, [on, selection.projectId, version, generation])
  return url
}
type Clip = { time: number; duration: number; paused: boolean }
type VideoProps = {
  i: Placed
  selection: Selection
  generation: number
  start: number
  report: (id: string, clip: Clip) => void
}
function Video({ i, selection, generation, start, report }: VideoProps) {
  const url = useLive(true, selection, i.id, i.assetId!, generation)
  const el = useRef<HTMLVideoElement>(null)
  const [failed, fail] = useState(false)
  // Before the video loads, this sets the first frame it shows.
  useLayoutEffect(() => {
    fail(false)
    if (el.current && start) el.current.currentTime = start
  }, [url])
  const update = () => {
    const v = el.current
    if (v) report(i.id, { time: v.currentTime, duration: v.duration || 0, paused: v.paused })
  }
  if (failed) return <p className="blank">Workmat cannot play this video. Use H.264 MP4 or WebM.</p>
  return url ? (
    <video
      ref={el}
      src={url + i.assetId}
      preload="auto"
      aria-label={i.alt || i.name || i.id}
      style={mediaStyle(i, i.world[2], i.world[3])}
      onError={() => fail(true)}
      onLoadedMetadata={update}
      onTimeUpdate={update}
      onSeeked={update}
      onPlay={update}
      onPause={() => {
        // Show the exact frame for this time, so a comment and its later renders match.
        const v = el.current
        if (v && !v.ended) v.currentTime = v.currentTime
        update()
      }}
    />
  ) : null
}
function Transport({ i, clip, video }: { i: Placed; clip: Clip; video: () => HTMLVideoElement | null }) {
  const [x, y, w, h] = i.masked || i.world
  const toggle = () => {
    const v = video()
    if (v?.paused) void v.play()
    else v?.pause()
  }
  // Some recordings have no stored length. They play, but cannot scrub ahead.
  const end = Number.isFinite(clip.duration) ? clip.duration : clip.time
  return (
    <div
      className="transport"
      style={{ left: x, top: y + h, width: `calc(${w}px / var(--inverse))` }}
      onKeyDown={(e) => {
        const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key]
        if (!step && e.key !== ' ') return
        e.preventDefault()
        e.stopPropagation()
        const v = video()
        if (!step) toggle()
        else if (v) {
          v.pause()
          // ponytail: fixed 1/30 s step. Browsers do not expose the frame rate.
          v.currentTime = Math.max(0, Math.min(end, v.currentTime + step / 30))
        }
      }}
    >
      <Btn name={clip.paused ? 'play' : 'pause'} label={clip.paused ? 'Play' : 'Pause'} onClick={toggle} />
      <input
        type="range"
        aria-label={'Position in ' + (i.name || i.id)}
        aria-valuetext={clock(clip.time)}
        min={0}
        max={end}
        step="any"
        value={clip.time}
        onChange={(e) => {
          const v = video()
          if (v) v.currentTime = Number(e.target.value)
        }}
      />
      <span>
        {clock(clip.time)} / {clock(end)}
      </span>
    </div>
  )
}
type FrameProps = {
  i: Placed
  selection: Selection
  live: boolean
  move: () => void
  region: Rect
  zoom: number
  scroll?: number[]
  generation: number
  start: number
  report: VideoProps['report']
}
function Frame({ i, selection, live, move, region, zoom, scroll, generation, start, report }: FrameProps) {
  const [x, y, w, h] = i.world,
    [vw, vh] = i.viewport || [Math.ceil(w), Math.ceil(h)]
  const [ready, loaded] = useState(false)
  const url = useLive(live, selection, i.id, selection.revision, generation)
  useEffect(() => () => loaded(false), [url])
  const directText = i.kind === 'text' && !i.style?.fontAsset
  const tiles = []
  const ratio = Math.max(w / vw, h / vh) * zoom * devicePixelRatio
  const scale = ratio <= 0.25 ? 0.25 : ratio <= 0.5 ? 0.5 : ratio <= 1.45 ? 1 : 2
  const tw = Math.min(vw, Math.round(2560 / scale)),
    th = Math.min(vh, Math.round(2560 / scale))
  const [l, t, cw, ch] = intersect(region, i.masked || i.world)
  const [cx, cy, cw2, ch2] = i.masked || i.world
  const mask = i.masked
    ? 'inset(' + (cy - y) + 'px ' + (x + w - cx - cw2) + 'px ' + (y + h - cy - ch2) + 'px ' + (cx - x) + 'px)'
    : undefined
  if (!directText && i.kind !== 'video' && (!live || !ready))
    for (
      let a = Math.max(0, Math.floor(((l - x) * vw) / w / tw) * tw);
      a < Math.min(vw, ((l + cw - x) * vw) / w);
      a += tw
    )
      for (
        let b = Math.max(0, Math.floor(((t - y) * vh) / h / th) * th);
        b < Math.min(vh, ((t + ch - y) * vh) / h);
        b += th
      ) {
        const tile = [a, b, Math.min(tw, vw - a), Math.min(th, vh - b)]
        const request = { ...selection, itemId: i.id, tile, scale, scroll }
        const cacheKey = JSON.stringify([
          generation,
          selection.projectId,
          (i as Placed & { paint: string }).paint,
          tile,
          scale,
          scroll,
        ])
        tiles.push(
          <Tile
            key={cacheKey}
            cacheKey={cacheKey}
            request={request}
            x={(a * w) / vw}
            y={(b * h) / vh}
            w={(tile[2] * w) / vw}
            h={(tile[3] * h) / vh}
          />,
        )
      }
  return (
    <div
      data-frame={i.id}
      className={'frame ' + i.kind}
      style={{ left: x, top: y, width: w, height: h, clipPath: mask }}
      onPointerEnter={move}
    >
      {i.kind === 'video' ? (
        <Video {...{ i, selection, generation, start, report }} />
      ) : directText ? (
        <div
          style={{
            ...itemStyle(i),
            width: vw,
            height: vh,
            transformOrigin: '0 0',
            transform: 'scale(' + w / vw + ',' + h / vh + ')',
          }}
        >
          {i.text}
        </div>
      ) : (
        tiles
      )}
      {live && url && (
        <iframe
          title={i.name || i.id}
          sandbox="allow-scripts"
          src={url}
          onLoad={(e) => {
            loaded(true)
            if (scroll)
              e.currentTarget.contentWindow?.postMessage(
                { workmat: 'restore', x: scroll[0], y: scroll[1] },
                '*',
              )
          }}
          style={{
            width: vw,
            height: vh,
            transform: 'scale(' + w / vw + ',' + h / vh + ')',
            opacity: ready ? 1 : 0,
          }}
        />
      )}
    </div>
  )
}
export type Controls = {
  fit: () => void
  // below is the height in px that a card covers at the bottom.
  focus: (r: Rect, below?: number) => void
  mode: (t: Tool) => void
  show: (thread: Thread) => void
}
type Props = {
  selection: Selection
  items: Placed[]
  scene: Scene
  comments: Thread[]
  focus?: string
  choose: (t: Thread) => void
  slide: number
  present: (n: number) => void
  generation: number
  hidden: boolean
  // Set while the Plugins sidebar is open.
  marks?: Mark[]
  chosen?: string
  pick?: (id: string) => void
}
type Draft = { area: Rect; scroll?: number[]; time?: number; x: number; y: number; requestId: string }
export const Canvas = forwardRef<Controls, Props>(function Canvas(
  {
    selection,
    items,
    scene,
    comments,
    focus,
    choose,
    slide,
    present,
    generation,
    hidden,
    marks,
    chosen,
    pick,
  },
  ref,
) {
  const shell = useRef<HTMLElement>(null),
    world = useRef<HTMLDivElement>(null),
    zoomText = useRef<HTMLButtonElement>(null)
  const camera = useRef<Camera>({ x: 0, y: 0, z: 1 }),
    auto = useRef(true),
    paint = useRef(0)
  const [view, update] = useState<{ region: Rect; z: number }>({ region: [0, 0, 800, 600], z: 1 })
  const [mode, setMode] = useState<Tool>('pan'),
    [held, hold] = useState(false),
    [live, activate] = useState(''),
    [help, showHelp] = useState(false),
    [menu, openMenu] = useState(false)
  const [draft, compose] = useState<Draft>(),
    [selectionBox, mark] = useState<Rect>()
  const scrolls = useRef(new Map<string, number[]>())
  const [clips, setClips] = useState<Record<string, Clip>>({})
  const report = (id: string, clip: Clip) => setClips((prev) => ({ ...prev, [id]: clip }))
  const video = (id: string) =>
    shell.current?.querySelector<HTMLVideoElement>(`[data-frame="${id}"] video`) || null
  const pause = () => shell.current?.querySelectorAll('video').forEach((v) => v.pause())
  const start = useRef<{ x: number; y: number; c: Camera; id: number } | undefined>(undefined)
  const [frozen, freeze] = useState<{
    src: string
    left: number
    top: number
    width: number
    height: number
  }>()
  const tool = held ? 'pan' : mode
  const slides = scene.slides || [],
    presenting = slide >= 0
  const order = useMemo(() => new Map(items.map((v, k) => [v.id, k])), [items])
  const catalog = useMemo(() => {
    const tree = new RBush<Index>()
    tree.load(items.map((i) => ({ ...box(i.masked || i.world), i })))
    return tree
  }, [items])
  const boards = useMemo(
    () =>
      presenting
        ? items.filter((i) => i.id === slides[slide])
        : catalog
            .search(box(view.region))
            .map((e) => e.i)
            .sort((a, b) => a.depth - b.depth || order.get(a.id)! - order.get(b.id)!),
    [catalog, view, slide, items],
  )
  const visibleThreads = comments.filter((t) => !t.done || t.id === focus)
  const onPage = (r: Rect, i: Placed, from: number[] = [0, 0]) => {
    const scroll = scrolls.current.get(i.id) || [0, 0]
    const [vw, vh] = i.viewport || i.world.slice(2)
    r[0] += ((from[0] - scroll[0]) * i.world[2]) / vw
    r[1] += ((from[1] - scroll[1]) * i.world[3]) / vh
    if (!intersect([r[0], r[1], r[2] || 1, r[3] || 1], i.world).every((v, j) => j < 2 || v > 0)) return null
    return r
  }
  const located = (thread: Thread) => {
    const r = [...anchor(thread, items)] as Rect
    const i = items.find((v) => v.id === thread.itemId)
    if (!i) return r
    if (i.kind === 'video' && Math.abs((thread.time || 0) - (clips[i.id]?.time || 0)) > 0.25) return null
    return onPage(r, i, thread.scroll)
  }
  const arrange = (force = false) => {
    if (!world.current || !shell.current?.clientWidth) return
    const { x, y, z } = camera.current,
      w = shell.current.clientWidth,
      h = shell.current.clientHeight
    world.current.style.transform = `translate(${x}px,${y}px) scale(${z})`
    world.current.style.setProperty('--inverse', String(1 / z))
    const step = 20 * 2 ** Math.round(Math.log2(z) * -1) * z
    shell.current.style.backgroundSize = step + 'px ' + step + 'px'
    shell.current.style.backgroundPosition = (x % step) + 'px ' + (y % step) + 'px'
    if (zoomText.current) zoomText.current.textContent = Math.round(z * 100) + '%'
    const margin = 220
    const region: Rect = [(-x - margin) / z, (-y - margin) / z, (w + 2 * margin) / z, (h + 2 * margin) / z]
    update((prev) => {
      if (
        !force &&
        Math.abs(Math.log(prev.z / z)) < 0.15 &&
        Math.abs(region[0] - prev.region[0]) * z < 150 &&
        Math.abs(region[1] - prev.region[1]) * z < 150
      )
        return prev
      return { region, z }
    })
  }
  const queue = () => {
    if (!paint.current)
      paint.current = requestAnimationFrame(() => {
        paint.current = 0
        arrange()
      })
  }
  const center = (r: Rect, pad = 64, fit = false, below = 0) => {
    const el = shell.current
    if (!el?.clientWidth) return
    const [x, y, w, h] = r,
      W = el.clientWidth,
      H = el.clientHeight - below
    const z = clamp(
      Math.min((W - 2 * pad) / Math.max(w, 1), (H - (below ? 56 : presenting ? 85 : 158)) / Math.max(1, h)),
      0.05,
      fit ? 2 : 4,
    )
    camera.current = { x: (W - w * z) / 2 - x * z, y: (H - h * z) / 2 - y * z + (below ? 6 : -10), z }
    auto.current = fit
    arrange(true)
  }
  const fit = () =>
    center(
      bounds(
        (presenting ? items.filter((i) => i.id === slides[slide]) : items).map((i) => i.masked || i.world),
      ),
      presenting ? 20 : Math.min(72, innerWidth * 0.052),
      true,
    )
  const zoom = (
    factor: number,
    px = shell.current!.clientWidth / 2,
    py = shell.current!.clientHeight / 2,
  ) => {
    const { x, y, z } = camera.current,
      nz = clamp(z * factor, 0.05, 4)
    auto.current = false
    camera.current = { x: px - ((px - x) * nz) / z, y: py - ((py - y) * nz) / z, z: nz }
    queue()
  }
  const change = (next: Tool) => {
    if (next === 'comment') pause()
    if (next === 'comment' && mode === 'cursor' && live) {
      const b = shell.current!.getBoundingClientRect()
      const frame = shell.current!.querySelector('iframe')?.getBoundingClientRect()
      if (frame) {
        const [l, t, w, h] = intersect(
          [b.x, b.y, b.width, b.height],
          [frame.x, frame.y, frame.width, frame.height],
        )
        const { x, y, z } = camera.current
        if (w >= 1 && h >= 1)
          local('freeze', { rect: [l, t, w, h] }).then((src) =>
            freeze({ src, left: (l - b.x - x) / z, top: (t - b.y - y) / z, width: w / z, height: h / z }),
          )
      }
    } else freeze(undefined)
    setMode(next)
    compose(undefined)
    mark(undefined)
    activate(next === 'cursor' ? boards.find((i) => i.kind === 'html')?.id || '' : '')
    shell.current?.focus({ preventScroll: true })
  }
  useImperativeHandle(ref, () => ({
    fit,
    focus: (r, below) => center(r, 64, false, below),
    mode: change,
    show: (t) => {
      const target = items.find((i) => i.id === t.itemId)
      if (target) scrolls.current.set(target.id, t.scroll || [0, 0])
      if (target?.kind === 'video') {
        const time = t.time || 0,
          v = video(target.id)
        // An offscreen video starts here when it returns to the canvas.
        report(target.id, { time, duration: v?.duration || 0, paused: true })
        v?.pause()
        if (v) v.currentTime = time
      }
      center(target?.world || anchor(t, items))
    },
  }))
  useLayoutEffect(() => {
    const ro = new ResizeObserver(() => {
      if (auto.current) fit()
      else arrange(true)
    })
    ro.observe(shell.current!)
    if (auto.current) fit()
    else arrange(true)
    return () => ro.disconnect()
  }, [items, slide, hidden])
  useEffect(() => {
    if (presenting) {
      change('pan')
      fit()
    } else if (auto.current) fit()
  }, [slide])
  useEffect(() => {
    scrolls.current.clear()
    activate('')
    freeze(undefined)
    if (mode === 'cursor') change('pan')
  }, [selection.revision, generation])
  useEffect(() => {
    if (hidden) return
    const canvas = shell.current!
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      if (presenting) return
      const b = canvas.getBoundingClientRect()
      if (e.ctrlKey || e.metaKey || e.deltaMode || (Math.abs(e.deltaY) >= 60 && !e.deltaX))
        zoom(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0025)), e.clientX - b.left, e.clientY - b.top)
      else {
        auto.current = false
        camera.current.x -= e.deltaX
        camera.current.y -= e.deltaY
        queue()
      }
    }
    const keys = (e: KeyboardEvent) => {
      if (
        document.querySelector('dialog[open], .library-menu') ||
        (e.key === ' ' &&
          e.target instanceof HTMLButtonElement &&
          !!e.target.closest('.library-row, .header-actions, #drawer')) ||
        (e.target instanceof HTMLElement &&
          e.target.closest('input:not([type=range]),textarea,select,[contenteditable]')) ||
        e.metaKey ||
        e.ctrlKey
      )
        return
      key(e.key.toLowerCase())
    }
    const key = (k: string) => {
      if (presenting) {
        if (k === 'arrowleft') present((slide - 1 + slides.length) % slides.length)
        if (k === 'arrowright' || k === ' ') present((slide + 1) % slides.length)
        if (k === 'escape') present(-1)
        return
      }
      if (k === 'escape' || k === 'h') change('pan')
      if (k === 'v') change('cursor')
      if (k === 'c') change('comment')
      if (k === '0') fit()
      if (k === '=' || k === '+') zoom(1.25)
      if (k === '-') zoom(0.8)
      if (k === '?') showHelp(true)
      if (k === ' ') {
        hold(true)
        canvas.focus()
      }
    }
    const release = () => hold(false)
    const receive = (e: MessageEvent) => {
      const iframe = canvas.querySelector('iframe')
      if (!iframe || e.source !== iframe.contentWindow || !e.data || !live) return
      const { workmat, x, y, dy } = e.data
      if (workmat === 'key' && typeof e.data.key === 'string') key(e.data.key)
      if (!Number.isFinite(x) || !Number.isFinite(y)) return
      if (workmat === 'scroll') scrolls.current.set(live, [x, y])
      if (workmat === 'zoom' && Number.isFinite(dy)) {
        const b = iframe.getBoundingClientRect(),
          host = canvas.getBoundingClientRect()
        zoom(
          Math.exp(-dy * 0.01),
          b.left - host.left + (x * b.width) / iframe.offsetWidth,
          b.top - host.top + (y * b.height) / iframe.offsetHeight,
        )
      }
    }
    canvas.addEventListener('wheel', wheel, { passive: false })
    window.addEventListener('message', receive)
    window.addEventListener('keydown', keys)
    window.addEventListener('keyup', release)
    window.addEventListener('blur', release)
    return () => {
      canvas.removeEventListener('wheel', wheel)
      window.removeEventListener('message', receive)
      window.removeEventListener('keydown', keys)
      window.removeEventListener('keyup', release)
      window.removeEventListener('blur', release)
    }
  })
  const drag = (e: Pointer) => {
    const first = start.current
    if (!first || first.id !== e.pointerId) return
    const dx = e.clientX - first.x,
      dy = e.clientY - first.y
    if (tool === 'comment') {
      const b = shell.current!.getBoundingClientRect(),
        { x, y, z } = first.c
      const pin = Math.hypot(dx, dy) < 5
      const r: Rect = [
        ((pin ? first.x : Math.min(first.x, e.clientX)) - b.left - x) / z,
        ((pin ? first.y : Math.min(first.y, e.clientY)) - b.top - y) / z,
        pin ? 0 : Math.abs(dx) / z,
        pin ? 0 : Math.abs(dy) / z,
      ]
      mark(r)
      return r
    }
    auto.current = false
    camera.current = { ...first.c, x: first.c.x + dx, y: first.c.y + dy }
    queue()
  }
  const down = (e: Pointer) => {
    if (
      (e.target as HTMLElement).closest('button,.toolbar,.transport,#message') ||
      e.button !== 0 ||
      presenting ||
      draft
    )
      return
    const frame = (e.target as Element).closest<HTMLElement>('.frame.html')
    if (tool === 'cursor' && frame?.dataset.frame) {
      activate(frame.dataset.frame)
      return
    }
    if (tool === 'comment') pause()
    start.current = { x: e.clientX, y: e.clientY, c: { ...camera.current }, id: e.pointerId }
    shell.current!.setPointerCapture(e.pointerId)
  }
  const up = async (e: Pointer) => {
    let r = drag(e)
    const first = start.current
    start.current = undefined
    // With the Plugins sidebar open, a click without a drag selects a frame.
    if (pick && tool === 'pan' && first && Math.hypot(e.clientX - first.x, e.clientY - first.y) < 5) {
      const b = shell.current!.getBoundingClientRect(),
        { x, y, z } = camera.current
      const at: Rect = [(e.clientX - b.x - x) / z, (e.clientY - b.y - y) / z, 0, 0]
      const hit = boards.filter((i) => i.kind !== 'text' && contains(i.masked || i.world, at)).at(-1)
      if (hit) pick(hit.id)
    }
    if (r) {
      const current = camera.current,
        b = shell.current!.getBoundingClientRect()
      const top = (area: Rect) =>
        boards
          .slice()
          .reverse()
          .find((i) => contains(i.masked || i.world, area))
      // A drag past the edge of a video still belongs to its current frame, even with another item behind it.
      const corner = top([r[0], r[1], 0, 0])
      const item = corner?.kind === 'video' ? corner : top(r) || corner
      if (item?.kind === 'video') mark((r = intersect(r, item.masked || item.world)))
      const capture = intersect(
        [b.x, b.y, b.width, b.height],
        [
          r[0] * current.z + current.x + b.x - 32,
          r[1] * current.z + current.y + b.y - 32,
          r[2] * current.z + 64,
          r[3] * current.z + 64,
        ],
      )
      const requestId = uid()
      await local('captureComment', { capture, id: requestId }).catch(() =>
        tell('The comment will have coordinates only.'),
      )
      if (!shell.current?.classList.contains('comment')) return
      compose({
        area: r,
        x: e.clientX + 10,
        y: Math.max(8, Math.min(innerHeight - 210, e.clientY)),
        scroll: item ? (scrolls.current.get(item.id) as [number, number]) : undefined,
        time: item?.kind === 'video' ? video(item.id)?.currentTime || 0 : undefined,
        requestId,
      })
    }
  }
  const add = async (body: string) => {
    if (!draft || !body.trim()) return
    const t = await local('comment', {
      input: {
        ...selection,
        requestId: draft.requestId,
        action: 'add',
        area: draft.area,
        scroll: draft.scroll,
        time: draft.time,
        body,
      },
    })
    change('pan')
    choose(t)
  }
  return (
    <section
      id="canvas"
      ref={shell}
      tabIndex={0}
      aria-label="Project canvas"
      className={presenting ? 'showing' : tool}
      style={
        presenting
          ? {
              backgroundColor: scene.background || undefined,
              backgroundImage: scene.grid === false ? 'none' : undefined,
            }
          : undefined
      }
      onPointerDown={down}
      onPointerMove={drag}
      onPointerUp={up}
      onPointerCancel={() => {
        start.current = undefined
        mark(undefined)
      }}
      onDoubleClick={(e) => {
        if (tool !== 'pan' || (e.target as HTMLElement).closest('button,.transport')) return
        const b = shell.current!.getBoundingClientRect(),
          { x, y, z } = camera.current
        const i = catalog.search(box([(e.clientX - b.x - x) / z, (e.clientY - b.y - y) / z, 0, 0])).at(-1)
        if (i) center(i.i.world)
      }}
    >
      <div id="world" ref={world}>
        {boards.map((i) => (
          <Frame
            i={i}
            key={i.id}
            generation={generation}
            scroll={scrolls.current.get(i.id)}
            region={view.region}
            zoom={view.z}
            live={mode === 'cursor' && live === i.id}
            selection={selection}
            start={clips[i.id]?.time || 0}
            report={report}
            move={() => {
              if (tool === 'cursor' && i.kind === 'html' && document.activeElement?.tagName !== 'IFRAME')
                activate(i.id)
            }}
          />
        ))}
        {frozen && mode === 'comment' && (
          <img
            className="frozen"
            src={frozen.src}
            style={{ left: frozen.left, top: frozen.top, width: frozen.width, height: frozen.height }}
            alt=""
          />
        )}
        {!presenting &&
          boards.map((i) => {
            const [x, y, w] = i.world
            if (i.kind === 'text' || w * view.z <= 95) return null
            // Reserve the tag's largest footprint in canvas coordinates, including the gap below it.
            const maxWidth = Math.min(w, 430)
            if (catalog.search(box([x, y - 29, maxWidth, 29])).some((entry) => entry.i.kind === 'text'))
              return null
            return (
              <button
                key={i.id}
                className={w < 180 ? 'tag short' : 'tag'}
                style={{ left: x, top: y, maxWidth }}
                onClick={() => {
                  pick?.(i.id)
                  center(i.world)
                }}
              >
                <Icon
                  name={
                    i.kind === 'image'
                      ? 'image'
                      : i.kind === 'video'
                        ? 'play'
                        : i.world[2] < 500
                          ? 'device-mobile'
                          : 'desktop'
                  }
                />
                <span>{i.name || i.id}</span>
                <small>{(i.viewport || i.world.slice(2)).join(' × ')}</small>
              </button>
            )
          })}
        {!presenting &&
          mode !== 'cursor' &&
          visibleThreads.map((t) => {
            const loc = located(t)
            if (!loc) return null
            const [x, y, w, h] = loc
            return (
              <div key={t.id}>
                {w > 0 && <div className="rect" style={{ left: x, top: y, width: w, height: h }} />}
                <button
                  title={t.body}
                  className={'pin ' + (focus === t.id ? 'chosen' : '')}
                  style={{ left: x + w, top: y }}
                  onClick={() => choose(t)}
                >
                  {comments.indexOf(t) + 1}
                </button>
              </div>
            )
          })}
        {!presenting &&
          boards.map(
            (i) =>
              i.kind === 'video' &&
              clips[i.id]?.duration > 0 &&
              (i.masked || i.world)[2] * view.z > 220 && (
                <Transport key={i.id} i={i} clip={clips[i.id]} video={() => video(i.id)} />
              ),
          )}
        {!presenting &&
          boards.map((i) => {
            const [left, top, width, height] = i.world
            return (
              i.id === chosen && (
                <div key={i.id} className="chosenFrame" style={{ left, top, width, height }} />
              )
            )
          })}
        {!presenting &&
          mode !== 'cursor' &&
          marks?.map((m) => {
            const i = boards.find((i) => i.id === m.itemId)
            if (!i) return null
            const [vw, vh] = i.viewport || i.world.slice(2),
              [x, y, w, h] = i.world,
              [a, b, c, d] = m.area
            const at = onPage([x + (a * w) / vw, y + (b * h) / vh, (c * w) / vw, (d * h) / vh], i)
            if (!at) return null
            const [left, top, width, height] = intersect(at, i.masked || i.world)
            return (
              <div key={m.n} className="mark" title={m.title} style={{ left, top, width, height }}>
                <span className="markNo">{m.n}</span>
              </div>
            )
          })}
        {selectionBox && (
          <div
            className="selection"
            style={{
              left: selectionBox[0],
              top: selectionBox[1],
              width: selectionBox[2],
              height: selectionBox[3],
            }}
          />
        )}
      </div>

      {draft && (
        <Popup
          x={draft.x}
          y={draft.y}
          close={() => {
            compose(undefined)
            mark(undefined)
          }}
        >
          <form
            className="composer"
            onSubmit={(e) => {
              e.preventDefault()
              void add(String(new FormData(e.currentTarget).get('body')))
            }}
          >
            <textarea
              autoFocus
              name="body"
              required
              placeholder="Leave a comment"
              maxLength={12000}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') e.currentTarget.form?.requestSubmit()
              }}
            />
            <div className="row">
              <span className="hint">
                {draft.area.map(Math.round).join(', ')} px
                {draft.time === undefined ? '' : ' · ' + clock(draft.time)}
              </span>
              <button className="primary">Comment</button>
            </div>
          </form>
        </Popup>
      )}
      {presenting ? (
        <div id="message">
          <Btn
            name="caret-left"
            label="Previous slide"
            onClick={() => present((slide + slides.length - 1) % slides.length)}
          />
          {slide + 1} / {slides.length}
          <Btn name="caret-right" label="Next slide" onClick={() => present((slide + 1) % slides.length)} />
          <button onClick={() => present(-1)}>Exit</button>
        </div>
      ) : mode === 'comment' ? (
        <div id="message">
          Click to add a pin or drag to mark an area.<button onClick={() => change('pan')}>Cancel</button>
        </div>
      ) : null}
      <div id="tools" className="toolbar">
        {(
          [
            ['cursor', 'cursor', 'Interact with HTML (V)'],
            ['pan', 'hand-palm', 'Pan (H)'],
            ['comment', 'chat-circle', 'Add a pin or drag over an area (C)'],
          ] as const
        ).map(([key, n, title]) => (
          <Btn key={key} name={n} label={title} active={key === tool} onClick={() => change(key)} />
        ))}
      </div>
      <div id="zoom" className="toolbar">
        <Btn name="minus" label="Zoom out" onClick={() => zoom(0.8)} />
        <button id="scale" ref={zoomText} onClick={() => openMenu(true)} title="Zoom options" />
        <Btn name="plus" label="Zoom in" onClick={() => zoom(1.25)} />
        <div className="divide" />
        <Btn name="corners-out" label="Fit canvas (0)" onClick={fit} />
      </div>
      {menu && (
        <Popup x={innerWidth - 230} y={innerHeight - 370} close={() => openMenu(false)}>
          {[5, 25, 50, 75, 100, 150, 200, 400].map((v) => (
            <button
              key={v}
              onClick={() => {
                zoom(v / 100 / camera.current.z)
                openMenu(false)
              }}
            >
              {v}%
            </button>
          ))}
        </Popup>
      )}
      <button className="ib" id="help" title="Canvas shortcuts" onClick={() => showHelp(true)}>
        <Icon name="question" />
      </button>
      {help && !hidden && (
        <Modal title="Canvas shortcuts" close={() => showHelp(false)}>
          {[
            ['Interact with HTML', 'V'],
            ['Pan', 'H or Space'],
            ['Comment', 'C'],
            ['Fit', '0'],
            ['Zoom', '+ / −'],
            ['Change slide', '← / →'],
            ['Return to Pan', 'Esc'],
          ].map(([label, k]) => (
            <div key={k} className="row shortcut">
              {label}
              <kbd>{k}</kbd>
            </div>
          ))}
          <h3>Items</h3>
          <div className="itemList">
            {items.map((i) => (
              <button
                key={i.id}
                onClick={() => {
                  center(i.world)
                  showHelp(false)
                }}
              >
                {i.name || i.id}
              </button>
            ))}
          </div>
        </Modal>
      )}
    </section>
  )
})
