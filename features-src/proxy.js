// Proxy HTTP (CONNECT tunnel) — không phụ thuộc package ngoài, chỉ dùng module 'net' có sẵn của Node.
// Định dạng nhập từ UI: "host:port" hoặc "host:port:user:pass"
'use strict';
const net = require('net');

function parseProxy(str) {
  const s = String(str || '').trim();
  if (!s) return null; // không dùng proxy -> hợp lệ, không throw
  const parts = s.split(':');
  if (parts.length < 2) throw new Error('Định dạng proxy sai, cần host:port hoặc host:port:user:pass');
  const host = parts[0];
  const port = Number(parts[1]);
  const user = parts[2] || '';
  const pass = parts.slice(3).join(':') || '';
  if (!host || !port || Number.isNaN(port)) throw new Error('Định dạng proxy sai, cần host:port hoặc host:port:user:pass');
  return { host, port, user, pass };
}

// Mở kết nối TCP tới targetHost:targetPort thông qua proxy HTTP bằng CONNECT.
// Trả về net.Socket đã tunnel xong (để mineflayer/minecraft-protocol dùng làm socket thật).
function connectViaProxy(proxyObj, targetHost, targetPort) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(proxyObj.port, proxyObj.host);
    let done = false;
    let buf = '';

    const fail = (err) => {
      if (done) return;
      done = true;
      try { socket.destroy(); } catch (_) {}
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    socket.setTimeout(12000, () => fail(new Error('Proxy kết nối quá thời gian chờ (timeout)')));
    socket.once('error', fail);

    socket.once('connect', () => {
      let req = `CONNECT ${targetHost}:${targetPort} HTTP/1.1\r\nHost: ${targetHost}:${targetPort}\r\n`;
      if (proxyObj.user) {
        const auth = Buffer.from(`${proxyObj.user}:${proxyObj.pass || ''}`).toString('base64');
        req += `Proxy-Authorization: Basic ${auth}\r\n`;
      }
      req += 'Connection: Keep-Alive\r\n\r\n';
      socket.write(req);
    });

    function onData(chunk) {
      buf += chunk.toString('latin1');
      const idx = buf.indexOf('\r\n\r\n');
      if (idx === -1) {
        if (buf.length > 8192) fail(new Error('Phản hồi proxy quá dài/không hợp lệ'));
        return;
      }
      socket.removeListener('data', onData);
      socket.setTimeout(0);
      const statusLine = buf.slice(0, buf.indexOf('\r\n'));
      const m = /^HTTP\/\d\.\d\s+(\d+)/.exec(statusLine);
      if (!m || m[1] !== '200') {
        return fail(new Error('Proxy CONNECT thất bại: ' + (statusLine || 'không có phản hồi')));
      }
      done = true;
      resolve(socket);
    }
    socket.on('data', onData);
  });
}

// Dùng cho nút "Kiểm tra proxy" trên UI (qua IPC acc:checkProxy trong main.js).
async function checkProxy({ proxy, host, port }) {
  if (!String(proxy || '').trim()) return { ok: true, msg: 'Không dùng proxy.' };
  let p;
  try {
    p = parseProxy(proxy);
  } catch (e) {
    return { ok: false, msg: e.message };
  }
  try {
    const socket = await connectViaProxy(p, host, port);
    try { socket.destroy(); } catch (_) {}
    return { ok: true, msg: `Proxy OK, tới được ${host}:${port}` };
  } catch (e) {
    return { ok: false, msg: e.message };
  }
}

module.exports = { parseProxy, connectViaProxy, checkProxy };
