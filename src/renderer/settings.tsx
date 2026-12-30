import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { all, call, fileSize, Icon, listen, Wordmark, local, tell, type Prefs } from './common'
import { changeTrash, latestSystems, LibraryActions, type LibraryItem } from './library-actions'
import { AgentAccess, ConnectionForm } from './agent-access'
import type { Project } from '../core/store'
import type { Ref } from '../core/contract'
import type { UpdateState } from '../desktop/updates'

const sections = {
  general: { title: 'General', icon: 'sliders-horizontal' },
  storage: { title: 'Storage', icon: 'hard-drive' },
  agents: { title: 'Agent access', icon: 'plugs-connected' },
  shortcuts: { title: 'Keyboard shortcuts', icon: 'keyboard' },
} as const
type Section = keyof typeof sections
export type SettingsEntry = Section | 'new'
const mac = navigator.platform.includes('Mac')

export type SettingsActions = {
  prefs: Prefs
  busy: boolean
  set: (action: string, args?: unknown) => Promise<void>
  run: (task: () => Promise<void>) => Promise<void>
}
export type Library = { projects: Project[]; systems: (Ref & { name: string })[] }
type Props = Library & {
  prefs: Prefs
  update: (p: Prefs) => void
  entry: SettingsEntry
  open: (projectId: string) => void
  close: () => void
}

function UpdateButton({ disabled }: { disabled: boolean }) {
  const [state, setState] = useState<UpdateState>()
  useEffect(() => {
    const stop = listen((event) => {
      if (event.updateState) setState(event.updateState)
    })
    void local('updateState').then((snapshot) => setState((current) => current ?? snapshot))
    return stop
  }, [])
  if (!state) return null
  if (state.status === 'available' || state.status === 'ready') {
    const ready = state.status === 'ready'
    const label = ready ? 'Restart to install Workmat ' : 'Download Workmat '
    return (
      <button
        type="button"
        className="update-action"
        title={label + state.version}
        aria-label={label + state.version}
        disabled={disabled}
        onClick={() => local(ready ? 'restartToUpdate' : 'downloadUpdate')}
      >
        <Icon name={ready ? 'arrow-counter-clockwise' : 'download-simple'} />
        {ready ? 'Restart' : 'Download'}
      </button>
    )
  }
  if (state.status === 'downloading') {
    return (
      <span className="update-progress" role="status" title={'Downloading Workmat ' + state.version}>
        <Icon name="download-simple" />
        {state.percent == null ? 'Downloading…' : state.percent + '%'}
      </span>
    )
  }
  const checking = state.status === 'checking'
  const label = checking ? 'Checking for updates…' : 'Check for updates'
  return (
    <button
      type="button"
      className="check-updates"
      title={label}
      aria-label={label}
      aria-busy={checking}
      disabled={disabled || checking}
      onClick={() => local('checkForUpdates')}
    >
      <Icon name={checking ? 'arrow-counter-clockwise' : 'arrow-up'} />
    </button>
  )
}

