const store = require('./store');

function uptimeStr(startedAt) {
  const s = Math.floor((Date.now() - (startedAt || Date.now())) / 1000);
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m ${s % 60}s`;
}

function buildMenu(config, commands, userName = 'User', startedAt) {
  const unique = [...commands.values()].filter((c) => !c.aliasOf);
  const cats = {};
  for (const c of unique) (cats[c.cat] = cats[c.cat] || []).push(c.name);
  const order = ['AI', 'ANIME', 'CONVERTER', 'DOWNLOADER', 'FUN', 'GAMES', 'GENERAL', 'GROUP', 'INFO', 'MEDIA', 'OWNER', 'REACTIONS', 'SEARCH', 'TOOLS'];
  const ram = (process.memoryUsage().rss / 1024 / 1024 / 1024).toFixed(2);
  let out = `*╭─═══════════════⊷❍*\n`;
  out += `*┇*✾╭┉┉┉┉┉┉┉┉┉┉━┈᛭*\n`;
  out += `*┋❁┋. Bᴏᴛ ɴᴀᴍᴇ: ${config.botName}*\n`;
  out += `*┋❁┋. Cᴏᴍᴍᴀɴᴅs: ${unique.length}+*\n`;
  out += `*┋❁┋. Dᴇᴠᴇʟᴏᴩᴇʀ : ${config.developer} 👑*\n`;
  out += `*┋❁┋. Pʟᴀᴛғᴏʀᴍ: ${config.platform}*\n`;
  out += `*┋❁┋. Oᴡɴᴇʀ : ${config.ownerName} 👑*\n`;
  out += `*┋❁┋. Mᴏᴅᴇ: ${store.getSetting('mode', config.mode).toUpperCase()}*\n`;
  out += `*┋❁┋. Uᴘᴛɪᴍᴇ: ${uptimeStr(startedAt)}*\n`;
  out += `*┋❁┋. Pʀᴇꜰɪx: ${config.prefix}*\n`;
  out += `*┋❁┋. Rᴀᴍ: ${ram} GB*\n`;
  out += `*┋❁┋. Uꜱᴇʀ: ${userName}*\n`;
  out += `*┇*✾╰┉┉┉┉┉┉┉*\n*╰════════════════⍟*\n\n`;
  for (const cat of order) {
    if (!cats[cat]) continue;
    out += `*╭──〔 ${cat} 〕──✦*\n`;
    for (const name of cats[cat].sort()) out += `*┃ ▪* ${config.prefix}${name}\n`;
    out += `*╰────────────────✦*\n`;
  }
  out += `\n*~ Mᴀᴅᴇ Wɪᴛʜ Lᴏᴠᴇ Bʏ ♡${config.ownerName}♡*\nPᴏᴡᴇʀᴇᴅ ʙʏ ${config.botName}`;
  return out;
}

module.exports = { buildMenu };
