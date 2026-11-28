const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const { execFile, spawn } = require('node:child_process')
const { promisify } = require('node:util')
const { pathPlatform } = require('./workspace.cjs')

const exec = promisify(execFile)
const windows = process.platform === 'win32'

async function isType(file, directory) {
  const entry = await fs.stat(file).catch(() => null)
  return directory ? entry?.isDirectory() === true : entry?.isFile() === true
}

async function localFolders(paths) {
  const unique = [...new Set(paths)].filter(item => pathPlatform(item) === process.platform)
  const results = await Promise.all(unique.map(async item => await isType(item, true) ? path.normalize(item) : null))
  return results.filter(Boolean)
}

async function branchAt(folder) {
  async function smallText(file) {
    const info = await fs.stat(file)
    if (!info.isFile() || info.size > 8192) return ''
    return (await fs.readFile(file, 'utf8')).trim()
  }

  try {
    const git = path.join(folder, '.git')
    let head = path.join(git, 'HEAD')
    if ((await fs.stat(git)).isFile()) {
      const pointer = /^gitdir: (.+)$/i.exec(await smallText(git))
      if (!pointer) return null
      head = path.resolve(folder, pointer[1], 'HEAD')
    }
    const value = await smallText(head)
    const prefix = 'ref: refs/heads/'
    if (value.startsWith(prefix)) return value.slice(prefix.length)
    return /^[a-f0-9]{40}([a-f0-9]{24})?$/i.test(value) ? value.slice(0, 7) : null
  } catch {
    return null
  }
}

async function folderDetails(project) {
  const native = pathPlatform(project.folderPath) === process.platform
  const available = native && await isType(project.folderPath, true)
  return { native, available, branch: available ? await branchAt(project.folderPath) : null }
}

const editors = [
  { name: 'Cursor', mac: 'Cursor', win: ['Programs/Cursor/Cursor.exe', 'Cursor/Cursor.exe'] },
  { name: 'Visual Studio Code', mac: 'Visual Studio Code', win: ['Programs/Microsoft VS Code/Code.exe', 'Microsoft VS Code/Code.exe'] },
  { name: 'Visual Studio Code Insiders', mac: 'Visual Studio Code - Insiders', win: ['Programs/Microsoft VS Code Insiders/Code - Insiders.exe', 'Microsoft VS Code Insiders/Code - Insiders.exe'] },
  { name: 'Zed', mac: 'Zed', win: ['Programs/Zed/zed.exe', 'Zed/zed.exe'] },
  { name: 'Sublime Text', mac: 'Sublime Text', win: ['Sublime Text/sublime_text.exe'] },
  { name: 'IntelliJ IDEA', mac: 'IntelliJ IDEA', win: [], jetBrains: ['IntelliJ IDEA', 'idea64.exe'] },
  { name: 'WebStorm', mac: 'WebStorm', win: [], jetBrains: ['WebStorm', 'webstorm64.exe'] },
  { name: 'PyCharm', mac: 'PyCharm', win: [], jetBrains: ['PyCharm', 'pycharm64.exe'] },
  { name: 'Android Studio', mac: 'Android Studio', win: ['Android/Android Studio/bin/studio64.exe'] },
  { name: 'Xcode', mac: 'Xcode', win: [] }
]

const macRoots = ['/Applications', path.join(os.homedir(), 'Applications')]
const winRoots = [process.env.LOCALAPPDATA, process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean)

async function firstExisting(paths, directory) {
  for (const file of paths) {
    if (await isType(file, directory)) return file
  }
  return null
}

async function installedEditors() {
  const jetBrainsRoots = windows ? await Promise.all(winRoots.map(async root => {
    const directory = path.join(root, 'JetBrains')
    const names = await fs.readdir(directory).catch(() => [])
    return names.map(name => ({ name, directory: path.join(directory, name) }))
  })) : []
  const results = await Promise.all(editors.map(async editor => {
    const locations = windows
      ? winRoots.flatMap(root => editor.win.map(file => path.join(root, file)))
      : macRoots.map(root => path.join(root, `${editor.mac}.app`))
    if (windows && editor.jetBrains) {
      const [prefix, executable] = editor.jetBrains
      const matched = jetBrainsRoots.flat().filter(item => item.name.startsWith(prefix))
        .sort((a, b) => b.name.localeCompare(a.name, undefined, { numeric: true }))
      locations.push(...matched.map(item => path.join(item.directory, 'bin', executable)))
    }
    const executable = await firstExisting(locations, !windows)
    return executable ? { name: editor.name, path: executable } : null
  }))
  return results.filter(Boolean)
}

async function isEditor(file) {
  if (pathPlatform(file) !== process.platform) return false
  const extension = path.extname(file).toLowerCase()
  return extension === (windows ? '.exe' : '.app') && await isType(file, !windows)
}

function launchWindows(executable, args) {
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { detached: true, stdio: 'ignore', env })
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })
}

async function openInEditor(folder, executable) {
  if (!await isEditor(executable)) throw new Error('找不到绑定的应用，请重新选择。')
  if (windows) await launchWindows(executable, [folder])
  else await exec('/usr/bin/open', ['-a', executable, folder])
}

async function openInGitHub(folder) {
  const argument = `--cli-open=${folder}`
  if (windows) {
    const root = process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'GitHubDesktop')
    const versions = root ? (await fs.readdir(root).catch(() => []))
      .filter(name => /^app-\d[\w.-]*$/.test(name))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true })) : []
    const candidates = root ? [...versions.map(name => path.join(root, name)), root] : []
    const executable = await firstExisting(candidates.map(dir => path.join(dir, 'GitHubDesktop.exe')), false)
    if (!executable) throw new Error('找不到 GitHub Desktop，请确认已按默认路径安装。')
    await launchWindows(executable, [argument])
  } else {
    const bundled = await firstExisting(macRoots.map(root => path.join(root, 'GitHub Desktop.app')), true)
    try {
      await exec('/usr/bin/open', ['-n', ...(bundled ? ['-a', bundled] : ['-b', 'com.github.GitHubClient']), '--args', argument])
    } catch {
      throw new Error('无法启动 GitHub Desktop，请确认应用已安装。')
    }
  }
}

module.exports = { localFolders, branchAt, folderDetails, installedEditors, isEditor, openInEditor, openInGitHub }
