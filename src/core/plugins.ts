import { z } from 'zod'
import { area, check, id, type Tool } from './contract'
import { hash } from './files'
import readyToShip from '../../resources/plugins/ready-to-ship.plugin.js'
import screenSizes from '../../resources/plugins/screen-sizes.plugin.js'

const text = (max: number) => z.string().trim().min(1).max(max)
const key = z.string().regex(/^[a-z][a-z0-9_]{0,47}$/, 'Use lowercase letters, numbers and _')
const value = z.union([z.string().max(2000), z.number(), z.boolean()])
const field = z
  .strictObject({
    type: z.enum(['string', 'number', 'boolean']),
    title: text(60).optional(),
    default: value.optional(),
    enum: z.array(text(100)).min(1).max(40).optional(),
    min: z.number().optional(),
    max: z.number().optional(),
  })
  .refine((f) => f.default === undefined || typeof f.default === f.type, 'default must match type')
  .refine((f) => !f.enum || f.type === 'string', 'enum needs type string')
const action = z
  .strictObject({
    title: text(40),
    description: text(400).optional(),
    // false when the action works on the whole canvas.
    frame: z.boolean().default(true),
    // The user may let a check run each time the selected page changes. That run is read only.
    auto: z.boolean().default(false),
    input: z.record(key, field).default({}),
  })
  .refine(
    (a) => !a.auto || Object.values(a.input).every((f) => f.default !== undefined),
    'An auto action needs a default for each input',
  )
