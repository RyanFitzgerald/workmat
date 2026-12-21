import parse from 'css-tree/parser'
import walk from 'css-tree/walker'
import { parse as parseHTML, type DefaultTreeAdapterTypes } from 'parse5'
import type { Scene } from './contract'

// Edit source ranges only. Serializing the parsed document would change unrelated
// markup and break literal patches against the original source.
export function linkColors(scene: Scene, colors: Record<string, string>) {
  const names = new Map<string, string[]>()
  for (const [key, value] of Object.entries(colors)) {
    const hex = value.toLowerCase()
    const keys = names.get(hex) || []
    keys.push(key)
    names.set(hex, keys)
  }
  const report = []
  for (const item of scene.items) {
    if (item.kind !== 'html' || !item.html) continue
    if (item.locked) {
      report.push({ id: item.id, locked: true })
      continue
    }
    const html = item.html
    const local = new Set(Array.from(html.matchAll(/--([\w-]+)\s*:/g), (m) => m[1]))
    const edits: { start: number; end: number; key: string }[] = []
    const review = new Set<string>()
    function match(digits: string, start: number) {
      if (!/^(?:[a-f\d]{3}|[a-f\d]{6})$/i.test(digits)) return
      const value = digits.toLowerCase()
      const hex = '#' + (value.length === 3 ? value.replace(/./g, '$&$&') : value)
      const keys = names.get(hex)
      if (!keys) return
      if (keys.length !== 1 || local.has(keys[0])) {
        review.add(hex)
        return
      }
      edits.push({ start, end: start + digits.length + 1, key: keys[0] })
    }
    function scan(css: string, offset: number, context: string) {
      const tree = parse(css, { context, positions: true })
      walk(tree, function (node) {
        if (
          node.type !== 'Hash' ||
          !node.loc ||
          !this.declaration ||
          this.declaration.property.startsWith('--')
        )
          return
        match(node.value, offset + node.loc.start.offset)
      })
    }
    const pending: DefaultTreeAdapterTypes.Node[] = [parseHTML(html, { sourceCodeLocationInfo: true })]
    while (pending.length) {
      const node = pending.pop()!
      if ('childNodes' in node) for (const child of node.childNodes) pending.push(child)
      if (!('tagName' in node)) continue
      const loc = node.sourceCodeLocation
      if (node.tagName === 'style' && loc?.startTag && loc.endTag) {
        const start = loc.startTag.endOffset
        scan(html.slice(start, loc.endTag.startOffset), start, 'stylesheet')
      }
      for (const { name, value } of node.attrs) {
        const attr = loc?.attrs?.[name]
        if (!attr || !value) continue
        const style = name === 'style'
        if (
          !style &&
          !(
            node.namespaceURI === 'http://www.w3.org/2000/svg' &&
            ['fill', 'stroke', 'stop-color'].includes(name) &&
            value.startsWith('#')
          )
        )
          continue
        const raw = html.slice(attr.startOffset, attr.endOffset)
        const prefix = raw.match(/^[\w-]+\s*=\s*["']?/)?.[0]
        // Skip decoded entities and normalized newlines. Their offsets differ.
        if (!prefix || !raw.startsWith(value, prefix.length)) continue
        const offset = attr.startOffset + prefix.length
        if (style) scan(value, offset, 'declarationList')
        else match(value.slice(1), offset)
      }
    }
    let pos = 0
    const parts = []
    for (const { start, end, key } of edits.sort((a, b) => a.start - b.start)) {
      // HTML error recovery can clone an element with the same source range.
      if (start < pos) continue
      parts.push(html.slice(pos, start), 'var(--' + key + ')')
      pos = end
    }
    if (parts.length) item.html = parts.join('') + html.slice(pos)
    report.push({ id: item.id, linked: parts.length / 2, review: [...review] })
  }
  return report
}
