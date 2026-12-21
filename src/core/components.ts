// Component schemas travel in the existing manifest. Older bundles may have no display metadata.
export type ComponentProps = Record<string, unknown>
export type Field = {
  title?: string
  description?: string
  type?: string
  default?: unknown
  enum?: unknown[]
  examples?: unknown[]
}
export type ComponentSchema = {
  title?: string
  category?: string
  description?: string
  examples?: ComponentProps[]
  properties?: Record<string, Field>
  required?: string[]
}
export const isRecord = (value: unknown): value is ComponentProps =>
  !!value && typeof value === 'object' && !Array.isArray(value)
export function humanName(key: string) {
  const words = key
    .split('.')
    .at(-1)!
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}
export const label = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
export function componentInfo(key: string, schema: ComponentSchema) {
  const example = Array.isArray(schema.examples) && isRecord(schema.examples[0]) ? schema.examples[0] : {}
  const fields = Object.entries(isRecord(schema.properties) ? schema.properties : {}).filter(
    ([name, spec]) => isRecord(spec) && !['__proto__', 'constructor', 'prototype'].includes(name),
  ) as [string, Field][]
  const values = Object.fromEntries(
    fields.flatMap(([name, spec]) => {
      const value = spec.default ?? (Array.isArray(spec.examples) ? spec.examples[0] : undefined)
      return value === undefined ? [] : [[name, value]]
    }),
  )
  return {
    key,
    name: label(schema.title) || humanName(key),
    description: label(schema.description),
    category: label(schema.category),
    fields,
    required: Array.isArray(schema.required) ? schema.required : [],
    initial: { ...values, ...example } as ComponentProps,
  }
}
export type ComponentInfo = ReturnType<typeof componentInfo>

// Live-preview approval covers the code that runs: the script bytes and its callable exports.
// CSS, tokens, README and version can change without a new approval. Pages already carry their own CSS.
type Bundled = { digest: string; files: Record<string, string>; manifest: any }
export const bundleKey = (s: Bundled) =>
  s.files[s.manifest.components.script] + ':' + s.manifest.components.exports.join(',')
// Older workspaces stored the whole system digest.
export const bundleApproved = (approved: string[], s: Bundled) =>
  approved.includes(bundleKey(s)) || approved.includes(s.digest)
