import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { appendFileSync, existsSync, lstatSync, readFileSync, chmodSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { atomic, hash, json } from '../core/files'
import { check } from '../core/contract'
import type { Workspace } from './workspace'

export type Runtime = {
  home: string
  appData: string
  isolated: boolean
  packaged: boolean
  executable: string
  source: string
  resources: string
}
const windows = process.platform === 'win32'
const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'"
export function launcherPath(ws: Workspace, runtime: Runtime) {
  return windows ? join(ws.profile, 'bin', 'workmat.exe') : join(runtime.home, '.local', 'bin', 'workmat')
}
export function installLauncher(ws: Workspace, runtime: Runtime) {
  const path = launcherPath(ws, runtime)
  const target = {
    command: runtime.executable,
    args: runtime.packaged ? [] : [runtime.source],
    profile: runtime.isolated ? ws.profile : '',
  }
  const file = windows
    ? readFileSync(
        join(
          runtime.packaged ? runtime.resources : join(runtime.source, 'test-results'),
          'bin',
          'workmat.exe',
        ),
      )
    : Buffer.from(
        [
          '#!/bin/sh',
          '# Workmat MCP launcher',
          // Electron aborts before any script runs when it cannot reach the display, as in an
          // agent's sandboxed shell. Answer anything but the app's own arguments here.
          "usage='Usage: workmat [mcp --stdio | workmat://LINK | FILE.workmat]'",
          ...(target.profile ? ['export WORKMAT_PROFILE=' + quote(target.profile)] : []),
          'case "$*" in',
          "  'mcp --stdio')",
          // The relay needs no display, so run it as Node. Only the app itself starts Electron.
          '    export ELECTRON_RUN_AS_NODE=1',
          '    exec ' +
            [target.command, join(runtime.source, 'dist', 'adapter.cjs'), ws.profile, ...target.args]
              .map(quote)
              .join(' ') +
            ' ;;',
          "  ''|workmat:*|*.workmat) ;;",
          '  -h|--help) echo "$usage"; exit 0 ;;',
          '  *) echo "$usage" >&2; exit 2 ;;',
          'esac',
          'unset ELECTRON_RUN_AS_NODE',
          'exec ' + [target.command, ...target.args].map(quote).join(' ') + ' "$@"',
          '',
        ].join('\n'),
      )
  const digest = hash(file)
  const marker = join(dirname(path), 'workmat-target.json')
  const previous = ws.conf.launcher
  const stat = lstatSync(path, { throwIfNoEntry: false })
  let installed: string | undefined
  if (stat) {
    if (stat.isFile() && stat.size < 16_000_000) installed = hash(readFileSync(path))
    check(
      installed && (installed === previous?.digest || installed === digest),
      'The workmat command already belongs to another installation. Check ' + path + '.',
    )
  }
  if (windows) {
    if (existsSync(marker))
      check(
        previous?.target === hash(readFileSync(marker)),
        'The launcher settings have changed. Check ' + marker + '.',
      )
    if (!existsSync(marker) || previous?.target !== hash(json(target))) atomic(marker, json(target))
  }
  if (installed !== digest) atomic(path, file)
  if (!windows) chmodSync(path, 0o700)
  const launcher = { digest, target: hash(json(target)), packaged: runtime.packaged }
  if (previous?.digest !== digest || previous?.target !== launcher.target) ws.save({ launcher })
  return path
}

// The client always gets an absolute path. Terminal setup is a separate, explicit action.
export function pathTarget(rt: Runtime) {
  if (windows) return 'your Windows user Path'
  return join(rt.home, process.env.SHELL?.endsWith('/bash') ? '.bash_profile' : '.zprofile')
}
export function onPath(ws: Workspace, rt: Runtime) {
  const bin = dirname(launcherPath(ws, rt))
  return (process.env.PATH ?? '')
    .split(delimiter)
    .some((dir) => (windows ? dir.toLowerCase() === bin.toLowerCase() : dir === bin))
}
export async function enableCommand(ws: Workspace, rt: Runtime) {
  const bin = dirname(installLauncher(ws, rt))
  if (onPath(ws, rt)) return
  if (windows) {
    check(!rt.isolated, 'Windows user Path changes are disabled in test profiles.')
    check(process.env.SystemRoot && !bin.includes(';'), 'Cannot update the Windows user Path.')
    const program = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const script = [
      "$ErrorActionPreference='Stop'",
      "$old=[Environment]::GetEnvironmentVariable('Path','User')",
      '$bin=$env:WORKMAT_BIN',
      "if(($old -split ';') -notcontains $bin){",
      "$next = if($old){$old.TrimEnd(';')+';'+$bin}else{$bin}",
      "[Environment]::SetEnvironmentVariable('Path',$next,'User')",
      '}',
    ].join('\n')
    await promisify(execFile)(program, ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true,
      timeout: 10000,
      env: { ...process.env, WORKMAT_BIN: bin },
    })
  } else {
    const path = pathTarget(rt)
    const stat = lstatSync(path, { throwIfNoEntry: false })
    check(
      !stat || stat.isFile(),
      'The shell profile is a link or a special file. Add the Workmat folder to PATH manually.',
    )
    const line = 'export PATH="$PATH:$HOME/.local/bin"'
    if (!stat || !readFileSync(path, 'utf8').split('\n').includes(line))
      appendFileSync(path, '\n# Workmat command\n' + line + '\n', { mode: 0o600 })
  }
  process.env.PATH = [process.env.PATH, bin].filter(Boolean).join(delimiter)
}
