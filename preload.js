'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('api', {
  call: (name, arg) => ipcRenderer.invoke('call', name, arg),
  on: (fn) => ipcRenderer.on('event', (_e, m) => fn(m)),
});
