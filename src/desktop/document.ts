import { randomBytes } from 'node:crypto'
import { createReadStream, statSync } from 'node:fs'
import { Readable } from 'node:stream'
import { parse, serialize } from 'parse5'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Session } from 'electron'
import { type Item, type Scene } from '../core/contract'
import { isRecord } from '../core/components'
import { check } from '../core/contract'
import { itemStyle, mediaStyle } from '../core/geometry'
import { Store, refs } from '../core/store'
import { media, hash } from '../core/files'
import { starterFiles } from '../core/starter'
import type { System } from '../core/systems'

const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')
const random = () => randomBytes(16).toString('hex')
export const viewport = (i: Item) => i.viewport || [Math.ceil(i.rect[2]), Math.ceil(i.rect[3])]
type Resource = { type: string; load: () => Buffer; path?: string }
export type DocumentData = {
  url: string
  html: string
  files: Map<string, Resource>
  csp: string
  warnings: string[]
  key: string
}
const styleText = (style: object) =>
  Object.entries(style)
    .map(([k, v]) => k.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()) + ':' + v)
    .join(';')
// Seeking needs byte ranges. Stream them so a long video never loads whole.
export function ranged(path: string, type: string, range: string | null, headers: Record<string, string>) {
  const size = statSync(path).size
  const [, a, b] = range?.match(/^bytes=(\d*)-(\d*)$/) || []
  const start = a ? Number(a) : b ? Math.max(0, size - Number(b)) : 0
  const end = a && b ? Math.min(Number(b), size - 1) : size - 1
  const all = { ...headers, 'Content-Type': type, 'Accept-Ranges': 'bytes' }
  if (start > end)
    return new Response(null, { status: 416, headers: { ...all, 'Content-Range': 'bytes */' + size } })
  const partial = !!(a || b)
  return new Response(Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream, {
    status: partial ? 206 : 200,
    headers: {
      ...all,
      'Content-Length': String(end - start + 1),
      ...(partial && { 'Content-Range': `bytes ${start}-${end}/${size}` }),
    },
  })
}
function clean(html: string, warnings: string[]) {
  const doc: any = parse(html)
  const walk = (node: any) => {
    if (!node.childNodes) return
    node.childNodes = node.childNodes.filter((c: any) => {
      if (
        [
          'script',
          'iframe',
          'object',
          'embed',
          'base',
          'frame',
          'frameset',
          'portal',
          'applet',
          'foreignObject',
        ].includes(c.tagName) ||
        (c.tagName === 'meta' && c.attrs.some((a: any) => a.name === 'http-equiv'))
      ) {
        warnings.push('Blocked ' + c.tagName)
        return false
      }
      if (c.attrs)
        c.attrs = c.attrs.filter(({ name, value }: any) => {
          if (/^on|^nonce$|^is$|^ping$|^action$|^formaction$|^download$|^target$/i.test(name)) return false
          if (
            /^(href|src|srcset|poster)$/i.test(name) &&
            /^(?:https?:|file:|\/\/|javascript:)/i.test(value.trim())
          ) {
            warnings.push('Blocked external resource')
            return false
          }
          if (c.tagName === 'a' && name === 'href' && !value.startsWith('#')) return false
          return true
        })
      walk(c)
      if (c.content) walk(c.content)
      return true
    })
  }
  walk(doc)
  return serialize(doc)
}
export function componentHTML(sys: System, key: string, props: unknown) {
  check(sys.manifest.components?.exports.includes(key), 'Unknown component')
  check(isRecord(props), 'Invalid component properties')
  const data = JSON.stringify(props)
  check(data.length <= 1_000_000, 'Component properties are too large')
  // Encode colons so the document's asset URL substitution leaves literal labels intact.
  const attribute = data
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll("'", '&#39;')
    .replace(/wm-(asset|system):/g, 'wm-$1&#58;')
  return `<div data-wm-component="${key}" data-wm-props='${attribute}'></div>`
}

