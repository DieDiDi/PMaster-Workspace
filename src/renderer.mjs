import { svg } from './icons.mjs'
import { categoryIcons, categoryColors } from './category-art.mjs'

const api = window.workspace
const $ = selector => document.querySelector(selector)
const page = $('#workspace-body')
const inspector = $('#inspector')
const modal = $('#editor')
const context = $('#context-menu')
const search = $('#search')
const scopes = [
  { id: 'all', name: '全部项目', icon: 'layers' },
  { id: 'favorites', name: '常用收藏', icon: 'star' },
  { id: 'uncategorized', name: '未分类', icon: 'tray' }
]
const dragType = 'application/x-pmaster-project'
const collapsed = new Set()
let scope = 'all'
let selected
let inspectorOpen = false
let state = { categories: [], projects: [] }
let windows
let toastTimer
let detailRequest = 0
let menuOrigin
const rowObserver = new IntersectionObserver(entries => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue
    const row = entry.target
    rowObserver.unobserve(row)
    api.details(row.dataset.project).then(metadata => {
      if (!row.isConnected) return
      const branch = row.querySelector('.row-branch')
      if (metadata.branch) {
        branch.replaceChildren(svg('branch'), document.createTextNode(metadata.branch))
        branch.title = metadata.branch
        branch.hidden = false
      }
      fillFileIcon(row.querySelector('.project-icon'), metadata.icon)
    }).catch(() => {})
  }
}, { root: $('#workspace'), rootMargin: '64px' })

function element(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function button(text, symbol, action, className = 'button', iconOnly = false) {
  const node = element('button', className, iconOnly ? undefined : text)
  node.type = 'button'
  if (symbol) node.prepend(svg(symbol))
  if (iconOnly) {
    node.setAttribute('aria-label', text)
    node.title = text
  }
  node.addEventListener('click', action)
  return node
}

function fillFileIcon(thumbnail, data) {
  if (!data) return
  const image = element('img')
  image.alt = ''
  image.src = data
  thumbnail.replaceChildren(image)
}

function contextMenu(event, commands) {
  event.preventDefault()
  hideContext()
  menuOrigin = event.target.closest('button') || event.currentTarget
  const anchor = menuOrigin.getBoundingClientRect()
  context.replaceChildren(...commands.map(([label, action]) => {
    const command = button(label, null, () => { hideContext(true); action() }, 'menu-command')
    command.setAttribute('role', 'menuitem')
    return command
  }))
  context.showPopover()
  context.style.left = `${Math.min(event.clientX || anchor.left, innerWidth - context.offsetWidth - 8)}px`
  context.style.top = `${Math.min(event.clientY || anchor.bottom, innerHeight - context.offsetHeight - 8)}px`
  context.querySelector('button')?.focus()
}

function hideContext(restore = false) {
  if (context.matches(':popover-open')) context.hidePopover()
  if (restore) menuOrigin?.focus()
}

const category = id => state.categories.find(item => item.id === id)
const currentCategory = () => category(scope)
const childCategories = id => state.categories.filter(item => item.parentID === id).sort((a, b) => a.sortOrder - b.sortOrder)

function name(project) {
  const unix = project.folderPath.startsWith('/')
  const parts = project.folderPath.split(unix ? '/' : /[\\/]/).filter(Boolean)
  return project.customName || parts.at(-1) || project.folderPath
}

function lineage(id) {
  const chain = []
  for (let item = category(id); item; item = category(item.parentID)) chain.unshift(item)
  return chain
}

const categoryName = id => id ? lineage(id).map(item => item.name).join(' / ') : '未分类'

function projectsIn(id) {
  if (id === 'all') return state.projects
  if (id === 'favorites') return state.projects.filter(item => item.isFavorite)
  return state.projects.filter(item => item.categoryID === (id === 'uncategorized' ? null : id))
}

function filteredProjects() {
  const query = search.value.trim().toLowerCase()
  return projectsIn(scope).filter(project => [name(project), project.folderPath, ...project.tags]
    .some(value => value.toLowerCase().includes(query)))
}

function notify(message, error = false) {
  const toast = $('#toast')
  toast.textContent = message
  toast.classList.toggle('error', error)
  toast.hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toast.hidden = true }, error ? 6500 : 3000)
}

