const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { dialog } = require('electron')
const { addCategory, addProjects, editProject, Workspace } = require('../src/workspace.cjs')

let fixture
let reopened
let exported
let additional
let editorMarker
let selection
let primary

function seed(home, workspace) {
  fixture = path.join(home, 'Atlas Workspace')
  reopened = path.join(home, 'Atlas Renamed')
  exported = path.join(home, 'workspace-backup.json')
  const source = path.join(home, 'Orbit Kit')
  const toolkit = path.join(home, 'Form Library')
  additional = path.join(home, '额外项目')
  const projectFolders = [fixture, reopened, source, toolkit, additional]
  for (const folder of projectFolders) fs.mkdirSync(folder)
  const git = path.join(fixture, '.git')
  fs.mkdirSync(git)
  fs.writeFileSync(path.join(git, 'HEAD'), 'ref: refs/heads/feature/workspace\n')
  workspace.change(state => {
    const work = addCategory(state, { name: '产品开发', icon: 'briefcase', colorHex: '#596ee1' })
    const personal = addCategory(state, { name: '个人开源', icon: 'code', colorHex: '#12866b' })
    addCategory(state, { name: '设计系统', icon: 'layers', colorHex: '#9a5ed6', parentID: work })
    const [orbit, form, atlas] = addProjects(state, [source, toolkit, fixture], null)
    primary = atlas
    editProject(state, atlas, { tags: ['桌面', 'Electron'], categoryID: work })
    editProject(state, form, { tags: ['设计', '组件'], categoryID: work })
    editProject(state, orbit, { tags: ['工具'], categoryID: personal })
    state.projects.find(item => item.id === orbit).isFavorite = true
  })
  const legacy = path.join(home, 'legacy')
  fs.mkdirSync(legacy)
  fs.writeFileSync(path.join(legacy, 'categories.json'), JSON.stringify([{ id: 'old-root', name: '旧工作区' }]))
  fs.writeFileSync(path.join(legacy, 'projects.json'), JSON.stringify([{
    id: 'old-project', folderPath: process.platform === 'win32' ? '/Users/old/MyLIB' : 'C:\\Users\\old\\MyLib',
    categoryID: 'old-root', preferredAppPath: process.execPath, isFavorite: true
  }]))
  const editor = createEditorProbe(home)
  selection = { '添加项目': [additional], '选择项目的新目录': [reopened], '选择原 PMaster 数据目录': [legacy],
    '导入项目库': [exported], '选择打开项目的应用': [editor] }
  dialog.showOpenDialog = async (_window, options) => {
    const filePaths = selection[options.title]
    return filePaths ? { canceled: false, filePaths } : { canceled: true, filePaths: [] }
  }
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: exported })
}

function createEditorProbe(home) {
  editorMarker = path.join(home, 'editor-launched')
  if (process.platform === 'win32') {
    const probe = path.join(reopened, 'main.cjs')
    fs.writeFileSync(path.join(reopened, 'package.json'), JSON.stringify({ name: 'pmaster-editor-probe', main: 'main.cjs' }))
    fs.writeFileSync(probe, `
      const { app } = require('electron')
      const fs = require('node:fs')
      const profile = ${JSON.stringify(path.join(home, 'editor-profile'))}
      fs.mkdirSync(profile, { recursive: true })
      app.setPath('userData', profile)
      app.whenReady().then(() => {
        fs.writeFileSync(${JSON.stringify(editorMarker)}, 'opened')
        app.exit()
      })
    `)
    return process.execPath
  }
  const bundle = path.join(home, 'Workspace Editor Probe.app')
  const contents = path.join(bundle, 'Contents')
  const executable = path.join(contents, 'MacOS', 'editor-probe')
  fs.mkdirSync(path.dirname(executable), { recursive: true })
  fs.writeFileSync(path.join(contents, 'Info.plist'), `
    <?xml version="1.0" encoding="UTF-8"?>
    <plist version="1.0"><dict>
      <key>CFBundleExecutable</key><string>editor-probe</string>
      <key>CFBundleIdentifier</key><string>org.pmaster.workspace.editor-probe</string>
      <key>CFBundlePackageType</key><string>APPL</string>
      <key>CFBundleDocumentTypes</key><array><dict>
        <key>CFBundleTypeName</key><string>Folder</string>
        <key>CFBundleTypeRole</key><string>Editor</string>
        <key>LSItemContentTypes</key><array><string>public.folder</string></array>
      </dict></array>
    </dict></plist>`.trim())
  fs.writeFileSync(executable, '#!/bin/sh\nprobe_dir=$(dirname "$0")\nprintf opened > "$probe_dir/../../../editor-launched"\n', { mode: 0o755 })
  return bundle
}