function componentLoader(sys: System, allowed: boolean) {
  const names: string[] = sys.manifest.components?.exports || []
  // Only validated dotted identifiers enter this generated module.
  const api = allowed ? names.map((key) => JSON.stringify(key) + ':()=>' + key).join(',') : ''
  const props = JSON.stringify(sys.manifest.components?.props || {}).replaceAll('<', '\\u003c')
  return `(()=>{
 const api={${api}},schemas=${props}
 for(const slot of document.querySelectorAll('[data-wm-component]')){
 const key=slot.dataset.wmComponent
 try{
  if(!Object.hasOwn(api,key))throw Error('Enable live previews in Design systems → Components')
  const args=JSON.parse(slot.dataset.wmProps||'{}'),schema=schemas[key]
  if(!args||Array.isArray(args)||typeof args!=='object')throw Error('Invalid props')
  for(const k of schema.required||[])if(!Object.hasOwn(args,k))throw Error('Missing property '+k)
  for(const [k,v] of Object.entries(args)){
   const field=schema.properties?.[k]
   const type=Array.isArray(v)?'array':v===null?'null':typeof v
   const validType=!field?.type||field.type===type||(field.type==='integer'&&Number.isInteger(v))
   if(['__proto__','constructor','prototype'].includes(k)||(!field&&schema.additionalProperties===false))throw Error('Unknown property '+k)
   if(!validType)throw Error(k+' must be a '+field.type)
   if(field?.enum&&!field.enum.includes(v))throw Error(k+' must be one of '+field.enum.join(', '))
  }
  const el=api[key]()(args)
  if(slot.dataset.wmId)el.dataset.wmId=slot.dataset.wmId
  if(slot.dataset.roam)el.dataset.roam=slot.dataset.roam
  slot.replaceWith(el)
 }catch(e){slot.textContent=e.message+' · '+key;slot.dataset.wmError='1';slot.style.cssText='display:inline-block;background:#fff3cd;color:#523900;padding:8px;font:14px sans-serif'}
 }
})()`
}
const bridge = `(()=>{
 const tell=(type,data={})=>{if(parent!==window)parent.postMessage({workmat:type,...data},'*')}
 addEventListener('submit',e=>e.preventDefault(),true)
 addEventListener('scroll',()=>tell('scroll',{x:scrollX,y:scrollY}),{passive:true})
 addEventListener('keydown',e=>{
  if(e.key==='Escape'||(!e.target.closest('input,textarea,select,[contenteditable]')&&['h','c','v',' '].includes(e.key.toLowerCase()))){
   e.preventDefault();tell('key',{key:e.key.toLowerCase()})
  }
 },true)
 addEventListener('wheel',e=>{if(e.ctrlKey||e.metaKey){e.preventDefault();tell('zoom',{x:e.clientX,y:e.clientY,dy:e.deltaY})}},{passive:false})
 addEventListener('message',e=>{if(e.source===parent&&e.data?.workmat==='restore')scrollTo(e.data.x,e.data.y)})
 addEventListener('load',()=>tell('ready'))
})()`
export class Documents {
  docs = new Map<string, DocumentData>()
  constructor(
    public store: () => Store,
    public assets: string,
    public approved: (s: System) => boolean,
    public hosted: (family: string) => string | undefined,
    public hostedKeys: () => Record<string, string>,
  ) {}
  install(ses: Session, shell = false) {
    ses.setPermissionRequestHandler((_w, _p, cb) => cb(false))
    ses.setPermissionCheckHandler(() => false)
    ses.on('will-download', (e) => e.preventDefault())
    ses.webRequest.onBeforeRequest((d, cb) => {
      const ok =
        d.url.startsWith('wmframe://') ||
        (shell && d.url.startsWith('wmapp://shell/')) ||
        d.url.startsWith('data:')
      cb({ cancel: !ok })
    })
    ses.protocol.handle('wmframe', (req) => {
      const u = new URL(req.url),
        doc = this.docs.get(u.hostname)
      if (!doc) return new Response(null, { status: 404 })
      const headers = {
        'Content-Security-Policy': doc.csp,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Access-Control-Allow-Origin': '*',
      }
      if (u.pathname === '/')
        return new Response(doc.html, { headers: { ...headers, 'Content-Type': 'text/html;charset=utf-8' } })
      const resource = doc.files.get(u.pathname.slice(1))
      if (!resource) return new Response(null, { status: 404 })
      if (resource.path) return ranged(resource.path, resource.type, req.headers.get('range'), headers)
      return new Response(new Uint8Array(resource.load()), {
        headers: { ...headers, 'Content-Type': resource.type },
      })
    })
  }
  create(key: string, s: Scene, i: Item, sample = false): DocumentData {
    const db = this.store(),
      files = new Map<string, Resource>(),
      warnings: string[] = []
    const nonce = random(),
      host = random()
    const sys = s.system ? db.system(s.system.id, s.system.version, s.system.digest) : null
    const bundle = sys?.manifest.components
    const approved = sys && bundle ? this.approved(sys) : false
    let head = `<meta name="color-scheme" content="${i.scheme || 'light'}"><style>html{scrollbar-width:none;overscroll-behavior:contain}::-webkit-scrollbar{display:none}</style>`
    // The gallery has no canvas shortcuts. Native controls must receive Space and Escape.
    let scripts = sample ? '' : `<script nonce="${nonce}">${bridge}</script>`
    if (sys) {
      for (const [path, h] of Object.entries(sys.files)) {
        const load = () => db.blobs.get(h)
        if (path.endsWith('.woff2')) files.set(path, { type: 'font/woff2', load })
        if (sys.manifest.assets.some((a: any) => a.file === path))
          files.set(path, { type: media(load()), load })
      }
      let css = db.blobs.get(sys.files['tokens.css']).toString()
      for (const f of sys.manifest.fonts)
        if (f.hostedFamily) {
          const h = this.hosted(f.hostedFamily)
          if (h && db.blobs.has(h)) {
            files.set(h, { type: 'font/woff2', load: () => db.blobs.get(h) })
            css +=
              '@font-face{font-family:"' + f.family + '";font-weight:' + f.weight + ';src:url(' + h + ')}'
          } else warnings.push('Unavailable hosted font: ' + f.family)
        }
      files.set('tokens.css', { type: 'text/css', load: () => Buffer.from(css) })
      head += '<link rel="stylesheet" href="/tokens.css">'
      if (bundle && approved) {
        // Run our own bytes for built-ins, even if the local blob has changed.
        const starter = starterFiles(sys)
        files.set(bundle.stylesheet, {
          type: 'text/css',
          load: () =>
            starter ? Buffer.from(starter['components.css']) : db.blobs.get(sys.files[bundle.stylesheet]),
        })
        files.set(bundle.script, {
          type: 'application/javascript',
          load: () =>
            starter ? Buffer.from(starter['components.js']) : db.blobs.get(sys.files[bundle.script]),
        })
        head += `<link rel="stylesheet" href="/${bundle.stylesheet}">`
        scripts += `<script nonce="${nonce}" src="/${bundle.script}"></script>`
      } else if (bundle && i.html?.includes('data-wm-component')) warnings.push('Component bundle blocked')
      scripts += `<script nonce="${nonce}">${componentLoader(sys, approved)}</script>`
    }
    if (sample) {
      scripts += `<script nonce="${nonce}">new ResizeObserver(([entry])=>{
        parent.postMessage({workmat:'sampleSize',height:entry.contentRect.height},'*')
      }).observe(document.body.firstElementChild)</script>`
    }
    for (const h of refs({ items: [i] })) {
      const asset = db.asset(key, h)
      if (asset.mime.startsWith('image/') || asset.mime === 'font/woff2')
        files.set(h, { type: asset.mime, load: () => db.blobs.get(h) })
      if (i.kind === 'video' && asset.mime.startsWith('video/'))
        files.set(h, { type: asset.mime, load: () => db.blobs.get(h), path: db.blobs.file(h) })
    }
    let markup = i.html || ''
    const demo = exampleCode.trusted[hash(markup)]
    if (demo === 'orbit' || (demo === 'roam' && approved)) {
      const call = demo === 'orbit' ? 'wireOrbit' : 'wireRoam'
      scripts +=
        '<script nonce="' +
        nonce +
        '">(()=>{' +
        exampleCode.script +
        ';' +
        call +
        '(document.querySelector(".frame"))})()</script>'
    }
    const [w, h] = viewport(i)
    if (i.kind === 'text') {
      const st = itemStyle(i)
      const file = i.style?.fontAsset || 'default.woff2'
      if (!i.style?.fontAsset)
        files.set(file, { type: 'font/woff2', load: () => readFileSync(join(this.assets, 'inter.woff2')) })
      const font = i.style?.fontAsset ? 'wmfont' : 'Inter'
      markup = `<style>@font-face{font-family:${font};font-weight:100 900;src:url(/${file})}body{margin:0;font-family:${st.fontFamily.replace(/[^\w ,.-]/g, '')};font-size:${st.fontSize}px;line-height:${st.lineHeight};font-weight:${st.fontWeight};white-space:${st.whiteSpace};overflow-wrap:anywhere;letter-spacing:${st.letterSpacing}px;text-align:${st.textAlign};color:${st.color}}</style><body>${esc(i.text || '')}</body>`
    }
    if (i.kind === 'image') {
      markup = `<body style="margin:0;overflow:hidden"><img style="${styleText(mediaStyle(i, w, h))}" src="/${i.assetId}" alt="${esc(i.alt || '')}"></body>`
    }
    if (i.kind === 'video')
      markup = `<body style="margin:0;overflow:hidden"><video muted preload="auto" style="${styleText(mediaStyle(i, w, h))}" src="/${i.assetId}"></video></body>`
    markup = clean(markup.replaceAll('wm-system:', '/').replaceAll('wm-asset:', '/'), warnings)
    const html = markup
      .replace(/<head(?:\s[^>]*)?>/i, (tag) => tag + head)
      .replace('</body>', () => scripts + '</body>')
    const csp = `default-src 'none'; base-uri 'none'; form-action 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline' wmframe://${host}; img-src data: wmframe://${host}; font-src data: wmframe://${host}; media-src ${i.kind === 'video' ? 'wmframe://' + host : "'none'"}; frame-src 'none'; connect-src 'none'; object-src 'none'`
    const doc = {
      url: 'wmframe://' + host + '/',
      html,
      files,
      csp,
      warnings,
      key: hash(JSON.stringify([i, s.system, approved, process.versions.chrome])),
    }
    this.docs.set(host, doc)
    return doc
  }
  drop(url: string) {
    this.docs.delete(new URL(url).hostname)
  }
}

const exampleCode = JSON.parse(readFileSync(join(__dirname, 'example-behavior.json'), 'utf8'))
