import { createRoot } from 'react-dom/client'
import { useState, useEffect, useRef, useMemo, type ReactNode } from 'react'
import {
  all,
  applyTheme,
  Btn,
  Icon,
  Popup,
  Notice,
  call,
  listen,
  local,
  clock,
  elapsed,
  tell,
  Wordmark,
  type Prefs,
} from './common'
import { Settings, type SettingsEntry } from './settings'
import { Tags } from './project-dialogs'
import { LibraryActions, latestSystems } from './library-actions'
import { DesignSystem } from './system'
import { Canvas, type Controls } from './canvas'
import { marksOf, Plugins, problems } from './plugins'
import { QuestionCard, useQuestion } from './question'
import type { PluginRun, PluginState } from '../core/plugins'
import type { Project } from '../core/store'
import type { Ref, Scene, Thread } from '../core/contract'
import { visible, anchor, bounds, type Placed } from '../core/geometry'
import './ui.css'
import './systems.css'
import './desktop.css'
import './settings.css'

document.documentElement.dataset.os = navigator.platform.includes('Mac')
  ? 'mac'
  : navigator.platform.startsWith('Win')
    ? 'win'
    : 'other'
type Version = Ref & { name: string; updated: number }
type Entry = Scene & { projectId: string; revision: number }
type Menu = { key: string; x: number; y: number }
const narrow = () => innerWidth <= 940
const timeListeners = new Set<() => void>()
let timeTimer: number | undefined
function subscribeTime(fn: () => void) {
  timeListeners.add(fn)
  if (!timeTimer)
    timeTimer = window.setInterval(() => {
      for (const listener of timeListeners) listener()
    }, 30000)
  return () => {
    timeListeners.delete(fn)
    if (!timeListeners.size && timeTimer) {
      clearInterval(timeTimer)
      timeTimer = undefined
    }
  }
}
function Time({ updated }: { updated: number }) {
  const [, tick] = useState(0)
  useEffect(() => subscribeTime(() => tick((n) => n + 1)), [])
  const date = new Date(updated)
  return (
    <time dateTime={date.toISOString()} title={date.toLocaleString()}>
      {elapsed(updated)}
    </time>
  )
}
// Keeps the selected row in view when it falls outside the cap.
function Capped<T>({
  rows,
  selected,
  label,
  children,
}: {
  rows: T[]
  selected: (row: T) => boolean
  label: string
  children: (row: T) => ReactNode
}) {
  const [limit, setLimit] = useState(7)
  const shown = rows.filter((row, i) => i < limit || selected(row))
  return (
    <>
      {shown.map(children)}
      {shown.length < rows.length && (
        <button className="loadMore" aria-label={'Load more ' + label} onClick={() => setLimit(limit + 20)}>
          Load more
        </button>
      )}
    </>
  )
}
function Sidebar({
  children,
  collapsed,
  toggle,
  settings,
  access,
  folder,
  search,
  query,
  setQuery,
  enter,
}: {
  children: ReactNode
  collapsed: boolean
  toggle: () => void
  settings: () => void
  access: () => void
  folder: string
  search: React.RefObject<HTMLInputElement | null>
  query: string
  setQuery: (s: string) => void
  enter: () => void
}) {
  return (
    <>
      <button id="scrim" onClick={toggle} aria-label="Close sidebar" />
      <aside id="side" aria-hidden={collapsed}>
        <div className="brand">
          <Wordmark />
          <Btn name="sidebar-simple" label="Hide sidebar" onClick={toggle} />
        </div>
        <div className="search">
          <Icon name="magnifying-glass" />
          <input
            type="search"
            ref={search}
            placeholder="Find by name or tag"
            aria-label="Search projects and design systems"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') enter()
            }}
          />
          <kbd>{navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} K</kbd>
        </div>
        <section id="library">{children}</section>
        <div className="bottom">
          <button onClick={() => local('import')}>
            <Icon name="upload-simple" />
            Import file
          </button>
          <button onClick={access}>
            <Icon name="plugs-connected" />
            Agent access
            <Icon cls="end" name="caret-right" />
          </button>
          <button id="workspaceSettings" aria-label="Settings" title="Settings" onClick={settings}>
            <Icon cls="drive" name="hard-drive" />
            <span>
              Local workspace<small title={folder}>{folder.split(/[\\/]/).pop()}</small>
            </span>
            <Icon name="gear-six" />
          </button>
        </div>
      </aside>
    </>
  )
}
function Drawer({
  comments,
  items,
  projectId,
  focus,
  choose,
  close,
}: {
  comments: Thread[]
  items: Placed[]
  projectId: string
  focus?: string
  choose: (t: Thread) => void
  close: () => void
}) {
  const [done, show] = useState(false)
  useEffect(() => {
    const target = comments.find((t) => t.id === focus)
    if (target) show(target.done)
  }, [focus])
  useEffect(() => {
    if (focus) document.getElementById('thread-' + focus)?.scrollIntoView({ block: 'nearest' })
  }, [focus, done])
  const itemsById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items])
  const threadIndex = useMemo(() => new Map(comments.map((t, idx) => [t.id, idx + 1])), [comments])
  const openCount = useMemo(() => comments.filter((t) => !t.done).length, [comments])
  const rows = useMemo(() => comments.filter((t) => t.done === done), [comments, done])
  return (
    <aside id="drawer">
      <div className="row">
        <h2>Comments</h2>
        <Btn cls="sm" name="x" label="Close comments" onClick={close} />
      </div>
      <div className="tabs">
        {[false, true].map((v) => (
          <button className={v === done ? 'active' : ''} key={String(v)} onClick={() => show(v)}>
            {v ? 'Resolved' : 'Open'} · {v ? comments.length - openCount : openCount}
          </button>
        ))}
      </div>
      {!rows.length && (
        <p className="blank">{done ? 'No resolved comments.' : 'Press C to add a pin or mark an area.'}</p>
      )}
      {rows.map((t) => {
        const selected = t.id === focus,
          original = t.area.map(Math.round),
          i = t.itemId ? itemsById.get(t.itemId) : undefined,
          current = (
            i && t.normalized
              ? [
                  i.world[0] + t.normalized[0] * i.world[2],
                  i.world[1] + t.normalized[1] * i.world[3],
                  t.normalized[2] * i.world[2],
                  t.normalized[3] * i.world[3],
                ]
              : anchor(t, items)
          ).map(Math.round)
        return (
          <section
            className={'thread ' + (selected ? 'focus' : '')}
            id={'thread-' + t.id}
            key={t.id}
            onClick={() => {
              if (!selected) choose(t)
            }}
          >
            <div className="row">
              <span className="pinNo">{threadIndex.get(t.id)}</span>
              <b>{t.author}</b>
              <span className="meta">{elapsed(t.created)}</span>
              <button
                className="muted"
                onClick={async (e) => {
                  e.stopPropagation()
                  await call('comment_write', {
                    projectId,
                    action: t.done ? 'reopen' : 'resolve',
                    commentId: t.id,
                  })
                  tell(t.done ? 'Comment reopened.' : 'Comment resolved.')
                }}
              >
                {done ? 'Reopen' : 'Resolve'}
              </button>
            </div>
            <p>{t.body}</p>
            <button className="hint" onClick={() => choose(t)}>
              {i?.name || t.itemId || 'Canvas'}
              {t.time === undefined ? '' : ' · ' + clock(t.time)} · Revision {t.revision}
            </button>
            {selected && (
              <>
                <div className="coordinates">
                  {t.local ? 'Page     ' + t.local.slice(0, 2).map(Math.round).join(', ') + ' px\n' : ''}
                  {'Canvas   ' + original.slice(0, 2).join(', ') + ' px'}
                  {original[2] ? '\nArea     ' + original.slice(2).join(' × ') + ' px' : ''}
                  {JSON.stringify(current) !== JSON.stringify(original)
                    ? '\nNow      ' + current.slice(0, 2).join(', ') + ' px'
                    : ''}
                  {t.itemId && !i ? '\nOriginal item unavailable' : ''}
                </div>
                {t.replies.map((r, index) => (
                  <div className="reply" key={index}>
                    <b>{r.author}</b>
                    <p>{r.body}</p>
                  </div>
                ))}
                <form
                  onSubmit={async (e) => {
                    e.preventDefault()
                    const f = e.currentTarget
                    await call('comment_write', {
                      projectId,
                      action: 'reply',
                      commentId: t.id,
                      body: new FormData(f).get('body'),
                    })
                    f.reset()
                  }}
                >
                  <textarea name="body" placeholder="Write a reply" required maxLength={12000} />
                  <button className="primary">Reply</button>
                </form>
              </>
            )}
          </section>
        )
      })}
    </aside>
  )
}
function Home() {
  const [prefs, setPrefs] = useState<Prefs>(),
    [projects, setProjects] = useState<Project[]>([]),
    [systems, setSystems] = useState<Version[]>([]),
    [current, pick] = useState(''),
    [system, select] = useState<Version>()
  const [collapsed, collapse] = useState(narrow),
    [query, search] = useState(''),
    [tag, setTag] = useState(''),
    [editingTags, setEditingTags] = useState(false),
    [menu, popup] = useState<Menu>()
  const [scene, loadScene] = useState<Entry>(),
    [revision, view] = useState<number>(),
    [history, revisions] = useState<any[]>([]),
    [comments, loadComments] = useState<Thread[]>([])
  const [drawer, openDrawer] = useState<'' | 'comments' | 'plugins'>(''),
    [focus, target] = useState<string>(),
    [slide, present] = useState(-1),
    [generation, refresh] = useState(0),
    [compare, compareWith] = useState<number>()
  const [plugins, loadPlugins] = useState<PluginState[]>([]),
    [openPlugin, setOpenPlugin] = useState<string>(),
    [picked, pickFrame] = useState<string>()
  const [settingsEntry, setSettingsEntry] = useState<SettingsEntry>()
  const [linkTarget, setLinkTarget] = useState<{ projectId: string; revision?: number; itemId?: string }>()
  const [systemLink, setSystemLink] = useState({ serial: 0, components: false })
  const canvas = useRef<Controls>(null),
    field = useRef<HTMLInputElement>(null)
  const p = projects.find((p) => p.id === current) || projects[0]
  const key = p?.id
  const waiting = p?.questions?.waitingOnUser?.[0]
  const question = useQuestion(key, waiting, p?.revision)
  // Opening a project shows its question. A question that comes later never moves the canvas.
  const [arrive, setArrive] = useState(true)
  const clear = () => {
    setEditingTags(false)
    popup(undefined)
  }
  const returnFocus = useRef<HTMLElement | null>(null)
  const openSettings = (entry: SettingsEntry) => {
    if (document.activeElement instanceof HTMLElement && !document.getElementById('settingsPage'))
      returnFocus.current = document.activeElement
    clear()
    setSettingsEntry((current) => current ?? entry)
  }
  const sidebar = () => collapse((c) => !c)
  const resetReview = () => {
    view(undefined)
    compareWith(undefined)
    openDrawer('')
    target(undefined)
    present(-1)
    revisions([])
    loadComments([])
    loadScene(undefined)
  }
  const open = (id: string) => {
    setLinkTarget(undefined)
    if (narrow()) collapse(true)
    // The event listener keeps the first render of this function, so `key` would be stale there.
    if (id !== keyRef.current) resetReview()
    setArrive(true)
    select(undefined)
    pick(id)
    setSettingsEntry(undefined)
    clear()
  }
  const openSystem = (s: Version, components = false) => {
    setLinkTarget(undefined)
    setSystemLink((prev) => ({ serial: prev.serial + 1, components }))
    select(s)
    setSettingsEntry(undefined)
    if (narrow()) collapse(true)
    clear()
  }
  const keyRef = useRef(key)
  keyRef.current = key
  const bootedFor = useRef<{ projectId: string; revision: number } | undefined>(undefined)
  const reload = async () => {
    const [pr, sys, settings] = await Promise.all([all('project_list'), call('system_list'), local('prefs')])
    setProjects(pr.items)
    setSystems(sys.items)
    setPrefs(settings)
    const activeKey = keyRef.current
    // The desktop and MCP both update the library. Retain the review only if its item still exists.
    if (!activeKey || !pr.items.some((item: Project) => item.id === activeKey)) {
      pick((pr.items.find((item: Project) => item.id === settings.project) || pr.items[0])?.id || '')
      if (activeKey) {
        resetReview()
        clear()
      }
    }
    select((selected) =>
      selected && sys.items.some((item: Version) => item.digest === selected.digest) ? selected : undefined,
    )
    setTag((filter) => (filter && pr.items.some((item: Project) => item.tags.includes(filter)) ? filter : ''))
    return sys.items as Version[]
  }
  const reloadProjects = async () => {
    const pr = await all('project_list')
    setProjects(pr.items)
    const activeKey = keyRef.current
    if (!activeKey || !pr.items.some((item: Project) => item.id === activeKey)) {
      pick(pr.items[0]?.id || '')
      if (activeKey) {
        resetReview()
        clear()
      }
    }
    setTag((filter) => (filter && pr.items.some((item: Project) => item.tags.includes(filter)) ? filter : ''))
  }
  const update = async (id: string) => {
    const data = await all('comment_list', { projectId: id })
    loadComments(data.items)
  }
  const reloadPlugins = async () =>
    loadPlugins(await local('plugins', key ? { projectId: key, revision: revision || p.revision } : {}))
  const latestPlugins = useRef(reloadPlugins)
  latestPlugins.current = reloadPlugins
  const drawerRef = useRef(drawer)
  drawerRef.current = drawer
  const hasAutoPluginsRef = useRef(false)
  hasAutoPluginsRef.current = plugins.some((pl) => pl.on && pl.auto.length > 0)
  useEffect(() => {
    if (
      bootedFor.current &&
      bootedFor.current.projectId === key &&
      bootedFor.current.revision === (revision || p?.revision)
    )
      return
    if (drawerRef.current === 'plugins' || hasAutoPluginsRef.current) void reloadPlugins()
  }, [key, revision, p?.revision, drawer === 'plugins'])
  useEffect(() => {
    void local('bootstrap').then((data) => {
      setProjects(data.projects)
      setSystems(data.systems)
      setPrefs(data.prefs)
      if (data.projectId) {
        bootedFor.current = { projectId: data.projectId, revision: data.scene?.revision || 1 }
        pick(data.projectId)
        if (data.scene) loadScene(data.scene)
        revisions(data.history || [])
        loadComments(data.comments || [])
      }
      if (data.plugins) loadPlugins(data.plugins)
    })
    return listen(async (event) => {
      if (event.updateState) return
      if (event.error) {
        setPrefs(await local('prefs'))
        tell(event.error)
        return
      }
      if (event.settings) {
        if (!document.querySelector('dialog[open]')) openSettings('general')
        return
      }
      if (event.kind === 'asset_put') return
      if (event.kind === 'plugin_call' || event.kind === 'plugin_apply') {
        if (event.kind === 'plugin_apply') tell('A plugin is waiting for your review.')
        return latestPlugins.current()
      }
      if (event.kind === 'comment_write') {
        if (event.subject === keyRef.current) await update(keyRef.current!)
        await reloadProjects()
        return
      }
      if (event.kind === 'scene_apply' || event.kind === 'revision_restore') {
        await reloadProjects()
        return
      }
      const versions = await reload()
      const link = event.link
      if (link?.projectId) {
        open(link.projectId)
        view(link.revision)
        compareWith(undefined)
        target(undefined)
        present(-1)
        openDrawer('')
        setLinkTarget(link)
      } else if (link?.systemId) {
        const match = versions.find((v) => v.id === link.systemId && v.version === link.version)
        if (match) openSystem(match, link.components)
      }
      if (event.open === 'project') open(event.id)
      if (event.open === 'system') {
        const sys = versions.find((v) => v.id === event.id)
        if (sys) openSystem(sys)
      }
      if (event.refresh) refresh((g) => g + 1)
    })
  }, [])
  useEffect(() => {
    if (!prefs) return
    const media = matchMedia('(prefers-color-scheme: dark)')
    const apply = () => applyTheme(prefs)
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [prefs])
  useEffect(() => {
    if (!key) return
    if (
      bootedFor.current &&
      bootedFor.current.projectId === key &&
      bootedFor.current.revision === p?.revision
    )
      return
    let alive = true
    all('revision_list', { projectId: key }).then((rows) => {
      if (alive) revisions(rows.items)
    })
    return () => {
      alive = false
    }
  }, [key, p?.revision])
  useEffect(() => {
    if (!key) return
    if (bootedFor.current && bootedFor.current.projectId === key) return
    let alive = true
    all('comment_list', { projectId: key }).then((threads) => {
      if (alive) loadComments(threads.items)
    })
    return () => {
      alive = false
    }
  }, [key])
  useEffect(() => {
    if (!key) return
    const targetRev = revision || p.revision
    if (
      bootedFor.current &&
      bootedFor.current.projectId === key &&
      bootedFor.current.revision === targetRev
    ) {
      bootedFor.current = undefined
      return
    }
    let alive = true
    all('scene_read', { projectId: key, revision: targetRev }).then((data) => {
      if (!alive) return
      if (scene?.projectId === key && scene.revision !== data.revision && !revision)
        tell(
          'Revision ' +
            data.revision +
            ' · ' +
            (history.find((r) => r.revision === data.revision)?.summary || 'Canvas updated'),
        )
      loadScene(data)
    })
    return () => {
      alive = false
    }
  }, [key, revision, p?.revision])
  const uiStateRef = useRef({ settingsEntry, menu, system, drawer })
  uiStateRef.current = { settingsEntry, menu, system, drawer }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return
      const k = e.key.toLowerCase()
      if ((e.metaKey || e.ctrlKey) && k === 'k') {
        e.preventDefault()
        setSettingsEntry(undefined)
        collapse(false)
        requestAnimationFrame(() => {
          field.current?.focus()
          field.current?.select()
        })
      }
      const st = uiStateRef.current
      if (k === 'escape' && !st.settingsEntry) {
        if (st.menu) popup(undefined)
        else if (field.current === document.activeElement) {
          search('')
          field.current?.blur()
        } else if (st.system) select(undefined)
        else if (st.drawer) {
          openDrawer('')
          target(undefined)
        }
      }
    }
    const resize = () => {
      if (!uiStateRef.current.settingsEntry && narrow()) collapse(true)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('resize', resize)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', resize)
    }
  }, [])
  const items = useMemo(() => {
    if (!scene) return []
    const raw = scene.items as Placed[]
    if (!raw.length || 'world' in raw[0]) return raw.filter((i) => !i.hidden && i.kind !== 'group')
    return visible(scene)
  }, [scene])
  const frames = items.filter((i) => i.kind !== 'text')
  const frame =
    frames.find((i) => i.id === picked) ||
    frames.find((i) => i.kind === 'html') ||
    (frames[0] as Placed | undefined)
  // Checks the user set to run automatically. They look at the latest revision only and cannot edit.
  const seen = useRef('')
  const paint = frame && scene && !revision ? (frame as Placed & { paint?: string }).paint : undefined
  useEffect(() => {
    if (!frame || !paint || scene?.projectId !== key) return
    const before = seen.current,
      target = key + '/' + frame.id + '/'
    seen.current = target + paint
    if (!before.startsWith(target) || before === seen.current) return
    for (const plugin of plugins.filter((p) => p.on))
      for (const action of plugin.auto)
        void local('pluginCheck', { projectId: key, itemId: frame.id, pluginId: plugin.id, action }).then(
          (run: PluginRun) => {
            if (problems(run).length && drawer !== 'plugins') tell(plugin.manifest.name + ': ' + run.message)
          },
        )
  }, [key, frame?.id, paint])
  useEffect(() => {
    if (prefs) void local('ready')
  }, [!!prefs])
  useEffect(() => {
    if (current) void local('project', { id: current })
  }, [current])
  useEffect(() => {
    if (
      !linkTarget ||
      !canvas.current ||
      !scene ||
      scene.projectId !== linkTarget.projectId ||
      scene.revision !== (linkTarget.revision ?? p?.revision)
    )
      return
    const frame = items.find((i) => i.id === linkTarget.itemId)
    if (frame) canvas.current.focus(frame.masked || frame.world)
    else canvas.current.fit()
    setLinkTarget(undefined)
  }, [scene, items, linkTarget, p?.revision])
  useEffect(() => {
    if (arrive && scene && scene.projectId === key && !waiting) setArrive(false)
  }, [arrive, scene, key, waiting])
  // Say where a new question is when its card is out of sight.
  const asked = projects.flatMap((r) => (r.questions?.waitingOnUser || []).map((id) => ({ id, project: r })))
  const known = useRef<Set<string>>(undefined)
  useEffect(() => {
    if (!prefs) return
    const fresh = asked.find(
      ({ id, project }) => !known.current?.has(id) && (project.id !== key || system || settingsEntry),
    )
    if (known.current && fresh) tell('A question is waiting in ' + fresh.project.name + '.')
    known.current = new Set(asked.map((a) => a.id))
  }, [!!prefs, asked.map((a) => a.id).join()])
  const tags = [...new Set(projects.flatMap((p) => p.tags))].sort()
  const latest = latestSystems(systems)
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const results = projects.filter(
    (r) =>
      (!tag || r.tags.includes(tag)) &&
      words.every((q) =>
        (q.startsWith('#') ? r.tags : [r.name, ...r.tags]).some((t) =>
          t.toLowerCase().includes(q.replace(/^#/, '')),
        ),
      ),
  )
  const matches = latest.filter((s) => words.every((q) => s.name.toLowerCase().includes(q)))
  const linked = systems.find((s) => s.digest === scene?.system?.digest)
  const choose = (t: Thread) => {
    openDrawer('comments')
    target(t.id)
    requestAnimationFrame(() => requestAnimationFrame(() => canvas.current?.show(t)))
  }
  const active = scene?.projectId === key && p && scene
  const show = (key: string, x: number, y: number) => popup({ key, x, y })
  const rev = scene?.revision || 1
  const selection = useMemo(() => ({ projectId: key || '', revision: rev }), [key, rev])
  const showQuestion = !!(question && slide < 0 && active && !system && !settingsEntry)
  useEffect(() => {
    document.body.classList.toggle('has-question', showQuestion)
    return () => {
      document.body.classList.remove('has-question')
    }
  }, [showQuestion])
  const change = (r: number) => {
    view(r === p.revision ? undefined : r)
    popup(undefined)
    present(-1)
  }
  const compareRev = (r: number) => {
    compareWith(rev)
    change(r)
  }
  if (!prefs) return <div className="loading">Opening Workmat…</div>
  return (
    <div id="shell" className={collapsed ? 'collapsed' : ''}>
      {/* Keep the workspace mounted so a settings visit preserves the current review. */}
      <div id="workspaceView" hidden={!!settingsEntry}>
        <Sidebar
          {...{ collapsed, query }}
          toggle={sidebar}
          settings={() => openSettings('general')}
          access={() => openSettings('agents')}
          folder={prefs.root}
          search={field}
          setQuery={search}
          enter={() => (results[0] ? open(results[0].id) : matches[0] && openSystem(matches[0]))}
        >
          <div className="sectionHead">
            <span>Projects</span>
            <Btn
              cls="sm"
              name="sliders-horizontal"
              label="Filter by tag"
              active={!!tag}
              onClick={() => show('tags', 30, 170)}
            />
          </div>
          {tag && (
            <div id="filterChip">
              <button onClick={() => setTag('')}>
                {tag}
                <Icon name="x" />
              </button>
            </div>
          )}
          <div id="projects">
            <Capped rows={results} selected={(r) => !system && key === r.id} label="projects">
              {(r) => (
                <LibraryActions
                  key={r.id}
                  item={!system && active && key === r.id ? { ...r, revision: rev } : r}
                >
                  <button
                    className={'project ' + (!system && key === r.id ? 'active' : '')}
                    aria-current={!system && key === r.id}
                    title={[r.name, ...r.tags].join(' · ')}
                    onClick={() => open(r.id)}
                  >
                    <span>{r.name}</span>
                    {r.questions?.waitingOnUser && (
                      <b className="asks" role="img" aria-label="Waiting for your answer" />
                    )}
                    <Time updated={r.updated} />
                  </button>
                </LibraryActions>
              )}
            </Capped>
            {!results.length && (
              <div className="blank">{projects.length ? 'No matching projects.' : 'No projects yet.'}</div>
            )}
          </div>
          <div className="sectionHead systemsHead">Design systems</div>
          <div id="systems">
            <Capped rows={matches} selected={(s) => system?.id === s.id} label="design systems">
              {(s) => (
                <LibraryActions key={s.id} item={system?.id === s.id ? system : s}>
                  <button
                    className={'systemRow ' + (system?.id === s.id ? 'active' : '')}
                    title={s.name + ' v' + s.version}
                    onClick={() => openSystem(s)}
                  >
                    <span>{s.name}</span>
                    <Time updated={s.updated} />
                  </button>
                </LibraryActions>
              )}
            </Capped>
            {!matches.length && (
              <div className="blank">
                {latest.length ? 'No matching design systems.' : 'No design systems yet.'}
              </div>
            )}
          </div>
        </Sidebar>
        <main>
          {system && (
            <DesignSystem
              key={system.digest + ':' + systemLink.serial}
              initialTab={systemLink.components ? 'Components' : 'README'}
              selected={system}
              versions={systems}
              projects={projects}
              p={prefs}
              update={setPrefs}
              choose={openSystem}
              open={open}
              sidebar={sidebar}
            />
          )}
          {!p && !system && (
            <>
              <header id="top">
                <Btn cls="reveal" name="sidebar-simple" label="Show sidebar" onClick={sidebar} />
                <h1 id="name">Local workspace</h1>
              </header>
              <section className="welcome">
                <div>
                  <img src="mark.svg" alt="" />
                  <h2>See what your agent builds.</h2>
                  <p>Connect an agent to create your first project, or open a Workmat file.</p>
                  <div className="row">
                    <button className="primary" onClick={() => openSettings('new')}>
                      Connect an agent
                    </button>
                    <button className="quiet" onClick={() => local('import')}>
                      Import file
                    </button>
                  </div>
                  <button className="textLink" onClick={() => local('examples')}>
                    Load example projects <Icon name="arrow-right" />
                  </button>
                </div>
              </section>
            </>
          )}
          {active && (
            <>
              <header id="top" hidden={!!system}>
                <Btn cls="reveal" name="sidebar-simple" label="Show sidebar" onClick={sidebar} />
                <h1 id="name">{p.name}</h1>
                <button
                  id="editTags"
                  className="ib sm"
                  title="Edit project tags"
                  onClick={() => setEditingTags(true)}
                >
                  <Icon name="tag" />
                </button>
                <button
                  id="history"
                  onClick={(e) => show('history', e.currentTarget.getBoundingClientRect().left, 54)}
                >
                  <Icon name="clock-counter-clockwise" />
                  <span>Revision {rev}</span>
                  <Icon name="caret-down" />
                </button>
                {linked && (
                  <button
                    className="quiet"
                    id="linkedSystem"
                    title={'Open ' + linked.name + ' v' + linked.version}
                    onClick={() => openSystem(linked)}
                  >
                    <Icon name="stack" />
                    <span>{linked.name}</span>
                  </button>
                )}
                <div className="spacer" />
                {!!scene.slides?.length && (
                  <button id="present" className="quiet" onClick={() => present(0)}>
                    <Icon name="play" />
                    <span>Present</span>
                  </button>
                )}
                <button
                  id="threads"
                  className="quiet"
                  title="Comments"
                  onClick={() => {
                    openDrawer(drawer === 'comments' ? '' : 'comments')
                    target(undefined)
                  }}
                >
                  <Icon name="chat-circle-text" />
                  <span>Comments</span>
                  <b id="count">{comments.filter((t) => !t.done).length}</b>
                </button>
                <button
                  id="plugins"
                  className={'quiet ' + (drawer === 'plugins' ? 'active' : '')}
                  title="Plugins"
                  aria-expanded={drawer === 'plugins'}
                  onClick={() => {
                    openDrawer(drawer === 'plugins' ? '' : 'plugins')
                    target(undefined)
                  }}
                >
                  <Icon name="squares-four" />
                  <span>Plugins</span>
                  {plugins.some((p) => p.review) && (
                    <b title="Waiting for your review">{plugins.filter((p) => p.review).length}</b>
                  )}
                </button>
                <div className="divide" />
                <LibraryActions item={{ ...p, revision: rev }} />
              </header>
              <div id="workspace" className={drawer ? 'has-drawer' : undefined} hidden={!!system}>
                <Canvas
                  key={key}
                  ref={canvas}
                  selection={selection}
                  {...{ items, scene, comments, choose, focus, slide, present, generation }}
                  hidden={!!system || !!settingsEntry}
                  {...(drawer === 'plugins' && {
                    marks: marksOf(plugins.find((p) => p.id === openPlugin)),
                    chosen: frame?.id,
                    pick: pickFrame,
                  })}
                />
                {(revision || compare) && (
                  <div className="compare">
                    {compare ? (
                      <button onClick={() => compareRev(compare)}>Switch to revision {compare}</button>
                    ) : (
                      <span>Viewing revision {rev}</span>
                    )}
                    <button
                      onClick={() => {
                        change(p.revision)
                        compareWith(undefined)
                      }}
                    >
                      Back to latest
                    </button>
                  </div>
                )}
                {question && slide < 0 && (
                  <QuestionCard
                    key={question.id}
                    {...{ question, scene, change }}
                    projectId={key}
                    revision={rev}
                    arrive={arrive && !linkTarget && !system && !settingsEntry}
                    arrived={() => setArrive(false)}
                    focus={(r, below) => canvas.current?.focus(r, below)}
                  />
                )}
                {drawer === 'plugins' && (
                  <Plugins
                    key={key}
                    {...{ plugins, frame, frames }}
                    open={openPlugin}
                    setOpen={setOpenPlugin}
                    pick={pickFrame}
                    selection={{ projectId: key, revision: rev }}
                    reload={reloadPlugins}
                    show={(ids, area) => {
                      const found = items.filter((i) => ids.includes(i.id))
                      if (!found.length) return
                      const [x, y, w, h] = found[0].world,
                        [vw, vh] = found[0].viewport || [w, h]
                      // Leave room around a marked area so its surroundings stay visible.
                      const near = area && [area[0] - 240, area[1] - 160, area[2] + 480, area[3] + 320]
                      canvas.current?.focus(
                        near
                          ? [
                              x + (near[0] * w) / vw,
                              y + (near[1] * h) / vh,
                              (near[2] * w) / vw,
                              (near[3] * h) / vh,
                            ]
                          : bounds(found.map((i) => i.world)),
                      )
                    }}
                    close={() => openDrawer('')}
                  />
                )}
                {drawer === 'comments' && (
                  <Drawer
                    {...{ comments, items, focus, choose }}
                    projectId={key}
                    close={() => {
                      openDrawer('')
                      target(undefined)
                    }}
                  />
                )}
              </div>
            </>
          )}
        </main>
        {menu && (
          <Popup {...menu} close={() => popup(undefined)}>
            {menu.key === 'tags' ? (
              <>
                <div className="head">Filter by tag</div>
                <button
                  onClick={() => {
                    setTag('')
                    clear()
                  }}
                >
                  All projects
                </button>
                {tags.map((t) => (
                  <button
                    key={t}
                    onClick={() => {
                      setTag(t)
                      clear()
                    }}
                  >
                    {t}
                  </button>
                ))}
              </>
            ) : (
              <>
                <div className="head">Revision history</div>
                {history.map((r) => (
                  <div key={r.revision} className="revisionRow">
                    <button
                      className={'rev ' + (r.revision === rev ? 'active' : '')}
                      onClick={() => {
                        change(r.revision)
                        compareWith(undefined)
                      }}
                    >
                      <div>
                        Revision {r.revision}
                        {r.revision === p.revision ? ' · Latest' : ''}
                        <small>{r.summary}</small>
                      </div>
                    </button>
                    {r.revision !== rev && <button onClick={() => compareRev(r.revision)}>Compare</button>}
                  </div>
                ))}
              </>
            )}
          </Popup>
        )}
        {editingTags && p && <Tags project={p} tags={tags} close={clear} />}
      </div>
      {settingsEntry && (
        <Settings
          prefs={prefs}
          update={setPrefs}
          projects={projects}
          systems={latest}
          entry={settingsEntry}
          open={open}
          close={() => {
            if (narrow()) collapse(true)
            setSettingsEntry(undefined)
            requestAnimationFrame(() => returnFocus.current?.focus({ preventScroll: true }))
          }}
        />
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(
  <>
    <div className="titlebar">Workmat</div>
    <Home />
    <Notice />
  </>,
)
