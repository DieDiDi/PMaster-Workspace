const { contextBridge, ipcRenderer, webUtils } = require('electron')

function expose(channel) {
  return async (...args) => {
    const response = await ipcRenderer.invoke(`workspace:${channel}`, ...args)
    if (!response.ok) throw new Error(response.error)
    return response.value
  }
}

const api = {}
for (const channel of ['load', 'pickFolders', 'addCategory', 'editCategory', 'removeCategory', 'editProject',
  'moveProject', 'removeProject', 'toggleFavorite', 'relink', 'details', 'open', 'editors', 'bindEditor',
  'copyPath', 'importData', 'exportData']) {
  api[channel] = expose(channel)
}
api.dropFolders = (files, categoryID) => {
  const paths = files.map(file => webUtils.getPathForFile(file)).filter(Boolean)
  return expose('dropFolders')(paths, categoryID)
}
contextBridge.exposeInMainWorld('workspace', api)
