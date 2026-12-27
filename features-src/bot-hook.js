'use strict';
// Chạy trong tiến trình runner của từng acc (được require ở đầu runner.js):
// resource pack + verify + login, auto reconnect, Zow login, Auto Mine, Automine.
const Module = require('module');
const mineflayer = require('mineflayer');

// Sell / Farm / Quest đã gỡ. runner.js vẫn require chúng nên trả về bản rỗng tại đây.
const off = () => false, noop = () => {};
const REMOVED = {
  './sell': { createSeller: () => ({ toggle: noop, stop: noop, gui: noop, setSlot: noop, isOn: off, _st: {} }) },
  './farm': { createFarmer: () => ({ toggle: noop, stop: noop, isOn: off }) },
  './quest': {
    createQuest: () => ({
      attach: noop, toggle: off, stop: noop, setDifficulty: noop, setTarget: noop, isOn: off,
      getSettings: () => ({ difficulty: '', target: '' }),
      getStatus: () => ({ on: false, difficulty: '', target: '', done: 0 })
    }),
    parseQuest: () => null
  }
};
const origLoad = Module._load;
Module._load = function (request) {
  return REMOVED[request] || origLoad.apply(this, arguments);
};

const send = (obj) => { try { if (process.send) process.send(obj); } catch (_) {} };
const log = (text) => send({ type: 'log', text: String(text) });
const { createMinebot } = require('./minebot');
const minebot = createMinebot({ log, send });
const { createAutoDig, fixDigTime, createAutoSend } = require('../ui/addons/auto-mine-widget');
const autodig = createAutoDig({ log, send, busy: () => minebot.isOn() });
const { createReconnect } = require('../ui/addons/reconnect-login');
const reconnect = createReconnect({ log, send });
const zow = require('../ui/addons/zow-login').createZowLogin({ log });
let loginType = 'default';
const autosend = createAutoSend({ log });


// ---------- Mất kết nối server Minecraft: tắt các chức năng đang bật, vào lại thì tự bật lại ----------
const stNow = { autoeat: false };
try {
  const origSend = process.send;
  if (typeof origSend === 'function') {
    process.send = function (m) {
      try { if (m && m.type === 'status') { stNow.autoeat = !!m.autoeat; } } catch (_) {}
      return origSend.apply(process, arguments);
    };
  }
} catch (_) {}
const TOGGLE = { autoeat: '!autoeat' };
let resumeList = null; // danh sách chức năng cần bật lại sau khi vào lại server
function watchConnection(b) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  if (resumeList) {
    const list = resumeList;
    b.once('spawn', async () => {
      await wait(loginType === 'zow' ? 25000 : 7000); // chờ login / verify / chọn máy chủ xong
      if ((b._client && b._client.ended) || resumeList !== list) return;
      resumeList = null;
      log('Đã vào lại server -> bật lại: ' + list.map((x) => x.name).join(', '));
      for (const f of list) {
        try {
          if (f.mod) f.mod.command(f.line);
          else if (!stNow[f.key]) process.emit('message', { type: 'cmd', line: TOGGLE[f.key] });
        } catch (e) { log('Không bật lại được ' + f.name + ': ' + e.message); }
        await wait(1200);
      }
    });
  }
  b.once('end', () => {
    const list = [];
    if (autodig.isOn()) list.push({ name: 'Auto Mine', mod: autodig, line: '!autodig on' });
    if (minebot.isOn()) list.push({ name: 'Automine', mod: minebot, line: '!automine on' });
    if (stNow.autoeat) list.push({ name: 'Auto eat', key: 'autoeat' });
    if (!list.length) return;
    resumeList = (resumeList || []).concat(list.filter((x) => !(resumeList || []).some((y) => y.name === x.name)));
    log('Mất kết nối server -> tắt: ' + list.map((x) => x.name).join(', ') + ' (sẽ tự bật lại khi vào lại)');
    for (const f of list) { try { if (f.mod) f.mod.command(f.line.replace(/ on$/, ' off')); } catch (_) {} }
  });
}

