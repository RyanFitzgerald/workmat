import { spawn } from 'node:child_process'
import { lstatSync, statSync, chmodSync, mkdirSync } from 'node:fs'
import { createConnection } from 'node:net'
import { join, resolve } from 'node:path'
import { hash } from '../core/files'
import { check } from '../core/contract'

export function endpoint(profile: string) {
  const suffix = 'workmat-' + hash(profile).slice(0, 20)
  if (process.platform === 'win32') return '\\\\.\\pipe\\' + suffix
  return join('/tmp', suffix, 'agent.sock')
}
export function ensureSocketDirectory(path: string) {
  const dir = join(path, '..')
  mkdirSync(dir, { mode: 0o700, recursive: true })
  const st = lstatSync(dir)
  check(st.isDirectory() && st.uid === process.getuid!(), 'Unsafe socket directory')
  chmodSync(dir, 0o700)
}
// Workmat keeps this file while it converts a library. A crash can leave an old one behind.
export const upgradeMarker = (profile: string) => join(profile, 'upgrading')
export function upgrading(profile: string) {
  try {
    return Date.now() - statSync(upgradeMarker(profile)).mtimeMs < 10 * 60000
  } catch {
    return false
  }
}
function startService(args: string[], failed: () => void) {
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  // Electron aborts in an agent's sandboxed shell. `open` reports an error there instead.
  const [command, params] =
    process.platform === 'darwin'
      ? ['/usr/bin/open', ['-g', '-n', '-a', resolve(process.execPath, '../../..'), '--args', ...args]]
      : [process.execPath, args]
  const child = spawn(command, [...params, '--service'], { stdio: 'ignore', detached: true, env })
  if (process.platform === 'darwin') child.on('exit', (code) => code && failed())
  child.on('error', failed)
  child.unref()
}
// Connects a client's stdio to the app. Must not need Electron: the launchers run this as plain Node.
export function relay(profile: string, launchArgs: string[], done: (n: number) => void) {
  const handle = process.env.WORKMAT_CONNECTION
  const credential = handle || process.env.WORKMAT_TOKEN
  delete process.env.WORKMAT_TOKEN
  delete process.env.WORKMAT_CONNECTION
  const fail = (message: string) => {
    console.error(message)
    done(1)
  }
  const blocked = () =>
    fail('This shell cannot reach Workmat. Use the connected Workmat tools or run outside the sandbox.')
  if (!credential || !/^[a-f0-9]{64}$/.test(credential))
    return fail('Missing Workmat connection. Check Settings → Agent access.')
  if (process.platform !== 'win32') {
    try {
      ensureSocketDirectory(endpoint(profile))
    } catch (e: any) {
      return e.code === 'EPERM' ? blocked() : fail(e.message)
    }
  }
  let attempts = 0
  const connect = () => {
    const socket = createConnection(endpoint(profile))
    let connected = false
    let denied = false
    socket.once('connect', () => {
      connected = true
      socket.write((handle ? 'ref:' : '') + credential + '\n')
      process.stdin.pipe(socket).pipe(process.stdout, { end: false })
      process.stdin.on('end', () => socket.end())
    })
    socket.on('error', (e: NodeJS.ErrnoException) => {
      denied = process.platform !== 'win32' && e.code === 'EPERM'
    })
    socket.once('close', () => {
      if (connected) return done(0)
      if (denied) return blocked()
      if (++attempts === 1) startService(launchArgs, blocked)
      // The full wait starts again once the conversion ends.
      if (upgrading(profile)) attempts = 1
      if (attempts > 120) return fail('Workmat service unavailable')
      setTimeout(connect, 100)
    })
  }
  connect()
}