async function run(action, after) {
  try {
    const result = await action()
    if (result?.state) state = result.state
    if (result !== null) after?.(result?.state ? result.result : result)
    if (result?.state) render()
    return true
  } catch (error) {
    notify(error.message, true)
    return false
  }
}

function selectScope(id) {
  scope = id
  if (!projectsIn(id).some(item => item.id === selected)) selected = null
  for (const parent of lineage(id).slice(0, -1)) collapsed.delete(parent.id)
  render()
}

function selectProject(id) {
  if (id) selected = id
  inspectorOpen = Boolean(id)
  syncSelection()
  renderInspector()
}

function syncSelection() {
  for (const row of page.querySelectorAll('[data-project]')) {
    row.classList.toggle('selected', row.dataset.project === selected)
    row.querySelector('.project-main').setAttribute('aria-expanded', inspectorOpen && row.dataset.project === selected)
  }
}

function toggleInspector() {
  inspectorOpen = !inspectorOpen
  syncSelection()
  renderInspector()
}

function dropTarget(node, categoryID, allowMove = true) {
  const accepts = event => [...event.dataTransfer.types].some(type => type === 'Files' || (allowMove && type === dragType))
  node.addEventListener('dragover', event => {
    if (!accepts(event)) return
    event.preventDefault()
    event.stopPropagation()
    node.classList.add('drop-target')
    event.dataTransfer.dropEffect = event.dataTransfer.types.includes(dragType) ? 'move' : 'copy'
  })
  node.addEventListener('dragleave', event => {
    if (!node.contains(event.relatedTarget)) node.classList.remove('drop-target')
  })
  node.addEventListener('drop', event => {
    if (!accepts(event)) return
    event.preventDefault()
    event.stopPropagation()
    clearDropMarkers()
    const id = event.dataTransfer.getData(dragType)
    if (id && allowMove) run(() => api.moveProject(id, categoryID()))
    else if (event.dataTransfer.files.length) run(() => api.dropFolders([...event.dataTransfer.files], categoryID()), afterAdd)
  })
}

function clearDropMarkers() {
  for (const node of document.querySelectorAll('.drop-target')) node.classList.remove('drop-target')
}

function renderNavigation() {
  const navigation = $('#navigation')
  navigation.replaceChildren()
  for (const item of scopes) {
    const nav = button(item.name, item.icon, () => selectScope(item.id), 'nav-button')
    nav.append(element('span', 'nav-count', projectsIn(item.id).length))
    if (scope === item.id) nav.setAttribute('aria-current', 'page')
    if (item.id !== 'favorites') dropTarget(nav, () => null, item.id === 'uncategorized')
    navigation.append(nav)
  }

  function tree(id) {
    const list = element('ul', 'tree')
    for (const item of childCategories(id)) {
      const row = element('li')
      const line = element('div', 'tree-line')
      const children = childCategories(item.id)
      const isOpen = !collapsed.has(item.id)
      if (children.length) {
        const toggle = button(isOpen ? '折叠分类' : '展开分类', isOpen ? 'down' : 'next', () => {
          if (collapsed.has(item.id)) collapsed.delete(item.id)
          else collapsed.add(item.id)
          renderNavigation()
        }, 'tree-toggle icon-button', true)
        toggle.setAttribute('aria-expanded', isOpen)
        line.append(toggle)
      } else {
        line.append(element('span', 'tree-toggle'))
      }
      const nav = button('', item.icon, () => selectScope(item.id), 'nav-button category-nav')
      const categoryTint = categoryColors.find(([, light]) => light.toLowerCase() === item.colorHex?.toLowerCase())
      nav.firstChild.style.color = (categoryTint?.[2] || item.colorHex || '')
      nav.append(element('span', 'category-nav-label', item.name), element('span', 'nav-count', projectsIn(item.id).length))
      nav.title = item.name
      if (scope === item.id) nav.setAttribute('aria-current', 'page')
      dropTarget(nav, () => item.id)
      nav.addEventListener('contextmenu', event => contextMenu(event, [
        ['新建子分类…', () => categoryEditor(null, item.id)],
        ['编辑分类…', () => categoryEditor(item)],
        ['删除分类', () => confirmCategoryRemoval(item)]
      ]))
      line.append(nav)
      row.append(line)
      if (children.length && isOpen) row.append(tree(item.id))
      list.append(row)
    }
    return list
  }

  $('#category-tree').replaceChildren(tree(null))
}

