/* ===== fx.js ===== */
// Hiệu ứng + Cài đặt giao diện (không đụng tới logic bot).
(function () {
  'use strict';

  // khớp sự kiện fx của bot với acc: ưu tiên id (do main.js gắn), dự phòng so tên không phân biệt hoa thường
  window.fxSame = function (a, m) {
    if (!a || !m) return false;
    if (m.id && a.id) return m.id === a.id;
    return String(a.username || "").toLowerCase() === String(m.user || "").toLowerCase();
  };
  var root = document.documentElement;
  var reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  function $(id) {
    return document.getElementById(id);
  } // ---------- Lưu thiết lập (an toàn khi storage bị chặn) ----------
  var KEY = "botafk.fx";
  var st = {
    liquid: false,
    amt: 45,
    anim: false
  };
  try {
    var raw = JSON.parse(localStorage.getItem(KEY) || "null");
    if (raw) {
      st.liquid = !!raw.liquid;
      st.amt = Number(raw.amt) || 45;
      st.anim = raw.anim === true && !reduce;
    }
  } catch (_) {}
  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(st));
    } catch (_) {}
  }
  var toastEl;
  var toastTimer;
  window.addEventListener("fx-toast", function (e) {
    toast(e.detail);
  });
  function toast(msg) {
    if (!toastEl) {
      toastEl = document.createElement("div");
      toastEl.className = "fx-toast";
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.classList.remove("show");
    }, 3800);
  }

  // ---------- Áp dụng thiết lập ----------
  function applyAnim() {
    root.classList.toggle("no-anim", !st.anim);
  }
  function applyAmt() {
    root.style.setProperty("--liq-pct", st.amt + "%");
    var v = $("fx-liquid-val");
    if (v) {
      v.textContent = st.amt + "%";
    }
  }
  function sendMain(obj) {
    try {
      console.log("@@FX@@" + JSON.stringify(obj));
    } catch (_) {}
  }
  function setLiquidClass(on, lite) {
    root.classList.toggle("liquid", on && !lite);
    root.classList.toggle("liquid-lite", on && !!lite);
    var row = $("fx-liquid-row");
    if (row) {
      row.classList.toggle("hidden", !on);
    }
  }

  // Main process trả kết quả (có hỗ trợ Windows 11 hay không)
  window.addEventListener("fx-liquid", function (e) {
    var d = e.detail || {};
    setLiquidClass(!!d.on, !!d.lite);
    var cb = $("fx-liquid");
    if (cb) {
      cb.checked = !!d.on;
    }
    st.liquid = !!d.on;
    save();
    if (d.msg) {
      toast(d.msg);
    }
  });
  function init() {
    applyAnim();
    applyAmt();
    var cbA = $("fx-anim");
    var cbL = $("fx-liquid");
    var amt = $("fx-liquid-amt");
    if (cbA) {
      cbA.checked = st.anim;
      cbA.addEventListener("change", function () {
        st.anim = cbA.checked;
        save();
        applyAnim();
        if (st.anim) {
          startLoop();
        }
      });
    }
    if (amt) {
      amt.value = st.amt;
      amt.addEventListener("input", function () {
        st.amt = Number(amt.value);
        applyAmt();
      });
      amt.addEventListener("change", save);
    }
    if (cbL) {
      cbL.checked = st.liquid;
      cbL.addEventListener("change", function () {
        if (cbL.checked) {
          sendMain({
            t: "liquid",
            on: true
          }); // chờ main xác nhận rồi mới đổi giao diện
        } else {
          setLiquidClass(false);
          st.liquid = false;
          save();
          sendMain({
            t: "liquid",
            on: false
          });
        }
      });
    }
    if (st.liquid) {
      sendMain({
        t: "liquid",
        on: true
      });
    }

    // Mở / đóng Cài đặt
    var modal = $("settings-modal");
    function open() {
      if (modal) {
        modal.classList.remove("hidden");
      }
    }
    function close() {
      if (modal) {
        modal.classList.add("hidden");
      }
    }
    var gear = $("btn-settings");
    if (gear) {
      gear.addEventListener("click", open);
    }
    if (modal) {
      modal.addEventListener("mousedown", function (e) {
        if (e.target === modal) {
          close();
        }
      });
    }
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && modal && !modal.classList.contains("hidden")) {
        close();
      }
    });
    var theme = $("btn-theme");
    if (theme) {
      theme.addEventListener("click", close);
    } // app.js tự mở hộp thoại Giao diện
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  // ---------- Hạt nổi (nhẹ: 30fps, tự dừng khi ẩn / mất focus / mở hộp thoại / Liquid) ----------
  var cv = $("fx-bg");
  var ctx = cv && cv.getContext("2d");
  var W = 0;
  var H = 0;
  var dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  var pts = [];
  var mouse = {
    x: -999,
    y: -999
  };
  var color = "110,168,255";
  var frame = 0;
  var running = false;
  var last = 0;
  var lite = (navigator.hardwareConcurrency || 4) <= 4;
  function parse(c) {
    c = (c || "").trim();
    var m = c.match(/^#([0-9a-f]{6})$/i);
    if (m) {
      return parseInt(m[1].slice(0, 2), 16) + "," + parseInt(m[1].slice(2, 4), 16) + "," + parseInt(m[1].slice(4, 6), 16);
    }
    m = c.match(/(\d+)[,\s]+(\d+)[,\s]+(\d+)/);
    if (m) {
      return m[1] + "," + m[2] + "," + m[3];
    } else {
      return null;
    }
  }
  function resize() {
    if (!cv) {
      return;
    }
    W = innerWidth;
    H = innerHeight;
    cv.width = W * dpr;
    cv.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var n = Math.max(18, Math.min(lite ? 30 : 48, Math.round(W * H / 28000)));
    while (pts.length < n) {
      pts.push({
        x: Math.random() * W,
        y: Math.random() * H,
        vx: (Math.random() - 0.5) * 0.35,
        vy: (Math.random() - 0.5) * 0.35,
        r: Math.random() * 1.5 + 0.6
      });
    }
    pts.length = n;
  }
  if (cv && !reduce) {
    addEventListener("resize", resize);
    resize();
    addEventListener("mousemove", function (e) {
      mouse.x = e.clientX;
      mouse.y = e.clientY;
    }, {
      passive: true
    });
  }
  var idle = false;
  function shouldRun() {
    return st.anim && !root.classList.contains("liquid") && !document.hidden && document.hasFocus() && !document.querySelector(".modal:not(.hidden)");
  }
  function startLoop() {
    if (!running && cv && !reduce) {
      running = true;
      requestAnimationFrame(loop);
    }
  }
  function loop(t) {
    if (!st.anim || reduce) {
      running = false;
      return;
    }
    if (frame++ % 15 === 0) {
      idle = !shouldRun();
      root.classList.toggle("paused", idle);
      var c = parse(getComputedStyle(root).getPropertyValue("--accent"));
      if (c) {
        color = c;
      }
    }
    if (idle || t - last < 33) {
      requestAnimationFrame(loop);
      return;
    } // ~30fps
    last = t;
    ctx.clearRect(0, 0, W, H);
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i];
      p.x += p.vx;
      p.y += p.vy;
      if (p.x < 0 || p.x > W) {
        p.vx *= -1;
      }
      if (p.y < 0 || p.y > H) {
        p.vy *= -1;
      }
      var dx = p.x - mouse.x;
      var dy = p.y - mouse.y;
      var d2 = dx * dx + dy * dy;
      if (d2 < 14000) {
        var f = (1 - d2 / 14000) * 0.6;
        p.x += dx * f * 0.03;
        p.y += dy * f * 0.03;
      }
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, 6.283);
      ctx.fillStyle = "rgba(" + color + ",.75)";
      ctx.fill();
      for (var j = i + 1; j < pts.length; j++) {
        var q = pts[j];
        var ax = p.x - q.x;
        var ay = p.y - q.y;
        var d = ax * ax + ay * ay;
        if (d < 12100) {
          ctx.strokeStyle = "rgba(" + color + "," + ((1 - d / 12100) * 0.22).toFixed(3) + ")";
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(q.x, q.y);
          ctx.stroke();
        }
      }
    }
    requestAnimationFrame(loop);
  }
  startLoop();

  // ---------- Đèn rọi theo chuột trên thẻ acc (giới hạn theo frame) ----------
  var pend = null;
  var rafId = 0;
  document.addEventListener("mousemove", function (e) {
    var card = e.target && e.target.closest ? e.target.closest(".card") : null;
    if (!card) {
      return;
    }
    pend = {
      c: card,
      x: e.clientX,
      y: e.clientY
    };
    if (rafId) {
      return;
    }
    rafId = requestAnimationFrame(function () {
      rafId = 0;
      if (!pend) {
        return;
      }
      var r = pend.c.getBoundingClientRect();
      pend.c.style.setProperty("--mx", pend.x - r.left + "px");
      pend.c.style.setProperty("--my", pend.y - r.top + "px");
      pend = null;
    });
  }, {
    passive: true
  });

  // ---------- Ripple khi bấm nút ----------
  document.addEventListener("pointerdown", function (e) {
    var b = e.target && e.target.closest ? e.target.closest(".btn") : null;
    if (!b || reduce || !st.anim) {
      return;
    }
    var r = b.getBoundingClientRect();
    var s = Math.max(r.width, r.height) * 2;
    var d = document.createElement("span");
    d.className = "fx-ripple";
    d.style.cssText = "width:" + s + "px;height:" + s + "px;left:" + (e.clientX - r.left - s / 2) + "px;top:" + (e.clientY - r.top - s / 2) + "px";
    b.appendChild(d);
    setTimeout(function () {
      d.remove();
    }, 700);
  });
})();


