const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('matteBridge', {
  status: (state) => ipcRenderer.send('matte:status', state),
  onFrame: (cb) => { ipcRenderer.on('matte:frame', (e, id, buf) => cb(id, buf)); },
  result: (id, buf, err) => ipcRenderer.send('matte:result', id, buf, err)
});
