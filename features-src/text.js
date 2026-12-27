// Chat components (JSON, NBT or legacy § codes) -> plain text / coloured segments. Names set by ItemEdit,
// anvils and plugins arrive in any of these shapes.
'use strict';
const NAMED = { black: '#000000', dark_blue: '#0000aa', dark_green: '#00aa00', dark_aqua: '#00aaaa', dark_red: '#aa0000', dark_purple: '#aa00aa', gold: '#ffaa00', gray: '#aaaaaa', dark_gray: '#555555', blue: '#5555ff', green: '#55ff55', aqua: '#55ffff', red: '#ff5555', light_purple: '#ff55ff', yellow: '#ffff55', white: '#ffffff' };
const CODES = Object.keys(NAMED);
const FLAGS = { l: 'b', o: 'i', n: 'u', m: 's' };
const NBT = new Set(['byte', 'short', 'int', 'long', 'float', 'double', 'string', 'list', 'compound', 'byteArray', 'intArray', 'longArray']);

function unnbt(v) {
  if (Array.isArray(v)) return v.map(unnbt);
  if (!v || typeof v !== 'object') return v;
  if (NBT.has(v.type) && 'value' in v) {
    if (v.type === 'compound') return unnbt(v.value);
    if (v.type === 'list') return (v.value.value || []).map((x) => unnbt({ type: v.value.type, value: x }));
    return v.value;
  }
  const o = {};
  for (const k of Object.keys(v)) o[k] = unnbt(v[k]);
  return o;
}

function legacy(s, style, out) {
  let st = Object.assign({}, style), t = '';
  const flush = () => { if (t) out.push(Object.assign({ t }, st)); t = ''; };
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== '§' || i + 1 >= s.length) { t += s[i]; continue; }
    flush();
    const c = s[++i].toLowerCase();
    const hex = c === 'x' && /^(§[0-9a-f]){6}/i.exec(s.slice(i + 1));
    if (hex) { st = { c: '#' + hex[0].replace(/§/g, '') }; i += 12; }
    else if (/[0-9a-f]/.test(c)) st = { c: NAMED[CODES[parseInt(c, 16)]] };
    else if (FLAGS[c]) st = Object.assign({}, st, { [FLAGS[c]]: true });
    else if (c === 'r') st = Object.assign({}, style);
  }
  flush();
}

function walk(v, style, lang, out, depth) {
  if (v == null || depth > 12) return;
  if (typeof v === 'string') return legacy(v, style, out);
  if (typeof v !== 'object') return legacy(String(v), style, out);
  if (Array.isArray(v)) return v.forEach((x) => walk(x, style, lang, out, depth + 1));
  const st = Object.assign({}, style);
  if (v.color) st.c = NAMED[v.color] || v.color;
  for (const [k, s] of [['bold', 'b'], ['italic', 'i'], ['underlined', 'u'], ['strikethrough', 's']]) if (k in v) st[s] = !!v[k] && v[k] !== 'false';
  if (v.text != null || v[''] != null) walk(v.text != null ? v.text : v[''], st, lang, out, depth + 1);
  else if (v.translate) {
    let n = 0;
    const args = v.with || [];
    String((lang && lang[v.translate]) || v.fallback || v.translate).split(/(%(?:\d+\$)?s)/).forEach((part) => {
      const m = /^%(?:(\d+)\$)?s$/.exec(part);
      if (m) walk(args[m[1] ? m[1] - 1 : n++], st, lang, out, depth + 1);
      else if (part) legacy(part, st, out);
    });
  }
  walk(v.extra, st, lang, out, depth + 1);
}

function segments(value, lang, style) {
  let v = value;
  if (typeof v === 'string' && /^\s*[[{"]/.test(v)) { try { v = JSON.parse(v); } catch (_) {} }
  const out = [];
  walk(unnbt(v), style || {}, lang, out, 0);
  return out;
}
const plain = (value, lang) => segments(value, lang).map((s) => s.t).join('') || (typeof value === 'string' ? value : JSON.stringify(value));
module.exports = { segments, plain, unnbt };
