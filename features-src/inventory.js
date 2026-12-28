// Inventory / open window: snapshot for the UI (only while it is on screen) and clicks from it.
'use strict';
const { segments, unnbt } = require('./text');

function createInventory({ getBot, send, log }) {
  let watched = false, timer = null, last = '', queue = Promise.resolve();

  const CHEST = /^(chest|trapped_chest|ender_chest|barrel)$|shulker_box$/;
  const comp = (item, type) => { const c = (item.components || []).find((x) => x.type === type); return c ? c.data : undefined; };
  function describe(bot, item) {
    if (!item) return null;
    const lang = bot.registry.language;
    const custom = comp(item, 'custom_name') || item.customName || comp(item, 'item_name');
    let label = custom ? segments(custom, lang, { c: '#ffffff' }) : [];
    if (!label.length) label = [{ t: item.displayName || item.name, c: '#ffffff' }];
    let lore = comp(item, 'lore') || item.customLore || [];
    lore = unnbt(lore);
    if (!Array.isArray(lore)) lore = [lore];
    let ench = item.enchants;
    if (ench && !Array.isArray(ench)) ench = ench.enchantments;
    return {
      name: item.name, count: item.count, label,
      lore: lore.map((l) => segments(l, lang, { c: '#aa00aa' })),
      ench: (ench || []).map((e) => (e.name || (bot.registry.enchantments[e.id] || {}).name || 'enchant') + ' ' + (e.lvl != null ? e.lvl : e.level)),
      durability: item.maxDurability ? Math.max(0, 1 - (item.durabilityUsed || 0) / item.maxDurability) : 1
    };
  }
  function safe(bot, item) {
    try { return describe(bot, item); }
    catch (e) { return item && { name: item.name, count: item.count, label: [{ t: item.displayName || item.name }], lore: [], ench: [], durability: 1 }; }
  }

  function snapshot(bot) {
    const w = bot.currentWindow, win = w || bot.inventory;
    const mainAt = w ? w.inventoryStart : 9, at = (a, z) => win.slots.slice(a, z).map((i) => safe(bot, i));
    return {
      top: w ? at(0, mainAt) : null,
      title: w ? segments(w.title, bot.registry.language) : [],
      armor: w ? null : [5, 6, 7, 8, 45].map((n) => ({ n, item: safe(bot, win.slots[n]) })),
      main: at(mainAt, mainAt + 27), hotbar: at(mainAt + 27, mainAt + 36), mainAt,
      held: mainAt + 27 + bot.quickBarSlot,
      cursor: safe(bot, win.selectedItem)
    };
  }
  function push() {
    const bot = getBot();
    if (!watched || !bot || !bot.inventory) return;
    try {
      const data = snapshot(bot), json = JSON.stringify(data);
      if (json !== last) { last = json; send({ type: 'fx', kind: 'inv', data }); }
    } catch (e) { log('Inventory lỗi: ' + e.message); }
  }

  async function openChest(bot) {
    const eye = bot.entity.position.offset(0, bot.entity.eyeHeight || 1.62, 0);
    const far = (p) => p.offset(0.5, 0.5, 0.5).distanceTo(eye);
    const near = bot.findBlocks({ matching: (b) => CHEST.test(b.name), maxDistance: 7, count: 256 })
      .filter((p) => far(p) <= 5).sort((a, b) => far(a) - far(b))[0];
    if (!near) return log('Không có rương nào trong tầm');
    if (bot.currentWindow) bot.closeWindow(bot.currentWindow);
    await bot.activateBlock(bot.blockAt(near));
  }

  async function act(o) {
    const bot = getBot();
    if (!bot || !bot.entity) return;
    const w = bot.currentWindow, win = w || bot.inventory, hotbarAt = w ? w.inventoryStart + 27 : 36;
    if (o.a === 'open') return openChest(bot);
    if (o.a === 'close') { if (w) bot.closeWindow(w); return; }
    if (!Number.isInteger(o.slot) || o.slot < 0 || o.slot >= win.slots.length) return;
    if (o.a === 'click') await bot.clickWindow(o.slot, o.button | 0, o.mode | 0);
    else if (o.a === 'hold') {
      if (o.slot >= hotbarAt && o.slot < hotbarAt + 9) bot.setQuickBarSlot(o.slot - hotbarAt);
      else if (!w && win.slots[o.slot]) await bot.equip(win.slots[o.slot], 'hand');
    }
  }

  return {
    attach() { last = ''; clearInterval(timer); timer = watched ? setInterval(push, 500) : null; },
    detach() { clearInterval(timer); timer = null; },
    command(o) {
      if (o.a === 'watch') {
        watched = !!o.on; last = '';
        clearInterval(timer); timer = watched ? setInterval(push, 500) : null;
        return push();
      }
      // one click at a time, in order
      queue = queue.then(() => Promise.race([act(o), new Promise((r) => setTimeout(r, 5000))])).catch((e) => log('Inventory: không thao tác được (' + e.message + ')')).then(push);
    }
  };
}
module.exports = { createInventory };
