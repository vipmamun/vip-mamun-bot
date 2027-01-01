const store = require('./store');
const { getBotMode } = require('./mode');
function uptimeStr(startedAt) {
  const s = Math.floor((Date.now() - (startedAt || Date.now())) / 1000);
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m ${s % 60}s`;
}
// Krishna-style boxed categories, VIP MAMUN branding. Display category is
// derived from the command so anti/view-once/sticker get their own boxes.
const CAT_ICON = {
  AI: '🤖', ANIME: '🌸', ANTI: '🛡️', CONVERTER: '🔄', DEVOTION: '🙏',
  DOWNLOADER: '📥', EPHOTO: '✨', FUN: '🎭', GAMES: '🎮', GENERAL: '🏠',
  GROUP: '👥', INFO: 'ℹ️', MEDIA: '🎞️', OWNER: '👑', REACTIONS: '💞',
  SEARCH: '🔎', STICKER: '🖼️', TOOLS: '🧰', UTILITY: '🛠️', 'VIEW-ONCE': '👁️',
};
const ORDER = ['AI', 'ANIME', 'ANTI', 'CONVERTER', 'DEVOTION', 'DOWNLOADER', 'EPHOTO',
  'FUN', 'GAMES', 'GENERAL', 'GROUP', 'INFO', 'MEDIA', 'OWNER', 'REACTIONS',
  'SEARCH', 'STICKER', 'TOOLS', 'UTILITY', 'VIEW-ONCE'];
const ANTI_NAMES = new Set(['antiall', 'autoadmin', 'panic', 'protection', 'rules', 'setrules', 'setwarn']);
function displayCat(c) {
  if (ANTI_NAMES.has(c.name) || c.name.startsWith('anti')) return 'ANTI';
  if (['vv', 'vv2', '😀', '😂'].includes(c.name)) return 'VIEW-ONCE';
  if (['attp', 'ttp', 'sticker'].includes(c.name)) return 'STICKER';
  return c.cat || 'GENERAL';
}
function grouped(commands) {
  const unique = [...commands.values()].filter((c) => !c.aliasOf);
  const cats = {};
  for (const c of unique) (cats[displayCat(c)] = cats[displayCat(c)] || []).push(c);
  for (const k of Object.keys(cats)) cats[k].sort((a, b) => a.name.localeCompare(b.name));
  return { unique, cats };
}
function headerBlock(config, commands, userName, startedAt, botPhone) {
  const { unique, cats } = grouped(commands);
  const ram = (process.memoryUsage().rss / 1024 / 1024).toFixed(0);
  const date = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true });
  return [
    '╭══ 👑 *𝐕𝐈𝐏 𝐌𝐀𝐌𝐔𝐍 𝐁𝐎𝐓* 💎 • ᴄᴏᴍᴍᴀɴᴅ ʟɪꜱᴛ ══⊷',
    `┃📦 ᴘᴀᴄᴋᴀɢᴇꜱ  : *${Object.keys(cats).length}*`,
    `┃🔧 ᴄᴏᴍᴍᴀɴᴅꜱ  : *${unique.length}*`,
    `┃👀 ᴘʀᴇꜰɪx   : *${config.prefix}*`,
    `┃👑 ᴏᴡɴᴇʀ    : *${config.ownerName}*`,
    `┃🌐 ᴍᴏᴅᴇ     : *${getBotMode(botPhone).toUpperCase()}*`,
    `┃⏱️ ᴜᴘᴛɪᴍᴇ   : *${uptimeStr(startedAt)}*`,
    `┃💾 ʀᴀᴍ      : *${ram} MB*`,
    `┃📅 ᴅᴀᴛᴇ     : *${date} IST*`,
    `┃🙋 ᴜꜱᴇʀ     : *${userName}*`,
    '╰════════════⊷',
  ].join('\n');
}
// Short premium caption for the .menu video (WhatsApp caption limit is
// ~1024 chars; the full menu follows as a text message).
function buildMenuCaption(config, commands, userName = 'User', startedAt, botPhone) {
  const { unique, cats } = grouped(commands);
  const lines = [
    '╭══ 👑 *𝐕𝐈𝐏 𝐌𝐀𝐌𝐔𝐍 𝐁𝐎𝐓* 💎 ══⊷',
    `┃🔧 *${unique.length} commands* • 📦 *${Object.keys(cats).length} packages*`,
    `┃👀 Prefix: *${config.prefix}* • 🌐 ${getBotMode(botPhone).toUpperCase()}`,
    `┃🙋 Welcome, *${userName}* King 👑`,
    '┃✨ Full premium menu নিচে 👇',
    '╰════════════⊷',
    '💎 _Darkest World — Where Code Becomes Creation_ 🌑',
  ];
  return lines.join('\n').slice(0, 1000);
}
function buildMenu(config, commands, userName = 'User', startedAt, onlyCat = '', botPhone) {
  const { cats } = grouped(commands);
  const want = String(onlyCat || '').toUpperCase().replace(/[^A-Z-]/g, '');
  let out = headerBlock(config, commands, userName, startedAt, botPhone) + '\n';
  let shown = 0;
  for (const cat of ORDER) {
    if (!cats[cat]) continue;
    if (want && cat !== want) continue;
    shown++;
    out += `\n╔══ ❖ ${CAT_ICON[cat] || '✦'} *${cat}* • ${cats[cat].length} ❖ ══╗\n`;
    const names = cats[cat].map((c) => c.name);
    // two commands per line = shorter, stylish menu
    for (let i = 0; i < names.length; i += 2) {
      out += `║ ✨ ${config.prefix}${names[i]}${names[i + 1] ? '  •  ' + config.prefix + names[i + 1] : ''}\n`;
    }
    out += '╚════════════════╝\n';
  }
  if (want && !shown) {
    out += `\n❌ Category "${want}" নেই।\n📦 Packages: ${ORDER.filter((c) => cats[c]).join(', ')}\n`;
  }
  out += `\n💡 *ᴛɪᴘ:* ${config.prefix}menu <package>  •  ${config.prefix}list = সব command + details`;
  out += `\n♡︎•━━━━━━━━━━━━•♡\n💎 *Made with love by ${config.ownerName}* 👑\n🌑 _Darkest World — Where Code Becomes Creation_`;
  return out;
}
module.exports = { buildMenu, buildMenuCaption, grouped, displayCat, ORDER, CAT_ICON };
