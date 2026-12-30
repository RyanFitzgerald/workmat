import { useState, useEffect, useRef, type ReactNode } from 'react'
import type { ClientId, ClientInfo } from '../core/clients'
import type { Grant, Tool } from '../core/contract'
declare global {
  interface Window {
    icons: Record<string, string>
    workmat: {
      call: (t: string, a: any) => Promise<any>
      local: (t: string, a: any) => Promise<any>
      listen: (fn: (e: any) => void) => () => void
    }
  }
}
export const listen = window.workmat.listen
export const uid = () => crypto.randomUUID()
async function invoke(fn: string, t: string, a: any) {
  const r = await (fn === 'local' ? window.workmat.local : window.workmat.call)(t, a)
  if (r.error) throw new Error(r.error.message)
  return r.data
}
export const call = (tool: Tool, a: any = {}) => invoke('call', tool, a)
export const local = (name: string, a: any = {}) => invoke('local', name, a)
export async function all(tool: Tool, args: any = {}) {
  let cursor: string | undefined,
    items: any[] = [],
    result
  do {
    result = await call(tool, { ...args, cursor, limit: 1000 })
    items.push(...result.items)
    cursor = result.cursor
  } while (cursor)
  return { ...result, items }
}
export function clock(seconds: number) {
  const n = Math.floor(seconds * 100 + 1e-6)
  return Math.floor(n / 6000) + ':' + ((n % 6000) / 100).toFixed(2).padStart(5, '0')
}
export function tell(message: string) {
  window.dispatchEvent(new CustomEvent('notice', { detail: message }))
}
export function Notice() {
  const [message, set] = useState('')
  useEffect(() => {
    let timer: number
    const notice = (e: any) => {
      set(e.detail)
      clearTimeout(timer)
      timer = window.setTimeout(() => set(''), 3800)
    }
    const error = (e: any) => {
      e.preventDefault()
      tell(e.reason?.message || 'Request failed')
    }
    window.addEventListener('notice', notice)
    window.addEventListener('unhandledrejection', error)
    return () => {
      window.removeEventListener('notice', notice)
      window.removeEventListener('unhandledrejection', error)
      clearTimeout(timer)
    }
  }, [])
  return message ? (
    <div role="status" id="notice">
      {message}
    </div>
  ) : null
}
export function Icon({ name, cls = '' }: { name: string; cls?: string }) {
  return (
    <i
      aria-hidden
      className={cls}
      dangerouslySetInnerHTML={{ __html: Object.hasOwn(window.icons, name) ? window.icons[name] : '' }}
    />
  )
}
export function Wordmark() {
  return (
    <>
      <img className="light" src="light.svg" alt="Workmat" />
      <img className="dark" src="dark.svg" alt="Workmat" />
    </>
  )
}
export function Btn({
  name,
  label,
  onClick,
  cls = '',
  active = false,
}: {
  name: string
  label: string
  onClick: () => void
  cls?: string
  active?: boolean
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={'ib ' + cls + (active ? ' active' : '')}
      onClick={onClick}
    >
      <Icon name={name} />
    </button>
  )
}
export function Modal({
  title,
  close,
  children,
  cls = '',
}: {
  title: string
  close: () => void
  children: ReactNode
  cls?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current!.showModal()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={cls}
      onCancel={close}
      onPointerDown={(e) => {
        if (e.target === ref.current) {
          const b = ref.current.getBoundingClientRect()
          if (e.clientX < b.x || e.clientX > b.right || e.clientY < b.y || e.clientY > b.bottom) close()
        }
      }}
    >
      <div className="row">
        <h2>{title}</h2>
        <Btn name="x" label="Close" onClick={close} cls="sm" />
      </div>
      {children}
    </dialog>
  )
}
export function Popup({
  x,
  y,
  close,
  children,
}: {
  x: number
  y: number
  close: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const on = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) close()
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('pointerdown', on)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('pointerdown', on)
      window.removeEventListener('keydown', key)
    }
  }, [close])
  return (
    <div
      ref={ref}
      id="popup"
      style={{ left: Math.max(10, Math.min(x, innerWidth - 300)), top: y, maxHeight: innerHeight - y - 12 }}
    >
      {children}
    </div>
  )
}
export function elapsed(t: number) {
  const m = Math.floor((Date.now() - t) / 60000)
  return m < 1
    ? 'now'
    : m < 60
      ? m + 'm'
      : m < 1440
        ? Math.floor(m / 60) + 'h'
        : m < 10080
          ? Math.floor(m / 1440) + 'd'
          : m < 43200
            ? Math.floor(m / 10080) + 'w'
            : m < 525600
              ? Math.floor(m / 43200) + 'mo'
              : Math.floor(m / 525600) + 'y'
}
export function fileSize(bytes: number) {
  const [n, unit] =
    bytes < 1e6 ? [bytes / 1e3, ' KB'] : bytes < 1e9 ? [bytes / 1e6, ' MB'] : [bytes / 1e9, ' GB']
  return n.toFixed(n < 10 && unit !== ' KB' ? 1 : 0) + unit
}
export type Prefs = {
  root: string
  version: string
  updatable: boolean
  theme: string
  clients: (Grant & { connection: ClientInfo })[]
  cli: { onPath: boolean; command: string; display: string; args: string[]; installed: boolean }
  destinations: Record<ClientId, string>
  approved: string[]
  disabledStarters?: string[]
  hosted: Record<string, string>
  port: number
  project?: string
}
export type Selection = { projectId: string; revision: number }
export function applyTheme(p: Prefs) {
  document.documentElement.dataset.theme =
    p.theme === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : p.theme
}