const origCreate = mineflayer.createBot;
// Tối ưu nhẹ RAM/CPU: tầm nhìn 8 chunk; tắt vài plugin không dùng (đặt LITE = false để bật lại như cũ)
const LITE = true;
const LITE_VIEW = 8;
const LITE_OFF = ['particle', 'rain', 'sound', 'title', 'scoreboard'];
mineflayer.createBot = function (opts) {
  if (LITE && opts && typeof opts === 'object') {
    try {
      if (opts.viewDistance === undefined) opts.viewDistance = LITE_VIEW;
      const pl = Object.assign({}, opts.plugins || {});
      for (const n of LITE_OFF) if (pl[n] === undefined) pl[n] = false;
      opts.plugins = pl;
    } catch (_) {}
  }
  const b = origCreate.apply(this, arguments);
  // Vào server: resource pack -> Shift 5 lần (verify bot) -> chấp nhận pack -> /login (/register)
  try {
    let packBusy = false, configPack = false, verified = false;
    const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
    const shift5 = async () => {
      for (let i = 0; i < 5; i++) {
        try { b.setControlState('sneak', true); } catch (_) {}
        await sleepMs(220);
        try { b.setControlState('sneak', false); } catch (_) {}
        await sleepMs(220);
      }
    };
    let wrapped = false;
    const wrapChat = () => {
      if (wrapped || typeof b.chat !== 'function') return;
      wrapped = true;
      const origChat = b.chat.bind(b);
      let registered = 0;
      const out = (m) => {
        // kiểu đăng nhập của acc: 'login' = chỉ /login; 'register' = /register rồi /login
        if (authMode === 'login' && /^\/register\b/i.test(m) && password) m = '/login ' + password;
        const wasRegister = authMode === 'register' && /^\/register\b/i.test(m) && password;
        origChat(m);
        if (wasRegister && Date.now() - registered > 5000) {
          registered = Date.now();
          setTimeout(() => { try { log('Register xong -> /login'); origChat('/login ' + password); } catch (_) {} }, 2000);
        }
      };
      b.chat = function (msg) {
        const m = String(msg || '');
        if (packBusy && /^\/(login|register)\b/i.test(m)) {
          const t0 = Date.now();
          (async () => { while (packBusy && Date.now() - t0 < 30000) await sleepMs(200); try { out(m); } catch (_) {} })();
          return;
        }
        return out(m);
      };
    };
    wrapChat();
    if (!wrapped) { b.once('inject_allowed', wrapChat); b.once('login', wrapChat); }
    b.on('resourcePack', async () => {
      // 1.20.2+: pack trong giai đoạn configuration đã được thư viện tự chấp nhận, chưa nhấn Shift được
      if (b._client && b._client.state === 'configuration') { configPack = true; log('Server gửi resource pack (giai đoạn cấu hình) -> đã tự chấp nhận'); return; }
      if (packBusy) return;
      packBusy = true;
      try {
        // Log thực tế: server kick (PacketOrderO) khoảng 1 giây sau khi vào nếu chưa trả lời pack
        // -> chấp nhận pack NGAY, rồi mới nhấn Shift 5 lần (verify), rồi mới /login
        log('Server yêu cầu resource pack -> chấp nhận ngay, sau đó nhấn Shift 5 lần rồi login');
        await sleepMs(100);
        try { b.acceptResourcePack(); log('Đã chấp nhận resource pack'); } catch (e) { log('Không chấp nhận được resource pack: ' + e.message); }
        await sleepMs(900);
        await shift5(); verified = true;
        await sleepMs(500);
      } finally { packBusy = false; }
    });
    // pack đã được chấp nhận ở giai đoạn cấu hình: sau khi vào game mới nhấn Shift 5 lần (verify) rồi mới login
    b.once('spawn', async () => {
      if (!configPack || verified || packBusy) return;
      packBusy = true;
      try { log('Vào game -> nhấn Shift 5 lần (verify bot)'); await sleepMs(800); await shift5(); verified = true; await sleepMs(500); }
      finally { packBusy = false; }
    });
  } catch (_) {}
  try { reconnect.attach(b); autodig.attach(b); autosend.attach(b);
    if (loginType === 'zow') zow.attach(b, () => autosend.join(b));
    else b.once('spawn', () => setTimeout(() => { if (!(b._client && b._client.ended)) autosend.join(b); }, 10000)); } catch (e) { log('[addons] lỗi gắn bot: ' + e.message); }
  try { watchConnection(b); } catch (e) { log('[reconnect] lỗi: ' + e.message); }
  b.once('spawn', () => fixDigTime(b));
  try { minebot.attach(b); } catch (e) { log('[automine] lỗi gắn bot: ' + e.message); }
  return b;
};

// Đăng ký TRƯỚC listener của runner (file này được require đầu tiên) nên sửa được m.line
const MRE = /^!(automine|minebot)(\s|$)/i;
let authMode = 'auto', password = '';
process.on('message', (m) => {
  if (!m) return;
  if (m.type === 'start' && m.cfg) { authMode = m.cfg.authMode === 'login' || m.cfg.authMode === 'register' ? m.cfg.authMode : 'auto'; password = String(m.cfg.password || ''); reconnect.setPassword(password); loginType = m.cfg.loginType; }
  // theo dõi các tính năng đã mở khóa bằng key (runner giữ danh sách này)
  try { const l = Array.isArray(m.unlocked) ? m.unlocked : (Array.isArray(m.features) ? m.features : null); if (l) { minebot.setUnlocked(l); } } catch (_) {}
  if (m.type !== 'cmd' || typeof m.line !== 'string') return;
  const line = m.line.trim();
  if (/^!autosend\s/i.test(line)) {
    m.line = '';
    autosend.command(line);
  } else if (/^!autodig(\s|$)/i.test(line)) {
    m.line = '';
    autodig.command(line);
  } else if (/^\/secret-skill(\s|$)/i.test(line)) {
    m.line = ''; // internal command, never sent to the server
    log('[secret-skill] Auto Mine: ' + (autodig.isOn() ? 'BẬT' : 'TẮT') + ' | Automine: ' + (minebot.isOn() ? 'BẬT' : 'TẮT') + ' | Auto eat: ' + (stNow.autoeat ? 'BẬT' : 'TẮT'));
  } else if (MRE.test(line)) {
    m.line = '';
    try { minebot.command(line); } catch (e) { log('[automine] lỗi: ' + e.message); }
  }
});
