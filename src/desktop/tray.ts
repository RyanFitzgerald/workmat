import { Menu, Tray, nativeImage, type MenuItemConstructorOptions } from 'electron'
import { join } from 'node:path'

type State = {
  agents: number
  // Projects with a question that waits for the user, newest first.
  questions: string[]
  // The version that is ready to install.
  update?: string
}
type Actions = {
  open: () => void
  question: (projectId: string) => void
  update: () => void
  quit: () => void
}

// Shows that Workmat is running when its window is closed.
export function createTray(assets: string, actions: Actions) {
  const mac = process.platform === 'darwin'
  // macOS recolors a file whose name ends in Template for the menu bar.
  const tray = new Tray(nativeImage.createFromPath(join(assets, mac ? 'trayTemplate.png' : 'tray.png')))
  tray.setToolTip('Workmat')
  // A click on macOS opens the menu.
  if (!mac) tray.on('click', actions.open)
  return ({ agents, questions, update }: State) => {
    const count = questions.length
    if (mac) tray.setTitle(count ? String(count) : '')
    const items: MenuItemConstructorOptions[] = [
      { label: 'Open Workmat', click: actions.open },
      ...(count
        ? [
            {
              label: count === 1 ? '1 question waiting' : count + ' questions waiting',
              click: () => actions.question(questions[0]),
            },
          ]
        : []),
      { type: 'separator' },
      {
        label: agents ? agents + (agents === 1 ? ' agent' : ' agents') + ' connected' : 'No agents connected',
        enabled: false,
      },
      ...(update ? [{ label: 'Restart to update to ' + update, click: actions.update }] : []),
      { type: 'separator' },
      { label: 'Quit completely', click: actions.quit },
    ]
    tray.setContextMenu(Menu.buildFromTemplate(items))
  }
}
