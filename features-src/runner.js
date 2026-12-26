// Bot process forked by main.js. IPC in: start, stop, unlock, cmd. IPC out: log, status.
'use strict';
const mineflayer = require('mineflayer');
const { pathfinder, Movements, goals } = require('mineflayer-pathfinder');
const { Vec3 } = require('vec3');
const { parseProxy, openTunnel } = require('./proxy');

const send = (m) => { if (process.connected) process.send(m); };
const log = (text) => send({ type: 'log', text: String(text) });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SELL_EVERY_MS = 10 * 60000;

let bot = null, cfg = null, unlocked = new Set();
let selling = false, wantSell = false, sellRun = 0, sellTimer = null;
let online = false, stopping = false, wrongPass = false, retryTimer = null;

function status(value) {
  send({ type: 'status', value: value || (selling ? 'sellspawner' : online ? 'online' : 'connecting'),
    seller: selling, farmer: false, automine: false, autoeat: false, autofarm: false, autoquest: false });
}

// 2x2 chunks: the bot's chunk plus the neighbours on the side it stands closest to.
function area() {
  const p = bot.entity.position;
  const cx = Math.floor(p.x) >> 4, cz = Math.floor(p.z) >> 4;
  const x0 = (Math.floor(p.x) & 15) < 8 ? cx - 1 : cx;
  const z0 = (Math.floor(p.z) & 15) < 8 ? cz - 1 : cz;
  return { x0, z0 };
}

function findSpawners() {
  const id = bot.registry.blocksByName.spawner.id;
  const { x0, z0 } = area();
  return bot.findBlocks({ matching: id, maxDistance: 400, count: 100000 })
    .filter((p) => (p.x >> 4) - x0 >>> 0 < 2 && (p.z >> 4) - z0 >>> 0 < 2);
}

// Order spawners by nearest neighbour to shorten the walk.
function route(list) {
  const left = [...list], out = [];
  let at = bot.entity.position;
  while (left.length) {
    let best = 0;
    for (let i = 1; i < left.length; i++) if (left[i].distanceTo(at) < left[best].distanceTo(at)) best = i;
    at = left[best];
    out.push(left.splice(best, 1)[0]);
  }
  return out;
}

async function waitFor(check, ms) {
  for (let t = 0; t < ms; t += 100) {
    const value = check();
    if (value) return value;
    await sleep(100);
  }
  return null;
}

const eyeDistance = (pos) => bot.entity.position.offset(0, 1.62, 0).distanceTo(pos.offset(0.5, 0.5, 0.5));

async function walkTo(pos) {
  if (eyeDistance(pos) <= 4) return;
  let timer;
  try {
    await Promise.race([
      bot.pathfinder.goto(new goals.GoalLookAtBlock(pos, bot.world, { reach: 4 })),
      new Promise((_r, reject) => { timer = setTimeout(() => reject(new Error('quá 20 giây')), 20000); }),
    ]);
  } catch (e) {
    log(`Đi tới spawner lỗi: ${e.message}`);
  } finally {
    clearTimeout(timer);
    bot.pathfinder.setGoal(null);
  }
  if (eyeDistance(pos) > 5.5) throw new Error(`còn cách ${eyeDistance(pos).toFixed(1)} block, không với tới`);
}

// Right-click the face turned towards the bot; retry if no window appears.
async function openSpawner(pos) {
  if (bot.currentWindow) bot.closeWindow(bot.currentWindow);
  if (bot.heldItem) await bot.unequip('hand').catch(() => {});
  for (let attempt = 1; attempt <= 3; attempt++) {
    const d = bot.entity.position.offset(0, 1.62, 0).minus(pos.offset(0.5, 0.5, 0.5));
    const ax = Math.abs(d.x), ay = Math.abs(d.y), az = Math.abs(d.z);
    const face = ay >= ax && ay >= az ? new Vec3(0, Math.sign(d.y) || 1, 0)
      : ax >= az ? new Vec3(Math.sign(d.x), 0, 0) : new Vec3(0, 0, Math.sign(d.z));
    const cursor = new Vec3(0.5, 0.5, 0.5).plus(face.scaled(0.5));
    log(`Chuột phải spawner ${pos.x},${pos.y},${pos.z} (lần ${attempt})`);
    await bot.activateBlock(bot.blockAt(pos), face, cursor);
    const w = await waitFor(() => bot.currentWindow, 3000);
    if (w) return w;
  }
  throw new Error('chuột phải 3 lần không mở được UI');
}

const isHead = (i) => i && /_(head|skull)$/.test(i.name);
const names = (w) => w.slots.slice(0, w.inventoryStart).map((i, n) => i && `${n}:${i.name}`).filter(Boolean).join(' ');
const findPane = (w) => w.slots.slice(0, w.inventoryStart).findIndex((i) => i && i.name === 'lime_stained_glass_pane');

