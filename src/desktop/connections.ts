import { homedir, userInfo } from 'node:os'
import { realpathSync } from 'node:fs'
import { sep } from 'node:path'
import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { check, rights } from '../core/contract'
import { clients, type ClientId } from '../core/clients'
import { hash } from '../core/files'
import { installLauncher, launcherPath, onPath, type Runtime } from './launcher'
import { configPaths, registration, type Command } from './registration'
import { permissions, type Credential, type Workspace } from './workspace'

export type Vault = Pick<
  Electron.SafeStorage,
  'isAsyncEncryptionAvailable' | 'encryptStringAsync' | 'decryptStringAsync'
>
// Keychain access from a client with a synthetic HOME can trigger a macOS
// login-keychain creation dialog. Never initialize protected storage in that case.
export function checkKeychainHome(home: string, account: string) {
  check(
    realpathSync(home) === realpathSync(account),
    'Open Workmat from your Applications folder before connecting this client. The client uses a different home folder.',
  )
}
function checkHome() {
  if (process.platform === 'darwin') checkKeychainHome(homedir(), userInfo().homedir)
}
const setup = z.object({
  kind: z.enum(['manual', 'token', ...(Object.keys(clients) as ClientId[])]),
  label: z.string().trim().min(1).max(89),
  rights: z.array(z.enum(rights as [string, ...string[]])).min(1),
  projects: z.array(z.string().min(1)).nullable(),
  systems: z.array(z.string().min(1)).nullable(),
})
export function connectionSettings(ws: Workspace, rt: Runtime) {
  const shorter = (p: string) =>
    p.startsWith(rt.appData + sep)
      ? (process.platform === 'win32' ? '%APPDATA%' : '~/Library/Application Support') +
        p.slice(rt.appData.length)
      : p.startsWith(rt.home + sep)
        ? (process.platform === 'win32' ? '%USERPROFILE%' : '~') + p.slice(rt.home.length)
        : p
  const destinations = configPaths(rt)
  for (const key of Object.keys(clients) as ClientId[]) destinations[key] = shorter(destinations[key])
  return {
    clients: ws.conf.clients.map((c) => ({
      ...permissions(c),
      connection: c.connection ?? { kind: 'token' },
    })),
    destinations,
    cli: {
      onPath: onPath(ws, rt),
      command: launcherPath(ws, rt),
      display: shorter(launcherPath(ws, rt)),
      args: ['mcp', '--stdio'],
      installed: !!ws.conf.launcher,
    },
  }
}
function protectedEntry(ws: Workspace, handle: string) {
  check(/^[a-f0-9]{64}$/.test(handle), 'Invalid connection reference.')
  const item = ws.conf.clients.find((c) => c.handle === hash(handle))
  check(item?.sealed, 'This connection has expired. Reconnect in Workmat settings.')
  return item.sealed
}
export async function unlock(ws: Workspace, vault: Vault, handle: string) {
  const sealed = protectedEntry(ws, handle)
  checkHome()
  const { result } = await vault.decryptStringAsync(Buffer.from(sealed, 'base64'))
  check(ws.auth(result), 'The connection is no longer valid.')
  return result
}
export function manualConfiguration(ws: Workspace, rt: Runtime, env: Record<string, string>) {
  const secret = env.WORKMAT_CONNECTION
  if (secret) protectedEntry(ws, secret)
  else check(ws.auth(env.WORKMAT_TOKEN), 'This connection has been revoked.')
  const { command, args } = connectionSettings(ws, rt).cli
  return {
    mcpServers: {
      workmat: {
        command,
        args,
        env: secret ? { WORKMAT_CONNECTION: secret } : { WORKMAT_TOKEN: env.WORKMAT_TOKEN },
      },
    },
  }
}
function managed(c: Credential) {
  const kind = c.connection?.kind
  return kind && kind !== 'manual' && kind !== 'token' ? kind : undefined
}
export async function issue(ws: Workspace, rt: Runtime, vault: Vault, form: unknown, rotateId?: string) {
  const prior = rotateId ? ws.conf.clients.find((c) => c.id === rotateId) : undefined
  check(!rotateId || prior, 'This connection has expired.')
  const request = setup.parse(
    prior ? { ...permissions(prior), kind: prior.connection?.kind ?? 'token' } : form,
  )
  const { kind } = request
  const { token, credential } = ws.prepare(request, prior?.id)
  const dest = configPaths(rt)
  const path = kind === 'token' || kind === 'manual' ? undefined : dest[kind]
  check(
    !prior?.connection?.path || prior.connection.path === path,
    'The client profile changed. Revoke this connection and connect again.',
  )
  credential.connection = { kind, path }
  let env: Record<string, string>
  if (kind === 'token') env = { WORKMAT_TOKEN: token }
  else {
    checkHome()
    check(await vault.isAsyncEncryptionAvailable(), 'Unlock protected storage and try again.')
    const handle = randomBytes(32).toString('hex')
    credential.handle = hash(handle)
    credential.sealed = (await vault.encryptStringAsync(token)).toString('base64')
    env = { WORKMAT_CONNECTION: handle }
  }
  // No await between verifying the grant and committing both files.
  check(!prior || ws.conf.clients.includes(prior), 'This connection has changed. Try again.')
  const id = managed(credential)
  if (id)
    check(
      !ws.conf.clients.some((c) => c !== prior && managed(c) === id),
      'Workmat already has a connection for this client. Rotate its key or revoke it first.',
    )
  const command: Command = { command: launcherPath(ws, rt), args: ['mcp', '--stdio'], env }
  const patch = id && path ? registration(id, path, command, prior?.entry) : undefined
  credential.entry = patch?.digest
  installLauncher(ws, rt)
  const undo = patch?.apply()
  try {
    ws.save({
      clients: prior
        ? ws.conf.clients.map((c) => (c === prior ? credential : c))
        : [...ws.conf.clients, credential],
    })
  } catch (e) {
    undo?.()
    throw e
  }
  return id ? { client: clients[id] } : { config: manualConfiguration(ws, rt, env) }
}
export function revoke(ws: Workspace, rt: Runtime, id: string) {
  const c = ws.conf.clients.find((c) => c.id === id)
  check(c, 'Unknown connection.')
  // An edited, missing or read-only client file must never block revocation.
  ws.save({ clients: ws.conf.clients.filter((v) => v !== c) })
  const kind = managed(c)
  if (kind) {
    try {
      const path = configPaths(rt)[kind]
      check(path === c.connection?.path, 'Client profile has moved.')
      registration(kind, path, undefined, c.entry).apply()
    } catch {
      return (
        'Access revoked. Remove the Workmat entry from ' +
        clients[kind] +
        ' manually. Its settings changed or could not be updated.'
      )
    }
  }
}
