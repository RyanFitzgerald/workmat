export type View = { x: number; y: number; w: number }

/** Pan and zoom along the smooth path from van Wijk and Nuij, 2003. A view is a center and a width. */
export function flight(from: View, to: View): (u: number) => View {
  const curve = 1.15
  const dx = to.x - from.x
  const dy = to.y - from.y
  const distance = Math.hypot(dx, dy)
  if (distance < 0.01) return (u) => ({ x: to.x, y: to.y, w: from.w * (to.w / from.w) ** u })
  const bend = (w: number, sign: number) => {
    const b = (to.w ** 2 - from.w ** 2 + sign * curve ** 4 * distance ** 2) / (2 * w * curve ** 2 * distance)
    return Math.log(Math.hypot(b, 1) - b)
  }
  const start = bend(from.w, 1)
  const end = bend(to.w, -1)
  return (u) => {
    const r = start + (end - start) * u
    const along = (from.w / (curve ** 2 * distance)) * (Math.cosh(start) * Math.tanh(r) - Math.sinh(start))
    return {
      x: from.x + dx * along,
      y: from.y + dy * along,
      w: (from.w * Math.cosh(start)) / Math.cosh(r),
    }
  }
}