// ======================= Kiểu đăng nhập của acc =======================
(function () {
  'use strict';

  var form = document.getElementById("acc-form");
  var modal = document.getElementById("modal");
  if (!form || !modal) {
    return;
  }
  var MSG = "@@FX@@";
  function say(o) {
    try {
      console.log(MSG + JSON.stringify(o));
    } catch (_) {}
  }
  function fld(n) {
    return form.elements[n];
  }
  window.addEventListener("fx-auth", function (e) {
    var d = e.detail || {};
    var sel = fld("authmode");
    if (sel && fld("username") && String(fld("username").value).trim().toLowerCase() === String(d.user || "").toLowerCase()) {
      sel.value = d.mode || "auto";
    }
  });
  function onOpen() {
    var sel = fld("authmode");
    if (!sel) {
      return;
    }
    sel.value = "auto";
    setTimeout(function () {
      var u = String(fld("username").value || "").trim();
      var h = String(fld("host").value || "").trim();
      if (u && h) {
        say({
          t: "authget",
          user: u,
          host: h
        });
      }
    }, 150);
  }
  try {
    new MutationObserver(function () {
      if (!modal.classList.contains("hidden")) {
        onOpen();
      }
    }).observe(modal, {
      attributes: true,
      attributeFilter: ["class"]
    });
  } catch (_) {}
  form.addEventListener("submit", function () {
    var u = String(fld("username").value || "").trim();
    var h = String(fld("host").value || "").trim();
    var sel = fld("authmode");
    if (u && h && sel) {
      say({
        t: "auth",
        user: u,
        host: h,
        mode: sel.value
      });
    }
  }, true);
})();


