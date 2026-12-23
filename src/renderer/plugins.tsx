import { useState, type FormEvent } from 'react'
import type { PluginRun, PluginState } from '../core/plugins'
import type { Placed } from '../core/geometry'
import { Btn, call, elapsed, Icon, local, Modal, tell, type Selection } from './common'
import './plugins.css'

const rights = { write: 'edit', review: 'comment on' } as const
function accessText(access: string[]) {
  const verbs = [
    'view',
    ...(['write', 'review'] as const).filter((r) => access.includes(r)).map((r) => rights[r]),
  ]
  const list = verbs.length > 2 ? verbs.slice(0, -1).join(', ') + ' and ' + verbs.at(-1) : verbs.join(' and ')
  return (
    `It can ${list} the project you run it in` +
    (access.includes('systemRead') ? ', and read its design system' : '') +
    '. It cannot use the internet or your files.'
  )
}
export type Mark = { n: number; itemId: string; area: number[]; title: string }
export const problems = (run?: PluginRun) => (run?.findings || []).filter((f) => !f.pass)
// The canvas shows the marks of the open plugin's latest run while they still match the page.
export function marksOf(plugin?: PluginState): Mark[] {
  if (!plugin?.on) return []
  const run = Object.values(plugin.runs).sort((a, b) => b.at - a.at)[0]
  if (!run || run.stale) return []
  return problems(run).flatMap(({ area, itemId, title }, i) =>
    area && itemId ? { n: i + 1, itemId, area, title } : [],
  )
}
type Action = PluginState['manifest']['actions'][string]
type Shared = {
  selection: Selection
  frame?: Placed
  reload: () => Promise<unknown>
  show: (ids: string[], area?: number[]) => void
}

