import { contextBridge, ipcRenderer } from 'electron'
if (process.isMainFrame)
  contextBridge.exposeInMainWorld('workmat', {
    call: (tool: string, args: any = {}) => ipcRenderer.invoke('call', tool, args),
    local: (action: string, args: any = {}) => ipcRenderer.invoke('local', action, args),
    listen: (fn: (event: any) => void) => {
      const handler = (_: any, e: any) => fn(e)
      ipcRenderer.on('event', handler)
      return () => ipcRenderer.off('event', handler)
    },
  })
