const { app, BrowserWindow, Menu, ipcMain, dialog, clipboard, shell } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { pathToFileURL } = require('node:url')
const model = require('./workspace.cjs')
const desktop = require('./desktop.cjs')

const html = path.join(__dirname, 'index.html')
const windows = process.platform === 'win32'
const smoke = !app.isPackaged && process.argv.includes('--smoke')
let smokeHome
let workspace
let window
const iconCache = new Map()

function fileIcon(file) {
  if (!iconCache.has(file)) {
    if (iconCache.size >= 200) iconCache.delete(iconCache.keys().next().value)
    iconCache.set(file, app.getFileIcon(file, { size: 'normal' }).then(icon => icon.toDataURL()).catch(() => null))
  }
  return iconCache.get(file)
}

function registerHandlers() {
  function handle(name, handler) {
    ipcMain.handle(`workspace:${name}`, async (event, ...args) => {
      const frame = event.senderFrame
      if (!window || event.sender !== window.webContents || frame !== event.sender.mainFrame || frame.url !== pathToFileURL(html).href) {
        return { ok: false, error: '该窗口无权执行此操作。' }
      }
      try {
        return { ok: true, value: await handler(...args) }
      } catch (error) {
        return { ok: false, error: error.message }
      }
    })
  }

  async function addFolders(paths, categoryID) {
    if (paths.length === 0) return null
    const folders = await desktop.localFolders(paths)
    if (folders.length === 0) throw new Error('请选择本机可访问的项目文件夹。')
    return workspace.change(state => model.addProjects(state, folders, categoryID || null))
  }

  handle('load', () => ({ state: workspace.state, windows }))
  handle('pickFolders', async categoryID => {
    const selection = await dialog.showOpenDialog(window, { title: '添加项目', properties: ['openDirectory', 'multiSelections'] })
    return selection.canceled ? null : addFolders(selection.filePaths, categoryID)
  })
  handle('dropFolders', addFolders)
  handle('addCategory', fields => workspace.change(state => model.addCategory(state, fields)))
  handle('editCategory', (id, fields) => workspace.change(state => model.editCategory(state, id, fields)))
  handle('removeCategory', id => workspace.change(state => model.removeCategory(state, id)))
  handle('editProject', (id, fields) => workspace.change(state => model.editProject(state, id, fields)))
  handle('moveProject', (id, categoryID) => workspace.change(state => model.moveProject(state, id, categoryID || null)))
  handle('removeProject', id => workspace.change(state => {
    model.project(state, id)
    state.projects = state.projects.filter(item => item.id !== id)
  }))
  handle('toggleFavorite', id => workspace.change(state => {
    const item = model.project(state, id)
    item.isFavorite = !item.isFavorite
    item.updatedAt = new Date().toISOString()
  }))
  handle('relink', async id => {
    const selection = await dialog.showOpenDialog(window, { title: '选择项目的新目录', properties: ['openDirectory'] })
    if (selection.canceled) return null
    const [folder] = await desktop.localFolders(selection.filePaths)
    if (!folder) throw new Error('无法访问所选目录。')
    return workspace.change(state => model.relinkProject(state, id, folder))
  })
  handle('details', async id => {
    const item = model.project(workspace.state, id)
    const details = await desktop.folderDetails(item)
    return { ...details, icon: details.available ? await fileIcon(item.folderPath) : null }
  })
  handle('copyPath', id => clipboard.writeText(model.project(workspace.state, id).folderPath))
  handle('editors', () => desktop.installedEditors())
  handle('bindEditor', async (id, choice) => {
    let executable = null
    if (choice === 'pick') {
      const selection = await dialog.showOpenDialog(window, {
        title: '选择打开项目的应用', properties: ['openFile'],
        filters: [{ name: windows ? 'Windows 应用' : 'macOS 应用', extensions: [windows ? 'exe' : 'app'] }]
      })
      if (selection.canceled) return null
      executable = selection.filePaths[0]
    } else if (choice !== null) {
      executable = (await desktop.installedEditors()).find(editor => editor.path === choice)?.path
      if (!executable) throw new Error('所选应用已不存在。')
    }
    if (executable && !await desktop.isEditor(executable)) throw new Error('请选择有效的应用程序。')
    return workspace.change(state => {
      const item = model.project(state, id)
      item.preferredAppPath = executable
      item.updatedAt = new Date().toISOString()
    })
  })
  handle('open', async (id, action) => {
    const item = model.project(workspace.state, id)
    const [folder] = await desktop.localFolders([item.folderPath])
    if (!folder) throw new Error('找不到项目目录，请在详情中重新定位。')
    if (action === 'reveal') {
      shell.showItemInFolder(folder)
      return null
    }
    if (action === 'github') {
      await desktop.openInGitHub(folder)
    } else if (action === 'editor' || action === 'folder') {
      const executable = action === 'editor' && (item.preferredAppPath || (await desktop.installedEditors())[0]?.path)
      if (executable) {
        await desktop.openInEditor(folder, executable)
      } else {
        const error = await shell.openPath(folder)
        if (error) throw new Error(error)
      }
    } else {
      throw new Error('无法识别此打开方式。')
    }
    if (!workspace.state.projects.some(entry => entry.id === id && entry.folderPath === item.folderPath)) return null
    return workspace.change(state => { model.project(state, id).lastOpenedAt = new Date().toISOString() })
  })
  handle('importData', async kind => {
    const legacy = kind === 'legacy'
    const selection = await dialog.showOpenDialog(window, {
      title: legacy ? '选择原 PMaster 数据目录' : '导入项目库',
      defaultPath: legacy && !windows ? path.join(app.getPath('appData'), 'PMaster') : undefined,
      properties: [legacy ? 'openDirectory' : 'openFile'],
      filters: legacy ? [] : [{ name: 'JSON', extensions: ['json'] }]
    })
    if (selection.canceled) return null
    const [location] = selection.filePaths
    let imported
    if (legacy) {
      const categories = readImport(path.join(location, 'categories.json'), true)
      const projects = readImport(path.join(location, 'projects.json'), true)
      if (categories === undefined && projects === undefined) throw new Error('该目录中没有 PMaster 的数据文件。')
      imported = model.legacyData(categories === undefined ? [] : categories, projects === undefined ? [] : projects)
    } else {
      imported = model.decode(readImport(location))
    }
    return workspace.change(state => model.merge(state, imported))
  })
  handle('exportData', async () => {
    const selection = await dialog.showSaveDialog(window, {
      title: '导出项目库', defaultPath: 'PMaster-Workspace.json', filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    if (selection.canceled) return false
    if (fs.existsSync(workspace.file) && fs.existsSync(selection.filePath)) {
      const chosen = fs.realpathSync(selection.filePath)
      const library = fs.realpathSync(workspace.file)
      if (chosen === library || (windows && chosen.toLowerCase() === library.toLowerCase())) {
        throw new Error('请选择其他位置保存备份。')
      }
    }
    model.writeJSON(selection.filePath, workspace.backup())
    return true
  })
}

function readImport(file, optional = false) {
  try {
    const stat = fs.statSync(file)
    if (!stat.isFile() || stat.size > 20 * 1024 * 1024) throw new Error('请选择 20 MB 以内的 JSON 文件。')
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  } catch (error) {
    if (optional && error.code === 'ENOENT') return undefined
    if (error instanceof SyntaxError) throw new Error(`${path.basename(file)} 不是有效的 JSON 文件。`)
    throw error
  }
}

async function createWindow() {
  window = new BrowserWindow({
    width: 1240, height: 800, minWidth: 720, minHeight: 480,
    show: false, backgroundColor: '#f7f8fa',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  window.webContents.on('will-navigate', event => event.preventDefault())
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.once('ready-to-show', () => window?.show())
  window.once('closed', () => { window = null })
  await window.loadFile(html)
}

async function launch() {
  await app.whenReady()
  const library = path.join(app.getPath('userData'), 'workspace.json')
  workspace = new model.Workspace(library)
  if (smoke) require('../test/smoke.cjs').seed(smokeHome, workspace)
  else if (!fs.existsSync(library)) workspace.change(model.addStarterCategories)
  registerHandlers()
  if (windows) {
    app.setAppUserModelId('org.pmaster.workspace')
    Menu.setApplicationMenu(null)
  } else {
    Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]))
  }
  app.on('activate', () => { if (!window) createWindow().catch(fatal) })
  await createWindow()
  if (smoke) {
    await require('../test/smoke.cjs').run(window, workspace)
    app.quit()
  }
}

function fatal(error) {
  if (smoke) console.error(error)
  else dialog.showErrorBox('无法启动 PMaster Workspace', error.message)
  app.exit(1)
}

if (smoke) {
  smokeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'pmaster-smoke-'))
  app.setPath('userData', smokeHome)
  app.on('quit', () => {
    try { fs.rmSync(smokeHome, { recursive: true, force: true }) } catch { /* Runtime files can still be held open on Windows. */ }
  })
}
if (app.requestSingleInstanceLock()) {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore()
    window?.focus()
  })
  app.on('window-all-closed', () => { if (windows) app.quit() })
  launch().catch(fatal)
} else {
  app.quit()
}
