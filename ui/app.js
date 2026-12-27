(() => {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const api = window.botafk;

  const state = {
    accounts: [],
    selected: null,
    logs: new Map(),
    editing: null,
    consoleOpen: true
  };

  const MAX_LOGS = 600;
  const STATUS_LABELS = {
    stopped: 'Đã dừng',
    connecting: 'Đang kết nối',
    reconnecting: 'Chờ kết nối lại',
    online: 'Đang chạy',
    offline: 'Mất kết nối',
    wrongpass: 'Sai mật khẩu'
  };

  const THEME_KEY = 'botafk.theme';
  const DEFAULT_THEME = {
    accent: '#6ea8ff',
    accent2: '#b58cff',
    rainbow: false,
    bg: 'default',
    glass: 45
  };

  let theme = loadTheme();
  let rainbowTimer = null;
  let rainbowHue = 0;

  function loadTheme() {
    try {
      return Object.assign({}, DEFAULT_THEME, JSON.parse(localStorage.getItem(THEME_KEY) || '{}'));
    } catch (_) {
      return Object.assign({}, DEFAULT_THEME);
    }
  }

  function saveTheme() {
    try {
      localStorage.setItem(THEME_KEY, JSON.stringify(theme));
    } catch (_) {}
  }

  function applyTheme() {
    const root = document.documentElement;
    if (rainbowTimer) {
      clearInterval(rainbowTimer);
      rainbowTimer = null;
    }

    if (theme.rainbow) {
      rainbowTimer = setInterval(() => {
        rainbowHue = (rainbowHue + 2) % 360;
        root.style.setProperty('--accent', `hsl(${rainbowHue}, 85%, 72%)`);
        root.style.setProperty('--accent2', `hsl(${(rainbowHue + 60) % 360}, 85%, 72%)`);
      }, 60);
    } else {
      root.style.setProperty('--accent', theme.accent);
      root.style.setProperty('--accent2', theme.accent2);
    }

    root.classList.remove('bg-default', 'bg-dark', 'bg-light', 'bg-blur');
    root.classList.add('bg-' + (theme.bg || 'default'));

    if (theme.bg === 'blur') {
      const alpha = Math.max(0.15, 1 - (Number(theme.glass) || 0) / 100);
      root.style.setProperty('--panel', `rgba(18, 22, 34, ${alpha.toFixed(2)})`);
      root.style.setProperty('--panel2', `rgba(24, 29, 44, ${Math.min(1, alpha + 0.08).toFixed(2)})`);
    } else {
      root.style.removeProperty('--panel');
      root.style.removeProperty('--panel2');
    }

    const a1 = $('#th-accent');
    const a2 = $('#th-accent2');
    const rb = $('#th-rainbow');
    const glRow = $('#th-glass-row');
    const gl = $('#th-glass');
    const glVal = $('#th-glass-val');

    if (a1) a1.value = theme.accent;
    if (a2) a2.value = theme.accent2;
    if (rb) rb.checked = !!theme.rainbow;
    document.querySelectorAll('#th-bg button').forEach((b) => {
      b.classList.toggle('active', b.dataset.bg === theme.bg);
    });
    if (glRow) glRow.classList.toggle('hidden', theme.bg !== 'blur');
    if (gl) gl.value = theme.glass;
    if (glVal) glVal.textContent = `${theme.glass}%`;
  }

  function currentAccount() {
    return state.accounts.find((a) => a.id === state.selected) || null;
  }

  function makeBtn(text, cls, onClick) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn ' + cls;
    b.textContent = text;
    b.addEventListener('click', onClick);
    return b;
  }

  function addLog(id, text, cls = '') {
    if (!state.logs.has(id)) state.logs.set(id, []);
    const list = state.logs.get(id);
    list.push({
      t: new Date().toLocaleTimeString('vi-VN'),
      text,
      cls
    });
    if (list.length > MAX_LOGS) list.splice(0, list.length - MAX_LOGS);
    if (id === state.selected) renderLogs();
  }

  function renderLogs() {
    const el = $('#logs');
    if (!el) return;
    const list = state.logs.get(state.selected) || [];
    el.innerHTML = '';
    for (const item of list) {
      const row = document.createElement('div');
      row.className = item.cls;
      const t = document.createElement('span');
      t.className = 't';
      t.textContent = `[${item.t}] `;
      row.append(t, document.createTextNode(item.text));
      el.append(row);
    }
    el.scrollTop = el.scrollHeight;
  }

  function renderAccounts() {
    const cards = $('#cards');
    const empty = $('#empty');
    if (!cards) return;
    cards.innerHTML = '';
    if (empty) empty.classList.toggle('hidden', state.accounts.length > 0);

    for (const acc of state.accounts) {
      const card = document.createElement('div');
      card.className = 'card' + (acc.running ? ' running' : '') + (acc.id === state.selected ? ' selected' : '');

      const title = document.createElement('h4');
      title.textContent = acc.label;

      const sub = document.createElement('div');
      sub.className = 'sub';
      sub.textContent = `${acc.username} @ ${acc.host}:${acc.port}` + (acc.version ? ` · ${acc.version}` : '');

      const pill = document.createElement('span');
      pill.className = 'pill ' + acc.status;
      pill.textContent = STATUS_LABELS[acc.status] || acc.status;

      const tags = document.createElement('div');
      tags.className = 'features';
      const eatTag = document.createElement('span');
      eatTag.className = 'tag' + (acc.features && acc.features.autoeat ? ' on' : '');
      eatTag.textContent = 'Ăn';
      tags.append(eatTag);

      const actions = document.createElement('div');
      actions.className = 'actions';
      actions.append(
        makeBtn(acc.running ? 'Dừng' : 'Chạy', acc.running ? 'danger' : 'primary', () => {
          if (acc.running) api.stopAccount(acc.id);
          else startAcc(acc.id);
        }),
        makeBtn('Console', 'ghost', () => selectAccount(acc.id)),
        makeBtn('Sửa', 'ghost', () => openAccountModal(acc)),
        makeBtn('Xóa', 'ghost danger', () => deleteAcc(acc))
      );

      card.append(title, sub, pill, tags, actions);
      card.addEventListener('click', (e) => {
        if (e.target.tagName !== 'BUTTON') selectAccount(acc.id);
      });
      cards.append(card);
    }
  }

  function renderSidebar() {
    const acc = currentAccount();
    const empty = $('#side-empty');
    const btns = $('#side-buttons');
    const target = $('#console-target');

    if (target) target.textContent = acc ? acc.label : 'chưa chọn acc';
    if (empty) empty.classList.toggle('hidden', !!acc);
    if (btns) btns.classList.toggle('hidden', !acc);

    document.querySelectorAll('#side-buttons .fn').forEach((btn) => {
      const fn = btn.dataset.fn;
      if (fn === 'autoeat') {
        btn.classList.toggle('on', !!(acc && acc.features && acc.features.autoeat));
      } else if (fn === 'console') {
        btn.classList.toggle('on', state.consoleOpen);
      }
    });
  }

  function selectAccount(id) {
    state.selected = id;
    renderAccounts();
    renderSidebar();
    renderLogs();
  }

  async function startAcc(id) {
    const res = await api.startAccount(id);
    if (res && !res.ok) addLog(id, res.msg || 'Không thể chạy acc.', 'err');
  }

  async function deleteAcc(acc) {
    if (!confirm(`Xóa acc "${acc.label}"?`)) return;
    await api.deleteAccount(acc.id);
    if (state.selected === acc.id) state.selected = null;
    await refreshAccounts();
  }

  async function sendCmd(line) {
    if (!state.selected) return;
    const res = await api.sendCommand(state.selected, line);
    if (res && !res.ok) addLog(state.selected, res.msg || 'Gửi lệnh thất bại.', 'err');
  }

  function openAccountModal(acc) {
    state.editing = acc ? acc.id : null;
    const form = $('#acc-form');
    form.reset();
    $('#modal-title').textContent = acc ? 'Sửa acc game' : 'Thêm acc game';
    $('#acc-msg').textContent = '';

    if (acc) {
      form.label.value = acc.label;
      form.host.value = acc.host;
      form.port.value = acc.port;
      form.username.value = acc.username;
      form.version.value = acc.version || '';
      form.loginType.value = acc.loginType || 'default';
      form.proxy.value = acc.proxy || '';
      form.password.placeholder = 'Để trống nếu giữ nguyên';
    } else {
      form.password.placeholder = '';
    }
    $('#modal').classList.remove('hidden');
  }

  function closeAccountModal() {
    $('#modal').classList.add('hidden');
  }

  async function refreshAccounts() {
    state.accounts = await api.listAccounts();
    if (state.selected && !state.accounts.some((a) => a.id === state.selected)) {
      state.selected = null;
    }
    renderAccounts();
    renderSidebar();
  }

  // Bind UI events
  $('#btn-add')?.addEventListener('click', () => openAccountModal(null));
  $('#acc-cancel')?.addEventListener('click', closeAccountModal);
  $('#modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'modal') closeAccountModal();
  });

  $('#btn-settings')?.addEventListener('click', () => $('#settings-modal')?.classList.remove('hidden'));
  $('#btn-theme')?.addEventListener('click', () => $('#theme-modal')?.classList.remove('hidden'));
  $('#th-close')?.addEventListener('click', () => $('#theme-modal')?.classList.add('hidden'));

  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById(btn.dataset.close)?.classList.add('hidden');
    });
  });

  $('#th-accent')?.addEventListener('input', (e) => { theme.accent = e.target.value; theme.rainbow = false; saveTheme(); applyTheme(); });
  $('#th-accent2')?.addEventListener('input', (e) => { theme.accent2 = e.target.value; theme.rainbow = false; saveTheme(); applyTheme(); });
  $('#th-rainbow')?.addEventListener('change', (e) => { theme.rainbow = e.target.checked; saveTheme(); applyTheme(); });
  $('#th-glass')?.addEventListener('input', (e) => { theme.glass = Number(e.target.value); saveTheme(); applyTheme(); });
  $('#th-reset')?.addEventListener('click', () => { theme = Object.assign({}, DEFAULT_THEME); saveTheme(); applyTheme(); });

  document.querySelectorAll('#th-bg button[data-bg]').forEach((btn) => {
    btn.addEventListener('click', () => {
      theme.bg = btn.dataset.bg;
      saveTheme();
      applyTheme();
    });
  });

  document.querySelectorAll('#side-buttons .fn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const fn = btn.dataset.fn;
      if (fn === 'help') {
        $('#help-modal')?.classList.remove('hidden');
        return;
      }
      if (fn === 'console') {
        state.consoleOpen = !state.consoleOpen;
        $('#console-panel')?.classList.toggle('hidden', !state.consoleOpen);
        renderSidebar();
        return;
      }
      if (!state.selected) return;
      if (fn === 'autoeat') {
        await sendCmd('!autoeat');
      }
    });
  });

  $('#acc-check-proxy')?.addEventListener('click', async () => {
    const btn = $('#acc-check-proxy');
    const f = $('#acc-form');
    const msg = $('#acc-msg');
    if (!f.host.value.trim()) {
      msg.textContent = 'Nhập IP server trước khi kiểm tra proxy.';
      return;
    }
    btn.disabled = true;
    msg.textContent = 'Đang kiểm tra proxy...';
    try {
      const r = await Promise.race([
        api.checkProxy({ proxy: f.proxy.value, host: f.host.value, port: f.port.value }),
        new Promise((res) => setTimeout(() => res({ ok: false, msg: 'Hết thời gian dò proxy' }), 15000))
      ]);
      msg.textContent = (r && r.ok ? '✔ ' : '✘ ') + ((r && r.msg) || 'Dò proxy lỗi');
    } catch (err) {
      msg.textContent = '✘ ' + ((err && err.message) || 'Dò proxy lỗi');
    } finally {
      btn.disabled = false;
    }
  });

  $('#acc-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const res = await api.saveAccount({
      id: state.editing,
      label: f.label.value,
      host: f.host.value,
      port: f.port.value,
      username: f.username.value,
      password: f.password.value,
      version: f.version.value,
      loginType: f.loginType.value,
      proxy: f.proxy.value
    });
    if (!res.ok) {
      $('#acc-msg').textContent = res.msg;
      return;
    }
    closeAccountModal();
    await refreshAccounts();
  });

  $('#cmd-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('#cmd-input');
    const line = input.value.trim();
    if (!line || !state.selected) return;
    input.value = '';
    await sendCmd(line);
  });

  api.onAccounts((list) => {
    state.accounts = list || [];
    renderAccounts();
    renderSidebar();
  });

  api.onEvent((evt) => {
    if (!evt) return;
    if (evt.type === 'log') {
      const cls = /lỗi|sai mật khẩu|bị kick|!!!/i.test(evt.text)
        ? 'err'
        : /đã vào server|đã xuất hiện/i.test(evt.text) ? 'ok' : '';
      if (evt.id) addLog(evt.id, evt.text, cls);
      else if (state.selected) addLog(state.selected, evt.text, cls);
    } else if (evt.type === 'status' && evt.id) {
      const acc = state.accounts.find((a) => a.id === evt.id);
      if (acc) {
        acc.status = evt.status;
        acc.running = evt.status !== 'stopped';
        acc.features = evt.features || {};
        renderAccounts();
        if (evt.id === state.selected) renderSidebar();
      }
    }
  });

  applyTheme();
  refreshAccounts();
})();
