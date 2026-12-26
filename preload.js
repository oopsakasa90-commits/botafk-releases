// Cầu nối contextBridge — bắt buộc phải có vì ui/app.js gọi window.botafk.*
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);
const on = (channel) => (cb) => {
  const listener = (_evt, data) => cb(data);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('botafk', {
  // license / app
  licenseLogin: invoke('license:login'),
  licenseState: invoke('license:state'),
  logout: invoke('license:logout'),
  appInfo: invoke('app:info'),

  // key (unlock tính năng)
  keyState: invoke('key:state'),
  keyActivate: invoke('key:activate'),

  // update
  updateCheck: invoke('update:check'),
  updateInstall: invoke('update:install'),

  // accounts
  listAccounts: invoke('acc:list'),
  saveAccount: invoke('acc:save'),
  deleteAccount: invoke('acc:delete'),
  startAccount: invoke('acc:start'),
  stopAccount: invoke('acc:stop'),
  checkProxy: invoke('acc:checkProxy'),
  sendCommand: invoke('acc:cmd'),

  // sự kiện đẩy từ main process xuống UI
  onAccounts: on('accounts'),
  onLicense: on('license'),
  onEvent: on('event'),
  onExpiry: on('expiry'),
  onAutoLogin: on('autologin'),
  onBridge: on('bridge')
});
