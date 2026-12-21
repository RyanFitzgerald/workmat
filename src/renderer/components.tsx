import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { System } from '../core/systems'
import {
  bundleApproved,
  componentInfo,
  humanName,
  label,
  type ComponentInfo,
  type ComponentProps,
  type Field,
} from '../core/components'
import { Icon, local, tell, type Prefs } from './common'

type Sample = { systemId: string; version: string; digest: string; component: string; props: ComponentProps }

// Each visible example runs in a separate sandbox. Release its document as it leaves the page.
function Preview({ name, sample }: { name: string; sample: Sample }) {
  const box = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const [height, size] = useState(144)
  const [visible, show] = useState(false)
  const [url, set] = useState('')
  const [error, fail] = useState('')
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => show(entry.isIntersecting), {
      root: document.getElementById('systemScroll'),
      rootMargin: '200px 0px',
    })
    observer.observe(box.current!)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (!visible) {
      set('')
      return
    }
    let active = true,
      current = ''
    const load = async () => {
      try {
        const result = await local('systemSample', sample)
        if (!active) return void local('drop', { url: result.url })
        current = result.url
        fail('')
        set(current)
      } catch (e) {
        if (active) fail(e instanceof Error ? e.message : 'Preview unavailable.')
      }
    }
    const resize = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow || e.data?.workmat !== 'sampleSize')
        return
      const h = e.data.height
      if (Number.isFinite(h)) size(Math.min(440, Math.max(144, Math.ceil(h) + 48)))
    }
    window.addEventListener('message', resize)
    const timer = window.setTimeout(load, 100)
    return () => {
      active = false
      window.clearTimeout(timer)
      window.removeEventListener('message', resize)
      if (current) void local('drop', { url: current })
    }
  }, [sample, visible])
  return (
    <div ref={box} className="sample-view" style={{ height }}>
      {error ? (
        <span role="alert">{error}</span>
      ) : (
        visible &&
        url && (
          <iframe title={name + ' preview'} className="spec" sandbox="allow-scripts" src={url} ref={frame} />
        )
      )}
    </div>
  )
}

function Property({
  name,
  spec,
  value,
  required,
  change,
}: {
  name: string
  spec: Field
  value: unknown
  required: boolean
  change: (value: unknown) => void
}) {
  const choices = Array.isArray(spec.enum) ? spec.enum : []
  const type = spec.type || typeof value
  const text = label(spec.title) || humanName(name)
  const [invalid, flag] = useState(false)
  const description = label(spec.description)
  return (
    <label className="component-field">
      <span>
        {text}
        {required && <small>Required</small>}
      </span>
      {choices.length ? (
        <select
          value={choices.findIndex((c) => c === value)}
          onChange={(e) => change(choices[Number(e.target.value)])}
        >
          <option value="-1" disabled>
            Choose a value
          </option>
          {choices.map((v, i) => (
            <option value={i} key={i}>
              {typeof v === 'string' ? v.charAt(0).toUpperCase() + v.slice(1) : String(v)}
            </option>
          ))}
        </select>
      ) : type === 'boolean' ? (
        <input type="checkbox" checked={!!value} onChange={(e) => change(e.target.checked)} />
      ) : type === 'array' || type === 'object' ? (
        <textarea
          defaultValue={JSON.stringify(value, null, 2)}
          spellCheck={false}
          aria-invalid={invalid}
          aria-label={text}
          onChange={(e) => {
            try {
              const next = JSON.parse(e.target.value)
              const valid =
                next !== null && typeof next === 'object' && Array.isArray(next) === (type === 'array')
              flag(!valid)
              if (valid) change(next)
            } catch {
              flag(true)
            }
          }}
        />
      ) : (
        <input
          type={type === 'integer' || type === 'number' ? 'number' : 'text'}
          value={String(value ?? '')}
          onChange={(e) =>
            change(
              e.target.type === 'number'
                ? e.target.value === ''
                  ? undefined
                  : e.target.valueAsNumber
                : e.target.value,
            )
          }
        />
      )}
      {description && <small>{description}</small>}
      {invalid && <small role="alert">Enter a JSON {type}. The preview shows the last valid value.</small>}
    </label>
  )
}

