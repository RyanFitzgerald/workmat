import { closeSync, constants, fstatSync, lstatSync, mkdtempSync, openSync, readSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check } from './contract'

// A local agent can copy HTML here. MCP callers never supply a host path.
export class HtmlInboxes {
  private folders = new Map<string, { path: string; dev: number; ino: number }>()
  folder(client: string) {
    let dir = this.folders.get(client)
    if (!dir) {
      const path = mkdtempSync(join(tmpdir(), 'workmat-html-'))
      const { dev, ino } = lstatSync(path)
      dir = { path, dev, ino }
      this.folders.set(client, dir)
    }
    const st = lstatSync(dir.path)
    check(st.isDirectory() && st.dev === dir.dev && st.ino === dir.ino, 'HTML inbox changed')
    return dir.path
  }
  read(client: string, name: string) {
    const file = join(this.folder(client), name)
    const st = lstatSync(file, { throwIfNoEntry: false })
    check(st && st.isFile() && st.nlink === 1, 'Copy a regular HTML file to the htmlInbox from workmat_info.')
    const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0))
    try {
      const current = fstatSync(fd)
      check(current.isFile() && current.dev === st.dev && current.ino === st.ino, 'HTML file changed')
      check(current.size > 0 && current.size <= 4_000_000, 'HTML files must contain 1 to 4000000 bytes')
      const data = Buffer.alloc(current.size)
      let offset = 0
      while (offset < data.length) {
        const n = readSync(fd, data, offset, data.length - offset, null)
        check(n, 'Incomplete HTML file')
        offset += n
      }
      return new TextDecoder('utf-8', { fatal: true }).decode(data)
    } finally {
      closeSync(fd)
    }
  }
  clear() {
    for (const client of this.folders.keys()) {
      try {
        rmSync(this.folder(client), { recursive: true, force: true })
      } catch {
        /* Ignore missing or replaced temporary folders. */
      }
    }
    this.folders.clear()
  }
}
