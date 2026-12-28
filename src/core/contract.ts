import { z } from 'zod'

export const id = z
  .string()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/)
  .refine((s) => !['constructor', 'prototype', '__proto__'].includes(s))
export const digest = z.string().regex(/^[a-f0-9]{64}$/)
const name = z.string().trim().min(1).max(180)
const n = z.number().min(-1e8).max(1e8)
const dim = z.number().positive().max(1e6)
const px = z.number().int().positive().max(30000)
export const point = z.tuple([n, n])
export const rect = z.tuple([n, n, dim, dim])
export const area = z.tuple([n, n, dim.or(z.literal(0)), dim.or(z.literal(0))])
const rev = z.number().int().positive()
const time = z.number().min(0).max(360000)
const tags = z.array(z.string().trim().min(1).max(50)).max(64)
const color = z.string().regex(/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/)
const fields = {
  name: name.optional(),
  rect: rect.optional(),
  z: n.optional(),
  parent: id.nullable().optional(),
  visible: z.boolean().optional(),
  clip: z.boolean().optional(),
  locked: z.boolean().optional(),
  html: z.string().max(4_000_000).optional(),
  viewport: z.tuple([px, px]).optional(),
  scheme: z.enum(['light', 'dark']).optional(),
  text: z.string().max(500000).optional(),
  style: z
    .strictObject({
      font: name.optional(),
      fontAsset: id.optional(),
      size: dim.optional(),
      weight: z.number().int().min(1).max(1000).optional(),
      lineHeight: dim.optional(),
      tracking: n.optional(),
      align: z.enum(['left', 'center', 'right', 'justify']).optional(),
      wrap: z.boolean().optional(),
      color: color.optional(),
    })
    .optional(),
  assetId: id.optional(),
  fit: z.enum(['cover', 'contain', 'fill']).optional(),
  crop: rect.optional(),
  focal: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]).optional(),
  alt: z.string().max(1000).optional(),
}
const kind = z.enum(['html', 'image', 'video', 'text', 'group'])
const create = { ...fields, kind, rect, id }
export const item = z.strictObject(create)
export const pin = z.strictObject({ id, version: name, digest })
const layout = {
  background: color.nullable().optional(),
  grid: z.boolean().optional(),
  slides: z.array(id).max(10000).optional(),
}
export const scene = z.strictObject({ ...layout, items: z.array(item).max(10000), system: pin.optional() })
export type Scene = z.infer<typeof scene>
export type Item = z.infer<typeof item>
export type Rect = z.infer<typeof rect>
export type Ref = z.infer<typeof pin>
const inboxFile = z
  .string()
  .regex(/^[\w][\w .-]{0,119}$/)
  .optional()
const htmlFile = z
  .string()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,119}\.html?$/i)
  .optional()
const op = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('create'), ...create, htmlFile, id: id.optional() }),
  z.strictObject({ op: z.literal('update'), id, ...fields, htmlFile }),
  z.strictObject({ op: z.literal('patch'), id, find: z.string().min(1), replace: z.string() }),
  z.strictObject({ op: z.literal('remove'), id }),
  z.strictObject({ op: z.literal('layout'), ...layout }),
])
export const thread = z.strictObject({
  id,
  revision: rev,
  area,
  itemId: id.optional(),
  local: area.optional(),
  normalized: area.optional(),
  scroll: point.optional(),
  time: time.optional(),
  elementId: name.optional(),
  source: digest.optional(),
  crop: digest.optional(),
  body: z.string().min(1).max(12000),
  done: z.boolean(),
  author: name,
  created: n.or(z.number().int()),
  replies: z
    .array(z.strictObject({ author: name, body: z.string().min(1).max(12000), at: z.number() }))
    .max(5000),
})
export type Thread = z.infer<typeof thread>
const sentence = z.string().trim().min(1).max(500)
const answered = {
  choice: z.enum(['pick', 'none', 'decide']),
  picked: id.optional(),
  reason: z.string().trim().min(1).max(4000).optional(),
}
export const answer = z
  .strictObject(answered)
  .refine((a) => (a.choice === 'pick') === !!a.picked, 'Choose one option')
  .refine((a) => a.choice !== 'none' || a.reason, 'Say what is wrong with the options')
export const question = z.strictObject({
  id,
  question: sentence,
  why: sentence,
  options: z.array(id).min(2).max(8),
  revision: rev,
  author: name,
  created: z.number(),
  answer: z.strictObject({ ...answered, at: z.number() }).optional(),
  closed: z.strictObject({ by: name, at: z.number(), note: sentence.optional() }).optional(),
})
export type Answer = z.infer<typeof answer>
export type Question = z.infer<typeof question>
const project = { projectId: id },
  read = { ...project, revision: rev.optional() },
  request = { requestId: id },
  edit = { ...project, baseRevision: rev, ...request, summary: name.optional() }
