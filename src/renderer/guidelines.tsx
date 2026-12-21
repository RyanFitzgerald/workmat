import { Fragment, memo, type ReactNode } from 'react'
import { marked, type Token, type Tokens } from 'marked'

// A system README is untrusted. Only build these React elements. Never insert
// HTML or let the document supply attributes, navigation or remote resources.
function content(tokens: Token[] = []): ReactNode {
  return tokens.map((token, index) => <Fragment key={index}>{render(token)}</Fragment>)
}

function render(t: Token): ReactNode {
  switch (t.type) {
    case 'space':
    case 'def':
      return null
    case 'br':
      return <br />
    case 'hr':
      return <hr />
    case 'codespan':
      return <code>{t.text}</code>
    case 'code':
      return (
        <pre>
          <code>{t.text}</code>
        </pre>
      )
    case 'strong':
      return <strong>{content(t.tokens)}</strong>
    case 'em':
      return <em>{content(t.tokens)}</em>
    case 'del':
      return <del>{content(t.tokens)}</del>
    case 'heading':
      return <h4>{content(t.tokens)}</h4>
    case 'paragraph':
      return <p>{content(t.tokens)}</p>
    case 'blockquote':
      return <blockquote>{content(t.tokens)}</blockquote>
    case 'list': {
      const List = t.ordered ? 'ol' : 'ul'
      return (
        <List start={t.start || undefined}>
          {t.items.map((item: Tokens.ListItem, i: number) => (
            <li key={i}>{content(item.tokens)}</li>
          ))}
        </List>
      )
    }
    case 'table': {
      const row = (cells: Tokens.TableCell[], i: number) => (
        <tr key={i}>
          {cells.map((cell, j) => {
            const Cell = cell.header ? 'th' : 'td'
            return <Cell key={j}>{content(cell.tokens)}</Cell>
          })}
        </tr>
      )
      return (
        <div className="ruleTable">
          <table>
            <thead>{row(t.header, 0)}</thead>
            <tbody>{t.rows.map(row)}</tbody>
          </table>
        </div>
      )
    }
    case 'text':
    case 'link':
    case 'image':
      return t.tokens ? content(t.tokens) : t.text
    case 'escape':
      return t.text
    default:
      return t.raw
  }
}

export const Guidelines = memo(function Guidelines({ readme }: { readme: string }) {
  const intro: Token[] = []
  const rules: { title: Token[]; body: Token[] }[] = []
  let body = intro
  for (const [i, t] of marked.lexer(readme.trim()).entries()) {
    if (!i && t.type === 'heading' && t.depth === 1) continue
    if (t.type === 'heading' && t.depth === 2) {
      body = []
      rules.push({ title: t.tokens || [], body })
    } else body.push(t)
  }
  return (
    <>
      {!!intro.length && <div className="intro prose">{content(intro)}</div>}
      <dl className="rules">
        {rules.map(({ title, body }, i) => (
          <div key={i}>
            <dt>{content(title)}</dt>
            <dd className="prose">{content(body)}</dd>
          </div>
        ))}
      </dl>
    </>
  )
})
