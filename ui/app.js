// Accounts, groups, functions, console, journal.
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const api = window.botafk;
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const toast = (t) => window.dispatchEvent(new CustomEvent('fx-toast', { detail: t }));
  const load = (key, def) => { try { return JSON.parse(localStorage.getItem(key)) || def; } catch (_) { return def; } };
  const store = (key, v) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch (_) {} };

  const MAX_LOGS = 300;
  const statusText = (s) => ({ online: 'Đang chạy', connecting: 'Đang kết nối', reconnecting: 'Đang kết nối', wrongpass: 'Sai mật khẩu', stopped: 'Đã dừng' })[s] || 'Mất kết nối';
  const tone = (s) => (s === 'online' ? 'g' : s === 'connecting' || s === 'reconnecting' ? 'w' : s === 'stopped' ? '' : 'r');

  let accounts = [];
  let groups = load('sa.groups', []); // [{id, name, members: [accId]}]
  let selected = null;               // acc id or group id
  let editing = null, seq = 0;
  const logs = new Map();            // acc id -> [{n, t, text, cls}]
  const digOn = new Map();           // acc id -> Auto Mine running
  const ticked = new Set();          // checkboxes
  const muted = new Set();           // group members unticked in the console

  const byId = (id) => accounts.find((a) => a.id === id);
  const group = () => groups.find((g) => g.id === selected);
  const targets = () => { const g = group(); return (g ? g.members : [selected]).map(byId).filter(Boolean); };

  // ---------- tabs ----------
  function tab(acc, member) {
    const b = el('button', 'v3-acc ' + tone(acc.status) + (acc.id === selected ? ' on' : '') + (member ? ' member' : ''));
    b.type = 'button';
    const box = el('input'); box.type = 'checkbox'; box.checked = ticked.has(acc.id);
    box.onclick = (e) => { e.stopPropagation(); ticked[box.checked ? 'add' : 'delete'](acc.id); renderTabs(); };
    const text = el('span'); text.append(el('b', '', acc.label), el('small', '', statusText(acc.status)));
    b.append(box, el('span', 'dot'), text);
    b.title = 'Chuột giữa: sửa / xóa acc';
    b.onclick = () => select(acc.id);
    b.onmousedown = (e) => { if (e.button === 1) e.preventDefault(); };
    b.onauxclick = (e) => { if (e.button === 1) openAccount(acc); };
    return b;
  }

  function renderTabs() {
    const box = $('#v3-accs'); box.textContent = '';
    if (!accounts.length) box.append(el('div', 'v3-noacc', 'Chưa có acc. Bấm “+ Thêm acc”.'));
    for (const g of groups) {
      const members = g.members.map(byId).filter(Boolean);
      const online = members.filter((a) => a.status === 'online').length;
      const b = el('button', 'v3-acc ' + (online === members.length ? 'g' : online ? 'w' : '') + (g.id === selected ? ' on' : ''));
      b.type = 'button';
      const check = el('input'); check.type = 'checkbox'; check.checked = members.every((a) => ticked.has(a.id));
      check.onclick = (e) => { e.stopPropagation(); members.forEach((a) => ticked[check.checked ? 'add' : 'delete'](a.id)); renderTabs(); };
      const text = el('span'); text.append(el('b', '', g.name), el('small', '', `Đang chạy ${online}/${members.length}`));
      const x = el('span', 'x', '✕'); x.title = 'Tách group';
      x.onclick = (e) => {
        e.stopPropagation();
        groups = groups.filter((o) => o !== g); store('sa.groups', groups);
        select(selected === g.id ? (members[0] || {}).id : selected);
      };
      const fold = el('span', 'fold', g.collapsed ? '▸' : '▾'); fold.title = 'Thu gọn / mở rộng';
      fold.onclick = (e) => { e.stopPropagation(); g.collapsed = !g.collapsed; store('sa.groups', groups); renderTabs(); };
      b.append(check, el('span', 'dot'), text, fold, x);
      b.onclick = () => select(g.id);
      box.append(b, ...(g.collapsed ? [] : members.map((a) => tab(a, true))));
    }
    const grouped = new Set(groups.flatMap((g) => g.members));
    box.append(...accounts.filter((a) => !grouped.has(a.id)).map((a) => tab(a)));
  }

  $('#btn-group').onclick = () => {
    const members = accounts.filter((a) => ticked.has(a.id)).map((a) => a.id);
    if (members.length < 2) return toast('Tick ít nhất 2 acc để gộp group.');
    // an acc belongs to one group only
    groups = groups.map((g) => ({ ...g, members: g.members.filter((id) => !members.includes(id)) })).filter((g) => g.members.length > 1);
    let n = 1; while (groups.some((g) => g.name === 'Group ' + n)) n++;
    const g = { id: 'grp_' + Date.now(), name: 'Group ' + n, members };
    groups.push(g); store('sa.groups', groups);
    ticked.clear(); select(g.id);
  };

  // ---------- selection ----------
  let shownKey = '';
  function select(id) {
    if (id !== selected) muted.clear();
    selected = id || null;
    renderAll();
  }
  function renderAll() {
    const list = targets(), g = group();
    renderTabs();
    $('#v3-who').textContent = list.length ? '· ' + (g ? g.name : list[0].label) : '';
    $('#side-empty').classList.toggle('hidden', !!list.length);
    $('#side-buttons').classList.toggle('hidden', !list.length);
    renderFns();
    $('#console-target').textContent = list.length ? (g ? g.name : list[0].label) : 'chưa chọn acc';
    const chips = $('#console-members'); chips.textContent = '';
    if (g) for (const a of list) {
      const chip = el('label'), c = el('input'); c.type = 'checkbox'; c.checked = !muted.has(a.id);
      c.onchange = () => { muted[c.checked ? 'delete' : 'add'](a.id); renderLogs(); };
      chip.append(c, a.label); chips.append(chip);
    }
    renderLogs();
    const key = list.map((a) => a.id + a.label + a.running).join('|');
    if (key !== shownKey) { shownKey = key; window.Inventory.show(list); }
  }

  // ---------- functions (one click drives every acc of the selection) ----------
  const DIRS = { east: 'Đông', west: 'Tây', south: 'Nam', north: 'Bắc' };
  const LOOKS = { up: 'Nhìn lên', down: 'Nhìn xuống', level: 'Nhìn ngang' };
  const DIG_DEFAULTS = { dir: 'east', look: 'up', home: '/home', leader: '', auto: false, reach: 4.5, mode: 'area', side: false, left: 2, right: 2, layers: 5, white: [] };
  const MODES = { area: 'Vùng trước mặt', aim: 'Tâm ngắm (bản cũ)' };
  const REACHES = [4.5, 5, 5.5, 6];
  const digStore = load('sa.autodig', {});
  const digCfg = (id) => Object.assign({}, DIG_DEFAULTS, digStore[id]);
  const eatOn = (a) => !!(a.features && a.features.autoeat);
  const all = (test) => { const l = targets(); return l.length > 0 && l.every(test); };

  function renderFns() {
    $('#fn-autoeat').classList.toggle('on', all(eatOn));
    $('#fn-autodig').classList.toggle('on', all((a) => digOn.get(a.id)));
  }
  async function command(acc, line) {
    const r = await api.sendCommand(acc.id, line);
    if (r && !r.ok) addLog(acc.id, r.msg || 'Gửi lệnh thất bại.', 'err');
  }
  const pushDig = (id, on) => command(byId(id), '!autodig ' + JSON.stringify(Object.assign(digCfg(id), { on })));
  const pushSend = (id) => api.sendCommand(id, '!autosend ' + JSON.stringify({ leader: digCfg(id).leader, auto: digCfg(id).auto }));

  $('#fn-autoeat').onclick = () => { const on = !all(eatOn); targets().forEach((a) => command(a, '!autoeat ' + (on ? 'on' : 'off'))); };
  $('#fn-autodig').onclick = () => { const on = !all((a) => digOn.get(a.id)); targets().forEach((a) => pushDig(a.id, on)); };

  let draft = null;
  const digForm = $('#dig-form');
  const paint = () => { digForm.querySelector('[data-k="dir"]').textContent = DIRS[draft.dir]; digForm.querySelector('[data-k="look"]').textContent = LOOKS[draft.look]; digForm.querySelector('[data-k="reach"]').textContent = draft.reach + ' block';
    digForm.querySelector('[data-k="mode"]').textContent = MODES[draft.mode];
    digForm.querySelector('.area-only').classList.toggle('hidden', draft.mode !== 'area');
    digForm.querySelector('.aim-only').classList.toggle('hidden', draft.mode !== 'aim'); };
  // whitelist: blocks seen around the bots of the selection, plus what is already ticked
  const seen = new Set();
  function paintWhite() {
    const box = $('#white-list'); box.textContent = '';
    const names = [...new Set([...seen, ...draft.white])].sort();
    if (!names.length) box.append(el('small', 'muted', 'Chạy acc rồi bấm Quét lại.'));
    for (const n of names) {
      const row = el('label', 'check'), c = el('input'); c.type = 'checkbox'; c.checked = draft.white.includes(n);
      c.onchange = () => { draft.white = c.checked ? draft.white.concat(n) : draft.white.filter((x) => x !== n); paintWhite(); };
      row.append(c, n); box.append(row);
    }
    $('#white-sum').textContent = draft.white.length ? `(${draft.white.length} loại)` : '(trống = đào mọi block)';
  }
  const scan = () => targets().forEach((a) => { if (a.running) api.sendCommand(a.id, '!blocks'); });
  $('#white-scan').onclick = () => { seen.clear(); paintWhite(); scan(); };
  $('#white-clear').onclick = () => { draft.white = []; paintWhite(); };
  $('#fn-autodig').oncontextmenu = (e) => {
    e.preventDefault();
    if (!targets().length) return;
    draft = digCfg(targets()[0].id);
    digForm.home.value = draft.home; digForm.leader.value = draft.leader; digForm.auto.checked = draft.auto;
    for (const k of ['layers', 'left', 'right']) digForm.elements[k].value = draft[k];
    digForm.side.checked = draft.side; paint(); seen.clear(); paintWhite(); scan();
    $('#dig-modal').classList.remove('hidden');
  };
  digForm.addEventListener('click', (e) => {
    const k = e.target.dataset.k;
    if (k) { const keys = k === 'reach' ? REACHES : Object.keys(k === 'dir' ? DIRS : k === 'mode' ? MODES : LOOKS); draft[k] = keys[(keys.indexOf(draft[k]) + 1) % keys.length]; paint(); }
  });
  digForm.onsubmit = (e) => {
    e.preventDefault();
    let home = digForm.home.value.trim() || '/home';
    if (home[0] !== '/') home = '/' + home;
    Object.assign(draft, { home, leader: digForm.leader.value.trim(), auto: digForm.auto.checked, side: digForm.side.checked });
    for (const [k, lo, hi] of [['layers', 1, 5], ['left', 0, 5], ['right', 0, 5]]) draft[k] = Math.min(hi, Math.max(lo, parseInt(digForm.elements[k].value, 10) || 0));
    for (const a of targets()) {
      digStore[a.id] = Object.assign({}, draft); store('sa.autodig', digStore);
      if (a.running) { pushSend(a.id); if (digOn.get(a.id)) pushDig(a.id, true); }
    }
    $('#dig-modal').classList.add('hidden');
  };

  // ---------- console ----------
  function addLog(id, text, cls) {
    if (!logs.has(id)) logs.set(id, []);
    const list = logs.get(id);
    list.push({ n: ++seq, at: Date.now(), t: new Date().toLocaleTimeString('vi-VN'), text, cls: cls || '' });
    if (list.length > MAX_LOGS) list.splice(0, list.length - MAX_LOGS);
    if (targets().some((a) => a.id === id)) scheduleLogs();
  }
  let logFrame = 0;
  const scheduleLogs = () => { if (!logFrame && !document.hidden) logFrame = requestAnimationFrame(() => { logFrame = 0; renderLogs(); }); };
  function renderLogs() {
    const box = $('#logs'), list = targets().filter((a) => !muted.has(a.id)), tagged = !!group();
    const rows = list.flatMap((a) => (logs.get(a.id) || []).map((r) => ({ r, a }))).sort((x, y) => x.r.n - y.r.n).slice(-MAX_LOGS);
    box.textContent = '';
    // group console = one chat: the same line from several accs within 5 s is shown once
    const shared = new Map(), lines = [];
    for (const { r, a } of rows) {
      const first = tagged && shared.get(r.text);
      if (first && r.at - first.at < 5000 && !first.ids.has(a.id)) { first.ids.add(a.id); continue; }
      const line = { r, a, at: r.at, ids: new Set([a.id]) };
      shared.set(r.text, line); lines.push(line);
    }
    for (const { r, a, ids } of lines) {
      const row = el('div', r.cls);
      row.append(el('span', 't', `[${r.t}] ` + (tagged && ids.size === 1 ? `${a.label}: ` : '')), r.text);
      box.append(row);
    }
    box.scrollTop = box.scrollHeight;
  }
  $('#cmd-form').onsubmit = (e) => {
    e.preventDefault();
    const input = $('#cmd-input'), line = input.value.trim();
    if (!line) return;
    input.value = '';
    targets().filter((a) => !muted.has(a.id)).forEach((a) => command(a, line));
  };

  // ---------- account dialog ----------
  async function refresh() { accounts = await api.listAccounts(); fix(); renderAll(); }
  function fix() {
    const ids = new Set(accounts.map((a) => a.id));
    const kept = groups.map((g) => ({ ...g, members: g.members.filter((id) => ids.has(id)) })).filter((g) => g.members.length > 1);
    if (JSON.stringify(kept) !== JSON.stringify(groups)) { groups = kept; store('sa.groups', groups); }
    if (!byId(selected) && !group()) selected = (groups[0] || accounts[0] || {}).id || null;
  }
  function openAccount(acc) {
    editing = acc ? acc.id : null;
    const f = $('#acc-form'); f.reset();
    $('#modal-title').firstChild.nodeValue = acc ? 'Sửa acc game ' : 'Thêm acc game ';
    $('#acc-msg').textContent = '';
    $('#acc-delete').classList.toggle('hidden', !acc);
    if (acc) for (const k of ['label', 'host', 'port', 'username', 'version', 'loginType', 'proxy']) f.elements[k].value = acc[k] || (k === 'loginType' ? 'default' : '');
    f.password.placeholder = acc ? 'Để trống nếu giữ nguyên' : '';
    $('#modal').classList.remove('hidden');
  }
  const closeAccount = () => $('#modal').classList.add('hidden');
  $('#btn-add').onclick = () => openAccount(null);
  $('#acc-cancel').onclick = closeAccount;
  $('#acc-delete').onclick = async () => {
    const acc = byId(editing);
    if (!acc || !confirm(`Xóa acc "${acc.label}"?`)) return;
    closeAccount(); ticked.delete(acc.id);
    await api.deleteAccount(acc.id); await refresh();
  };
  $('#acc-check-proxy').onclick = async () => {
    const btn = $('#acc-check-proxy'), f = $('#acc-form'), msg = $('#acc-msg');
    if (!f.host.value.trim()) return (msg.textContent = 'Nhập IP server trước khi kiểm tra proxy.');
    btn.disabled = true; msg.textContent = 'Đang kiểm tra proxy...';
    try {
      const r = await api.checkProxy({ proxy: f.proxy.value, host: f.host.value, port: f.port.value });
      msg.textContent = (r && r.ok ? '✔ ' : '✘ ') + ((r && r.msg) || 'Dò proxy lỗi');
    } catch (err) { msg.textContent = '✘ ' + err.message; }
    btn.disabled = false;
  };
  $('#acc-form').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target, input = { id: editing };
    for (const k of ['label', 'host', 'port', 'username', 'password', 'version', 'loginType', 'proxy']) input[k] = f.elements[k].value;
    const res = await api.saveAccount(input);
    if (!res.ok) return ($('#acc-msg').textContent = res.msg);
    closeAccount(); await refresh(); select(res.id);
  };

  // ---------- batch bar: Auto Code / Run / Stop on ticked accs ----------
  const getCodes = () => { const a = load('sa.autocode', []); return Array.isArray(a) ? a : []; };
  let mode = null;
  const bar = $('#batch');
  const make = (m, label, cls) => {
    const b = el('button', 'btn ' + cls, label); b.type = 'button';
    b.onclick = () => run(m);
    b.dataset.m = m; b.dataset.label = label; bar.append(b); return b;
  };
  const codeBtn = make('code', 'Auto Code', 'ghost wide'); codeBtn.title = 'Chuột giữa: nhập lệnh';
  make('run', '▶ Run', 'ghost'); make('stop', '⏹ Stop', 'ghost danger');
  const allLabel = el('label', 'muted wide hidden'), allBox = el('input'); allBox.type = 'checkbox';
  allLabel.append(allBox, 'Chọn tất cả'); bar.append(allLabel);
  allBox.onchange = () => { ticked.clear(); if (allBox.checked) accounts.forEach((a) => ticked.add(a.id)); renderTabs(); };
  function setMode(m) {
    mode = m;
    allLabel.classList.toggle('hidden', !m); allBox.checked = false;
    bar.querySelectorAll('button').forEach((b) => { const on = b.dataset.m === m; b.textContent = on ? '✔ Apply' : b.dataset.label; b.classList.toggle('primary', on); });
  }
  async function run(m) {
    if (m === 'code' && !getCodes().length) return openCodes();
    if (mode !== m) return setMode(m);
    if (!ticked.size) return toast('Hãy tick ít nhất 1 acc.');
    setMode(null);
    const list = accounts.filter((a) => ticked.has(a.id)), codes = getCodes();
    ticked.clear(); renderTabs();
    const errors = (await Promise.all(list.map(async (a) => {
      let r = null;
      if (m === 'run') r = a.running ? null : await api.startAccount(a.id, (groups.find((g) => g.members.includes(a.id)) || {}).id);
      else if (m === 'stop') r = a.running ? await api.stopAccount(a.id) : null;
      else for (let i = 0; i < codes.length; i++) { // 1 s apart to avoid spam kicks
        if (i) await sleep(1000);
        r = await api.sendCommand(a.id, codes[i]);
        if (r && !r.ok) break;
      }
      return r && !r.ok ? a.label + ': ' + r.msg : null;
    }))).filter(Boolean);
    if (errors.length) toast(errors.join(' | '));
  }
  const codeList = $('#code-list');
  function addRow(value) {
    const row = el('label'), input = el('input'), del = el('button', 'btn ghost danger small-btn', '×');
    row.style.cssText = 'display:flex;flex-direction:row;align-items:center;gap:8px';
    input.maxLength = 250; input.value = value || ''; input.placeholder = '/code ...'; input.style.cssText = 'flex:1;margin:0';
    del.type = 'button'; del.onclick = () => { row.remove(); if (!codeList.children.length) addRow(); };
    row.append(input, del); codeList.append(row); return input;
  }
  function openCodes() {
    codeList.textContent = '';
    (getCodes().length ? getCodes() : ['']).forEach(addRow);
    $('#code-modal').classList.remove('hidden');
    codeList.querySelector('input').focus();
  }
  codeBtn.onauxclick = (e) => { if (e.button === 1) openCodes(); };
  $('#code-add').onclick = () => addRow().focus();
  $('#code-form').onsubmit = (e) => {
    e.preventDefault();
    store('sa.autocode', [...codeList.querySelectorAll('input')].map((i) => i.value.trim()).filter(Boolean));
    $('#code-modal').classList.add('hidden');
  };
  for (const id of ['code-modal', 'dig-modal', 'modal']) {
    $('#' + id).addEventListener('click', (e) => { if (e.target.id === id || e.target.hasAttribute('data-x')) $('#' + id).classList.add('hidden'); });
  }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setMode(null); });

  // ---------- journal (whole app) ----------
  let journal = [];
  function renderJournal() {
    const box = $('#journal-list'); box.textContent = '';
    const open = $('#journal').open;
    const count = { kick: 0, disconnect: 0 };
    for (const e of journal) {
      count[e.kind]++;
      if (!open) continue;
      const row = el('div', e.kind === 'kick' ? 'err' : '');
      row.append(el('span', 't', '[' + new Date(e.t).toLocaleString('vi-VN') + '] '), `${e.label} · ${e.kind === 'kick' ? 'Kick' : 'Mất kết nối'}${e.reason ? ': ' + e.reason : ''}`);
      box.append(row);
    }
    const last = journal[journal.length - 1];
    $('#journal-sum').textContent = last ? `${count.kick} kick · ${count.disconnect} mất kết nối · gần nhất: ${last.label} ${new Date(last.t).toLocaleTimeString('vi-VN')}` : 'Chưa có sự cố.';
    box.scrollTop = box.scrollHeight;
  }
  $('#journal').addEventListener('toggle', renderJournal);
  $('#journal-clear').onclick = async (e) => {
    e.preventDefault();
    if (!confirm('Xóa toàn bộ nhật ký?')) return;
    await api.clearJournal(); journal = []; renderJournal();
  };

  // ---------- pages ----------
  document.querySelectorAll('.v3-n').forEach((b) => {
    b.onclick = () => {
      const p = b.dataset.p;
      document.querySelectorAll('.v3-n').forEach((o) => o.classList.toggle('on', o === b));
      $('#v3-home').classList.toggle('hidden', p !== 'home'); $('#v3-set').classList.toggle('hidden', p !== 'set');
      $('#v3-t').textContent = p === 'set' ? 'Cài đặt' : 'Trang chủ';
      $('#v3-s').textContent = p === 'set' ? 'Tùy chỉnh ứng dụng' : 'Tổng quan và điều khiển';
    };
  });

  // ---------- events ----------
  api.onAccounts((list) => { accounts = list || []; fix(); renderAll(); });
  api.onEvent((e) => {
    if (e.type === 'log' && e.id) addLog(e.id, e.text, /lỗi|sai mật khẩu|bị kick|!!!/i.test(e.text) ? 'err' : /đã vào server|đã xuất hiện/i.test(e.text) ? 'ok' : '');
    else if (e.type === 'fx' && e.kind === 'autodig') { digOn.set(e.id, e.on); renderFns(); }
    else if (e.type === 'fx' && e.kind === 'blocks') { if (draft && targets().some((a) => a.id === e.id)) { e.list.forEach((n) => seen.add(n)); paintWhite(); } }
    else if (e.type === 'fx' && e.kind === 'inv') window.Inventory.update(e.id, e.data);
    else if (e.type === 'fx' && e.kind === 'ready') { window.Inventory.rewatch(e.id); if (digCfg(e.id).auto) pushSend(e.id); }
    else if (e.type === 'journal') { journal.push(e.entry); if (journal.length > 500) journal.shift(); renderJournal(); }
    else if (e.type === 'status' && e.id) {
      const acc = byId(e.id);
      if (!acc) return;
      const changed = acc.status !== e.status;
      acc.status = e.status; acc.running = e.status !== 'stopped'; acc.features = e.features || {};
      if (e.status === 'stopped') { digOn.delete(e.id); window.Inventory.drop(e.id); }
      if (changed) renderAll(); else renderFns();
    }
  });

  // nothing is drawn while minimised; the inventory is only reported while its card is on screen
  let invSeen = true;
  const invPause = () => window.Inventory.pause(document.hidden || !invSeen);
  new IntersectionObserver((es) => { invSeen = es[es.length - 1].isIntersecting; invPause(); }).observe($('.inv-card'));
  document.addEventListener('visibilitychange', () => { invPause(); if (!document.hidden) renderLogs(); });

  api.listJournal().then((l) => { journal = l; renderJournal(); });
  refresh();
})();
