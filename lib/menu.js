const store = require('./store');
function uptimeStr(startedAt) {
  const s = Math.floor((Date.now() - (startedAt || Date.now())) / 1000);
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m ${s % 60}s`;
}
const CAT_ICON = { AI:'🤖', ANIME:'🌸', CONVERTER:'🔄', DOWNLOADER:'⬇️', FUN:'🎭', GAMES:'🎮', GENERAL:'🏠', GROUP:'👥', INFO:'ℹ️', MEDIA:'🖼️', OWNER:'👑', REACTIONS:'💞', SEARCH:'🔎', TOOLS:'🛠️' };
function buildMenu(config, commands, userName = 'User', startedAt) {
  const unique = [...commands.values()].filter((c) => !c.aliasOf);
  const cats = {};
  for (const c of unique) (cats[c.cat] = cats[c.cat] || []).push(c.name);
  const order = ['AI','GENERAL','GROUP','DOWNLOADER','MEDIA','TOOLS','INFO','SEARCH','FUN','GAMES','ANIME','CONVERTER','REACTIONS','OWNER'];
  const ram = (process.memoryUsage().rss / 1024 / 1024).toFixed(0);
  const date = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit', hour12:true });
  let out = '';
  out += '╔══════════════════════╗\n';
  out += '   👑 *VIP MAMUN BOT* 👑\n';
  out += '   💎 _GOD LEVEL EDITION_ 💎\n';
  out += '╚══════════════════════╝\n';
  out += `╭─❖ *BOT INFO* ❖─╮\n`;
  out += `│ 🤖 Bot      : *${config.botName}*\n`;
  out += `│ 👑 Owner    : *${config.ownerName}*\n`;
  out += `│ ⚡ Commands : *${unique.length}+*\n`;
  out += `│ 🌐 Mode     : *${store.getSetting('mode', config.mode).toUpperCase()}*\n`;
  out += `│ 🔣 Prefix   : *${config.prefix}*\n`;
  out += `│ ⏱️ Uptime   : *${uptimeStr(startedAt)}*\n`;
  out += `│ 💾 RAM      : *${ram} MB*\n`;
  out += `│ 📅 Date     : *${date} IST*\n`;
  out += `│ 🙋 User     : *${userName}*\n`;
  out += `╰────────────────╯\n`;
  out += `✨ _Tap a command, King — example:_ *${config.prefix}ai hello* ✨\n`;
  for (const cat of order) {
    if (!cats[cat]) continue;
    out += `\n╭──〔 ${CAT_ICON[cat] || '✦'} *${cat}* 〕──✦\n`;
    const names = cats[cat].sort();
    // two commands per line = shorter, stylish menu
    for (let i = 0; i < names.length; i += 2) {
      out += `│ ${config.prefix}${names[i]}${names[i+1] ? '  •  ' + config.prefix + names[i+1] : ''}\n`;
    }
    out += `╰────────────────✦\n`;
  }
  out += `\n💎 *Made with love by ${config.ownerName}* 👑\n🌑 _Darkest World — Where Code Becomes Creation_`;
  return out;
}
module.exports = { buildMenu };
