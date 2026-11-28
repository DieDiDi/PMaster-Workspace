const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const { setTimeout: delay } = require('node:timers/promises')

async function until(action, description, timeout = 12000) {
  let lastError
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    try {
      const value = await action()
      if (value) return value
    } catch (error) {
      lastError = error
    }
    await delay(120)
  }
  throw new Error(`未通过发布包检查「${description}」`, { cause: lastError })
}

async function launch(binary, profile) {
  const portFile = path.join(profile, 'DevToolsActivePort')
  await fs.rm(portFile, { force: true })
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(binary, [`--user-data-dir=${profile}`, '--remote-debugging-port=0'], { env })
  let logs = ''
  let websocket
  const exited = once(child, 'exit').catch(() => {})
  child.stdout.resume()
  child.stderr.on('data', data => { logs += data })
  const stop = async () => {
    websocket?.close()
    if (child.exitCode === null && child.signalCode === null) child.kill()
    await exited
  }

  try {
    const port = await until(async () => {
      const match = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/.exec(logs)
      if (match) return match[1]
      return (await fs.readFile(portFile, 'utf8')).split('\n')[0].trim()
    }, '启动开发者工具连接', 45000)
    const target = await until(async () => {
      const list = await fetch(`http://127.0.0.1:${port}/json/list`).then(res => res.json())
      return list.find(item => item.type === 'page' && item.url.endsWith('/index.html'))
    }, '找到发布包的工作区窗口', 45000)
    websocket = new WebSocket(target.webSocketDebuggerUrl)
    await once(websocket, 'open')
    let id = 0
    const pending = new Map()
    websocket.addEventListener('message', ({ data }) => {
      const message = JSON.parse(data)
      const request = pending.get(message.id)
      if (!request) return
      pending.delete(message.id)
      if (message.error) request.reject(new Error(message.error.message))
      else request.resolve(message.result)
    })
    const command = async (method, params) => {
      const requestID = ++id
      const result = new Promise((resolve, reject) => pending.set(requestID, { resolve, reject }))
      const timer = setTimeout(() => {
        pending.get(requestID)?.reject(new Error(`${method} timed out`))
        pending.delete(requestID)
      }, 5000)
      try {
        websocket.send(JSON.stringify({ id: requestID, method, params }))
        return await result
      } finally {
        clearTimeout(timer)
      }
    }
    return {
      stop, command,
      evaluate: async expression => {
        const output = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
        if (output.exceptionDetails) throw new Error(output.exceptionDetails.exception?.description || output.exceptionDetails.text)
        return output.result.value
      }
    }
  } catch (error) {
    if (logs) console.error(logs.trim())
    await stop()
    throw error
  }
}

async function run(binary) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'pmaster-package-'))
  const profile = path.join(home, 'Profile')
  const folder = path.join(home, '发布包测试项目')
  await fs.mkdir(profile)
  await fs.mkdir(path.join(folder, '.git'), { recursive: true })
  await fs.writeFile(path.join(folder, '.git', 'HEAD'), 'ref: refs/heads/package-check\n')
  let session
  try {
    session = await launch(path.resolve(binary), profile)
    const { evaluate, command } = session
    const project = JSON.stringify(path.basename(folder))
    await until(() => evaluate('document.querySelector("h1")?.textContent === "全部项目"'), '显示桌面工作区')
    const { x, y } = await evaluate(`(() => {
      const rect = document.querySelector('#workspace').getBoundingClientRect()
      return { x: Math.floor(rect.left + rect.width / 2), y: Math.floor(rect.top + rect.height / 2) }
    })()`)
    const data = { items: [], files: [folder], dragOperationsMask: 1 }
    for (const type of ['dragEnter', 'dragOver', 'drop']) await command('Input.dispatchDragEvent', { x, y, type, data })
    await until(() => evaluate(`document.querySelector('.project-label strong')?.textContent === ${project}`), '拖入本地文件夹')
    await evaluate('document.querySelector(".project-main").click()')
    await until(() => evaluate('document.querySelector(".git-status")?.textContent === "package-check"'), '读取项目分支')
    await evaluate('document.querySelector(".favorite").click()')
    await until(() => evaluate('document.querySelector(".favorite")?.getAttribute("aria-pressed") === "true"'), '收藏项目')
    const library = JSON.parse(await fs.readFile(path.join(profile, 'workspace.json'), 'utf8'))
    assert.equal(library.projects.length, 1)
    assert.equal(library.projects[0].folderPath, folder)
    assert.equal(library.projects[0].isFavorite, true)
    await session.stop()
    session = await launch(path.resolve(binary), profile)
    await until(() => session.evaluate('document.querySelector(".favorite")?.getAttribute("aria-pressed") === "true"'), '重启后恢复收藏')
    console.log('Packaged app launch, file drop, Git branch and restart passed')
  } finally {
    await session?.stop()
    await fs.rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
}

if (process.argv.length !== 3) throw new Error('Usage: node test/package-launch.cjs <packaged executable>')
run(process.argv[2]).catch(error => {
  console.error(error)
  process.exitCode = 1
})
