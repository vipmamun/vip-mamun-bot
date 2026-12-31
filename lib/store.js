const fs = require('fs');
const path = require('path');
const DATA_FILE = process.env.BOT_DATA_FILE || path.join(__dirname, '..', 'data', 'groups.json');
const DEFAULT_GROUP = () => ({
  welcome: { on: true, text: '👋 Welcome @user to *{group}*! Please read the group rules and enjoy your stay. 🎉' },
  goodbye: { on: true, text: '👋 Goodbye @user, we will miss you!' },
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
module.exports = { load, save, flush, saveSync, getGroup, setGroup, getSetting, setSetting, getUser, allUsers, DEFAULT_GROUP };