const page = { cursor: z.string().max(120).optional(), limit: z.number().int().min(1).max(1000).optional() }
const system = { systemId: id, version: name.optional() }
const target = {
  ...read,
  itemId: id.optional(),
  region: rect.optional(),
  scale: z.number().min(0.01).max(4).optional(),
}
const inline = z.string().max(90_000_000)
const view = {
  camera: z.tuple([n, n, z.number().min(0.01).max(16)]).optional(),
  focus: id.nullable().optional(),
  tool: z.enum(['interact', 'pan', 'comment']).optional(),
  slide: z.number().int().nonnegative().optional(),
  scroll: point.optional(),
  scheme: z.enum(['light', 'dark']).optional(),
  overlays: z.boolean().optional(),
}
const defs = <T extends Record<string, [string, z.ZodRawShape]>>(x: T) => x
export const tools = defs({
  workmat_info: [
    'Get limits, capabilities, permissions, local HTML inbox and workspace status. Lists questions that have an answer or wait for the user. Use workmat_link for desktop links.',
    {},
  ],
  workmat_link: [
    'Get a local link for the user. Supply projectId with optional itemId and revision, or systemId with optional version and components:true. Returns url (workmat://) and, while the app can serve it, web (http://127.0.0.1), which more terminals and chat apps make clickable. Both open the desktop app.',
    {
      projectId: id.optional(),
      itemId: id.optional(),
      revision: rev.optional(),
      systemId: id.optional(),
      version: name.optional(),
      components: z.boolean().optional(),
    },
  ],
  project_list: [
    'Search projects by name or tag. Results are sorted by update time.',
    { ...page, query: z.string().optional(), tag: name.optional(), archived: z.boolean().optional() },
  ],
  project_manage: [
    'Create, update metadata, duplicate, archive or recover a project. To create, supply name and optionally an ID.',
    {
      action: z.enum(['create', 'update', 'duplicate', 'archive', 'recover']),
      projectId: id.optional(),
      name: name.optional(),
      tags: tags.optional(),
      addTags: tags.optional(),
      removeTags: tags.optional(),
      requestId: id.optional(),
    },
  ],
  scene_read: [
    'Read a revision and its system pin. Pass source:true for HTML and text. Rectangles are parent-local [x,y,width,height] in CSS px. world is absolute.',
    {
      ...read,
      ...page,
      region: rect.optional(),
      ids: z.array(id).optional(),
      source: z.boolean().optional(),
    },
  ],
  scene_apply: [
    'Commit an atomic edit batch. Use stable IDs. Update rect, z, parent, or content. Patch HTML by unique literal. For local files, copy UTF-8 HTML into workmat_info.htmlInbox and pass htmlFile (filename only) instead of html on create or update. Use CSS var(--token) in linked frames. Layout sets slide order. Omit background and grid unless requested for presentation. Reference assets as wm-asset:ID, brand files as wm-system:FILE. For kind image or video set assetId.',
    { ...edit, operations: z.array(op).min(1).max(2000) },
  ],
  asset_put: [
    'Upload an asset. For video and other large local files, copy the file into workmat_info.htmlInbox and pass file (filename only) instead of base64. Video must be H.264 MP4/MOV or WebM. Supply projectId for a canvas or systemId for a system draft. For base64 chunks send uploadId, byte offset and final flag. Returns content-addressed assetId.',
    {
      projectId: id.optional(),
      systemId: id.optional(),
      name,
      base64: inline.optional(),
      file: inboxFile,
      uploadId: id.optional(),
      offset: z.number().int().nonnegative().optional(),
      final: z.boolean().optional(),
    },
  ],
  asset_read: [
    'Get metadata, references, or a byte range. Set bytes:true to receive base64.',
    {
      projectId: id.optional(),
      systemId: id.optional(),
      assetId: digest,
      bytes: z.boolean().optional(),
      offset: z.number().int().nonnegative().optional(),
      length: z.number().int().positive().max(4000000).optional(),
    },
  ],
  revision_list: ['List immutable revisions and their authors.', { ...project, ...page }],
  revision_diff: [
    'Compare two revisions and return changed IDs and world bounds.',
    { ...project, from: rev, to: rev.optional() },
  ],
  revision_restore: ['Restore a checkpoint as a new revision.', { ...edit, revision: rev }],
  comment_list: [
    'List feedback, including unresolved threads on previous revisions.',
    { ...read, ...page, itemId: id.optional(), done: z.boolean().optional() },
  ],
  comment_write: [
    'Add a point [x,y,0,0] or area [x,y,w,h] in world coordinates. On a video, time selects the frame in seconds. Reply, resolve, reopen or reattach with commentId.',
    {
      ...read,
      action: z.enum(['add', 'reply', 'resolve', 'reopen', 'reattach']),
      commentId: id.optional(),
      area: area.optional(),
      scroll: point.optional(),
      time: time.optional(),
      elementId: name.optional(),
      body: z.string().trim().min(1).max(12000).optional(),
      requestId: id.optional(),
    },
  ],
  comment_context: [
    'Read the original and current location, revision, changed state, nearby items and crops. On a video, thread.time is the frame in seconds and the current image is that whole frame.',
    { ...project, commentId: id },
  ],
  question_ask: [
    'Ask the user to choose between 2 to 8 options on the canvas. Decide yourself by default. Ask only if the user asked for multiple options. Otherwise all of these must be true: the options lead in clearly different directions, nothing in the request, design system, comments or past answers settles it, and a wrong guess means redoing real work. Never ask about colors, spacing, wording or whether something looks good. Create the options side by side first. Each option is an item ID. Use a group for a desktop and mobile pair. A project can have one open question. Use action:close with questionId after you act on an answer, or with a note if the user answered in chat.',
    {
      ...project,
      action: z.enum(['ask', 'close']).optional(),
      question: sentence.optional(),
      why: sentence.optional().describe('Shown to the user. Say what you could not settle yourself.'),
      options: z.array(id).min(2).max(8).optional(),
      questionId: id.optional(),
      note: sentence.optional(),
      requestId: id.optional(),
    },
  ],
  question_list: [
    'List questions, newest first, with the answer, the reason, open comments on the options and the next step. Act on an answered question even if another agent asked it. Pass questionId and wait:true to wait up to 45 seconds for the user.',
    { ...project, ...page, questionId: id.optional(), wait: z.boolean().optional() },
  ],
  system_guide: [
    'Read before creating a design system. Includes schemas, a component checklist, the optional starter bundle and examples.',
    {},
  ],
  system_list: [
    'Search published design systems and drafts.',
    { query: z.string().optional(), archived: z.boolean().optional() },
  ],
  system_read: [
    'Read the README first. Returns manifest, tokens, files, digest and componentRuntime. Built-in components work with page scripts off. Workmat loads the bundle automatically. After publication omit draft and pass the published version. Request file by exact name for bytes.',
    { ...system, digest: digest.optional(), draft: z.boolean().optional(), file: name.optional() },
  ],
  system_apply: [
    'Save a complete draft. Call system_guide first. Start with baseDraft 0. Map file names to uploaded asset IDs. For the optional base UI set use starterComponents:true with manifest.components:null.',
    {
      ...request,
      baseDraft: z.number().int().nonnegative(),
      starterComponents: z.boolean().optional(),
      manifest: z.record(z.string(), z.unknown()),
      tokens: z.record(z.string(), z.unknown()),
      readme: z.string().min(1).max(150000),
      files: z.record(z.string(), digest).optional(),
    },
  ],
  system_publish: [
    'Publish and remove the draft, or archive/recover the system. Read the published system with system_read using systemId, version and digest from the returned pin. Omit draft.',
    {
      ...request,
      systemId: id,
      baseDraft: rev.optional(),
      action: z.enum(['publish', 'archive', 'recover']).optional(),
    },
  ],
  system_bind: [
    'Pin a published system or detach with system:null. To apply tokens to existing screens, preview with linkColors:true and preview:true, then commit with linkColors:true. This converts unique matching CSS hex colors. Resolve review entries by role with scene_apply. Pinning alone leaves HTML unchanged.',
    { ...edit, system: pin.nullable(), linkColors: z.boolean().optional(), preview: z.boolean().optional() },
  ],
  system_diff: [
    'Compare published versions and list affected projects and HTML frames.',
    { systemId: id, from: name, to: name },
  ],
  system_import: ['Validate a standalone design system ZIP. Supply base64.', { base64: inline }],
  system_export: ['Export a versioned ZIP as base64, including assets and licenses.', system],
  render: [
    'Capture a frame, region or canvas as PNG. For a video itemId, time selects the frame in seconds. Set async:true for a job ID. Use reset:true to discard interaction state.',
    { ...target, time: time.optional(), async: z.boolean().optional(), reset: z.boolean().optional() },
  ],
  inspect: [
    'Read computed styles, bounds, page overflow, blocked resources and stable DOM IDs for an HTML frame. Set text:true to list the visible elements that have their own text, with textBounds. Returns up to 250 elements, or 1000 with text, and the total.',
    {
      ...read,
      itemId: id,
      selector: z.string().max(500).optional(),
      elementId: name.optional(),
      text: z.boolean().optional(),
    },
  ],
  preview_interact: [
    'Hover, click, type, focus or scroll inside an isolated agent preview. Use viewport CSS position or data-wm-id. Returns a PNG.',
    {
      ...read,
      itemId: id,
      action: z.enum(['hover', 'click', 'type', 'focus', 'scroll']),
      position: point.optional(),
      elementId: name.optional(),
      text: z.string().max(10000).optional(),
      scroll: point.optional(),
    },
  ],
  job_get: ['Poll or cancel a capture job.', { jobId: id, cancel: z.boolean().optional() }],
  view_get: ['Read your client camera and active preview state.', project],
  view_set: [
    'Update only your client view. Camera is top left world x, y and zoom for a 1440 by 900 capture. Slide indexes start at zero. Pass focus:null or set a camera to return to the canvas.',
    { ...project, ...view },
  ],
  project_export: [
    'Export a portable .workmat ZIP, PNG or ordered PDF as base64. Comments and history are opt-in.',
    {
      ...target,
      format: z.enum(['workmat', 'png', 'pdf']).optional(),
      comments: z.boolean().optional(),
      history: z.boolean().optional(),
      captures: z.boolean().optional(),
    },
  ],
  project_import: ['Validate a portable .workmat ZIP and import as a separate project.', { base64: inline }],
  plugin_guide: [
    'Read before you write a Workmat plugin. Includes the file format, access, commands, limits and an example.',
    {},
  ],
  plugin_list: [
    'List the plugin actions you can call, with their inputs. Includes plugins you saved that the user has not turned on. Pass pluginId to read its source.',
    { pluginId: id.optional() },
  ],
  plugin_call: [
    'Run a plugin action on a project. Supply itemId for the frame. Returns a message, findings with areas in page pixels, and the changed item IDs. Use draft:true to test a version you saved. A test runs on a copy, saves nothing, and returns an image of the changes.',
    {
      ...read,
      pluginId: id,
      action: name,
      itemId: id.optional(),
      input: z.record(z.string(), z.union([z.string().max(2000), z.number(), z.boolean()])).optional(),
      draft: z.boolean().optional(),
    },
  ],
  plugin_apply: [
    'Save a plugin file for the user to review. Call plugin_guide first. Supply source, or copy the file into workmat_info.htmlInbox and pass file (filename only). To change a plugin that exists, pass its digest from plugin_list as base. Only the user can turn a plugin on or accept an update.',
    { source: z.string().max(200_000).optional(), file: inboxFile, base: digest.optional() },
  ],
})
export type Tool = keyof typeof tools
export type Args<T extends Tool> = z.infer<z.ZodObject<(typeof tools)[T][1]>>
export const schemas = Object.fromEntries(
  Object.entries(tools).map(([name, [, fields]]) => [name, z.strictObject(fields)]),
)
const buildDescriptions = () =>
  Object.entries(tools).map(([name, [description]]) => ({
    name,
    description,
    inputSchema: z.toJSONSchema(schemas[name], {
      target: 'draft-7',
      // Codex hides any tool whose schema has an `items` list. Zod still checks each position.
      override({ jsonSchema: s }) {
        if (!Array.isArray(s.items)) return
        s.items = { type: 'number' }
        delete s.additionalItems
      },
    }),
  }))
let cachedDescriptions: ReturnType<typeof buildDescriptions> | undefined
export function getDescriptions() {
  return (cachedDescriptions ??= buildDescriptions())
}
export type Grant = {
  id: string
  label: string
  rights: string[]
  projects: string[] | null
  systems: string[] | null
}
export const rights = ['read', 'write', 'review', 'export', 'systemRead', 'draft', 'publish', 'systemExport']
export const owner: Grant = { id: 'desktop', label: 'You', rights, projects: null, systems: null }
export class Problem extends Error {
  constructor(
    public code: string,
    message: string,
    public detail?: unknown,
  ) {
    super(message)
  }
}
export function check(
  condition: unknown,
  message: string,
  code = 'INVALID_ARGUMENT',
  detail?: unknown,
): asserts condition {
  if (!condition) throw new Problem(code, message, detail)
}
export function failure(e: any) {
  return {
    code: e.code || 'ERROR',
    message:
      e instanceof z.ZodError
        ? e.issues
            .slice(0, 5)
            .map((i) => i.path.join('.') + ' ' + i.message)
            .join(', ')
        : e.message,
    detail: e.detail,
  }
}
