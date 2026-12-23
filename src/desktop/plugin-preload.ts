import { ipcRenderer } from 'electron'
// The page is empty. This isolated script owns the only channel to Workmat, and the plugin runs
// in a worker behind it. A worker has no DOM, frames, windows or WebRTC.
const worker = new Worker('/worker.js', { type: 'module' })
worker.onmessage = async ({ data }) => {
  if (data?.tool)
    worker.postMessage({ id: data.id, ...(await ipcRenderer.invoke('tool', data.tool, data.args)) })
  else ipcRenderer.send('done', data)
}
worker.onerror = (e) =>
  ipcRenderer.send('done', { error: { message: e.message || 'The plugin did not load' } })
void ipcRenderer.invoke('start').then((payload) => worker.postMessage(payload))
