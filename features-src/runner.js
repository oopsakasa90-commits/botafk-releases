'use strict';
const mineflayer = require('mineflayer');
const { pathfinder, Movements, goals } = require('mineflayer-pathfinder');
const { Vec3 } = require('vec3');
const { parseProxy, openTunnel } = require('./proxy');

const port = process.parentPort;
const send = (m) => port.postMessage(m);
const log = (text) => send({ type: 'log', text: `[${new Date().toLocaleTimeString('vi-VN')}] ${text}` });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let bot = null, account = null;
let selling = false, sellRun = 0, sellTimer = null, countUntil = 0, earnRegex = null;
let viewTimer = null;
const stats = { earned: 0, sold: 0, failed: 0, cycles: 0, since: 0 };

function parseAmount(match) {
  let n = match[1];
  if ((n.match(/\./g) || []).length > 1) n = n.replace(/\./g, '');
  n = parseFloat(n.replace(/,/g, ''));
  const unit = { k: 1e3, m: 1e6, b: 1e9 }[(match[2] || '').toLowerCase()] || 1;
  return Number.isFinite(n) ? n * unit : 0;
}

function start(a) {
  account = a;
  const host = a.host.trim(), mcPort = Number(a.port) || 25565;
  const options = { host, port: mcPort, username: a.username, version: a.version, auth: 'offline', viewDistance: 'tiny' };
  const proxy = parseProxy(a.proxy);
  if (proxy) {
    options.connect = (client) => openTunnel(proxy, host, mcPort).then(
      (socket) => { client.setSocket(socket); client.emit('connect'); },
      (e) => { client.emit('error', e); client.emit('end', 'proxy'); });
  }
  log(`Đang kết nối ${host}:${mcPort} (${a.version})`);
  bot = mineflayer.createBot(options);
  bot.loadPlugin(pathfinder);
  bot.once('spawn', async () => {
    send({ type: 'status', status: 'online' });
    log('Đã vào server');
    if (a.password) { await sleep(2000); bot.chat(`/login ${a.password}`); log('Đã gửi /login'); }
  });
  bot.on('messagestr', (text) => {
    log(text);
    if (!earnRegex || Date.now() > countUntil) return;
    const m = text.match(earnRegex);
    if (m && m[1]) { stats.earned += parseAmount(m); send({ type: 'stats', stats }); }
  });
  bot.on('kicked', (reason) => log('Bị kick: ' + (typeof reason === 'string' ? reason : JSON.stringify(reason))));
  bot.on('error', (e) => log('Lỗi: ' + e.message));
  bot.on('end', (reason) => { log('Ngắt kết nối: ' + reason); setTimeout(() => process.exit(0), 200); });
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
  await bot.lookAt(pos.offset(0.5, 0.5, 0.5), true);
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
  if (!list.length) { sellTimer = setTimeout(() => sellCycle(run), 15000); return; }
  for (const pos of list) {
    if (!alive()) return;
    countUntil = Date.now() + 60000;
    try {
      await sellOne(pos);
      stats.sold++;
    } catch (e) {
      stats.failed++;
      log(`Bỏ qua spawner ${pos.x},${pos.y},${pos.z}: ${e.message}`);
    }
    countUntil = Date.now() + 5000;
    send({ type: 'stats', stats });
    await sleep(300);
  }
  if (!alive()) return;
  stats.cycles++;
  send({ type: 'stats', stats });
  const minutes = Math.max(1, Number(account.minutes) || 10);
  log(`Xong lượt, chạy lại sau ${minutes} phút`);
  sellTimer = setTimeout(() => sellCycle(run), minutes * 60000);
}

