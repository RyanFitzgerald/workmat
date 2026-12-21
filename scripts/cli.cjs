#!/usr/bin/env node
const { spawn } = require('node:child_process')
const { resolve } = require('node:path')
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
const child = spawn(require('electron'), [resolve(__dirname, '..'), ...process.argv.slice(2)], {
  stdio: 'inherit',
  env,
})
child.on('exit', (code) => process.exit(code ?? 1))
for (const event of ['SIGINT', 'SIGTERM']) process.on(event, () => child.kill(event))
