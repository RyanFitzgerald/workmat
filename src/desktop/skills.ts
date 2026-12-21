import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, sep } from 'node:path'
import { z } from 'zod'
import { check } from '../core/contract'
import { atomic, hash } from '../core/files'
import type { Runtime } from './launcher'

const targets = z.enum(['claude', 'agents'])
type Target = z.infer<typeof targets>
export type SkillStatus = {
  target: Target
  path: string
  state: 'available' | 'installed' | 'different' | 'blocked'
}

export function bundledSkill(rt: Runtime) {
  return readFileSync(join(rt.source, 'skills', 'workmat', 'SKILL.md'))
}

function destination(rt: Runtime, target: Target) {
  const custom = !rt.isolated && process.env.CLAUDE_CONFIG_DIR
  const base =
    target === 'claude' && custom && isAbsolute(custom)
      ? custom
      : join(rt.home, target === 'claude' ? '.claude' : '.agents')
  return join(base, 'skills', 'workmat', 'SKILL.md')
}

// Check each folder before creating anything. A linked skill may be managed
// by another tool and must stay under that tool's control.
function existing(file: string) {
  const skill = dirname(file)
  const skills = dirname(skill)
  for (const dir of [dirname(skills), skills, skill]) {
    const st = lstatSync(dir, { throwIfNoEntry: false })
    if (!st) return undefined
    check(st.isDirectory(), 'The skill folder is a link or a file. Use Save skill for manual setup.')
  }
  const st = lstatSync(file, { throwIfNoEntry: false })
  if (!st) return undefined
  check(
    st.isFile() && st.nlink === 1 && st.size <= 1_000_000,
    'Cannot update this file. Use Save skill for manual setup.',
  )
  return hash(readFileSync(file))
}

export function skillStatus(rt: Runtime): SkillStatus[] {
  const digest = hash(bundledSkill(rt))
  return targets.options.map((target) => {
    const file = destination(rt, target)
    const path = file.startsWith(rt.home + sep)
      ? (process.platform === 'win32' ? '%USERPROFILE%' : '~') + file.slice(rt.home.length)
      : file
    try {
      const current = existing(file)
      return {
        target,
        path,
        state: current === undefined ? 'available' : current === digest ? 'installed' : 'different',
      }
    } catch {
      return { target, path, state: 'blocked' }
    }
  })
}

export async function installSkill(
  rt: Runtime,
  target: unknown,
  confirmReplace: (file: string) => Promise<boolean>,
) {
  const file = destination(rt, targets.parse(target))
  const data = bundledSkill(rt)
  const current = existing(file)
  if (current === hash(data)) return true
  if (current === undefined) {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    writeFileSync(file, data, { mode: 0o600, flag: 'wx' })
  } else {
    if (!(await confirmReplace(file))) return false
    check(existing(file) === current, 'The skill changed. Check the file and try again.')
    atomic(file, data)
  }
  return true
}
