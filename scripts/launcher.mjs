import { mkdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
mkdirSync('test-results/bin', { recursive: true })
execFileSync(
  'go',
  [
    'build',
    '-trimpath',
    '-buildvcs=false',
    '-ldflags=-s -w',
    '-o',
    'test-results/bin/workmat.exe',
    './src/launcher/main_windows.go',
  ],
  {
    env: { ...process.env, GOOS: 'windows', GOARCH: 'amd64', CGO_ENABLED: '0' },
    stdio: 'inherit',
  },
)