async function run(window, workspace) {
  const errors = []
  const contents = window.webContents
  contents.on('console-message', event => {
    if (event.level === 'error') errors.push(event.message)
  })
  const evaluate = code => contents.executeJavaScript(code, true)
  const click = (selector, text) => evaluate(`
    [...document.querySelectorAll(${JSON.stringify(selector)})]
      .find(node => ${text === undefined ? 'true' : `node.textContent === ${JSON.stringify(text)}`}).click()
  `)
  async function until(code) {
    for (let attempt = 0; attempt < 120; attempt++) {
      if (await evaluate(code)) return
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    throw new Error(`Renderer did not reach: ${code}`)
  }
  async function submit(values) {
    await evaluate(`
      for (const [name, value] of Object.entries(${JSON.stringify(values)})) {
        document.querySelector('#editor form').elements.namedItem(name).value = value
      }
      document.querySelector('#editor form').requestSubmit()
    `)
    await until('!document.querySelector("#editor").open')
  }

  await until('document.querySelectorAll(".project-row").length === 3')
  await click(`[data-project="${primary}"] .project-main`)
  await until('document.querySelector(".git-status")?.textContent === "feature/workspace"')
  const screenshot = process.argv.find(arg => arg.startsWith('--screenshot='))
  if (screenshot) fs.writeFileSync(screenshot.slice('--screenshot='.length), (await contents.capturePage()).toPNG())

  await click('#sidebar-add')
  await evaluate(`
    const iconSearch = document.querySelector('[name=iconSearch]');
    iconSearch.value = '安全';
    iconSearch.dispatchEvent(new Event('input'));
    document.querySelector('.icon-choice[aria-label="安全"]').click();
    document.querySelector('.swatch[aria-label="紫色"]').click();
  `)
  await submit({ name: '新工作区' })
  await until('document.querySelector("h1").textContent === "新工作区"')
  const newCategory = workspace.state.categories.find(item => item.name === '新工作区')
  assert.equal(newCategory.icon, 'lock.shield')
  assert.equal(newCategory.colorHex, '#6741D9')
  await click('#add-project')
  await until('document.querySelector(".project-label strong")?.textContent === "额外项目"')
  assert.equal(workspace.state.projects.find(item => item.folderPath === additional).categoryID, newCategory.id)
  await click('#navigation button', '全部项目4')
  await click(`[data-project="${primary}"] .project-main`)
  await click('#inspector button', '编辑项目信息')
  await submit({ customName: 'Atlas UI', tags: '新标签，Electron', categoryID: newCategory.id })
  await until('document.querySelector(".detail-identity h2")?.textContent === "Atlas UI"')

  await evaluate(`
    const search = document.querySelector('#search');
    search.value = '新标签';
    search.dispatchEvent(new Event('input'));
  `)
  await until('document.querySelectorAll(".project-row").length === 1')
  await click(`[data-project="${primary}"] .favorite`)
  await until('document.querySelector(".favorite").getAttribute("aria-pressed") === "true"')

  await click('#inspector button', '重新定位目录')
  await until(`document.querySelector(".detail-path code")?.textContent === ${JSON.stringify(reopened)}`)
  await click('#inspector button', '选择应用')
  await until('Boolean(document.querySelector("[name=application]"))')
  await submit({ application: 'pick' })
  assert.ok(workspace.state.projects.find(item => item.id === primary).preferredAppPath)
  await click('#inspector button', '打开项目')
  await until('document.querySelector("#inspector").textContent.includes("最近打开")')
  for (let attempt = 0; attempt < 120 && !fs.existsSync(editorMarker); attempt++) {
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  assert.equal(fs.readFileSync(editorMarker, 'utf8'), 'opened')
  await evaluate(`
    document.querySelector('.project-main').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
  `)
  await click('#context-menu button', '移动到分类…')
  await submit({ categoryID: '' })
  assert.equal(workspace.state.projects.find(item => item.id === primary).categoryID, null)
  await click('[data-import=legacy]')
  await until('document.querySelector("#toast").textContent === "已导入 1 个项目、1 个分类"')
  assert.equal(workspace.state.projects.find(item => item.id === 'old-project').preferredAppPath, null)
  await click('#export')
  await until('document.querySelector("#toast").textContent === "项目库已导出"')
  assert.equal(JSON.parse(fs.readFileSync(exported, 'utf8')).projects.length, 5)
  await click('[data-import=backup]')
  await until('document.querySelector("#toast").textContent === "已导入 0 个项目、0 个分类"')
  const loaded = new Workspace(workspace.file)
  assert.equal(loaded.state.projects.find(item => item.id === primary).folderPath, reopened)
  assert.equal(loaded.state.projects.find(item => item.id === primary).isFavorite, true)
  assert.deepEqual(errors, [])
  console.log('Desktop smoke test passed')
}

module.exports = { seed, run }
