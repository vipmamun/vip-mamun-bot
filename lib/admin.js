// VIP MAMUN Bot — owner admin panel (v2.4.4: ultra-simple server-rendered login + ES5/XHR panel (WebView-safe), no skeleton/cache; broadcast to connected bot numbers' own DM)
// Password-protected (ADMIN_PASSWORD env), served at /admin.
// Shows ONLY bot-related activity: connected sessions/numbers, pairing
// requests, commands sent to the bot, errors/logs. It does NOT read or
// display connected users' private conversations with other people.
const crypto = require('crypto');
const activity = require('./activity');
const config = require('../config');
const pkg = require('../package.json');

const COOKIE = 'vm_admin';
const SESSION_MS = 12 * 60 * 60 * 1000;
const loginFails = new Map(); // ip -> {count, until}

function adminPassword() { return process.env.ADMIN_PASSWORD || ''; }
function sign(payload) {
  return crypto.createHmac('sha256', adminPassword()).update(payload).digest('base64url');
}
function makeToken() {
  const payload = Buffer.from(JSON.stringify({ exp: Date.now() + SESSION_MS })).toString('base64url');
  return payload + '.' + sign(payload);
}
function validToken(token) {
  if (!token || !adminPassword()) return false;
  const [payload, sig] = String(token).split('.');
  if (!payload || !sig) return false;
  const expected = sign(payload);
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return false;
  try { return JSON.parse(Buffer.from(payload, 'base64url').toString()).exp > Date.now(); } catch { return false; }
}
function cookieToken(req) {
  const m = String(req.headers.cookie || '').match(new RegExp(COOKIE + '=([^;]+)'));
  return m ? decodeURIComponent(m[1]) : '';
}
function passwordOk(given) {
  const pw = adminPassword();
  if (!pw || !given) return false;
  const a = crypto.createHash('sha256').update(String(given)).digest();
  const b = crypto.createHash('sha256').update(pw).digest();
  return crypto.timingSafeEqual(a, b);
}
function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0', 'Pragma':'no-cache', 'Expires':'0' });
  res.end(JSON.stringify(obj));
}

// Bot settings the owner may change from the panel (group scope only).
const BOOL_SETTINGS = ['antilink','antispam','antisticker','antistatus','antivoice',
  'antimedia','antidelete','antibadword','antibot','antiemoji','antifake','antimention','autoadmin'];
const digits = (v) => String(v || '').replace(/\D/g, '');
function groupSettingsView(g) {
  const out = { welcome: !!g.welcome?.on, welcomeDp: !!g.welcome?.dp,
    goodbye: !!g.goodbye?.on, goodbyeDp: !!g.goodbye?.dp, warnLimit: g.warnLimit || 3 };
  for (const k of BOOL_SETTINGS) out[k] = !!g[k];
  return out;
}
function applyGroupSettings(store, jid, patch) {
  if (!/@g\.us$/.test(String(jid || ''))) throw new Error('Invalid group id.');
  const g = store.getGroup(jid);
  for (const [k, v] of Object.entries(patch || {})) {
    if (k === 'welcome') { g.welcome.on = !!v; }
    else if (k === 'welcomeDp') { g.welcome.dp = !!v; if (v) g.welcome.on = true; }
    else if (k === 'goodbye') { g.goodbye.on = !!v; }
    else if (k === 'goodbyeDp') { g.goodbye.dp = !!v; if (v) g.goodbye.on = true; }
    else if (k === 'warnLimit') {
      const n = Math.round(Number(v));
      if (!(n >= 1 && n <= 10)) throw new Error('warnLimit must be 1-10.');
      g.warnLimit = n;
    }
    else if (BOOL_SETTINGS.includes(k)) {
      g[k] = !!v;
      // Turning autoadmin on from the panel applies the bundle next group event.
      if (k === 'autoadmin' && v) g.autoadminApplied = false;
    }
    else throw new Error('Unknown setting: ' + k);
  }
  store.save();
  groupCache = { at: 0, groups: [] };
  return groupSettingsView(g);
}
// Is this bot number a group admin in this metadata? Matches phone + lid ids.
function botAdminInMeta(meta, phone, sock) {
  const mine = new Set([digits(phone), digits(sock?.user?.id), digits(sock?.user?.lid)].filter(Boolean));
  return (meta.participants || []).some((pt) => pt.admin &&
    [pt.id, pt.lid, pt.phoneNumber, pt.jid].some((v) => mine.has(digits(v))));
}
function membersView(meta) {
  return (meta.participants || []).slice(0, 300).map((pt) => ({
    jid: pt.id || pt.jid || '', phone: digits(pt.phoneNumber || pt.id),
    admin: !!pt.admin, superAdmin: pt.admin === 'superadmin',
  })).filter((m) => m.jid);
}

let groupCache = { at: 0, groups: [] };
let groupFetchInFlight = null;
async function fetchGroups(pair, store, snap, force) {
  if (!force && groupCache.at && Date.now() - groupCache.at < 60000) return groupCache.groups;
  if (groupFetchInFlight) return groupFetchInFlight;
  groupFetchInFlight = fetchGroupsInner(pair, store, snap).finally(() => { groupFetchInFlight = null; });
  return groupFetchInFlight;
}
async function fetchGroupsInner(pair, store, snap) {
  const byJid = new Map();
  try {
    for (const [jid, g] of Object.entries(store.load().groups || {})) {
      byJid.set(jid, { jid, name: '', members: null, bot: '', bots: [], settings: groupSettingsView(g),
        welcome: !!g.welcome?.on, goodbye: !!g.goodbye?.on, antilink: !!g.antilink, antispam: !!g.antispam });
    }
  } catch {}
  await Promise.all([...(pair.sessions || [])].map(async ([phone, entry]) => {
    if (entry.status !== 'connected' || !entry.sock?.groupFetchAllParticipating) return;
    try {
      const all = await Promise.race([
        entry.sock.groupFetchAllParticipating(),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 3500)),
      ]);
      for (const meta of Object.values(all || {})) {
        const cur = byJid.get(meta.id) || { jid: meta.id, bots: [] };
        cur.name = meta.subject || cur.name || '';
        cur.members = meta.participants?.length ?? cur.members ?? null;
        cur.bot = phone;
        if (!cur.settings) { try { cur.settings = groupSettingsView(store.getGroup(meta.id)); } catch {} }
        cur.bots = (cur.bots || []).filter((b) => b.phone !== phone);
        cur.bots.push({ phone, botAdmin: botAdminInMeta(meta, phone, entry.sock),
          members: meta.participants?.length ?? null, memberList: membersView(meta) });
        byJid.set(meta.id, cur);
      }
    } catch (e) { activity.recordError('admin.groups ' + phone, e); }
  }));
  for (const g of byJid.values()) {
    const acts = snap.activity.filter((a) => a.chat === g.jid);
    g.commands = acts.length;
    g.commandErrors = acts.filter((a) => !a.ok).length;
    g.lastActivity = acts[0]?.at || 0;
    if (!g.name && acts[0]?.chatName) g.name = acts[0].chatName;
    g.botAdmin = (g.bots || []).some((b) => b.botAdmin);
    // memberList only needed in number detail; keep overview light
    g.botsLight = (g.bots || []).map(({ memberList, ...rest }) => rest);
  }
  const groups = [...byJid.values()].sort((a, b) => (b.lastActivity || 0) - (a.lastActivity || 0));
  groupCache = { at: Date.now(), groups };
  return groups;
}

