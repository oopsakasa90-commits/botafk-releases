// Auto Mine: settings widget (renderer) + forward digging (runner process).
(function () {
  'use strict';
  const DIRS = { east: -Math.PI / 2, west: Math.PI / 2, south: Math.PI, north: 0 }; // cycle order E>W>S>N
  const DIR_LABEL = { east: 'Đông', west: 'Tây', south: 'Nam', north: 'Bắc' };
  const LOOKS = { up: Math.PI / 4, down: -Math.PI / 4, level: 0 };
  const LOOK_LABEL = { up: 'Nhìn lên', down: 'Nhìn xuống', level: 'Nhìn ngang' };
  const DEFAULTS = { dir: 'east', look: 'up', home: '/home', leader: '', auto: false };

  if (typeof module !== 'undefined' && module.exports) {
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
      return block.digTime(held ? held.type : null, bot.game.gameMode === 'creative',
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
      // Block under the crosshair, vanilla reach. Not bot.blockAtCursor(): it returns null
      // when pitch or yaw is exactly 0 (level look / north) and casts from the top of the head.
      function crosshair(skip) {
        const { position, yaw, pitch, eyeHeight } = bot.entity;
        const c = Math.cos(pitch);
        const dir = position.offset(-Math.sin(yaw) * c, Math.sin(pitch), -Math.cos(yaw) * c).minus(position);
        const origin = position.offset(0, eyeHeight || 1.62, 0);
        if (!skip || !skip.size) return bot.world.raycast(origin, dir, 4.5);
        return bot.world.raycast(origin, dir, 4.5, (blk, iter) => {
          if (skip.has(blk.position.x + ',' + blk.position.y + ',' + blk.position.z)) return false;
          const hit = iter.intersect(blk.shapes, blk.position);
          if (!hit) return false;
          blk.face = hit.face; blk.intersect = hit.pos;
          return true;
        });
      }
      let lastNote = '';
      const note = (m) => { if (m !== lastNote) { lastNote = m; log('Auto Mine: ' + m); } };
      // TEMPORARY diagnostic: once per pickaxe + block type, what the dig time is computed from.
      const dumped = new Set();
      function diag(block, raw) {
        try {
          const h = bot.heldItem, k = (h && h.name) + '|' + block.name + '|' + raw;
          if (dumped.has(k) || dumped.size >= 12) return;
          dumped.add(k);
          const json = (v) => JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? String(x) : x));
          log('[chẩn đoán] ' + block.name + ' | ' + (h && h.name) + ' | dig ' + raw / 50 + ' tick | ench ' + json(h ? enchantsOf(bot, h) : []));
          log('[chẩn đoán] components ' + String(json(h && h.components)).slice(0, 900));
          log('[chẩn đoán] attributes ' + json(Object.entries(bot.entity.attributes || {}).filter(([n]) => /break|mining|efficiency/.test(n))).slice(0, 600) + ' | effects ' + json(bot.entity.effects));
        } catch (e) { log('[chẩn đoán] lỗi: ' + e.message); }
      }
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
          const key = (p) => p.x + ',' + p.y + ',' + p.z;
          const swing = () => { lastSwing = tick; b.swingArm(); };
          const hold = () => Math.max(4, Math.ceil(((b.player && b.player.ping) || 0) / 50) * 2 + 2);
          const onUpdate = (_o, n) => { if (n && !isAir(n)) gone.delete(key(n.position)); }; // block (re)appeared: dig it right away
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
                if (Math.abs(b.entity.yaw - yaw) > 0.01 || Math.abs(b.entity.pitch - pitch) > 0.01) await b.look(yaw, pitch, true);
                if (!alive(id)) return;
                const target = crosshair(gone);
                const eye = b.entity.position.offset(0, b.entity.eyeHeight || 1.62, 0);
                idle = target ? 0 : idle + 1;
                // nothing under the crosshair for 2 s: say what the bot actually sees ahead
                if (idle === 40) {
                  const c = Math.cos(b.entity.pitch);
                  const names = [1, 2, 3, 4].map((k) => { const x = b.blockAt(eye.offset(-Math.sin(b.entity.yaw) * c * k, Math.sin(b.entity.pitch) * k, -Math.cos(b.entity.yaw) * c * k)); return x ? x.name : '?'; });
                  note('client thấy phía trước: ' + names.join(', ') + ' -> vẫn đào mù ô phía trước');
                }
                if (cur) {
                  if (cur.blind) { if (target) cur = null; }                                   // a real block showed up: dig that one
                  else if (isAir(b.blockAt(cur.pos))) { cur = null; }                           // gone (server echo / insta-break)
                  else if (cur.pos.offset(0.5, 0.5, 0.5).distanceTo(eye) > 5.4) { pkt(1, cur.pos, cur.face); cur = null; } // pushed out of reach
                }
                let stopped = false;
                if (cur && T - cur.t0 >= cur.n && Date.now() - cur.at >= cur.n * 50 - 20) {
                  pkt(2, cur.pos, cur.face);
                  gone.set(key(cur.pos), T + hold());
                  if (!cur.blind) lastN = cur.n;
                  cur = null; stopped = true;
                }
                if (!cur && !stopped) {
                  await equip();
                  if (!alive(id)) return;
                  const t = target || blindTarget(), blind = !target;
                  if (blind && gone.has(key(t.position))) { if (T - lastSwing >= 10) swing(); return; } // just broke it: wait for the echo
                  let raw = 0;
                  if (!blind) { try { raw = rawDigTime(b, t); } catch (_) { raw = 150; } if (!Number.isFinite(raw)) raw = 150; diag(t, raw); }
                  pkt(0, t.position, t.face);
                  swing();
                  if (blind) cur = { pos: t.position, face: t.face, t0: T, at: Date.now(), n: Math.max(3, lastN) + (blindN++ % 4), blind: true };
                  else if (raw > 0) cur = { pos: t.position, face: t.face, t0: T, at: Date.now(), n: Math.max(1, Math.ceil(raw / 50)) };
                  else gone.set(key(t.position), T + hold()); // instant break: the server finishes it on START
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
        log('Auto Mine: ' + (on ? 'BẬT (' + DIR_LABEL[cfg.dir] + ', ' + LOOK_LABEL[cfg.look] + ')' : 'TẮT'));
        if (on && bot && bot.entity) loop(run);
        report();
      }
      return {
        isOn: () => on,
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
          if (/^\/\S/.test(o.home || '')) cfg.home = String(o.home).slice(0, 60);
          if (typeof o.on === 'boolean') set(o.on);
        }
      };
    };
    return;
  }

  // ---------- renderer ----------
  const KEY = 'sa.autodig', running = new Map();
  let store = {};
  try { store = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (_) {}
  const $ = (s) => document.querySelector(s);
  const selectedId = async () => {
    const i = [...document.querySelectorAll('#cards .card')].findIndex((c) => c.classList.contains('selected'));
    const list = await window.botafk.listAccounts();
    return i < 0 || !list[i] ? null : list[i].id;
  };
  const get = (id) => Object.assign({}, DEFAULTS, store[id]);
  async function push(id, on) {
    const r = await window.botafk.sendCommand(id, '!autodig ' + JSON.stringify(Object.assign(get(id), { on })));
    if (r && !r.ok) window.dispatchEvent(new CustomEvent('fx-toast', { detail: r.msg }));
  }

  const pushSend = (id) => window.botafk.sendCommand(id, '!autosend ' + JSON.stringify({ leader: get(id).leader, auto: get(id).auto }));

  function init() {
    const bar = $('#side-buttons');
    if (!bar) return;
    const btn = document.createElement('button');
    btn.className = 'fn'; btn.dataset.fn = 'autodig';
    btn.dataset.ic = '⛏️'; btn.dataset.off = 'TẮT'; btn.dataset.on = 'BẬT';
    btn.innerHTML = '<span class="v3-w"><b>Auto Mine</b><small>Đào block trước mặt</small></span>';
    bar.insertBefore(btn, bar.querySelector('[data-fn="console"]'));

    const modal = document.createElement('div');
    modal.className = 'modal hidden';
    modal.innerHTML = '<form class="modal-card v3-mc"><h3 data-ic="⛏️" data-sub="Đào liên tục và gửi kho cho leader">Auto Mine </h3>' +
      '<div class="theme-row"><span>Hướng đào</span><button type="button" class="btn ghost" data-k="dir"></button></div>' +
      '<div class="theme-row"><span>Góc nhìn</span><button type="button" class="btn ghost" data-k="look"></button></div>' +
      '<label>Lệnh về nhà<input name="home" placeholder="/home" maxlength="60"></label>' +
      '<label>Leader send <span class="muted">(tên player nhận kho)</span><input name="leader" placeholder="Tên leader" maxlength="32" pattern="[A-Za-z0-9_.]*"></label>' +
      '<label class="theme-row"><span class="set-text"><b>Auto send</b><span class="muted">Khi vào cụm và mỗi 6 giờ: /kho send (leader) all</span></span><input type="checkbox" name="auto" style="flex:none;width:18px;height:18px;margin:0;accent-color:var(--accent)"></label>' +
      '<div class="modal-actions"><button type="button" class="btn ghost" data-x>Hủy</button><button class="btn primary">Lưu</button></div></form>';
    document.body.appendChild(modal);
    const form = modal.firstChild;
    let draft = null, editing = null;
    const paint = () => {
      form.querySelector('[data-k="dir"]').textContent = DIR_LABEL[draft.dir];
      form.querySelector('[data-k="look"]').textContent = LOOK_LABEL[draft.look];
    };
    const close = () => modal.classList.add('hidden');
    modal.addEventListener('click', (e) => {
      const k = e.target.dataset.k;
      if (k) { const keys = Object.keys(k === 'dir' ? DIRS : LOOKS); draft[k] = keys[(keys.indexOf(draft[k]) + 1) % keys.length]; paint(); }
      if (e.target === modal || e.target.hasAttribute('data-x')) close();
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      let home = form.home.value.trim() || '/home';
      if (home[0] !== '/') home = '/' + home;
      store[editing] = Object.assign(draft, { home, leader: form.leader.value.trim(), auto: form.auto.checked });
      try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (_) {}
      pushSend(editing);
      if (running.get(editing)) push(editing, true);
      close();
    });
    btn.addEventListener('click', async () => { const id = await selectedId(); if (id) push(id, !running.get(id)); });
    btn.addEventListener('contextmenu', async (e) => {
      e.preventDefault();
      editing = await selectedId();
      if (!editing) return;
      draft = get(editing); form.home.value = draft.home; form.leader.value = draft.leader; form.auto.checked = draft.auto; paint();
      modal.classList.remove('hidden');
    });
    const sync = async () => { const on = !!running.get(await selectedId()); if (btn.classList.contains('on') !== on) btn.classList.toggle('on', on); };
    new MutationObserver(sync).observe($('#cards'), { childList: true, subtree: true });
    window.botafk.onEvent((e) => {
      if (e.type === 'status' && e.status === 'online' && get(e.id).auto) pushSend(e.id);
      if (e.type === 'fx' && e.kind === 'autodig') { running.set(e.id, e.on); sync(); }
      if (e.type === 'status' && e.status === 'stopped') { running.delete(e.id); sync(); }
    });
  }
  document.addEventListener('DOMContentLoaded', init);
})();
