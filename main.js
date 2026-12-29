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
const runners = new Map(); // acc id -> {host, status, features, replay}
const hosts = new Map();   // group id (or acc id) -> {child, ids}
const crashes = new Map(); // acc id -> recent runner crash times

// hardware acceleration costs a whole GPU process; only the see-through window (Liquid) needs it
const fxFile = () => path.join(app.getPath('userData'), 'fx.json');
let liquidAtStart = false;
try { liquidAtStart = !!JSON.parse(fs.readFileSync(fxFile(), 'utf8')).liquid; } catch (_) {}
if (!liquidAtStart) { app.disableHardwareAcceleration(); app.commandLine.appendSwitch('in-process-gpu'); }
app.commandLine.appendSwitch('js-flags', '--optimize-for-size --max-semi-space-size=1');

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

ipcMain.handle('acc:start', (_evt, id, group) => startAccount(id, group));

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
  const text = String(line || ''), fn = /^!(autodig|autoeat|autosend)\b/.exec(text);
  if (fn) r.replay[fn[1]] = text; // sent again if the runner process has to be restarted
  r.host.child.send({ type: 'cmd', id, line: text });
  return { ok: true };
});

const stoppedEvent = (id) => sendUi('event', { type: 'status', id, status: 'stopped', features: {} });

function getHost(key) {
  let host = hosts.get(key);
  if (host && host.child.connected) return host;
  const child = fork(path.join(__dirname, 'features-src', 'runner.js'), [], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    execPath: process.execPath,
    execArgv: ['--optimize-for-size', '--max-semi-space-size=1'],
    stdio: ['ignore', 'ignore', 'ignore', 'ipc']
  });
  host = { key, child, ids: new Set() };
  hosts.set(key, host);
  child.on('error', () => {});
  child.on('message', (msg) => {
    if (!msg || typeof msg !== 'object') return;
    const id = msg.id, runner = runners.get(id), acc = accounts.get(id);
    if (!runner || runner.host !== host || !acc) return;
    if (msg.type === 'log') sendUi('event', { type: 'log', id, text: msg.text });
    else if (msg.type === 'journal') addJournal(acc, msg);
    else if (msg.type === 'fx') sendUi('event', msg);
    else if (msg.type === 'status') {
      if (msg.value === 'stopped') return stopAccount(id); // !thoat
      runner.status = msg.value;
      runner.features = { autoeat: !!msg.autoeat };
      sendUi('event', { type: 'status', id, status: runner.status, features: runner.features });
      pushAccounts();
    }
  });
  child.on('exit', () => {
    if (hosts.get(key) === host) hosts.delete(key);
    // accounts still here means the process crashed: restart them
    for (const id of host.ids) {
      const runner = runners.get(id);
      if (!runner || runner.host !== host) continue;
      runners.delete(id);
      stoppedEvent(id);
      const times = (crashes.get(id) || []).filter((t) => Date.now() - t < 600000).concat(Date.now());
      crashes.set(id, times);
      if (times.length > 3 || app.isQuitting) continue;
      sendUi('event', { type: 'log', id, text: 'Lỗi: tiến trình acc bị dừng đột ngột -> chạy lại sau 5 giây' });
      setTimeout(async () => {
        const res = await startAccount(id, key);
        const r = runners.get(id);
        if (res.ok && r) for (const line of Object.values(runner.replay)) { r.replay[line.split(' ')[0].slice(1)] = line; r.host.child.send({ type: 'cmd', id, line }); }
      }, 5000);
    }
    pushAccounts();
  });
  return host;
}

async function startAccount(id, group) {
  const acc = accounts.get(id);
  if (!acc) return { ok: false, msg: 'Không tìm thấy acc.' };
  if (runners.has(id)) return { ok: false, msg: 'Acc này đang chạy.' };

  if (acc.proxy) {
    const res = await checkProxy({ proxy: acc.proxy, host: acc.host, port: acc.port });
    if (!res.ok) return { ok: false, msg: 'Proxy không vào được server: ' + res.msg };
    if (runners.has(id)) return { ok: false, msg: 'Acc này đang chạy.' };
  }

  const host = getHost(String(group || id));
  host.ids.add(id);
  runners.set(id, { host, status: 'connecting', features: {}, replay: {} });
  host.child.send({
    type: 'start',
    id,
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
  runners.delete(id);
  const host = runner.host;
  host.ids.delete(id);
  try { host.child.send({ type: 'stop', id }); } catch (_) {}
  if (!host.ids.size) {
    if (hosts.get(host.key) === host) hosts.delete(host.key);
    setTimeout(() => { try { host.child.kill(); } catch (_) {} }, 1500);
  }
  stoppedEvent(id);
  pushAccounts();
}

ipcMain.handle('fx:liquid', (_evt, on) => {
  on = !!on;
  try { fs.mkdirSync(path.dirname(fxFile()), { recursive: true }); fs.writeFileSync(fxFile(), JSON.stringify({ liquid: on })); } catch (_) {}
  const supported = process.platform === 'win32' && Number(require('os').release().split('.')[2]) >= 22621 && !!(win && win.setBackgroundMaterial);
  if (!supported) return { on, lite: true };
  if (on && !liquidAtStart) return { on, lite: true, msg: 'Khởi động lại app để cửa sổ trong suốt hẳn.' };
  win.setBackgroundMaterial(on ? 'acrylic' : 'none');
  win.setBackgroundColor(on ? '#00000000' : '#0f1420');
  return { on, lite: false };
});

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
      nodeIntegration: false,
      spellcheck: false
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
  app.isQuitting = true;
  for (const id of [...runners.keys()]) stopAccount(id);
  setTimeout(() => app.quit(), 800);
});

app.on('before-quit', () => {
  app.isQuitting = true;
  for (const h of hosts.values()) { try { h.child.kill(); } catch (_) {} }
});
