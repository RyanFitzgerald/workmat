// Build an optional portable example through the same commands available to an agent.
const { mkdtempSync, rmSync, mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { Store, Service, owner } = require('../test-results/core.cjs')
const root = mkdtempSync(join(tmpdir(), 'wm-starter-'))
const db = new Store(root)
try {
  const service = new Service(db)
  const call = (tool, args = {}) => service.call(tool, args, owner)
  const { example } = call('system_guide')
  const systemId = 'workmat-starter'
  const draft = call('system_apply', {
    requestId: 'starter',
    baseDraft: 0,
    starterComponents: true,
    manifest: { ...example.manifest, id: systemId, name: 'Starter UI' },
    readme: [
      '# Starter UI',
      'Use these controls as a starting point for a product. The colors and sizes are examples. Adapt them to the approved brand.',
      '## Actions',
      'Use one primary action in a section. Use a secondary button for a related action. Keep the label short and start it with a verb.',
      '## Forms',
      'Use visible labels and a useful error message. Keep keyboard focus visible. Use a checkbox for an independent choice and a switch for an immediate setting.',
      '## Data display',
      'Use a table to compare records. Give columns clear headings and include an empty state. Pair each status color with text.',
      '## Typography and color',
      'Use the system font. Set ink on surface-100 or surface-200. Pair action with on-action. Check muted text and focus outlines on each surface.',
      '## Components',
      'Use the Base exports listed in the Components tab. Change the properties to try variants. These controls run locally and do not connect to a service.',
    ].join('\n\n'),
    tokens: {
      color: {
        'surface-100': '#FFFFFF',
        'surface-200': '#F3F6F5',
        ink: '#192424',
        muted: '#52645F',
        border: '#CDD8D4',
        action: '#264C46',
        'on-action': '#FFFFFF',
        'action-hover': '#163835',
        success: '#07794E',
        warning: '#895000',
        danger: '#B32939',
      },
      spacing: { 'space-1': '4px', 'space-2': '8px', 'space-3': '12px', 'space-4': '16px' },
      radius: { 'radius-sm': '7px', 'radius-md': '10px', 'radius-action': '7px' },
    },
  })
  call('system_publish', { systemId, baseDraft: draft.draft, requestId: 'publish' })
  const archive = call('system_export', { systemId })
  mkdirSync('examples', { recursive: true })
  writeFileSync('examples/starter-ui.zip', Buffer.from(archive.base64, 'base64'))
} finally {
  db.close()
  rmSync(root, { recursive: true, force: true })
}
