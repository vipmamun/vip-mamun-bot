const fs = require('fs');
const path = require('path');
const DATA_FILE = process.env.BOT_DATA_FILE || path.join(__dirname, '..', 'data', 'groups.json');
// Premium English welcome/goodbye (v2.2.5). Preset as default TEXT, but
// default OFF: only groups where an admin runs .welcome on / .goodbye on
// (or .welcome en) ever receive them — never automatic everywhere.
// Placeholders: @user (mention), {group}, {count}/{members}.
// No VIP MAMUN credit/branding in welcome/goodbye (user asked: clean,
// member+group focused; branding elsewhere like menu stays).
const WELCOME_EN = [
  '╭══ 🎉 *WELCOME* 🎉 ══⊷',
  '┃ 🥳 Yayyy! @user is here!',
  '┃ 💎 Welcome to *{group}* ✨',
  '┃',
  '┃ 🌟 We are so happy to see you!',
  '┃ 👥 You are member number *{count}* 🎊',
  '┃ 😄 Smile, chat, and have fun with us.',
  '┃ 📜 Just follow the group rules,',
  '┃ 🤝 be kind, and enjoy every moment!',
  '┃ 🎈 Let the good times begin! 🎈',
  '╰════════════⊷',
].join('\n');
const GOODBYE_EN = [
  '╭══ 💔 *GOODBYE* 💔 ══⊷',
  '┃ 😢 @user has left us...',
  '┃ 💎 *{group}* will feel empty now.',
  '┃',
  '┃ 🌧️ Some goodbyes are hard to say.',
  '┃ 👥 Members remaining: *{count}*',
  '┃ 🥀 Thank you for every moment,',
  '┃ 💭 every laugh, every memory.',
  '┃ 🌙 Wherever you go, stay happy.',
  '┃ 🚪 Our door will always be open for you.',
  '╰════════════⊷',
].join('\n');
const OLD_WELCOME = '👋 Welcome @user to *{group}*! Please read the group rules and enjoy your stay. 🎉';
const OLD_GOODBYE = '👋 Goodbye @user, we will miss you!';
const DEFAULT_GROUP = () => ({
  welcome: { on: false, dp: false, text: WELCOME_EN },
  goodbye: { on: false, dp: false, text: GOODBYE_EN },
  antilink: true, antispam: false, antisticker: false, antistatus: true,
  antivoice: false, antimedia: false, antidelete: false,
  antibadword: false, badwords: [], warns: {}, botsuspects: {},
  // v2.2 anti suite: modes delete|warn|kick per protection, warn limit,
  // group rules, blocked country codes (antifake), autoadmin.
  antibot: false, antiemoji: false, antifake: false, antimention: false,
  antiModes: {}, warnLimit: 3, rules: '', fakeCodes: [], autoadmin: false, autoadminApplied: false,
});
const DEFAULT_USER = () => ({ xp: 0, coins: 0, lastDaily: 0, notes: [], todos: [], expenses: [], name: '' });
let cache = null, saveTimer = null, saving = false, saveAgain = false;
function load() {
  if (cache) return cache;
  try { cache = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); }
  catch { cache = { groups: {}, settings: {}, users: {} }; }
  if (!cache.groups) cache.groups = {};
  if (!cache.settings) cache.settings = {};
  if (!cache.users) cache.users = {};
  return cache;
}
// Debounced async save: never block message handling on disk I/O (50 users).
function save() { if (saveTimer) return; saveTimer = setTimeout(flush, 300); saveTimer.unref?.(); }
function flush() {
  saveTimer = null;
  if (saving) { saveAgain = true; return; }
  saving = true;
  const data = JSON.stringify(load());
  fs.mkdir(path.dirname(DATA_FILE), { recursive: true }, () => {
    fs.writeFile(DATA_FILE, data, () => { saving = false; if (saveAgain) { saveAgain = false; save(); } });
  });
}
function saveSync() { fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true }); fs.writeFileSync(DATA_FILE, JSON.stringify(load(), null, 2)); }
function getGroup(jid) {
  const db = load();
  if (!db.groups[jid]) { db.groups[jid] = DEFAULT_GROUP(); save(); }
  const g = db.groups[jid], d = DEFAULT_GROUP();
  for (const k of Object.keys(d)) if (g[k] === undefined) g[k] = d[k];
  // v2.2.5: upgrade untouched old default texts to premium English
  // (custom .setwelcome/.setgoodbye texts are never touched; on/off kept).
  if (g.welcome?.text === OLD_WELCOME || g.welcome?.text?.startsWith('╭══ ✨ *WELCOME*') ||
      (g.welcome?.text?.includes('*WELCOME*') && g.welcome.text.includes('VIP MAMUN Bot'))) g.welcome.text = WELCOME_EN;
  if (g.goodbye?.text === OLD_GOODBYE || g.goodbye?.text?.startsWith('╭══ 👋 *GOODBYE*') ||
      (g.goodbye?.text?.includes('*GOODBYE*') && g.goodbye.text.includes('VIP MAMUN Bot'))) g.goodbye.text = GOODBYE_EN;
  if (g.welcome && g.welcome.dp === undefined) g.welcome.dp = false;
  if (g.goodbye && g.goodbye.dp === undefined) g.goodbye.dp = false;
  return g;
}
function setGroup(jid, patch) { const g = getGroup(jid); Object.assign(g, patch); save(); return g; }
function getSetting(key, fallback) { const db = load(); return db.settings[key] !== undefined ? db.settings[key] : fallback; }
function setSetting(key, value) { load().settings[key] = value; save(); }
function getUser(id) {
  const db = load();
  if (!db.users[id]) { db.users[id] = DEFAULT_USER(); save(); }
  const u = db.users[id], d = DEFAULT_USER();
  for (const k of Object.keys(d)) if (u[k] === undefined) u[k] = d[k];
  return u;
}
function allUsers() { return load().users; }
module.exports = { load, save, flush, saveSync, getGroup, setGroup, getSetting, setSetting, getUser, allUsers, DEFAULT_GROUP, WELCOME_EN, GOODBYE_EN };
