const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { categoryIcons } = require('./category-art.mjs')

const version = 1
const now = () => new Date().toISOString()
const clean = value => typeof value === 'string' ? value.trim() : ''
const iconIDs = new Set(categoryIcons.map(([id]) => id))
const aliases = new Map([['briefcase', 'briefcase.fill'], ['code', 'chevron.left.forwardslash.chevron.right'],
  ['book', 'book'], ['package', 'shippingbox'], ['tool', 'hammer.fill'], ['layers', 'square.grid.2x2']])
const starterCategories = [
  { id: 'starter-work', name: '工作业务', icon: 'briefcase.fill', colorHex: '#3B82F6' },
  { id: 'starter-personal', name: '个人开源', icon: 'hammer.fill', colorHex: '#10B981' }
]

function addStarterCategories(state) {
  const timestamp = now()
  state.categories = starterCategories.map((item, sortOrder) => ({
    ...item, sortOrder, parentID: null, createdAt: timestamp, updatedAt: timestamp
  }))
}

function pathPlatform(value) {
  if (typeof value !== 'string' || value.includes('\0')) return null
  if (/^[a-z]:[\\/]/i.test(value) || /^\\\\[^?.\\][^\\]*\\[^\\]+/.test(value)) return 'win32'
  return value.startsWith('/') ? 'darwin' : null
}

function pathKey(value) {
  const windows = pathPlatform(value) === 'win32'
  const flavor = windows ? path.win32 : path.posix
  const normalized = flavor.normalize(value).replace(windows ? /\\+$/ : /\/+$/, '')
  return windows ? normalized.toLowerCase() : normalized
}

function displayName(project) {
  const flavor = pathPlatform(project.folderPath) === 'win32' ? path.win32 : path.posix
  return project.customName || flavor.basename(project.folderPath) || project.folderPath
}

function color(value) {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : null
}

function icon(value) {
  const original = clean(value)
  return iconIDs.has(original) ? original : aliases.get(original) || 'folder'
}

function requireId(value, label) {
  const id = clean(value)
  if (!id) throw new Error(`${label}缺少 ID。`)
  return id
}

function category(state, id) {
  const item = state.categories.find(entry => entry.id === id)
  if (!item) throw new Error('该分类已不存在。')
  return item
}

function project(state, id) {
  const item = state.projects.find(entry => entry.id === id)
  if (!item) throw new Error('该项目已不存在。')
  return item
}

function checkParent(state, id, parentID) {
  const visited = new Set([id])
  for (let parent = parentID; parent; parent = category(state, parent).parentID) {
    if (visited.has(parent)) throw new Error('分类不能移动到自身或其子分类。')
    visited.add(parent)
  }
}

function validate(state) {
  const categories = new Set()
  for (const item of state.categories) {
    if (['all', 'favorites', 'uncategorized'].includes(item.id)) throw new Error('数据包含保留的分类 ID。')
    if (categories.has(item.id)) throw new Error('数据包含重复的分类 ID。')
    categories.add(item.id)
  }
  for (const item of state.categories) checkParent(state, item.id, item.parentID)

  const projects = new Set()
  const paths = new Set()
  for (const item of state.projects) {
    const key = pathKey(item.folderPath)
    if (projects.has(item.id) || paths.has(key)) throw new Error('数据包含重复的项目 ID 或目录。')
    projects.add(item.id)
    paths.add(key)
    if (item.categoryID) category(state, item.categoryID)
  }
}

function decode(input, keepEditor = false) {
  if (!input || input.version !== version || !Array.isArray(input.categories) || !Array.isArray(input.projects)) {
    throw new Error('无法识别项目库的 JSON 格式或版本。')
  }
  const categories = input.categories.map(item => {
    const name = clean(item?.name)
    if (!name) throw new Error('数据包含空的分类名称。')
    return {
      id: requireId(item.id, '分类'), name, parentID: clean(item.parentID) || null,
      icon: icon(item.icon), colorHex: color(item.colorHex),
      sortOrder: Number.isSafeInteger(item.sortOrder) ? item.sortOrder : 0,
      createdAt: clean(item.createdAt) || now(), updatedAt: clean(item.updatedAt) || now()
    }
  })
  const projects = input.projects.map(item => {
    if (!pathPlatform(item?.folderPath)) throw new Error('数据包含无效的项目绝对路径。')
    return {
      id: requireId(item.id, '项目'), folderPath: item.folderPath, customName: clean(item.customName) || null,
      categoryID: clean(item.categoryID) || null, tags: tags(item.tags), isFavorite: item.isFavorite === true,
      preferredAppPath: keepEditor && pathPlatform(item.preferredAppPath) ? item.preferredAppPath : null,
      lastOpenedAt: clean(item.lastOpenedAt) || null, createdAt: clean(item.createdAt) || now(),
      updatedAt: clean(item.updatedAt) || now()
    }
  })
  const state = { version, categories, projects }
  validate(state)
  return state
}

