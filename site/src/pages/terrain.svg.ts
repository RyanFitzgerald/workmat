// Draw the landscape once at build time. Each ridge masks the mesh behind it.
export function GET() {
  const hill = (x: number, z: number) => Math.exp(-x * x - z * z)
  const rows: string[] = []
  let previous: number[][] = []
  for (let depth = 0; depth <= 74; depth++) {
    const z = depth / 74
    const points = []
    for (let i = 0; i <= 160; i++) {
      const x = (i - 80) * (10 + 4 * z) + 800
      const peaks =
        185 * hill((x - 82 - z * 170) / 163, (z - 0.25) * 4) +
        107 * hill((x - 350 + z * 55) / 126, (z - 0.16) * 6) +
        126 * hill((x - 40) / 210, (z - 0.6) * 6) +
        102 * hill((x - 1270 - z * 68) / 155, (z - 0.32) * 6) +
        207 * hill((x - 1490 + z * 145) / 152, (z - 0.19) * 4) +
        186 * hill((x - 1604 + z * 40) / 182, (z - 0.54) * 5)
      const wave =
        Math.sin(x / 68 + z * 12) + 0.55 * Math.sin(x / 34 - z * 17) + 0.23 * Math.sin(x / 17 + z * 18)
      const y = 254 + 247 * z + 28 * hill((x - 800) / 300, z) - peaks * (1 + wave * 0.15) + 14 * wave
      points.push([Math.round(x), Math.round(y * 10) / 10])
    }
    const line = points.filter(([x]) => x >= -16 && x <= 1616).join(' ')
    const wires = previous.length
      ? points.map(([x, y], i) => (x < 0 || x > 1600 ? '' : 'M' + previous[i] + 'L' + x + ',' + y)).join('')
      : ''
    rows.push(`<path fill="#f7faf6" d="M${line} V600 H-50Z"/><path d="${wires}"/>`)
    previous = points
  }
  return new Response(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 520" fill="none" stroke="#31805f" stroke-width=".85" preserveAspectRatio="none">${rows.join('')}</svg>`,
    {
      headers: { 'Content-Type': 'image/svg+xml' },
    },
  )
}