async function sellOne(pos) {
  const block = bot.blockAt(pos);
  if (!block || block.name !== 'spawner') throw new Error('spawner không còn');
  await walkTo(pos);
  const first = await openSpawner(pos);
  try {
    await sleep(500);
    log('UI 1: ' + names(first));
    const firstPane = findPane(first);
    const head = first.slots.slice(0, first.inventoryStart).findIndex(isHead);
    await bot.clickWindow(head >= 0 ? head : 13, 0, 0);
    const second = await waitFor(() => {
      const w = bot.currentWindow;
      if (!w) return null;
      const slot = findPane(w);
      return slot >= 0 && (w.id !== first.id || firstPane < 0) ? { slot, w } : null;
    }, 5000);
    if (!second) throw new Error('không thấy kính lime ở UI 2: ' + (bot.currentWindow ? names(bot.currentWindow) : 'UI đã đóng'));
    await sleep(300);
    log('UI 2: bấm kính lime ô ' + (second.slot + 1));
    await bot.clickWindow(second.slot, 0, 0);
    await sleep(600);
  } finally {
    if (bot.currentWindow) bot.closeWindow(bot.currentWindow);
  }
}

async function sellCycle(run) {
  const alive = () => selling && run === sellRun;
  const list = route(findSpawners());
  log(`Tìm thấy ${list.length} spawner trong 4 chunk`);
  let sold = 0;
  for (const pos of list) {
    if (!alive()) return;
    try { await sellOne(pos); sold++; }
    catch (e) { log(`Bỏ qua spawner ${pos.x},${pos.y},${pos.z}: ${e.message}`); }
    await sleep(300);
  }
  if (!alive()) return;
  const wait = list.length ? SELL_EVERY_MS : 15000;
  if (list.length) log(`Xong lượt (${sold}/${list.length}), chạy lại sau 10 phút`);
  sellTimer = setTimeout(() => sellCycle(run), wait);
}

function setSell(on) {
  if (on && !unlocked.has('sellspawner')) return log('AutoSellSpawner chưa được mở khóa bằng key.');
  wantSell = on;
  if (on && !online) return log('Sẽ bật AutoSellSpawner khi vào server.');
  if (on === selling) return status();
  selling = on;
  sellRun++;
  clearTimeout(sellTimer);
  status();
  if (!on) { bot?.pathfinder.setGoal(null); return log('Đã tắt AutoSellSpawner'); }
  const moves = new Movements(bot);
  moves.canDig = false;
  moves.allow1by1towers = false;
  moves.scafoldingBlocks = [];
  bot.pathfinder.setMovements(moves);
  log('Đã bật AutoSellSpawner');
  sellCycle(sellRun).catch((e) => { log('Lỗi sell: ' + e.message); setSell(false); });
}

function connect() {
  const host = String(cfg.host).trim(), port = Number(cfg.port) || 25565;
  const options = { host, port, username: cfg.username, auth: 'offline', viewDistance: 'tiny' };
  if (cfg.version && cfg.version !== 'auto') options.version = cfg.version;
  const proxy = parseProxy(cfg.proxy);
  if (proxy) {
    options.connect = (client) => openTunnel(proxy, host, port).then(
      (socket) => { client.setSocket(socket); client.emit('connect'); },
      (e) => { client.emit('error', e); client.emit('end', 'proxy'); });
  }
  status('connecting');
  log(`Đang kết nối ${host}:${port}`);
  let loggedIn = false;
  bot = mineflayer.createBot(options);
  bot.loadPlugin(pathfinder);
  bot.on('spawn', async () => {
    if (online) return;
    online = true;
    log('Đã vào server');
    status();
    if (cfg.password && !loggedIn) { loggedIn = true; await sleep(2000); bot.chat(`/login ${cfg.password}`); await sleep(3000); }
    if (wantSell && !stopping) setSell(true);
  });
  bot.on('messagestr', (text) => {
    log(text);
    if (/sai mật khẩu|wrong password|incorrect password/i.test(text) && !/^<|:/.test(text)) wrongPass = true;
  });
  bot.on('kicked', (reason) => log('Bị kick: ' + (typeof reason === 'string' ? reason : JSON.stringify(reason))));
  bot.on('error', (e) => log('Lỗi: ' + e.message));
  bot.on('end', (reason) => {
    online = false;
    selling = false;
    sellRun++;
    clearTimeout(sellTimer);
    log('Ngắt kết nối: ' + reason);
    if (stopping) return;
    if (wrongPass) { status('wrongpass'); return; }
    status('reconnecting');
    retryTimer = setTimeout(connect, 15000);
  });
}

function command(line) {
  const text = line.trim();
  if (!text) return;
  if (text.startsWith('!')) {
    const [name, arg] = text.toLowerCase().split(/\s+/);
    if (name === '!sellspawner') return setSell(arg ? arg === 'on' : !wantSell);
    return log(`Lệnh ${name} chưa được hỗ trợ trong bản này.`);
  }
  if (online) bot.chat(text); else log('Chưa vào server.');
}

function shutdown() {
  stopping = true;
  selling = false;
  clearTimeout(retryTimer);
  clearTimeout(sellTimer);
  bot?.quit();
  setTimeout(() => process.exit(0), 500);
}

process.on('message', (m) => {
  try {
    if (m.type === 'start') { cfg = m.cfg; unlocked = new Set(m.unlocked); return connect(); }
    if (m.type === 'stop') return shutdown();
    if (m.type === 'unlock') {
      unlocked = new Set(m.features);
      if (!unlocked.has('sellspawner') && wantSell) setSell(false);
      return;
    }
    if (m.type === 'cmd') return command(String(m.line));
  } catch (e) {
    log('Lỗi: ' + e.message);
  }
});
process.on('disconnect', shutdown);
process.on('uncaughtException', (e) => { log('Lỗi nghiêm trọng: ' + e.message); setTimeout(() => process.exit(1), 200); });
