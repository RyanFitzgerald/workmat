import { closeSync, constants, fstatSync, lstatSync, mkdtempSync, openSync, readSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check } from './contract'

// A local agent can copy HTML and asset files here. MCP callers never supply a host path.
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
  html(client: string, name: string) {
    return new TextDecoder('utf-8', { fatal: true }).decode(this.read(client, name, 4_000_000))
  }
  read(client: string, name: string, max: number) {
    const file = join(this.folder(client), name)
    const st = lstatSync(file, { throwIfNoEntry: false })
    check(st && st.isFile() && st.nlink === 1, 'Copy a regular file to the htmlInbox from workmat_info.')
    const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0))
    try {
      const current = fstatSync(fd)
      check(current.isFile() && current.dev === st.dev && current.ino === st.ino, 'Inbox file changed')
      check(current.size > 0 && current.size <= max, 'This file must contain 1 to ' + max + ' bytes')
      const data = Buffer.alloc(current.size)
      let offset = 0
      while (offset < data.length) {
        const n = readSync(fd, data, offset, data.length - offset, null)
        check(n, 'Incomplete inbox file')
        offset += n
      }
      return data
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
