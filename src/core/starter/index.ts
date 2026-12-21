import source from './components.js' with { type: 'text' }
import stylesheet from './components.css' with { type: 'text' }
import { isDeepStrictEqual } from 'node:util'
import { hash } from '../files'
import { check } from '../contract'
import type { Store } from '../store'
import type { System } from '../systems'

const text = (value: string, options?: string[]) => ({
  type: 'string',
  default: value,
  ...(options && { enum: options }),
})
const flag = (value = false) => ({ type: 'boolean', default: value })
const list = (value: string[]) => ({ type: 'array', items: { type: 'string' }, default: value })
const disabled = flag()
const tone = text('neutral', ['neutral', 'success', 'warning', 'error'])
const definitions = {
  button: [
    'Button',
    'Actions',
    'Use one primary action per section.',
    {
      label: text('Save changes'),
      variant: text('primary', ['primary', 'secondary', 'quiet']),
      size: text('regular', ['regular', 'compact']),
      disabled,
      loading: flag(),
    },
  ],
  textInput: [
    'Text input',
    'Forms',
    'Collect a short answer. Keep the label visible above the field.',
    {
      label: text('Project name'),
      placeholder: text('Enter a project name'),
      value: text(''),
      error: text(''),
      disabled,
    },
  ],
  search: [
    'Search field',
    'Forms',
    'Use a short prompt to identify what people can search.',
    {
      placeholder: text('Search projects'),
      value: text(''),
      disabled,
    },
  ],
  textArea: [
    'Text area',
    'Forms',
    'Collect a longer response or description.',
    {
      label: text('Description'),
      placeholder: text('Describe the project'),
      value: text(''),
      disabled,
    },
  ],
  select: [
    'Select',
    'Forms',
    'Choose one option from a list.',
    {
      label: text('Visibility'),
      options: list(['Private', 'Team', 'Public']),
      selected: text('Private'),
      disabled,
    },
  ],
  checkbox: [
    'Checkbox',
    'Forms',
    'Let people select each option independently.',
    {
      label: text('Email me about changes'),
      checked: flag(true),
      disabled,
    },
  ],
  radioGroup: [
    'Radio group',
    'Forms',
    'Show a short set of mutually exclusive choices.',
    {
      label: text('Layout'),
      options: list(['Grid', 'List']),
      selected: text('Grid'),
      disabled,
    },
  ],
  toggle: [
    'Switch',
    'Forms',
    'Switch a setting on or off immediately.',
    {
      label: text('Notifications'),
      checked: flag(true),
      disabled,
    },
  ],
  tabs: [
    'Tabs',
    'Navigation',
    'Switch between views in the same area.',
    {
      labels: list(['Overview', 'Activity', 'Members']),
      selected: text('Overview'),
    },
  ],
  pagination: [
    'Pagination',
    'Navigation',
    'Move through a collection one page at a time.',
    {
      page: { type: 'integer', default: 2 },
      pages: { type: 'integer', default: 8 },
    },
  ],
  table: [
    'Data table',
    'Data display',
    'Compare records across columns. Use a short label for each column.',
    {
      caption: text('Projects'),
      columns: list(['Project', 'Owner', 'Status', 'Updated']),
      rows: {
        type: 'array',
        items: { type: 'array', items: { type: 'string' } },
        default: [
          ['Launch page', 'Mina Patel', 'In review', 'Today'],
          ['Product tour', 'Leo Park', 'Draft', 'Yesterday'],
          ['Brand guide', 'Mina Patel', 'Published', 'Dec 12'],
        ],
      },
      compact: flag(),
      empty: text('No projects yet.'),
    },
  ],
  card: [
    'Card',
    'Data display',
    'Keep related information together under a single heading.',
    {
      title: text('Product launch'),
      body: text('Review the latest designs before the team meeting.'),
    },
  ],
  badge: [
    'Badge',
    'Data display',
    'Use a short text label for status.',
    { label: text('Published'), tone: { ...tone, default: 'success' } },
  ],
  alert: [
    'Alert',
    'Feedback',
    'Describe what changed or how to fix a problem.',
    {
      title: text('Changes saved'),
      message: text('The new version is ready for review.'),
      tone: { ...tone, default: 'success' },
    },
  ],
  progress: [
    'Progress bar',
    'Feedback',
    'Show how much of a task is complete.',
    {
      label: text('Uploading files'),
      percent: { type: 'number', default: 65 },
    },
  ],
  dialog: [
    'Dialog',
    'Feedback',
    'Ask for a decision before continuing.',
    {
      trigger: text('Review changes'),
      title: text('Publish changes?'),
      body: text('The team will see this version.'),
      confirm: text('Publish'),
      cancel: text('Cancel'),
    },
  ],
} satisfies Record<
  string,
  [string, string, string, Record<string, { type: string; default: unknown; items?: unknown }>]
