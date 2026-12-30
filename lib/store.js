const fs = require('fs');
const path = require('path');

const DATA_FILE = process.env.BOT_DATA_FILE || path.join(__dirname, '..', 'data', 'groups.json');

const DEFAULT_GROUP = () => ({
  welcome: { on: true, text: '👋 Welcome @user to *{group}*! Please read the group rules and enjoy your stay. 🎉' },
  goodbye: { on: true, text: '👋 Goodbye @user, we will miss you!' },
  antilink: true,
  antispam: false,
  antisticker: false,
  antistatus: true,
  antivoice: false,
  antimedia: false,
  antidelete: false,
  warns: {}, // jid -> count
});

let cache = null;

function load() {
  if (cache) return cache;
  try {
    cache = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  } catch {
    cache = { groups: {}, settings: {} };
  }
  if (!cache.groups) cache.groups = {};
  if (!cache.settings) cache.settings = {};
  return cache;
}

function save() {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  fs.writeFileSync(DATA_FILE, JSON.stringify(load(), null, 2));
}

function getGroup(jid) {
  const db = load();
  if (!db.groups[jid]) {
    db.groups[jid] = DEFAULT_GROUP();
    save();
  }
  // merge defaults for older files
  const g = db.groups[jid];
  const d = DEFAULT_GROUP();
  for (const k of Object.keys(d)) if (g[k] === undefined) g[k] = d[k];
  return g;
}

function setGroup(jid, patch) {
  const g = getGroup(jid);
  Object.assign(g, patch);
  save();
  return g;
}

function getSetting(key, fallback) {
  const db = load();
  return db.settings[key] !== undefined ? db.settings[key] : fallback;
}

function setSetting(key, value) {
  load().settings[key] = value;
  save();
}

module.exports = { load, save, getGroup, setGroup, getSetting, setSetting, DEFAULT_GROUP };
