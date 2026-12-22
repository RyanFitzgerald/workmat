import type { Item, Scene, Rect, Thread } from './contract'
export type Placed = Item & { world: Rect; masked?: Rect; hidden: boolean; depth: number }
export function intersect(a: Rect, b: Rect): Rect {
  const x = Math.max(a[0], b[0]),
    y = Math.max(a[1], b[1])
  return [
    x,
    y,
    Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - x),
    Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - y),
  ]
}
export const overlaps = ([x, y, w, h]: Rect, [l, t, r, b]: Rect) =>
  x <= l + r && x + w >= l && y <= t + b && y + h >= t
// Allow for rounding when an area was clipped to the item's own edge.
export const contains = ([x, y, w, h]: Rect, [l, t, r, b]: Rect) =>
  l >= x && t >= y && l + r <= x + w + 1e-6 && t + b <= y + h + 1e-6
export function bounds(list: Rect[]): Rect {
  if (!list.length) return [0, 0, 800, 600]
  const x = Math.min(...list.map((r) => r[0])),
    y = Math.min(...list.map((r) => r[1]))
  return [x, y, Math.max(...list.map((r) => r[0] + r[2])) - x, Math.max(...list.map((r) => r[1] + r[3])) - y]
}
export function place(scene: Scene): Placed[] {
  const items = new Map(scene.items.map((i) => [i.id, i])),
    placed = new Map<string, Placed>()
  function get(i: Item, depth = 0): Placed {
    if (depth > 64) throw Error('Invalid or circular group')
    if (placed.has(i.id)) return placed.get(i.id)!
    const group = i.parent ? items.get(i.parent) : null
    if (i.parent && group?.kind !== 'group') throw Error('Missing parent group ' + i.parent)
    const p = group ? get(group, depth + 1) : null
    const [x, y, w, h] = i.rect
    const world: Rect = [x + (p?.world[0] || 0), y + (p?.world[1] || 0), w, h]
    const mask = p?.clip ? p.masked || p.world : p?.masked
    const masked = mask ? intersect(world, mask) : undefined
    const result = {
      ...i,
      world,
      masked,
      depth: (i.z || 0) + (p?.depth || 0),
      hidden: !!p?.hidden || i.visible === false || (!!masked && (!masked[2] || !masked[3])),
    }
    placed.set(i.id, result)
    return result
  }
  return scene.items.map((i) => get(i)).sort((a, b) => a.depth - b.depth)
}
export const visible = (s: Scene) => place(s).filter((i) => !i.hidden && i.kind !== 'group')
export function anchor(t: Thread, items: Placed[]): Rect {
  const i = items.find((i) => i.id === t.itemId)
  if (!i || !t.normalized) return t.area
  const [x, y, w, h] = i.world,
    [a, b, c, d] = t.normalized
  return [x + a * w, y + b * h, c * w, d * h]
}
export function mediaStyle(i: Item, w: number, h: number) {
  const [x, y] = i.focal || [0.5, 0.5]
  if (!i.crop)
    return {
      width: '100%',
      height: '100%',
      objectFit: i.fit || 'contain',
      objectPosition: `${x * 100}% ${y * 100}%`,
    } as const
  const [l, t, cw, ch] = i.crop
  return {
    position: 'absolute',
    transformOrigin: '0 0',
    transform: `scale(${w / cw},${h / ch}) translate(${-l}px,${-t}px)`,
  } as const
}
export function itemStyle(i: Item) {
  const s = i.style
  return {
    fontFamily: s?.fontAsset ? 'wmfont' : s?.font || 'Inter, sans-serif',
    fontWeight: s?.weight || 400,
    fontSize: s?.size || 24,
    lineHeight: s?.lineHeight || 1.4,
    letterSpacing: s?.tracking || 0,
    textAlign: s?.align || 'left',
    color: s?.color || '#101716',
    whiteSpace: s?.wrap === false ? 'pre' : 'pre-wrap',
    overflowWrap: 'anywhere',
  } as const
}
