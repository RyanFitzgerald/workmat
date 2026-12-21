import { inflateSync } from 'node:zlib'
import { PNG } from 'pngjs'
// Electron can capture the monitor's Display P3 profile. PNG composites and
// PDF embeds discard ICC metadata. Convert to sRGB before blending channels.
export function srgb(b: Buffer) {
  const profile = b.indexOf('iCCP')
  if (profile < 4 || profile > 512) return b
  const name = inflateSync(
    b.subarray(b.indexOf(0, profile + 4) + 2, profile + 4 + b.readUInt32BE(profile - 4)),
    { maxOutputLength: 1048576 },
  )
    .toString('ascii')
    .replaceAll('\0', '')
  if (!name.includes('Display P3')) return b
  const p = PNG.sync.read(b),
    data = p.data
  const linear = Array.from({ length: 256 }, (_, i) =>
    i <= 10 ? i / 3294.6 : ((i / 255 + 0.055) / 1.055) ** 2.4,
  )
  const encoded = Uint8ClampedArray.from({ length: 65536 }, (_, i) => {
    const v = i / 65535
    return (v < 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055) * 255
  })
  const enc = (v: number) => encoded[Math.min(65535, Math.max(0, Math.round(v * 65535)))]
  for (let i = 0; i < data.length; i += 4) {
    const r = linear[data[i]],
      g = linear[data[i + 1]],
      b = linear[data[i + 2]]
    data[i] = enc(1.22494 * r - 0.22494 * g)
    data[i + 1] = enc(-0.042057 * r + 1.042057 * g)
    data[i + 2] = enc(-0.019638 * r - 0.078636 * g + 1.098274 * b)
  }
  return PNG.sync.write(p)
}
