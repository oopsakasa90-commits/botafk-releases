'use strict';
const http = require('http');
const { SocksClient } = require('socks');

// Accepts type://user:pass@host:port, host:port:user:pass or host:port (default socks5).
function parseProxy(input) {
  let s = String(input || '').trim();
  if (!s) return null;
  let type = 'socks5', user = '', pass = '', host, port;
  const scheme = s.match(/^(socks5|socks4|socks|http):\/\//i);
  if (scheme) { type = scheme[1].toLowerCase().replace(/^socks$/, 'socks5'); s = s.slice(scheme[0].length); }
  const at = s.lastIndexOf('@');
  if (at >= 0) {
    const auth = s.slice(0, at), colon = auth.indexOf(':');
    user = colon < 0 ? auth : auth.slice(0, colon);
    pass = colon < 0 ? '' : auth.slice(colon + 1);
    [host, port] = s.slice(at + 1).split(':');
  } else {
    const parts = s.split(':');
    [host, port] = parts;
    user = parts[2] || '';
    pass = parts.slice(3).join(':');
  }
  port = Number(port);
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Proxy không hợp lệ: cần host:port');
  return { type, host, port, user, pass };
}

function openTunnel(proxy, host, port, timeout = 15000) {
  if (proxy.type === 'http') {
    return new Promise((resolve, reject) => {
      const headers = proxy.user ? { 'Proxy-Authorization': 'Basic ' + Buffer.from(`${proxy.user}:${proxy.pass}`).toString('base64') } : {};
      const req = http.request({ host: proxy.host, port: proxy.port, method: 'CONNECT', path: `${host}:${port}`, headers, timeout });
      req.on('connect', (res, socket) => {
        if (res.statusCode === 200) return resolve(socket);
        socket.destroy();
        reject(new Error('Proxy HTTP ' + res.statusCode));
      });
      req.on('timeout', () => req.destroy(new Error('Proxy timeout')));
      req.on('error', reject);
      req.end();
    });
  }
  return SocksClient.createConnection({
    command: 'connect', timeout,
    proxy: { host: proxy.host, port: proxy.port, type: proxy.type === 'socks4' ? 4 : 5, userId: proxy.user || undefined, password: proxy.pass || undefined },
    destination: { host, port },
  }).then((r) => r.socket);
}

async function checkProxy({ proxy, host, port } = {}) {
  const started = Date.now();
  try {
    const p = parseProxy(proxy);
    if (!p) return { ok: false, msg: 'Chưa nhập proxy.' };
    const socket = await openTunnel(p, String(host || '').trim(), Number(port) || 25565);
    socket.destroy();
    const ms = Date.now() - started;
    return { ok: true, ms, msg: `Proxy OK (${ms} ms)` };
  } catch (e) {
    return { ok: false, msg: e.message };
  }
}

module.exports = { parseProxy, checkProxy, openTunnel };
