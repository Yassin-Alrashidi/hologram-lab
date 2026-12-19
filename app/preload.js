const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('holo', {
  minimize: () => ipcRenderer.invoke('win:minimize'),
  maximize: () => ipcRenderer.invoke('win:maximize'),
  close: () => ipcRenderer.invoke('win:close'),
  toggleFullscreen: () => ipcRenderer.invoke('win:fullscreen'),
  info: () => ipcRenderer.invoke('app:info'),
  pickFile: () => ipcRenderer.invoke('file:pick'),
  readFile: (p) => ipcRenderer.invoke('file:read', p),
  saveSubject: (payload) => ipcRenderer.invoke('subject:save', payload),
  listSubjects: () => ipcRenderer.invoke('subject:list'),
  readSubjectFile: (id) => ipcRenderer.invoke('subject:file', id),
  startStream: (url) => ipcRenderer.invoke('stream:start', url),
  stopStream: () => ipcRenderer.invoke('stream:stop'),
  onStreamFrame: (cb) => { ipcRenderer.on('stream-frame', (e, buf) => cb(buf)); },
  matteRun: (buf) => ipcRenderer.invoke('matte:run', buf),
  onMatteStatus: (cb) => { ipcRenderer.on('matte:status', (e, st) => cb(st)); },
  matteStatus: () => ipcRenderer.invoke('matte:status')
});
