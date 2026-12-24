import { app, dialog, type BrowserWindow, type MessageBoxOptions } from 'electron'
import { autoUpdater } from 'electron-updater'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

// Only release builds contain a feed. Local builds and source runs never contact GitHub.
export const updatable =
  process.platform === 'darwin' && app.isPackaged && existsSync(join(process.resourcesPath, 'app-update.yml'))

export type UpdateState =
  | { status: 'idle' | 'checking' }
  | { status: 'available' | 'ready'; version: string }
  | { status: 'downloading'; version: string; percent?: number }

export function updates(
  window: () => BrowserWindow | null,
  agents: () => number,
  changed: (state: UpdateState) => void,
) {
  let state: UpdateState = { status: 'idle' }
  const set = (next: UpdateState) => {
    state = next
    changed(next)
  }
  const show = (options: MessageBoxOptions) => {
    const win = window()
    return win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options)
  }
  const failed = () =>
    show({
      type: 'warning',
      message: 'Workmat could not update',
      detail: 'Check your internet connection and try again.',
    })
  let prompting = false
  const restart = async () => {
    if (state.status !== 'ready' || prompting) return
    prompting = true
    try {
      const { response } = await show({
        message: 'Workmat ' + state.version + ' is ready',
        detail:
          'Restart now, or Workmat will update the next time it quits.' +
          (agents() ? '\n\nRestarting disconnects your agents and stops their current work.' : ''),
        buttons: ['Restart now', 'Later'],
        defaultId: 1,
        cancelId: 1,
      })
      if (response === 0) autoUpdater.quitAndInstall()
    } finally {
      prompting = false
    }
  }

  // Settings offers a Download button. Scheduled checks and the File menu still download automatically.
  autoUpdater.autoDownload = false
  autoUpdater.on('download-progress', ({ percent }) => {
    if (state.status !== 'downloading') return
    const value = Math.max(0, Math.min(100, Math.floor(percent)))
    if (value !== state.percent) set({ ...state, percent: value })
  })
  const download = async (manual = true) => {
    if (state.status !== 'available') return
    const { version } = state
    set({ status: 'downloading', version })
    try {
      await autoUpdater.downloadUpdate()
    } catch {
      set({ status: 'available', version })
      if (manual) await failed()
      return
    }
    set({ status: 'ready', version })
    // Agents can run Workmat without a window. Do not interrupt the user then.
    if (window()) await restart()
  }
  const check = async (source: 'settings' | 'menu' | 'background') => {
    const manual = source !== 'background'
    if (state.status === 'ready') return manual ? restart() : undefined
    if (state.status === 'checking' || state.status === 'downloading') {
      if (source === 'menu')
        await show({
          message:
            state.status === 'downloading' ? 'Downloading Workmat ' + state.version : 'Checking for updates…',
          detail: 'You can follow the update in Settings.',
        })
      return
    }
    const previous = state
    set({ status: 'checking' })
    try {
      const result = await autoUpdater.checkForUpdates()
      if (!result?.isUpdateAvailable) {
        set({ status: 'idle' })
        if (manual) await show({ message: 'Workmat is up to date', detail: 'Version ' + app.getVersion() })
        return
      }
      const version = result.updateInfo.version
      set({ status: 'available', version })
      if (source === 'settings') return
      if (source === 'menu')
        void show({
          message: 'Downloading Workmat ' + version,
          detail: 'Workmat will tell you when the update is ready.',
        })
      return download(manual)
    } catch {
      set(previous)
      if (manual) await failed()
    }
  }
  void check('background')
  setInterval(() => void check('background'), 4 * 60 * 60 * 1000)
  return {
    get state() {
      return state
    },
    check,
    download,
    restart,
  }
}
