import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// Collect the packages in the desktop bundles, including nested dependencies.
// Build tools and the test harness do not ship in the app.
export function writeNotices(...builds) {
  const dirs = new Set(['node_modules/electron'])
  for (const { metafile } of builds) {
    for (const output of Object.values(metafile.outputs)) {
      for (const input of Object.keys(output.inputs)) {
        const dir = input.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1]
        if (dir) dirs.add(dir)
      }
    }
  }
  const entries = [...dirs].sort().map((dir) => {
    const read = (name) => readFileSync(join(dir, name), 'utf8')
    const { name, version } = JSON.parse(read('package.json'))
    const files = readdirSync(dir).filter((file) => /^(licen[sc]e|notice)(\..*)?$/i.test(file))
    const texts = files.sort().map(read)
    if (!files.some((file) => /^licen[sc]e/i.test(file))) {
      // Some packages declare a license but ship no file. Keep a reviewed copy in resources/licenses.
      const reviewed = 'resources/licenses/' + name.replace('/', '-') + '.txt'
      if (!existsSync(reviewed)) throw Error('Check the license for ' + name)
      texts.push(readFileSync(reviewed, 'utf8'))
    }
    return [name + ' ' + version, ...texts].join('\n\n')
  })
  writeFileSync('dist/DEPENDENCY-LICENSES.txt', entries.join('\n' + '-'.repeat(72) + '\n\n'))
}
