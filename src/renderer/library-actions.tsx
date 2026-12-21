import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { call, Icon, local, Modal, tell, uid } from './common'
import { Export } from './project-dialogs'
import type { Project } from '../core/store'
import type { Ref } from '../core/contract'

export type LibraryItem = Project | (Ref & { name: string })
type Anchor = { x: number; y: number; above: number; alignRight: boolean }
type Action = 'export' | 'delete' | 'copyId' | 'copyLink'

// system_list returns the most recent published version first.
export function latestSystems<T extends Ref>(versions: T[]) {
  const seen = new Set<string>()
  return versions.filter(({ id }) => {
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
}

export function changeTrash(item: LibraryItem, action: 'archive' | 'recover') {
  return 'revision' in item
    ? call('project_manage', { projectId: item.id, action })
    : call('system_publish', { systemId: item.id, action, requestId: uid() })
}

// A row and its overflow button are siblings so both work with the keyboard.
// Keep the target fixed while the menu is open, even if an agent updates the library.
export function LibraryActions({ item, children }: { item: LibraryItem; children?: ReactNode }) {
  const trigger = useRef<HTMLButtonElement>(null)
  const [menu, setMenu] = useState<{ item: LibraryItem; anchor: Anchor }>()
  const [dialog, setDialog] = useState<{ item: LibraryItem; action: Action }>()
  const open = (point?: { x: number; y: number }) => {
    const b = trigger.current!.getBoundingClientRect()
    const anchor = point
      ? { ...point, above: point.y, alignRight: false }
      : { x: b.right, y: b.bottom + 5, above: b.top - 5, alignRight: true }
    setMenu({ item, anchor })
  }
  const close = () => {
    setDialog(undefined)
    setMenu(undefined)
    trigger.current?.focus({ preventScroll: true })
  }
  const choose = async (action: Action) => {
    const target = menu!.item
    close()
    if (action === 'copyId' || action === 'copyLink') {
      const version = 'version' in target ? target.version : undefined
      await local('copyLink', { id: target.id, version, idOnly: action === 'copyId' })
      tell(action === 'copyId' ? 'Copied ID.' : 'Copied link.')
    } else if (action === 'export' && 'version' in target) {
      if (await local('export', { systemId: target.id, version: target.version })) tell('Export complete.')
    } else setDialog({ item: target, action })
  }
  const label = children
    ? 'Actions for ' + item.name
    : 'revision' in item
      ? 'Project actions'
      : 'Design system actions'
  return (
    <div
      className={children ? 'library-row' : 'header-actions'}
      onContextMenu={(e) => {
        if (dialog) return
        e.preventDefault()
        open(e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : undefined)
      }}
      onKeyDown={(e) => {
        if (dialog) return
        if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
          e.preventDefault()
          open()
        }
      }}
    >
      {children}
      <button
        className="ib action-trigger"
        ref={trigger}
        title={label}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={!!menu}
        onClick={() => (menu ? close() : open())}
      >
        <Icon name="dots-three" />
      </button>
      {menu &&
        createPortal(
          <ActionMenu
            {...menu}
            trigger={trigger.current!}
            dismiss={() => setMenu(undefined)}
            close={close}
            choose={choose}
          />,
          document.body,
        )}
      {dialog &&
        createPortal(
          dialog.action === 'delete' ? (
            <ConfirmDelete item={dialog.item} close={close} />
          ) : (
            'revision' in dialog.item && <Export project={dialog.item} close={close} />
          ),
          document.body,
        )}
    </div>
  )
}

function ActionMenu({
  item,
  anchor,
  trigger,
  dismiss,
  close,
  choose,
}: {
  item: LibraryItem
  anchor: Anchor
  trigger: HTMLElement
  dismiss: () => void
  close: () => void
  choose: (action: Action) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current!
    const { x, y, above, alignRight } = anchor
    const left = alignRight ? x - el.offsetWidth : x
    const top = y + el.offsetHeight + 8 > innerHeight ? above - el.offsetHeight : y
    el.style.left = Math.max(8, Math.min(left, innerWidth - el.offsetWidth - 8)) + 'px'
    el.style.top = Math.max(8, top) + 'px'
    el.querySelector('button')!.focus({ preventScroll: true })
  }, [anchor])
  useLayoutEffect(() => {
    const outside = (event: Event) => {
      const node = event.target as Node
      if (!ref.current?.contains(node) && !trigger.contains(node)) dismiss()
    }
    // A pending scroll event can follow a right-click on a just-revealed row.
    const start = trigger.getBoundingClientRect().top
    const scrolled = () => {
      if (trigger.getBoundingClientRect().top !== start) dismiss()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside)
    document.addEventListener('scroll', scrolled, true)
    window.addEventListener('resize', dismiss)
    window.addEventListener('blur', dismiss)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('scroll', scrolled, true)
      window.removeEventListener('resize', dismiss)
      window.removeEventListener('blur', dismiss)
    }
  }, [dismiss, trigger])
  return (
    <div
      className="library-menu"
      role="menu"
      aria-label={item.name}
      ref={ref}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape' || e.key === 'Tab') {
          e.preventDefault()
          close()
        } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
          e.preventDefault()
          const buttons = Array.from(e.currentTarget.querySelectorAll('button'))
          const i = buttons.indexOf(document.activeElement as HTMLButtonElement)
          const step = e.key === 'ArrowDown' ? 1 : -1
          const next =
            e.key === 'Home'
              ? 0
              : e.key === 'End'
                ? buttons.length - 1
                : (i + step + buttons.length) % buttons.length
          buttons[next].focus()
        }
      }}
    >
      <button role="menuitem" aria-label="Export" onClick={() => choose('export')}>
        <Icon name="export" /> Export
        <small>{'revision' in item ? 'Rev ' + item.revision : 'v' + item.version}</small>
      </button>
      <button role="menuitem" onClick={() => choose('copyId')}>
        <Icon name="copy" /> Copy ID
      </button>
      <button role="menuitem" onClick={() => choose('copyLink')}>
        <Icon name="link-simple" /> Copy link
      </button>
      <hr />
      <button role="menuitem" className="delete-action" onClick={() => choose('delete')}>
        <svg
          className="icon"
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M3 6h18M9 6V3h6v3M5 6l1 14a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1l1-14M10 10v7m4-7v7" />
        </svg>
        Delete
      </button>
    </div>
  )
}

function ConfirmDelete({ item, close }: { item: LibraryItem; close: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const project = 'revision' in item
  const remove = async () => {
    setBusy(true)
    try {
      await changeTrash(item, 'archive')
      close()
      tell('Moved “' + item.name + '” to Trash.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not move this item to Trash.')
      setBusy(false)
    }
  }
  return (
    <Modal title={project ? 'Delete project?' : 'Delete design system?'} cls="delete-dialog" close={close}>
      <p>
        {project ? (
          <>
            Move <strong>{item.name}</strong> to Trash with all its revisions and comments?
          </>
        ) : (
          <>
            Move all published versions of <strong>{item.name}</strong> to Trash? Linked projects will keep
            using their saved versions.
          </>
        )}
      </p>
      <p className="restore-hint">
        You can restore {project ? 'the project' : 'the system'} in Settings → Storage.
      </p>
      {error && <p role="alert">{error}</p>}
      <div className="delete-buttons">
        <button className="quiet" disabled={busy} onClick={close}>
          Cancel
        </button>
        <button className="primary" disabled={busy} onClick={remove}>
          Move to Trash
        </button>
      </div>
    </Modal>
  )
}