// ======================= Giới hạn số dòng console (nhẹ RAM) =======================
(function () {
  'use strict';

  var logs = document.getElementById("logs");
  if (!logs || !window.MutationObserver) {
    return;
  }
  var MAX = 400;
  var busy = false;
  new MutationObserver(function () {
    if (busy) {
      return;
    }
    busy = true;
    requestAnimationFrame(function () {
      busy = false;
      var n = logs.childNodes.length;
      while (n-- > MAX) {
        logs.removeChild(logs.firstChild);
      }
    });
  }).observe(logs, {
    childList: true
  });
})();


/* ===== ui3.js ===== */
// Secret-AF v3: dựng lại bố cục bằng cách DI CHUYỂN các phần tử có sẵn (giữ nguyên ID + sự kiện) nên app.js / fx.js / extra.js vẫn chạy.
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
    var ph = document.getElementById('v3-photo');
    if (ph) { if (S.img) { ph.style.backgroundImage = 'url("' + S.img + '")'; ph.style.opacity = (S.imgDim / 100).toFixed(2); ph.hidden = false; } else { ph.style.backgroundImage = ''; ph.hidden = true; } }
    if (S.bgc) { H.style.setProperty('--bg', S.bgc); H.style.setProperty('--panel', S.panc || S.bgc); } else { H.style.removeProperty('--bg'); H.style.removeProperty('--panel'); } H.style.setProperty('--fs', S.fs + 'px'); H.style.setProperty('--r', S.r + 'px');
    try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (_) {}
  }
  var IC = {
    home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l9-8 9 8v10a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></svg>',
    set: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/></svg>',
    help: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7M12 17h.01"/></svg>'
  };
  // icon + mô tả + nhãn trạng thái cho từng nút chức năng (nút gốc giữ nguyên, chỉ thêm giao diện)
  var FNMAP = {
    autoeat: ['🍖', 'Tự ăn khi đói', 'TẮT', 'BẬT']
  };
  function deco(b) {
    if (b.querySelector('.v3-w')) return;
    var k = b.dataset.fn || b.dataset.fx, m = FNMAP[k]; if (!m) return;
    var t = b.textContent.trim();
    b.setAttribute('data-ic', m[0]); b.setAttribute('data-off', m[2]); b.setAttribute('data-on', m[3]);
    b.innerHTML = '<span class="v3-w"><b>' + esc(t) + '</b><small>' + esc(m[1]) + '</small></span>';
  }

  var page = 'home', startAt = 0;
  function go(p) {
    page = p;
    $$('.v3-n[data-p]').forEach(function (b) { b.classList.toggle('on', b.dataset.p === p); });
    $('#v3-home').classList.toggle('hidden', p !== 'home'); $('#v3-set').classList.toggle('hidden', p !== 'set');
    $('#v3-t').textContent = p === 'set' ? 'Cài đặt' : 'Trang chủ';
    $('#v3-s').textContent = p === 'set' ? 'Tùy chỉnh ứng dụng' : 'Tổng quan và điều khiển';
  }

  function build() {
    var main = $('#main'); if (!main || main.dataset.v3) return; main.dataset.v3 = '1';
    // lấy các phần tử cần giữ TRƯỚC khi xóa khung cũ
    var R = {};
    ['btn-add', 'cards', 'empty', 'side-empty', 'side-buttons', 'console-panel'].forEach(function (id) { R[id] = $('#' + id); });
    var setModal = $('#settings-modal'), themeModal = $('#theme-modal');
    var N = {
      anim: $('#fx-anim') && $('#fx-anim').closest('label'),
      liq: $('#fx-liquid') && $('#fx-liquid').closest('label'), liqRow: $('#fx-liquid-row'),
      prev: themeModal && $('.theme-preview', themeModal),
      c1: $('#th-accent') && $('#th-accent').closest('.theme-row'), c2: $('#th-accent2') && $('#th-accent2').closest('.theme-row'), rb: $('#th-rainbow') && $('#th-rainbow').closest('.theme-row'),
      bgT: $('#th-bg') && $('#th-bg').previousElementSibling, bg: $('#th-bg'), glass: $('#th-glass-row')
    };
    var v3 = el('div', 'v3');
    v3.innerHTML =
      '<aside class="v3-side"><div class="v3-brand"><img class="v3-logo" src="logo.png" alt=""><div><b>Secret-AF</b><small>v3.7.1</small></div></div>' +
      '<nav><button class="v3-n on" data-p="home">' + IC.home + 'Trang chủ</button><button class="v3-n" data-p="set">' + IC.set + 'Cài đặt</button><button class="v3-n" data-p="help">' + IC.help + 'Hướng dẫn</button></nav>' +
      '<div class="v3-sec">Tab acc game</div><div id="v3-accs" class="v3-accs"></div><div id="v3-addslot"></div></aside>' +
      '<div class="v3-main"><header class="v3-top"><div><h1 id="v3-t">Trang chủ</h1><p id="v3-s">Tổng quan và điều khiển</p></div><div class="v3-topr" id="v3-topr"></div></header><div id="v3-banner"></div>' +
      '<div class="v3-page" id="v3-home"><div class="v3-stats"><div class="v3-stat"><small>Chức năng đang bật</small><b id="v3-on">0 / 0</b></div><div class="v3-stat"><small>Acc đang chạy</small><b id="v3-run">0 / 0</b></div><div class="v3-stat"><small>Phiên làm việc</small><b id="v3-time">00:00:00</b></div></div>' +
      '<section class="v3-card"><h2>Chức năng của acc <small id="v3-who"></small></h2><p class="v3-hint">Chuột trái: bật/tắt · Chuột phải: mở cài đặt của chức năng</p><div id="v3-fnslot"></div></section><div id="v3-conslot"></div></div>' +
      '<div class="v3-page hidden" id="v3-set"><section class="v3-card"><div class="v3-tabs" id="v3-stabs" role="tablist"></div><div id="v3-sbody"></div></section></div></div>';
    var store = el('div', 'hidden'); store.id = 'v3-store';
    var old = el('aside', 'hidden'); old.id = 'sidebar';
    main.innerHTML = ''; main.appendChild(v3); main.appendChild(store); main.appendChild(old);
    // đưa phần tử cũ về chỗ mới
    if (R['btn-add']) $('#v3-addslot').appendChild(R['btn-add']);
    if (R['cards']) store.appendChild(R['cards']); if (R['empty']) store.appendChild(R['empty']);
    var fs = $('#v3-fnslot'); if (R['side-empty']) fs.appendChild(R['side-empty']); if (R['side-buttons']) fs.appendChild(R['side-buttons']);
    if (R['console-panel']) { var cp = R['console-panel']; cp.insertBefore(el('div', 'v3-ctitle', 'Nhật ký'), cp.firstChild); $('#v3-conslot').appendChild(cp); cp.classList.remove('hidden'); }
    if (!document.getElementById('v3-photo')) { var pe = el('div'); pe.id = 'v3-photo'; pe.hidden = true; document.body.insertBefore(pe, document.body.firstChild); }
    var lg = $('.v3-logo'); if (lg) lg.onerror = function () { lg.onerror = null; lg.src = 'logo.svg'; };
    $('#btn-settings') && ($('#btn-settings').style.display = 'none');
    buildSettings(N, setModal, themeModal);

    $$('.v3-n').forEach(function (b) {
      b.onclick = function () { if (b.dataset.p === 'help') { var h = $('.fn[data-fn="help"]'); if (h) h.click(); return; } go(b.dataset.p); };
    });
    var sb = $('#side-buttons');
    if (sb) { $$('.fn,.fx-fn', sb).forEach(deco); new MutationObserver(function () { $$('.fn,.fx-fn', sb).forEach(deco); stats(); }).observe(sb, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden'] }); }
    var cards = $('#cards');
    if (cards) { new MutationObserver(sched).observe(cards, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] }); rebuild(); }
    new MutationObserver(function () { if (!main.classList.contains('hidden') && !startAt) startAt = Date.now(); if (main.classList.contains('hidden')) startAt = 0; }).observe(main, { attributes: true, attributeFilter: ['class'] });
    if (!main.classList.contains('hidden')) startAt = Date.now();
    setInterval(tick, 1000); tick(); stats(); keyInfo();
  }

  // ---------- thẻ acc (đồng bộ từ #cards của app.js) ----------
  var raf = 0, auto = false;
  function sched() { if (!raf) raf = requestAnimationFrame(function () { raf = 0; rebuild(); }); }
  function act(card, label) { var bs = $$('button', card); for (var i = 0; i < bs.length; i++) if (bs[i].textContent.trim() === label) { bs[i].click(); return; } }
  function rebuild() {
    var box = $('#v3-accs'); if (!box) return; box.innerHTML = '';
    var cs = $$('#cards .card');
    if (!cs.length) box.appendChild(el('div', 'v3-noacc', 'Chưa có acc. Bấm “+ Thêm acc”.'));
    var sel = null;
    cs.forEach(function (c, i) {
      var h = $('h4', c), p = $('.pill', c), st = p ? p.textContent : '', cl = p ? p.className : '', on = c.classList.contains('selected'), run = c.classList.contains('running');
      if (on) sel = h ? h.textContent : '';
      var tone = /online|sellspawner|autofarm|automine/.test(cl) ? 'g' : /connecting|reconnecting/.test(cl) ? 'w' : /wrongpass|offline/.test(cl) ? 'r' : '';
      var b = el('button', 'v3-acc ' + tone + (on ? ' on' : ''), '<span class="dot"></span><span><b>' + esc(h ? h.textContent : '') + '</b><small>' + esc(st) + ' · ' + $$('.tag.on', c).length + ' chức năng</small></span>');
      b.style.animationDelay = i * 0.05 + 's';
      b.onclick = function () { c.click(); };
      box.appendChild(b);
    });
    $('#v3-who').textContent = sel ? '· ' + sel : '';
    if (cs.length && !sel && !auto) { auto = true; cs[0].click(); }
    stats();
  }
  // ---------- số liệu trang chủ ----------
  function stats() {
    var n = $('#v3-on'); if (!n) return;
    var bs = $$('#side-buttons .fn,#side-buttons .fx-fn').filter(function (b) { return !b.hidden && !/^(console|help|automine)$/.test(b.dataset.fn || '') && !b.classList.contains('locked') && b.dataset.fx !== 'cui' && b.dataset.fx !== 'esp'; });
    n.textContent = bs.filter(function (b) { return b.classList.contains('on'); }).length + ' / ' + bs.length;
  }
  function keyInfo() {
    var el = $('#v3-run'); if (!el) return;
    var cs = $$('#cards .card');
    el.textContent = cs.filter(function (c) { return c.classList.contains('running'); }).length + ' / ' + cs.length;
  }
  function tick() {
    var s = startAt ? Math.floor((Date.now() - startAt) / 1000) : 0, p = function (x) { return String(x).padStart(2, '0'); };
    var t = $('#v3-time'); if (t) t.textContent = p(s / 3600 | 0) + ':' + p(s / 60 % 60 | 0) + ':' + p(s % 60);
    keyInfo();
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
  function buildSettings(N, setModal, themeModal) {
    var P = {};
    var fx = el('div', 'v3-pn');
    if (N.anim) fx.appendChild(N.anim);
    fx.appendChild(sw('Nền aurora', 'Vệt sáng trôi chậm phía sau', S.aurora, function (v) { S.aurora = v ? 1 : 0; applyS(); }));
    fx.appendChild(sw('Hạt nổi', 'Chấm sáng bay lơ lửng', S.part, function (v) { S.part = v ? 1 : 0; applyS(); }));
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
      'theme-modal': ['🎨', 'Giao diện', 'Màu sắc và nền'],
      'help-modal': ['❔', 'Hướng dẫn', 'Cách sử dụng ứng dụng']
    };
    Object.keys(M).forEach(function (id) {
      var m = $('#' + id); if (!m) return;
      var c = id === 'modal' ? $('#acc-form') : $('.modal-card', m); if (!c) return;
      var h = $('h3', c); if (!h) return;
      c.classList.add('v3-mc'); h.dataset.ic = M[id][0]; h.dataset.sub = M[id][2];
      if (h.firstChild && h.firstChild.nodeType === 3) h.firstChild.nodeValue = M[id][1] + ' ';
    });
  }

  function init() { applyS(); fxCursor(); try { build(); } catch (e) { console.error('ui3 build', e); } applyS(); try { accForm(); } catch (e) { console.error(e); } try { modals(); } catch (e) { console.error(e); } go('home'); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();