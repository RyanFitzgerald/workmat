import { BrowserWindow, nativeTheme } from 'electron'

// Converting a library blocks the app, so the page has to be on screen before that starts.
export async function upgradeNotice() {
  const dark = nativeTheme.shouldUseDarkColors
  const notice = new BrowserWindow({
    width: 420,
    height: 170,
    show: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    closable: false,
    title: 'Updating your library…',
    backgroundColor: dark ? '#1c1e23' : '#ffffff',
    webPreferences: { sandbox: true, javascript: false },
  })
  const page = `<!doctype html><meta charset="utf-8"><title>Updating your library…</title><style>
    body{margin:0;height:100vh;display:grid;place-content:center;text-align:center;cursor:default;user-select:none;
      font:13px/1.5 system-ui;color:${dark ? '#f4f5f7' : '#101716'}}
    h1{font-size:16px;margin:0 0 4px}p{margin:0;opacity:.7}</style>
    <h1>Updating your library…</h1><p>Workmat opens when this is done. Keep it running.</p>`
  await notice.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(page)).catch(() => {})
  notice.show()
  await new Promise((done) => setTimeout(done, 250))
  return notice
}
