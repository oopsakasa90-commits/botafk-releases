// Theme colours and background.
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);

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

  const change = (patch) => { Object.assign(theme, patch); saveTheme(); applyTheme(); };
  $('#th-accent').addEventListener('input', (e) => change({ accent: e.target.value, rainbow: false }));
  $('#th-accent2').addEventListener('input', (e) => change({ accent2: e.target.value, rainbow: false }));
  $('#th-rainbow').addEventListener('change', (e) => change({ rainbow: e.target.checked }));
  $('#th-glass').addEventListener('input', (e) => change({ glass: Number(e.target.value) }));
  $('#th-reset').addEventListener('click', () => change(Object.assign({}, DEFAULT_THEME)));
  document.querySelectorAll('#th-bg button[data-bg]').forEach((btn) => btn.addEventListener('click', () => change({ bg: btn.dataset.bg })));
  // the rainbow timer is stopped while the window is minimised
  document.addEventListener('visibilitychange', () => { if (theme.rainbow) { if (document.hidden) { clearInterval(rainbowTimer); rainbowTimer = null; } else applyTheme(); } });

  applyTheme();
})();
