// Settings page, account form helpers, cursor glow.
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var H = document.documentElement, KEY = 'sa.v3';
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function el(t, c, h) { var e = document.createElement(t); if (c) e.className = c; if (h != null) e.innerHTML = h; return e; }
  function ev(n, t) { n.dispatchEvent(new Event(t, { bubbles: true })); }
  var S = { aurora: 1, part: 1, glow: 1, spd: 1, fs: 14, r: 16, bgc: '', panc: '', img: '', imgSync: 1, imgDim: 35 };
  try { Object.assign(S, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (_) {}
  function applyS() {
    H.classList.toggle('v3-aurora-off', !S.aurora); H.classList.toggle('v3-part-off', !S.part); H.classList.toggle('v3-glow-off', !S.glow);
    H.style.setProperty('--spd', S.spd);
    $$('.v3-page,.v3-accs').forEach(function (n) { n.style.zoom = S.fs / 14; });
    var ph = document.getElementById('v3-photo');
    if (ph) { if (S.img) { ph.style.backgroundImage = 'url("' + S.img + '")'; ph.style.opacity = (S.imgDim / 100).toFixed(2); ph.hidden = false; } else { ph.style.backgroundImage = ''; ph.hidden = true; } }
    if (S.bgc) { H.style.setProperty('--bg', S.bgc); H.style.setProperty('--panel', S.panc || S.bgc); } else { H.style.removeProperty('--bg'); H.style.removeProperty('--panel'); } H.style.setProperty('--fs', S.fs + 'px'); H.style.setProperty('--r', S.r + 'px');
    try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (_) {}
  }
  // ---------- trang Cài đặt ----------
  function sw(t, d, v, on) {
    var l = el('label', 'check set-switch', '<span class="set-text"><b>' + t + '</b><span class="muted">' + d + '</span></span>'), i = el('input'); i.type = 'checkbox'; i.checked = !!v; i.onchange = function () { on(i.checked); }; l.appendChild(i); return l;
  }
  function rng(t, min, max, step, v, on) {
    var r = el('div', 'theme-row', '<span>' + t + ' <b></b></span>'), i = el('input'); i.type = 'range'; i.min = min; i.max = max; i.step = step; i.value = v;
    var b = $('b', r); b.textContent = v; i.oninput = function () { b.textContent = i.value; on(+i.value); }; r.appendChild(i); return r;
  }
  // lấy 2 màu nổi bật nhất của ảnh (theo nhóm màu sắc độ bão hòa cao) rồi áp vào màu nhấn của app
  function syncFromImg(url) {
    var im = new Image();
    im.onload = function () {
      var cv = document.createElement('canvas'), W = 48, Hh = 48; cv.width = W; cv.height = Hh;
      var cx = cv.getContext('2d'); cx.drawImage(im, 0, 0, W, Hh);
      var d; try { d = cx.getImageData(0, 0, W, Hh).data; } catch (_) { return; }
      var bins = {}, i, r, g, b, mx, mn, l, sat, h, key, hue;
      for (i = 0; i < d.length; i += 4) {
        r = d[i] / 255; g = d[i + 1] / 255; b = d[i + 2] / 255;
        mx = Math.max(r, g, b); mn = Math.min(r, g, b); l = (mx + mn) / 2;
        sat = mx === mn ? 0 : (mx - mn) / (1 - Math.abs(2 * l - 1));
        if (sat < 0.25 || l < 0.15 || l > 0.9) continue;
        if (mx === r) hue = ((g - b) / (mx - mn) + (g < b ? 6 : 0)); else if (mx === g) hue = (b - r) / (mx - mn) + 2; else hue = (r - g) / (mx - mn) + 4;
        key = Math.floor(((hue * 60) % 360) / 30);
        if (!bins[key]) bins[key] = { n: 0, r: 0, g: 0, b: 0 };
        var w = sat * (1 - Math.abs(l - 0.55)); bins[key].n += w; bins[key].r += r * w; bins[key].g += g * w; bins[key].b += b * w;
      }
      var arr = Object.keys(bins).map(function (k) { return bins[k]; }).sort(function (x, y) { return y.n - x.n; });
      function hex(c) { var t = function (v) { return Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, '0'); }; return '#' + t(c.r) + t(c.g) + t(c.b); }
      function toHex(o) { return hex({ r: o.r / o.n, g: o.g / o.n, b: o.b / o.n }); }
      if (!arr.length || !arr[0].n) return;
      var a = toHex(arr[0]), b2 = arr[1] && arr[1].n ? toHex(arr[1]) : a;
      setColor('th-accent', a); setColor('th-accent2', b2);
      var pv = $('.v3-tpv'); if (pv) { pv.style.setProperty('--ta', a); pv.style.setProperty('--tb', b2); }
    };
    im.src = url;
  }

  function setColor(id, v) { var i = $('#' + id); if (!i) return; var rb = $('#th-rainbow'); if (rb && rb.checked) { rb.checked = false; ev(rb, 'change'); } i.value = v; ev(i, 'input'); ev(i, 'change'); }
  function needAnim(on) { var c = $('#fx-anim'); if (on && c && !c.checked) { c.checked = true; ev(c, 'change'); } } // aurora/particles only exist with animation on
  function buildSettings(N, setModal, themeModal) {
    var P = {};
    var fx = el('div', 'v3-pn');
    if (N.anim) fx.appendChild(N.anim);
    fx.appendChild(sw('Nền aurora', 'Vệt sáng trôi chậm phía sau', S.aurora, function (v) { S.aurora = v ? 1 : 0; applyS(); needAnim(v); }));
    fx.appendChild(sw('Hạt nổi', 'Chấm sáng bay lơ lửng', S.part, function (v) { S.part = v ? 1 : 0; applyS(); needAnim(v); }));
    fx.appendChild(sw('Vệt sáng theo chuột', 'Quầng sáng đi theo con trỏ', S.glow, function (v) { S.glow = v ? 1 : 0; applyS(); }));
    fx.appendChild(rng('Tốc độ hiệu ứng', 0.4, 2, 0.1, S.spd, function (v) { S.spd = v; applyS(); }));
    P.fx = fx;
    var co = el('div', 'v3-pn'); co.innerHTML = '<h2>Màu sắc</h2><p class="v3-hint">Đổi là áp dụng ngay.</p>';
    if (N.prev) co.appendChild(N.prev);
    var pr = [['#d9d4ff', '#8f7bff'], ['#9fe8ff', '#4f8cff'], ['#b8ffd9', '#2fcf8e'], ['#ffd1e8', '#ff5fa8'], ['#ffe3a3', '#ff9d3a'], ['#ffb3b3', '#ff5d73']];
    var row = el('div', 'theme-row', '<span>Bảng màu gợi ý</span>'), sws = el('div', 'v3-sw');
    pr.forEach(function (p, i) { var b = el('button'); b.type = 'button'; b.style.background = 'linear-gradient(135deg,' + p[0] + ',' + p[1] + ')'; b.setAttribute('aria-label', 'Bảng màu ' + (i + 1)); b.onclick = function () { setColor('th-accent', p[0]); setColor('th-accent2', p[1]); }; sws.appendChild(b); });
    row.appendChild(sws); co.appendChild(row);
    [N.c1, N.c2, N.rb].forEach(function (n) { if (n) co.appendChild(n); });
    P.co = co;
    var th = el('div', 'v3-pn v3-themes'); th.innerHTML = '<h2>Chủ đề</h2><p class="v3-hint">Chọn bộ chủ đề có sẵn, hoặc tự phối màu bên dưới. Áp dụng ngay và được nhớ lại lần sau.</p>';
    var grid = el('div', 'v3-tgrid');
    var PACKS = [
      { n: 'Graphite Lilac', a: '#d9d4ff', b: '#8f7bff', bg: 'default', g: 0 },
      { n: 'Ocean Glass', a: '#9fe8ff', b: '#4f8cff', bg: 'blur', g: 40 },
      { n: 'Emerald Night', a: '#b8ffd9', b: '#2fcf8e', bg: 'dark', g: 0 },
      { n: 'Sakura Pop', a: '#ffd1e8', b: '#ff5fa8', bg: 'default', g: 0 },
      { n: 'Solar Amber', a: '#ffe3a3', b: '#ff9d3a', bg: 'dark', g: 0 },
      { n: 'Crimson Ink', a: '#ffb3b3', b: '#ff5d73', bg: 'dark', g: 0 },
      { n: 'Paper Light', a: '#4f5bd5', b: '#8a6cf0', bg: 'light', g: 0 },
      { n: 'Aurora Rainbow', a: '#9fe8ff', b: '#ff5fa8', bg: 'dark', g: 0, rb: 1 }
    ];
    PACKS.forEach(function (p) {
      var c = el('button', 'v3-tcard'); c.type = 'button';
      c.style.setProperty('--ta', p.a); c.style.setProperty('--tb', p.b);
      c.innerHTML = '<span class="v3-tswatch"></span><b>' + esc(p.n) + '</b><small>' + p.a + ' · ' + p.b + '</small>';
      c.onclick = function () {
        if (p.rb) { var r = $('#th-rainbow'); if (r && !r.checked) { r.checked = true; ev(r, 'change'); } }
        else setColor('th-accent', p.a), setColor('th-accent2', p.b);
        var bgb = $('#th-bg button[data-bg="' + p.bg + '"]'); if (bgb) bgb.click();
        var gl = $('#th-glass'); if (gl && p.g) { gl.value = p.g; ev(gl, 'input'); }
        S.bgc = ''; S.panc = ''; applyS(); syncBuilder();
        $$('.v3-tcard', grid).forEach(function (x) { x.classList.toggle('on', x === c); });
      };
      grid.appendChild(c);
    });
    th.appendChild(grid);
    var bld = el('div', 'v3-bld'); bld.innerHTML = '<h3>Tự phối màu</h3>';
    var pv = el('div', 'v3-tpv', '<div class="v3-tpv-bar"></div><div class="v3-tpv-row"><span class="v3-tpv-btn">Nút chính</span><span class="v3-tpv-chip">BẬT</span><span class="v3-tpv-txt">Chữ & nền</span></div>');
    bld.appendChild(pv);
    var mk = function (label, val, on) { var l = el('label', 'v3-cp', '<span>' + label + '</span>'), i = el('input'); i.type = 'color'; i.value = val; i.oninput = function () { on(i.value); }; l.appendChild(i); return { l: l, i: i }; };
    var cA = mk('Màu nhấn', $('#th-accent') ? $('#th-accent').value : '#d9d4ff', function (v) { setColor('th-accent', v); pvSync(); });
    var cB = mk('Màu nhấn phụ', $('#th-accent2') ? $('#th-accent2').value : '#8f7bff', function (v) { setColor('th-accent2', v); pvSync(); });
    var cN = mk('Nền', S.bgc || '#07080c', function (v) { S.bgc = v; if (!S.panc) S.panc = v; applyS(); pvSync(); });
    var cP = mk('Bảng/thẻ', S.panc || '#12131b', function (v) { S.panc = v; applyS(); pvSync(); });
    var cw = el('div', 'v3-cps'); [cA.l, cB.l, cN.l, cP.l].forEach(function (x) { cw.appendChild(x); }); bld.appendChild(cw);
    var rs = el('button', 'btn v3-tred', 'Bỏ màu nền/thẻ tùy chỉnh'); rs.type = 'button';
    rs.onclick = function () { S.bgc = ''; S.panc = ''; applyS(); syncBuilder(); };
    bld.appendChild(rs);
    th.appendChild(bld);
    var up = el('div', 'v3-up'); up.innerHTML = '<h3>Ảnh nền tùy chỉnh</h3><p class="v3-hint">Tải ảnh (PNG/JPG/WebP). Ảnh được thu nhỏ và lưu trên máy này.</p>';
    var fi = el('input'); fi.type = 'file'; fi.accept = 'image/*'; fi.id = 'v3-bgfile'; fi.className = 'v3-hide';
    var bar = el('div', 'v3-upbar');
    var bUp = el('button', 'btn primary', 'Tải ảnh lên'); bUp.type = 'button'; bUp.onclick = function () { fi.click(); };
    var bRm = el('button', 'btn ghost', 'Xóa ảnh'); bRm.type = 'button';
    bRm.onclick = function () { S.img = ''; applyS(); };
    bar.appendChild(bUp); bar.appendChild(bRm); up.appendChild(fi); up.appendChild(bar);
    var dim = rng('Độ hiện ảnh (%)', 5, 90, 5, S.imgDim, function (v) { S.imgDim = v; applyS(); });
    up.appendChild(dim);
    up.appendChild(sw('Tự đồng bộ màu theo ảnh', 'Lấy màu nổi bật của ảnh làm màu nhấn và màu nhấn phụ', S.imgSync, function (v) { S.imgSync = v ? 1 : 0; applyS(); if (v && S.img) syncFromImg(S.img); }));
    th.appendChild(up);
    fi.onchange = function () {
      var f = fi.files && fi.files[0]; if (!f) return;
      var rd = new FileReader();
      rd.onload = function () {
        var im = new Image();
        im.onload = function () {
          var m = 1600, k = Math.min(1, m / Math.max(im.width, im.height)), cv = document.createElement('canvas');
          cv.width = Math.round(im.width * k); cv.height = Math.round(im.height * k);
          cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
          var url = cv.toDataURL('image/jpeg', 0.85);
          S.img = url; applyS(); if (S.imgSync) syncFromImg(url); fi.value = '';
        };
        im.src = rd.result;
      };
      rd.readAsDataURL(f);
    };
    function pvSync() {
      var a = $('#th-accent') ? $('#th-accent').value : '#d9d4ff', b = $('#th-accent2') ? $('#th-accent2').value : '#8f7bff';
      pv.style.setProperty('--ta', a); pv.style.setProperty('--tb', b);
      pv.style.setProperty('--tbg', S.bgc || ''); pv.style.setProperty('--tpanel', S.panc || '');
    }
    function syncBuilder() { cA.i.value = ($('#th-accent') || {}).value || cA.i.value; cB.i.value = ($('#th-accent2') || {}).value || cB.i.value; cN.i.value = S.bgc || '#07080c'; cP.i.value = S.panc || '#12131b'; pvSync(); }
    pvSync();
    P.th = th;
    var ui = el('div', 'v3-pn'); ui.innerHTML = '<h2>Giao diện</h2>';
    if (N.bgT) ui.appendChild(N.bgT); if (N.bg) ui.appendChild(N.bg); if (N.glass) ui.appendChild(N.glass);
    if (N.liq) ui.appendChild(N.liq); if (N.liqRow) ui.appendChild(N.liqRow);
    ui.appendChild(rng('Cỡ chữ (px)', 12, 17, 1, S.fs, function (v) { S.fs = v; applyS(); }));
    ui.appendChild(rng('Bo góc (px)', 6, 26, 2, S.r, function (v) { S.r = v; applyS(); }));
    P.ui = ui;
    var T = [['fx', 'Hiệu ứng'], ['co', 'Màu sắc'], ['th', 'Chủ đề'], ['ui', 'Giao diện']], tb = $('#v3-stabs'), body = $('#v3-sbody');
    function show(k) { document.documentElement.classList.toggle('theme-peek', k === 'co' || k === 'th' || k === 'ui'); $$('.v3-tab', tb).forEach(function (b) { b.classList.toggle('on', b.dataset.k === k); }); Object.keys(P).forEach(function (x) { if (!P[x].parentNode) body.appendChild(P[x]); P[x].classList.toggle('hidden', x !== k); }); }
    T.forEach(function (t) { var b = el('button', 'v3-tab', t[1]); b.type = 'button'; b.dataset.k = t[0]; b.setAttribute('role', 'tab'); b.onclick = function () { show(t[0]); }; tb.appendChild(b); });
    show('fx');
    [setModal, themeModal].forEach(function (m) { if (m) m.classList.add('hidden'); });
  }

  // ---------- form acc: gom Tên hiển thị/Phiên bản vào "Tùy chọn thêm" + chọn loại proxy ----------
  function accForm() {
    var f = $('#acc-form'); if (!f || f.dataset.v3) return; f.dataset.v3 = '1';
    var lab = f.label && f.label.closest('label'), ver = f.version && f.version.closest('label');
    if (lab || ver) { var d = el('details', 'fsec', '<summary><b>Tùy chọn thêm</b><small>Tên hiển thị, phiên bản</small></summary>'), b = el('div', 'fbody'); d.appendChild(b); [lab, ver].forEach(function (n) { if (n) b.appendChild(n); }); f.insertBefore(d, $('#acc-msg') || null); }
    var px = f.proxy; if (!px) return;
    var pl = px.closest('label'); if (pl && pl.firstChild) { pl.firstChild.nodeValue = 'Proxy '; var mu = $('.muted', pl); if (mu) mu.textContent = '(không bắt buộc, host:port:user:pass)'; }
    var sel = el('select', 'v3-ptype'); sel.setAttribute('aria-label', 'Loại proxy');
    [['', 'Tự nhận (HTTP mặc định)'], ['http', 'HTTP'], ['https', 'HTTPS'], ['socks4', 'SOCKS4'], ['socks5', 'SOCKS5']].forEach(function (o) { var op = el('option'); op.value = o[0]; op.textContent = o[1]; sel.appendChild(op); });
    px.parentNode.insertBefore(sel, px);
    var fromField = function () { var m = /^(\w+):\/\//.exec(px.value.trim()); sel.value = m && /^(http|https|socks4|socks5)$/i.test(m[1]) ? m[1].toLowerCase() : ''; };
    sel.onchange = function () { var v = px.value.trim().replace(/^\w+:\/\//, ''); px.value = v && sel.value ? sel.value + '://' + v : v; };
    px.addEventListener('input', fromField);
    var mo = $('#modal'); if (mo) new MutationObserver(function () { if (!mo.classList.contains('hidden')) fromField(); }).observe(mo, { attributes: true, attributeFilter: ['class'] });
    // ---- checkbox "Không dùng proxy": tick vào thì ẩn luôn ô proxy + dropdown, xoá giá trị ----
    var noProxy = el('label', 'check'); noProxy.style.marginBottom = '8px';
    var noProxyChk = el('input'); noProxyChk.type = 'checkbox';
    noProxy.appendChild(noProxyChk); noProxy.appendChild(document.createTextNode(' Không dùng proxy'));
    pl.parentNode.insertBefore(noProxy, pl);
    var checkBtn = $('#acc-check-proxy');
    function applyNoProxy() {
      var on = noProxyChk.checked;
      pl.classList.toggle('hidden', on);
      sel.classList.toggle('hidden', on);
      if (checkBtn) checkBtn.classList.toggle('hidden', on);
      if (on) px.value = '';
    }
    noProxyChk.onchange = applyNoProxy;
    var mo2 = $('#modal'); if (mo2) new MutationObserver(function () { if (!mo2.classList.contains('hidden')) { noProxyChk.checked = !px.value.trim(); applyNoProxy(); } }).observe(mo2, { attributes: true, attributeFilter: ['class'] });
    noProxyChk.checked = !px.value.trim(); applyNoProxy();
  }

  // ---------- hiệu ứng con trỏ ----------
  function fxCursor() {
    var g = el('div'); g.id = 'v3-glow'; document.body.appendChild(g);
    addEventListener('pointermove', function (e) {
      g.style.transform = 'translate(' + e.clientX + 'px,' + e.clientY + 'px)';
      var c = e.target.closest && e.target.closest('.v3-card,.v3-stat');
      if (c) { var r = c.getBoundingClientRect(); c.style.setProperty('--mx', e.clientX - r.left + 'px'); c.style.setProperty('--my', e.clientY - r.top + 'px'); }
    }, { passive: true });
  }

  // ---------- đồng bộ giao diện cài đặt của mọi chức năng ----------
  function modals() {
    var M = {
      'modal': ['👤', 'Acc game', 'Server, tài khoản, proxy'],
      'theme-modal': ['🎨', 'Giao diện', 'Màu sắc và nền']
    };
    Object.keys(M).forEach(function (id) {
      var m = $('#' + id); if (!m) return;
      var c = id === 'modal' ? $('#acc-form') : $('.modal-card', m); if (!c) return;
      var h = $('h3', c); if (!h) return;
      c.classList.add('v3-mc'); h.dataset.ic = M[id][0]; h.dataset.sub = M[id][2];
      if (h.firstChild && h.firstChild.nodeType === 3) h.firstChild.nodeValue = M[id][1] + ' ';
    });
  }

  function init() {
    fxCursor();
    var setModal = $('#settings-modal'), themeModal = $('#theme-modal');
    var N = {
      anim: $('#fx-anim') && $('#fx-anim').closest('label'),
      liq: $('#fx-liquid') && $('#fx-liquid').closest('label'), liqRow: $('#fx-liquid-row'),
      prev: themeModal && $('.theme-preview', themeModal),
      c1: $('#th-accent') && $('#th-accent').closest('.theme-row'), c2: $('#th-accent2') && $('#th-accent2').closest('.theme-row'), rb: $('#th-rainbow') && $('#th-rainbow').closest('.theme-row'),
      bgT: $('#th-bg') && $('#th-bg').previousElementSibling, bg: $('#th-bg'), glass: $('#th-glass-row')
    };
    var pe = el('div'); pe.id = 'v3-photo'; pe.hidden = true; document.body.insertBefore(pe, document.body.firstChild);
    applyS();
    try { buildSettings(N, setModal, themeModal); } catch (e) { console.error(e); }
    try { accForm(); } catch (e) { console.error(e); }
    try { modals(); } catch (e) { console.error(e); }
    applyS();
  }
  init();
})();