export function Settings({ prefs, update, projects, systems, entry, open, close }: Props) {
  const [page, navigate] = useState(entry)
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const [configuration, setConfiguration] = useState<string>()
  const [rotated, rotating] = useState(false)
  const active = page === 'new' ? 'agents' : page
  const content = useRef<HTMLElement>(null)
  const isNew = page === 'new'
  const visit = (section: SettingsEntry) => {
    if (busy) return
    setConfiguration(undefined)
    rotating(false)
    fail('')
    navigate(section)
  }
  const back = () => (isNew ? visit('agents') : close())
  const run = async (task: () => Promise<void>) => {
    setBusy(true)
    fail('')
    try {
      await task()
    } catch (error) {
      fail(error instanceof Error ? error.message : 'The change could not be saved.')
    } finally {
      setBusy(false)
    }
  }
  const set = (action: string, args?: unknown) =>
    run(async () => {
      const { warning, ...next } = await local(action, args)
      update(next)
      if (warning) fail(warning)
    })
  const actions = { prefs, busy, run, set }
  const grant = (result: { settings: Prefs; client?: string; config?: unknown }, rotation = false) => {
    update(result.settings)
    if (result.client) {
      navigate('agents')
      tell(
        (rotation ? 'Key rotated. ' : 'Workmat added. ') +
          'Restart ' +
          result.client +
          ' to load the connection.',
      )
    } else {
      navigate('new')
      rotating(rotation)
      setConfiguration(JSON.stringify(result.config, null, 2))
    }
  }
  useLayoutEffect(() => {
    const el = content.current!
    el.scrollTop = 0
    el.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true })
  }, [page, configuration])

  const escRef = useRef({ busy, back })
  escRef.current = { busy, back }
  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
      if (document.querySelector('dialog[open]')) return
      event.preventDefault()
      if (!escRef.current.busy) escRef.current.back()
    }
    window.addEventListener('keydown', handle)
    return () => window.removeEventListener('keydown', handle)
  }, [])

  return (
    <div id="settingsPage">
      <aside className="settings-sidebar">
        <div className="brand">
          <Wordmark />
        </div>
        <button
          type="button"
          aria-label="Back to workspace"
          className="workspace-back"
          onClick={close}
          disabled={busy}
        >
          <Icon name="arrow-left" />
          Back to workspace{!isNew && <kbd>Esc</kbd>}
        </button>
        <nav aria-label="Settings">
          <div className="settings-label">Settings</div>
          {(Object.keys(sections) as Section[]).map((section) => (
            <button
              type="button"
              key={section}
              aria-current={active === section ? 'page' : undefined}
              disabled={busy}
              onClick={() => visit(section)}
            >
              <Icon name={sections[section].icon} />
              {sections[section].title}
            </button>
          ))}
        </nav>
        <small>
          Workmat {prefs.version}
          {prefs.updatable && <UpdateButton disabled={busy} />}
        </small>
      </aside>
      <main className="settings-scroll" aria-labelledby="preference-title" ref={content}>
        <div className="settings-content">
          {isNew && (
            <button className="back-agents" onClick={back} disabled={busy}>
              <Icon name="arrow-left" />
              Agent access
            </button>
          )}
          <h1 id="preference-title" tabIndex={-1}>
            {isNew
              ? configuration
                ? rotated
                  ? 'Key rotated'
                  : 'Connection created'
                : 'New connection'
              : sections[active].title}
          </h1>
          {page === 'general' && <General {...actions} />}
          {page === 'storage' && <Storage {...actions} projects={projects} open={open} />}
          {page === 'agents' && (
            <AgentAccess
              {...actions}
              grant={grant}
              projects={projects}
              systems={systems}
              create={() => visit('new')}
            />
          )}
          {isNew &&
            (configuration ? (
              <ConnectionResult config={configuration} done={back} />
            ) : (
              <ConnectionForm
                prefs={prefs}
                projects={projects}
                systems={systems}
                busy={busy}
                run={run}
                grant={grant}
                cancel={back}
              />
            ))}
          {page === 'shortcuts' && <Shortcuts />}
          {error && (
            <p className="settings-error" role="alert">
              <Icon name="warning-circle" />
              {error}
            </p>
          )}
        </div>
      </main>
    </div>
  )
}

// Two clipped copies of the same miniature show the device-controlled theme.
function Sample() {
  return (
    <svg viewBox="0 0 216 116" aria-hidden="true">
      <rect width="216" height="116" fill="var(--mini-bg)" />
      <path d="M0 0H216V21H58V116H0Z" fill="var(--mini-panel)" />
      <path d="M58 0V116M58 21H216" stroke="var(--mini-line)" />
      <rect x="9" y="9" width="31" height="4" rx="2" fill="var(--mini-fg)" />
      <rect x="67" y="9" width="23" height="3" rx="1.5" fill="var(--mini-fg)" opacity=".75" />
      <rect x="185" y="6" width="23" height="9" rx="2.5" fill="var(--mini-accent)" />
      <rect x="6" y="26" width="46" height="11" rx="3" fill="var(--mini-accent)" opacity=".19" />
      <rect x="10" y="30" width="27" height="3" rx="1.5" fill="var(--mini-accent)" />
      <path
        d="M11 46h32M11 59h25M11 72h29"
        stroke="var(--mini-fg)"
        strokeWidth="3"
        strokeLinecap="round"
        opacity=".28"
      />
      <rect x="78" y="36" width="79" height="57" rx="3" fill="var(--mini-panel)" stroke="var(--mini-line)" />
      <rect x="166" y="36" width="30" height="57" rx="3" fill="var(--mini-panel)" stroke="var(--mini-line)" />
      <g fill="var(--mini-accent)" opacity=".58">
        <path d="M84 66l14-13 8 7 15-15 17 17 6-5 7 9z" />
        <path d="M170 63l6-6 4 3 6-10 6 13z" />
      </g>
      <path
        d="M86 74h29M172 71h12"
        stroke="var(--mini-fg)"
        strokeWidth="3"
        strokeLinecap="round"
        opacity=".58"
      />
      <path
        d="M86 81h51M172 78h17"
        stroke="var(--mini-fg)"
        strokeWidth="2.5"
        strokeLinecap="round"
        opacity=".18"
      />
    </svg>
  )
}

