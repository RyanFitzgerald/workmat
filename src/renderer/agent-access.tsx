import { useEffect, useState, type FormEvent } from 'react'
import { Icon, local, tell, type Prefs } from './common'
import type { Library, SettingsActions } from './settings'
import { clients, type ClientId } from '../core/clients'
import type { SkillStatus } from '../desktop/skills'
import type { Grant } from '../core/contract'

const permissions = {
  projects: [
    ['read', 'View projects'],
    ['write', 'Edit projects'],
    ['review', 'Review comments and ask questions'],
    ['export', 'Export projects'],
  ],
  systems: [
    ['systemRead', 'Read systems'],
    ['draft', 'Edit drafts'],
    ['publish', 'Publish systems'],
    ['systemExport', 'Export systems'],
  ],
}
const kinds = ['projects', 'systems'] as const
const titles = { projects: 'Projects', systems: 'Design systems' }
type Kind = (typeof kinds)[number]
const all = (kind: Kind) => 'All ' + titles[kind].toLowerCase()
const scopeText = (kind: Kind, client: Grant, library: Library) => {
  if (!permissions[kind].some(([right]) => client.rights.includes(right)))
    return 'No ' + titles[kind].toLowerCase()
  const ids = client[kind]
  if (!ids) return all(kind)
  return ids
    .map((id) => library[kind].find((entry) => entry.id === id)?.name || 'Unavailable (' + id + ')')
    .join(', ')
}

