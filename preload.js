// Cầu nối contextBridge giữa main process và UI
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);
const on = (channel) => (cb) => {
  const listener = (_evt, data) => cb(data);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('botafk', {
  // accounts
  listAccounts: invoke('acc:list'),
  saveAccount: invoke('acc:save'),
  deleteAccount: invoke('acc:delete'),
  startAccount: invoke('acc:start'),
  stopAccount: invoke('acc:stop'),
  checkProxy: invoke('acc:checkProxy'),
  sendCommand: invoke('acc:cmd'),

  // journal
  listJournal: invoke('journal:list'),
  clearJournal: invoke('journal:clear'),

  // window look
  setLiquid: invoke('fx:liquid'),

  // events
  onAccounts: on('accounts'),
  onEvent: on('event')
});