async function numberDetail(phone) {
  phone = digits(phone);
  if (!phone) throw new Error('phone required');
  const pair = require('../pair');
  const store = require('./store');
  const snap = activity.snapshot();
  let sessions = [];
  try { sessions = pair.getSessionsInfo(); } catch {}
  const session = sessions.find((x) => x.phone === phone) || { phone, status: 'unknown', isMain: false, startedAt: 0 };
  const all = await Promise.race([fetchGroups(pair, store, snap, false), new Promise((r)=>setTimeout(()=>r(groupCache.groups||[]),4000))]);
  const groups = [];
  for (const g of all) {
    const mine = (g.bots || []).find((b) => b.phone === phone);
    if (!mine) continue;
    groups.push({ jid: g.jid, name: g.name, members: g.members, botAdmin: mine.botAdmin,
      memberList: mine.memberList || [], settings: g.settings, commands: g.commands,
      commandErrors: g.commandErrors, lastActivity: g.lastActivity });
  }
  groups.sort((a, b) => (b.botAdmin - a.botAdmin) || String(a.name).localeCompare(String(b.name)));
  const acts = snap.activity.filter((a) => digits(a.bot) === phone);
  return { phone, session, groups,
    stats: { groups: groups.length, adminGroups: groups.filter((g) => g.botAdmin).length,
      commands: acts.length, errors: acts.filter((a) => !a.ok).length },
    activity: acts.slice(0, 50),
    note: 'Group + bot activity only. Private chats are never read or shown.' };
}

// Leave group / promote member. Promote requires the bot to be group admin
// (checked live); leave works for any group this bot number is in.
async function groupAction({ action, jid, phone, member }) {
  phone = digits(phone);
  if (!/@g\.us$/.test(String(jid || ''))) throw new Error('Invalid group id.');
  const pair = require('../pair');
  const entry = pair.sessions?.get(phone);
  if (!entry || entry.status !== 'connected' || !entry.sock) throw new Error('Bot +' + phone + ' is not connected.');
  const sock = entry.sock;
  let meta = null;
  try { meta = await sock.groupMetadata(jid); } catch { throw new Error('Group not found for this bot number.'); }
  const botAdmin = botAdminInMeta(meta, phone, sock);
  if (action === 'leave') {
    await sock.groupLeave(jid);
    groupCache = { at: 0, groups: [] };
    activity.recordLog('log', `[admin] bot +${phone} left group ${meta.subject || jid}`);
    return { ok: true, action, jid, name: meta.subject || '' };
  }
  if (action === 'promote') {
    if (!botAdmin) throw new Error('Bot is not admin in this group, so it cannot promote anyone. Make the bot group admin first.');
    const want = digits(member);
    const pt = (meta.participants || []).find((x) =>
      [x.id, x.lid, x.phoneNumber, x.jid].some((v) => v === member || (want && digits(v) === want)));
    if (!pt) throw new Error('That member is not in this group.');
    if (pt.admin) throw new Error('That member is already an admin.');
    await sock.groupParticipantsUpdate(jid, [pt.id || pt.jid], 'promote');
    groupCache = { at: 0, groups: [] };
    activity.recordLog('log', `[admin] bot +${phone} promoted ${digits(pt.phoneNumber || pt.id)} in ${meta.subject || jid}`);
    return { ok: true, action, jid, name: meta.subject || '', member: digits(pt.phoneNumber || pt.id) };
  }
  throw new Error('Unknown action.');
}


// Broadcast to CONNECTED bot numbers' OWN self-DM only.
// Never sends to their contacts or groups: recipient is always the
// connected number itself (<phone>@s.whatsapp.net), sent from its own sock.
let broadcastRunning = false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function broadcastMessage(message, opts = {}) {
  const text = String(message || '').trim();
  if (!text) throw new Error('Message is empty.');
  if (text.length > 1000) throw new Error('Message too long (max 1000 characters).');
  if (broadcastRunning) throw new Error('A broadcast is already sending. Wait for it to finish.');
  const pair = opts.pair || require('../pair');
  const delayMs = opts.delayMs != null ? opts.delayMs
    : Math.max(500, Number(process.env.BROADCAST_DELAY_MS) || 2000); // rate-limit delay between numbers
  const targets = [];
  const seen = new Set();
  for (const [phone, entry] of pair.sessions || []) {
    const num = digits(phone);
    if (!num || num.length < 7 || num.length > 15 || seen.has(num)) continue;
    if (!entry || entry.status !== 'connected' || !entry.sock?.sendMessage) continue;
    seen.add(num);
    targets.push({ phone: num, sock: entry.sock });
  }
  if (!targets.length) throw new Error('No connected bot numbers to send to.');
  broadcastRunning = true;
  const results = [];
  try {
    for (let i = 0; i < targets.length; i++) {
      const t = targets[i];
      try {
        await t.sock.sendMessage(t.phone + '@s.whatsapp.net', { text }); // own self-DM only
        results.push({ phone: t.phone, ok: true });
      } catch (e) {
        results.push({ phone: t.phone, ok: false, error: String(e?.message || e).slice(0, 160) });
        activity.recordError('admin.broadcast +' + t.phone, e);
      }
      if (i < targets.length - 1 && delayMs > 0) await sleep(delayMs);
    }
  } finally { broadcastRunning = false; }
  const sent = results.filter((r) => r.ok).length;
  const failed = results.length - sent;
  // Log counts only, not message content.
  activity.recordLog('log', `[admin] broadcast to connected bot numbers own DM: sent ${sent}/${results.length}, failed ${failed}`);
  return { ok: failed === 0, total: results.length, sent, failed, results };
}

async function overview() {
  const pair = require('../pair'); // lazy: pair -> handler cycle guard
  const store = require('./store');
  const snap = activity.snapshot();
  let sessions = [];
  try { sessions = pair.getSessionsInfo(); } catch (e) { activity.recordError('admin.sessions', e); }
  // Never block the panel on WhatsApp group fetch (that caused endless
  // loading spinner): serve cache instantly, refresh in background.
  let groups = groupCache.groups || [];
  if (!groupCache.at || Date.now() - groupCache.at >= 60000) {
    fetchGroups(pair, store, snap).catch(() => {});
    if (!groupCache.at) {
      groups = await Promise.race([
        fetchGroups(pair, store, snap).catch(() => []),
        new Promise((r) => setTimeout(() => r(groupCache.groups || []), 2500)),
      ]);
    }
  }
  const cmds = snap.activity;
  return {
    bot: {
      name: config.botName, version: pkg.version, mode: config.mode, prefix: config.prefix,
      uptimeSec: Math.floor(process.uptime()), startedAt: snap.startedAt,
      owners: config.ownerNumbers, memoryMB: Math.round(process.memoryUsage().rss / 1048576),
      waBrowser: process.env.WA_BROWSER || 'android',
    },
    stats: {
      connected: sessions.filter((s) => s.status === 'connected').length,
      sessions: sessions.length,
      commands: cmds.length,
      errors: snap.errors.length,
      pairs: snap.pairs.length,
      groups: groups.length,
    },
    sessions, groups: groups.map((g) => ({ ...g, bots: g.botsLight || [], botsLight: undefined })),
    activity: cmds.slice(0,50), pairs: snap.pairs.slice(0,30), errors: snap.errors.slice(0,30), logs: snap.logs.slice(0,30),
    note: 'Bot activity only — commands sent to the bot. Private chats of connected users are never read or shown. History resets on redeploy (Railway storage is temporary).',
  };
}

