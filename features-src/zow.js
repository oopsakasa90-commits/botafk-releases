// Login type "Zow": compass -> "[Chế Độ] → SKYBLOCK" -> SKYFREE (matched by item name). Runs in the runner process.
'use strict';
const { plain } = require('./text');

// server uses small-caps letters: map them back to a-z
const CAPS = 'ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡʏᴢғ', PLAIN = 'abcdefghijklmnopqrstuvwyzf';
const norm = (v) => (v ? plain(v) : '').replace(/§./g, '').normalize('NFC').toLowerCase()
  .replace(/./g, (c) => (CAPS.includes(c) ? PLAIN[CAPS.indexOf(c)] : c));
// item name: custom_name (anvil / ItemEdit) or the item_name component
const nameOf = (i) => norm(i.customName || ((i.components || []).find((c) => c.type === 'item_name') || {}).data);
const isSkyblock = (i) => /chế độ/.test(nameOf(i)) && /skyblock/.test(nameOf(i));
const isSkyfree = (i) => /skyfree(?!\s*\d)/.test(nameOf(i)); // not SKYFREE2
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// a click the server never confirms must not hang the whole sequence
const within = (p, ms) => Promise.race([p, sleep(ms).then(() => { throw new Error('server không phản hồi thao tác'); })]);

async function until(test, ms, alive) {
  for (const end = Date.now() + ms; Date.now() < end && alive(); await sleep(250)) {
    const v = test();
    if (v) return v;
  }
  return null;
}

function createZowLogin({ log }) {
  return {
    attach(bot, done) {
      let dead = false, packAt = 0;
      bot.on('resourcePack', () => { packAt = Date.now(); });
      bot.once('end', () => { dead = true; });
      const alive = () => !dead;
      const compass = () => bot.inventory.items().find((i) => i.name === 'compass');
      // item in the open GUI (not the player inventory) that matches
      const inGui = (test) => {
        const w = bot.currentWindow;
        return w && w.slots.slice(0, w.inventoryStart).find((i) => i && test(i));
      };

      async function openMenu() {
        for (let n = 0; n < 3 && alive(); n++) {
          if (!compass()) return null;
          await within(bot.equip(compass(), 'hand'), 5000);
          await sleep(500);
          bot.activateItem();
          const item = await until(() => inGui(isSkyblock), 5000, alive);
          if (item) return item;
        }
        return null;
      }
      // one pass through the menus; true once SKYFREE has been clicked
      async function pick() {
        if (bot.currentWindow) { bot.closeWindow(bot.currentWindow); await sleep(500); }
        const sky = await openMenu();
        if (!sky) { log('Zow: không thấy mục "[Chế Độ] → SKYBLOCK".'); return false; }
        await sleep(400);
        await within(bot.clickWindow(sky.slot, 0, 0), 5000);
        // next GUI is either a new window or the same one refilled
        const free = await until(() => inGui(isSkyfree), 8000, alive);
        if (!free) { log('Zow: không thấy mục SKYFREE.'); return false; }
        await sleep(400);
        packAt = 0;
        await within(bot.clickWindow(free.slot, 0, 0), 5000);
        log('Zow: đã chọn SKYFREE.');
        return true;
      }
      async function run() {
        // the compass only shows up once /login is accepted: wait for it as long as it takes
        while (alive() && !compass()) if (!await until(compass, 60000, alive) && alive()) log('Zow: vẫn chưa thấy la bàn, tiếp tục đợi.');
        await sleep(1000);
        for (let n = 1; alive(); n++) {
          let clicked = false;
          try { clicked = await pick(); } catch (e) { log('Zow lỗi: ' + e.message); }
          // success = the next server sends its resource pack within 4.5 s, or the compass is gone
          if (clicked && await until(() => packAt, 4500, alive)) break;
          if (!alive()) return;
          if (!compass()) break;
          log('Zow: chưa vào được server, làm lại (lần ' + (n + 1) + ')');
          await sleep(n < 10 ? 1500 : 10000); // slow down after many tries so the server does not kick for spam
        }
        await sleep(8000); // server transfer
        if (alive() && done) done();
      }
      bot.once('spawn', () => run().catch((e) => log('Zow lỗi: ' + e.message)));
    }
  };
}
module.exports = { createZowLogin };