function Result({ run, show }: { run: PluginRun; show: Shared['show'] }) {
  const failed = problems(run),
    passed = (run.findings || []).filter((f) => f.pass)
  if (run.error)
    return (
      <p className="pluginError" role="alert">
        {run.error}
      </p>
    )
  return (
    <div className="pluginResult" role="status">
      <b>{run.message}</b>
      <span className="hint">
        {run.auto ? 'Ran when the page changed,' : run.by + ' ran this'}{' '}
        {elapsed(run.at) === 'now' ? 'just now' : elapsed(run.at) + ' ago'}
        {run.stale ? '. The page has changed since.' : ''}
      </span>
      {!!run.changed.length && (
        <button type="button" className="textLink" onClick={() => show(run.changed)}>
          Show on canvas <Icon name="arrow-right" />
        </button>
      )}
      {!!run.findings?.length && (
        <ol>
          {failed.map((f, i) => (
            <li key={i}>
              <button type="button" disabled={!f.itemId} onClick={() => show([f.itemId!], f.area)}>
                <span className="markNo">{i + 1}</span>
                <span>
                  {f.title}
                  {f.detail && <small>{f.detail}</small>}
                </span>
              </button>
            </li>
          ))}
          {passed.map((f, i) => (
            <li key={'pass' + i} className="passed">
              <Icon name="check" />
              <span>
                {f.title}
                {f.detail && <small>{f.detail}</small>}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

function ActionForm({
  plugin,
  name,
  action,
  selection,
  frame,
  reload,
  show,
}: Shared & { plugin: PluginState; name: string; action: Action }) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const run = plugin.runs[name]
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const input = Object.fromEntries(
      Object.entries(action.input).map(([key, f]) => {
        const v = form.get(key)
        return [key, f.type === 'boolean' ? v !== null : f.type === 'number' ? Number(v) : String(v)]
      }),
    )
    setBusy(true)
    setError('')
    try {
      await call('plugin_call', {
        ...selection,
        pluginId: plugin.id,
        action: name,
        itemId: action.frame ? frame?.id : undefined,
        input,
      })
    } catch (e: any) {
      setError(e.message)
    } finally {
      await reload()
      setBusy(false)
    }
  }
  return (
    <form className="pluginAction" onSubmit={submit}>
      {Object.entries(action.input).map(([key, f]) => {
        const label = f.title || key.replaceAll('_', ' ')
        if (f.type === 'boolean')
          return (
            <label key={key} className="check">
              <input type="checkbox" name={key} defaultChecked={f.default === true} />
              {label}
            </label>
          )
        return (
          <label key={key}>
            {label}
            {f.enum ? (
              <select className="field" name={key} defaultValue={String(f.default ?? f.enum[0])}>
                {f.enum.map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            ) : (
              <input
                className="field"
                name={key}
                type={f.type === 'number' ? 'number' : 'text'}
                step="any"
                min={f.min}
                max={f.max}
                required={f.type === 'number'}
                defaultValue={f.default === undefined ? '' : String(f.default)}
              />
            )}
          </label>
        )
      })}
      <button className="primary" disabled={busy || (action.frame && !frame)}>
        {busy ? 'Running…' : action.title}
      </button>
      <p className="toolName">
        <Icon name="plugs-connected" />
        Agents call this as <code>{name}</code>
      </p>
      {action.auto && (
        <label className="check">
          <input
            type="checkbox"
            defaultChecked={plugin.auto.includes(name)}
            onChange={async (e) => {
              await local('pluginAuto', { id: plugin.id, action: name, on: e.target.checked })
              await reload()
            }}
          />
          Run when the selected page changes
        </label>
      )}
      {error ? (
        <p className="pluginError" role="alert">
          {error}
        </p>
      ) : (
        run && !busy && <Result {...{ run, show }} />
      )}
    </form>
  )
}

export function Plugins({
  plugins,
  open,
  setOpen,
  frames,
  pick,
  close,
  ...shared
}: Shared & {
  plugins: PluginState[]
  open?: string
  setOpen: (id?: string) => void
  frames: Placed[]
  pick: (id: string) => void
  close: () => void
}) {
  const [code, view] = useState<{ name: string; source: string }>()
  const { frame, reload } = shared
  const turn = async (p: PluginState, on: boolean) => {
    try {
      await local('pluginSwitch', { id: p.id, digest: p.digest, on })
      setOpen(on ? p.id : undefined)
    } finally {
      await reload()
    }
  }
  const viewCode = async (p: PluginState) =>
    view({ name: (p.review || p).manifest.name, source: await local('pluginSource', { id: p.id }) })
  // New versions come first. The user has to look at those.
  const rows = [...plugins].sort((a, b) => Number(!!b.review) - Number(!!a.review))
  return (
    <aside id="drawer" className="plugins" aria-label="Plugins">
      <div className="row">
        <h2>Plugins</h2>
        <Btn
          cls="sm"
          name="plus"
          label="Add a plugin file"
          onClick={async () => {
            const id = await local('pluginAdd')
            if (id) await reload()
          }}
        />
        <Btn cls="sm" name="x" label="Close plugins" onClick={close} />
      </div>
      <label className="pluginFrame">
        <Icon name={frame && frame.world[2] < 500 ? 'device-mobile' : 'desktop'} />
        <select
          aria-label="Selected frame"
          value={frame?.id || ''}
          disabled={!frames.length}
          onChange={(e) => pick(e.target.value)}
        >
          {!frames.length && <option value="">No frames yet</option>}
          {frames.map((i) => (
            <option key={i.id} value={i.id}>
              {i.name || i.id}
            </option>
          ))}
        </select>
        <span className="hint">Selected frame</span>
        <Icon name="caret-down" />
      </label>
      {rows.map((p) => {
        const { name, description, icon, actions, access } = p.manifest
        const expanded = open === p.id
        const next = p.review?.manifest
        return (
          <section key={p.id} className={'plugin ' + (p.review ? 'review' : '')} data-plugin={p.id}>
            <div className="pluginHead">
              <button aria-expanded={expanded} onClick={() => setOpen(expanded ? undefined : p.id)}>
                <Icon name={Object.hasOwn(window.icons, icon) ? icon : 'squares-four'} />
                <span>
                  <b>{name}</b>
                  <small>
                    {next
                      ? p.by === 'You'
                        ? p.review!.update
                          ? 'Update added from a file'
                          : 'New, added from a file'
                        : `${p.review!.update ? 'Updated' : 'New, made'} by ${p.by}`
                      : description}
                  </small>
                </span>
              </button>
              {(p.on || !next) && (
                <button
                  role="switch"
                  aria-checked={p.on}
                  aria-label={name}
                  title={p.on ? 'Turn off' : 'Turn on'}
                  className="server-switch"
                  onClick={() => turn(p, !p.on)}
                >
                  <span />
                </button>
              )}
            </div>
            {next && (
              <div className="pluginBody">
                <p>
                  {next.description}. {accessText(next.access)}
                  {p.on && ' The version you use now keeps running until you accept this one.'}
                </p>
                <div className="pluginButtons">
                  <button className="primary" onClick={() => turn(p, true)}>
                    {p.on ? 'Accept update' : 'Turn on'}
                  </button>
                  <button className="secondary" onClick={() => viewCode(p)}>
                    View code
                  </button>
                  {!p.on && (
                    <button className="quiet" onClick={() => remove(p, reload)}>
                      Remove
                    </button>
                  )}
                </div>
              </div>
            )}
            {expanded && (p.on || !next) && (
              <div className="pluginBody">
                {p.on ? (
                  Object.entries(actions).map(([key, action]) => (
                    <ActionForm key={key} name={key} plugin={p} action={action} {...shared} />
                  ))
                ) : (
                  <p>{accessText(access)}</p>
                )}
                {!next && (
                  <div className="pluginLinks">
                    <button onClick={() => viewCode(p)}>View code</button>
                    <button onClick={() => local('pluginSave', { id: p.id })}>Save a copy</button>
                    {!p.builtIn && <button onClick={() => remove(p, reload)}>Remove</button>}
                  </div>
                )}
              </div>
            )}
          </section>
        )
      })}
      <p className="pluginHint">Ask your agent to make a plugin, or add a file someone shared with you.</p>
      {code && (
        <Modal title={code.name} cls="codeDialog" close={() => view(undefined)}>
          <pre tabIndex={0}>{code.source}</pre>
        </Modal>
      )}
    </aside>
  )
}
async function remove(p: PluginState, reload: Shared['reload']) {
  if (await local('pluginRemove', { id: p.id })) tell(p.manifest.name + ' removed.')
  await reload()
}