function renderBreadcrumbs() {
  const breadcrumbs = $('#breadcrumbs')
  breadcrumbs.replaceChildren()
  const chain = currentCategory() ? [scopes[0], ...lineage(scope)] : [scopes.find(item => item.id === scope)]
  breadcrumbs.append(svg('layers'))
  for (const [index, item] of chain.entries()) {
    if (index) breadcrumbs.append(svg('next'))
    const current = index === chain.length - 1
    const crumb = current ? element('span', 'current-crumb', item.name)
      : button(item.name, null, () => selectScope(item.id), 'breadcrumb-link')
    if (current) crumb.setAttribute('aria-current', 'page')
    breadcrumbs.append(crumb)
  }
}

function categoryCard(item) {
  const card = button('', null, () => selectScope(item.id), 'category-card')
  const badge = element('span', 'category-badge')
  setCategoryTint(badge, item.colorHex)
  badge.append(svg(item.icon))
  const body = element('span', 'category-label')
  body.append(element('strong', '', item.name), element('small', '', `${projectsIn(item.id).length} 个项目`))
  card.append(badge, body, svg('next'))
  dropTarget(card, () => item.id)
  return card
}

function projectRow(project) {
  const row = element('li', 'project-row')
  row.dataset.project = project.id
  row.classList.toggle('selected', project.id === selected)
  row.draggable = true
  row.addEventListener('dragstart', event => {
    event.dataTransfer.setData(dragType, project.id)
    event.dataTransfer.effectAllowed = 'move'
  })
  row.addEventListener('dragend', clearDropMarkers)
  row.addEventListener('contextmenu', event => contextMenu(event, [
    ['在绑定应用中打开', () => openProject(project, 'editor')],
    ['在 GitHub Desktop 中打开', () => openProject(project, 'github')],
    [windows ? '在文件资源管理器中定位' : '在访达中定位', () => openProject(project, 'reveal')],
    ['选择打开工具…', () => chooseEditor(project)],
    ['复制完整路径', () => copyPath(project)],
    [project.isFavorite ? '取消收藏' : '设为常用收藏', () => run(() => api.toggleFavorite(project.id))],
    ['重命名别名…', () => projectEditor(project)],
    ['移动到分类…', () => moveDialog(project)],
    ['从列表中移除', () => confirmRemoval(project)]
  ]))
  const main = button('', null, () => selectProject(project.id), 'project-main')
  main.setAttribute('aria-controls', 'inspector')
  main.setAttribute('aria-expanded', inspectorOpen && project.id === selected)
  main.addEventListener('dblclick', () => openProject(project, 'editor'))
  const thumbnail = element('span', 'project-icon')
  thumbnail.append(svg('folder'))
  const text = element('span', 'project-label')
  const fullPath = element('small', 'project-path', project.folderPath)
  fullPath.title = project.folderPath
  text.append(element('strong', '', name(project)), fullPath)
  main.append(thumbnail, text)
  const tags = element('span', 'row-tags')
  for (const tag of project.tags.slice(0, 2)) tags.append(element('span', 'tag', tag))
  if (project.tags.length > 2) tags.append(element('span', 'tag', `+${project.tags.length - 2}`))
  const favorite = button(project.isFavorite ? '取消收藏' : '收藏项目', 'star',
    () => run(() => api.toggleFavorite(project.id)), 'icon-button favorite', true)
  favorite.setAttribute('aria-pressed', project.isFavorite)
  const grip = element('span', 'project-grip')
  grip.title = '拖到分类以移动项目'
  grip.append(svg('grip'))
  const branch = element('span', 'row-branch')
  branch.hidden = true
  const shortcuts = element('span', 'row-shortcuts')
  shortcuts.append(
    button('选择打开工具', 'code', () => chooseEditor(project), 'icon-button', true),
    button('在 GitHub Desktop 中打开', 'branch', () => openProject(project, 'github'), 'icon-button', true),
    button(windows ? '在文件资源管理器中定位' : '在访达中定位', 'folder', () => openProject(project, 'reveal'), 'icon-button', true)
  )
  row.append(grip, main, branch, tags, favorite, button('打开项目', 'open', () => openProject(project, 'editor'), 'icon-button', true), shortcuts)
  rowObserver.observe(row)
  return row
}

