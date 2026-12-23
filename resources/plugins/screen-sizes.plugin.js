/* workmat-plugin/1
{
  "id": "screen-sizes",
  "name": "Screen sizes",
  "description": "Copies a page at common widths",
  "icon": "arrows-out-simple",
  "access": ["read", "write"],
  "actions": {
    "make_sizes": {
      "title": "Make sizes",
      "description": "Adds copies of an HTML frame at each width, in a row below the canvas content.",
      "input": {
        "widths": { "type": "string", "title": "Widths in px", "default": "390, 768, 1024, 1440" },
        "replace": { "type": "boolean", "title": "Update existing copies", "default": false }
      }
    }
  }
}
*/
export async function make_sizes({ frame, input, workmat }) {
  if (frame.kind !== 'html') throw Error('Select an HTML page.')
  const widths = [...new Set(input.widths.split(/[\s,]+/).filter(Boolean).map(Number))]
  if (!widths.length || widths.length > 12 || widths.some((w) => !Number.isInteger(w) || w < 200 || w > 4000))
    throw Error('Enter up to 12 whole numbers from 200 to 4000, such as 390, 768.')

  const items = []
  let cursor
  do {
    const page = await workmat.scene_read({ cursor, limit: 1000 })
    items.push(...page.items)
    cursor = page.cursor
  } while (cursor)

  const height = frame.viewport[1]
  let x = frame.world[0]
  const y = Math.max(...items.map((i) => i.world[1] + i.world[3])) + 120
  const operations = []
  let added = 0
  for (const width of widths) {
    const id = `${frame.id.slice(0, 80)}-${width}px`
    const page = { html: frame.html, scheme: frame.scheme }
    if (items.some((i) => i.id === id)) {
      if (input.replace) operations.push({ op: 'update', id, ...page })
      continue
    }
    const name = `${(frame.name || frame.id).slice(0, 160)} · ${width} px`
    operations.push({ op: 'create', kind: 'html', id, name, rect: [x, y, width, height], ...page })
    x += width + 80
    added++
  }
  if (!operations.length) return { message: 'These sizes are already on the canvas' }
  await workmat.scene_apply({ operations, summary: 'Make screen sizes' })
  const updated = operations.length - added
  return {
    message: [added && `Added ${added}`, updated && `Updated ${updated}`].filter(Boolean).join(', ') + ' sizes',
  }
}
