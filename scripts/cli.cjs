#!/usr/bin/env node
const { spawn } = require('node:child_process')
const { homedir } = require('node:os')
const { join, resolve } = require('node:path')
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
const root = resolve(__dirname, '..')
let args = [root, ...process.argv.slice(2)]
if (process.argv.slice(2).join(' ') === 'mcp --stdio') {
  const appData = process.env.APPDATA || join(homedir(), 'Library', 'Application Support')
  args = [join(root, 'dist', 'adapter.cjs'), env.WORKMAT_PROFILE || join(appData, 'Workmat'), root]
  env.ELECTRON_RUN_AS_NODE = '1'
}
const child = spawn(require('electron'), args, {
  stdio: 'inherit',
  env,
})
child.on('exit', (code) => process.exit(code ?? 1))
for (const event of ['SIGINT', 'SIGTERM']) process.on(event, () => child.kill(event))