>

const entries = Object.entries(definitions)
const manifest = {
  script: 'components.js',
  stylesheet: 'components.css',
  exports: entries.map(([name]) => 'Base.' + name),
  props: Object.fromEntries(
    entries.map(([name, [title, category, description, properties]]) => [
      'Base.' + name,
      { type: 'object', title, category, description, properties, additionalProperties: false },
    ]),
  ),
}
const defaults = Object.fromEntries(
  entries.map(([name, [, , , fields]]) => [
    name,
    Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, field.default])),
  ]),
)
// Store real files in the draft. The same code and defaults travel with project exports.
const files = {
  'components.js': source + '\nconst Base = createBase(' + JSON.stringify(defaults, null, 2) + ')\n',
  'components.css': stylesheet,
}
const scriptHash = hash(files['components.js'])
const styleHash = hash(files['components.css'])

// Never trust a bundle name, a creation flag or an approval from an archive.
// Compare the entire loader contract, including the list of callable exports.
export function starterFiles(s: System) {
  if (
    s.files[manifest.script] === scriptHash &&
    s.files[manifest.stylesheet] === styleHash &&
    isDeepStrictEqual(s.manifest.components, manifest)
  )
    return files
}

export const componentStarter = {
  usage:
    'For a new product UI system, cover the following controls. Use an existing brand library when supplied. Otherwise set starterComponents:true on system_apply with manifest.components:null to add this complete working bundle. For a token-only system omit the flag. Existing systems stay unchanged.',
  components: entries.map(([name, [title, category, , fields]]) => ({
    export: 'Base.' + name,
    title,
    category,
    properties: Object.keys(fields),
    exampleProps: defaults[name],
    choices: Object.fromEntries(
      Object.entries(fields).flatMap(([key, field]) => ('enum' in field ? [[key, field.enum]] : [])),
    ),
  })),
  tokens: {
    color: [
      'surface-100',
      'surface-200',
      'ink',
      'muted',
      'border',
      'action',
      'action-hover',
      'on-action',
      'success',
      'warning',
      'danger',
    ],
    spacing: ['space-1', 'space-2', 'space-3', 'space-4'],
    radius: ['radius-sm', 'radius-md', 'radius-action'],
  },
  loading:
    'Workmat loads the bundle automatically. Use the placeholder shown in example. Never add a script tag.',
  tones: { neutral: 'ink', success: 'success', warning: 'warning', error: 'danger' },
  styling:
    'For badges and alerts use tone error for the danger colour. Map these roles to the brand. The first declared font becomes --font-primary. Missing roles use neutral defaults. Check text contrast on the actual surfaces.',
  customization:
    'Read the draft with system_read. To customize the code, read the named files, upload replacements with asset_put, then supply the full manifest and files with the next baseDraft and omit starterComponents.',
  authoring:
    'For each custom export, supply title, category, description and properties in components.props[export]. Supply a default for each field or an example object in examples[0]. A named JS function must return one DOM element. Keep styles scoped. Use textContent for text.',
  checks: [
    'Check keyboard focus, hover, pressed and disabled states.',
    'Check invalid and empty fields, loading actions and tables with zero rows.',
    'Check long labels and narrow screens. Use inspect and render. Built-in components work with page scripts off. Only custom bundles need local approval.',
  ],
  example: `<div data-wm-component="Base.button" data-wm-props='{"label":"Continue","variant":"primary"}'></div>`,
}

export function addStarter(
  db: Store,
  current: System | undefined,
  input: { manifest: Record<string, unknown>; files?: Record<string, string> },
) {
  const { id, components } = input.manifest
  check(
    typeof id === 'string' && components === null,
    'Use starterComponents with manifest.components set to null.',
  )
  check(
    !current?.manifest.components,
    'A component bundle already exists in this draft. Read it before editing.',
  )
  const assets = { ...input.files }
  for (const [name, content] of Object.entries(files)) {
    check(!Object.hasOwn(assets, name), name + ' conflicts with the starter bundle.')
    assets[name] = db.addAsset('system:' + id, name, Buffer.from(content)).assetId
  }
  return { ...input, manifest: { ...input.manifest, components: manifest }, files: assets }
}
