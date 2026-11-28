const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { Workspace, addCategory, editCategory, removeCategory, addProjects, editProject, relinkProject,
  legacyData, decode, merge, displayName, pathPlatform } = require('../src/workspace.cjs')
const { branchAt } = require('../src/desktop.cjs')

function temporary(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pmaster-model-'))
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
  return directory
}

test('category moves reject cycles and deletion promotes the children and projects in one write', t => {
  const file = path.join(temporary(t), 'workspace.json')
  const store = new Workspace(file)
  const { result: [root, mid, child, project] } = store.change(state => {
    const root = addCategory(state, { name: '工作' })
    const mid = addCategory(state, { name: 'Web', parentID: root })
    const child = addCategory(state, { name: '设计', parentID: mid })
    return [root, mid, child, ...addProjects(state, ['/Users/test/Board'], mid)]
  })
  assert.throws(() => store.change(state => editCategory(state, root, { name: '工作', parentID: child })), /子分类/)
  assert.equal(store.state.categories.find(item => item.id === root).parentID, null)
  store.change(state => removeCategory(state, mid))
  const loaded = new Workspace(file).state
  assert.equal(loaded.categories.find(item => item.id === child).parentID, root)
  assert.equal(loaded.projects.find(item => item.id === project).categoryID, root)
  assert.equal(loaded.categories.length, 2)
})

test('Windows paths are deduplicated and imported projects can be relinked', t => {
  const store = new Workspace(path.join(temporary(t), 'workspace.json'))
  const { result: first } = store.change(state => addProjects(state, ['C:\\代码\\Example', 'c:/代码/Example/'], null))
  assert.equal(first[0], first[1])
  assert.equal(store.state.projects.length, 1)
  assert.equal(displayName(store.state.projects[0]), 'Example')
  assert.equal(pathPlatform('\\\\fileserver\\teams\\code'), 'win32')
  assert.equal(pathPlatform('C:relative'), null)
  const { result: second } = store.change(state => addProjects(state, ['/Users/test/Example'], null))
  assert.throws(() => store.change(state => relinkProject(state, first[0], '/Users/test/Example/')), /已在项目列表/)
  store.change(state => {
    editProject(state, first[0], { customName: '别名', tags: [' tag ', 'tag', '桌面'] })
    relinkProject(state, first[0], '/Users/test/Relocated')
  })
  const item = store.state.projects.find(project => project.id === first[0])
  assert.equal(displayName(item), '别名')
  assert.deepEqual(item.tags, ['tag', '桌面'])
  assert.equal(item.folderPath, '/Users/test/Relocated')
  assert.notEqual(first[0], second[0])
})

test('legacy data and backups merge without replacing live metadata or importing machine-specific apps', t => {
  const store = new Workspace(path.join(temporary(t), 'workspace.json'))
  const legacy = legacyData(
    [{ id: 'root', name: '旧分类', icon: 'briefcase.fill', colorHex: '#3B82F6', sortOrder: 3 }],
    [{ id: 'p1', folderPath: '/Users/test/An App', categoryID: 'root', isFavorite: true, customName: '样例',
      preferredAppPath: '/Applications/Old.app', tags: ['迁移'], lastOpenedAt: '2026-01-01T00:00:00Z' }]
  )
  assert.equal(legacy.categories[0].icon, 'briefcase.fill')
  assert.equal(legacy.projects[0].preferredAppPath, null)
  assert.equal(legacy.projects[0].isFavorite, true)
  assert.equal(legacy.projects[0].lastOpenedAt, '2026-01-01T00:00:00Z')
  assert.deepEqual(store.change(state => merge(state, legacy)).result, { categories: 1, projects: 1 })
  store.change(state => {
    state.projects[0].preferredAppPath = '/Applications/Local.app'
    state.projects[0].customName = '本机别名'
  })
  assert.equal(new Workspace(store.file).state.projects[0].preferredAppPath, '/Applications/Local.app')
  assert.equal(store.backup().projects[0].preferredAppPath, null)
  assert.deepEqual(store.change(state => merge(state, legacy)).result, { categories: 0, projects: 0 })
  assert.equal(store.state.projects[0].customName, '本机别名')
  assert.equal(legacyData([], legacy.projects).projects[0].categoryID, null)
})

test('invalid imported state and persistence failures preserve the previous library', t => {
  const dir = temporary(t)
  const file = path.join(dir, 'workspace.json')
  const store = new Workspace(file)
  store.change(state => addCategory(state, { name: '初始' }))
  const previous = fs.readFileSync(file, 'utf8')
  assert.throws(() => decode({ version: 1, projects: [], categories: [{ id: 'a', name: 'A', parentID: 'a' }] }), /子分类/)
  assert.throws(() => new Workspace(dir))
  const substituted = path.join(dir, 'unwritable.json')
  fs.mkdirSync(substituted)
  store.file = substituted
  assert.throws(() => store.change(state => addCategory(state, { name: '失败' })))
  assert.equal(store.state.categories.length, 1)
  assert.equal(fs.readFileSync(file, 'utf8'), previous)
  assert.deepEqual(fs.readdirSync(dir).sort(), ['unwritable.json', 'workspace.json'])
})

test('Git branch detection handles regular repositories, worktrees and detached HEAD', async t => {
  const folder = temporary(t)
  const git = path.join(folder, '.git')
  const head = path.join(git, 'HEAD')
  fs.mkdirSync(git)
  fs.writeFileSync(head, 'ref: refs/heads/feature/桌面\n')
  assert.equal(await branchAt(folder), 'feature/桌面')
  fs.writeFileSync(head, 'a'.repeat(40) + '\n')
  assert.equal(await branchAt(folder), 'aaaaaaa')
  fs.renameSync(git, path.join(folder, 'git-data'))
  fs.writeFileSync(git, 'gitdir: git-data\n')
  assert.equal(await branchAt(folder), 'aaaaaaa')
  fs.unlinkSync(git)
  assert.equal(await branchAt(folder), null)
})
