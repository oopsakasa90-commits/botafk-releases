// Console (live output) vs Journal (kick / disconnect history).
(function () {
  'use strict';
  const MAX = 500;

  if (typeof module !== 'undefined' && module.exports) {
    const fs = require('fs');
    module.exports.createJournal = function ({ file, sendUi, ipcMain }) {
      let list = null;
      const load = () => {
        if (!list) { try { list = JSON.parse(fs.readFileSync(file(), 'utf8')); } catch (_) {} }
        if (!Array.isArray(list)) list = [];
        return list;
      };
      const save = () => { try { fs.writeFileSync(file(), JSON.stringify(list)); } catch (_) {} };
      ipcMain.handle('journal:list', () => load());
      ipcMain.handle('journal:clear', () => { list = []; save(); });
      return {
        add(acc, msg) {
          const entry = { t: Date.now(), id: acc.id, label: acc.label, kind: msg.kind === 'kick' ? 'kick' : 'disconnect', reason: String(msg.reason || '') };
          load().push(entry);
          if (list.length > MAX) list.splice(0, list.length - MAX);
          save();
          sendUi('event', { type: 'journal', entry });
        }
      };
    };
    return;
  }

  async function init() {
    const slot = document.querySelector('#v3-conslot');
    if (!slot) return;
    const title = slot.querySelector('.v3-ctitle');
    if (title) title.textContent = 'Console';

    const panel = document.createElement('section');
    panel.className = 'console-panel';
    panel.innerHTML = '<div class="v3-ctitle">Nhật ký kick / mất kết nối</div><div class="console-head"><span class="muted" data-sum></span><span style="flex:1"></span>' +
      '<button type="button" class="btn ghost small-btn">Xóa nhật ký</button></div><div class="logs"></div>';
    panel.id = 'journal-panel';
    const css = document.createElement('style'); // same look as .v3 #console-panel
    css.textContent = '.v3 #journal-panel{height:auto;max-height:40vh;margin-top:14px;border:1px solid var(--line);border-radius:var(--r);overflow:hidden}' +
      '#journal-panel .logs{min-height:90px;margin-bottom:14px}' +
      'html.liquid .v3 #journal-panel{background:color-mix(in srgb,var(--panel) var(--liq-pct,45%),transparent)!important;backdrop-filter:none}';
    document.head.appendChild(css);
    slot.appendChild(panel);
    const box = panel.querySelector('.logs'), sum = panel.querySelector('[data-sum]');
    let list = await window.botafk.listJournal();

    function render() {
      const stats = new Map();
      box.textContent = '';
      for (const e of list) {
        const s = stats.get(e.label) || { kick: 0, disconnect: 0 };
        s[e.kind]++; stats.set(e.label, s);
        const row = document.createElement('div');
        row.className = e.kind === 'kick' ? 'err' : '';
        const t = document.createElement('span');
        t.className = 't'; t.textContent = '[' + new Date(e.t).toLocaleString('vi-VN') + '] ';
        row.append(t, `${e.label} · ${e.kind === 'kick' ? 'Bị kick' : 'Mất kết nối'}${e.reason ? ': ' + e.reason : ''}`);
        box.append(row);
      }
      sum.textContent = [...stats].map(([n, s]) => `${n}: ${s.kick} kick, ${s.disconnect} mất kết nối`).join(' | ') || 'Chưa có sự cố.';
      box.scrollTop = box.scrollHeight;
    }
    panel.querySelector('button').onclick = async () => {
      if (!confirm('Xóa toàn bộ nhật ký?')) return;
      await window.botafk.clearJournal(); list = []; render();
    };
    window.botafk.onEvent((e) => { if (e.type === 'journal') { list.push(e.entry); if (list.length > MAX) list.shift(); render(); } });
    render();
  }
  document.addEventListener('DOMContentLoaded', init);
})();
