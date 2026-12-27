// Always-on reconnect (linear backoff) + auto login. Runs inside the runner process.
'use strict';
const BASE_MS = 5000, STEP_MS = 3000, MAX_MS = 300000, LOGIN_AFTER_MS = 5000;

// kick reasons arrive as chat components (JSON or NBT): keep only the text
function plain(r) {
  if (typeof r === 'string') { try { r = JSON.parse(r); } catch (_) { return r; } }
  const out = [];
  (function walk(v, k) {
    if (typeof v === 'string') { if (k === 'text' || k === 'translate' || k === '') out.push(v); return; }
    if (!v || typeof v !== 'object') return;
    if (v.type && 'value' in v) return walk(v.value, k);
    for (const [key, val] of Object.entries(v)) walk(val, Array.isArray(v) ? k : key);
  })(r, '');
  return out.join('') || JSON.stringify(r);
}

function createReconnect({ log, send }) {
  let fails = 0, dropped = false, password = '', nextMs = BASE_MS;

  // runner.js owns the actual reconnect (with a doubling delay). Its 'end' handler runs
  // synchronously after ours, so we swap the delay of the timer it creates, only during that emit.
  function retimeRunner(ms) {
    const real = global.setTimeout;
    global.setTimeout = function (fn, d, ...rest) { return real(fn, d >= BASE_MS ? ms : d, ...rest); };
    process.nextTick(() => { global.setTimeout = real; });
  }
  // keep the runner's log line truthful
  const origSend = process.send;
  if (origSend) {
    process.send = function (m, ...rest) {
      if (m && m.type === 'log' && /kết nối lại sau/i.test(m.text)) {
        m = Object.assign({}, m, { text: m.text.replace(/sau \d+ giây/i, 'sau ' + nextMs / 1000 + ' giây') });
      }
      return origSend.call(process, m, ...rest);
    };
  }

  return {
    setPassword(p) { password = String(p || ''); },
    attach(b) {
      let kicked = '';
      b.on('kicked', (r) => { kicked = plain(r); });
      b.prependListener('end', (why) => {
        // server rate limit: back off harder
        if (/throttl|too (fast|many)|please wait/i.test(kicked)) fails += 5;
        nextMs = Math.min(MAX_MS, BASE_MS + STEP_MS * fails);
        fails++; dropped = true;
        send({ type: 'journal', kind: kicked ? 'kick' : 'disconnect', reason: (kicked || String(why || '')).slice(0, 300) });
        retimeRunner(nextMs);
      });
      b.once('spawn', () => {
        const relogin = dropped;
        fails = 0; dropped = false;
        if (!relogin || !password) return;
        const t = setTimeout(() => {
          try { b.chat('/login ' + password); log('Kết nối lại xong -> đã gửi /login'); } catch (_) {}
        }, LOGIN_AFTER_MS);
        b.once('end', () => clearTimeout(t));
      });
    }
  };
}
module.exports = { createReconnect, plain };
