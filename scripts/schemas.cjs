const fs = require('node:fs')
const { z } = require('zod')
const { descriptions, scene, thread, manifest } = require('../test-results/core.cjs')
const guide = require('../resources/systems/guide.json')
const write = (name, obj) =>
  fs.writeFileSync('docs/schemas/' + name + '.json', JSON.stringify(obj, null, 2) + '\n')
fs.mkdirSync('docs/schemas', { recursive: true })
for (const [name, schema] of Object.entries({ scene, thread, manifest })) {
  write(name + '.schema', z.toJSONSchema(schema, { target: 'draft-7' }))
}
write('system.schema', guide.manifestSchema)
write('tokens.schema', guide.tokenSchema)
write('mcp-tools', { protocol: 'workmat/1', tools: descriptions })