function renderPage() {
  rowObserver.disconnect()
  const item = currentCategory()
  const view = item || scopes.find(entry => entry.id === scope)
  const projects = filteredProjects()
  const children = item || scope === 'all' ? childCategories(item?.id || null) : []
  const header = element('div', 'page-heading')
  const pageLabel = element('div')
  pageLabel.append(element('h1', '', view.name), element('p', 'overview', `${projects.length} 个项目`))
  header.append(pageLabel)
  if (item) {
    const actions = element('div', 'heading-actions')
    actions.append(
      button('编辑分类', 'edit', () => categoryEditor(item), 'button'),
      button('新建子分类', 'plus', () => categoryEditor(null, item.id), 'button')
    )
    header.append(actions)
  }
  page.replaceChildren(header)

  if (children.length) {
    const section = element('section', 'category-section')
    const grid = element('div', 'category-grid')
    for (const child of children) grid.append(categoryCard(child))
    section.append(element('h2', '', item ? '子分类' : '项目分类'), grid)
    page.append(section)
  }

  if (!projects.length && children.length && !search.value.trim()) return
  const section = element('section', 'project-section')
  section.append(element('h2', '', '项目列表'))
  if (!projects.length) {
    const empty = element('div', 'empty-state')
    const thumbnail = element('div', 'empty-icon')
    const querying = Boolean(search.value.trim())
    thumbnail.append(svg(querying ? 'search' : 'folder'))
    empty.append(thumbnail, element('h3', '', querying ? '未找到匹配的项目' : '这里还没有项目'))
    if (querying) {
      empty.append(button('清除搜索', null, () => { search.value = ''; renderPage(); search.focus() }, 'button'))
    } else if (scope === 'favorites') {
      empty.append(element('p', '', '点击项目旁的星标即可收藏。'))
    } else {
      empty.append(element('p', '', '拖入文件夹，或从本机选择项目。'),
        button('添加项目', 'plus', pickFolders, 'button'))
    }
    section.append(empty)
  } else {
    const list = element('ul', 'project-list')
    for (const project of projects) list.append(projectRow(project))
    section.append(list)
  }
  page.append(section)
}

function detailGroup(label, ...nodes) {
  const group = element('div', 'detail-group')
  group.append(element('h3', '', label), ...nodes)
  return group
}

function renderInspector() {
  const request = ++detailRequest
  const project = state.projects.find(item => item.id === selected)
  $('#toggle-inspector').setAttribute('aria-expanded', inspectorOpen)
  inspector.hidden = !inspectorOpen
  if (!inspectorOpen) {
    inspector.replaceChildren()
    return
  }
  const header = element('div', 'detail-header')
  header.append(element('span', '', '项目详情'),
    button('关闭详情', 'close', () => selectProject(null), 'icon-button', true))
  if (!project) {
    inspector.replaceChildren(header, element('p', 'detail-empty muted', '选择项目以查看详情。'))
    return
  }
  const identity = element('div', 'detail-identity')
  const thumbnail = element('span', 'project-icon')
  thumbnail.append(svg('folder'))
  identity.append(thumbnail, element('h2', '', name(project)))
  const folder = element('div', 'detail-path')
  folder.append(element('code', '', project.folderPath),
    button('复制路径', 'copy', () => copyPath(project), 'icon-button', true))
  const git = element('p', 'git-status', '正在检查…')
  git.prepend(svg('branch'))
  const tagList = element('div', 'detail-tags')
  for (const tag of project.tags) tagList.append(element('span', 'tag', tag))
  if (!project.tags.length) tagList.append(element('span', 'muted', '无标签'))
  const actions = element('div', 'detail-actions')
  const open = button('打开项目', 'open', () => openProject(project, 'editor'), 'button primary')
  const github = button('在 GitHub Desktop 中打开', 'branch', () => openProject(project, 'github'))
  const reveal = button(windows ? '在文件资源管理器中显示' : '在访达中显示', 'folder', () => openProject(project, 'reveal'))
  actions.append(open, github, reveal)
  const editorName = project.preferredAppPath?.split(/[\\/]/).at(-1).replace(/\.(app|exe)$/i, '') || '自动选择'
  const editor = detailGroup('打开方式', element('p', '', editorName),
    button('选择应用', null, () => chooseEditor(project), 'text-button'))
  const manage = element('div', 'detail-manage')
  manage.append(
    button('编辑项目信息', 'edit', () => projectEditor(project)),
    button('重新定位目录', 'folder', () => run(() => api.relink(project.id), () => notify('项目目录已更新'))),
    button('移出项目列表', null, () => confirmRemoval(project), 'text-button danger')
  )
  inspector.replaceChildren(header, identity, actions, detailGroup('本地路径', folder), detailGroup('Git 分支', git),
    detailGroup('所属分类', element('p', '', categoryName(project.categoryID)),
      button('移动到分类', null, () => moveDialog(project), 'text-button')), detailGroup('标签', tagList),
    editor, manage)
  if (project.lastOpenedAt && Number.isFinite(Date.parse(project.lastOpenedAt))) {
    const date = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(project.lastOpenedAt))
    inspector.insertBefore(detailGroup('最近打开', element('p', '', date)), manage)
  }
  api.details(project.id).then(details => {
    if (request !== detailRequest) return
    fillFileIcon(thumbnail, details.icon)
    git.replaceChildren(svg('branch'), document.createTextNode(details.branch || (details.available ? '非 Git 仓库' : '目录不可用')))
    if (details.available) return
    open.disabled = github.disabled = reveal.disabled = true
    const hint = details.native ? '目录已移动或当前无法访问。' : '此路径来自其他操作系统。'
    folder.after(element('p', 'unavailable', `${hint}请选择「重新定位目录」。`))
  }).catch(() => {
    if (request === detailRequest) git.textContent = '无法读取目录状态'
  })
}