type GrantAction = {
  grant: (result: { settings: Prefs; client?: string; config?: unknown }, rotation?: boolean) => void
}
function Connections({
  prefs,
  projects,
  systems,
  set,
  busy,
  run,
  grant,
}: Library & SettingsActions & GrantAction) {
  const [expanded, expand] = useState<string>()
  const [confirm, ask] = useState<'rotate' | 'revoke'>()
  return (
    <div className="client-list">
      {prefs.clients.map((client) => {
        const open = expanded === client.id
        const scopes = kinds.map((kind) => scopeText(kind, client, { projects, systems }))
        return (
          <div className="client-item" key={client.id}>
            <button
              className="client-summary"
              type="button"
              aria-expanded={open}
              onClick={() => {
                expand(open ? undefined : client.id)
                ask(undefined)
              }}
            >
              <Icon name="terminal-window" cls="client-icon" />
              <span>
                <strong>{client.label}</strong>
                <span>{scopes.join(' · ')}</span>
              </span>
              <Icon name={open ? 'caret-up' : 'caret-down'} />
            </button>
            {open && (
              <div className="client-permissions">
                {kinds.map((kind) => (
                  <div key={kind}>
                    <h3>{titles[kind]}</h3>
                    <p>
                      {permissions[kind]
                        .filter(([right]) => client.rights.includes(right))
                        .map(([, label]) => label)
                        .join(' · ') || 'No access'}
                    </p>
                  </div>
                ))}
                <h3>Connection</h3>
                <p>
                  {client.connection.path
                    ? 'Managed by Workmat · Protected key'
                    : client.connection.kind === 'token'
                      ? 'Manual setup · Bearer token'
                      : 'Manual setup · Protected key'}
                </p>
                <div className="revoke-client">
                  {confirm ? (
                    <>
                      <span>
                        {confirm === 'rotate'
                          ? 'Replace the key for ' + client.label + '? The current key will stop working.'
                          : 'Disconnect ' + client.label + '? Its key will stop working.'}
                      </span>
                      <button className="quiet" disabled={busy} onClick={() => ask(undefined)}>
                        Cancel
                      </button>
                      {confirm === 'rotate' ? (
                        <button
                          disabled={busy}
                          className="primary"
                          onClick={() =>
                            run(async () => {
                              const result = await local('rotate', { id: client.id })
                              ask(undefined)
                              grant(result, true)
                            })
                          }
                        >
                          Replace key
                        </button>
                      ) : (
                        <button
                          className="revoke"
                          disabled={busy}
                          onClick={() => set('revoke', { id: client.id })}
                        >
                          Revoke access
                        </button>
                      )}
                    </>
                  ) : (
                    <>
                      <button className="quiet" disabled={busy} onClick={() => ask('rotate')}>
                        Rotate key
                      </button>
                      <button className="revoke" disabled={busy} onClick={() => ask('revoke')}>
                        Revoke connection
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

export function AgentAccess({
  create,
  ...props
}: Library & SettingsActions & GrantAction & { create: () => void }) {
  const { prefs, run, set, busy } = props
  const endpoint = 'http://127.0.0.1:' + prefs.port + '/mcp'
  return (
    <>
      <section className="preference-section">
        <div className="settings-row">
          <div>
            <h2>Connections</h2>
            <p>Connect an agent and choose what it can read or change.</p>
          </div>
          <button className="primary" disabled={busy} onClick={create}>
            <Icon name="plus" />
            New connection
          </button>
        </div>
        {prefs.clients.length ? (
          <Connections {...props} />
        ) : (
          <div className="no-clients">
            <Icon name="terminal-window" cls="client-icon" />
            No agents have access to this workspace.
          </div>
        )}
      </section>
      <AgentSkill busy={busy} run={run} />
      <section className="preference-section">
        <div className="settings-row">
          <div>
            <h2 id="http-label">Local HTTP server</h2>
            <p id="http-hint">
              Workmat uses stdio by default. Enable HTTP for clients that need a local URL.
            </p>
          </div>
          <button
            role="switch"
            type="button"
            aria-labelledby="http-label"
            aria-describedby="http-hint"
            className="server-switch"
            disabled={busy}
            aria-checked={!!prefs.port}
            onClick={() => set('http', { port: prefs.port ? 0 : 39871 })}
          >
            <span />
          </button>
        </div>
        {!!prefs.port && (
          <>
            <div className="endpoint">
              <code>{endpoint}</code>
              <button
                className="ib sm"
                aria-label="Copy server URL"
                title="Copy server URL"
                onClick={() =>
                  run(async () => {
                    await local('copyEndpoint')
                    tell('Server URL copied.')
                  })
                }
              >
                <Icon name="copy" />
              </button>
            </div>
            <p>Create an Other client connection with a bearer token for HTTP.</p>
          </>
        )}
      </section>
      <section className="preference-section">
        <div className="settings-row">
          <div>
            <h2>Command line</h2>
            <p>
              {prefs.cli.installed
                ? 'Workmat keeps this command up to date when the app moves.'
                : 'Workmat installs the command when you connect an agent.'}
            </p>
          </div>
          <button className="secondary-action" disabled={busy} onClick={() => set('installLauncher')}>
            {prefs.cli.installed ? 'Repair command' : 'Install command'}
          </button>
        </div>
        {prefs.cli.installed && (
          <div className="endpoint">
            <code title={prefs.cli.command}>{prefs.cli.display}</code>
            <button
              className="ib sm"
              aria-label="Copy command"
              onClick={() =>
                run(async () => {
                  await local('copyCommand')
                  tell('Command copied.')
                })
              }
            >
              <Icon name="copy" />
            </button>
          </div>
        )}
        {prefs.cli.installed && (
          <div className="terminal-path">
            <p>
              {prefs.cli.onPath
                ? 'Run workmat mcp --stdio from a new terminal.'
                : 'Agents use the full path. Add the folder to PATH to use workmat in a terminal.'}
            </p>
            {!prefs.cli.onPath && (
              <button type="button" className="textLink" disabled={busy} onClick={() => set('enableCommand')}>
                Add to PATH
              </button>
            )}
          </div>
        )}
      </section>
    </>
  )
}

function AgentSkill({ busy, run }: Pick<SettingsActions, 'busy' | 'run'>) {
  const [destinations, setDestinations] = useState<SkillStatus[]>([])
  useEffect(() => {
    const refresh = () =>
      local('skillStatus')
        .then(setDestinations)
        .catch(() => tell('Could not check the skill folders.'))
    void refresh()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [])
  const install = (target: SkillStatus['target']) =>
    run(async () => {
      try {
        if (await local('installSkill', { target }))
          tell('Workmat skill installed. Start a new agent session to use it.')
      } finally {
        setDestinations(await local('skillStatus'))
      }
    })
  return (
    <section className="preference-section agent-skill" aria-labelledby="skill-title">
      <div className="settings-row">
        <div>
          <h2 id="skill-title">Workmat skill</h2>
          <p>
            Give your agent instructions for using the canvas, design systems and comments. This does not
            change its permissions.
          </p>
        </div>
        <button
          type="button"
          className="textLink"
          disabled={busy}
          onClick={() =>
            run(async () => {
              if (await local('saveSkill'))
                tell('Saved SKILL.md. Put it in the workmat skill folder of your agent.')
            })
          }
        >
          <Icon name="download-simple" />
          Save skill
        </button>
      </div>
      <div className="skill-targets">
        {destinations.map(({ target, state, path }) => {
          const name = target === 'claude' ? 'Claude Code' : 'Codex and other agents'
          const action = state === 'different' ? 'Replace' : 'Install'
          return (
            <div className="settings-row skill-target" key={target}>
              <div>
                <strong>{name}</strong>
                <code>{path}</code>
                {state === 'blocked' && <p>Cannot install here. Use Save skill for manual setup.</p>}
              </div>
              {state === 'installed' ? (
                <span className="skill-installed">
                  <Icon name="check-circle" />
                  Installed
                </span>
              ) : (
                state !== 'blocked' && (
                  <button
                    type="button"
                    className="secondary-action"
                    aria-label={action + ' skill for ' + name}
                    disabled={busy}
                    onClick={() => install(target)}
                  >
                    {action}
                    {state === 'different' ? '…' : ''}
                  </button>
                )
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}

type FormProps = Library &
  Pick<SettingsActions, 'busy' | 'run' | 'prefs'> &
  GrantAction & {
    cancel: () => void
  }
export function ConnectionForm({ projects, systems, busy, run, grant, cancel, prefs }: FormProps) {
  const options = { ...clients, manual: 'Other client' }
  const [kind, pick] = useState<ClientId | 'manual'>('claude')
  const [token, useToken] = useState(false)
  const managed = kind !== 'manual'
  const existing = managed && prefs.clients.some((c) => c.connection.kind === kind)
  const nameForClient = managed ? clients[kind] : undefined
  const [name, setName] = useState('')
  const [rights, allow] = useState(['read', 'write', 'review', 'systemRead'])
  const [scope, select] = useState({ projects: '', systems: '' })
  const library = { projects, systems }
  const unavailable = (kind: Kind) => scope[kind] && !library[kind].some((entry) => entry.id === scope[kind])
  const canCreate =
    !existing &&
    !!(nameForClient || name.trim()) &&
    !busy &&
    !!rights.length &&
    !kinds.some((kind) => rights.includes(permissions[kind][0][0]) && unavailable(kind))
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!canCreate) return
    const grantScope = (kind: Kind) => {
      if (!rights.includes(permissions[kind][0][0])) return []
      return scope[kind] ? [scope[kind]] : null
    }
    void run(async () => {
      const result = await local('grant', {
        label: nameForClient || name.trim(),
        kind: !managed && token ? 'token' : kind,
        rights,
        projects: grantScope('projects'),
        systems: grantScope('systems'),
      })
      grant(result)
    })
  }
  return (
    <form className="access-form" onSubmit={submit}>
      <h2>Client</h2>
      <div className="client-options" role="group" aria-label="MCP client">
        {(Object.keys(options) as (keyof typeof options)[]).map((id) => (
          <button key={id} type="button" aria-pressed={kind === id} disabled={busy} onClick={() => pick(id)}>
            {options[id]}
          </button>
        ))}
      </div>
      {managed ? (
        <div className="setup-location">
          {existing ? (
            <p>{nameForClient} already has a connection. Open Agent access to rotate or revoke its key.</p>
          ) : (
            <>
              <p>
                Workmat will add a server to your {nameForClient} settings and protect its key on this device.
              </p>
              <code>{prefs.destinations[kind]}</code>
            </>
          )}
        </div>
      ) : (
        <div className="client-field">
          <label htmlFor="client-name">Client name</label>
          <input
            id="client-name"
            name="client"
            required
            type="text"
            autoComplete="off"
            placeholder="e.g. Claude Code"
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
          />
          <label className="grant-permission">
            <input type="checkbox" checked={token} onChange={(e) => useToken(e.target.checked)} />
            <Icon name="check-bold" />
            Use a bearer token for HTTP
          </label>
          {token && (
            <p className="privacy-note">
              The copied configuration will contain a private key. Keep it out of shared files.
            </p>
          )}
        </div>
      )}
      <h2>Permissions</h2>
      <div className="scope-grid">
        {kinds.map((kind) => {
          const list = permissions[kind]
          const read = list[0][0]
          const enabled = rights.includes(read)
          const toggle = (key: string, checked: boolean) => {
            if (checked) allow([...rights, key])
            else if (key === read) allow(rights.filter((r) => !list.some(([id]) => r === id)))
            else allow(rights.filter((r) => r !== key))
          }
          return (
            <div role="group" aria-label={titles[kind]} className="scope-group" key={kind}>
              <label htmlFor={'scope-' + kind}>{titles[kind]}</label>
              <div className="scope-select">
                <select
                  id={'scope-' + kind}
                  value={scope[kind]}
                  disabled={!enabled}
                  onChange={(e) => select({ ...scope, [kind]: e.target.value })}
                >
                  <option value="">{all(kind)}</option>
                  {unavailable(kind) && (
                    <option disabled value={scope[kind]}>
                      Unavailable
                    </option>
                  )}
                  {library[kind].map((entry) => (
                    <option value={entry.id} key={entry.id}>
                      {entry.name}
                    </option>
                  ))}
                </select>
                <Icon name="caret-down" />
              </div>
              {list.map(([key, label]) => (
                <label className="grant-permission" key={key}>
                  <input
                    type="checkbox"
                    disabled={!enabled && key !== read}
                    checked={rights.includes(key)}
                    onChange={(e) => toggle(key, e.target.checked)}
                  />
                  <Icon name="check-bold" />
                  {label}
                </label>
              ))}
            </div>
          )
        })}
      </div>
      <p className="privacy-note">
        <Icon name="info" />
        An agent can send content it reads to its provider. Grant only the access it needs.
      </p>
      <div className="setting-actions">
        <button type="button" className="quiet" disabled={busy} onClick={cancel}>
          Cancel
        </button>
        <button className="primary" disabled={!canCreate} type="submit">
          {managed ? (
            'Connect ' + nameForClient
          ) : (
            <>
              <Icon name="copy" />
              Create and copy configuration
            </>
          )}
        </button>
      </div>
    </form>
  )
}
