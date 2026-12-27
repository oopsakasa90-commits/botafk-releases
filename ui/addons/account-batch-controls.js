// Account tabs: checkboxes, batch Run/Stop/Auto Code, middle-click edit. Plus version range helpers.
(function () {
  'use strict';
  const MIN = [1, 20, 4], MAX = [1, 21, 6];

  // empty = auto detect
  function versionOk(v) {
    if (!v) return true;
    const m = /^(\d+)\.(\d+)(?:\.(\d+))?$/.exec(v);
    if (!m) return false;
    const n = (a) => a[0] * 10000 + a[1] * 100 + a[2];
    const x = n([+m[1], +m[2], +(m[3] || 0)]);
    return x >= n(MIN) && x <= n(MAX);
  }
  const VERSION_ERROR = 'Chỉ hỗ trợ phiên bản từ 1.20.4 đến 1.21.6 (hoặc để trống).';

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { versionOk, VERSION_ERROR };
    return;
  }

  const CODE_KEY = 'sa.autocode';
  const ticked = new Set();
  let mode = null; // 'run' | 'stop' | 'code'
  const toast = (t) => window.dispatchEvent(new CustomEvent('fx-toast', { detail: t }));
  // stored as a JSON array; an older plain string is read as one line
  const getCodes = () => {
    let raw = '';
    try { raw = localStorage.getItem(CODE_KEY) || ''; } catch (_) {}
    try { const a = JSON.parse(raw); if (Array.isArray(a)) return a; } catch (_) {}
    return raw ? [raw] : [];
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function init() {
    const tabs = document.querySelector('#v3-accs'), slot = document.querySelector('#v3-addslot');
    if (!tabs || !slot) return;
    const api = window.botafk;
    const version = document.querySelector('#acc-form [name="version"]');
    if (version) version.placeholder = '1.20.4 – 1.21.6';

    const bar = document.createElement('div');
    bar.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px';
    const make = (m, label, cls) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'btn ' + cls; b.dataset.m = m; b.dataset.label = label; b.textContent = label;
      bar.appendChild(b); return b;
    };
    const code = make('code', 'Auto Code', 'ghost');
    code.style.gridColumn = '1 / -1';
    code.title = 'Chuột giữa: nhập lệnh';
    make('run', '▶ Run', 'ghost'); make('stop', '⏹ Stop', 'ghost danger');
    const all = document.createElement('label');
    all.className = 'muted hidden';
    all.style.cssText = 'grid-column:1/-1;display:flex;flex-direction:row;align-items:center;gap:8px;cursor:pointer';
    all.innerHTML = '<input type="checkbox" style="accent-color:var(--accent);width:15px;height:15px;margin:0"> Chọn tất cả';
    bar.appendChild(all);
    all.firstChild.onchange = async (e) => {
      ticked.clear();
      if (e.target.checked) (await api.listAccounts()).forEach((a) => ticked.add(a.id));
      decorate();
    };
    slot.prepend(bar);

    // delete lives in the edit dialog (opened by middle click)
    let editIndex = -1;
    const del = document.createElement('button');
    del.type = 'button'; del.className = 'btn ghost danger hidden'; del.textContent = 'Xóa acc';
    document.querySelector('#acc-form .modal-actions').prepend(del);
    del.onclick = () => {
      const card = document.querySelectorAll('#cards .card')[editIndex];
      document.querySelector('#acc-cancel').click();
      const b = card && [...card.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Xóa');
      if (b) b.click();
    };
    new MutationObserver(() => {
      if (document.querySelector('#modal').classList.contains('hidden')) del.classList.add('hidden');
    }).observe(document.querySelector('#modal'), { attributes: true });

    const setMode = (m) => {
      mode = m;
      all.classList.toggle('hidden', !m);
      all.firstChild.checked = false;
      bar.querySelectorAll('button').forEach((b) => {
        const active = b.dataset.m === m;
        b.textContent = active ? '✔ Apply' : b.dataset.label;
        b.classList.toggle('primary', active);
      });
    };

    const modal = document.createElement('div');
    modal.className = 'modal hidden';
    modal.innerHTML = '<form class="modal-card v3-mc"><h3 data-ic="⚡" data-sub="Lệnh gửi tới các acc được chọn">Auto Code </h3>' +
      '<div data-list></div><button type="button" class="btn ghost small-btn" data-add>+ Add code</button>' +
      '<div class="modal-actions"><button type="button" class="btn ghost" data-x>Hủy</button><button class="btn primary">Lưu</button></div></form>';
    document.body.appendChild(modal);
    const form = modal.firstChild;
    const list = form.querySelector('[data-list]');
    const addRow = (value) => {
      const row = document.createElement('label');
      row.style.cssText = 'display:flex;flex-direction:row;align-items:center;gap:8px';
      const input = document.createElement('input');
      input.placeholder = '/secret-skill'; input.maxLength = 250; input.value = value || '';
      input.style.cssText = 'flex:1;margin:0';
      const del = document.createElement('button');
      del.type = 'button'; del.className = 'btn ghost danger small-btn'; del.textContent = '×'; del.title = 'Xóa dòng';
      del.onclick = () => { row.remove(); if (!list.children.length) addRow(); };
      row.append(input, del);
      list.appendChild(row);
      return input;
    };
    const openCode = () => {
      list.textContent = '';
      const codes = getCodes();
      (codes.length ? codes : ['']).forEach(addRow);
      modal.classList.remove('hidden');
      list.querySelector('input').focus();
    };
    form.querySelector('[data-add]').onclick = () => addRow().focus();
    modal.addEventListener('click', (e) => { if (e.target === modal || e.target.hasAttribute('data-x')) modal.classList.add('hidden'); });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const codes = [...list.querySelectorAll('input')].map((i) => i.value.trim()).filter(Boolean);
      try { localStorage.setItem(CODE_KEY, JSON.stringify(codes)); } catch (_) {}
      modal.classList.add('hidden');
    });
    code.addEventListener('auxclick', (e) => { if (e.button === 1) openCode(); });

    // only ticked accounts are affected
    async function apply(m) {
      const all = await api.listAccounts();
      const list = all.filter((a) => ticked.has(a.id));
      const codes = getCodes();
      // lines go in order, 1 s apart to avoid chat spam kicks; accounts run in parallel
      const sendAll = async (id) => {
        let res = null;
        for (let i = 0; i < codes.length; i++) {
          if (i) await sleep(1000);
          res = await api.sendCommand(id, codes[i]);
          if (res && !res.ok) break;
        }
        return res;
      };
      const results = await Promise.all(list.map(async (a) => {
        if (m === 'run') return a.running ? null : api.startAccount(a.id);
        if (m === 'stop') return a.running ? api.stopAccount(a.id) : null;
        return sendAll(a.id);
      }).map((p, i) => p.then((r) => (r && !r.ok ? list[i].label + ': ' + r.msg : null))));
      const errors = results.filter(Boolean);
      if (errors.length) toast(errors.join(' | '));
    }
    bar.addEventListener('click', async (e) => {
      const m = e.target.dataset.m;
      if (!m) return;
      if (m === 'code' && !getCodes().length) return openCode();
      if (mode !== m) return setMode(m);
      if (!ticked.size) return toast('Hãy tick ít nhất 1 acc.');
      setMode(null);
      await apply(m);
      ticked.clear(); decorate();
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setMode(null); });

    // ui.js rebuilds the tabs from #cards, in the same order as listAccounts()
    let ids = [];
    async function decorate() {
      ids = (await api.listAccounts()).map((a) => a.id);
      tabs.querySelectorAll('.v3-acc').forEach((tab, i) => {
        let box = tab.querySelector('input');
        if (!box) {
          box = document.createElement('input');
          box.type = 'checkbox';
          box.style.cssText = 'accent-color:var(--accent);width:15px;height:15px;flex:none;margin:0';
          tab.prepend(box);
        }
        box.checked = ticked.has(ids[i]);
      });
    }
    const indexOf = (el) => [...tabs.querySelectorAll('.v3-acc')].indexOf(el.closest('.v3-acc'));
    // capture phase: ticking must not also select the account
    tabs.addEventListener('click', (e) => {
      if (e.target.type !== 'checkbox') return; // clicking the tab itself only selects the account
      e.stopPropagation();
      const id = ids[indexOf(e.target)];
      if (!ticked.delete(id)) ticked.add(id);
      setTimeout(decorate);
    }, true);
    tabs.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
    tabs.addEventListener('auxclick', (e) => {
      if (e.button !== 1 || !e.target.closest('.v3-acc')) return;
      editIndex = indexOf(e.target);
      const card = document.querySelectorAll('#cards .card')[editIndex];
      const edit = card && [...card.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Sửa');
      if (edit) { edit.click(); del.classList.remove('hidden'); }
    });
    new MutationObserver(decorate).observe(tabs, { childList: true });
    decorate();
  }
  document.addEventListener('DOMContentLoaded', init);
})();