function formField(label, input, hint) {
  const field = element('label', 'form-field')
  field.append(element('span', '', label), input)
  if (hint) field.append(element('small', '', hint))
  return field
}

function input(name, value = '', type = 'text') {
  const field = element('input')
  field.type = type
  field.name = name
  field.value = value
  return field
}

function select(name, options, value) {
  const field = element('select')
  field.name = name
  for (const [key, label] of options) {
    const option = element('option', '', label)
    option.value = key
    field.append(option)
  }
  field.value = value || ''
  return field
}

function editDialog(title, contents, submitLabel, submit, extra, destructive = false) {
  const form = element('form')
  const heading = element('h2', '', title)
  heading.id = 'dialog-title'
  const actions = element('div', 'dialog-actions')
  if (extra) actions.append(extra)
  const submitButton = element('button', `button ${destructive ? 'danger-primary' : 'primary'}`, submitLabel)
  submitButton.type = 'submit'
  actions.append(button('取消', null, () => modal.close()), submitButton)
  form.append(heading, ...contents, actions)
  form.addEventListener('submit', async event => {
    event.preventDefault()
    submitButton.disabled = true
    if (await submit(new FormData(form)) && modal.contains(form)) modal.close()
    submitButton.disabled = false
  })
  modal.replaceChildren(form)
  if (!modal.open) modal.showModal()
  else form.querySelector('input, select, button')?.focus()
}

function categoryOptions(exclude) {
  return state.categories.filter(item => !exclude || !lineage(item.id).some(parent => parent.id === exclude))
    .map(item => [item.id, categoryName(item.id)])
    .sort((a, b) => a[1].localeCompare(b[1], 'zh-CN'))
}

function setCategoryTint(node, hex) {
  const scheme = categoryColors.find(([, light]) => light.toLowerCase() === hex?.toLowerCase())
  node.style.setProperty('--category-light', hex || 'var(--accent)')
  node.style.setProperty('--category-dark', scheme?.[2] || hex || 'var(--accent)')
}

