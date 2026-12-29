// One account (several share a runner process): connect, login/verify, reconnect, functions, console commands.
'use strict';
const mineflayer = require('mineflayer');
const { parseProxy, connectViaProxy } = require('./proxy');
const { createAutoDig, fixDigTime, createAutoSend } = require('./autodig');
const { createInventory } = require('./inventory');
const { createZowLogin } = require('./zow');
const { plain } = require('./text');

const RESUME_MS = 5000, BASE_MS = 5000, STEP_MS = 3000, MAX_MS = 300000;
const LITE_OFF = ['particle', 'rain', 'sound', 'title', 'scoreboard']; // unused plugins, saves RAM/CPU
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// "anvil, book, ..." are screens/effects the panel never uses
const EXTRA_OFF = ['anvil', 'book', 'boss_bar', 'enchantment_table', 'furnace', 'villager', 'fishing', 'painting', 'command_block', 'creative', 'explosion', 'block_actions'];

module.exports.createAccount = function (send, onDone) {
const log = (...a) => send({ type: 'log', text: a.map(String).join(' ') });

const autodig = createAutoDig({ log, send });
const autosend = createAutoSend({ log });
const zow = createZowLogin({ log });
let cfg = null, bot = null, stopped = false, fails = 0, dropped = false, retry = null;
const want = { autodig: false }; // what the user switched on: restored after death, teleport, reconnect
let autoeat = false, eating = false, readyAt = Infinity, lastStatus = '', wrong = false;
const isReady = () => !!(bot && bot.entity && Date.now() >= readyAt);
const inventory = createInventory({ getBot: () => bot, send, log });

function pushStatus(value) {
  const v = value || (wrong ? 'wrongpass' : stopped ? 'stopped' : bot && bot.entity ? 'online' : 'offline');
  const key = v + autoeat;
  if (key === lastStatus) return;
  lastStatus = key;
  send({ type: 'status', value: v, autoeat });
}
const statusTimer = setInterval(() => { if (cfg && !retry && readyAt !== Infinity) pushStatus(); }, 2000);

// ---------- auto resume ----------
let resumeTimer = null, ignoreMoveUntil = 0;
function resume(ms) {
  clearTimeout(resumeTimer);
  resumeTimer = setTimeout(() => {
    if (!want.autodig || autodig.isOn() || !bot || !bot.entity || bot.health <= 0) return;
    ignoreMoveUntil = Date.now() + 15000; // Auto Mine starts with /home: that teleport is ours
    log('Tự bật lại: Auto Mine');
    autodig.command('!autodig on');
  }, ms);
}
function watchMoves(b) {
  let last = null;
  const sample = setInterval(() => { if (b.entity) last = b.entity.position.clone(); }, 500);
  b.on('forcedMove', () => {
    const from = last; last = b.entity.position.clone();
    if (!from || from.distanceTo(last) < 8 || Date.now() < ignoreMoveUntil || !want.autodig) return;
    if (autodig.isOn()) { log('Bot bị dịch chuyển -> bật lại Auto Mine sau 5 giây'); autodig.command('!autodig off'); }
    resume(RESUME_MS);
  });
  b.on('death', () => { log('Bot đã chết' + (want.autodig ? ' -> bật lại Auto Mine sau 5 giây' : '')); if (want.autodig) setImmediate(() => resume(RESUME_MS)); });
  b.on('respawn', () => { if (want.autodig && !autodig.isOn()) resume(RESUME_MS); });
  b.once('end', () => clearInterval(sample));
}

// ---------- auto eat (off hand) ----------
let eatNote = '';
const sayEat = (m) => { if (m !== eatNote) { eatNote = m; if (m) log('[autoeat] ' + m); } };
const within = (p, ms) => Promise.race([p, sleep(ms).then(() => { throw new Error('server không phản hồi thao tác'); })]);
const eatTimer = setInterval(async () => {
  if (!autoeat || eating || !isReady() || !(bot.food < 18)) return;
  const b = bot, food = (i) => i && b.registry.foodsByName && b.registry.foodsByName[i.name];
  const off = b.inventory.slots[45], item = food(off) ? off : b.inventory.items().find(food);
  if (!item) return sayEat('đói ' + b.food + '/20 nhưng không có thức ăn trong túi');
  eating = true;
  try {
    if (item !== off) {
      if (b.currentWindow) b.closeWindow(b.currentWindow);
      await within(b.equip(item, 'off-hand'), 5000);
    }
    const before = b.food;
    b.activateItem(true);
    for (let i = 0; i < 16 && b.food <= before; i++) await sleep(250); // eating takes 1.6 s plus ping
    b.deactivateItem();
    if (b.food > before) { eatNote = ''; log('[autoeat] Đã ăn ' + item.name + ' (đói còn ' + b.food + '/20)'); }
    else { sayEat('đã thử ăn ' + item.name + ' nhưng độ đói không tăng'); await sleep(5000); }
  } catch (e) { sayEat('không ăn được: ' + e.message); await sleep(5000); }
  finally { eating = false; }
}, 1000);

// ---------- login / verify ----------
function hookLogin(b) {
  let packBusy = false, configPack = false, verified = false, lastLogin = 0, chat = null;
  const shift5 = async () => {
    for (let i = 0; i < 5; i++) {
      for (const on of [true, false]) { try { b.setControlState('sneak', on); } catch (_) {} await sleep(220); }
    }
  };
  // /login waits until the Shift verification is done
  const hold = () => {
    if (chat || typeof b.chat !== 'function') return;
    chat = b.chat.bind(b);
    b.chat = (msg) => {
      const m = String(msg || '');
      if (!packBusy || !/^\/(login|register)\b/i.test(m)) return chat(m);
      const t0 = Date.now();
      (async () => { while (packBusy && Date.now() - t0 < 30000) await sleep(200); try { chat(m); } catch (_) {} })();
    };
  };
  hold();
  if (!chat) { b.once('inject_allowed', hold); b.once('login', hold); }
  b.on('resourcePack', async () => {
    // 1.20.2+: a configuration-phase pack is accepted by the library; Shift is not possible yet
    if (b._client && b._client.state === 'configuration') { configPack = true; return log('Server gửi resource pack (giai đoạn cấu hình) -> đã tự chấp nhận'); }
    if (packBusy) return;
    packBusy = true;
    try {
      // the server kicks ~1 s after joining if the pack is unanswered: accept first, then verify
      log('Server yêu cầu resource pack -> chấp nhận ngay, sau đó nhấn Shift 5 lần rồi login');
      await sleep(100);
      try { b.acceptResourcePack(); log('Đã chấp nhận resource pack'); } catch (e) { log('Không chấp nhận được resource pack: ' + e.message); }
      await sleep(900);
      await shift5(); verified = true;
      await sleep(500);
    } finally { packBusy = false; }
  });
  b.once('spawn', async () => {
    if (!configPack || verified || packBusy) return;
    packBusy = true;
    try { log('Vào game -> nhấn Shift 5 lần (verify bot)'); await sleep(800); await shift5(); verified = true; await sleep(500); }
    finally { packBusy = false; }
  });
  b.on('messagestr', (msg) => {
    if (!msg || !msg.trim()) return;
    log('[Chat]', msg);
    const m = msg.toLowerCase();
    if (!cfg.password || Date.now() - lastLogin < 1500) return;
    if (['/register', '/reg ', 'đăng ký', 'dang ky'].some((k) => m.includes(k))) {
      lastLogin = Date.now(); log('Server yêu cầu đăng ký -> gửi /register');
      b.chat('/register ' + cfg.password + ' ' + cfg.password);
    } else if (['/login', '/l ', 'đăng nhập', 'dang nhap'].some((k) => m.includes(k))) {
      lastLogin = Date.now(); log('Server yêu cầu đăng nhập -> gửi /login');
      b.chat('/login ' + cfg.password);
    }
  });
}

// ---------- connection ----------
function start() {
  if (stopped) return;
  log(`Đang kết nối tới ${cfg.host}:${cfg.port} với tên ${cfg.username} ...`);
  readyAt = Infinity;
  pushStatus('connecting');
  const opts = { host: cfg.host, port: cfg.port, username: cfg.username, auth: 'offline', hideErrors: true, viewDistance: 3, plugins: {} }; // 3 chunks is plenty for reach 6 and saves most of the world memory
  for (const n of LITE_OFF.concat(EXTRA_OFF)) opts.plugins[n] = false;
  if (cfg.version) opts.version = cfg.version;
  if (cfg.proxy) {
    let p;
    try { p = parseProxy(cfg.proxy); } catch (e) { log('Lỗi proxy:', e.message); return pushStatus('offline'); }
    log('Đi qua proxy ' + p.host + ':' + p.port);
    opts.connect = (client) => {
      connectViaProxy(p, cfg.host, cfg.port).then(
        (socket) => { client.setSocket(socket); client.emit('connect'); },
        (e) => { log('Lỗi proxy:', e.message); client.emit('error', e); client.emit('end', e.message); });
    };
  }
  let b;
  try { b = mineflayer.createBot(opts); } catch (e) { log('Lỗi khi tạo bot:', e.message); return reconnect('lỗi tạo bot'); }
  bot = b;
  let kicked = '', stable = null;
  const relogin = dropped;
  // the server is settled (login, verify, lobby transfer done)
  const settled = () => {
    if (!relogin || bot !== b) return;
    clearTimeout(stable);
    resume(RESUME_MS);
  };
  hookLogin(b);
  autodig.attach(b);
  autosend.attach(b);
  inventory.attach(b);
  watchMoves(b);
  if (cfg.loginType === 'zow') zow.attach(b, () => {
    autosend.join(b); settled();
    // switched on while still in the lobby: it went /home there, so start it again on the real server
    if (want.autodig) { if (autodig.isOn()) autodig.command('!autodig off'); resume(RESUME_MS); }
  });
  b.once('login', () => log('Đã vào server!'));
  b.once('spawn', () => {
    log('Bot đã xuất hiện trong thế giới.');
    fails = 0; dropped = false;
    readyAt = Date.now() + 6000;
    fixDigTime(b);
    pushStatus();
    send({ type: 'fx', kind: 'ready' });
    if (cfg.loginType !== 'zow') setTimeout(() => { if (bot === b) autosend.join(b); }, 10000);
    stable = setTimeout(settled, cfg.loginType === 'zow' ? 80000 : 10000);
    if (relogin && cfg.password) setTimeout(() => { if (bot === b) { b.chat('/login ' + cfg.password); log('Kết nối lại xong -> đã gửi /login'); } }, 5000);
  });
  b.on('kicked', (r) => {
    kicked = plain(r);
    log('Bị kick: ' + kicked);
    if (/wrong password|incorrect password|sai mật khẩu/i.test(kicked)) { wrong = true; log('Sai mật khẩu -> không kết nối lại.'); pushStatus(); }
  });
  b.on('error', (e) => log('Lỗi:', e.message || e));
  b.once('end', (why) => {
    clearTimeout(stable); clearTimeout(resumeTimer);
    inventory.detach();
    if (autodig.isOn()) autodig.command('!autodig off');
    if (stopped || bot !== b) return;
    bot = null; readyAt = Infinity; dropped = true;
    send({ type: 'journal', kind: kicked ? 'kick' : 'disconnect', reason: (kicked || String(why || '')).slice(0, 300) });
    if (/throttl|too (fast|many)|please wait/i.test(kicked)) fails += 5;
    if (wrong) return pushStatus();
    if (want.autodig) log('Sẽ tự bật lại Auto Mine khi vào lại và ổn định');
    reconnect(why || 'mất kết nối');
  });
}
function reconnect(why) {
  if (stopped || retry) return;
  const ms = Math.min(MAX_MS, BASE_MS + STEP_MS * fails++);
  log(`Mất kết nối (${why}). Tự kết nối lại sau ${ms / 1000} giây...`);
  pushStatus('reconnecting');
  retry = setTimeout(() => { retry = null; start(); }, ms);
}
function stop() {
  stopped = true;
  clearTimeout(retry); clearTimeout(resumeTimer);
  try { if (bot) bot.quit(); } catch (_) {}
  bot = null;
  pushStatus('stopped');
  clearInterval(statusTimer); clearInterval(eatTimer);
  setTimeout(onDone, 500);
}

// ---------- commands ----------
function command(line) {
  const [head, ...rest] = line.split(/\s+/), cmd = head.toLowerCase(), arg = line.slice(head.length).trim();
  if (cmd === '!autodig') {
    let on = arg === 'on' ? true : arg === 'off' ? false : undefined;
    try { const o = JSON.parse(arg); if (typeof o.on === 'boolean') on = o.on; } catch (_) {}
    if (on !== undefined) { want.autodig = on; clearTimeout(resumeTimer); ignoreMoveUntil = Date.now() + 15000; }
    return autodig.command(line);
  }
  if (cmd === '!autosend') return autosend.command(line);
  if (cmd === '!inv') { try { inventory.command(JSON.parse(arg)); } catch (e) { log('Inventory lỗi: ' + e.message); } return; }
  if (cmd === '!autoeat') { autoeat = rest[0] === 'on' ? true : rest[0] === 'off' ? false : !autoeat; eatNote = ''; log('Tự ăn (autoeat): ' + (autoeat ? 'BẬT' + (bot && bot.food != null ? ' (đói ' + bot.food + '/20, ăn khi dưới 18)' : '') : 'TẮT')); return pushStatus(); }
  if (cmd === '!exit' || cmd === '!thoat') { log('Dừng acc này...'); return stop(); }
  if (cmd.startsWith('!')) return log('Lệnh: !autodig on|off | !autoeat [on|off] | !thoat');
  if (!bot || !bot.entity) return log('Bot chưa vào server, chưa gửi được. Thử lại sau vài giây.');
  const parts = line.startsWith('/') ? [line.slice(0, 250)] : line.match(/[\s\S]{1,250}/g);
  for (const p of parts) { try { bot.chat(p); log('[Bạn -> game]', p); } catch (e) { log('Gửi chat lỗi:', e.message); } }
}

return {
  start(c) { cfg = c; start(); },
  command(line) { if (line) command(line); },
  stop,
  log
};
};
