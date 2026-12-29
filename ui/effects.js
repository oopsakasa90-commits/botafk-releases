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
    if (!window.botafk || !window.botafk.setLiquid) return;
    window.botafk.setLiquid(obj.on).then(function (r) {
      window.dispatchEvent(new CustomEvent("fx-liquid", { detail: r }));
    });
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