function artworkEditor(item) {
  const panel = element('div', 'artwork-editor')
  const badge = element('span', 'category-badge artwork-preview')
  badge.setAttribute('aria-hidden', 'true')
  const colorValue = input('colorHex', item?.colorHex || '', 'hidden')
  const iconValue = input('icon', item?.icon || 'folder', 'hidden')
  const swatches = element('div', 'swatches')
  const tools = element('div', 'artwork-tools')
  const range = select('iconRange', [['recommended', '推荐'], ['all', '全部图标']], 'recommended')
  range.setAttribute('aria-label', '图标范围')
  const query = input('iconSearch', '', 'search')
  query.placeholder = '搜索图标'
  query.setAttribute('aria-label', '搜索图标')
  const grid = element('div', 'icon-grid')
  tools.append(range, query)
  let displayed = item?.colorHex || ''
  const palette = [...categoryColors]
  if (displayed && !palette.some(([, hex]) => hex.toLowerCase() === displayed.toLowerCase())) {
    palette.push(['原有颜色', displayed, displayed])
  }

  function renderColors() {
    for (const pick of swatches.querySelectorAll('button')) {
      pick.setAttribute('aria-pressed', pick.dataset.hex.toLowerCase() === displayed.toLowerCase())
    }
    setCategoryTint(badge, displayed)
  }

  function renderIcons() {
    const searchTerm = query.value.trim().toLowerCase()
    const options = searchTerm ? categoryIcons.filter(([id, label]) => id.toLowerCase().includes(searchTerm) || label.includes(searchTerm))
      : range.value === 'all' ? categoryIcons : categoryIcons.filter(([, , , recommended]) => recommended)
    grid.replaceChildren()
    for (const [id, label] of options) {
      const pick = button(label, id, () => {
        iconValue.value = id
        badge.replaceChildren(svg(id))
        for (const entry of grid.querySelectorAll('button')) entry.setAttribute('aria-pressed', entry === pick)
      }, 'icon-button icon-choice', true)
      pick.setAttribute('aria-pressed', id === iconValue.value)
      grid.append(pick)
    }
    if (!options.length) grid.append(element('p', 'muted', '未找到匹配图标'))
  }

  for (const [label, hex, dark] of palette) {
    const pick = button(label, null, () => {
      displayed = hex
      colorValue.value = hex
      renderColors()
    }, 'swatch', true)
    pick.dataset.hex = hex
    pick.style.setProperty('--swatch', hex || '#9da8b8')
    if (dark) pick.style.setProperty('--swatch-dark', dark)
    swatches.append(pick)
  }
  const header = element('div', 'artwork-colors')
  const colorLabel = element('div', 'form-field')
  colorLabel.append(element('span', '', '颜色'), swatches)
  header.append(badge, colorLabel)
  badge.replaceChildren(svg(iconValue.value))
  panel.append(header, tools, grid, colorValue, iconValue)
  range.addEventListener('change', () => { if (range.value === 'recommended') query.value = ''; renderIcons() })
  query.addEventListener('input', () => { if (query.value.trim()) range.value = 'all'; renderIcons() })
  renderColors()
  renderIcons()
  return panel
}

function categoryEditor(item, parentID = null) {
  const field = input('name', item?.name)
  field.required = true
  field.autofocus = true
  const options = [['', '顶级分类'], ...categoryOptions(item?.id)]
  const remove = item && button('删除分类', null, () => confirmCategoryRemoval(item), 'text-button danger')
  editDialog(item ? '编辑分类' : parentID ? '新建子分类' : '新建分类',
    [formField('分类名称', field), formField('上级分类', select('parentID', options, item?.parentID || parentID)), artworkEditor(item)],
    item ? '保存' : '创建', data => {
      const fields = Object.fromEntries(data)
      if (item) return run(() => api.editCategory(item.id, fields), () => collapsed.delete(fields.parentID))
      return run(() => api.addCategory(fields), id => { scope = id; selected = null; collapsed.delete(fields.parentID) })
    }, remove)
}

function confirmCategoryRemoval(item) {
  editDialog('删除分类', [element('p', '', `删除「${item.name}」后，其中的项目和子分类会移至上一级。`)],
    '删除分类', () => run(() => api.removeCategory(item.id), parentID => {
      if (scope === item.id) scope = parentID || 'all'
      collapsed.delete(item.id)
    }), null, true)
}

function projectEditor(project) {
  const alias = input('customName', project.customName || '')
  alias.placeholder = name({ ...project, customName: null })
  alias.autofocus = true
  editDialog('编辑项目',
    [formField('项目别名', alias), formField('标签', input('tags', project.tags.join('，')), '用逗号分隔多个标签。'),
      formField('所属分类', select('categoryID', [['', '未分类'], ...categoryOptions()], project.categoryID))],
    '保存', data => run(() => api.editProject(project.id, {
      customName: data.get('customName'), tags: data.get('tags').split(/[,，]/), categoryID: data.get('categoryID')
    })))
}

function moveDialog(project) {
  const options = [['', '未分类'], ...categoryOptions()]
  editDialog('移动到分类', [formField('目标分类', select('categoryID', options, project.categoryID))],
    '移动', data => run(() => api.moveProject(project.id, data.get('categoryID'))))
}

