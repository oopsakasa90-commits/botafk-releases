'use strict';
const electron = require('electron');

runMain();

function runMain() {
  const { app, BrowserWindow, Tray, Menu, ipcMain, safeStorage, utilityProcess, nativeImage } = electron;
  const fs = require('fs');
  const path = require('path');
  const { checkProxy } = require('./features-src/proxy');
  const LOG_LIMIT = 300;
  let win = null, tray = null, file = '';
  let accounts = [];
  const sessions = new Map(); // id -> { proc, log, status, stats, selling, view }

  const session = (id) => {
    if (!sessions.has(id)) sessions.set(id, { proc: null, log: [], status: 'offline', stats: null, selling: false, view: false });
    return sessions.get(id);
  };
  const emit = (m) => { if (win) win.webContents.send('event', m); };
  const seal = (s) => !s ? '' : safeStorage.isEncryptionAvailable()
    ? 'enc:' + safeStorage.encryptString(s).toString('base64') : 'raw:' + Buffer.from(s).toString('base64');
  const open = (s) => {
    if (!s) return '';
    const body = Buffer.from(s.slice(4), 'base64');
    try { return s.startsWith('enc:') ? safeStorage.decryptString(body) : body.toString(); } catch { return ''; }
  };
  const save = () => fs.writeFileSync(file, JSON.stringify(accounts, null, 2));
  const publicAccount = (a) => ({ ...a, password: open(a.password), proxy: open(a.proxy) });

  function pushLog(id, text) {
    const s = session(id);
    s.log.push(text);
    if (s.log.length > LOG_LIMIT) s.log.shift();
    emit({ type: 'log', id, text });
  }

  function start(id) {
    const a = accounts.find((x) => x.id === id);
    const s = session(id);
    if (!a || s.proc) return;
    const proc = utilityProcess.fork(path.join(__dirname, 'features-src', 'runner.js'), [], { serviceName: 'mc-bot' });
    s.proc = proc;
    s.status = 'connecting';
    s.stats = null;
    proc.on('message', (m) => {
      if (s.proc !== proc) return;
      if (m.type === 'log') return pushLog(id, m.text);
      if (m.type === 'status') {
        s.status = m.status;
        if (m.status === 'online' && s.wantSell) proc.postMessage({ type: 'sell', on: true });
      }
      if (m.type === 'stats') s.stats = m.stats;
      if (m.type === 'selling') s.selling = m.on;
      emit({ ...m, id });
    });
    proc.on('exit', () => {
      if (s.proc !== proc) return;
      Object.assign(s, { proc: null, status: 'offline', selling: false });
      emit({ type: 'status', id, status: 'offline' });
      emit({ type: 'selling', id, on: false });
      if (s.wanted) {
        pushLog(id, 'Kết nối lại sau 15 giây (bấm Ngắt để dừng)');
        s.status = 'connecting';
        emit({ type: 'status', id, status: 'connecting' });
        s.retry = setTimeout(() => { if (s.wanted) start(id); }, 15000);
      }
    });
    proc.postMessage({ type: 'start', account: publicAccount(a) });
    emit({ type: 'status', id, status: s.status });
  }

  function stop(id) {
    const s = session(id);
    if (!s.proc) return;
    const proc = s.proc;
    proc.postMessage({ type: 'quit' });
    setTimeout(() => proc.kill(), 1500);
  }

  const handlers = {
    list: () => accounts.map((a) => {
      const s = session(a.id);
      return { ...publicAccount(a), state: { log: s.log, status: s.status, stats: s.stats, selling: s.selling, view: s.view } };
    }),
    save: (a) => {
      const item = { ...a, id: a.id || Date.now().toString(36), password: seal(a.password), proxy: seal(a.proxy) };
      const i = accounts.findIndex((x) => x.id === item.id);
      if (i < 0) accounts.push(item); else accounts[i] = item;
      save();
      return item.id;
    },
    remove: (id) => { const s = session(id); s.wanted = false; clearTimeout(s.retry); stop(id); accounts = accounts.filter((x) => x.id !== id); sessions.delete(id); save(); },
    start: (id) => { session(id).wanted = true; start(id); },
    stop: (id) => { const s = session(id); s.wanted = false; s.wantSell = false; clearTimeout(s.retry); stop(id); if (!s.proc) { s.status = 'offline'; emit({ type: 'status', id, status: 'offline' }); } },
    checkProxy: (a) => checkProxy(a),
    send: ({ id, text }) => session(id).proc?.postMessage({ type: 'chat', text }),
    sell: ({ id, on }) => { const s = session(id); s.wantSell = on; s.proc?.postMessage({ type: 'sell', on }); },
    view: ({ id, on }) => { const s = session(id); s.view = on; s.proc?.postMessage({ type: 'view', on }); },
  };

  function createWindow() {
    if (win) { win.show(); win.focus(); return; }
    win = new BrowserWindow({
      width: 1100, height: 720, minWidth: 900, minHeight: 600, backgroundColor: '#0f1117', autoHideMenuBar: true,
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, spellcheck: false },
    });
    win.loadFile(path.join(__dirname, 'ui', 'index.html'));
    // Destroy the window on close to free renderer RAM; bots keep running.
    win.on('closed', () => {
      win = null;
      for (const s of sessions.values()) if (s.view) { s.view = false; s.proc?.postMessage({ type: 'view', on: false }); }
    });
  }

  function createTray() {
    const size = 16, px = Buffer.alloc(size * size * 4);
    for (let i = 0; i < size * size; i++) px.set([90, 200, 80, 255], i * 4); // BGRA
    tray = new Tray(nativeImage.createFromBitmap(px, { width: size, height: size }));
    tray.setToolTip('BotAFK');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Mở', click: createWindow },
      { label: 'Thoát', click: () => { for (const id of sessions.keys()) stop(id); setTimeout(() => app.quit(), 500); } },
    ]));
    tray.on('click', createWindow);
  }

  app.disableHardwareAcceleration();
  if (!app.requestSingleInstanceLock()) return app.quit();
  app.on('second-instance', createWindow);
  app.on('window-all-closed', () => {}); // stay in tray
  app.whenReady().then(() => {
    file = path.join(app.getPath('userData'), 'accounts.json');
    try { accounts = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { accounts = []; }
    ipcMain.handle('call', (_e, name, arg) => handlers[name]?.(arg));
    createTray();
    createWindow();
  });
}