function Example({ s, info, approved }: { s: System; info: ComponentInfo; approved: boolean }) {
  const [open, toggle] = useState(false)
  const [values, edit] = useState(info.initial)
  const [reset, increment] = useState(0)
  const sample = useMemo(
    () => ({ systemId: s.id, version: s.version, digest: s.digest, component: info.key, props: values }),
    [s, info.key, values],
  )
  const missing = info.required.filter(
    (k) => typeof k === 'string' && (!Object.hasOwn(values, k) || values[k] === undefined),
  )
  return (
    <section className="component-example" aria-label={info.name}>
      <div className="example-top">
        <div className="example-name">
          <h3>{info.name}</h3>
          <code>{info.key}</code>
        </div>
        <div className="example-actions">
          {!!info.fields.length && (
            <button aria-expanded={open} onClick={() => toggle(!open)}>
              <Icon name="sliders-horizontal" /> Properties <Icon name={open ? 'caret-up' : 'caret-down'} />
            </button>
          )}
          <button
            disabled={!!missing.length}
            onClick={async () => {
              await local('copyComponent', sample)
              tell('Copied HTML for ' + info.name + '.')
            }}
          >
            <Icon name="copy" />
            Copy HTML
          </button>
        </div>
      </div>
      {info.description && <p className="component-description">{info.description}</p>}
      {approved &&
        (missing.length ? (
          <p className="sample-message">Set {missing.join(', ')} in Properties to preview this component.</p>
        ) : (
          <Preview name={info.name} sample={sample} />
        ))}
      {open && (
        <div className="component-options">
          <div className="component-fields" key={reset}>
            {info.fields.map(([name, spec]) => (
              <Property
                key={name}
                name={name}
                spec={spec}
                required={info.required.includes(name)}
                value={values[name]}
                change={(v) => edit({ ...values, [name]: v })}
              />
            ))}
          </div>
          <div className="component-reset">
            <span>Changes affect only this preview and its copied HTML.</span>
            <button
              onClick={() => {
                edit(info.initial)
                increment(reset + 1)
              }}
            >
              <Icon name="arrow-counter-clockwise" />
              Reset
            </button>
          </div>
        </div>
      )}
    </section>
  )
}

export function Components({
  builtIn,
  s,
  p,
  update,
  children,
}: {
  s: System
  builtIn: boolean
  p: Prefs
  update: (p: Prefs) => void
  children: ReactNode
}) {
  const allow = builtIn ? !p.disabledStarters?.includes(s.digest) : bundleApproved(p.approved, s)
  const [query, search] = useState(''),
    [category, filter] = useState('')
  const list = useMemo(() => {
    const c = s.manifest.components
    return (c.exports as string[]).map((key) => componentInfo(key, c.props[key]))
  }, [s])
  const groups = [...new Set(list.map((c) => c.category).filter(Boolean))]
  const results = list.filter(
    (c) =>
      (!category || c.category === category) &&
      [c.name, c.key, c.category, c.description].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  )
  const changeApproval = async () =>
    update(await local('approve', { systemId: s.id, version: s.version, digest: s.digest, allow: !allow }))
  return (
    <>
      <div className="sectionTitle component-title">
        <h2>
          Components <small>{list.length}</small>
        </h2>
        <div className="component-tools">
          {children}
          <label title="Allow this component code in previews and linked projects">
            Live previews
            <button
              className="server-switch"
              role="switch"
              aria-checked={allow}
              aria-label="Live previews"
              onClick={changeApproval}
            >
              <span />
            </button>
          </label>
        </div>
      </div>
      {!allow && !builtIn && (
        <div className="component-permission">
          <Icon name="info" />
          <span>
            Review the script before you allow it to run here and in linked projects. Style and token changes
            keep the approval.
          </span>
          <button onClick={changeApproval}>Review and allow</button>
        </div>
      )}
      {(list.length > 4 || groups.length > 1) && (
        <div className="component-filters">
          <label>
            <Icon name="magnifying-glass" />
            <input
              type="search"
              aria-label="Find a component"
              placeholder="Find a component"
              value={query}
              onChange={(e) => search(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && query) {
                  e.stopPropagation()
                  search('')
                }
              }}
            />
          </label>
          {groups.length > 1 && (
            <select aria-label="Filter by category" value={category} onChange={(e) => filter(e.target.value)}>
              <option value="">All categories</option>
              {groups.map((g) => (
                <option key={g}>{g}</option>
              ))}
            </select>
          )}
        </div>
      )}
      {results.map((info) => (
        <Example s={s} key={info.key} info={info} approved={allow} />
      ))}
      {!results.length && (
        <p className="intro">
          No matching components.{' '}
          <button
            className="textLink"
            onClick={() => {
              search('')
              filter('')
            }}
          >
            Clear filters
          </button>
        </p>
      )}
    </>
  )
}
