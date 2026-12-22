import { createHash, randomUUID } from 'node:crypto'
import { inflateRawSync, crc32 } from 'node:zlib'
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync, rmSync, statSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { zipSync } from 'fflate'
import { imageSize } from 'image-size'
import { check, digest } from './contract'

export const hash = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex')
export const json = (v: unknown) => Buffer.from(JSON.stringify(v))
export function atomic(path: string, data: Uint8Array) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const temp = path + '.' + randomUUID() + '.tmp'
  try {
    writeFileSync(temp, data, { flag: 'wx', mode: 0o600, flush: true })
    renameSync(temp, path)
  } finally {
    rmSync(temp, { force: true })
  }
}
export function bytes(s: string) {
  check(typeof s === 'string' && s.length <= 90000000 && /^[A-Za-z0-9+/]*={0,2}$/.test(s), 'Invalid base64')
  return Buffer.from(s, 'base64')
}
export const MAX = 64 * 1024 * 1024
export function readPackage(path: string) {
  check(statSync(path).size <= MAX, 'Package exceeds 64 MiB')
  return readFileSync(path)
}
export type Files = Record<string, Buffer>
export function pack(files: Files) {
  check(
    Object.keys(files).length <= 4096 &&
      Object.values(files).reduce((n, f) => n + f.length, 0) <= 128 * 1024 * 1024,
    'Package is too large',
  )
  const zip = Buffer.from(zipSync(files, { level: 1 }))
  check(zip.length <= MAX, 'Package exceeds 64 MiB')
  return zip
}
export function sums(files: Files) {
  return Object.fromEntries(
    Object.keys(files)
      .sort()
      .map((k) => [k, hash(files[k])]),
  )
}
export function verify(files: Files, expected: Record<string, string>) {
  check(expected && Object.keys(files).length === Object.keys(expected).length, 'File count mismatch')
  for (const [path, data] of Object.entries(files))
    check(hash(data) === expected[path], 'Digest mismatch for ' + path)
}
// Do not extract to disk. Check the central directory, local headers and actual output.
export function unpack(zip: Buffer): Files {
  const end = zip.length - 22,
    u16 = (p: number) => zip.readUInt16LE(p),
    u32 = (p: number) => zip.readUInt32LE(p)
  check(
    zip.length <= MAX && end >= 0 && u32(end) === 0x06054b50 && !u16(end + 20) && !u32(end + 4),
    'Unsupported ZIP',
  )
  const count = u16(end + 10),
    dir = u32(end + 16)
  check(
    count > 0 && count <= 4096 && u16(end + 8) === count && dir + u32(end + 12) === end,
    'Invalid ZIP directory',
  )
  const files: Files = Object.create(null),
    seen = new Set<string>()
  let pos = dir,
    total = 0
  for (let i = 0; i < count; i++) {
    check(pos + 46 <= end && u32(pos) === 0x02014b50, 'Bad ZIP entry')
    const flags = u16(pos + 8),
      method = u16(pos + 10),
      crc = u32(pos + 16),
      len = u32(pos + 20),
      size = u32(pos + 24),
      n = u16(pos + 28),
      local = u32(pos + 42)
    const path = zip.toString('utf8', pos + 46, pos + 46 + n)
    check(
      !(flags & ~0x806) && (method === 0 || method === 8) && u32(pos + 38) >>> 28 !== 10,
      'Unsupported compression or link',
    )
    check(
      /^[a-z0-9_.-]+(\/[a-z0-9_.-]+)*$/i.test(path) &&
        path.length <= 300 &&
        !path.split('/').some((s) => s === '.' || s === '..' || s.endsWith('.')) &&
        !seen.has(path.toLowerCase()),
      'Unsafe or duplicate path',
    )
    seen.add(path.toLowerCase())
    check(
      local + 30 <= dir &&
        u32(local) === 0x04034b50 &&
        u16(local + 6) === flags &&
        u16(local + 8) === method &&
        u16(local + 26) === n &&
        zip.toString('utf8', local + 30, local + 30 + n) === path,
      'Inconsistent ZIP headers',
    )
    const start = local + 30 + n + u16(local + 28)
    total += size
    check(size <= MAX && total <= 128 * 1024 * 1024 && start + len <= dir, 'Archive exceeds limits')
    const data = zip.subarray(start, start + len)
    const raw = method === 8 ? inflateRawSync(data, { maxOutputLength: Math.max(size, 1) }) : data
    check(
      raw.length === size && crc32(raw) === crc && !raw.subarray(0, 4).equals(Buffer.from('504b0304', 'hex')),
      'Damaged file or nested archive',
    )
    files[path] = raw
    pos += 46 + n + u16(pos + 30) + u16(pos + 32)
  }
  check(pos === end, 'Invalid ZIP length')
  return files
}
export function media(data: Buffer) {
  const magic = data.toString('ascii', 0, 4)
  if (magic === 'wOF2') return 'font/woff2'
  // Workmat lists the container only. Chromium decides whether it can decode the codec.
  if (/^ftyp(isom|iso\d|mp4\d|avc1|M4V|dash|MSNV|qt  )/.test(data.toString('latin1', 4, 12)))
    return 'video/mp4'
  if (
    data.length > 4 &&
    data.readUInt32BE(0) === 0x1a45dfa3 &&
    data.includes('webm', 4) &&
    data.indexOf('webm') < 64
  )
    return 'video/webm'
  if (/^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(data.toString('utf8', 0, 2048))) return 'image/svg+xml'
  let meta
  try {
    meta = imageSize(data)
  } catch {
    return 'application/octet-stream'
  }
  check(
    ['jpeg', 'jpg', 'png', 'webp', 'gif', 'avif'].includes(meta.type || '') &&
      meta.width * meta.height <= 48000000 &&
      meta.width <= 32000 &&
      meta.height <= 32000,
    'Unsupported or oversized image',
  )
  return 'image/' + (meta.type === 'jpg' ? 'jpeg' : meta.type)
}
export class Blobs {
  constructor(public root: string) {
    mkdirSync(root, { recursive: true, mode: 0o700 })
  }
  file(id: string) {
    return join(this.root, digest.parse(id))
  }
  put(b: Buffer) {
    check(b.length > 0 && b.length <= MAX, 'Empty or oversized asset')
    const key = hash(b)
    if (!existsSync(this.file(key))) atomic(this.file(key), b)
    return key
  }
  get(id: string) {
    const file = this.file(id)
    check(existsSync(file), 'Missing asset ' + id, 'MISSING_ASSET')
    return readFileSync(file)
  }
  has(id: string) {
    return digest.safeParse(id).success && existsSync(this.file(id))
  }
}
