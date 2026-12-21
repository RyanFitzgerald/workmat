import { check, type Args } from './contract'
import { visible } from './geometry'
import type { Store } from './store'

type Link = Args<'workmat_link'>

// Accept only the literal routes we generate. No paths, credentials, query
// strings, URL decoding or actions are passed to the renderer.
export function parseLink(url: string): Link | undefined {
  if (url.length > 512) return
  const project = /^workmat:\/\/project\/([\w-]+)(?:\/revision\/([1-9]\d*))?(?:\/frame\/([\w-]+))?$/.exec(url)
  if (project)
    return {
      projectId: project[1],
      revision: project[2] ? Number(project[2]) : undefined,
      itemId: project[3],
    }
  const system = /^workmat:\/\/system\/([a-z][a-z0-9-]*)\/(\d+\.\d+\.\d+)(\/components)?$/.exec(url)
  if (system) return { systemId: system[1], version: system[2], components: !!system[3] }
}

export function workmatLink(db: Store, a: Link) {
  if (a.projectId) {
    check(!a.systemId && !a.version && a.components === undefined, 'Choose a project or a system')
    const project = db.getProject(a.projectId)
    check(!project.archived, 'Project is in Trash')
    const scene = db.scene(a.projectId, a.revision)
    if (a.itemId)
      check(
        visible(scene).some((i) => i.id === a.itemId),
        'Frame unavailable',
      )
    return (
      'workmat://project/' +
      a.projectId +
      (a.revision ? '/revision/' + a.revision : '') +
      (a.itemId ? '/frame/' + a.itemId : '')
    )
  }
  check(a.systemId && !a.itemId && !a.revision, 'Choose a project or a system')
  const system = db.system(a.systemId, a.version)
  check(
    !db.one('SELECT archived FROM systems WHERE id=? AND version=?', system.id, system.version).archived,
    'System is in Trash',
  )
  return 'workmat://system/' + system.id + '/' + system.version + (a.components ? '/components' : '')
}
