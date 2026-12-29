// Runner process: hosts every account of one group (they share mineflayer and the game data = much less RAM).
'use strict';
const { createAccount } = require('./account');

const accounts = new Map();
const send = (o) => { try { if (process.send) process.send(o); } catch (_) {} };
const idle = () => { if (!accounts.size) process.exit(0); };

process.on('message', (m) => {
  if (!m || !m.id) return;
  const a = accounts.get(m.id);
  if (m.type === 'start' && !a) {
    const acc = createAccount((o) => send(Object.assign(o, { id: m.id })), () => setTimeout(idle, 200));
    accounts.set(m.id, acc);
    acc.start(m.cfg);
  } else if (a && m.type === 'cmd') a.command(String(m.line || '').trim());
  else if (a && m.type === 'stop') { accounts.delete(m.id); a.stop(); }
});
process.on('disconnect', () => process.exit(0));
for (const ev of ['uncaughtException', 'unhandledRejection']) process.on(ev, (e) => { for (const a of accounts.values()) a.log('Lỗi không mong muốn:', (e && e.message) || e); });
