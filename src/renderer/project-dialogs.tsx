import { useEffect, useState } from 'react'
import { Btn, Icon, Modal, call, local, tell } from './common'
import type { Project } from '../core/store'
export function Tags({ project, tags, close }: { project: Project; tags: string[]; close: () => void }) {
  const [list, set] = useState(project.tags),
    [entry, input] = useState('')
  const add = (value: string) => {
    set([
      ...new Set([
        ...list,
        ...value
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      ]),
    ])
    input('')
  }
  return (
    <Modal title="Project tags" close={close}>
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          await call('project_manage', {
            action: 'update',
            projectId: project.id,
            tags: [
              ...list,
              ...entry
                .split(',')
                .map((t) => t.trim())
                .filter(Boolean),
            ],
          })
          close()
        }}
      >
        <div id="tagBox">
          <div id="tagList">
            {list.map((t) => (
              <span key={t}>
                {t}
                <Btn name="x" label={'Remove ' + t} onClick={() => set(list.filter((v) => v !== t))} />
              </span>
            ))}
          </div>
          <input
            maxLength={50}
            placeholder="Add a tag"
            value={entry}
            onChange={(e) => input(e.target.value)}
            onKeyDown={(e) => {
              if (['Enter', ','].includes(e.key) && entry) {
                e.preventDefault()
                add(entry)
              }
            }}
          />
        </div>
        <div id="suggestions">
          <p className="hint">Select an existing tag or type a new one.</p>
          {tags
            .filter((t) => !list.includes(t))
            .map((t) => (
              <button type="button" key={t} onClick={() => add(t)}>
                {t}
              </button>
            ))}
        </div>
        <div className="tagActions">
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button className="primary">Save tags</button>
        </div>
      </form>
    </Modal>
  )
}
export function Export({ project, close }: { project: Project; close: () => void }) {
  const { revision } = project
  const [format, set] = useState('workmat'),
    [busy, wait] = useState(false),
    [error, fail] = useState(''),
    [itemId, select] = useState(''),
    [scale, zoom] = useState(1),
    [comments, c] = useState(false),
    [history, h] = useState(false),
    [captures, caps] = useState(false)
  const [details, setDetails] = useState<{
    comments: number
    captures: number
    revisions: number
    warnings: string[]
    items: { id: string; name?: string }[]
    slides: boolean
  }>()
  useEffect(() => {
    let active = true
    local('exportDetails', { projectId: project.id, revision, history: format === 'workmat' && history })
      .then((d) => {
        if (active) setDetails(d)
      })
      .catch((e) => fail(e.message))
    return () => {
      active = false
    }
  }, [project.id, revision, history, format])
  const save = async () => {
    wait(true)
    fail('')
    try {
      const ok = await local('export', {
        projectId: project.id,
        revision,
        format,
        comments,
        history,
        captures: comments && captures,
        itemId: (format === 'png' && itemId) || undefined,
        scale: format === 'png' ? scale : 1,
      })
      if (ok) {
        close()
        tell('Export complete.')
      }
    } catch (e: any) {
      fail(e.message)
    } finally {
      wait(false)
    }
  }
  return (
    <Modal title="Export project" close={close}>
      <p>
        {project.name} · Revision {revision}
      </p>
      <div className="modes">
        {['workmat', 'png', ...(details?.slides ? ['pdf'] : [])].map((v) => (
          <button key={v} aria-pressed={format === v} onClick={() => set(v)}>
            {v === 'workmat' ? '.workmat' : v.toUpperCase()}
          </button>
        ))}
      </div>
      <section className="exportOptions">
        {format === 'workmat' ? (
          <>
            <p>Include the scene, source files, assets and linked design system.</p>
            <label>
              <input type="checkbox" checked={comments} onChange={(e) => c(e.target.checked)} />
              Include comments{details ? ' (' + details.comments + ')' : ''}
            </label>
            {comments && (
              <label>
                <input type="checkbox" checked={captures} onChange={(e) => caps(e.target.checked)} />
                Include saved comment captures{details ? ' (' + details.captures + ')' : ''}
              </label>
            )}
            <label>
              <input type="checkbox" checked={history} onChange={(e) => h(e.target.checked)} />
              Include earlier revisions{details && history ? ' (' + (details.revisions - 1) + ')' : ''}
            </label>
          </>
        ) : format === 'png' ? (
          <>
            <select
              className="field"
              aria-label="Frame"
              value={itemId}
              onChange={(e) => select(e.target.value)}
            >
              <option value="">Whole canvas</option>
              {details?.items.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name || i.id}
                </option>
              ))}
            </select>
            <select
              className="field"
              aria-label="Scale"
              value={scale}
              onChange={(e) => zoom(Number(e.target.value))}
            >
              <option value="1">1×</option>
              <option value="2">2×</option>
            </select>
          </>
        ) : (
          <p>Save one page for each slide in presentation order.</p>
        )}
      </section>
      {details?.warnings.map((w) => (
        <p className="hint" key={w}>
          {w}
        </p>
      ))}
      {error && <p>{error}</p>}
      <button className="primary" disabled={busy || !details} onClick={save}>
        <Icon name="download-simple" />
        {busy ? 'Preparing…' : 'Save file'}
      </button>
    </Modal>
  )
}