function setSell(on) {
  if (on && !bot?.entity) return log('Chưa vào server');
  if (on === selling) return;
  selling = on;
  sellRun++;
  clearTimeout(sellTimer);
  send({ type: 'selling', on });
  if (!on) { bot.pathfinder.setGoal(null); return log('Đã tắt AutoSellSpawner'); }
  try { earnRegex = new RegExp(account.regex, 'i'); } catch { earnRegex = null; log('Regex tiền bị sai, không đếm tiền'); }
  Object.assign(stats, { earned: 0, sold: 0, failed: 0, cycles: 0, since: Date.now() });
  const moves = new Movements(bot);
  moves.canDig = false;
  moves.allow1by1towers = false;
  moves.scafoldingBlocks = [];
  bot.pathfinder.setMovements(moves);
  log('Đã bật AutoSellSpawner');
  sellCycle(sellRun).catch((e) => { log('Lỗi sell: ' + e.message); setSell(false); });
}

// Lightweight first-person view: voxel raycast with face shading and block edges.
const VIEW_W = 128, VIEW_H = 72;
const PALETTE = [[/water/, 0x3f76e4], [/lava/, 0xe8690b], [/spawner/, 0xc23bd6], [/grass_block|leaves|moss/, 0x5a9e3c], [/dirt|mud|farmland/, 0x86603f],
  [/log|wood|plank|chest|fence|door/, 0xa5793f], [/sand/, 0xdbcf8e], [/glass|ice|snow/, 0xcfe8f0], [/deepslate|obsidian|bedrock/, 0x55555e],
  [/stone|cobble|andesite|ore|brick/, 0x8a8a8a]];
const colorOf = (name) => (PALETTE.find(([re]) => re.test(name)) || [0, 0xb0a090])[1];
const FACE_SHADE = [0.55, 1, 0.8, 0.8, 0.68, 0.68]; // down, up, north, south, west, east

function frame() {
  if (!bot?.entity) return;
  const eye = bot.entity.position.offset(0, 1.62, 0);
  const { yaw, pitch } = bot.entity;
  const forward = new Vec3(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
  const right = new Vec3(Math.cos(yaw), 0, -Math.sin(yaw));
  const up = new Vec3(Math.sin(yaw) * Math.sin(pitch), Math.cos(pitch), Math.cos(yaw) * Math.sin(pitch));
  const pixels = new Uint8Array(VIEW_W * VIEW_H * 3);
  for (let y = 0; y < VIEW_H; y++) {
    const v = (0.5 - (y + 0.5) / VIEW_H) * 1.12;
    for (let x = 0; x < VIEW_W; x++) {
      const h = ((x + 0.5) / VIEW_W - 0.5) * 2;
      const dir = forward.plus(right.scaled(h)).plus(up.scaled(v)).normalize();
      const hit = bot.world.raycast(eye, dir, 32);
      let rgb = [135, 181, 232];
      if (hit) {
        const i = hit.intersect;
        const edges = [i.x, i.y, i.z].filter((n) => Math.abs(n - Math.round(n)) < 0.04).length;
        const shade = (FACE_SHADE[hit.face] ?? 0.8) * Math.max(0.45, 1 - i.distanceTo(eye) / 45) * (edges > 1 ? 0.6 : 1);
        const c = colorOf(hit.name);
        rgb = [(c >> 16) & 255, (c >> 8) & 255, c & 255].map((n) => n * shade);
      }
      pixels.set(rgb, (y * VIEW_W + x) * 3);
    }
  }
  send({ type: 'frame', w: VIEW_W, h: VIEW_H, pixels });
}

port.on('message', ({ data }) => {
  if (data.type === 'start') return start(data.account);
  if (data.type === 'quit') { selling = false; return bot?.quit(); }
  if (data.type === 'chat') return bot?.entity && bot.chat(data.text);
  if (data.type === 'sell') return setSell(data.on);
  if (data.type === 'view') {
    clearInterval(viewTimer);
    if (data.on) {
      const draw = () => { try { frame(); } catch (e) { clearInterval(viewTimer); log('Lỗi góc nhìn: ' + e.message); } };
      draw();
      viewTimer = setInterval(draw, 800);
    }
  }
});

process.on('uncaughtException', (e) => { log('Lỗi nghiêm trọng: ' + e.message); setTimeout(() => process.exit(1), 200); });