function confirmRemoval(project) {
  editDialog('移出项目列表', [element('p', '', `将「${name(project)}」从列表中移除。本地文件夹会保留。`)],
    '移除', () => run(() => api.removeProject(project.id), () => { selected = null }), null, true)
}

async function chooseEditor(project) {
  await run(() => api.editors(), editors => {
    const options = [['', '自动选择'], ...editors.map(editor => [editor.path, editor.name])]
    if (project.preferredAppPath && !editors.some(editor => editor.path === project.preferredAppPath)) {
      options.push([project.preferredAppPath, '当前绑定的应用'])
    }
    options.push(['pick', windows ? '选择其他 .exe…' : '选择其他 .app…'])
    editDialog('选择打开项目的应用', [formField('应用', select('application', options, project.preferredAppPath))],
      '确定', data => {
        const choice = data.get('application') || null
        if (choice && choice === project.preferredAppPath) return true
        return run(() => api.bindEditor(project.id, choice))
      })
  })
}

const openProject = (project, action) => run(() => api.open(project.id, action))
const copyPath = project => run(() => api.copyPath(project.id), () => notify('已复制路径'))

function afterAdd(ids) {
  if (Array.isArray(ids) && ids.length) {
    if (scope === 'favorites') scope = 'all'
    selected = ids.at(-1)
  }
}

function pickFolders() {
  return run(() => api.pickFolders(currentCategory()?.id || null), afterAdd)
}

function render() {
  if (!currentCategory() && !scopes.some(item => item.id === scope)) scope = 'all'
  renderNavigation()
  renderBreadcrumbs()
  renderPage()
  renderInspector()
}

try {
  const initial = await api.load()
  state = initial.state
  windows = initial.windows
  render()
} catch (error) {
  notify(error.message, true)
}

$('#search-icon').append(svg('search'))
$('#sidebar-add').append(svg('plus'))
$('#toggle-sidebar').append(svg('sidebar-left'))
$('#toggle-inspector').append(svg('sidebar-right'))
$('#add-project').prepend(svg('plus'))
$('#data-menu-label').prepend(svg('database'))
$('#data-menu-label').append(svg('down'))
$('#search-shortcut').textContent = windows ? 'Ctrl F' : '⌘ F'
search.addEventListener('input', renderPage)
$('#add-project').addEventListener('click', pickFolders)
$('#sidebar-add').addEventListener('click', () => categoryEditor(null))
$('#toggle-sidebar').addEventListener('click', event => {
  const sidebar = $('.sidebar')
  sidebar.hidden = !sidebar.hidden
  event.currentTarget.setAttribute('aria-expanded', !sidebar.hidden)
})
$('#toggle-inspector').addEventListener('click', toggleInspector)
dropTarget($('#workspace'), () => currentCategory()?.id || null, false)
document.addEventListener('dragover', event => {
  if (event.dataTransfer.types.includes('Files')) event.preventDefault()
})
document.addEventListener('drop', event => {
  event.preventDefault()
  clearDropMarkers()
})
document.addEventListener('keydown', event => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f' && !modal.open) {
    event.preventDefault()
    search.focus()
    search.select()
  }
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'i' && !modal.open) {
    event.preventDefault()
    toggleInspector()
  }
  if (context.matches(':popover-open')) {
    const commands = [...context.querySelectorAll('button')]
    const index = commands.indexOf(document.activeElement)
    if (event.key === 'Escape') { event.preventDefault(); hideContext(true) }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const next = event.key === 'ArrowDown' ? index + 1 : index - 1
      commands.at(next % commands.length)?.focus()
    }
    return
  }
  if (event.key === 'Escape' && !modal.open && !search.matches(':focus')) selectProject(null)
})
for (const item of document.querySelectorAll('[data-import]')) {
  item.addEventListener('click', () => {
    $('.data-menu').open = false
    run(() => api.importData(item.dataset.import), count => notify(`已导入 ${count.projects} 个项目、${count.categories} 个分类`))
  })
}
$('#export').addEventListener('click', () => {
  $('.data-menu').open = false
  run(() => api.exportData(), saved => { if (saved) notify('项目库已导出') })
})
document.addEventListener('pointerdown', event => {
  const menu = $('.data-menu')
  if (menu.open && !menu.contains(event.target)) menu.open = false
  if (!context.contains(event.target)) hideContext()
})