function legacyData(categories, projects) {
  if (!Array.isArray(categories) || !Array.isArray(projects)) throw new Error('原 PMaster 文件应包含分类或项目列表。')
  const ids = new Set(categories.map(item => clean(item?.id)))
  return decode({
    version,
    categories,
    projects: projects.map(item => item?.categoryID && !ids.has(clean(item.categoryID))
      ? { ...item, categoryID: null } : item)
  })
}

function tags(values) {
  return Array.isArray(values) ? [...new Set(values.map(clean).filter(Boolean))] : []
}

function addCategory(state, fields) {
  const name = clean(fields.name)
  if (!name) throw new Error('请输入分类名称。')
  const parentID = fields.parentID || null
  if (parentID) category(state, parentID)
  const sortOrder = state.categories.reduce((max, item) => Math.max(max, item.sortOrder + 1), 0)
  const id = randomUUID()
  state.categories.push({ id, name, parentID, icon: icon(fields.icon), colorHex: color(fields.colorHex),
    sortOrder, createdAt: now(), updatedAt: now() })
  return id
}

function editCategory(state, id, fields) {
  const item = category(state, id)
  const name = clean(fields.name)
  if (!name) throw new Error('请输入分类名称。')
  const parentID = fields.parentID || null
  checkParent(state, id, parentID)
  Object.assign(item, { name, parentID, icon: icon(fields.icon), colorHex: color(fields.colorHex), updatedAt: now() })
}

function removeCategory(state, id) {
  const { parentID } = category(state, id)
  state.categories = state.categories.filter(item => item.id !== id)
  const updatedAt = now()
  for (const item of state.categories) {
    if (item.parentID === id) Object.assign(item, { parentID, updatedAt })
  }
  for (const item of state.projects) {
    if (item.categoryID === id) Object.assign(item, { categoryID: parentID, updatedAt })
  }
  return parentID
}

function addProjects(state, paths, categoryID) {
  if (categoryID) category(state, categoryID)
  const byPath = new Map(state.projects.map(item => [pathKey(item.folderPath), item]))
  const ids = []
  const timestamp = now()
  for (const folderPath of paths) {
    const key = pathKey(folderPath)
    const existing = byPath.get(key)
    if (existing) {
      if (categoryID) Object.assign(existing, { categoryID, updatedAt: timestamp })
      ids.push(existing.id)
      continue
    }
    const item = {
      id: randomUUID(), folderPath, customName: null, categoryID, tags: [], isFavorite: false,
      preferredAppPath: null, lastOpenedAt: null, createdAt: timestamp, updatedAt: timestamp
    }
    state.projects.unshift(item)
    byPath.set(key, item)
    ids.push(item.id)
  }
  return ids
}

function editProject(state, id, fields) {
  const item = project(state, id)
  const categoryID = fields.categoryID || null
  if (categoryID) category(state, categoryID)
  Object.assign(item, { customName: clean(fields.customName) || null, categoryID, tags: tags(fields.tags), updatedAt: now() })
}

function moveProject(state, id, categoryID) {
  if (categoryID) category(state, categoryID)
  Object.assign(project(state, id), { categoryID, updatedAt: now() })
}

function relinkProject(state, id, folderPath) {
  const item = project(state, id)
  if (state.projects.some(other => other.id !== id && pathKey(other.folderPath) === pathKey(folderPath))) {
    throw new Error('该目录已在项目列表中。')
  }
  Object.assign(item, { folderPath, updatedAt: now() })
}

function merge(state, imported) {
  const disposableStarters = state.projects.length === 0 && state.categories.length === starterCategories.length &&
    starterCategories.every(example => state.categories.some(item => item.id === example.id && item.createdAt === item.updatedAt))
  if (disposableStarters && imported.categories.length) state.categories = []
  const categoryIDs = new Set(state.categories.map(item => item.id))
  const projectIDs = new Set(state.projects.map(item => item.id))
  const paths = new Set(state.projects.map(item => pathKey(item.folderPath)))
  const categories = imported.categories.filter(item => !categoryIDs.has(item.id))
  const projects = imported.projects.filter(item => !projectIDs.has(item.id) && !paths.has(pathKey(item.folderPath)))
  state.categories.push(...categories)
  state.projects.push(...projects)
  validate(state)
  return { categories: categories.length, projects: projects.length }
}

function writeJSON(file, value) {
  const temporary = `${file}.${randomUUID()}.tmp`
  try {
    fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx', mode: 0o600, flush: true })
    fs.renameSync(temporary, file)
  } finally {
    fs.rmSync(temporary, { force: true })
  }
}

class Workspace {
  constructor(file) {
    this.file = file
    try {
      this.state = decode(JSON.parse(fs.readFileSync(file, 'utf8')), true)
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      this.state = { version, categories: [], projects: [] }
    }
  }

  change(update) {
    const next = structuredClone(this.state)
    const result = update(next)
    fs.mkdirSync(path.dirname(this.file), { recursive: true })
    writeJSON(this.file, next)
    this.state = next
    return { state: next, result }
  }

  backup() {
    return decode(this.state)
  }
}

module.exports = {
  Workspace, addCategory, editCategory, removeCategory, addProjects, editProject, moveProject, relinkProject,
  merge, decode, legacyData, writeJSON, category, project, displayName, pathPlatform, addStarterCategories
}