const PAGE = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>VIP MAMUN Admin</title>
<style>
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
body{margin:0;font-family:system-ui,sans-serif;background:#070b12;color:#e8eef7;overflow-x:hidden}
body::before{content:'';position:fixed;inset:0;pointer-events:none;z-index:0;
 background:radial-gradient(600px 300px at 20% -5%,rgba(245,197,66,.13),transparent 60%),
 radial-gradient(700px 400px at 90% 0%,rgba(60,110,255,.12),transparent 60%),
 radial-gradient(500px 500px at 50% 110%,rgba(245,197,66,.07),transparent 60%);
 animation:glowMove 9s ease-in-out infinite alternate}
@keyframes glowMove{from{opacity:.6;transform:translateY(0)}to{opacity:1;transform:translateY(24px)}}
#app{position:relative;z-index:1}
header{position:sticky;top:0;padding:16px;border-bottom:1px solid #2a3c5e;z-index:5;overflow:hidden;
 background:linear-gradient(120deg,#0d1526,#16264a,#3a2c07,#101d33,#0d1526);background-size:300% 300%;
 animation:headerFlow 8s ease infinite;box-shadow:0 6px 24px rgba(0,0,0,.45)}
@keyframes headerFlow{0%{background-position:0% 50%}50%{background-position:100% 50%}100%{background-position:0% 50%}}
h1{margin:0;font-size:20px;animation:slideDown .6s cubic-bezier(.2,.9,.3,1.2) both}
@keyframes slideDown{from{opacity:0;transform:translateY(-18px)}to{opacity:1;transform:none}}
.crown{display:inline-block;animation:crownBob 2.2s ease-in-out infinite;filter:drop-shadow(0 0 8px rgba(245,197,66,.75))}
@keyframes crownBob{0%,100%{transform:translateY(0) rotate(-4deg) scale(1)}50%{transform:translateY(-5px) rotate(4deg) scale(1.14)}}
.gold{background:linear-gradient(100deg,#f5c542 20%,#fff3c4 40%,#f5c542 60%);background-size:200% 100%;
 -webkit-background-clip:text;background-clip:text;color:transparent;animation:shimmer 2.6s linear infinite}
@keyframes shimmer{from{background-position:200% 0}to{background-position:-200% 0}}
.sub{color:#8fa3bf;font-size:12px;margin-top:4px;display:flex;align-items:center;gap:7px;flex-wrap:wrap}
.dot{width:9px;height:9px;border-radius:50%;background:#2ecc71;box-shadow:0 0 0 0 rgba(46,204,113,.7);animation:pulse 1.8s infinite}
@keyframes pulse{70%{box-shadow:0 0 0 9px rgba(46,204,113,0)}100%{box-shadow:0 0 0 0 rgba(46,204,113,0)}}
main{padding:14px;max-width:900px;margin:auto}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(100px,1fr));gap:10px;margin-bottom:14px}
.card{background:linear-gradient(160deg,#101b31,#0b1322);border:1px solid #24365a;border-radius:16px;padding:14px;text-align:center;
 animation:cardIn .65s cubic-bezier(.2,.9,.3,1.25) both;transition:transform .25s,border-color .25s,box-shadow .25s;position:relative;overflow:hidden}
.card::after{content:'';position:absolute;top:0;left:-80%;width:55%;height:100%;transform:skewX(-22deg);
 background:linear-gradient(90deg,transparent,rgba(255,233,168,.14),transparent);animation:sheen 4.5s ease-in-out infinite}
@keyframes sheen{0%,55%{left:-80%}85%,100%{left:130%}}
.card:hover,.card:active{transform:translateY(-4px) scale(1.03);border-color:#f5c542;box-shadow:0 10px 26px rgba(245,197,66,.18)}
.card:nth-child(1){animation-delay:.02s}.card:nth-child(2){animation-delay:.09s}.card:nth-child(3){animation-delay:.16s}
.card:nth-child(4){animation-delay:.23s}.card:nth-child(5){animation-delay:.30s}.card:nth-child(6){animation-delay:.37s}
@keyframes cardIn{from{opacity:0;transform:translateY(26px) scale(.92)}to{opacity:1;transform:none}}
.card b{font-size:26px;display:block;color:#f5c542;text-shadow:0 0 16px rgba(245,197,66,.45)}
.card span{color:#8fa3bf;font-size:11px;text-transform:uppercase;letter-spacing:.5px}
section{background:linear-gradient(165deg,#0f1930,#0a1220);border:1px solid #1e2c47;border-radius:16px;padding:14px;margin-bottom:14px;
 animation:cardIn .7s cubic-bezier(.2,.9,.3,1.15) both;box-shadow:0 8px 22px rgba(0,0,0,.35)}
section:nth-of-type(1){animation-delay:.08s}section:nth-of-type(2){animation-delay:.16s}
section:nth-of-type(3){animation-delay:.24s}section:nth-of-type(4){animation-delay:.32s}
section:nth-of-type(5){animation-delay:.40s}section:nth-of-type(6){animation-delay:.48s}
h2{margin:0 0 10px;font-size:15px}
textarea{width:100%;min-height:96px;resize:vertical;padding:12px;border-radius:12px;border:1px solid #2a3c5e;background:#0a1120;color:#e8eef7;font-size:15px;margin-bottom:12px;font-family:inherit}
textarea:focus{outline:none;border-color:#f5c542;box-shadow:0 0 0 3px rgba(245,197,66,.22)}
button:disabled{opacity:.55;cursor:wait}
input{width:100%;padding:12px;border-radius:12px;border:1px solid #2a3c5e;background:#0a1120;color:#e8eef7;font-size:15px;margin-bottom:12px;
 transition:border-color .25s,box-shadow .25s;animation:cardIn .5s both}
input:focus{outline:none;border-color:#f5c542;box-shadow:0 0 0 3px rgba(245,197,66,.22)}
.row{display:flex;gap:10px;align-items:flex-start;padding:9px 6px;border-bottom:1px solid #16233c;font-size:13px;border-radius:10px;
 animation:rowIn .5s ease both;transition:background .2s,transform .2s}
.row:hover{background:rgba(245,197,66,.05);transform:translateX(4px)}
@keyframes rowIn{from{opacity:0;transform:translateX(-16px)}to{opacity:1;transform:none}}
.row:last-child{border:0}.grow{flex:1;min-width:0;word-break:break-word}
.mut{color:#8fa3bf;font-size:11px}.ok{color:#2ecc71}.bad{color:#ff5c6c}.warn{color:#f5c542}
.pill{font-size:10px;padding:2px 9px;border-radius:99px;background:#16233c;white-space:nowrap;border:1px solid #24365a}
.pill.ok{border-color:rgba(46,204,113,.5);animation:pulse 2.2s infinite}
button{width:100%;padding:13px;border:0;border-radius:12px;position:relative;overflow:hidden;
 background:linear-gradient(120deg,#f5c542,#e09f1f,#ffe9a8,#e09f1f);background-size:250% 100%;
 color:#1a1200;font-weight:800;font-size:15px;cursor:pointer;animation:btnFlow 3.5s ease infinite;
 transition:transform .15s,box-shadow .25s;box-shadow:0 6px 20px rgba(245,197,66,.28)}
@keyframes btnFlow{0%{background-position:0% 50%}50%{background-position:100% 50%}100%{background-position:0% 50%}}
button:hover{box-shadow:0 10px 28px rgba(245,197,66,.45)}
button:active{transform:scale(.965)}
.ripple{position:absolute;border-radius:50%;background:rgba(255,255,255,.55);transform:scale(0);pointer-events:none;animation:rip .6s ease-out forwards}
@keyframes rip{to{transform:scale(4);opacity:0}}
.login{max-width:380px;margin:11vh auto;padding:0 14px}
.login section{animation:loginIn .8s cubic-bezier(.2,.9,.3,1.3) both;text-align:center;padding:26px 20px;
 border-color:rgba(245,197,66,.45);box-shadow:0 18px 50px rgba(0,0,0,.55),0 0 34px rgba(245,197,66,.14)}
@keyframes loginIn{from{opacity:0;transform:translateY(44px) scale(.9)}to{opacity:1;transform:none}}
.bigcrown{font-size:58px;display:block;animation:crownBob 2.2s ease-in-out infinite;filter:drop-shadow(0 6px 18px rgba(245,197,66,.6))}
.shake{animation:shake .45s ease}
@keyframes shake{0%,100%{transform:none}20%{transform:translateX(-9px)}40%{transform:translateX(9px)}60%{transform:translateX(-6px)}80%{transform:translateX(6px)}}
.skel{height:74px;border-radius:16px;margin-bottom:12px;border:1px solid #1e2c47;
 background:linear-gradient(100deg,#0d1626 40%,#1a2a4a 50%,#0d1626 60%);background-size:220% 100%;animation:skel 1.25s linear infinite}
@keyframes skel{from{background-position:200% 0}to{background-position:-200% 0}}
.sndbtn{margin-left:auto;background:rgba(245,197,66,.12);border:1px solid rgba(245,197,66,.5);color:#f5c542;
 border-radius:99px;padding:4px 12px;font-size:12px;font-weight:700;cursor:pointer;width:auto;animation:none;box-shadow:none}
a{color:#f5c542}
.clickable{cursor:pointer}
.toggle{display:flex;align-items:center;gap:8px;padding:7px 0;border-bottom:1px solid #16233c;font-size:13px}
.toggle:last-child{border:0}
.switch{margin-left:auto;position:relative;width:46px;height:26px;flex:none}
.switch input{opacity:0;width:0;height:0;margin:0}
.slider{position:absolute;inset:0;background:#24365a;border-radius:99px;transition:.25s;cursor:pointer}
.slider:before{content:'';position:absolute;width:20px;height:20px;left:3px;top:3px;background:#8fa3bf;border-radius:50%;transition:.25s}
.switch input:checked + .slider{background:linear-gradient(120deg,#f5c542,#e09f1f)}
.switch input:checked + .slider:before{transform:translateX(20px);background:#1a1200}
.gcard{border:1px solid #24365a;border-radius:14px;padding:12px;margin-bottom:12px;background:rgba(10,17,32,.55)}
.gcard h3{margin:0 0 4px;font-size:14px}
.btnrow{display:flex;gap:8px;margin-top:10px;flex-wrap:wrap}
.btnrow button{width:auto;flex:1;min-width:130px;padding:10px;font-size:13px}
button.danger{background:linear-gradient(120deg,#ff5c6c,#c92a3a);color:#fff;box-shadow:0 6px 20px rgba(255,92,108,.3)}
button.ghost{background:#16233c;color:#e8eef7;border:1px solid #2a3c5e;box-shadow:none;animation:none}
select{flex:2;min-width:160px;padding:10px;border-radius:12px;border:1px solid #2a3c5e;background:#0a1120;color:#e8eef7;font-size:13px}
.backbtn{width:auto;padding:8px 16px;font-size:13px;margin-bottom:12px}
@media (prefers-reduced-motion:reduce){*{animation-duration:.01s!important;animation-iteration-count:1!important;transition-duration:.01s!important}}
</style></head><body>
<div id="app"><main><div class="skel"></div><div class="skel"></div><div class="skel"></div></main></div>
<script>
const app=document.getElementById('app');
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const time=t=>new Date(t).toLocaleString('en-IN',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'});
async function fetchT(url,opts,ms){const c=('AbortController' in window)?new AbortController():null;const t=c?setTimeout(()=>c.abort(),ms||10000):null;
 try{return await fetch(url,Object.assign({},opts||{},c?{signal:c.signal}:{}))}finally{if(t)clearTimeout(t)}}
function loadError(msg){app.innerHTML='<div class="login"><section><span class="bigcrown">👑</span><h1>VIP MAMUN <span class="gold">Admin</span></h1><p class="bad">'+esc(msg)+'</p><button onclick="location.reload()">🔄 Retry</button><p class="mut">Internet slow hole ektu wait kore retry koro.</p></section></div>'}
window.addEventListener('error',function(){if(!data&&!document.getElementById('pw'))loadError('Panel load hote problem holo.')});
let data=null,query='',detail=null,detailPhone='',broadcastText='',broadcastStatus='',broadcastSending=false,soundOn=(()=>{try{return localStorage.getItem('vm_snd')==='1'}catch(e){return false}})(),firstRender=true;
let actx=null;
function beep(f,d,type,g,delay){
  if(!soundOn)return;
  try{
    actx=actx||new (window.AudioContext||window.webkitAudioContext)();
    const t0=actx.currentTime+(delay||0),o=actx.createOscillator(),v=actx.createGain();
    o.type=type||'sine';o.frequency.setValueAtTime(f,t0);
    v.gain.setValueAtTime(0.0001,t0);v.gain.exponentialRampToValueAtTime(g||0.12,t0+0.02);
    v.gain.exponentialRampToValueAtTime(0.0001,t0+(d||0.18));
    o.connect(v);v.connect(actx.destination);o.start(t0);o.stop(t0+(d||0.18)+0.05);
  }catch(e){}
}
const sndTap=()=>beep(1244,0.09,'sine',0.07);
const sndOk=()=>{[523,659,784,1047].forEach((f,i)=>beep(f,0.35,'sine',0.11,i*0.09))};
const sndBad=()=>{beep(392,0.25,'triangle',0.11);beep(311,0.35,'triangle',0.11,0.15)};
function toggleSound(){soundOn=!soundOn;try{localStorage.setItem('vm_snd',soundOn?'1':'0')}catch(e){};if(soundOn)sndOk();render()}
document.addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b)return;sndTap();
  const r=b.getBoundingClientRect(),s=document.createElement('span');s.className='ripple';
  const d=Math.max(r.width,r.height);s.style.width=s.style.height=d+'px';
  s.style.left=(e.clientX-r.left-d/2)+'px';s.style.top=(e.clientY-r.top-d/2)+'px';
  b.appendChild(s);setTimeout(()=>s.remove(),650);
});
function countUp(){
  document.querySelectorAll('.card b[data-n]').forEach(el=>{
    const target=+el.dataset.n,t0=performance.now(),dur=750;
    const step=now=>{const p=Math.min(1,(now-t0)/dur),e=1-Math.pow(1-p,3);
      el.textContent=Math.round(target*e);if(p<1)requestAnimationFrame(step)};
    requestAnimationFrame(step);
  });
}
function loginPage(msg){
  app.innerHTML='<div class="login"><section id="lcard"><span class="bigcrown">👑</span><h1>VIP MAMUN <span class="gold">Admin</span></h1>'+
  '<p class="sub" style="justify-content:center">Owner only. Enter admin password.</p>'+
  '<input id="pw" type="password" placeholder="Admin password" autocomplete="current-password">'+
  '<button onclick="doLogin()">✨ Login</button>'+(msg?'<p class="bad">'+esc(msg)+'</p>':'')+'</section></div>';
  if(msg){sndBad();const c=document.getElementById('lcard');c.classList.add('shake')}
  document.getElementById('pw').addEventListener('keydown',e=>{if(e.key==='Enter')doLogin()});
}
async function doLogin(){
  const pw=document.getElementById('pw').value;
  let r;try{r=await fetchT('/admin/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:pw})},10000)}
  catch(e){return loginPage('Network slow — abar try koro')}
  const d=await r.json().catch(()=>({}));
  if(!r.ok)return loginPage(d.error||'Login failed');
  sndOk();load();
}

const SETTING_LABELS=[['welcome','👋 Welcome'],['welcomeDp','🖼️ Welcome DP'],['goodbye','💔 Goodbye'],['goodbyeDp','🖼️ Goodbye DP'],
['antilink','🔗 Antilink'],['antispam','🚫 Antispam'],['antisticker','🏷️ Anti-sticker'],['antistatus','📸 Anti-status'],
['antivoice','🎤 Anti-voice'],['antimedia','🖼️ Anti-media'],['antidelete','🗑️ Anti-delete'],['antibadword','🤬 Anti-badword'],
['antibot','🤖 Anti-bot'],['antiemoji','😀 Anti-emoji'],['antifake','🌍 Anti-fake'],['antimention','@ Anti-mention'],['autoadmin','🛡️ Auto-admin bundle']];
async function openNumber(phone){
  detailPhone=phone;detail=null;renderDetailLoading();
  const r=await fetchT('/admin/api/number?phone='+encodeURIComponent(phone),null,12000);
  if(!r.ok){alert('Could not load number detail');detailPhone='';render();return}
  detail=await r.json();renderDetail();
}
function renderDetailLoading(){
  app.innerHTML='<main><button class="backbtn ghost" onclick="closeDetail()">← Back</button><div class="skel"></div><div class="skel"></div></main>';
}
function closeDetail(){detail=null;detailPhone='';render()}
async function setSetting(jid,key,val,el){
  const r=await fetchT('/admin/api/group-settings',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({jid,settings:{[key]:val}})});
  const d=await r.json().catch(()=>({}));
  if(!r.ok){alert(d.error||'Setting save failed');if(el)el.checked=!val;sndBad();return}
  sndOk();
  const g=detail&&detail.groups.find(x=>x.jid===jid);if(g)g.settings=d.settings;
  if(key==='welcomeDp'||key==='goodbyeDp')renderDetail();
}
async function groupAction(action,jid,btn){
  let member='';
  if(action==='promote'){
    const sel=document.getElementById('promote-'+CSS.escape(jid));
    member=sel?sel.value:'';
    if(!member){alert('Choose a member first');return}
    if(!confirm('Promote +'+member+' to group admin?'))return;
  }else if(!confirm('Bot will LEAVE this group. Are you sure?'))return;
  if(btn)btn.disabled=true;
  const r=await fetchT('/admin/api/group-action',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({action,jid,phone:detailPhone,member})});
  const d=await r.json().catch(()=>({}));
  if(!r.ok){alert(d.error||'Action failed');sndBad();if(btn)btn.disabled=false;return}
  sndOk();alert(action==='leave'?'Bot left the group ✅':'Member promoted to admin ✅');
  openNumber(detailPhone);
}
function renderDetail(){
  if(!detail)return;
  const d=detail,st=d.stats;
  app.innerHTML='<header><h1><span class="crown">👑</span> +'+esc(d.phone)+(d.session.isMain?' <span class="pill">MAIN</span>':'')+'</h1>'+
  '<div class="sub"><span class="dot"></span> '+esc(d.session.status)+' • '+st.groups+' groups • admin in '+st.adminGroups+' • '+st.commands+' commands</div></header><main>'+
  '<button class="backbtn ghost" onclick="closeDetail()">← All numbers</button>'+
  '<div class="cards">'+[['Groups',st.groups],['Admin in',st.adminGroups],['Commands',st.commands],['Errors',st.errors]]
    .map(c=>'<div class="card"><b>'+c[1]+'</b><span>'+c[0]+'</span></div>').join('')+'</div>'+
  '<section><h2>👥 Groups of +'+esc(d.phone)+'</h2>'+
  '<p class="mut">Change bot settings here — they save instantly. Bot-admin status is set by WhatsApp group admins, it cannot be changed from here.</p>'+
  (d.groups.length?d.groups.map(g=>{
    const nonAdmin=(g.memberList||[]).filter(m=>!m.admin&&m.phone&&m.phone!==d.phone);
    return '<div class="gcard"><h3>'+esc(g.name||g.jid)+' '+(g.botAdmin?'<span class="pill ok">👑 BOT ADMIN</span>':'<span class="pill">member</span>')+'</h3>'+
    '<div class="mut">'+(g.members!=null?g.members+' members • ':'')+(g.commands||0)+' commands'+(g.commandErrors?' • <span class="bad">'+g.commandErrors+' errors</span>':'')+'</div>'+
    SETTING_LABELS.map(([k,label])=>'<label class="toggle">'+label+
      '<span class="switch"><input type="checkbox" '+(g.settings&&g.settings[k]?'checked':'')+
      ' onchange="setSetting(\''+esc(g.jid)+'\',\''+k+'\',this.checked,this)"><span class="slider"></span></span></label>').join('')+
    '<label class="toggle">⚠️ Warn limit (kick at)'+
      '<select style="flex:none;min-width:70px;margin-left:auto" onchange="setSetting(\''+esc(g.jid)+'\',\'warnLimit\',+this.value,this)">'+
      [1,2,3,4,5,7,10].map(n=>'<option value="'+n+'"'+((g.settings&&g.settings.warnLimit)===n?' selected':'')+'>'+n+'</option>').join('')+'</select></label>'+
    (g.botAdmin?'<div class="btnrow"><select id="promote-'+esc(g.jid)+'"><option value="">Choose member to promote…</option>'+
      nonAdmin.map(m=>'<option value="'+esc(m.phone)+'">+'+esc(m.phone)+'</option>').join('')+'</select>'+
      '<button onclick="groupAction(\'promote\',\''+esc(g.jid)+'\',this)">👑 Promote</button></div>'
      :'<p class="mut">Promote needs bot admin in this group.</p>')+
    '<div class="btnrow"><button class="danger" onclick="groupAction(\'leave\',\''+esc(g.jid)+'\',this)">🚪 Leave group</button></div>'+
    '</div>'}).join(''):'<p class="mut">This number is not in any group yet (or not connected).</p>')+'</section>'+
  '<p class="mut">'+esc(d.note)+'</p></main>';
}


async function sendBroadcast(btn){
  const ta=document.getElementById('broadcast-msg');
  const msg=(ta?ta.value:broadcastText).trim();
  if(!msg){alert('Write a message first');return}
  const connected=(data.sessions||[]).filter(x=>x.status==='connected').length;
  if(!connected){alert('No connected bot numbers right now');return}
  if(!confirm('Send this message to '+connected+' connected bot number(s)?\n\nIt goes to each number\'s OWN DM only (not their contacts/groups).\n\n"'+msg.slice(0,200)+(msg.length>200?'…':'')+'"'))return;
  broadcastSending=true;broadcastStatus='Sending…';if(btn)btn.disabled=true;render();
  try{
    const r=await fetchT('/admin/api/broadcast',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:msg})},60000);
    const d=await r.json().catch(()=>({}));
    if(!r.ok)throw new Error(d.error||'Broadcast failed');
    broadcastStatus='✅ Sent '+d.sent+'/'+d.total+(d.failed?' • ❌ failed '+d.failed:'');
    broadcastText='';sndOk();
  }catch(e){broadcastStatus='❌ '+e.message;sndBad()}
  broadcastSending=false;render();
}
const match=o=>!query||JSON.stringify(o).toLowerCase().includes(query);
function render(){
  if(!data)return;
  const b=data.bot,s=data.stats;
  const up=Math.floor(b.uptimeSec/3600)+'h '+Math.floor(b.uptimeSec%3600/60)+'m';
  const rows=(list,fn,empty)=>{const f=list.filter(match);return f.length?f.slice(0,100).map((x,i)=>fn(x).replace(/class="row([^"]*)"/,'class="row$1" style="animation-delay:'+Math.min(i*0.045,0.6)+'s"')).join(''):'<p class="mut">'+empty+'</p>'};
  app.innerHTML=
  '<header><h1><span class="crown">👑</span> VIP MAMUN <span class="gold">Admin</span></h1>'+
  '<div class="sub"><span class="dot"></span> v'+esc(b.version)+' • uptime '+up+' • mode '+esc(b.mode)+' • auto-refresh 15s'+
  '<button class="sndbtn" onclick="toggleSound()">'+(soundOn?'🔊 Sound on':'🔇 Sound off')+'</button></div></header><main>'+
  '<input id="q" placeholder="🔍 Search number / command / group…" value="'+esc(query)+'">'+
  '<div class="cards">'+
  [['Connected',s.connected],['Sessions',s.sessions],['Commands',s.commands],['Pair requests',s.pairs],['Errors',s.errors],['Groups',s.groups]]
    .map(c=>'<div class="card"><b data-n="'+c[1]+'">'+(firstRender?0:c[1])+'</b><span>'+c[0]+'</span></div>').join('')+'</div>'+
  '<section><h2>📱 Connected WhatsApp Numbers</h2>'+rows(data.sessions,x=>
    '<div class="row clickable" onclick="openNumber(\''+esc(x.phone)+'\')"><div class="grow"><b>+'+esc(x.phone)+'</b>'+(x.isMain?' <span class="pill">MAIN</span>':'')+
    '<div class="mut">since '+time(x.startedAt)+' • tap for groups & settings ›</div></div>'+
    '<span class="pill '+(x.status==='connected'?'ok':x.status==='pairing'?'warn':'mut')+'">'+esc(x.status)+'</span></div>',
    'No sessions yet — pair a number at /pair')+'</section>'+
  '<section><h2>📢 Broadcast to Connected Numbers</h2>'+
  '<p class="mut">Message goes to each connected bot number\'s <b>own DM only</b> — never to their contacts or groups. Sent one by one with a delay.</p>'+
  '<textarea id="broadcast-msg" maxlength="1000" placeholder="Write message for all connected bot numbers…" oninput="broadcastText=this.value">'+esc(broadcastText)+'</textarea>'+
  '<button onclick="sendBroadcast(this)" '+(broadcastSending?'disabled':'')+'>'+(broadcastSending?'⏳ Sending…':'📢 Send to '+s.connected+' connected number(s)')+'</button>'+
  (broadcastStatus?'<p class="mut" style="margin-top:10px">'+esc(broadcastStatus)+'</p>':'')+'</section>'+
  '<section><h2>⚡ Bot Commands Activity</h2><p class="mut">Commands sent to the bot only. Private chats are never read or shown.</p>'+
  rows(data.activity,x=>'<div class="row"><div class="grow"><b>'+esc(x.command)+'</b> <span class="mut">'+esc(x.text||'')+'</span>'+
    '<div class="mut">from +'+esc(x.sender||'?')+(x.pushName?' ('+esc(x.pushName)+')':'')+' • bot +'+esc(x.bot||'?')+'</div>'+
    '<div class="mut">'+esc(x.chatName||x.chat||'')+'</div></div>'+
    '<div style="text-align:right"><span class="'+(x.ok?'ok':'bad')+'">'+(x.ok?'✅':'❌')+'</span><div class="mut">'+time(x.at)+'</div></div></div>',
    'No commands yet')+'</section>'+
  '<section><h2>🔑 Pairing Requests</h2>'+rows(data.pairs,x=>
    '<div class="row"><div class="grow"><b>+'+esc(x.phone||'?')+'</b> <span class="mut">via '+esc(x.source||'?')+'</span>'+
    (x.error?'<div class="bad">'+esc(x.error)+'</div>':'')+'</div>'+
    '<div style="text-align:right"><span class="pill">'+esc(x.status||'')+'</span><div class="mut">'+time(x.at)+'</div></div></div>',
    'No pairing requests yet')+'</section>'+
  '<section><h2>👥 Groups Bot Is In</h2>'+rows(data.groups,x=>
    '<div class="row"><div class="grow"><b>'+esc(x.name||x.jid)+'</b>'+
    '<div class="mut">'+(x.members!=null?x.members+' members • ':'')+(x.bot?'bot +'+esc(x.bot)+' • ':'')+
    (x.commands||0)+' commands'+(x.commandErrors?' • <span class="bad">'+x.commandErrors+' errors</span>':'')+'</div>'+
    '<div class="mut">'+[x.botAdmin&&'👑 bot admin',x.welcome&&'welcome',x.goodbye&&'goodbye',x.antilink&&'antilink',x.antispam&&'antispam'].filter(Boolean).join(' • ')+'</div></div>'+
    (x.lastActivity?'<span class="mut">'+time(x.lastActivity)+'</span>':'')+'</div>',
    'No groups yet')+'</section>'+
  '<section><h2>⚠️ Recent Errors</h2>'+rows(data.errors,x=>
    '<div class="row"><div class="grow"><b>'+esc(x.where)+'</b><div class="bad">'+esc(x.message)+'</div></div><span class="mut">'+time(x.at)+'</span></div>',
    'No errors 🎉')+'</section>'+
  '<section><h2>🧾 Recent Logs</h2>'+rows(data.logs,x=>
    '<div class="row"><div class="grow" style="font-family:monospace;font-size:11px">'+esc(x.line)+'</div><span class="mut">'+time(x.at)+'</span></div>',
    'No logs yet')+'</section>'+
  '<p class="mut">'+esc(data.note)+'</p>'+
  '<button onclick="logout()">Logout</button></main>';
  if(firstRender){countUp();firstRender=false}
  const q=document.getElementById('q');
  q.addEventListener('input',()=>{query=q.value.toLowerCase();const p=q.selectionStart;render();const n=document.getElementById('q');n.focus();n.setSelectionRange(p,p)});
}
async function logout(){await fetchT('/admin/logout',{method:'POST'});data=null;firstRender=true;loginPage()}
async function load(){
  try{
    const r=await fetchT('/admin/api/overview',null,10000);
    if(r.status===401)return loginPage();
    if(!r.ok)throw new Error('Panel error '+r.status);
    const d=await r.json();
    d.sessions=d.sessions||[];d.groups=d.groups||[];d.activity=d.activity||[];d.pairs=d.pairs||[];d.errors=d.errors||[];d.logs=d.logs||[];
    data=d;render();
  }catch(e){ if(!data)loadError('Panel load hocche na — '+(e&&e.name==='AbortError'?'server slow, retry koro':(e.message||'network error'))); }
}
load();setInterval(()=>{if(data&&!detailPhone&&!broadcastSending&&!broadcastText)load()},15000);
</script></body></html>`;


// ---- v2.4.4 ultra-simple WebView-safe panel (default /admin) ----
// Server-rendered login (works with JS off), ES5 + XMLHttpRequest only:
// no fetch, no AbortController, no ?? / ?. / closest / CSS.escape, no
// skeleton animation. Premium panel still at /admin?full=1.
const NO_CACHE = { 'Cache-Control':'no-store, no-cache, must-revalidate, max-age=0', 'Pragma':'no-cache', 'Expires':'0' };
function loginHtml(msg) {
  const m = msg ? '<p style="color:#ff5c6c">' + String(msg).replace(/[<>&"]/g,'') + '</p>' : '';
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<title>VIP MAMUN Admin</title><style>body{margin:0;font-family:sans-serif;background:#070b12;color:#e8eef7}'
    + '.box{max-width:380px;margin:12vh auto;padding:24px;background:#0f1930;border:1px solid #f5c542;border-radius:16px;text-align:center}'
    + 'input{width:100%;box-sizing:border-box;padding:13px;margin:12px 0;border-radius:10px;border:1px solid #2a3c5e;background:#0a1120;color:#fff;font-size:16px}'
    + 'button{width:100%;padding:13px;border:0;border-radius:10px;background:#f5c542;color:#1a1200;font-weight:bold;font-size:16px}</style></head><body>'
    + '<div class="box"><div style="font-size:52px">👑</div><h1>VIP MAMUN Admin</h1><p>Owner only. Password dao.</p>' + m
    + '<form method="POST" action="/admin/login-form"><input type="password" name="password" placeholder="Admin password" autocomplete="current-password">'
    + '<button type="submit">Login</button></form><p style="color:#8fa3bf;font-size:12px">v' + pkg.version + ' simple panel</p></div></body></html>';
}
const SIMPLE_PAGE = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>VIP MAMUN Admin</title>
<style>body{margin:0;font-family:sans-serif;background:#070b12;color:#e8eef7}header{padding:16px;background:#0d1526;border-bottom:1px solid #f5c542}
main{padding:14px;max-width:900px;margin:auto}.card{background:#0f1930;border:1px solid #24365a;border-radius:14px;padding:14px;margin-bottom:12px}
.mut{color:#8fa3bf;font-size:12px}.ok{color:#2ecc71}.bad{color:#ff5c6c}button{padding:11px 16px;border:0;border-radius:10px;background:#f5c542;color:#1a1200;font-weight:bold}
button.ghost{background:#16233c;color:#fff}button.danger{background:#c92a3a;color:#fff}textarea,select{width:100%;box-sizing:border-box;padding:11px;margin:8px 0;border-radius:10px;border:1px solid #2a3c5e;background:#0a1120;color:#fff}
.row{padding:10px 4px;border-bottom:1px solid #16233c}.click{cursor:pointer;color:#f5c542}label{display:block;padding:6px 0}</style></head><body>
<header><h2 style="margin:0">👑 VIP MAMUN Admin</h2><div class="mut" id="ver">Loading...</div></header>
<main id="app"><div class="card">⏳ Panel load hocche... 5 second er beshi hole niche Retry chap dao.<br><br>
<button onclick="location.href='/admin?v=244&t='+Date.now()">🔄 Retry</button></div></main>
<script>
var app=document.getElementById('app'), DATA=null, DETAIL=null, PHONE='';
function esc(s){return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')}
function xhr(method,url,body,cb){
  var x=new XMLHttpRequest(); x.open(method,url+(url.indexOf('?')>=0?'&':'?')+'_='+Date.now(),true);
  x.timeout=12000; x.withCredentials=true;
  if(body)x.setRequestHeader('Content-Type','application/json');
  x.onreadystatechange=function(){ if(x.readyState!==4)return;
    var d=null; try{d=JSON.parse(x.responseText)}catch(e){}
    cb(x.status,d,x.responseText); };
  x.ontimeout=function(){cb(0,null,'timeout')};
  x.onerror=function(){cb(0,null,'network')};
  x.send(body?JSON.stringify(body):null);
}
function fail(msg){app.innerHTML='<div class="card"><p class="bad">'+esc(msg)+'</p><button onclick="load()">🔄 Retry</button> <button class="ghost" onclick="location.href=\\'/admin?v=244&t=\\'+Date.now()">Reload</button></div>'}
function load(){
  xhr('GET','/admin/api/overview',null,function(st,d){
    if(st===401){location.href='/admin?v=244&t='+Date.now();return}
    if(st!==200||!d){fail('Panel load holo na (status '+st+'). Retry koro.');return}
    DATA=d; render();
  });
}
function render(){
  var b=DATA.bot,s=DATA.stats,i,h='';
  document.getElementById('ver').innerHTML='v'+esc(b.version)+' simple • connected '+s.connected+'/'+s.sessions+' • groups '+s.groups;
  h+='<div class="card"><b>📱 Connected Numbers</b> <span class="mut">(tap = groups/settings)</span>';
  if(!DATA.sessions.length)h+='<p class="mut">No session — /pair theke pair koro</p>';
  for(i=0;i<DATA.sessions.length;i++){var x=DATA.sessions[i];
    h+='<div class="row click" onclick="openNumber(\\''+esc(x.phone)+'\\')"><b>+'+esc(x.phone)+'</b> '+(x.isMain?'(MAIN) ':'')+'<span class="'+(x.status==='connected'?'ok':'bad')+'">'+esc(x.status)+'</span> ›</div>';}
  h+='</div><div class="card"><b>📢 Broadcast</b><p class="mut">Connected number gulor nijer DM-e jabe.</p>'
    +'<textarea id="bc" rows="3" maxlength="1000" placeholder="Message..."></textarea>'
    +'<button onclick="broadcast()">📢 Send to '+s.connected+' number(s)</button><div id="bcst" class="mut"></div></div>';
  h+='<div class="card"><b>👥 Groups ('+DATA.groups.length+')</b>';
  for(i=0;i<Math.min(DATA.groups.length,50);i++){var g=DATA.groups[i];
    h+='<div class="row"><b>'+esc(g.name||g.jid)+'</b><div class="mut">'+(g.members!=null?g.members+' members • ':'')+(g.botAdmin?'👑 bot admin • ':'')+(g.commands||0)+' commands</div></div>';}
  if(!DATA.groups.length)h+='<p class="mut">No groups yet / bot connected na</p>';
  h+='</div><div class="card"><b>⚡ Recent Commands</b>';
  for(i=0;i<Math.min(DATA.activity.length,20);i++){var a=DATA.activity[i];
    h+='<div class="row"><b>'+esc(a.command)+'</b> <span class="mut">from +'+esc(a.sender||'?')+'</span> '+(a.ok?'<span class="ok">✅</span>':'<span class="bad">❌</span>')+'</div>';}
  if(!DATA.activity.length)h+='<p class="mut">No commands yet</p>';
  h+='</div><button class="ghost" onclick="load()">🔄 Refresh</button> <button class="ghost" onclick="logout()">Logout</button>';
  app.innerHTML=h;
}
function broadcast(){
  var msg=document.getElementById('bc').value.replace(/^\\s+|\\s+$/g,'');
  if(!msg){alert('Message lekho');return}
  if(!confirm('Sob connected number er nijer DM-e pathabe?'))return;
  document.getElementById('bcst').innerHTML='Sending...';
  xhr('POST','/admin/api/broadcast',{message:msg},function(st,d){
    document.getElementById('bcst').innerHTML=(st===200&&d)?('✅ Sent '+d.sent+'/'+d.total):('❌ '+esc(d&&d.error||st));
  });
}
var LABELS=[['welcome','Welcome'],['welcomeDp','Welcome DP'],['goodbye','Goodbye'],['goodbyeDp','Goodbye DP'],['antilink','Antilink'],['antispam','Antispam'],['antisticker','Anti-sticker'],['antistatus','Anti-status'],['antivoice','Anti-voice'],['antimedia','Anti-media'],['antidelete','Anti-delete'],['antibadword','Anti-badword'],['antibot','Anti-bot'],['antiemoji','Anti-emoji'],['antifake','Anti-fake'],['antimention','Anti-mention'],['autoadmin','Auto-admin']];
function openNumber(phone){
  PHONE=phone; app.innerHTML='<div class="card">⏳ +'+esc(phone)+' load hocche...</div>';
  xhr('GET','/admin/api/number?phone='+encodeURIComponent(phone),null,function(st,d){
    if(st!==200||!d){fail('Number detail load holo na');return}
    DETAIL=d; renderDetail();
  });
}
function renderDetail(){
  var d=DETAIL,i,j,h='<button class="ghost" onclick="render()">← Back</button><div class="card"><b>+'+esc(d.phone)+'</b><div class="mut">'+esc(d.session.status)+' • '+d.stats.groups+' groups • admin in '+d.stats.adminGroups+'</div></div>';
  for(i=0;i<d.groups.length;i++){var g=d.groups[i];
    h+='<div class="card"><b>'+esc(g.name||g.jid)+'</b> '+(g.botAdmin?'<span class="ok">👑 BOT ADMIN</span>':'<span class="mut">member</span>');
    for(j=0;j<LABELS.length;j++){var k=LABELS[j][0];
      h+='<label><input type="checkbox" '+(g.settings&&g.settings[k]?'checked':'')+' onchange="setS(\\''+esc(g.jid)+'\\',\\''+k+'\\',this.checked)"> '+LABELS[j][1]+'</label>';}
    if(g.botAdmin){h+='<select id="pr-'+i+'"><option value="">Promote member choose koro</option>';
      var ml=g.memberList||[]; for(j=0;j<ml.length;j++){if(!ml[j].admin&&ml[j].phone&&ml[j].phone!==d.phone)h+='<option value="'+esc(ml[j].phone)+'">+'+esc(ml[j].phone)+'</option>';}
      h+='</select><button onclick="act(\\'promote\\',\\''+esc(g.jid)+'\\','+i+')">👑 Promote</button> ';}
    h+='<button class="danger" onclick="act(\\'leave\\',\\''+esc(g.jid)+'\\',-1)">🚪 Leave group</button></div>';
  }
  if(!d.groups.length)h+='<div class="card mut">Ei number kono group-e nai / connected na</div>';
  app.innerHTML=h;
}
function setS(jid,k,v){var o={};o[k]=v;xhr('POST','/admin/api/group-settings',{jid:jid,settings:o},function(st,d){if(st!==200)alert((d&&d.error)||'Save failed')})}
function act(action,jid,idx){
  var member=''; if(action==='promote'){member=document.getElementById('pr-'+idx).value; if(!member){alert('Member choose koro');return}}
  if(!confirm(action==='leave'?'Bot group leave korbe?':'Promote korbe?'))return;
  xhr('POST','/admin/api/group-action',{action:action,jid:jid,phone:PHONE,member:member},function(st,d){
    alert(st===200?'Done ✅':((d&&d.error)||'Failed')); if(st===200)openNumber(PHONE);});
}
function logout(){xhr('POST','/admin/logout',{},function(){location.href='/admin?v=244&t='+Date.now()})}
load();
</script></body></html>`;

function handleAdminRequest(req, res) {
  const url = new URL(req.url, 'http://localhost');
  if (!url.pathname.startsWith('/admin')) return false;
  if (url.pathname === '/admin' && (req.method === 'GET' || req.method === 'HEAD')) {
    const authed = validToken(cookieToken(req));
    const html = url.searchParams.get('full') === '1' ? PAGE : (authed ? SIMPLE_PAGE : loginHtml(url.searchParams.get('err') || ''));
    res.writeHead(200, Object.assign({ 'Content-Type': 'text/html; charset=utf-8' }, NO_CACHE));
    res.end(req.method === 'HEAD' ? undefined : html);
    return true;
  }
  if (url.pathname === '/admin/login-form' && req.method === 'POST') {
    if (!adminPassword()) { res.writeHead(503, Object.assign({'Content-Type':'text/html'},NO_CACHE)); res.end(loginHtml('ADMIN_PASSWORD not set')); return true; }
    const ip = req.socket.remoteAddress || 'unknown';
    const fail = loginFails.get(ip);
    if (fail && fail.until > Date.now()) { res.writeHead(429, Object.assign({'Content-Type':'text/html'},NO_CACHE)); res.end(loginHtml('Too many wrong attempts. Wait 15 minutes.')); return true; }
    let body=''; req.on('data',(c)=>{body+=c; if(body.length>4096)req.destroy();});
    req.on('end',()=>{
      const pw = new URLSearchParams(body).get('password') || '';
      if (!passwordOk(pw)) {
        const f = loginFails.get(ip) || {count:0,until:0}; f.count++;
        if (f.count>=5){f.until=Date.now()+15*60*1000;f.count=0;}
        loginFails.set(ip,f);
        res.writeHead(401, Object.assign({'Content-Type':'text/html; charset=utf-8'},NO_CACHE));
        res.end(loginHtml('Wrong password.')); return;
      }
      loginFails.delete(ip);
      const secure = String(req.headers['x-forwarded-proto']||'').includes('https') ? '; Secure' : '';
      res.writeHead(303, Object.assign({ Location: '/admin?v=244&t=' + Date.now(),
        'Set-Cookie': COOKIE + '=' + encodeURIComponent(makeToken()) + '; HttpOnly; SameSite=Lax; Path=/; Max-Age=' + (SESSION_MS/1000) + secure }, NO_CACHE));
      res.end();
    });
    return true;
  }
  if (url.pathname === '/admin/login' && req.method === 'POST') {
    if (!adminPassword()) { sendJson(res, 503, { error: 'ADMIN_PASSWORD not set on server.' }); return true; }
    const ip = req.socket.remoteAddress || 'unknown';
    const fail = loginFails.get(ip);
    if (fail && fail.until > Date.now()) { sendJson(res, 429, { error: 'Too many wrong attempts. Wait 15 minutes.' }); return true; }
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 4096) req.destroy(); });
    req.on('end', () => {
      let pw = '';
      try { pw = JSON.parse(body).password; } catch {}
      if (!passwordOk(pw)) {
        const f = loginFails.get(ip) || { count: 0, until: 0 };
        f.count++;
        if (f.count >= 5) { f.until = Date.now() + 15 * 60 * 1000; f.count = 0; }
        loginFails.set(ip, f);
        activity.recordPair({ phone: '-', source: 'admin-login', status: 'failed' });
        sendJson(res, 401, { error: 'Wrong password.' });
        return;
      }
      loginFails.delete(ip);
      const secure = String(req.headers['x-forwarded-proto']||'').includes('https') ? '; Secure' : '';
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Set-Cookie': `${COOKIE}=${encodeURIComponent(makeToken())}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_MS / 1000}${secure}`,
      });
      res.end(JSON.stringify({ ok: true }));
    });
    return true;
  }
  if (url.pathname === '/admin/logout' && req.method === 'POST') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0` });
    res.end(JSON.stringify({ ok: true }));
    return true;
  }
  if (url.pathname === '/admin/api/overview' && req.method === 'GET') {
    if (!validToken(cookieToken(req))) { sendJson(res, 401, { error: 'Login required.' }); return true; }
    overview().then((o) => sendJson(res, 200, o))
      .catch((e) => { activity.recordError('admin.overview', e); sendJson(res, 500, { error: e.message }); });
    return true;
  }
  const readBody = (cb) => {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 16384) req.destroy(); });
    req.on('end', () => { try { cb(JSON.parse(body || '{}')); } catch { sendJson(res, 400, { error: 'Bad JSON.' }); } });
  };
  if (url.pathname === '/admin/api/number' && req.method === 'GET') {
    if (!validToken(cookieToken(req))) { sendJson(res, 401, { error: 'Login required.' }); return true; }
    numberDetail(url.searchParams.get('phone'))
      .then((o) => sendJson(res, 200, o))
      .catch((e) => sendJson(res, 400, { error: e.message }));
    return true;
  }
  if (url.pathname === '/admin/api/group-settings' && req.method === 'POST') {
    if (!validToken(cookieToken(req))) { sendJson(res, 401, { error: 'Login required.' }); return true; }
    readBody((b) => {
      try {
        const settings = applyGroupSettings(require('./store'), b.jid, b.settings);
        activity.recordLog('log', '[admin] group settings changed ' + b.jid + ' ' + JSON.stringify(b.settings));
        sendJson(res, 200, { ok: true, settings });
      } catch (e) { sendJson(res, 400, { error: e.message }); }
    });
    return true;
  }
  if (url.pathname === '/admin/api/group-action' && req.method === 'POST') {
    if (!validToken(cookieToken(req))) { sendJson(res, 401, { error: 'Login required.' }); return true; }
    readBody((b) => {
      groupAction(b).then((o) => sendJson(res, 200, o))
        .catch((e) => { activity.recordError('admin.groupAction', e); sendJson(res, 400, { error: e.message }); });
    });
    return true;
  }
  if (url.pathname === '/admin/api/broadcast' && req.method === 'POST') {
    if (!validToken(cookieToken(req))) { sendJson(res, 401, { error: 'Login required.' }); return true; }
    readBody((b) => {
      broadcastMessage(b.message).then((o) => sendJson(res, 200, o))
        .catch((e) => { activity.recordError('admin.broadcast', e); sendJson(res, 400, { error: e.message }); });
    });
    return true;
  }
  sendJson(res, 404, { error: 'Not found.' });
  return true;
}
module.exports = { handleAdminRequest, _test: { applyGroupSettings, groupSettingsView, botAdminInMeta, membersView, groupAction, numberDetail, broadcastMessage, BOOL_SETTINGS } };
