import { examples } from './examples'
import {
  app,
  safeStorage,
  protocol,
  session,
  BrowserWindow,
  ipcMain,
  dialog,
  nativeTheme,
  Menu,
  clipboard,
  type IpcMainInvokeEvent,
} from 'electron'
import { join, extname, basename } from 'node:path'
import { existsSync, readFileSync, statSync, writeFileSync, rmSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import { parseLink, linkServer, linkPort, workmatLink } from '../core/links'
import { starterFiles } from '../core/starter'
import { bundleKey } from '../core/components'
import { Service } from '../core/service'
import { visible } from '../core/geometry'
import { Store } from '../core/store'
import { owner, check, failure, rect, point, schemas, type Args, type Tool } from '../core/contract'
import { atomic, media, readPackage } from '../core/files'
import { importSystem } from '../core/systems'
import { Documents, componentHTML } from './document'
import { Preview, restrict } from './preview'
import { pluginRunner } from './plugins'
import { maxSource, parsePlugin } from '../core/plugins'
import { bundledSkill, installSkill, skillStatus } from './skills'
import { Workspace } from './workspace'
import { connectionSettings, issue, unlock, manualConfiguration, revoke } from './connections'
import { installLauncher, pathTarget, enableCommand, type Runtime } from './launcher'
import { listen, loopback } from './transport'
import { relay, upgradeMarker } from './relay'
import { upgradeNotice } from './upgrade'
import { createTray } from './tray'
import { updatable, updates } from './updates'

app.setName('Workmat')
app.commandLine.appendSwitch('force-color-profile', 'srgb')
const profile = process.env.WORKMAT_PROFILE || join(app.getPath('appData'), 'Workmat')
app.setPath('userData', profile)
const root = app.getAppPath(),
  assets = __dirname,
  samples = join(__dirname, 'systems')
const launchArgs = app.isPackaged ? [] : [root]
const adapter = process.argv.includes('mcp') && process.argv.includes('--stdio')
const serviceOnly = process.argv.includes('--service')
let win: BrowserWindow | null = null,
  workspace: Workspace,
  service: Service,
  docs: Documents,
  preview: Preview
let closeSocket: (() => void) | undefined,
  http: ReturnType<typeof loopback> | undefined,
  links: ReturnType<typeof linkServer> | undefined
let clients = 0,
  closing = false,
  idle: NodeJS.Timeout | undefined
let updater: ReturnType<typeof updates> | undefined
let showTray: ReturnType<typeof createTray> | undefined
// Once the user opens Workmat, it runs until they quit. A copy that only an agent started still exits.
let opened = false
let lastProject: string | undefined
// Separate profiles must never touch the account's real client configurations.
const isolated = !!process.env.WORKMAT_PROFILE
const runtime: Runtime = {
  home: isolated ? join(profile, 'home') : app.getPath('home'),
  appData: isolated ? join(profile, 'appData') : app.getPath('appData'),
  isolated,
  packaged: app.isPackaged,
  executable: process.execPath,
  source: root,
  resources: process.resourcesPath,
}
const emit = (data: any) => win?.webContents.send('event', data)
function idleCheck(count = clients) {
  clients = count
  clearTimeout(idle)
  if (!clients && !win && !http && !opened) idle = setTimeout(() => app.quit(), 20000)
  refreshTray()
}
function refreshTray() {
  if (!showTray || !service.store.db.isOpen) return
  const state = updater?.state
  showTray({
    agents: clients,
    questions: [...service.store.pending()].flatMap(([projectId, { waitingOnUser }]) =>
      waitingOnUser ? [projectId] : [],
    ),
    update: state?.status === 'ready' ? state.version : undefined,
  })
}
function handleHttp(port: number) {
  http?.close()
  http = undefined
  if (!port) return
  const listener = loopback(port, service, (t) => workspace.auth(t))
  http = listener
  listener.on('error', () => {
    http = undefined
    workspace.save({ port: 0 })
    emit({ error: 'This local HTTP port is unavailable.' })
  })
}
function prefs() {
  const { root, theme, approved, hosted, port } = workspace.conf
  return {
    root,
    theme,
    approved,
    disabledStarters: workspace.conf.disabledStarters,
    hosted,
    port,
    ...connectionSettings(workspace, runtime),
    version: app.getVersion(),
    updatable,
    project: lastProject,
  }
}
async function importFile(file: string) {
  const system = extname(file).toLowerCase() === '.zip'
  const choice = await dialog.showMessageBox(win!, {
    message: 'Import a copy of ' + basename(file) + '?',
    detail: system
      ? 'Import this design system into your library.'
      : 'Create a separate project in your library.',
    buttons: ['Import', 'Cancel'],
    cancelId: 1,
  })
  if (choice.response !== 0) return
  const data = service.call(
    system ? 'system_import' : 'project_import',
    { base64: readPackage(file).toString('base64') },
    owner,
  )
  emit({ open: system ? 'system' : 'project', id: data.id })
  return data
}
function overlay() {
  return {
    height: 31,
    color: nativeTheme.shouldUseDarkColors ? '#1c1e23' : '#ffffff',
    symbolColor: nativeTheme.shouldUseDarkColors ? '#f4f5f7' : '#101716',
  }
}
let ready = false
let pendingLink = process.argv.find((arg) => arg.startsWith('workmat:'))
function followLink(url: string) {
  if (!service || !ready || !win) {
    pendingLink = url
    if (service) openWindow()
    return
  }
  openWindow()
  try {
    const link = parseLink(url)
    check(link, 'Invalid Workmat link')
    const result = service.call('workmat_link', link, owner)
    check(result.url === url, 'Invalid Workmat link')
    emit({ link })
  } catch {
    emit({ error: 'This link is invalid or its target is unavailable in this workspace.' })
  }
}
function hideDock() {
  app.dock?.hide()
  // Electron ignores this within a second of showing the icon.
  setTimeout(() => !win && !closing && app.dock?.hide(), 1100)
}
function openWindow() {
  opened = true
  clearTimeout(idle)
  if (win) {
    win.show()
    win.focus()
    return
  }
  app.dock?.show()
  const chrome =
    process.platform === 'darwin'
      ? { titleBarStyle: 'hidden' as const, trafficLightPosition: { x: 13, y: 9 } }
      : process.platform === 'win32'
        ? { titleBarStyle: 'hidden' as const, titleBarOverlay: overlay() }
        : {}
  win = new BrowserWindow({
    ...chrome,
    width: 1440,
    height: 900,
    minWidth: 780,
    minHeight: 510,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#14161a' : '#f4f6f3',
    title: 'Workmat',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      webSecurity: true,
      contextIsolation: true,
      sandbox: true,
      webviewTag: false,
    },
  })
  restrict(win.webContents)
  win.webContents.on('will-frame-navigate', (e) => {
    if (e.isMainFrame || !e.url.startsWith('wmframe://')) e.preventDefault()
  })
  win.once('ready-to-show', () => win?.show())
  win.on('closed', () => {
    ready = false
    win = null
    for (const url of guestDocs) docs.drop(url)
    guestDocs.clear()
    // Keep running in the tray. Closing frees the window's memory.
    if (!closing) hideDock()
    idleCheck()
  })
  win.loadURL('wmapp://shell/index.html')
}
async function saveFile(name: string, data: Buffer) {
  const dest = await dialog.showSaveDialog(win!, { defaultPath: name.replace(/[\\/:*?"<>|]/g, '-') })
  if (!dest.filePath || dest.canceled) return false
  atomic(dest.filePath, data)
  return true
}
const guestDocs = new Set<string>()
const trusted = (e: IpcMainInvokeEvent) =>
  check(
    e.sender === win?.webContents &&
      e.senderFrame === win.webContents.mainFrame &&
      e.senderFrame.url === 'wmapp://shell/index.html',
    'Untrusted frame',
    'FORBIDDEN',
  )
function guard(fn: (name: any, a: any) => any) {
  return async (e: IpcMainInvokeEvent, name: string, args: any) => {
    try {
      trusted(e)
      return { data: await fn(name, args) }
    } catch (error) {
      return { error: failure(error) }
    }
  }
}
let pendingCapture: { id: string; bytes: Buffer } | undefined
async function local(action: string, a: any) {
  const db = service.store
  switch (action) {
    case 'ready':
      ready = true
      if (pendingLink) {
        const link = pendingLink
        pendingLink = undefined
        followLink(link)
      }
      return
    case 'prefs':
      return prefs()
    case 'bootstrap': {
      const settings = prefs()
      const projects: any[] = []
      let cursor: string | undefined
      do {
        const res = service.call('project_list', { cursor, limit: 1000 }, owner)
        projects.push(...res.items)
        cursor = res.cursor
      } while (cursor)
      const systems = service.call('system_list', {}, owner).items
      const activeProject = projects.find((item) => item.id === settings.project) || projects[0]
      let scene: any,
        history: any[] = [],
        comments: any[] = [],
        plugins: any[] = []
      if (activeProject) {
        const key = activeProject.id
        const rev = activeProject.revision
        const readAll = (tool: Tool, args: any) => {
          const items: any[] = []
          let cur: string | undefined, last: any
          do {
            last = service.call(tool, { ...args, cursor: cur, limit: 1000 }, owner)
            items.push(...last.items)
            cur = last.cursor
          } while (cur)
          return { ...last, items }
        }
        scene = readAll('scene_read', { projectId: key, revision: rev })
        history = readAll('revision_list', { projectId: key }).items
        comments = readAll('comment_list', { projectId: key }).items
        plugins = service.plugins(owner, key, rev)
      } else {
        plugins = service.plugins(owner)
      }
      return {
        prefs: settings,
        projects,
        systems,
        projectId: activeProject?.id || '',
        scene,
        history,
        comments,
        plugins,
      }
    }
    // A new window returns to this project.
    case 'project':
      lastProject = z.string().max(96).parse(a.id)
      return
    // Agents have no way to answer. Only this window can.
    case 'answer':
      return service.answer(a.projectId, a.questionId, a.answer)
    case 'updateState':
      return updater?.state
    case 'checkForUpdates':
    case 'downloadUpdate':
    case 'restartToUpdate':
      if (!updater) throw Error('Updates are unavailable in this build.')
      if (action === 'downloadUpdate') return updater.download()
      if (action === 'restartToUpdate') return updater.restart()
      return updater.check('settings')
    case 'copyToken':
      clipboard.writeText(
        'var(--' +
          z
            .string()
            .regex(/^[a-z][a-z0-9-]*$/)
            .parse(a.key) +
          ')',
      )
      return
    case 'freeze': {
      const [x, y, width, height] = rect.parse(a.rect).map(Math.round)
      return (await win!.webContents.capturePage({ x, y, width, height })).toDataURL()
    }
    case 'theme':
      nativeTheme.themeSource = z.enum(['system', 'light', 'dark']).parse(a.theme)
      workspace.save({ theme: a.theme })
      return prefs()
    case 'import': {
      const result = await dialog.showOpenDialog(win!, {
        properties: ['openFile'],
        filters: [{ name: 'Workmat project or system', extensions: ['workmat', 'zip'] }],
      })
      if (!result.canceled) return importFile(result.filePaths[0])
      return
    }
    case 'plugins':
      return service.plugins(owner, a.projectId, a.revision)
    // The sidebar sends the digest it showed. A version saved since then needs its own review.
    case 'pluginSwitch': {
      const { manifest, digest } = service.saved(a.id)
      const old = workspace.conf.plugins?.[a.id]
      check(!a.on || a.digest === digest, 'This plugin changed. Review the new version first.', 'CONFLICT')
      workspace.save({
        plugins: {
          ...workspace.conf.plugins,
          [a.id]: {
            digest: a.on ? digest : (old?.digest ?? ''),
            on: !!a.on,
            auto: (old?.auto || []).filter((k) => manifest.actions[k]?.auto),
          },
        },
      })
      return
    }
    case 'pluginAuto': {
      const plugins = { ...workspace.conf.plugins },
        old = plugins[a.id]
      check(old?.on, 'Turn on this plugin first')
      const auto = old.auto.filter((k) => k !== a.action)
      if (a.on) auto.push(z.string().max(48).parse(a.action))
      plugins[a.id] = { ...old, auto }
      workspace.save({ plugins })
      return
    }
    case 'pluginCheck': {
      const args = schemas.plugin_call.parse(a) as unknown as Args<'plugin_call'>
      check(workspace.conf.plugins?.[args.pluginId]?.auto.includes(args.action), 'Automatic runs are off')
      return service.runPlugin(args, owner, true)
    }
    case 'pluginSource':
      return service.saved(a.id).source
    case 'pluginSave':
      return saveFile(a.id + '.plugin.js', Buffer.from(service.saved(a.id).source))
    case 'pluginAdd': {
      const picked = await dialog.showOpenDialog(win!, {
        properties: ['openFile'],
        filters: [{ name: 'Workmat plugin', extensions: ['js'] }],
      })
      if (picked.canceled) return
      check(statSync(picked.filePaths[0]).size <= maxSource * 4, 'This file is too large for a plugin')
      const source = readFileSync(picked.filePaths[0], 'utf8')
      const { id } = parsePlugin(source).manifest
      const base = db.one('SELECT digest FROM plugins WHERE id=?', id)?.digest
      return service.call('plugin_apply', { source, base }, owner).id
    }
    case 'pluginRemove': {
      const { manifest } = service.saved(a.id)
      const { response } = await dialog.showMessageBox(win!, {
        message: 'Remove ' + manifest.name + '?',
        detail: 'Pages it made stay in your projects. Save a copy first if you may want it again.',
        buttons: ['Remove', 'Cancel'],
        cancelId: 1,
      })
      if (response !== 0) return false
      db.run('DELETE FROM plugins WHERE id=?', a.id)
      const plugins = { ...workspace.conf.plugins }
      delete plugins[a.id]
      workspace.save({ plugins })
      return true
    }
    case 'skillStatus':
      return skillStatus(runtime)
    case 'installSkill':
      return installSkill(runtime, a.target, async (file) => {
        const { response } = await dialog.showMessageBox(win!, {
          type: 'warning',
          message: 'Replace the existing Workmat skill?',
          detail:
            'The file differs from the bundled skill. Replacing it will remove any custom instructions.\n\n' +
            file,
          buttons: ['Cancel', 'Replace skill'],
          defaultId: 0,
          cancelId: 0,
        })
        return response === 1
      })
    case 'saveSkill':
      return saveFile('SKILL.md', bundledSkill(runtime))
    case 'exportDetails': {
      const warnings = new Set<string>()
      const history = db
        .history(a.projectId)
        .filter((r) => r.revision === a.revision || (a.history && r.revision < a.revision))
      const included = new Set(history.map((r) => r.revision))
      const threads = db.threads(a.projectId).filter((t) => included.has(t.revision))
      const selected = db.scene(a.projectId, a.revision)
      for (const rev of history) {
        const s = rev.revision === a.revision ? selected : db.scene(a.projectId, rev.revision)
        if (s.system) {
          const sys = db.system(s.system.id, s.system.version, s.system.digest)
          for (const f of sys.manifest.fonts)
            if (f.hostedFamily)
              warnings.add(f.family + ' is a hosted font. Its files do not travel with the project.')
          if (
            sys.manifest.components &&
            !starterFiles(sys) &&
            s.items.some((i) => i.html?.includes('data-wm-component'))
          ) {
            warnings.add(
              service.componentRuntime(sys) === 'approved'
                ? 'A recipient must approve the linked components.'
                : 'The linked components are blocked in this workspace.',
            )
          }
        }
        if (
          s.items.some((i) => i.html && /(?:src|href|url)\s*[=(]\s*['"]?(?:https?:|file:|\/\/)/i.test(i.html))
        )
          warnings.add(
            'External files are blocked. Replace the links with local assets for a complete export.',
          )
      }
      return {
        items: visible(selected).map(({ id, name }) => ({ id, name })),
        slides: !!selected.slides?.length,
        revisions: history.length,
        comments: threads.length,
        captures: threads.filter((t) => t.crop).length,
        warnings: [...warnings],
      }
    }
    case 'export': {
      const data = await service.call(a.systemId ? 'system_export' : 'project_export', a, owner)
      const name = a.systemId
        ? a.systemId + '-' + a.version + '.zip'
        : db.getProject(a.projectId).name + '-r' + a.revision + '.' + a.format
      return saveFile(name, Buffer.from(data.base64, 'base64'))
    }
    case 'examples': {
      const sys = db.system('roam', '1.0.0')
      const bundled = importSystem(db.blobs, readFileSync(join(samples, 'roam.zip')))
      check(sys.digest === bundled.digest, 'Bundled system conflict')
      const response = await dialog.showMessageBox(win!, {
        message: 'Load the five example projects?',
        detail:
          'The Roam website uses the included button and search components. Allow this bundled version to run inside its preview?',
        buttons: ['Load and allow', 'Load with scripts blocked', 'Cancel'],
        cancelId: 2,
      })
      if (response.response === 2) return
      if (response.response === 0)
        workspace.save({ approved: [...new Set([...workspace.conf.approved, bundleKey(sys)])] })
      const id = examples(db, assets)
      emit({ open: 'project', id })
      return id
    }
    case 'sizes':
      return db.sizes()
    // Agents can move a project to Trash. Only this window can delete it for good.
    case 'purge': {
      const { id, name, revision } = db.getProject(a.id)
      const { response } = await dialog.showMessageBox(win!, {
        type: 'warning',
        message: 'Permanently delete “' + name + '”?',
        detail:
          'This removes the project with its comments and all ' +
          revision +
          (revision === 1 ? ' revision' : ' revisions') +
          '. You cannot undo it. To keep a copy, restore the project and export it first.',
        buttons: ['Delete permanently', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
      })
      if (response !== 0) return false
      const settings = JSON.stringify(workspace.conf)
      service.store.purge(id, owner, (digest) => settings.includes(digest))
      service.changed?.('project_manage', id)
      return true
    }
    case 'latestBackup':
      return workspace.latestBackup(db)
    case 'backup':
      return workspace.backup(db)
    case 'move': {
      const { filePaths, canceled } = await dialog.showOpenDialog(win!, {
        properties: ['openDirectory', 'createDirectory'],
      })
      if (canceled) return prefs()
      const dest = filePaths[0]
      const { response } = await dialog.showMessageBox(win!, {
        message: 'Move your Workmat library?',
        detail:
          workspace.conf.root +
          '\n→ ' +
          join(dest, 'Workmat Library') +
          '\n\nWorkmat keeps the original files.',
        buttons: ['Move library', 'Cancel'],
        cancelId: 1,
      })
      if (response) return prefs()
      check(!preview.busy(), 'Wait for active renders to finish')
      service.busy = true
      preview.clear()
      docs.docs.clear()
      try {
        service.store = workspace.move(db, dest)
      } catch (e) {
        if (!db.db.isOpen) service.store = new Store(workspace.conf.root)
        throw e
      } finally {
        service.busy = false
        emit({ refresh: true })
      }
      return prefs()
    }
    case 'enableCommand': {
      const choice = await dialog.showMessageBox(win!, {
        message: 'Use workmat in your terminal?',
        detail:
          'Workmat will add its command folder to ' +
          pathTarget(runtime) +
          '. New terminal windows will use this setting. Connected agents already use the full path.',
        buttons: ['Add to PATH', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
      })
      if (choice.response === 0) await enableCommand(workspace, runtime)
      return prefs()
    }
    case 'copyCommand': {
      const cmd = installLauncher(workspace, runtime)
      const quoted =
        process.platform === 'win32'
          ? "& '" + cmd.replaceAll("'", "''") + "'"
          : "'" + cmd.replaceAll("'", "'\\''") + "'"
      clipboard.writeText(quoted + ' mcp --stdio')
      return
    }
    case 'installLauncher':
      installLauncher(workspace, runtime)
      return prefs()
    case 'rotate':
    case 'grant': {
      const result = await issue(
        workspace,
        runtime,
        safeStorage,
        a,
        action === 'rotate' ? z.string().min(1).parse(a.id) : undefined,
      )
      if (result.config) clipboard.writeText(JSON.stringify(result.config, null, 2))
      return { settings: prefs(), ...result }
    }
    case 'copyConfiguration': {
      const config = manualConfiguration(workspace, runtime, JSON.parse(a.text).mcpServers.workmat.env)
      clipboard.writeText(JSON.stringify(config, null, 2))
      return
    }
    case 'copyLink': {
      const url = workmatLink(db, a.version ? { systemId: a.id, version: a.version } : { projectId: a.id })
      clipboard.writeText(a.idOnly ? a.id : url)
      return
    }
    case 'copyEndpoint':
      check(workspace.conf.port, 'The local HTTP server is off.')
      clipboard.writeText('http://127.0.0.1:' + workspace.conf.port + '/mcp')
      return
    case 'revoke': {
      const warning = revoke(workspace, runtime, a.id)
      return { ...prefs(), warning }
    }
    case 'http': {
      const port = z.union([z.literal(0), z.number().int().min(1024).max(65535)]).parse(a.port)
      handleHttp(port)
      workspace.save({ port })
      return prefs()
    }
    case 'font': {
      const sys = db.system(a.systemId, a.version),
        f = sys.manifest.fonts.find((f: any) => f.hostedFamily === a.family)
      check(f, 'Select a hosted font')
      const url = new URL(a.url)
      check(
        url.origin === 'https://fonts.gstatic.com' && url.pathname.endsWith('.woff2'),
        'Use a fonts.gstatic.com WOFF2 URL',
      )
      const confirm = await dialog.showMessageBox(win!, {
        message: 'Download ' + a.family + ' for offline previews?',
        detail: url.href + '\nCheck that the license allows local use.',
        buttons: ['Download', 'Cancel'],
        cancelId: 1,
      })
      if (confirm.response) return
      const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000) })
      check(res.ok && Number(res.headers.get('content-length')) <= 8000000, 'Invalid font response')
      const b = Buffer.from(await res.arrayBuffer())
      check(b.length < 8000000 && media(b) === 'font/woff2', 'Invalid font')
      workspace.save({ hosted: { ...workspace.conf.hosted, [a.family]: db.blobs.put(b) } })
      preview.clear()
      emit({ refresh: true })
      return prefs()
    }
    case 'approve': {
      const s = db.system(a.systemId, a.version, a.digest)
      check(s.manifest.components, 'No bundle')
      if (starterFiles(s)) {
        const disabledStarters = (workspace.conf.disabledStarters || []).filter((d) => d !== s.digest)
        if (!a.allow) disabledStarters.push(s.digest)
        workspace.save({ disabledStarters })
      } else {
        const key = bundleKey(s)
        const approved = workspace.conf.approved.filter((d) => d !== s.digest && d !== key)
        if (a.allow) {
          const { response } = await dialog.showMessageBox(win!, {
            type: 'warning',
            message: 'Allow this component code to run in previews?',
            detail:
              s.name +
              ' ' +
              s.version +
              '\nScript SHA-256 ' +
              s.files[s.manifest.components.script] +
              '\n\nThis also covers later versions with the same script and exports. Style and token changes keep it. Only allow code you have reviewed. This build has not passed independent security review.',
            buttons: ['Cancel', 'Allow this code'],
            defaultId: 0,
            cancelId: 0,
          })
          if (response !== 1) return prefs()
          approved.push(key)
        }
        workspace.save({ approved })
      }
      preview.clear()
      docs.docs.clear()
      emit({ refresh: true })
      return prefs()
    }
    case 'captureComment': {
      const [x, y, width, height] = rect.parse(a.capture).map(Math.round)
      const id = z.string().max(96).parse(a.id)
      if (width > 0 && height > 0) {
        const image = await win!.webContents.capturePage({ x, y, width, height })
        if (!image.isEmpty())
          pendingCapture = { id, bytes: image.resize({ width: Math.min(900, width) }).toPNG() }
      }
      return id
    }
    case 'comment': {
      const crop = pendingCapture?.id === a.input.requestId ? pendingCapture?.bytes : undefined
      pendingCapture = undefined
      return service.call('comment_write', a.input, owner, crop)
    }
    case 'drop':
      if (guestDocs.delete(a.url)) docs.drop(a.url)
      return
    case 'tile':
    case 'live': {
      const view = db.sceneView(a.projectId, a.revision),
        i = view.byId.get(a.itemId)
      check(i && i.kind !== 'group', 'Unknown frame')
      if (action === 'live') {
        const doc = docs.create(a.projectId, view.scene, i)
        guestDocs.add(doc.url)
        return { url: doc.url, warnings: doc.warnings }
      }
      const scale = z.number().positive().max(2).parse(a.scale)
      const tile = a.tile ? rect.parse(a.tile) : undefined
      const data = await preview.tile(
        a.projectId,
        view.scene,
        i,
        scale,
        tile,
        a.scroll ? point.parse(a.scroll) : undefined,
      )
      return data.toString('base64')
    }
    case 'copyComponent':
    case 'systemSample': {
      const sys = db.system(a.systemId, a.version, a.digest)
      const html = componentHTML(sys, a.component, a.props)
      if (action === 'copyComponent') {
        clipboard.writeText(html)
        return
      }
      check(docs.approved(sys), 'Enable live previews for this version first.')
      const doc = docs.create(
        '',
        { items: [], system: { id: sys.id, version: sys.version, digest: sys.digest } },
        {
          id: 'sample',
          kind: 'html',
          rect: [0, 0, 800, 160],
          html: `<style>
            body { margin:0; min-height:100vh; display:grid; align-items:center;
              color:var(--ink,#18201f); font:14px/1.5 var(--font-primary,system-ui,sans-serif);
              background:radial-gradient(circle,color-mix(in srgb,currentColor 13%,transparent) .8px,transparent .95px)
                center / 18px 18px var(--surface-100,#f8f9fb) }
            #sample { display:grid; grid-template-columns:minmax(0,1fr); justify-items:center; margin:24px }
          </style><body><div id="sample">${html}</div></body>`,
        },
        true,
      )
      guestDocs.add(doc.url)
      return { url: doc.url, warnings: doc.warnings }
    }
    case 'systemFile': {
      const s = db.system(a.systemId, a.version)
      check(Object.hasOwn(s.files, a.file), 'Unknown file')
      const data = db.blobs.get(s.files[a.file])
      if (a.save) return saveFile(a.file, data)
      const type = media(data)
      check(type.startsWith('image/') || type.startsWith('font/'), 'Not a media asset')
      return 'data:' + type + ';base64,' + data.toString('base64')
    }
    default:
      throw Error('Unknown local action')
  }
}
let initialFile = process.argv.find((arg) => !arg.startsWith('workmat:') && arg.endsWith('.workmat'))
async function boot() {
  if (app.isPackaged && !isolated && process.platform === 'win32') app.setAsDefaultProtocolClient('workmat')
  workspace = new Workspace(profile)
  if (workspace.conf.launcher && (runtime.packaged || !workspace.conf.launcher.packaged)) {
    try {
      installLauncher(workspace, runtime)
    } catch {
      console.error('Workmat could not refresh the launcher. Check Settings → Agent access.')
    }
  }
  nativeTheme.themeSource = workspace.conf.theme
  nativeTheme.on('updated', () => {
    if (!win) return
    win.setBackgroundColor(overlay().color)
    if (process.platform === 'win32') win.setTitleBarOverlay(overlay())
  })
  if (existsSync(workspace.path) && !existsSync(join(workspace.conf.root, 'workmat.sqlite'))) {
    const picked = await dialog.showOpenDialog({
      message: 'Locate the existing Workmat library',
      properties: ['openDirectory'],
    })
    if (picked.canceled || !existsSync(join(picked.filePaths[0], 'workmat.sqlite'))) return app.quit()
    workspace.save({ root: picked.filePaths[0] })
  }
  // Agents wait while this file exists.
  const marker = upgradeMarker(profile)
  const outdated = Store.outdated(workspace.conf.root)
  if (outdated) writeFileSync(marker, '')
  const notice = outdated && !serviceOnly ? await upgradeNotice() : undefined
  const db = workspace.open(samples)
  service = new Service(db, () => workspace.conf)
  docs = new Documents(
    () => service.store,
    assets,
    (s) => ['built-in', 'approved'].includes(service.componentRuntime(s)),
    (family) => workspace.conf.hosted[family],
    () => workspace.conf.hosted,
  )
  docs.install(session.defaultSession, true)
  const shellFiles = new Map<string, Uint8Array<ArrayBuffer>>()
  session.defaultSession.protocol.handle('wmapp', async (req) => {
    const url = new URL(req.url),
      name = url.pathname.slice(1)
    if (url.hostname !== 'shell') return new Response(null, { status: 404 })
    if (name.startsWith('asset/')) {
      const parts = name.slice(6).split('/')
      if (parts.length !== 2) return new Response(null, { status: 404 })
      try {
        const projectId = decodeURIComponent(parts[0]),
          assetId = parts[1]
        const db = service.store
        const asset = db.asset(projectId, assetId)
        if (!asset.mime.startsWith('image/')) return new Response(null, { status: 403 })
        const data = await readFile(db.blobs.file(assetId))
        return new Response(new Uint8Array(data), {
          headers: {
            'Content-Type': asset.mime,
            'Cache-Control': 'public, max-age=31536000, immutable',
            'X-Content-Type-Options': 'nosniff',
          },
        })
      } catch {
        return new Response(null, { status: 404 })
      }
    }
    if (name === 'tile') {
      try {
        const p = url.searchParams
        const projectId = p.get('p') || '',
          revision = Number(p.get('r')),
          itemId = p.get('i') || '',
          scale = z
            .number()
            .positive()
            .max(2)
            .parse(Number(p.get('s')))
        const tx = Number(p.get('x')),
          ty = Number(p.get('y')),
          tw = Number(p.get('w')),
          th = Number(p.get('h'))
        const tile = rect.parse([tx, ty, tw, th])
        const sx = p.get('sx'),
          sy = p.get('sy')
        const scroll = sx !== null && sy !== null ? point.parse([Number(sx), Number(sy)]) : undefined
        const view = service.store.sceneView(projectId, revision)
        const item = view.byId.get(itemId)
        check(item && item.kind !== 'group', 'Unknown frame')
        const data = await preview.tile(projectId, view.scene, item, scale, tile, scroll, req.signal)
        return new Response(new Uint8Array(data), {
          headers: {
            'Content-Type': 'image/webp',
            'Cache-Control': scroll ? 'no-store' : 'public, max-age=31536000, immutable',
            'X-Content-Type-Options': 'nosniff',
          },
        })
      } catch (e: any) {
        if (e?.name === 'AbortError' || req.signal?.aborted) return new Response(null, { status: 204 })
        return new Response(e?.message || 'Tile failed', { status: 500 })
      }
    }
    const names: Record<string, string> = {
      'index.html': 'text/html; charset=utf-8',
      'icons.js': 'application/javascript',
      'valley.jpg': 'image/jpeg',
      'ui.js': 'application/javascript',
      'ui.css': 'text/css',
      'light.svg': 'image/svg+xml',
      'dark.svg': 'image/svg+xml',
      'mark.svg': 'image/svg+xml',
      'inter.woff2': 'font/woff2',
      'dm.woff2': 'font/woff2',
    }
    if (!Object.hasOwn(names, name)) return new Response(null, { status: 404 })
    let bytes = shellFiles.get(name)
    if (!bytes) {
      bytes = new Uint8Array(readFileSync(join(__dirname, name)))
      shellFiles.set(name, bytes)
    }
    return new Response(bytes, {
      headers: {
        'Content-Type': names[name],
        'Cache-Control': name === 'index.html' ? 'no-cache' : 'public, max-age=31536000, immutable',
        'Content-Security-Policy':
          "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; media-src wmframe:; frame-src wmframe:; base-uri 'none'; form-action 'none'",
      },
    })
  })
  preview = new Preview(() => service.store, docs)
  service.preview = (tool, a, c) => preview.run(() => preview.perform(tool, a, c))
  service.runner = pluginRunner()
  let pending: NodeJS.Timeout | undefined
  service.changed = (kind, subject) => {
    if (/^(question|project)_/.test(kind)) refreshTray()
    if (kind === 'scene_apply') {
      if (pending) return
      pending = setTimeout(() => {
        pending = undefined
        emit({ kind, subject })
      }, 20)
    } else emit({ kind, subject })
  }
  ipcMain.handle(
    'call',
    guard((tool: Tool, a) => service.call(tool, a, owner)),
  )
  ipcMain.handle('local', guard(local))
  closeSocket = listen(
    profile,
    service,
    (t) => workspace.auth(t),
    idleCheck,
    (handle) => unlock(workspace, safeStorage, handle),
  )
  rmSync(marker, { force: true })
  if (workspace.conf.port) handleHttp(workspace.conf.port)
  // A taken port only drops the http form of links. Test profiles use a free port.
  links = linkServer(isolated ? 0 : linkPort, followLink)
  links.on('listening', () => (service.linkOrigin = 'http://127.0.0.1:' + (links!.address() as any).port))
  links.on('error', () => (links = undefined))
  showTray = createTray(__dirname, {
    open() {
      openWindow()
      app.focus({ steal: true })
    },
    question(projectId) {
      followLink('workmat://project/' + projectId)
      app.focus({ steal: true })
    },
    update() {
      app.focus({ steal: true })
      void updater?.restart()
    },
    quit: () => app.quit(),
  })
  if (!serviceOnly || pendingLink) {
    openWindow()
    if (notice) win!.once('show', () => notice.destroy())
  } else {
    app.dock?.hide()
    idleCheck()
  }
  if (initialFile)
    win?.webContents.once('did-finish-load', () =>
      importFile(initialFile!).catch((e) => emit({ error: e.message })),
    )
  app.on('activate', openWindow)
  updater = updatable
    ? updates(
        () => win,
        () => clients,
        (updateState) => {
          emit({ updateState })
          refreshTray()
        },
      )
    : undefined
  refreshTray()
  const menu = Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
    {
      label: 'File',
      submenu: [
        {
          label: 'Import…',
          accelerator: 'CmdOrCtrl+O',
          click: () => {
            openWindow()
            void local('import', {}).catch((e) => emit({ error: e.message }))
          },
        },
        {
          label: 'Settings…',
          accelerator: 'CmdOrCtrl+,',
          click: () => {
            openWindow()
            emit({ settings: true })
          },
        },
        ...(updater ? [{ label: 'Check for Updates…', click: () => void updater?.check('menu') }] : []),
        { role: 'close' },
      ],
    },
    { role: 'editMenu' },
    { role: 'windowMenu' },
  ])
  Menu.setApplicationMenu(menu)
}
if (adapter) {
  app.dock?.hide()
  relay(profile, launchArgs, (n) => app.exit(n))
} else if (!app.requestSingleInstanceLock()) app.quit()
else {
  protocol.registerSchemesAsPrivileged(
    ['wmapp', 'wmframe'].map((scheme) => ({
      scheme,
      privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
    })),
  )
  app.on('window-all-closed', () => idleCheck())
  app.on('open-url', (e, url) => {
    e.preventDefault()
    followLink(url)
  })
  app.on('second-instance', (_e, args) => {
    const link = args.find((arg) => arg.startsWith('workmat:'))
    if (link) return followLink(link)
    if (!args.includes('--service') && service) {
      openWindow()
      const file = args.find((arg) => arg.endsWith('.workmat'))
      if (file) void importFile(file).catch((e) => emit({ error: e.message }))
    }
  })
  app.on('open-file', (e, path) => {
    e.preventDefault()
    if (service) {
      openWindow()
      void importFile(path).catch((e) => emit({ error: e.message }))
    } else initialFile = path
  })
  app.on('before-quit', () => {
    if (closing) return
    closing = true
    closeSocket?.()
    http?.close()
    links?.close()
    preview?.clear()
    service?.inboxes.clear()
    service?.store.close()
  })
  app
    .whenReady()
    .then(boot)
    .catch((e) => {
      console.error(e)
      app.exit(1)
    })
}
