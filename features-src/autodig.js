// Auto Mine (runner process): forward digging, dig time, leader auto send.
'use strict';
(function () {
  const DIRS = { east: -Math.PI / 2, west: Math.PI / 2, south: Math.PI, north: 0 }; // cycle order E>W>S>N
  const DIR_LABEL = { east: 'Đông', west: 'Tây', south: 'Nam', north: 'Bắc' };
  const LOOKS = { up: Math.PI / 4, down: -Math.PI / 4, level: 0 };
  const LOOK_LABEL = { up: 'Nhìn lên', down: 'Nhìn xuống', level: 'Nhìn ngang' };
  const DEFAULTS = { dir: 'east', look: 'up', home: '/home', leader: '', auto: false, reach: 4.5, mode: 'area', side: false, left: 2, right: 2, layers: 5, white: [] };
  const REACHES = [4.5, 5, 5.5, 6]; // above 4.5 only as far as the server really accepts

    const PICKS = ['netherite', 'diamond', 'iron', 'stone', 'golden', 'wooden'].map((m) => m + '_pickaxe');
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const FACES = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];

    // Leader send: "/kho send <leader> all" on every join and every 6 hours
    module.exports.createAutoSend = function ({ log }) {
      let bot = null, joined = false, leader = '', auto = false;
      const fire = () => {
        if (!joined || !auto || !leader) return;
        try { bot.chat('/kho send ' + leader + ' all'); log('Auto send -> ' + leader); } catch (e) { log('Auto send lỗi: ' + e.message); }
      };
      return {
        attach(b) { bot = b; joined = false; },
        join(b) {
          if (b !== bot || joined) return;
          joined = true;
          fire();
          const timer = setInterval(fire, 6 * 3600 * 1000);
          b.once('end', () => { clearInterval(timer); joined = false; });
        },
        command(line) {
          let o;
          try { o = JSON.parse(line.replace(/^!autosend\s*/i, '')); } catch (_) { return; }
          const name = /^[A-Za-z0-9_.]{1,32}$/.test(o.leader || '') ? o.leader : '';
          const changed = name !== leader || !!o.auto !== auto;
          leader = name; auto = !!o.auto;
          if (changed) fire();
        }
      };
    };

    // mineflayer 1.20.5+: item.enchants is the raw component object, so dig() crashes with
    // "enchantments is not iterable" on any enchanted pickaxe/helmet. Compute the dig time ourselves.
    function enchantsOf(bot, item) {
      let e = item && item.enchants;
      if (e && !Array.isArray(e)) e = e.enchantments;
      return (e || []).map((x) => (x.name ? x : { name: (bot.registry.enchantments[x.id] || {}).name, lvl: x.level }));
    }
    function rawDigTime(bot, block) {
      const held = bot.heldItem;
      const helmet = bot.inventory.slots[bot.getEquipmentDestSlot('head')];
      const eye = bot.blockAt(bot.entity.position.offset(0, bot.entity.eyeHeight, 0));
      // minecraft-data 1.21.x files tier-locked blocks (lapis/iron/diamond blocks, ores, obsidian...) under
      // "incorrect_for_*_tool", which lists no tool speeds: a pickaxe would be timed like a bare hand.
      let target = block;
      if (held && /_pickaxe$/.test(held.name) && /^incorrect_for_/.test(block.material || '')) {
        target = Object.create(block);
        target.material = 'mineable/pickaxe';
      }
      return target.digTime(held ? held.type : null, bot.game.gameMode === 'creative',
        !!eye && /water/.test(eye.name), !bot.entity.onGround,
        enchantsOf(bot, held).concat(enchantsOf(bot, helmet)), bot.entity.effects);
    }
    function fixDigTime(bot) {
      if (bot.digTimeFixed) return;
      bot.digTimeFixed = true;
      bot.digTime = (block) => {
        const t = rawDigTime(bot, block);
        return t ? t + 50 : 0; // small margin so the server never sees a too-fast finish
      };
    }
    module.exports.fixDigTime = fixDigTime;

    module.exports.createAutoDig = function ({ log, send, busy }) {
      let bot = null, on = false, run = 0, cfg = Object.assign({}, DEFAULTS);
      const report = () => send({ type: 'fx', kind: 'autodig', on });
      const alive = (id) => on && id === run && bot && bot.entity;

      // best = material tier first, then Efficiency, then other enchant levels
      const score = (i) => {
        const tier = i ? PICKS.indexOf(i.name) : -1;
        if (tier < 0) return -1;
        return (PICKS.length - tier) * 1000 + enchantsOf(bot, i).reduce((n, e) => n + e.lvl * (e.name === 'efficiency' ? 10 : 1), 0);
      };
      async function equip() {
        const best = bot.inventory.items().filter((i) => score(i) >= 0).sort((a, b) => score(b) - score(a))[0];
        if (score(bot.heldItem) >= 0 && (!best || score(bot.heldItem) >= score(best))) return;
        if (!best) { log('Auto Mine: không có cúp trong túi.'); return set(false); }
        await bot.equip(best, 'hand');
      }
      // Block under the crosshair, within reach. Not bot.blockAtCursor(): it returns null
      // when pitch or yaw is exactly 0 (level look / north) and casts from the top of the head.
      function crosshair(skip, reach) {
        const { position, yaw, pitch, eyeHeight } = bot.entity;
        const c = Math.cos(pitch);
        const dir = position.offset(-Math.sin(yaw) * c, Math.sin(pitch), -Math.cos(yaw) * c).minus(position);
        const origin = position.offset(0, eyeHeight || 1.62, 0);
        if (!skip || !skip.size) return bot.world.raycast(origin, dir, reach);
        return bot.world.raycast(origin, dir, reach, (blk, iter) => {
          if (skip.has(blk.position.x + ',' + blk.position.y + ',' + blk.position.z)) return false;
          const hit = iter.intersect(blk.shapes, blk.position);
          if (!hit) return false;
          blk.face = hit.face; blk.intersect = hit.pos;
          return true;
        });
      }
      // Area mode: the strip in front of the bot, from hip height up (cfg.layers), optionally left/right.
      // Returns the nearest visible block that is on the whitelist (empty list = any block).
      const AHEAD = { east: [1, 0], west: [-1, 0], south: [0, 1], north: [0, -1] };
      const eyePos = () => bot.entity.position.offset(0, bot.entity.eyeHeight || 1.62, 0);
      function areaTarget(skip, reach) {
        const [fx, fz] = AHEAD[cfg.dir], rx = -fz, rz = fx; // right-hand side of the facing direction
        const feet = bot.entity.position.floored(), eye = eyePos(), white = new Set(cfg.white);
        const left = cfg.side ? cfg.left : 0, right = cfg.side ? cfg.right : 0;
        const list = [];
        for (let d = 1; d <= Math.ceil(reach); d++) {
          for (let s = -left; s <= right; s++) {
            for (let h = 1; h <= cfg.layers; h++) {
              const p = feet.offset(fx * d + rx * s, h, fz * d + rz * s);
              const c = p.offset(0.5, 0.5, 0.5);
              const near = Math.hypot(...['x', 'y', 'z'].map((k) => Math.max(p[k] - eye[k], 0, eye[k] - p[k] - 1)));
              if (near > reach || (skip.size && skip.has(p.x + ',' + p.y + ',' + p.z))) continue;
              list.push({ p, c, far: c.distanceTo(eye) });
            }
          }
        }
        list.sort((a, b) => a.far - b.far);
        for (const { p, c } of list) {
          const blk = bot.blockAt(p);
          if (isAir(blk) || !blk.diggable || !blk.shapes.length || (white.size && !white.has(blk.name))) continue;
          // only what the eye can really see: the ray to its centre must hit it first
          const dir = c.minus(eye), hit = bot.world.raycast(eye, dir.scaled(1 / dir.norm()), dir.norm() + 0.5);
          if (!hit || !hit.position.equals(blk.position) || hit.intersect.distanceTo(eye) > reach) continue;
          blk.face = hit.face; blk.intersect = hit.intersect;
          return blk;
        }
        return null;
      }
      const aimAt = (p) => {
        const d = p.offset(0.5, 0.5, 0.5).minus(eyePos());
        return bot.look(Math.atan2(-d.x, -d.z), Math.atan2(d.y, Math.hypot(d.x, d.z)), true);
      };
      // block names around the bot, for the whitelist panel
      function blocks() {
        if (!bot || !bot.entity) return;
        const names = new Set(), feet = bot.entity.position.floored();
        for (let x = -7; x <= 7; x++) for (let y = -1; y <= 6; y++) for (let z = -7; z <= 7; z++) {
          const b = bot.blockAt(feet.offset(x, y, z));
          if (!isAir(b) && b.diggable && b.shapes.length) names.add(b.name);
        }
        send({ type: 'fx', kind: 'blocks', list: [...names].sort() });
      }
      let lastNote = '';
      const note = (m) => { if (m !== lastNote) { lastNote = m; log('Auto Mine: ' + m); } };
      const isAir = (b) => !b || /(^|_)air$/.test(b.name);
      // Cell straight ahead of the crosshair, used when the client world shows nothing there (stale world,
      // block not synced yet...): dig it anyway, the server decides what is really there.
      const faceOf = (d) => { const x = Math.abs(d.x), y = Math.abs(d.y), zz = Math.abs(d.z); if (y >= x && y >= zz) return d.y > 0 ? 0 : 1; if (x >= zz) return d.x > 0 ? 4 : 5; return d.z > 0 ? 2 : 3; };
      function blindTarget() {
        const { position, yaw, pitch, eyeHeight } = bot.entity, c = Math.cos(pitch);
        const d = { x: -Math.sin(yaw) * c, y: Math.sin(pitch), z: -Math.cos(yaw) * c };
        return { position: position.offset(0, eyeHeight || 1.62, 0).offset(d.x, d.y, d.z).floored(), face: faceOf(d), blind: true };
      }
      // Hold the left button, tick by tick (physicsTick), and never depend on what the client thinks is ahead:
      //  - START once, keep swinging (~every 4 ticks), STOP when the progress is full, START the next one.
      //  - the target is LOCKED from START to STOP: water pushing the bot or the crosshair flickering between two
      //    blocks never cancels a dig (no ABORT spam).
      //  - the client world is never edited (no phantom air). If it shows nothing ahead the cell is dug blind.
      //  - the hold time never adapts to server replies: regenerating blocks look like refusals and slowed
      //    the bot down to seconds per block.
      async function loop(id) {
        lastNote = '';
        fixDigTime(bot);
        const b = bot;
        let cur = null;
        const pkt = (status, pos, face) => { const seq = status === 1 ? 0 : b._nextSequence(); b._client.write('block_dig', { status, location: pos, face, sequence: seq }); return seq; };
        try {
          b.chat(cfg.home);
          await sleep(3000); // wait for the teleport
          if (!alive(id)) return;
          let tick = 0, lastSwing = -99, idle = 0, working = false;
          let lastN = 0, blindN = 0;
          const gone = new Map(); // just broken: not targeted again until the server answers (bounded, never permanent)
          // blocks beyond 4.5: the server may refuse them, so each one must turn to air; 3 misses in a row = back to 4.5
          const farWait = new Map();
          let farFails = 0, farOff = false;
          const watchFar = (p) => { const k = p.x + ',' + p.y + ',' + p.z; if (!farWait.has(k)) farWait.set(k, tick + hold() + 20); }; // keep the first deadline
          const key = (p) => p.x + ',' + p.y + ',' + p.z;
          const swing = () => { lastSwing = tick; b.swingArm(); };
          const hold = () => Math.max(4, Math.ceil(((b.player && b.player.ping) || 0) / 50) * 2 + 2);
          const onUpdate = (_o, n) => {
            if (!n) return;
            if (!isAir(n)) gone.delete(key(n.position)); // block (re)appeared: dig it right away
            else if (farWait.delete(key(n.position))) farFails = 0;
          };
          await new Promise((resolve) => {
            const done = () => { b.removeListener('physicsTick', onTick); b.removeListener('blockUpdate', onUpdate); b.removeListener('end', done); resolve(); };
            const onTick = async () => {
              const T = ++tick;
              if (!alive(id)) return done();
              if (working) return; // previous tick still awaiting (look / equip)
              working = true;
              try {
                for (const [k, exp] of gone) if (exp <= T) gone.delete(k);
                const yaw = DIRS[cfg.dir], pitch = LOOKS[cfg.look];
                const area = cfg.mode === 'area';
                if (!area && (Math.abs(b.entity.yaw - yaw) > 0.01 || Math.abs(b.entity.pitch - pitch) > 0.01)) await b.look(yaw, pitch, true);
                if (!alive(id)) return;
                for (const [k, exp] of farWait) {
                  if (exp > T) continue;
                  farWait.delete(k);
                  gone.set(k, T + 100);
                  if (!farOff && ++farFails >= 3) { farOff = true; note('server không nhận block xa -> về tầm 4.5'); }
                }
                const within = farOff ? 4.5 : cfg.reach;
                const target = area ? (cur ? null : areaTarget(gone, within)) : crosshair(gone, within);
                const eye = b.entity.position.offset(0, b.entity.eyeHeight || 1.62, 0);
                const isFar = !!(target && target.intersect && target.intersect.distanceTo(eye) > 4.5);
                idle = target || cur ? 0 : idle + 1;
                // nothing under the crosshair for 2 s: say what the bot actually sees ahead
                if (idle === 40 && area) note('không có block hợp lệ trong vùng đào');
                if (idle === 40 && !area) {
                  const c = Math.cos(b.entity.pitch);
                  const names = [1, 2, 3, 4].map((k) => { const x = b.blockAt(eye.offset(-Math.sin(b.entity.yaw) * c * k, Math.sin(b.entity.pitch) * k, -Math.cos(b.entity.yaw) * c * k)); return x ? x.name : '?'; });
                  note('client thấy phía trước: ' + names.join(', ') + ' -> vẫn đào mù ô phía trước');
                }
                if (cur) {
                  if (cur.blind) { if (target) cur = null; }                                   // a real block showed up: dig that one
                  else if (isAir(b.blockAt(cur.pos))) { cur = null; }                           // gone (server echo / insta-break)
                  else if (cur.pos.offset(0.5, 0.5, 0.5).distanceTo(eye) > cfg.reach + 0.9) { pkt(1, cur.pos, cur.face); cur = null; } // pushed out of reach
                }
                let stopped = false;
                if (cur && T - cur.t0 >= cur.n && Date.now() - cur.at >= cur.n * 50 - 20) {
                  pkt(2, cur.pos, cur.face);
                  gone.set(key(cur.pos), T + hold());
                  if (!cur.blind) lastN = cur.n;
                  if (cur.far) watchFar(cur.pos);
                  cur = null; stopped = true;
                }
                if (!cur && !stopped) {
                  await equip();
                  if (!alive(id)) return;
                  if (area && !target) return;
                  const t = target || blindTarget(), blind = !target;
                  if (area) { await aimAt(t.position); if (!alive(id)) return; }
                  if (blind && gone.has(key(t.position))) { if (T - lastSwing >= 10) swing(); return; } // just broke it: wait for the echo
                  let raw = 0;
                  if (!blind) { try { raw = rawDigTime(b, t); } catch (_) { raw = 150; } if (!Number.isFinite(raw)) raw = 150; }
                  pkt(0, t.position, t.face);
                  swing();
                  if (blind) cur = { pos: t.position, face: t.face, t0: T, at: Date.now(), n: Math.max(3, lastN) + (blindN++ % 4), blind: true };
                  else if (raw > 0) cur = { pos: t.position, face: t.face, t0: T, at: Date.now(), n: Math.max(1, Math.ceil(raw / 50)), far: isFar };
                  else { gone.set(key(t.position), T + hold()); if (isFar) watchFar(t.position); } // instant break: the server finishes it on START
                }
                if (T - lastSwing >= (cur ? 4 : 10)) swing();
              } catch (e) { note('lỗi đào: ' + e.message); cur = null; }
              finally { working = false; }
            };
            b.on('physicsTick', onTick);
            b.on('blockUpdate', onUpdate);
            b.once('end', done);
          });
        } catch (e) { log('Auto Mine lỗi: ' + e.message); }
        if (cur) { try { pkt(1, cur.pos, cur.face); } catch (_) {} }
      }
      function halt() { run++; try { bot.stopDigging(); } catch (_) {} }
      function set(v) {
        if (v && busy && busy()) { log('Auto Mine: hãy tắt Automine trước.'); return report(); }
        halt(); on = v;
        log('Auto Mine: ' + (on ? 'BẬT (' + DIR_LABEL[cfg.dir] + ', ' + (cfg.mode === 'area' ? 'đào vùng ' + cfg.layers + ' tầng' + (cfg.side ? ', trái ' + cfg.left + ' phải ' + cfg.right : '') + (cfg.white.length ? ', lọc ' + cfg.white.length + ' loại' : '') : LOOK_LABEL[cfg.look]) + ', tầm ' + cfg.reach + ')' : 'TẮT'));
        if (on && bot && bot.entity) loop(run);
        report();
      }
      return {
        isOn: () => on,
        blocks,
        attach(b) {
          bot = b;
          b.once('end', () => { if (bot === b) run++; });
          b.on('death', () => { if (bot === b && on) set(false); });
        },
        // "!autodig on|off" or "!autodig {json settings, on}"
        command(line) {
          const rest = line.replace(/^!autodig\s*/i, '').trim();
          if (rest === 'on' || rest === 'off') return set(rest === 'on');
          let o;
          try { o = JSON.parse(rest); } catch (_) { return log('Cú pháp: !autodig on|off'); }
          if (DIRS[o.dir] !== undefined) cfg.dir = o.dir;
          if (LOOKS[o.look] !== undefined) cfg.look = o.look;
          if (REACHES.includes(o.reach)) cfg.reach = o.reach;
          if (o.mode === 'area' || o.mode === 'aim') cfg.mode = o.mode;
          if (typeof o.side === 'boolean') cfg.side = o.side;
          for (const [k, lo, hi] of [['left', 0, 5], ['right', 0, 5], ['layers', 1, 5]]) if (Number.isInteger(o[k])) cfg[k] = Math.min(hi, Math.max(lo, o[k]));
          if (Array.isArray(o.white)) cfg.white = o.white.filter((n) => /^[a-z0-9_]{1,64}$/.test(n)).slice(0, 200);
          if (/^\/\S/.test(o.home || '')) cfg.home = String(o.home).slice(0, 60);
          if (typeof o.on === 'boolean') set(o.on);
        }
      };
    };
})();
