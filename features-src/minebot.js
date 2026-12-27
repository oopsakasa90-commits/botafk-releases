'use strict';
// Automine (làm lại):
//  1) /spawn rồi đợi N giây (mặc định 10)
//  2) đi qua các tọa độ chỉ định (một lượt mỗi lần kích hoạt)
//  3) đào mọi block trong vùng hình hộp (2 tọa độ đối góc), từ lớp trên xuống
//  4) túi đầy: tới dân làng gần nhất, chuột phải, trade hết những gì trade được
//  5) rồi /pv 1: cất toàn bộ item, chỉ giữ lại mọi loại kiếm và cúp
const { pathfinder, Movements, goals } = require('mineflayer-pathfinder');
const { Vec3 } = require('vec3');

const PICK_RANK = ['netherite_pickaxe', 'diamond_pickaxe', 'iron_pickaxe', 'stone_pickaxe', 'golden_pickaxe', 'wooden_pickaxe'];
const KEEP_RE = /_(sword|pickaxe)$/;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clampN = (v, a, b, d) => { v = Number(v); return Number.isFinite(v) ? Math.max(a, Math.min(b, v)) : d; };

function createMinebot({ log, send }) {
  const KEEP = { test: (n) => KEEP_RE.test(n || '') || cfg.antiDrop.includes(String(n || '').toLowerCase()) };
  const cfg = {
    waypoints: [],            // [{x,y,z,sec}]
    box: null,                // {x1,y1,z1,x2,y2,z2}
    blocks: [],               // lọc theo tên block (rỗng = mọi block đào được)
    spawnWait: 10,
    startOn: true, startCmds: [{ cmd: '/spawn', wait: 10 }], // lệnh chạy trước khi đào (/spawn, /home...), tắt/đổi tùy ý
    autoTool: true,
    repair: { on: true, pct: 5, cmd: '/fix hand', cd: 30 },
    trade: true, tradeRadius: 48,
    pv: true, pvNum: 1,
    antiDrop: ['blaze_rod'],  // whitelist anti drop 100%: không bao giờ cất/vứt
    mode: 'area',             // 'area' = đào vùng hộp (như cũ) | 'nuker' = đào quanh bot
    nuker: { shape: 'cube', mode: 'all', up: 1, down: 0, left: 0, right: 0, forward: 6, back: 2, wallsRange: 6, delay: 0, maxPerTick: 1, sort: 'closest', onlySuitable: false, rotate: true, listMode: 'whitelist', list: [] },
  };
  let bot = null, on = false, runId = 0;
  let unlocked = new Set();
  let layerY = null, mined = 0, lastDeath = 0;
  const bad = new Map();      // khóa block -> hết hạn blacklist
  const keyOf = (p) => p.x + ',' + p.y + ',' + p.z;
  const ready = () => !!bot && !!bot.entity;
  const alive = (id) => on && runId === id && ready();

  async function sleepC(id, ms) { const end = Date.now() + ms; while (Date.now() < end) { if (!alive(id)) return false; await sleep(Math.min(200, end - Date.now())); } return alive(id); }
  function setupMovements() {
    try {
      if (!bot.pathfinder) bot.loadPlugin(pathfinder);
      const mv = new Movements(bot);
      mv.canDig = false; mv.allowSprinting = true; mv.allowParkour = true;
      bot.pathfinder.setMovements(mv);
    } catch (e) { log('[automine] Không bật được pathfinder: ' + e.message); }
  }
  const stopMoving = () => { try { bot.pathfinder && bot.pathfinder.setGoal(null); } catch (_) {} };
  const hdist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

  // đi tới tọa độ (hoặc entity) với thời hạn; trả true nếu tới nơi
  async function goTo(id, x, y, z, near, timeout) {
    if (!bot.pathfinder) setupMovements();
    try { bot.pathfinder.setGoal(new goals.GoalNear(x, y, z, near), false); } catch (_) { return false; }
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (!alive(id)) return false;
      const p = bot.entity.position;
      if (Math.hypot(p.x - x, p.z - z) <= near + 0.8 && Math.abs(p.y - y) <= 4) { stopMoving(); return true; }
      await sleep(250);
    }
    stopMoving();
    return false;
  }

  // ---------- đào ----------
  function bounds() {
    const b = cfg.box; if (!b) return null;
    return { x0: Math.min(b.x1, b.x2), x1: Math.max(b.x1, b.x2), y0: Math.min(b.y1, b.y2), y1: Math.max(b.y1, b.y2), z0: Math.min(b.z1, b.z2), z1: Math.max(b.z1, b.z2) };
  }
  function diggable(b) {
    if (!b || b.type === 0 || !b.diggable) return false;
    const n = b.name || '';
    if (n === 'air' || n === 'bedrock' || n === 'barrier' || /water|lava/.test(n)) return false;
    if (cfg.blocks.length && !cfg.blocks.some((f) => n.includes(f))) return false;
    return true;
  }
  // chọn block gần nhất ở lớp cao nhất còn block để đào
  function nextBlock() {
    const B = bounds(); if (!B) return null;
    if (layerY == null || layerY > B.y1) layerY = B.y1;
    const me = bot.entity.position, now = Date.now();
    for (; layerY >= B.y0; layerY--) {
      let best = null, bd = Infinity;
      for (let x = B.x0; x <= B.x1; x++) for (let z = B.z0; z <= B.z1; z++) {
        const p = new Vec3(x, layerY, z);
        const exp = bad.get(keyOf(p)); if (exp && exp > now) continue;
        const b = bot.blockAt(p);
        if (!diggable(b)) continue;
        const d = Math.hypot(x + 0.5 - me.x, z + 0.5 - me.z);
        if (d < bd) { bd = d; best = b; }
      }
      if (best) return best;
    }
    return null;
  }
  let lastRepair = 0;
  function durLeft(it) {
    try {
      const mx = bot.registry.items[it.type].maxDurability; if (!mx) return null;
      const used = it.durabilityUsed != null ? it.durabilityUsed : (it.nbt && it.nbt.value && it.nbt.value.Damage ? it.nbt.value.Damage.value : 0);
      return { left: mx - used, max: mx };
    } catch (_) { return null; }
  }
  // chọn công cụ tốt nhất cho block (nhanh nhất theo digTime), cúp sắp hỏng (<=5%) thì /fix hand
  async function equipTool(blk) {
    let best = null;
    if (cfg.autoTool && blk) {
      let bt = Infinity;
      const cands = bot.inventory.items().filter((i) => /_(pickaxe|axe|shovel|hoe|shears|sword)$/.test(i.name));
      for (const it of cands) {
        const d = durLeft(it); if (d && d.left <= 1) continue;
        let t = Infinity; try { t = blk.digTime(it.type, false, false, false, [], {}); } catch (_) {}
        if (t < bt) { bt = t; best = it; }
      }
      let bare = Infinity; try { bare = blk.digTime(null, false, false, false, [], {}); } catch (_) {}
      if (best && bare <= bt) best = null; // tay không nhanh hơn / bằng
    } else {
      const items = bot.inventory.items().filter((i) => /_pickaxe$/.test(i.name));
      items.sort((a, b) => { const x = PICK_RANK.indexOf(a.name), y = PICK_RANK.indexOf(b.name); return (x < 0 ? 99 : x) - (y < 0 ? 99 : y); });
      best = items[0] || null;
    }
    if (best && !(bot.heldItem && bot.heldItem.type === best.type && bot.heldItem.name === best.name)) { try { await bot.equip(best, 'hand'); } catch (_) {} }
    const R = cfg.repair, h = bot.heldItem;
    if (R.on && h && Date.now() - lastRepair > R.cd * 1000) {
      const d = durLeft(h);
      if (d && d.left * 100 <= d.max * R.pct) { lastRepair = Date.now(); try { bot.chat(R.cmd); log('Automine: ' + h.name + ' còn ' + d.left + '/' + d.max + ' -> ' + R.cmd); } catch (_) {} await sleep(800); }
    }
  }
  const equipPick = (blk) => equipTool(blk);
  const eyeDist = (b) => b.position.offset(0.5, 0.5, 0.5).distanceTo(bot.entity.position.offset(0, 1.62, 0));
  async function mineOne(id, blk) {
    const k = keyOf(blk.position);
    if (eyeDist(blk) > 4.4) {
      const p = blk.position;
      try { bot.pathfinder.setGoal(new goals.GoalNear(p.x + 0.5, p.y + 1, p.z + 0.5, 3), false); } catch (_) {}
      const end = Date.now() + 9000;
      while (Date.now() < end && alive(id) && eyeDist(blk) > 4.4) await sleep(200);
      stopMoving();
      if (!alive(id)) return;
      if (eyeDist(blk) > 4.6) { bad.set(k, Date.now() + 60000); return; }
    }
    await equipPick(blk);
    try {
      await Promise.race([bot.dig(blk, true), sleep(12000).then(() => { throw new Error('quá thời gian đào'); })]);
      mined++;
      await pickupNearby(id);
    } catch (e) { bad.set(k, Date.now() + 30000); try { bot.stopDigging(); } catch (_) {} }
  }
  async function pickupNearby(id) {
    await sleep(250);
    if (!alive(id) || bot.inventory.emptySlotCount() === 0) return;
    const me = bot.entity.position;
    let best = null, bd = 6;
    for (const e of Object.values(bot.entities)) {
      if (!e || !e.position || e === bot.entity) continue;
      let it = null; try { it = e.getDroppedItem && e.getDroppedItem(); } catch (_) {}
      if (!it) continue;
      const d = me.distanceTo(e.position); if (d < bd) { bd = d; best = e; }
    }
    if (best) await goTo(id, best.position.x, best.position.y, best.position.z, 0.8, 2500);
  }


  // ---------- Nuker (đào quanh bot, kiểu Meteor) ----------
  const REACH = 4.4; // server từ chối đào xa hơn ~4.5 block
  function facing() {
    const y = bot.entity.yaw, dx = -Math.sin(y), dz = -Math.cos(y);
    return Math.abs(dx) > Math.abs(dz) ? { fx: Math.sign(dx), fz: 0 } : { fx: 0, fz: Math.sign(dz) || 1 };
  }
  const SOLIDLESS = /^(air|cave_air|void_air|water|lava|flowing_water|flowing_lava|grass|tall_grass|seagrass|fire|snow)$/;
  const exposed = (p) => [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]].some((d) => { const n = bot.blockAt(p.offset(d[0], d[1], d[2])); return !n || SOLIDLESS.test(n.name) || n.boundingBox === 'empty'; });
  function nukerOk(b) {
    const N = cfg.nuker;
    if (!b || b.type === 0 || !b.diggable) return false;
    const n = b.name || '';
    if (n === 'air' || n === 'bedrock' || n === 'barrier' || /water|lava/.test(n)) return false;
    if (N.list.length) { const hit = N.list.includes(n); if (N.listMode === 'whitelist' ? !hit : hit) return false; }
    if (N.onlySuitable) { try { const h = bot.heldItem; if (!b.canHarvest(h ? h.type : null)) return false; } catch (_) {} }
    return true;
  }
  function nukerCandidates() {
    const N = cfg.nuker, me = bot.entity.position, bx = Math.floor(me.x), by = Math.floor(me.y), bz = Math.floor(me.z);
    const { fx, fz } = facing(), rx = -fz, rz = fx, eye = me.offset(0, 1.62, 0), now = Date.now(), out = [];
    const seen = new Set();
    const ext = N.shape === 'uniform' ? { f: N.wallsRange, b: N.wallsRange, l: N.wallsRange, r: N.wallsRange, u: N.wallsRange, d: N.wallsRange } : { f: N.forward, b: N.back, l: N.left, r: N.right, u: N.up, d: N.down };
    const rad = Math.max(ext.f, ext.b, ext.l, ext.r, ext.u, ext.d) + 0.5;
    for (let f = -ext.b; f <= ext.f; f++) for (let r = -ext.l; r <= ext.r; r++) for (let u = -ext.d; u <= ext.u; u++) {
      const x = bx + fx * f + rx * r, z = bz + fz * f + rz * r, y = by + u;
      const k = x + ',' + y + ',' + z; if (seen.has(k)) continue; seen.add(k);
      if (N.mode === 'flatten' && y < by) continue;
      if (N.shape === 'sphere' && Math.hypot(f, r, u) > rad) continue;
      const p = new Vec3(x, y, z), exp = bad.get(k); if (exp && exp > now) continue;
      const d = p.offset(0.5, 0.5, 0.5).distanceTo(eye);
      if (d > REACH) continue;
      const blk = bot.blockAt(p); if (!nukerOk(blk)) continue;
      if (d > N.wallsRange && !exposed(p)) continue;
      out.push({ blk, d, y });
    }
    if (N.sort === 'furthest') out.sort((a, b) => b.d - a.d);
    else if (N.sort === 'top') out.sort((a, b) => b.y - a.y || a.d - b.d);
    else out.sort((a, b) => a.d - b.d);
    return out;
  }
  async function nukeOne(id, blk) {
    const k = keyOf(blk.position);
    await equipPick(blk);
    try {
      await Promise.race([bot.dig(blk, true), sleep(12000).then(() => { throw new Error('quá thời gian đào'); })]);
      mined++;
    } catch (e) { bad.set(k, Date.now() + 8000); try { bot.stopDigging(); } catch (_) {} }
  }
  async function nukerLoop(id) {
    log('Automine (Nuker): bắt đầu đào quanh bot');
    while (alive(id)) {
      if (bot.inventory.emptySlotCount() === 0) { await fullRoutine(id); continue; }
      const N = cfg.nuker; let cands;
      try { cands = nukerCandidates(); } catch (e) { cands = []; }
      let n = 0;
      for (const c of cands) {
        if (n >= N.maxPerTick || !alive(id)) break;
        await nukeOne(id, c.blk); n++;
      }
      await sleep(n ? Math.max(0, N.delay) * 50 : 200);
    }
  }

  // ---------- trade dân làng ----------
  function nearestVillager(maxD) {
    let best = null, bd = maxD;
    const me = bot.entity.position;
    for (const e of Object.values(bot.entities)) {
      if (!e || !e.position || e === bot.entity) continue;
      const nm = String(e.name || '').toLowerCase();
      if (nm !== 'villager') continue;
      const d = me.distanceTo(e.position); if (d < bd) { bd = d; best = e; }
    }
    return best;
  }
  async function autoTrade(id) {
    const v = nearestVillager(cfg.tradeRadius);
    if (!v) { log('Automine: không thấy dân làng nào trong ' + cfg.tradeRadius + ' block, bỏ qua trade.'); return; }
    log('Automine: đi tới dân làng gần nhất (' + Math.round(bot.entity.position.distanceTo(v.position)) + ' block)');
    const end = Date.now() + 40000;
    while (Date.now() < end && alive(id) && bot.entity.position.distanceTo(v.position) > 2.8) {
      try { bot.pathfinder.setGoal(new goals.GoalFollow(v, 2), true); } catch (_) {}
      await sleep(300);
    }
    stopMoving();
    if (!alive(id)) return;
    if (bot.entity.position.distanceTo(v.position) > 3.8) { log('Automine: không tới được dân làng, bỏ qua trade.'); return; }
    let vw;
    try { await bot.lookAt(v.position.offset(0, 1.2, 0), true); vw = await Promise.race([bot.openVillager(v), sleep(9000).then(() => { throw new Error('không mở được giao dịch'); })]); }
    catch (e) { log('Automine: lỗi mở dân làng: ' + e.message); return; }
    let traded = 0;
    try {
      for (let round = 0; round < 8 && alive(id); round++) {
        let did = false;
        const trades = vw.trades || [];
        for (let i = 0; i < trades.length; i++) {
          const t = trades[i];
          if (!t || t.tradeDisabled) continue;
          const remain = t.maximumNbTradeUses - t.nbTradeUses; if (remain <= 0) continue;
          if (KEEP.test(t.inputItem1.name || '') || (t.hasItem2 && KEEP.test(t.inputItem2.name || ''))) continue; // không bán kiếm/cúp
          const price = t.realPrice || t.inputItem1.count || 1;
          let n = Math.min(remain, Math.floor(vw.count(t.inputItem1.type, t.inputItem1.metadata) / price));
          if (t.hasItem2) n = Math.min(n, Math.floor(vw.count(t.inputItem2.type, t.inputItem2.metadata) / (t.inputItem2.count || 1)));
          if (n <= 0) continue;
          try { await vw.trade(i, n); traded += n; did = true; } catch (e) { log('Automine: trade #' + (i + 1) + ' lỗi: ' + e.message); }
        }
        if (!did) break;
      }
    } finally { try { vw.close(); } catch (_) {} }
    log('Automine: đã trade ' + traded + ' lần.');
  }

  // ---------- cất đồ vào /pv ----------
  function onceWindow(ms) {
    return new Promise((res) => {
      const to = setTimeout(() => { bot.removeListener('windowOpen', f); res(null); }, ms);
      const f = (w) => { clearTimeout(to); res(w); };
      bot.once('windowOpen', f);
    });
  }
  async function storePv(id) {
    const cmd = '/pv ' + cfg.pvNum;
    log('Automine: ' + cmd + ' - cất đồ (giữ lại kiếm và cúp)');
    const wp = onceWindow(7000);
    try { bot.chat(cmd); } catch (_) {}
    const w = await wp;
    if (!w) { log('Automine: không mở được ' + cmd + '.'); return false; }
    await sleep(600);
    let moved = 0;
    for (let slot = w.inventoryStart; slot < w.inventoryEnd && alive(id); slot++) {
      const it = w.slots[slot];
      if (!it || KEEP.test(it.name)) continue;
      try { await bot.clickWindow(slot, 0, 1); moved++; } catch (_) {}
      await sleep(60);
    }
    await sleep(300);
    let left = 0;
    for (let slot = w.inventoryStart; slot < w.inventoryEnd; slot++) { const it = w.slots[slot]; if (it && !KEEP.test(it.name)) left++; }
    try { bot.closeWindow(w); } catch (_) {}
    log('Automine: đã cất ' + moved + ' stack vào ' + cmd + (left ? ', còn ' + left + ' stack chưa cất được (kho đầy?)' : '') + '.');
    return left === 0;
  }
  async function fullRoutine(id) {
    log('Automine: túi đầy');
    stopMoving();
    if (cfg.trade) { try { await autoTrade(id); } catch (e) { log('Automine: lỗi trade: ' + e.message); } }
    if (!alive(id)) return;
    if (cfg.pv) { try { await storePv(id); } catch (e) { log('Automine: lỗi /pv: ' + e.message); } }
    if (!alive(id)) return;
    if (bot.inventory.emptySlotCount() === 0) { log('Automine: túi vẫn đầy, đợi 20 giây rồi thử lại.'); await sleepC(id, 20000); }
  }

  // ---------- chuỗi chính ----------
  async function run(id) {
    try {
      await sleep(1500);
      if (!alive(id)) return;
      layerY = null; bad.clear();
      if (cfg.startOn) {
        for (const c of cfg.startCmds) {
          if (!alive(id)) return;
          log('Automine: ' + c.cmd + ', đợi ' + c.wait + ' giây');
          try { bot.chat(c.cmd); } catch (_) {}
          if (!(await sleepC(id, c.wait * 1000))) return;
        }
      }
      setupMovements();
      for (let i = 0; i < cfg.waypoints.length && alive(id); i++) {
        const P = cfg.waypoints[i];
        log('Automine: đi tới tọa độ #' + (i + 1) + ' (' + P.x + ', ' + P.y + ', ' + P.z + ')');
        const ok = await goTo(id, P.x, P.y, P.z, 1.5, 60000);
        if (!alive(id)) return;
        if (!ok) log('Automine: chưa tới được tọa độ #' + (i + 1) + ', đi tiếp.');
        if (P.sec > 0) { if (!(await sleepC(id, P.sec * 1000))) return; }
      }
      if (cfg.mode === 'nuker') { await nukerLoop(id); return; }
      if (!bounds()) { log('Automine: chưa chọn vùng đào (2 tọa độ đối góc). Dừng.'); setOn(false); return; }
      log('Automine: bắt đầu đào vùng');
      while (alive(id)) {
        if (bot.inventory.emptySlotCount() === 0) { await fullRoutine(id); continue; }
        const blk = nextBlock();
        if (!blk) { log('Automine: đã đào hết vùng (' + mined + ' block).'); setOn(false); return; }
        await mineOne(id, blk);
        await sleep(20);
      }
    } catch (e) { log('Automine: lỗi ' + e.message); }
  }

  async function onDeath() {
    if (!on || !bot) return;
    const now = Date.now(); if (now - lastDeath < 10000) return; lastDeath = now;
    const my = ++runId; stopMoving();
    log('Automine: bot đã chết, hồi sinh rồi làm lại từ /spawn.');
    const b = bot;
    await new Promise((res) => { const to = setTimeout(res, 10000); b.once('spawn', () => { clearTimeout(to); res(); }); try { if (b.health > 0) { clearTimeout(to); res(); } } catch (_) {} });
    log('Automine: đã hồi sinh, đứng yên 30s rồi mới làm lại.');
    await new Promise((res) => setTimeout(res, 30000));
    if (on && runId === my && ready()) run(my);
  }
  function attach(b) {
    bot = b;
    let joined = false;
    b.on('death', () => { if (bot === b) onDeath(); });
    b.on('spawn', () => { if (bot !== b || joined) return; joined = true; if (on) run(++runId); });
    b.once('end', () => { if (bot === b) runId++; });
  }

  function setOn(v) {
    if (v === on) { log('Automine đang ' + (on ? 'BẬT' : 'TẮT') + '.'); return; }
    if (v) {
      if (!unlocked.has('automine')) { log('Automine cần key kích hoạt. Nhập key ở cột bên trái (dưới cùng).'); return; }
      on = true; mined = 0; log('Automine: BẬT');
      if (ready()) run(++runId); else log('Automine: bot chưa vào server, sẽ tự chạy khi vào.');
    } else {
      on = false; runId++;
      try { if (ready()) { stopMoving(); bot.stopDigging(); } } catch (_) {}
      log('Automine: TẮT (đã đào ' + mined + ' block)');
    }
  }
  const num3 = (p) => ({ x: Math.round(Number(p.x)), y: Math.round(Number(p.y)), z: Math.round(Number(p.z)) });
  function applySettings(o) {
    if (!o || typeof o !== 'object') return 'Cài đặt không hợp lệ.';
    if (Array.isArray(o.waypoints)) cfg.waypoints = o.waypoints.map((p) => Object.assign(num3(p), { sec: Math.round(clampN(p.sec, 0, 3600, 0)) })).filter((p) => Number.isFinite(p.x + p.y + p.z)).slice(0, 50);
    if (o.box === null) cfg.box = null;
    else if (o.box && typeof o.box === 'object') {
      const b = { x1: Math.round(+o.box.x1), y1: Math.round(+o.box.y1), z1: Math.round(+o.box.z1), x2: Math.round(+o.box.x2), y2: Math.round(+o.box.y2), z2: Math.round(+o.box.z2) };
      if (Object.values(b).every(Number.isFinite)) {
        const vol = (Math.abs(b.x1 - b.x2) + 1) * (Math.abs(b.y1 - b.y2) + 1) * (Math.abs(b.z1 - b.z2) + 1);
        if (Math.abs(b.x1 - b.x2) + 1 > 64 || Math.abs(b.z1 - b.z2) + 1 > 64 || vol > 300000) return 'Vùng đào quá lớn (tối đa 64 x 64 block mỗi lớp, 300000 block).';
        cfg.box = b;
      }
    }
    if (Array.isArray(o.blocks)) cfg.blocks = o.blocks.map((s) => String(s).toLowerCase().replace(/^minecraft:/, '').replace(/\s+/g, '_').trim()).filter(Boolean).slice(0, 50);
    if (o.spawnWait != null) { cfg.spawnWait = clampN(o.spawnWait, 0, 120, 10); if (cfg.startCmds[0] && /^\/spawn$/i.test(cfg.startCmds[0].cmd)) cfg.startCmds[0].wait = cfg.spawnWait; }
    if (o.startOn != null) cfg.startOn = !!o.startOn;
    if (Array.isArray(o.startCmds)) cfg.startCmds = o.startCmds.map((c) => ({ cmd: String((c && c.cmd) || '').trim().slice(0, 60), wait: clampN(c && c.wait, 0, 120, 5) })).filter((c) => c.cmd).map((c) => ({ cmd: c.cmd.startsWith('/') ? c.cmd : '/' + c.cmd, wait: c.wait })).slice(0, 8);
    if (o.autoTool != null) cfg.autoTool = !!o.autoTool;
    if (o.repair && typeof o.repair === 'object') {
      const r = o.repair, R = cfg.repair;
      if (r.on != null) R.on = !!r.on;
      if (r.pct != null) R.pct = Math.round(clampN(r.pct, 1, 90, 5));
      if (r.cd != null) R.cd = Math.round(clampN(r.cd, 3, 600, 30));
      if (typeof r.cmd === 'string' && r.cmd.trim()) R.cmd = (r.cmd.trim().startsWith('/') ? r.cmd.trim() : '/' + r.cmd.trim()).slice(0, 60);
    }
    if (o.trade != null) cfg.trade = !!o.trade;
    if (o.tradeRadius != null) cfg.tradeRadius = clampN(o.tradeRadius, 4, 100, 48);
    if (o.pv != null) cfg.pv = !!o.pv;
    if (Array.isArray(o.antiDrop)) cfg.antiDrop = o.antiDrop.map((s) => String(s).toLowerCase().replace(/^minecraft:/, '').replace(/\s+/g, '_').trim()).filter(Boolean).slice(0, 100);
    if (o.pvNum != null) cfg.pvNum = Math.round(clampN(o.pvNum, 1, 99, 1));
    if (o.mode === 'area' || o.mode === 'nuker') cfg.mode = o.mode;
    if (o.nuker && typeof o.nuker === 'object') {
      const N = cfg.nuker, q = o.nuker, pick = (v, arr, d) => (arr.includes(v) ? v : d);
      N.shape = pick(q.shape, ['cube', 'sphere', 'uniform'], N.shape); N.mode = pick(q.mode, ['all', 'flatten'], N.mode);
      N.sort = pick(q.sort, ['closest', 'furthest', 'top'], N.sort); N.listMode = pick(q.listMode, ['whitelist', 'blacklist'], N.listMode);
      for (const k of ['up', 'down', 'left', 'right', 'forward', 'back']) if (q[k] != null) N[k] = Math.round(clampN(q[k], 0, 6, N[k]));
      if (q.wallsRange != null) N.wallsRange = clampN(q.wallsRange, 0, 6, 6);
      if (q.delay != null) N.delay = Math.round(clampN(q.delay, 0, 40, 0));
      if (q.maxPerTick != null) N.maxPerTick = Math.round(clampN(q.maxPerTick, 1, 10, 1));
      if (q.onlySuitable != null) N.onlySuitable = !!q.onlySuitable;
      if (q.rotate != null) N.rotate = !!q.rotate;
      if (Array.isArray(q.list)) N.list = q.list.map((x) => String(x).toLowerCase().replace(/^minecraft:/, '').replace(/\s+/g, '_').trim()).filter(Boolean).slice(0, 200);
    }
    layerY = null; bad.clear();
    const B = bounds();
    return 'Automine: đã cập nhật. Chế độ: ' + (cfg.mode === 'nuker' ? 'Nuker' : 'Vùng đào') + ' | ' + cfg.waypoints.length + ' tọa độ | vùng đào: ' + (B ? (B.x1 - B.x0 + 1) + 'x' + (B.y1 - B.y0 + 1) + 'x' + (B.z1 - B.z0 + 1) + ' block' : 'chưa chọn') + ' | lọc block: ' + (cfg.blocks.length ? cfg.blocks.join(',') : 'tất cả') + ' | trade: ' + (cfg.trade ? 'có' : 'không') + ' | /pv ' + cfg.pvNum + ': ' + (cfg.pv ? 'có' : 'không');
  }
  function command(line) {
    const m = String(line).trim().match(/^!(\S+)\s*([\s\S]*)$/); if (!m) return;
    const rest = m[2].trim(), parts = rest.split(/\s+/).filter(Boolean), sub = (parts[0] || 'toggle').toLowerCase();
    if (sub === 'toggle') return setOn(!on);
    if (sub === 'on') return setOn(true);
    if (sub === 'off') return setOn(false);
    if (sub === 'status') return log('Automine: ' + (on ? 'BẬT' : 'TẮT') + ' | đã đào ' + mined + ' block | ' + cfg.waypoints.length + ' tọa độ | vùng: ' + (cfg.box ? 'có' : 'chưa chọn'));
    if (sub === 'pos') { if (!ready()) return log('Automine: bot chưa vào server.'); const p = bot.entity.position; return log('Automine: [pos] ' + Math.floor(p.x) + ' ' + Math.floor(p.y) + ' ' + Math.floor(p.z)); }
    if (sub === 'set') { try { return log(applySettings(JSON.parse(rest.replace(/^set\s+/i, '')))); } catch (e) { return log('Automine: cài đặt lỗi (' + e.message + ')'); } }
    log('Cú pháp: !automine [on|off|toggle|status|pos|set <json>] (cài đặt: chuột phải vào Automine)');
  }
  function setUnlocked(list) { try { unlocked = new Set(Array.isArray(list) ? list : []); } catch (_) {} }
  return { attach, command, setUnlocked, isOn: () => on };
}
module.exports = { createMinebot };
