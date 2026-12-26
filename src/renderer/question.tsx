import { useEffect, useRef, useState } from 'react'
import { Btn, call, local, tell } from './common'
import { bounds } from '../core/geometry'
import { optionItems } from '../core/questions'
import type { Question as Asked, Rect, Scene } from '../core/contract'

type Open = Asked & { changed: string[] }
// Loads the question that is waiting for the user in this project.
export function useQuestion(projectId?: string, questionId?: string, revision?: number) {
  const [question, load] = useState<Open>()
  useEffect(() => {
    if (!projectId || !questionId) return load(undefined)
    let alive = true
    call('question_list', { projectId, questionId }).then(({ items }) => alive && load(items[0]))
    return () => {
      alive = false
    }
  }, [projectId, questionId, revision])
  return question?.id === questionId ? question : undefined
}
export function QuestionCard({
  question: q,
  projectId,
  scene,
  revision,
  arrive,
  arrived,
  focus,
  change,
}: {
  question: Open
  projectId: string
  scene: Scene
  revision: number
  // The user just opened this project. Later the view stays where they left it.
  arrive: boolean
  arrived: () => void
  focus: (r: Rect, below: number) => void
  change: (revision: number) => void
}) {
  const [choice, choose] = useState(''),
    [reason, explain] = useState(''),
    [small, shrink] = useState(false),
    [sending, send] = useState(false)
  const card = useRef<HTMLElement>(null)
  const names = q.options.map((id) => scene.items.find((i) => i.id === id)?.name)
  const label = (n: number) =>
    names[n] && names.indexOf(names[n]) === names.lastIndexOf(names[n]) ? names[n] : 'Version ' + (n + 1)
  const show = (options: string[]) => {
    const items = optionItems(scene, options),
      el = card.current
    if (!items.length || !el) return
    // Keep the options clear of this card.
    focus(bounds(items.map((i) => i.world)), el.parentElement!.clientHeight - el.offsetTop)
  }
  useEffect(() => {
    if (!arrive) return
    show(q.options)
    arrived()
  }, [arrive])
  if (small)
    return (
      <button id="question" className="small" onClick={() => shrink(false)}>
        {q.author} has a question
      </button>
    )
  const none = choice === ':none'
  return (
    <section id="question" ref={card} aria-label={'Question from ' + q.author}>
      <div className="row">
        <small>{q.author} asks</small>
        <button className="textLink" onClick={() => show(q.options)}>
          Show all versions
        </button>
        <Btn cls="sm" name="minus" label="Minimize question" onClick={() => shrink(true)} />
      </div>
      <h2>{q.question}</h2>
      <p>{q.why}</p>
      {!!q.changed.length && revision !== q.revision && (
        <p>
          Some versions changed after this question.{' '}
          <button className="textLink" onClick={() => change(q.revision)}>
            Show them as they were
          </button>
        </p>
      )}
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          send(true)
          try {
            const { received } = await local('answer', {
              projectId,
              questionId: q.id,
              answer: {
                choice: choice.startsWith(':') ? choice.slice(1) : 'pick',
                picked: choice.startsWith(':') ? undefined : choice,
                reason: reason.trim() || undefined,
              },
            })
            tell(
              received.length
                ? received.join(' and ') + (received.length > 1 ? ' have' : ' has') + ' your answer.'
                : 'Answer saved. If your agent has stopped, tell it to continue.',
            )
          } finally {
            send(false)
          }
        }}
      >
        <fieldset>
          <legend>Your answer</legend>
          {[
            ...q.options.map((id, n) => [id, label(n)]),
            [':none', 'None of these'],
            [':decide', 'You decide'],
          ].map(([value, text]) => (
            <label key={value} className={value === ':none' ? 'apart' : ''}>
              <input
                type="radio"
                name="choice"
                value={value}
                checked={choice === value}
                onChange={() => {
                  choose(value!)
                  if (!value!.startsWith(':')) show([value!])
                }}
              />
              {text}
            </label>
          ))}
        </fieldset>
        <div className="row">
          <input
            type="text"
            aria-label="Reason"
            placeholder={none ? 'What is wrong with them?' : 'Add a reason (optional)'}
            value={reason}
            required={none}
            maxLength={4000}
            onChange={(e) => explain(e.target.value)}
          />
          <button className="primary" disabled={!choice || sending || (none && !reason.trim())}>
            Send answer
          </button>
        </div>
      </form>
      <small>To mark a detail, press C and comment before you send.</small>
    </section>
  )
}
