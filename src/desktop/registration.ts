import { lstatSync, readFileSync, rmSync } from 'node:fs'
import { join, isAbsolute } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { parse as parseToml } from 'smol-toml'
import { applyEdits, modify, parse, type ParseError } from 'jsonc-parser/lib/esm/main'
import { atomic, hash } from '../core/files'
import { check } from '../core/contract'
import { clients, type ClientId } from '../core/clients'
import type { Runtime } from './launcher'

export type Command = { command: string; args: string[]; env: Record<string, string> }
export function configPaths(rt: Runtime): Record<ClientId, string> {
  const env = rt.isolated ? {} : process.env
  const folder = (path: string | undefined, fallback: string) =>
    path && isAbsolute(path) ? path : join(rt.home, fallback)
  return {
    claude:
      env.CLAUDE_CONFIG_DIR && isAbsolute(env.CLAUDE_CONFIG_DIR)
        ? join(env.CLAUDE_CONFIG_DIR, '.claude.json')
        : join(rt.home, '.claude.json'),
    codex: join(folder(env.CODEX_HOME, '.codex'), 'config.toml'),
    cursor: join(rt.home, '.cursor', 'mcp.json'),
    vscode: join(rt.appData, 'Code', 'User', 'mcp.json'),
    antigravity: join(rt.home, '.gemini', 'config', 'mcp_config.json'),
  }
}

const start = '# Begin Workmat MCP'
const end = '# End Workmat MCP'
function data(kind: ClientId, text: string) {
  try {
    if (kind === 'codex') return parseToml(text) as Record<string, any>
    const errors: ParseError[] = []
    const doc = parse(text, errors, { allowTrailingComma: true, disallowComments: false })
    if (!errors.length && doc && typeof doc === 'object' && !Array.isArray(doc))
      return doc as Record<string, any>
  } catch {}
  throw Error('Cannot read the ' + clients[kind] + ' settings. Check the file syntax and try again.')
}
function changeToml(text: string, next: Command | undefined, replace: boolean, eol: string) {
  let block = ''
  if (next)
    block = [
      start,
      '[mcp_servers.workmat]',
      'command = ' + JSON.stringify(next.command),
      'args = ' + JSON.stringify(next.args),
      'env = { WORKMAT_CONNECTION = ' + JSON.stringify(next.env.WORKMAT_CONNECTION) + ' }',
      end,
      '',
    ].join(eol)
  if (!replace) return text + (text && !text.endsWith('\n') ? eol : '') + block
  const first = text.indexOf(start)
  const last = text.indexOf(end, first)
  check(
    first >= 0 && last > first && first === text.lastIndexOf(start) && last === text.lastIndexOf(end),
    'The Codex entry has changed. Check the Workmat block in config.toml.',
  )
  return text.slice(0, first) + block + text.slice(last + end.length).replace(/^\r?\n/, '')
}
function read(path: string) {
  const st = lstatSync(path, { throwIfNoEntry: false })
  if (!st) return
  check(st.isFile() && st.size <= 32_000_000, 'Choose a regular client settings file under 32 MB.')
  return readFileSync(path, 'utf8')
}
// Edit only our own entry. Verify the resulting document before replacing the file.
// A saved fingerprint prevents rotation or removal from touching user-edited entries.
export function registration(kind: ClientId, path: string, next?: Command, prior?: string) {
  const before = read(path)
  const bom = before?.startsWith('\uFEFF') ? '\uFEFF' : ''
  const text = before?.slice(bom.length) ?? (kind === 'codex' ? '' : '{}')
  const root = kind === 'codex' ? 'mcp_servers' : kind === 'vscode' ? 'servers' : 'mcpServers'
  const parsed = data(kind, text)
  const group = parsed[root]
  check(
    group === undefined || (group && typeof group === 'object' && !Array.isArray(group)),
    'Invalid server settings.',
  )
  const current = group?.workmat
  const fingerprint = (entry: unknown) =>
    hash(
      JSON.stringify(entry, (_key, value) =>
        value && typeof value === 'object' && !Array.isArray(value)
          ? Object.fromEntries(
              Object.keys(value)
                .sort()
                .map((key) => [key, value[key]]),
            )
          : value,
      ),
    )
  if (current === undefined && !next) return { digest: undefined, apply: () => () => {} }
  if (current !== undefined) {
    check(
      prior && prior === fingerprint(current),
      clients[kind] + ' already has a different Workmat entry. Its settings were left unchanged.',
    )
  }
  const value = next && (kind === 'vscode' || kind === 'claude' ? { type: 'stdio', ...next } : next)
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const edited =
    kind === 'codex'
      ? changeToml(text, next, current !== undefined, eol)
      : applyEdits(
          text,
          modify(text, [root, 'workmat'], value, {
            formattingOptions: { insertSpaces: true, tabSize: 2, eol },
          }),
        )
  const result = data(kind, edited)
  const expected = (parsed[root] ??= {})
  if (value) expected.workmat = value
  else delete expected.workmat
  if (kind === 'codex' && !Object.keys(expected).length && !result[root]) delete parsed[root]
  check(
    isDeepStrictEqual(result, parsed, { skipPrototype: true }),
    'Could not preserve the other client settings. No changes were made.',
  )
  const after = bom + edited
  return {
    digest: value ? fingerprint(result[root].workmat) : undefined,
    apply: () => {
      check(read(path) === before, 'The client settings changed. Try again.')
      atomic(path, Buffer.from(after))
      return () => {
        if (read(path) !== after) return
        if (before === undefined) rmSync(path, { force: true })
        else atomic(path, Buffer.from(before))
      }
    },
  }
}