function General({ prefs, set, run, busy }: SettingsActions) {
  return (
    <>
      <section className="preference-section">
        <h2>Appearance</h2>
        <p>Choose a theme for Workmat. System follows your device.</p>
        <div role="group" aria-label="Appearance" className="theme-choices">
          {['System', 'Light', 'Dark'].map((label) => {
            const theme = label.toLowerCase(),
              selected = prefs.theme === theme
            return (
              <button
                key={theme}
                disabled={busy}
                type="button"
                aria-pressed={selected}
                onClick={() => set('theme', { theme })}
              >
                <span className={'theme-preview preview-' + theme}>
                  <Sample />
                  {theme === 'system' && <Sample />}
                </span>
                <span className="theme-label">
                  {label}
                  {selected && <Icon name="check-bold" />}
                </span>
              </button>
            )
          })}
        </div>
      </section>
      <section className="preference-section settings-row">
        <div>
          <h2>Example projects</h2>
          <p>Explore five projects, including a website, a slide deck and a brand identity.</p>
        </div>
        <button
          disabled={busy}
          className="secondary-action"
          onClick={() =>
            run(async () => {
              await local('examples')
            })
          }
        >
          <Icon name="stack" />
          Load examples
        </button>
      </section>
    </>
  )
}

function Storage({
  prefs,
  set,
  run,
  busy,
  projects,
  open,
}: SettingsActions & Pick<Props, 'projects' | 'open'>) {
  const [latest, save] = useState<number>()
  const [sizes, measure] = useState<Record<string, number>>({})
  useEffect(() => {
    let active = true
    void local('sizes').then((next) => {
      if (active) measure(next)
    })
    return () => {
      active = false
    }
  }, [prefs.root, projects])
  useEffect(() => {
    let active = true
    local('latestBackup').then((time) => {
      if (active) save(time)
    })
    return () => {
      active = false
    }
  }, [prefs.root])
  return (
    <>
      <section className="preference-section">
        <h2>Library location</h2>
        <p>Workmat saves projects, design systems, assets, comments and revisions in this folder.</p>
        <div className="library-path">
          <Icon name="folder-open" />
          <span dir="auto">{prefs.root}</span>
          <button type="button" className="secondary-action" disabled={busy} onClick={() => set('move')}>
            Change folder
          </button>
        </div>
        <p>When you move the library, Workmat keeps the original copy.</p>
      </section>
      <ProjectSizes projects={projects} sizes={sizes} open={open} />
      <Trash key={prefs.root} busy={busy} run={run} sizes={sizes} />
      <section className="preference-section">
        <div className="settings-row">
          <div>
            <h2>Database backups</h2>
            <p>Workmat keeps the five most recent database backups in your library.</p>
          </div>
          <button
            type="button"
            className="secondary-action"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await local('backup')
                save(await local('latestBackup'))
                tell('Database backup saved.')
              })
            }
          >
            <Icon name="clock-counter-clockwise" />
            Back up database
          </button>
        </div>
        <div className="backup-note">
          <Icon name={latest ? 'check-circle' : 'clock'} />
          {latest
            ? 'Last backup · ' +
              new Date(latest).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
            : 'No database backups yet'}
        </div>
        <p>For a full backup, quit Workmat and copy the entire library, including the asset files.</p>
      </section>
    </>
  )
}

function ProjectSizes({
  projects,
  sizes,
  open,
}: Pick<Props, 'projects' | 'open'> & { sizes: Record<string, number> }) {
  const [oldest, sortOldest] = useState(false)
  const [expanded, expand] = useState(false)
  if (!projects.length) return null
  const size = (p: Project) => sizes[p.id] || 0
  const sorted = [...projects].sort((a, b) => (oldest ? a.updated - b.updated : size(b) - size(a)))
  const count = projects.length === 1 ? '1 project uses ' : projects.length + ' projects use '
  return (
    <section className="preference-section">
      <div className="settings-row">
        <div>
          <h2>Projects</h2>
          <p>
            {count + fileSize(projects.reduce((sum, p) => sum + size(p), 0))}, including saved revisions.
            Select a project to open it.
          </p>
        </div>
        <div className="scope-select">
          <select
            aria-label="Sort projects"
            value={oldest ? 'oldest' : 'largest'}
            onChange={(e) => sortOldest(e.target.value === 'oldest')}
          >
            <option value="largest">Largest first</option>
            <option value="oldest">Oldest change first</option>
          </select>
          <Icon name="caret-down" />
        </div>
      </div>
      <ul className="trash-list project-sizes">
        {sorted.slice(0, expanded ? undefined : 8).map((p) => (
          <li key={p.id}>
            <LibraryActions item={p}>
              <button type="button" onClick={() => open(p.id)}>
                <span>
                  {p.name}
                  <small>
                    {'Changed ' +
                      new Date(p.updated).toLocaleDateString(undefined, { dateStyle: 'medium' }) +
                      ' · ' +
                      p.revision +
                      (p.revision === 1 ? ' revision' : ' revisions')}
                  </small>
                </span>
                <data value={size(p)}>{fileSize(size(p))}</data>
              </button>
            </LibraryActions>
          </li>
        ))}
      </ul>
      {!expanded && projects.length > 8 && (
        <button type="button" className="loadMore" onClick={() => expand(true)}>
          Show all {projects.length} projects
        </button>
      )}
    </section>
  )
}

