/* workmat-plugin/1
{
  "id": "ready-to-ship",
  "name": "Ready to ship",
  "description": "Checks contrast, alt text and more",
  "icon": "check-circle",
  "access": ["read"],
  "actions": {
    "ready_to_ship": {
      "title": "Check page",
      "description": "Checks an HTML frame for low contrast, missing alt text, overflow and placeholder copy, and marks each problem. Contrast covers the part of the page inside the frame.",
      "auto": true
    }
  }
}
*/
const luminance = (rgb) => {
  const [r, g, b] = rgb.map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const ratio = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m)
  return (x + 0.05) / (y + 0.05)
}

// Compares the text color with the pixels behind it, so photos and gradients count too.
// Pixels that match the text are the letters. The median of the rest is the background.
function contrast(image, element) {
  const color = element.style.color.match(/^rgba?\(([^)]+)\)$/)?.[1].split(/[\s,/]+/).map(Number)
  if (!color || color[3] === 0) return
  const [l, t, w, h] = element.textBounds
  const x1 = Math.max(0, Math.floor(l))
  const y1 = Math.max(0, Math.floor(t))
  const x2 = Math.min(image.width, Math.ceil(l + w))
  const y2 = Math.min(image.height, Math.ceil(t + h))
  if (x2 - x1 < 3 || y2 - y1 < 3) return
  const step = Math.max(1, Math.floor(Math.sqrt(((x2 - x1) * (y2 - y1)) / 4000)))
  const alpha = color[3] ?? 1
  const ratios = []
  for (let y = y1; y < y2; y += step)
    for (let x = x1; x < x2; x += step) {
      const i = (y * image.width + x) * 4
      const back = [image.data[i], image.data[i + 1], image.data[i + 2]]
      ratios.push(ratio(color.slice(0, 3).map((c, n) => c * alpha + back[n] * (1 - alpha)), back))
    }
  const behind = ratios.filter((r) => r > 1.15)
  const sorted = (behind.length > ratios.length / 4 ? behind : ratios).sort((a, b) => a - b)
  return sorted[sorted.length >> 1]
}

const placeholder =
  /lorem ipsum|dolor sit amet|\b(?:TODO|TBD|FIXME)\b|\bplaceholder\b|\byour (?:text|headline|title|copy) here\b|\bx{4,}\b/i
const quote = (text) => {
  const s = text.replace(/\s+/g, ' ').trim()
  return '“' + (s.length > 40 ? s.slice(0, 39).trim() + '…' : s) + '”'
}

export async function ready_to_ship({ frame, workmat }) {
  if (frame.kind !== 'html') throw Error('Select an HTML page.')
  const page = await workmat.inspect({ itemId: frame.id, text: true })
  const noAlt = await workmat.inspect({ itemId: frame.id, selector: 'img:not([alt])' })
  const image = await workmat.pixels({ itemId: frame.id })
  const checks = { Contrast: [], 'Alt text': [], Overflow: [], 'Placeholder copy': [] }

  for (const element of page.elements) {
    const area = element.textBounds
    const size = parseFloat(element.style.fontSize)
    const need = size >= 24 || (size >= 18.66 && Number(element.style.fontWeight) >= 700) ? 3 : 4.5
    const value = contrast(image, element)
    if (value < need)
      checks.Contrast.push({
        title: quote(element.text) + ' is hard to read',
        detail: `Contrast ${value.toFixed(1)}, needs ${need}`,
        area,
      })
    if (placeholder.test(element.text))
      checks['Placeholder copy'].push({ title: quote(element.text) + ' looks like placeholder copy', area })
    if (element.overflow) checks.Overflow.push({ title: quote(element.text) + ' does not fit its box', area })
  }
  for (const element of noAlt.elements)
    checks['Alt text'].push({ title: 'Image has no alt text', area: element.bounds })
  if (page.overflow)
    checks.Overflow.push({
      title: 'Page scrolls sideways',
      detail: `Content is ${page.documentSize[0] - page.viewport[0]} px wider than the frame`,
    })

  // Number the problems from the top of the page down.
  const top = (f) => f.area?.[1] ?? Infinity
  const problems = Object.values(checks)
    .flat()
    .sort((a, b) => (top(a) > top(b)) - (top(a) < top(b)))
  const passed = Object.keys(checks).filter((name) => !checks[name].length)
  return {
    message: problems.length
      ? `${problems.length} ${problems.length === 1 ? 'problem' : 'problems'}`
      : 'Ready to ship',
    findings: [...problems.slice(0, 60), ...passed.map((title) => ({ title, pass: true }))],
  }
}
