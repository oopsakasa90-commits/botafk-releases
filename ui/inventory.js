// Inventory view: one block per acc (groups show each acc separately).
(function () {
  'use strict';
  const data = new Map(); // acc id -> snapshot from the runner
  let shown = [], hover = null, host, tip, paused = false;
  const dropping = new Set(); // acc ids in drop mode: a click throws the whole stack
  const send = (id, o) => window.botafk.sendCommand(id, '!inv ' + JSON.stringify(o));
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

  // text segments -> coloured spans (textContent only: names come from the server)
  function line(segs) {
    const d = el('div');
    for (const s of segs) {
      const e = el('span', '', s.t);
      if (/^#[0-9a-f]{6}$/i.test(s.c || '')) e.style.color = s.c;
      if (s.b) e.style.fontWeight = 'bold';
      if (s.i) e.style.fontStyle = 'italic';
      if (s.u || s.s) e.style.textDecoration = [s.u ? 'underline' : '', s.s ? 'line-through' : ''].join(' ');
      d.append(e);
    }
    return d;
  }
  function showTip(item, x, y) {
    if (!item) { tip.hidden = true; return; }
    tip.textContent = '';
    tip.append(line(item.label));
    for (const l of item.lore) tip.append(line(l));
    for (const x2 of item.ench) tip.append(el('div', 'muted', x2));
    const id = el('div', 'muted', item.name + (item.count > 1 ? ' ×' + item.count : '')); tip.append(id);
    tip.hidden = false;
    tip.style.left = Math.min(x + 14, innerWidth - tip.offsetWidth - 8) + 'px';
    tip.style.top = Math.min(y + 14, innerHeight - tip.offsetHeight - 8) + 'px';
  }

  function slot(id, item, n, held) {
    const d = el('div', 'slot' + (item ? (item.ench.length ? ' ench' : '') : ' vacant') + (n === held ? ' held' : ''));
    if (item) {
      const src = window.ICONS[item.name] || (/_head$|_skull$/.test(item.name) ? window.ICONS.player_head || window.ICONS.skeleton_skull : null);
      if (src) { const img = el('img'); img.src = src; img.alt = item.name; d.append(img); } else d.append(el('span', '', item.name.replace(/_/g, ' ')));
      if (item.count > 1) d.append(el('b', '', item.count));
      if (item.durability < 1) { const bar = el('i'); bar.style.width = Math.max(2, item.durability * 32) + 'px'; d.append(bar); }
    }
    d.onmousemove = (e) => { hover = { id, n }; showTip(item, e.clientX, e.clientY); };
    d.onmouseleave = () => { hover = null; tip.hidden = true; };
    d.onmousedown = (e) => {
      e.preventDefault();
      if (e.button === 1) return send(id, { a: 'hold', slot: n });
      if (dropping.has(id)) return send(id, { a: 'click', slot: n, button: 1, mode: 4 });
      send(id, { a: 'click', slot: n, button: e.button === 2 ? 1 : 0, mode: e.shiftKey ? 1 : 0 });
    };
    d.oncontextmenu = (e) => e.preventDefault();
    return d;
  }
  const grid = (id, items, from, held) => { const g = el('div', 'inv-grid'); items.forEach((it, i) => g.append(slot(id, it, from + i, held))); return g; };

  function tools(id) {
    const row = el('div', 'inv-tools');
    const button = (text, cls, run) => { const b = el('button', 'btn small-btn ' + cls, text); b.type = 'button'; b.onclick = run; row.append(b); };
    const on = dropping.has(id);
    button(on ? 'Drop: BẬT' : 'Drop', on ? 'primary' : 'ghost', () => { if (!dropping.delete(id)) dropping.add(id); render(); });
    button('Mở rương gần nhất', 'ghost', () => send(id, { a: 'open' }));
    button('Đóng UI', 'ghost', () => send(id, { a: 'close' }));
    return row;
  }

  function render() {
    host.textContent = ''; if (tip) tip.hidden = true;
    for (const acc of shown) {
      const box = el('div', 'inv-acc'), s = data.get(acc.id);
      box.append(el('h3', '', acc.label));
      if (!s) box.append(el('div', 'muted', acc.running ? 'Đang chờ dữ liệu…' : 'Acc chưa chạy.'));
      else {
        box.append(tools(acc.id));
        if (s.top) {
          const t = line(s.title); t.className = 'muted';
          box.append(t, grid(acc.id, s.top, 0, -1));
        }
        if (s.armor) box.append(el('h4', '', 'Giáp / tay phụ'), (() => { const g = el('div', 'inv-grid'); s.armor.forEach((a) => g.append(slot(acc.id, a.item, a.n, -1))); return g; })());
        box.append(el('h4', '', 'Túi đồ'), grid(acc.id, s.main, s.mainAt, -1), el('h4', '', 'Hotbar'), grid(acc.id, s.hotbar, s.mainAt + 27, s.held));
        if (s.cursor) { const c = el('div', 'muted', 'Đang giữ trên chuột: '); c.append(line(s.cursor.label), document.createTextNode('×' + s.cursor.count)); box.append(c); }
      }
      host.append(box);
    }
    if (!shown.length) host.append(el('div', 'muted', 'Chọn một acc hoặc group.'));
  }

  window.Inventory = {
    // accounts whose inventory is on screen; the runners only report while watched
    show(accs) {
      const before = new Set(shown.filter((a) => a.running).map((a) => a.id));
      shown = accs;
      for (const id of dropping) if (!accs.some((a) => a.id === id)) dropping.delete(id);
      for (const id of before) if (!accs.some((a) => a.id === id)) send(id, { a: 'watch', on: false });
      for (const a of accs) if (a.running && !before.has(a.id) && !paused) send(a.id, { a: 'watch', on: true });
      render();
    },
    // a runner that just connected has to be told again that it is watched
    pause(v) { if (v === paused) return; paused = v; for (const a of shown) if (a.running) send(a.id, { a: 'watch', on: !v }); },
    rewatch(id) { if (!paused && shown.some((a) => a.id === id)) send(id, { a: 'watch', on: true }); },
    update(id, snap) { data.set(id, snap); if (shown.some((a) => a.id === id)) render(); },
    drop(id) { data.delete(id); }
  };

  // scripts sit at the end of <body>: the elements exist, and app.js (next) may call show() at once
  (() => {
    host = document.querySelector('#inv');
    tip = el('div'); tip.id = 'tip'; tip.hidden = true; document.body.append(tip);
    render();
    document.addEventListener('keydown', (e) => {
      if (!hover || /INPUT|TEXTAREA/.test(document.activeElement.tagName)) return;
      if (e.code === 'KeyQ') send(hover.id, { a: 'click', slot: hover.n, button: e.ctrlKey ? 1 : 0, mode: 4 });
      else if (/^Digit[1-9]$/.test(e.code)) send(hover.id, { a: 'click', slot: hover.n, button: Number(e.code[5]) - 1, mode: 2 });
      else return;
      e.preventDefault();
    });
  })();
})();
