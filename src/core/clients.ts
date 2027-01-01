export const clients = {
  claude: 'Claude Code',
  codex: 'Codex',
  cursor: 'Cursor',
  vscode: 'VS Code',
  antigravity: 'Antigravity',
} as const
export type ClientId = keyof typeof clients
export type ConnectionMode = ClientId | 'manual' | 'token'
export type ClientInfo = { kind: ConnectionMode; path?: string }