function Trash({
  busy,
  run,
  sizes,
}: Pick<SettingsActions, 'busy' | 'run'> & { sizes: Record<string, number> }) {
  const [entries, setEntries] = useState<LibraryItem[]>()
  useEffect(() => {
    let active = true
    const load = async () => {
      const [projects, systems] = await Promise.all([
        all('project_list', { archived: true }),
        call('system_list', { archived: true }),
      ])
      if (active) setEntries([...projects.items, ...latestSystems(systems.items)])
    }
    void load()
    const stop = listen((event) => {
      if (['project_manage', 'system_publish', 'system_import', 'project_import'].includes(event.kind))
        void load()
    })
    return () => {
      active = false
      stop()
    }
  }, [])
  return (
    <section className="preference-section">
      <h2>Trash</h2>
      {entries &&
        (entries.length ? (
          <>
            <p>
              Projects in Trash still use disk space. Restore an item with all its saved versions, or
              permanently delete a project to free its space.
            </p>
            <ul className="trash-list">
              {entries.map((entry) => {
                const kind = 'revision' in entry ? 'Project' : 'Design system'
                return (
                  <li key={kind + entry.id}>
                    <span>
                      {entry.name}
                      <small>
                        {kind === 'Project' && sizes[entry.id]
                          ? kind + ' · ' + fileSize(sizes[entry.id])
                          : kind}
                      </small>
                    </span>
                    <button
                      disabled={busy}
                      aria-label={'Restore ' + entry.name}
                      onClick={() =>
                        run(async () => {
                          await changeTrash(entry, 'recover')
                          tell('Restored “' + entry.name + '”.')
                        })
                      }
                    >
                      Restore
                    </button>
                    {kind === 'Project' && (
                      <button
                        className="purge"
                        disabled={busy}
                        aria-label={'Permanently delete ' + entry.name}
                        onClick={() =>
                          run(async () => {
                            if (await local('purge', { id: entry.id }))
                              tell('Permanently deleted “' + entry.name + '”.')
                          })
                        }
                      >
                        Delete permanently
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          </>
        ) : (
          <p>No deleted projects or design systems.</p>
        ))}
    </section>
  )
}

function Shortcuts() {
  const mod = mac ? '⌘' : 'Ctrl'
  const rows = (list: string[][]) => (
    <dl className="key-list">
      {list.map(([action, ...keys]) => (
        <div key={action}>
          <dt>{action}</dt>
          <dd>
            {keys.map((key) => (
              <kbd key={key}>{key}</kbd>
            ))}
          </dd>
        </div>
      ))}
    </dl>
  )
  return (
    <>
      <section className="preference-section">
        <h2>Workspace</h2>
        {rows([
          ['Find a project or design system', mod, 'K'],
          ['Import a file', mod, 'O'],
          ['Open settings', mod, ','],
          ['Open the actions menu for a focused item', 'Shift', 'F10'],
          ['Go back', 'Esc'],
        ])}
      </section>
      <section className="preference-section">
        <h2>Canvas</h2>
        {rows([
          ['Interact with HTML', 'V'],
          ['Pan', 'H'],
          ['Pan temporarily', 'Hold Space'],
          ['Add a comment', 'C'],
          ['Send a comment', mod, 'Enter'],
          ['Fit canvas', '0'],
          ['Zoom in or out', '+', '−'],
          ['Canvas shortcuts and items', '?'],
        ])}
      </section>
      <section className="preference-section">
        <h2>Presentation</h2>
        {rows([
          ['Previous slide', '←'],
          ['Next slide', '→'],
          ['Exit presentation', 'Esc'],
        ])}
      </section>
    </>
  )
}

function ConnectionResult({ config, done }: { config: string; done: () => void }) {
  return (
    <section className="preference-section">
      <div className="settings-row">
        <h2>MCP configuration</h2>
        <button
          type="button"
          className="secondary-action"
          onClick={async () => {
            await local('copyConfiguration', { text: config })
            tell('Configuration copied.')
          }}
        >
          <Icon name="copy" />
          Copy again
        </button>
      </div>
      <p>
        Paste the copied configuration into your MCP client and restart it. Keep it private. Workmat shows it
        only here.
      </p>
      <textarea
        aria-label="MCP configuration"
        className="connection-config"
        readOnly
        spellCheck={false}
        value={config}
        onFocus={(e) => e.target.select()}
      />
      <div className="setting-actions">
        <button className="primary" onClick={done}>
          Done
        </button>
      </div>
    </section>
  )
}
