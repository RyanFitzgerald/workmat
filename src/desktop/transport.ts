import { Server, createMcpHandler } from '@modelcontextprotocol/server'
import { serveStdio, StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import { toNodeHandler } from '@modelcontextprotocol/node'
import { createServer, type Socket } from 'node:net'
import { createServer as httpServer } from 'node:http'
import { rmSync } from 'node:fs'
import { version } from '../../package.json'
import { check, failure, type Tool, type Grant } from '../core/contract'
import { Service, toolsFor } from '../core/service'
import { endpoint, ensureSocketDirectory } from './relay'

// Clients can show this to an agent that does not have the Workmat skill.
const instructions =
  'Workmat is a local canvas where the user reviews visual work. Before you change a project, check for open comments and answered questions. workmat_info and scene_read list them. Tell the user once about a question that is waiting for them. Make design decisions yourself. See question_ask for the few cases where you may ask.'
export function server(service: Service, grant: () => Grant | undefined) {
  const server = new Server({ name: 'workmat', version }, { capabilities: { tools: {} }, instructions })
  server.setRequestHandler('tools/list', async () => ({ tools: toolsFor(grant()) as any }))
  server.setRequestHandler('tools/call', async (req, { mcpReq }) => {
    try {
      const g = grant()
      check(
        g,
        'Open Settings → Agent access in Workmat. Check the connection and restart the client.',
        'UNAUTHORIZED',
      )
      const response = await service.call(
        req.params.name as Tool,
        req.params.arguments || {},
        g,
        undefined,
        mcpReq.signal,
      )
      const result = { ...response }
      const content: any[] = []
      if (req.params.name === 'job_get' && result.result) result.result = { ...result.result }
      const capture = req.params.name === 'job_get' ? result.result : result
      for (const k of ['png', 'originalPng', 'currentPng']) {
        if (capture?.[k]) {
          content.push({ type: 'image', data: capture[k], mimeType: 'image/png' })
          capture[k] = true
        }
      }
      content.unshift({ type: 'text', text: JSON.stringify(result) })
      return { content, structuredContent: result }
    } catch (e) {
      return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify(failure(e)) }] }
    }
  })
  return server
}
type Auth = (token: string) => Grant | undefined
export function listen(
  profile: string,
  svc: Service,
  auth: Auth,
  activity: (n: number) => void,
  resolveReference: (handle: string) => Promise<string>,
) {
  const path = endpoint(profile)
  if (process.platform !== 'win32') {
    ensureSocketDirectory(path)
    rmSync(path, { force: true })
  }
  const sockets = new Set<Socket>()
  const listener = createServer((socket) => {
    sockets.add(socket)
    activity(sockets.size)
    socket.on('error', () => socket.destroy())
    socket.on('close', () => {
      sockets.delete(socket)
      activity(sockets.size)
    })
    let buffer = Buffer.alloc(0)
    socket.setTimeout(10000, () => socket.destroy())
    function hello(data: Buffer) {
      buffer = Buffer.concat([buffer, data])
      const end = buffer.indexOf(10)
      if (end < 0) {
        if (buffer.length > 512) socket.destroy()
        return
      }
      if (end > 512) return socket.destroy()
      const credential = buffer.toString('utf8', 0, end)
      socket.pause()
      socket.off('data', hello)
      if (buffer.length > end + 1) socket.unshift(buffer.subarray(end + 1))
      // Only the service touches the OS key store. Adapters never decrypt credentials.
      const resolved = credential.startsWith('ref:')
        ? resolveReference(credential.slice(4))
        : Promise.resolve(credential)
      resolved
        .then((token) => {
          if (socket.destroyed) return
          if (!auth(token)) return socket.destroy()
          socket.setTimeout(0)
          const api = serveStdio(() => server(svc, () => auth(token)), {
            legacy: 'serve',
            transport: new StdioServerTransport(socket, socket, { maxBufferSize: 91_000_000 }),
            onerror: () => socket.destroy(),
          })
          socket.once('close', () => void api.close().catch(() => {}))
          socket.resume()
        })
        .catch(() => socket.destroy())
    }
    socket.on('data', hello)
  })
  listener.listen(path)
  return () => {
    for (const socket of sockets) socket.destroy()
    listener.close()
  }
}
export function loopback(port: number, svc: Service, auth: Auth) {
  const handlers = new Map<string, ReturnType<typeof toNodeHandler>>()
  const listener = httpServer(async (req, res) => {
    const deny = (status: number) => {
      res.writeHead(status)
      res.end()
    }
    if (
      req.headers.host !== '127.0.0.1:' + port ||
      (req.headers.origin && req.headers.origin !== 'http://127.0.0.1:' + port)
    )
      return deny(403)
    const token = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1]
    if (!token || !auth(token)) return deny(401)
    if (req.method !== 'POST' || req.url !== '/mcp') return deny(405)
    try {
      let nodeHandler = handlers.get(token)
      if (!nodeHandler) {
        const handler = createMcpHandler(() => server(svc, () => auth(token)), {
          legacy: 'stateless',
          maxRequestBodySize: 91_000_000,
        })
        nodeHandler = toNodeHandler(handler, { maxRequestBodySize: 91_000_000 })
        if (handlers.size >= 64) handlers.delete(handlers.keys().next().value!)
        handlers.set(token, nodeHandler)
      }
      await nodeHandler(req, res)
    } catch {
      if (!res.headersSent) deny(500)
      else res.end()
    }
  })
  listener.listen(port, '127.0.0.1')
  return listener
}
