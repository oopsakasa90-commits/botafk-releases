'use strict';

const { app, BrowserWindow, ipcMain, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const { fork } = require('child_process');
const { parseProxy, checkProxy } = require('./features-src/proxy');


// supported versions; empty = auto detect
function versionOk(v) {
  if (!v) return true;
  const m = /^(\d+)\.(\d+)(?:\.(\d+))?$/.exec(v);
  if (!m) return false;
  const x = m[1] * 10000 + m[2] * 100 + +(m[3] || 0);
  return x >= 12004 && x <= 12106;
}

let win = null;
const accounts = new Map();
const runners = new Map();

const storePath = () => path.join(app.getPath('userData'), 'accounts.dat');

function loadAccounts() {
  accounts.clear();
  try {
    const raw = fs.readFileSync(storePath());
    const text = safeStorage.isEncryptionAvailable()
      ? safeStorage.decryptString(raw)
      : raw.toString('utf8');
    for (const acc of JSON.parse(text)) {
      if (acc && acc.id) accounts.set(acc.id, acc);
    }
  } catch (_) {}
}

function saveAccounts() {
  const text = JSON.stringify([...accounts.values()]);
  const data = safeStorage.isEncryptionAvailable()
    ? safeStorage.encryptString(text)
    : Buffer.from(text, 'utf8');
  fs.mkdirSync(path.dirname(storePath()), { recursive: true });
  fs.writeFileSync(storePath(), data);
}

const sendUi = (channel, payload) => {
  if (win && !win.isDestroyed()) {
    win.webContents.send(channel, payload);
  }
};

function publicAccount(acc) {
  const r = runners.get(acc.id);
  return {
    id: acc.id,
    label: acc.label,
    host: acc.host,
    port: acc.port,
    username: acc.username,
    version: acc.version || '',
    loginType: acc.loginType || 'default',
    proxy: acc.proxy || '',
    running: !!r,
    status: r ? r.status : 'stopped',
    features: r ? r.features : {}
  };
}

function pushAccounts() {
  sendUi('accounts', [...accounts.values()].map(publicAccount));
}

// kick / disconnect history of the whole app
let journal = null;
const journalFile = () => path.join(app.getPath('userData'), 'journal.json');
function loadJournal() {
  if (!journal) { try { journal = JSON.parse(fs.readFileSync(journalFile(), 'utf8')); } catch (_) {} }
  if (!Array.isArray(journal)) journal = [];
  return journal;
}
function saveJournal() { try { fs.writeFileSync(journalFile(), JSON.stringify(journal)); } catch (_) {} }
function addJournal(acc, msg) {
  const entry = { t: Date.now(), id: acc.id, label: acc.label, kind: msg.kind === 'kick' ? 'kick' : 'disconnect', reason: String(msg.reason || '') };
  loadJournal().push(entry);
  if (journal.length > 500) journal.splice(0, journal.length - 500);
  saveJournal();
  sendUi('event', { type: 'journal', entry });
}
ipcMain.handle('journal:list', () => loadJournal());
ipcMain.handle('journal:clear', () => { journal = []; saveJournal(); });

ipcMain.handle('acc:list', () => [...accounts.values()].map(publicAccount));

ipcMain.handle('acc:save', (_evt, input) => {
  const data = input || {};
  const id = data.id || `acc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const prev = accounts.get(id) || {};
  const acc = {
    id,
    label: String(data.label || data.username || 'Acc').slice(0, 40),
    host: String(data.host || '').trim(),
    port: Number(data.port) || 25565,
    username: String(data.username || '').trim(),
    password: data.password ? String(data.password) : (prev.password || ''),
    version: String(data.version || '').trim(),
    loginType: data.loginType === 'zow' ? 'zow' : 'default',
    proxy: String(data.proxy || '').trim()
  };

  if (!acc.host || !acc.username || !acc.password) {
    return { ok: false, msg: 'Thiếu IP, tên bot hoặc mật khẩu.' };
  }

  if (!versionOk(acc.version)) return { ok: false, msg: VERSION_ERROR };

  try {
    parseProxy(acc.proxy);
  } catch (err) {
    return { ok: false, msg: err.message };
  }

  accounts.set(id, acc);
  saveAccounts();
  pushAccounts();
  return { ok: true, id };
});

ipcMain.handle('acc:delete', (_evt, id) => {
  stopAccount(id);
  accounts.delete(id);
  saveAccounts();
  pushAccounts();
  return { ok: true };
});

ipcMain.handle('acc:start', (_evt, id) => startAccount(id));

ipcMain.handle('acc:checkProxy', (_evt, data) => checkProxy({
  proxy: String((data && data.proxy) || ''),
  host: String((data && data.host) || '').trim(),
  port: Number(data && data.port) || 25565
}));

ipcMain.handle('acc:stop', (_evt, id) => {
  stopAccount(id);
  return { ok: true };
});

ipcMain.handle('acc:cmd', (_evt, id, line) => {
  const r = runners.get(id);
  if (!r) return { ok: false, msg: 'Acc này chưa chạy.' };
  r.child.send({ type: 'cmd', line: String(line || '') });
  return { ok: true };
});

async function startAccount(id) {
  const acc = accounts.get(id);
  if (!acc) return { ok: false, msg: 'Không tìm thấy acc.' };
  if (runners.has(id)) return { ok: false, msg: 'Acc này đang chạy.' };

  if (acc.proxy) {
    const res = await checkProxy({
      proxy: acc.proxy,
      host: acc.host,
      port: acc.port
    });
    if (!res.ok) {
      return { ok: false, msg: 'Proxy không vào được server: ' + res.msg };
    }
    if (runners.has(id)) return { ok: false, msg: 'Acc này đang chạy.' };
  }

  const child = fork(path.join(__dirname, 'features-src', 'runner.js'), [], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    execPath: process.execPath,
    stdio: ['ignore', 'ignore', 'ignore', 'ipc']
  });

  const runner = { child, status: 'connecting', features: {} };
  runners.set(id, runner);

  child.on('message', (msg) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'log') {
      sendUi('event', { type: 'log', id, text: msg.text });
    }
    if (msg.type === 'journal' && runners.get(id) === runner) addJournal(acc, msg);
    if (msg.type === 'fx') {
      sendUi('event', Object.assign({}, msg, { id }));
    }
    if (msg.type === 'status') {
      runner.status = msg.value === 'stopped' ? 'stopped' : msg.value;
      runner.features = { autoeat: !!msg.autoeat };
      sendUi('event', {
        type: 'status',
        id,
        status: runner.status,
        features: runner.features
      });
      pushAccounts();
    }
  });

  child.on('exit', () => {
    if (runners.get(id) === runner) runners.delete(id);
    sendUi('event', {
      type: 'status',
      id,
      status: 'stopped',
      features: {}
    });
    pushAccounts();
  });

  child.send({
    type: 'start',
    cfg: {
      host: acc.host,
      port: acc.port,
      username: acc.username,
      password: acc.password,
      version: acc.version || null,
      loginType: acc.loginType || 'default',
      proxy: acc.proxy || null
    }
  });

  pushAccounts();
  return { ok: true };
}

function stopAccount(id) {
  const runner = runners.get(id);
  if (!runner) return;
  try {
    runner.child.send({ type: 'stop' });
  } catch (_) {}
  setTimeout(() => {
    try { runner.child.kill(); } catch (_) {}
  }, 1500);
  runners.delete(id);
  pushAccounts();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1200,
    height: 780,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#0f1420',
    title: 'Secret-AF',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  win.removeMenu();
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));
  win.on('closed', () => { win = null; });
}

app.whenReady().then(() => {
  loadAccounts();
  createWindow();
});

app.on('window-all-closed', () => {
  for (const id of [...runners.keys()]) stopAccount(id);
  setTimeout(() => app.quit(), 800);
});

app.on('before-quit', () => {
  for (const id of [...runners.keys()]) {
    try { runners.get(id).child.kill(); } catch (_) {}
  }
});

