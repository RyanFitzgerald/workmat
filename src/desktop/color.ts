import { inflateSync } from 'node:zlib'
import { PNG } from 'pngjs'

let linearTable: Float64Array | undefined
let encodedTable: Uint8ClampedArray | undefined
function tables() {
  if (!linearTable) {
    linearTable = new Float64Array(256)
    for (let i = 0; i < 256; i++) linearTable[i] = i <= 10 ? i / 3294.6 : ((i / 255 + 0.055) / 1.055) ** 2.4
    encodedTable = new Uint8ClampedArray(65536)
    for (let i = 0; i < 65536; i++) {
      const v = i / 65535
      encodedTable[i] = (v < 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055) * 255
    }
  }
  return { linear: linearTable, encoded: encodedTable! }
}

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
  const { linear, encoded } = tables()
  for (let i = 0; i < data.length; i += 4) {
    const r = linear[data[i]],
      g = linear[data[i + 1]],
      bl = linear[data[i + 2]]
    const nr = Math.round((1.22494 * r - 0.22494 * g) * 65535)
    const ng = Math.round((-0.042057 * r + 1.042057 * g) * 65535)
    const nb = Math.round((-0.019638 * r - 0.078636 * g + 1.098274 * bl) * 65535)
    data[i] = encoded[nr < 0 ? 0 : nr > 65535 ? 65535 : nr]
    data[i + 1] = encoded[ng < 0 ? 0 : ng > 65535 ? 65535 : ng]
    data[i + 2] = encoded[nb < 0 ? 0 : nb > 65535 ? 65535 : nb]
  }
  return PNG.sync.write(p)
}
