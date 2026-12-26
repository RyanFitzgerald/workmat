import { place } from './geometry'
import type { Question, Scene } from './contract'

// Some clients stop a tool call after 60 seconds.
export const answerWait = 45_000

export const status = (q: Question) => (q.closed ? 'closed' : q.answer ? 'answered' : 'waiting')

// An option can be a group, such as a desktop page beside its mobile page.
export function optionItems(s: Scene, options: string[]) {
  const items = place(s),
    ids = new Set(options)
  // A group can come after its children, so repeat until nothing is added.
  for (let size = -1; size !== ids.size;) {
    size = ids.size
    for (const i of items) if (i.parent && ids.has(i.parent)) ids.add(i.id)
  }
  return items.filter((i) => ids.has(i.id))
}

// Tells the agent what to do now. The answer can reach an agent that did not ask.
export function nextStep(q: Question) {
  if (q.closed) return
  if (!q.answer)
    return 'The user has not answered. Give them the link once, then call question_list with questionId and wait:true. Call it again if it returns without an answer. After about five calls, finish your turn and ask the user to tell you when they have answered. Workmat saves the answer. No answer is not approval.'
  const close = ' Then close the question with question_ask and action:"close".'
  if (q.answer.choice === 'none')
    return (
      'The user rejected every option. Read the reason and comments before you change the design.' + close
    )
  if (q.answer.choice === 'decide')
    return 'The user left this to you. Choose an option, say why, and do not ask again.' + close
  return (
    'Continue with the picked option. Apply the reason and comments. Remove the other options in your next edit. Revision history keeps them.' +
    close
  )
}
