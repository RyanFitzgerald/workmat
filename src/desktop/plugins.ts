import { BrowserWindow, session } from 'electron'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { check, failure, Problem } from '../core/contract'
import { pluginTools } from '../core/plugins'
import type { Runner } from '../core/service'
import { restrict } from './preview'

// Runs first in the worker, then loads the plugin. Nothing here is a security boundary: the
// service checks each command, and the session and policy below block the network.
const host = `
const logs = [], waiting = new Map()
let last = 0
for (const level of ['log', 'info', 'warn', 'error']) console[level] = (...values) => {
  if (logs.length < 100) logs.push(values.map((v) => {
    try { return typeof v === 'string' ? v : JSON.stringify(v) ?? String(v) } catch { return String(v) }
  }).join(' ').slice(0, 1000))
}
const call = (tool, args = {}) => new Promise((done, fail) => {
  waiting.set(++last, { done, fail })
  postMessage({ id: last, tool, args })
})
const workmat = Object.fromEntries(${JSON.stringify(pluginTools)}.map((tool) => [tool, (args) => call(tool, args)]))
workmat.pixels = async (args) => {
  const { png } = await call('render', args)
  const image = await createImageBitmap(new Blob([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))]))
  const context = new OffscreenCanvas(image.width, image.height).getContext('2d')
  // The canvas shows a page without a background on white.
  context.fillStyle = '#fff'
  context.fillRect(0, 0, image.width, image.height)
  context.drawImage(image, 0, 0)
  return context.getImageData(0, 0, image.width, image.height)
}
onmessage = async ({ data }) => {
  if (data.id) {
    const reply = waiting.get(data.id)
    waiting.delete(data.id)
    if (data.error) reply.fail(Object.assign(Error(data.error.message), { code: data.error.code }))
    else reply.done(data.data)
    return
  }
  try {
    const plugin = await import('/plugin.js')
    if (typeof plugin[data.action] !== 'function') throw Error('Export a function named ' + data.action)
    postMessage({ result: await plugin[data.action]({ ...data, workmat }), logs })
  } catch (e) {
    postMessage({ error: { message: String(e?.message ?? e), stack: String(e?.stack ?? '') }, logs })
  }
}`
const csp = "default-src 'none'; script-src 'self'; base-uri 'none'; form-action 'none'; worker-src "

// Each run gets a new process and origin, so runs share nothing and a stuck one can be stopped.
// The time limit is shorter than the usual 60 second MCP timeout, so an agent gets the reason.
export function pluginRunner(timeout = 45000): Runner {
  const ses = session.fromPartition('plugins')
  const sources = new Map<string, string>()
  ses.setPermissionRequestHandler((_w, _p, cb) => cb(false))
  ses.setPermissionCheckHandler(() => false)
  ses.on('will-download', (e) => e.preventDefault())
  ses.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !d.url.startsWith('wmapp://') }))
  ses.protocol.handle('wmapp', (req) => {
    const { hostname, pathname } = new URL(req.url)
    const source = sources.get(hostname)
    const body = { '/': '<!doctype html>', '/worker.js': host, '/plugin.js': source }[pathname]
    if (source === undefined || body === undefined) return new Response(null, { status: 404 })
    return new Response(body, {
      headers: {
        'Content-Type': (pathname === '/' ? 'text/html' : 'text/javascript') + ';charset=utf-8',
        'Content-Security-Policy': csp + (pathname === '/' ? "'self'" : "'none'"),
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      },
    })
  })
  return async (source, payload, tool) => {
    check(sources.size < 4, 'Too many plugins are running. Try again in a moment.', 'BUSY')
    const name = randomBytes(16).toString('hex')
    sources.set(name, source)
    const win = new BrowserWindow({
      show: false,
      skipTaskbar: true,
      webPreferences: {
        session: ses,
        preload: join(__dirname, 'plugin-preload.cjs'),
        backgroundThrottling: false,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        disableDialogs: true,
      },
    })
    const wc = win.webContents
    restrict(wc)
    let timer: NodeJS.Timeout | undefined
    try {
      return await new Promise((done, fail) => {
        const stop = (message: string) => fail(new Problem('PLUGIN_ERROR', message))
        timer = setTimeout(() => stop('The plugin took longer than ' + timeout / 1000 + ' seconds'), timeout)
        wc.once('render-process-gone', () => stop('The plugin stopped unexpectedly'))
        win.once('closed', () => stop('The plugin was stopped'))
        wc.ipc.handle('start', () => payload)
        wc.ipc.handle('tool', async (_e, command, args) => {
          try {
            return { data: await tool(String(command), args) }
          } catch (e) {
            return { error: failure(e) }
          }
        })
        wc.ipc.once('done', (_e, out) => {
          if (!out?.error)
            return done({ result: out?.result, logs: Array.isArray(out?.logs) ? out.logs : [] })
          const line = /\/plugin\.js:(\d+)/.exec(String(out.error.stack))?.[1]
          stop(String(out.error.message).slice(0, 600) + (line ? ' (line ' + line + ')' : ''))
        })
        win.loadURL('wmapp://' + name + '/').catch((e) => stop(e.message))
      })
    } finally {
      clearTimeout(timer)
      sources.delete(name)
      if (!win.isDestroyed()) {
        // A stuck script ignores a normal close.
        wc.forcefullyCrashRenderer()
        win.destroy()
      }
    }
  }
}