export const pluginManifest = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9-]{1,47}$/, 'Use lowercase letters, numbers and -'),
  name: text(40),
  description: text(160),
  icon: z
    .string()
    .regex(/^[a-z-]{1,40}$/)
    .default('squares-four'),
  access: z.array(z.enum(['read', 'write', 'review', 'systemRead'])).min(1),
  actions: z
    .record(key, action)
    .refine((a) => Object.keys(a).length > 0 && Object.keys(a).length <= 12, 'Add 1 to 12 actions'),
})
export type PluginManifest = z.infer<typeof pluginManifest>
export type Plugin = { manifest: PluginManifest; source: string; digest: string }
export const pluginResult = z.strictObject({
  message: text(300),
  findings: z
    .array(
      z.strictObject({
        title: text(200),
        detail: text(600).optional(),
        pass: z.boolean().optional(),
        itemId: id.optional(),
        area: area.optional(),
      }),
    )
    .max(200)
    .optional(),
})
export type PluginRun = {
  by: string
  auto?: boolean
  at: number
  itemId?: string
  revision: number
  // Whether the item still matches the one this run looked at.
  stale?: boolean
  changed: string[]
  error?: string
} & Partial<z.infer<typeof pluginResult>>
export type PluginState = {
  id: string
  // What runs now, or what would run once it is on.
  manifest: PluginManifest
  // The saved version, which may still need review.
  digest: string
  builtIn: boolean
  on: boolean
  auto: string[]
  by: string
  // A saved version the user has not accepted.
  review?: { manifest: PluginManifest; update: boolean }
  runs: Record<string, PluginRun>
}
export const maxSource = 200_000
// Reads the manifest from the first comment. No plugin code runs here.
export function parsePlugin(source: string): Plugin {
  check(source.length <= maxSource, 'A plugin file can have up to 200,000 characters')
  const header = /^\uFEFF?\s*\/\*\s*workmat-plugin\/1\s([\s\S]*?)\*\//.exec(source)
  check(header, 'Start the file with a /* workmat-plugin/1 … */ manifest. See plugin_guide.')
  let data
  try {
    data = JSON.parse(header[1])
  } catch (e) {
    check(false, 'The plugin manifest is not valid JSON. ' + (e as Error).message)
  }
  return { manifest: pluginManifest.parse(data), source, digest: hash(Buffer.from(source)) }
}
export function pluginInput(fields: PluginManifest['actions'][string]['input'], given: object = {}) {
  const input = given as Record<string, unknown>
  for (const name of Object.keys(input)) check(Object.hasOwn(fields, name), 'Unknown input ' + name)
  return Object.fromEntries(
    Object.entries(fields).map(([name, f]) => {
      const v = Object.hasOwn(input, name) ? input[name] : f.default
      check(v !== undefined, 'Supply input ' + name)
      check(typeof v === f.type, name + ' must be a ' + f.type)
      check(!f.enum || f.enum.includes(v as string), name + ' must be one of ' + f.enum?.join(', '))
      if (typeof v === 'number')
        check(v >= (f.min ?? -Infinity) && v <= (f.max ?? Infinity), name + ' is out of range')
      return [name, v]
    }),
  )
}
export const builtIns = [screenSizes, readyToShip].map(parsePlugin)
// The commands a plugin may use. Its access and its caller's access both still apply.
export const pluginTools: Tool[] = [
  'scene_read',
  'scene_apply',
  'inspect',
  'render',
  'revision_list',
  'revision_diff',
  'comment_list',
  'comment_write',
  'comment_context',
  'asset_put',
  'asset_read',
  'system_read',
]
export const pluginGuide = {
  format:
    'A plugin is one JavaScript file. It starts with a /* workmat-plugin/1 … */ comment that holds a JSON manifest. After it, export one function per action. The function name matches the action key.',
  steps: [
    'Call plugin_list. Use an existing action if one fits.',
    'Write the file, check its syntax if you can, and save it with plugin_apply. Ask for the least access it needs.',
    'Test it with plugin_call and draft:true. This runs on a copy of the canvas and saves nothing. Look at the returned image, findings and logs.',
    'Ask the user to turn it on in the Plugins sidebar. Only the user can do this. An update to a plugin that is on waits there too. The accepted version keeps running.',
    'Call the live action with plugin_call. The user runs the same action from the sidebar.',
  ],
  manifest: z.toJSONSchema(pluginManifest, { target: 'draft-7', io: 'input' }),
  icons:
    'arrows-out-simple, book-open, bounding-box, browser, calendar-blank, chat-circle, check-circle, circle-half, code, compass, crosshair, desktop, device-mobile, eye, file-text, flag, globe-simple, image, images, link-simple, list, map-pin, package, path, presentation-chart, sliders-horizontal, sparkle, squares-four, stack, star, tag, text-t, warning-circle',
  access: {
    read: 'View the project it runs in. Every plugin has this.',
    write: 'Edit that project.',
    review: 'Add and resolve comments.',
    systemRead: 'Read the design system linked to the project.',
  },
  action: {
    arguments:
      'The function gets { frame, input, project, workmat }. frame is the chosen item with id, name, kind, html, rect, world and viewport. It is undefined when the action sets "frame": false. input holds a value for each field in the manifest.',
    workmat:
      'Each method has the same arguments and result as the MCP command of that name. Workmat fills in projectId, revision, baseRevision and requestId. Send related edits in one scene_apply call.',
    commands: pluginTools,
    pixels: 'workmat.pixels(args) takes the arguments of render and returns ImageData.',
    text: 'workmat.inspect({ itemId, text: true }) lists each visible element with its own text, color, font size and textBounds.',
    system: 'workmat.system_read() returns the design system linked to the project.',
  },
  result: {
    schema: z.toJSONSchema(pluginResult, { target: 'draft-7', io: 'input' }),
    note: 'Return a short message. Add findings to list problems or passed checks (pass:true). Give a finding an area [x,y,width,height] in the CSS pixels of its page to mark it on the canvas. Workmat draws the numbered marks. itemId defaults to the chosen frame. Throw an Error with a clear message when the action cannot run.',
  },
  auto: 'Set "auto": true on a check that is quick and only reads. The user can then run it each time the selected page changes. An automatic run has no write or review access.',
  limits:
    'The code runs in a Web Worker with no DOM, internet, files, Node or Electron. import, fetch and eval are blocked. A run has 45 seconds and 300 commands. A file has up to 200,000 characters.',
  example: screenSizes,
}
