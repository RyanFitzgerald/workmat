import { useState, useEffect } from 'react'
import { Btn, Icon, local, call, Popup, tell, type Prefs } from './common'
import { Components } from './components'
import { LibraryActions } from './library-actions'
import type { System } from '../core/systems'
import type { Project } from '../core/store'
import type { Ref } from '../core/contract'
type Version = Ref & { name: string; updated: number }
const fileArgs = (s: System, file: string) => ({ systemId: s.id, version: s.version, file })
function FileLink({ s, file, label }: { s: System; file: string; label?: string }) {
  return (
    <button className="fileLink" onClick={() => local('systemFile', { ...fileArgs(s, file), save: true })}>
      {label || file}
      <Icon name="download-simple" />
    </button>
  )
}
function Asset({ s, file, label }: { s: System; file: string; label: string }) {
  const [src, set] = useState<string>()
  useEffect(() => {
    local('systemFile', fileArgs(s, file)).then(set)
  }, [s, file])
  return <img src={src} alt={label} />
}
function Font({ s, f, fontIndex }: { s: System; f: any; fontIndex: number }) {
  const [weight, choose] = useState(400)
  const [url, setUrl] = useState(''),
    [loaded, set] = useState(false)
  const family = 'wm' + s.digest.slice(0, 10) + fontIndex
  useEffect(() => {
    if (!f.file) return
    let font: FontFace | undefined,
      alive = true
    local('systemFile', fileArgs(s, f.file)).then(async (data) => {
      font = await new FontFace(family, 'url("' + data + '")', { weight: f.weight }).load()
      if (alive) {
        document.fonts.add(font)
        set(true)
      }
    })
    return () => {
      alive = false
      if (font) document.fonts.delete(font)
    }
  }, [s, f])
  return (
    <section className="specimen">
      <div className="sectionTitle">
        <h3>{f.family}</h3>
        {f.file && <FileLink s={s} file={f.file} />}
      </div>
      {f.hostedFamily && (
        <>
          <p className="intro">Hosted family · {f.hostedFamily}</p>
          <input
            className="field"
            placeholder="Approved fonts.gstatic.com WOFF2 URL"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <button
            className="textLink"
            onClick={() => local('font', { systemId: s.id, version: s.version, url, family: f.hostedFamily })}
          >
            Cache for offline previews
          </button>
        </>
      )}
      {loaded && (
        <>
          <input
            className="tryFont"
            style={{ fontFamily: family, fontWeight: weight }}
            aria-label={'Try ' + f.family}
            defaultValue={s.id === 'roam' ? 'Beyond the ordinary.' : 'See what your agent builds.'}
          />
          <div className="weights">
            {(f.weight.includes(' ') ? [400, 500, 600, 700] : [Number(f.weight)]).map((w) => (
              <button
                key={w}
                aria-pressed={weight === w}
                onClick={() => choose(w)}
                style={{ fontFamily: family, fontWeight: w }}
              >
                {w}
              </button>
            ))}
          </div>
        </>
      )}
    </section>
  )
}
export function DesignSystem({
  selected,
  versions,
  projects,
  p,
  update,
  open,
  choose,
  sidebar,
}: {
  selected: Version
  versions: Version[]
  projects: Project[]
  p: Prefs
  update: (p: Prefs) => void
  open: (id: string) => void
  choose: (s: Version) => void
  sidebar: () => void
}) {
  const [tab, select] = useState('README'),
    [s, set] = useState<System>(),
    [popup, show] = useState<{ x: number; y: number }>()
  useEffect(() => {
    let alive = true
    call('system_read', { systemId: selected.id, version: selected.version, digest: selected.digest }).then(
      (v) => {
        if (alive) set(v)
      },
    )
    return () => {
      alive = false
    }
  }, [selected])
  if (!s) return null
  const users = projects.filter((pr) => pr.system?.digest === s.digest)
  const others = versions.filter((v) => v.id === s.id)
  const { manifest: m } = s
  const assets: any[] = m.assets
  const [intro, ...rules] = s.readme.trim().split(/\n\s*##\s+/)
  const empty = (title: string, msg: string) => (
    <>
      <h2>{title}</h2>
      <p className="intro">{msg}</p>
      <button className="toTokens" onClick={() => select('Tokens')}>
        View tokens <Icon name="arrow-right" />
      </button>
    </>
  )
  return (
    <section id="systemView">
      <header id="systemTop">
        <Btn cls="systemReveal" name="sidebar-simple" label="Show sidebar" onClick={sidebar} />
        <h1 id="systemName">{s.name}</h1>
        <select
          id="systemVersion"
          value={s.digest}
          title={'SHA-256 ' + s.digest}
          onChange={(e) => choose(others.find((o) => o.digest === e.target.value)!)}
        >
          {others.map((o) => (
            <option key={o.digest} value={o.digest}>
              v{o.version}
            </option>
          ))}
        </select>
        <div className="spacer" />
        {!!users.length && (
          <button
            className="quiet"
            id="usedBy"
            onClick={(e) => show({ x: e.currentTarget.getBoundingClientRect().left, y: 55 })}
          >
            <Icon name="link-simple" />
            {users.length} project{users.length > 1 ? 's' : ''}
            <Icon name="caret-down" />
          </button>
        )}
        {popup && (
          <Popup {...popup} close={() => show(undefined)}>
            {users.map((pr) => (
              <button key={pr.id} onClick={() => open(pr.id)}>
                {pr.name}
              </button>
            ))}
          </Popup>
        )}
        <LibraryActions item={selected} />
      </header>
      <nav id="systemTabs">
        {['README', 'Tokens', 'Fonts', 'Components', 'Assets'].map((t) => (
          <button key={t} aria-current={tab === t} onClick={() => select(t)}>
            {t}
          </button>
        ))}
      </nav>
      <div id="systemScroll" key={tab}>
        <article id="systemBody">
          {tab === 'README' && (
            <>
              <div className="systemHero" data-system={s.id}>
                {s.id === 'roam' && assets[0] ? (
                  <strong className="roam">
                    <Asset s={s} file={assets[0].file} label="" /> {s.name}
                  </strong>
                ) : s.id === 'workmat' && assets.length > 1 ? (
                  <Asset s={s} file={assets[1].file} label={s.name} />
                ) : (
                  <strong>{s.name}</strong>
                )}
              </div>
              <div className="sectionTitle">
                <h2>Brand guidelines</h2>
                <FileLink s={s} file={m.readme} />
              </div>
              <p className="intro prose">{intro.replace(/^# .*?(\n|$)/, '').trim()}</p>
              <dl className="rules">
                {rules.map((r, i) => {
                  const [title, ...body] = r.split('\n')
                  return (
                    <div key={i}>
                      <dt>{title}</dt>
                      <dd className="prose">{body.join('\n').trim()}</dd>
                    </div>
                  )
                })}
              </dl>
              {s.warnings.map((w) => (
                <p className="intro" key={w}>
                  {w}
                </p>
              ))}
            </>
          )}
          {tab === 'Tokens' && (
            <>
              <div className="sectionTitle">
                <h2>Tokens</h2>
                <div className="fileLinks">
                  <FileLink s={s} file={m.tokens} />
                  <FileLink s={s} file={m.css} />
                </div>
              </div>
              <p className="intro">Select a token to copy its CSS variable.</p>
              {Object.entries(s.tokens).map(([group, values]) => (
                <section key={group}>
                  <h3>{group === 'color' ? 'Color' : group === 'spacing' ? 'Spacing' : 'Corner radius'}</h3>
                  <div className="tokenGrid">
                    {Object.entries(values as Record<string, string>).map(([k, v]) => (
                      <button
                        key={k}
                        onClick={async () => {
                          await local('copyToken', { key: k })
                          tell('Copied var(--' + k + ')')
                        }}
                      >
                        <span className={'tokenSample ' + group} style={{ '--sample': v } as any} />
                        <span>
                          <code>--{k}</code>
                          <small>{v}</small>
                        </span>
                        <Icon name="copy" />
                      </button>
                    ))}
                  </div>
                </section>
              ))}
            </>
          )}
          {tab === 'Fonts' &&
            (m.fonts.length ? (
              <>
                <h2>Fonts</h2>
                <p className="intro">Type in a sample to try the font.</p>
                {m.fonts.map((f: any, i: number) => (
                  <Font f={f} key={i} fontIndex={i} s={s} />
                ))}
              </>
            ) : (
              empty('No bundled fonts', 'Use the project typeface.')
            ))}
          {tab === 'Components' &&
            (m.components ? (
              <Components s={s} p={p} update={update}>
                <div className="fileLinks">
                  <FileLink s={s} file={m.components.script} />
                  <FileLink s={s} file={m.components.stylesheet} />
                </div>
              </Components>
            ) : (
              empty('No component bundle', 'Build controls with native HTML and the published CSS variables.')
            ))}
          {tab === 'Assets' &&
            (assets.length ? (
              <>
                <h2>Assets</h2>
                <p className="intro">Download the original files for use in artboards.</p>
                <div className="assetGrid">
                  {assets.map((a) => (
                    <div key={a.file}>
                      <div className="assetSample" data-bg={a.background}>
                        <Asset s={s} file={a.file} label={a.label} />
                      </div>
                      <FileLink s={s} file={a.file} label={a.label} />
                    </div>
                  ))}
                </div>
              </>
            ) : (
              empty('No assets', 'Ask for the original artwork if a page needs a brand mark.')
            ))}
        </article>
      </div>
    </section>
  )
}
