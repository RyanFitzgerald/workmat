import { app, dialog, type BrowserWindow, type MessageBoxOptions } from 'electron'
import { autoUpdater } from 'electron-updater'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

// Only release builds contain a feed. Local builds and source runs never contact GitHub.
export const updatable =
  process.platform === 'darwin' && app.isPackaged && existsSync(join(process.resourcesPath, 'app-update.yml'))

let version: string | undefined

// Downloads in the background. The update installs on the next quit unless the user restarts sooner.
export function updates(window: () => BrowserWindow | null, agents: () => number) {
  const show = (options: MessageBoxOptions) => {
    const win = window()
    return win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options)
  }
  const offer = async () => {
    const { response } = await show({
      message: 'Workmat ' + version + ' is ready',
      detail:
        'Restart now, or Workmat will update the next time it quits.' +
        (agents() ? '\n\nRestarting disconnects your agents and stops their current work.' : ''),
      buttons: ['Restart now', 'Later'],
      defaultId: 1,
      cancelId: 1,
    })
    if (response === 0) autoUpdater.quitAndInstall()
  }
  const check = async (manual = false) => {
    if (version) return manual ? offer() : undefined
    try {
      const result = await autoUpdater.checkForUpdates()
      if (!result?.isUpdateAvailable) {
        if (manual) await show({ message: 'Workmat is up to date', detail: 'Version ' + app.getVersion() })
        return
      }
      if (manual)
        void show({
          message: 'Downloading Workmat ' + result.updateInfo.version,
          detail: 'Workmat will tell you when the update is ready.',
        })
      await result.downloadPromise
    } catch {
      if (manual)
        await show({
          type: 'warning',
          message: 'Workmat could not update',
          detail: 'Check your internet connection and try again.',
        })
    }
  }
  autoUpdater.on('update-downloaded', (info) => {
    version = info.version
    // Agents can run Workmat without a window. Do not interrupt the user then.
    if (window()) void offer()
  })
  void check()
  setInterval(() => void check(), 4 * 60 * 60 * 1000)
  return () => check(true)
}
