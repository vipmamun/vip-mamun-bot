// VIP MAMUN Bot — owner admin panel v2.5.0
// Premium look, fast load: server-rendered login (works JS-off), ES5 + XHR
// only (WebView-safe), no skeleton/spinner, no-cache everywhere.
// Flow: connected numbers -> click number -> groups (All/Admin/Non-admin
// filter) -> click group -> all members, promote / demote / leave.
// No antilink etc. setting toggles in panel (user removed them).
// Scope: bot activity + groups only. Private chats are never read/shown.
const crypto = require('crypto');
const activity = require('./activity');
const config = require('../config');
const pkg = require('../package.json');

const COOKIE = 'vm_admin';
const SESSION_MS = 12 * 60 * 60 * 1000;
const loginFails = new Map();
const NO_CACHE = { 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0', Pragma: 'no-cache', Expires: '0' };
const digits = (v) => String(v || '').replace(/\D/g, '');

function adminPassword() { return process.env.ADMIN_PASSWORD || ''; }
function sign(payload) { return crypto.createHmac('sha256', adminPassword()).update(payload).digest('base64url'); }
function makeToken() {
  const payload = Buffer.from(JSON.stringify({ exp: Date.now() + SESSION_MS })).toString('base64url');
  return payload + '.' + sign(payload);
}
function validToken(token) {
  if (!token || !adminPassword()) return false;
  const parts = String(token).split('.');
  if (!parts[0] || !parts[1]) return false;
  const expected = sign(parts[0]);
  if (parts[1].length !== expected.length ||
      !crypto.timingSafeEqual(Buffer.from(parts[1]), Buffer.from(expected))) return false;
  try { return JSON.parse(Buffer.from(parts[0], 'base64url').toString()).exp > Date.now(); } catch { return false; }
}
function cookieToken(req) {
  const m = String(req.headers.cookie || '').match(new RegExp(COOKIE + '=([^;]+)'));
  return m ? decodeURIComponent(m[1]) : '';
}
function passwordOk(given) {
  const pw = adminPassword();
  if (!pw || !given) return false;
  return crypto.timingSafeEqual(
    crypto.createHash('sha256').update(String(given)).digest(),
    crypto.createHash('sha256').update(pw).digest());
}
function sendJson(res, status, obj) {
  res.writeHead(status, Object.assign({ 'Content-Type': 'application/json' }, NO_CACHE));
  res.end(JSON.stringify(obj));
}
function cookieHeader(req, value, maxAge) {
  const secure = String(req.headers['x-forwarded-proto'] || '').includes('https') ? '; Secure' : '';
  return COOKIE + '=' + value + '; HttpOnly; SameSite=Lax; Path=/; Max-Age=' + maxAge + secure;
}

// Is this bot number admin in this group metadata? Matches phone + lid ids.
function botAdminInMeta(meta, phone, sock) {
  const mine = new Set([digits(phone), digits(sock && sock.user && sock.user.id),
    digits(sock && sock.user && sock.user.lid)].filter(Boolean));
  return (meta.participants || []).some((pt) => pt.admin &&
    [pt.id, pt.lid, pt.phoneNumber, pt.jid].some((v) => mine.has(digits(v))));
}
function membersView(meta) {
  return (meta.participants || []).slice(0, 1024).map((pt) => ({
    jid: pt.id || pt.jid || '', phone: digits(pt.phoneNumber || pt.id),
    admin: !!pt.admin, superAdmin: pt.admin === 'superadmin',
  })).filter((m) => m.jid);
}

// Group cache: overview/detail never block long on WhatsApp fetch.
let groupCache = { at: 0, groups: [] };
let groupFetchInFlight = null;
async function fetchGroups(pair, snap, force) {
  if (!force && groupCache.at && Date.now() - groupCache.at < 60000) return groupCache.groups;
  if (groupFetchInFlight) return groupFetchInFlight;
  groupFetchInFlight = fetchGroupsInner(pair, snap).finally(() => { groupFetchInFlight = null; });
  return groupFetchInFlight;
}
async function fetchGroupsInner(pair, snap) {
  const byJid = new Map();
  await Promise.all([...(pair.sessions || [])].map(async ([phone, entry]) => {
    if (entry.status !== 'connected' || !entry.sock || !entry.sock.groupFetchAllParticipating) return;
    try {
      const all = await Promise.race([
        entry.sock.groupFetchAllParticipating(),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 3500)),
      ]);
      for (const meta of Object.values(all || {})) {
        const cur = byJid.get(meta.id) || { jid: meta.id, name: '', bots: [] };
        cur.name = meta.subject || cur.name || '';
        cur.bots = (cur.bots || []).filter((b) => b.phone !== phone);
        cur.bots.push({ phone, botAdmin: botAdminInMeta(meta, phone, entry.sock),
          members: meta.participants ? meta.participants.length : null,
          memberList: membersView(meta) });
        byJid.set(meta.id, cur);
      }
    } catch (e) { activity.recordError('admin.groups ' + phone, e); }
  }));
  for (const g of byJid.values()) {
    const acts = snap.activity.filter((a) => a.chat === g.jid);
    g.commands = acts.length;
    g.lastActivity = acts.length ? acts[0].at : 0;
    if (!g.name && acts.length && acts[0].chatName) g.name = acts[0].chatName;
    g.botAdmin = (g.bots || []).some((b) => b.botAdmin);
    const first = (g.bots || [])[0];
    g.members = first ? first.members : null;
    g.bot = first ? first.phone : '';
  }
  const groups = [...byJid.values()].sort((a, b) =>
    String(a.name).localeCompare(String(b.name)));
  groupCache = { at: Date.now(), groups };
  return groups;
}

async function numberDetail(phone) {
  phone = digits(phone);
  if (!phone) throw new Error('phone required');
  const pair = require('../pair');
  const snap = activity.snapshot();
  let sessions = [];
  try { sessions = pair.getSessionsInfo(); } catch {}
  const session = sessions.find((x) => x.phone === phone) ||
    { phone, status: 'unknown', isMain: false, startedAt: 0 };
  const all = await Promise.race([
    fetchGroups(pair, snap, false),
    new Promise((r) => setTimeout(() => r(groupCache.groups || []), 4000)),
  ]);
  const groups = [];
  for (const g of all) {
    const mine = (g.bots || []).find((b) => b.phone === phone);
    if (!mine) continue;
    groups.push({ jid: g.jid, name: g.name, members: mine.members,
      botAdmin: mine.botAdmin, memberList: mine.memberList || [],
      commands: g.commands || 0, lastActivity: g.lastActivity || 0 });
  }
  groups.sort((a, b) => (b.botAdmin - a.botAdmin) ||
    String(a.name).localeCompare(String(b.name)));
  const acts = snap.activity.filter((a) => digits(a.bot) === phone);
  return { phone, session, groups,
    stats: { groups: groups.length,
      adminGroups: groups.filter((g) => g.botAdmin).length,
      nonAdminGroups: groups.filter((g) => !g.botAdmin).length,
      commands: acts.length, errors: acts.filter((a) => !a.ok).length },
    note: 'Group + bot activity only. Private chats are never read or shown.' };
}

// leave / promote / demote. Promote+demote need bot admin (checked live).
async function groupAction(opts) {
  const action = opts.action, jid = opts.jid, member = opts.member;
  const phone = digits(opts.phone);
  if (!/@g\.us$/.test(String(jid || ''))) throw new Error('Invalid group id.');
  const pair = opts.pair || require('../pair');
  const entry = pair.sessions && pair.sessions.get(phone);
  if (!entry || entry.status !== 'connected' || !entry.sock) {
    throw new Error('Bot +' + phone + ' is not connected.');
  }
  const sock = entry.sock;
  let meta = null;
  try { meta = await sock.groupMetadata(jid); }
  catch { throw new Error('Group not found for this bot number.'); }
  const botAdmin = botAdminInMeta(meta, phone, sock);
  if (action === 'leave') {
    await sock.groupLeave(jid);
    groupCache = { at: 0, groups: [] };
    activity.recordLog('log', '[admin] bot +' + phone + ' left group ' + (meta.subject || jid));
    return { ok: true, action, jid, name: meta.subject || '' };
  }
  if (action === 'promote' || action === 'demote') {
    if (!botAdmin) throw new Error('Bot is not admin in this group. Make the bot group admin first.');
    const want = digits(member);
    const pt = (meta.participants || []).find((x) =>
      [x.id, x.lid, x.phoneNumber, x.jid].some((v) => v === member || (want && digits(v) === want)));
    if (!pt) throw new Error('That member is not in this group.');
    if (action === 'promote' && pt.admin) throw new Error('That member is already an admin.');
    if (action === 'demote') {
      if (!pt.admin) throw new Error('That member is not an admin.');
      if (pt.admin === 'superadmin') throw new Error('Group creator (superadmin) cannot be demoted.');
      if (want && want === phone) throw new Error('Bot cannot demote itself from here.');
    }
    await sock.groupParticipantsUpdate(jid, [pt.id || pt.jid], action);
    groupCache = { at: 0, groups: [] };
    activity.recordLog('log', '[admin] bot +' + phone + ' ' + action + 'd ' +
      digits(pt.phoneNumber || pt.id) + ' in ' + (meta.subject || jid));
    return { ok: true, action, jid, name: meta.subject || '',
      member: digits(pt.phoneNumber || pt.id) };
  }
  throw new Error('Unknown action.');
}

// Broadcast to CONNECTED bot numbers' OWN self-DM only.
let broadcastRunning = false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function broadcastMessage(message, opts) {
  opts = opts || {};
  const text = String(message || '').trim();
  if (!text) throw new Error('Message is empty.');
  if (text.length > 1000) throw new Error('Message too long (max 1000 characters).');
  if (broadcastRunning) throw new Error('A broadcast is already sending. Wait for it to finish.');
  const pair = opts.pair || require('../pair');
  const delayMs = opts.delayMs != null ? opts.delayMs
    : Math.max(500, Number(process.env.BROADCAST_DELAY_MS) || 2000);
  const targets = [], seen = new Set();
  for (const [phone, entry] of pair.sessions || []) {
    const num = digits(phone);
    if (!num || num.length < 7 || num.length > 15 || seen.has(num)) continue;
    if (!entry || entry.status !== 'connected' || !entry.sock || !entry.sock.sendMessage) continue;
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
        await t.sock.sendMessage(t.phone + '@s.whatsapp.net', { text });
        results.push({ phone: t.phone, ok: true });
      } catch (e) {
        results.push({ phone: t.phone, ok: false, error: String(e && e.message || e).slice(0, 160) });
        activity.recordError('admin.broadcast +' + t.phone, e);
      }
      if (i < targets.length - 1 && delayMs > 0) await sleep(delayMs);
    }
  } finally { broadcastRunning = false; }
  const sent = results.filter((r) => r.ok).length;
  activity.recordLog('log', '[admin] broadcast own DM: sent ' + sent + '/' +
    results.length + ', failed ' + (results.length - sent));
  return { ok: sent === results.length, total: results.length, sent,
    failed: results.length - sent, results };
}

async function overview() {
  const pair = require('../pair');
  const snap = activity.snapshot();
  let sessions = [];
  try { sessions = pair.getSessionsInfo(); } catch (e) { activity.recordError('admin.sessions', e); }
  // Never block on WhatsApp group fetch: cache instantly, refresh behind.
  let groups = groupCache.groups || [];
  if (!groupCache.at || Date.now() - groupCache.at >= 60000) {
    fetchGroups(pair, snap).catch(() => {});
    if (!groupCache.at) {
      groups = await Promise.race([
        fetchGroups(pair, snap).catch(() => []),
        new Promise((r) => setTimeout(() => r(groupCache.groups || []), 2500)),
      ]);
    }
  }
  return {
    bot: { name: config.botName, version: pkg.version, mode: config.mode,
      uptimeSec: Math.floor(process.uptime()) },
    stats: { connected: sessions.filter((s) => s.status === 'connected').length,
      sessions: sessions.length, commands: snap.activity.length,
      errors: snap.errors.length, groups: groups.length,
      adminGroups: groups.filter((g) => g.botAdmin).length },
    sessions,
    activity: snap.activity.slice(0, 20),
    note: 'Bot activity + groups only. Private chats are never read or shown.',
  };
}

// ---------- Premium UI (CSS only, ES5/XHR, instant render) ----------
const CSS = [
  '*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}',
  'body{margin:0;font-family:system-ui,-apple-system,sans-serif;background:#060a13;color:#eaf0fa}',
  'body:before{content:"";position:fixed;top:0;left:0;right:0;height:340px;pointer-events:none;',
  'background:radial-gradient(520px 240px at 18% -40px,rgba(245,197,66,.22),transparent 65%),radial-gradient(560px 260px at 88% -60px,rgba(64,110,255,.20),transparent 65%)}',
  'header{position:sticky;top:0;z-index:9;padding:18px 16px 14px;border-bottom:1px solid rgba(245,197,66,.35);',
  'background:linear-gradient(120deg,#0b1324,#15264c 55%,#2a1f05)}',
  'h1{margin:0;font-size:22px;letter-spacing:.3px}.gold{color:#f5c542;text-shadow:0 0 18px rgba(245,197,66,.55)}',
  '.sub{color:#9db1cf;font-size:12px;margin-top:5px}.dot{display:inline-block;width:9px;height:9px;border-radius:50%;background:#2ecc71;box-shadow:0 0 10px #2ecc71;margin-right:6px}',
  'main{position:relative;padding:14px;max-width:920px;margin:auto}',
  '.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(96px,1fr));gap:10px;margin-bottom:14px}',
  '.stat{background:linear-gradient(160deg,#111e38,#0a1220);border:1px solid #263b63;border-radius:16px;padding:14px 8px;text-align:center;box-shadow:0 8px 22px rgba(0,0,0,.35)}',
  '.stat b{display:block;font-size:26px;color:#f5c542}.stat span{color:#9db1cf;font-size:10px;text-transform:uppercase;letter-spacing:.6px}',
  '.card{background:linear-gradient(165deg,#101c33,#0a1220);border:1px solid #22365c;border-radius:18px;padding:16px;margin-bottom:14px;box-shadow:0 10px 26px rgba(0,0,0,.38)}',
  '.card h2{margin:0 0 6px;font-size:16px}.mut{color:#9db1cf;font-size:12px}.ok{color:#2ecc71}.bad{color:#ff5c6c}.warn{color:#f5c542}',
  '.num{display:flex;align-items:center;gap:12px;padding:14px;border:1px solid #263b63;border-radius:16px;margin-top:10px;cursor:pointer;background:rgba(8,14,26,.6)}',
  '.num:active{border-color:#f5c542}.ava{width:46px;height:46px;flex:none;border-radius:50%;text-align:center;line-height:46px;font-size:22px;',
  'background:linear-gradient(145deg,#f5c542,#b97e10);color:#1a1200;box-shadow:0 6px 18px rgba(245,197,66,.35)}',
  '.grow{flex:1;min-width:0;word-break:break-word}.chev{color:#f5c542;font-size:22px;font-weight:bold}',
  '.pill{font-size:10px;font-weight:bold;padding:3px 10px;border-radius:99px;border:1px solid #2a3c5e;background:#13203c;white-space:nowrap}',
  '.pill.ok{color:#2ecc71;border-color:rgba(46,204,113,.55)}.pill.gold{color:#f5c542;border-color:rgba(245,197,66,.6)}',
  '.filters{display:flex;gap:8px;margin:12px 0;flex-wrap:wrap}',
  '.fbtn{flex:1;min-width:100px;padding:11px 6px;border-radius:12px;border:1px solid #2a3c5e;background:#0d1830;color:#cfe0f7;font-weight:bold;font-size:13px;cursor:pointer}',
  '.fbtn.on{background:linear-gradient(120deg,#f5c542,#e09f1f);color:#1a1200;border-color:#f5c542;box-shadow:0 6px 18px rgba(245,197,66,.35)}',
  '.grp{padding:14px;border:1px solid #263b63;border-radius:16px;margin-top:10px;cursor:pointer;background:rgba(8,14,26,.6)}',
  '.grp:active{border-color:#f5c542}.grp b{font-size:15px}',
  '.mem{display:flex;align-items:center;gap:10px;padding:11px 4px;border-bottom:1px solid #182842;font-size:14px}',
  '.mem:last-child{border:0}',
  'button{padding:12px 18px;border:0;border-radius:12px;background:linear-gradient(120deg,#f5c542,#e09f1f);color:#1a1200;font-weight:800;font-size:14px;cursor:pointer;box-shadow:0 6px 18px rgba(245,197,66,.3)}',
  'button:active{transform:scale(.97)}button:disabled{opacity:.5}',
  'button.ghost{background:#13203c;color:#eaf0fa;border:1px solid #2a3c5e;box-shadow:none}',
  'button.danger{background:linear-gradient(120deg,#ff5c6c,#c92a3a);color:#fff;box-shadow:0 6px 18px rgba(255,92,108,.3)}',
  'button.small{padding:8px 12px;font-size:12px;border-radius:10px}',
  'textarea{width:100%;box-sizing:border-box;padding:12px;margin:10px 0;border-radius:12px;border:1px solid #2a3c5e;background:#08101f;color:#fff;font-size:15px;font-family:inherit}',
  'textarea:focus{outline:none;border-color:#f5c542}',
  '.back{margin-bottom:12px}.rowbtns{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}',
  '.login{max-width:400px;margin:10vh auto;padding:0 14px;position:relative}',
  '.login .card{text-align:center;padding:30px 22px;border-color:rgba(245,197,66,.55);box-shadow:0 20px 55px rgba(0,0,0,.6),0 0 36px rgba(245,197,66,.16)}',
  '.bigcrown{font-size:62px;line-height:1.1;filter:drop-shadow(0 8px 20px rgba(245,197,66,.6))}',
  '.login input{width:100%;box-sizing:border-box;padding:14px;margin:14px 0;border-radius:12px;border:1px solid #2a3c5e;background:#08101f;color:#fff;font-size:16px}',
  '.login button{width:100%;padding:14px;font-size:16px}',
].join('');

function loginHtml(msg) {
  const m = msg ? '<p class="bad">' + String(msg).replace(/[<>&"]/g, '') + '</p>' : '';
  return '<!DOCTYPE html><html><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>VIP MAMUN Admin</title><style>' + CSS + '</style></head><body>' +
    '<div class="login"><div class="card"><div class="bigcrown">👑</div>' +
    '<h1>VIP MAMUN <span class="gold">Admin</span></h1>' +
    '<p class="mut">Owner only. Password dao.</p>' + m +
    '<form method="POST" action="/admin/login-form">' +
    '<input type="password" name="password" placeholder="Admin password" autocomplete="current-password">' +
    '<button type="submit">✨ Login</button></form>' +
    '<p class="mut">v' + pkg.version + ' premium panel</p></div></div></body></html>';
}

// Client JS: ES5 only. Views: home(numbers+broadcast) -> number(groups+filter)
// -> group(members+promote/demote/leave). No skeleton, instant text + retry.
const CLIENT = [
  "var app=document.getElementById('app'),DATA=null,DETAIL=null,PHONE='',FILTER='all',GROUP=null;",
  "function esc(s){return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\"/g,'&quot;')}",
  "function xhr(m,url,body,cb){var x=new XMLHttpRequest();x.open(m,url+(url.indexOf('?')>=0?'&':'?')+'_='+Date.now(),true);",
  "x.timeout=15000;x.withCredentials=true;if(body)x.setRequestHeader('Content-Type','application/json');",
  "var done=false;function fin(st,d){if(done)return;done=true;cb(st,d)}",
  "x.onreadystatechange=function(){if(x.readyState!==4)return;var d=null;try{d=JSON.parse(x.responseText)}catch(e){}fin(x.status,d)};",
  "x.ontimeout=function(){fin(0,null)};x.onerror=function(){fin(0,null)};",
  "x.send(body?JSON.stringify(body):null)}",
  "function head(sub){return '<header><h1>👑 VIP MAMUN <span class=\"gold\">Admin</span></h1><div class=\"sub\"><span class=\"dot\"></span>'+sub+'</div></header>'}",
  "function fail(msg,retry){app.innerHTML=head('Problem holo')+'<main><div class=\"card\"><p class=\"bad\">'+esc(msg)+'</p>'",
  "+'<button onclick=\"'+retry+'\">🔄 Retry</button> <button class=\"ghost\" onclick=\"location.href=\\'/admin?v=250&t=\\'+Date.now()\">Reload</button></div></main>'}",
  "function load(){xhr('GET','/admin/api/overview',null,function(st,d){",
  "if(st===401){location.href='/admin?v=250&t='+Date.now();return}",
  "if(st!==200||!d){fail('Panel load holo na (status '+st+'). Internet check kore retry koro.','load()');return}",
  "DATA=d;renderHome()})}",
  "function renderHome(){var b=DATA.bot,s=DATA.stats,i,h=head('v'+esc(b.version)+' premium • connected '+s.connected+'/'+s.sessions+' • groups '+s.groups);",
  "h+='<main><div class=\"stats\">';",
  "var st=[['Connected',s.connected],['Sessions',s.sessions],['Groups',s.groups],['Admin Groups',s.adminGroups],['Commands',s.commands],['Errors',s.errors]];",
  "for(i=0;i<st.length;i++)h+='<div class=\"stat\"><b>'+st[i][1]+'</b><span>'+st[i][0]+'</span></div>';",
  "h+='</div><div class=\"card\"><h2>📱 Connected Numbers</h2><div class=\"mut\">Number-e click korle tar sob group dekhabe.</div>';",
  "if(!DATA.sessions.length)h+='<p class=\"mut\">No session — /pair theke pair koro.</p>';",
  "for(i=0;i<DATA.sessions.length;i++){var x=DATA.sessions[i];",
  "h+='<div class=\"num\" onclick=\"openNumber(\\''+esc(x.phone)+'\\')\"><div class=\"ava\">📱</div><div class=\"grow\"><b>+'+esc(x.phone)+'</b>'",
  "+(x.isMain?' <span class=\"pill gold\">MAIN</span>':'')+'<div class=\"mut\">Groups dekhte click koro</div></div>'",
  "+'<span class=\"pill '+(x.status==='connected'?'ok':'')+'\">'+esc(x.status)+'</span><span class=\"chev\">›</span></div>'}",
  "h+='</div><div class=\"card\"><h2>📢 Broadcast</h2><div class=\"mut\">Sob connected number-er nijer DM-e jabe — contacts/groups-e na.</div>'",
  "+'<textarea id=\"bc\" rows=\"3\" maxlength=\"1000\" placeholder=\"Message lekho...\"></textarea>'",
  "+'<button onclick=\"broadcast(this)\">📢 Send to '+s.connected+' number(s)</button><div id=\"bcst\" class=\"mut\" style=\"margin-top:8px\"></div></div>';",
  "h+='<div class=\"rowbtns\"><button class=\"ghost\" onclick=\"load()\">🔄 Refresh</button>'",
  "+'<button class=\"ghost\" onclick=\"logout()\">Logout</button></div>';",
  "h+='<p class=\"mut\">'+esc(DATA.note)+'</p></main>';app.innerHTML=h}",
  "function broadcast(btn){var msg=document.getElementById('bc').value.replace(/^\\s+|\\s+$/g,'');",
  "if(!msg){alert('Message lekho');return}",
  "if(!confirm('Sob connected number-er nijer DM-e pathabe?'))return;",
  "btn.disabled=true;document.getElementById('bcst').innerHTML='Sending...';",
  "xhr('POST','/admin/api/broadcast',{message:msg},function(st,d){btn.disabled=false;",
  "document.getElementById('bcst').innerHTML=(st===200&&d)?('✅ Sent '+d.sent+'/'+d.total+(d.failed?' • ❌ '+d.failed:'')):('❌ '+esc(d&&d.error||st))})}",
  "function openNumber(phone){PHONE=phone;FILTER='all';GROUP=null;",
  "app.innerHTML=head('+'+esc(phone))+'<main><div class=\"card\">⏳ Groups load hocche...</div></main>';",
  "xhr('GET','/admin/api/number?phone='+encodeURIComponent(phone),null,function(st,d){",
  "if(st!==200||!d){fail('Number detail load holo na (status '+st+')','openNumber(PHONE)');return}",
  "DETAIL=d;renderNumber()})}",
  "function setFilter(f){FILTER=f;renderNumber()}",
  "function renderNumber(){var d=DETAIL,s=d.stats,i;",
  "var h=head('+'+esc(d.phone)+' • '+esc(d.session.status));",
  "h+='<main><button class=\"ghost back\" onclick=\"renderHome()\">← All Numbers</button>';",
  "h+='<div class=\"stats\"><div class=\"stat\"><b>'+s.groups+'</b><span>Total Groups</span></div>'",
  "+'<div class=\"stat\"><b>'+s.adminGroups+'</b><span>Admin Groups</span></div>'",
  "+'<div class=\"stat\"><b>'+s.nonAdminGroups+'</b><span>Non-Admin</span></div>'",
  "+'<div class=\"stat\"><b>'+s.commands+'</b><span>Commands</span></div></div>';",
  "h+='<div class=\"card\"><h2>👥 Groups</h2><div class=\"filters\">';",
  "var fs=[['all','All ('+s.groups+')'],['admin','👑 Admin ('+s.adminGroups+')'],['nonadmin','Member ('+s.nonAdminGroups+')']];",
  "for(i=0;i<fs.length;i++)h+='<button class=\"fbtn'+(FILTER===fs[i][0]?' on':'')+'\" onclick=\"setFilter(\\''+fs[i][0]+'\\')\">'+fs[i][1]+'</button>';",
  "h+='</div>';var shown=0;",
  "for(i=0;i<d.groups.length;i++){var g=d.groups[i];",
  "if(FILTER==='admin'&&!g.botAdmin)continue;if(FILTER==='nonadmin'&&g.botAdmin)continue;shown++;",
  "h+='<div class=\"grp\" onclick=\"openGroup('+i+')\"><b>'+esc(g.name||g.jid)+'</b> '",
  "+(g.botAdmin?'<span class=\"pill gold\">👑 BOT ADMIN</span>':'<span class=\"pill\">MEMBER</span>')",
  "+'<div class=\"mut\" style=\"margin-top:5px\">👥 '+(g.members!=null?g.members:'?')+' members • ⚡ '+(g.commands||0)+' commands • members dekhte click koro ›</div></div>'}",
  "if(!shown)h+='<p class=\"mut\">Ei filter-e kono group nai.</p>';",
  "h+='</div><button class=\"ghost\" onclick=\"openNumber(PHONE)\">🔄 Refresh Groups</button></main>';app.innerHTML=h}",
  "function openGroup(idx){GROUP=DETAIL.groups[idx];renderGroup()}",
  "function renderGroup(){var g=GROUP,ml=g.memberList||[],i,admins=0;",
  "for(i=0;i<ml.length;i++)if(ml[i].admin)admins++;",
  "var h=head(esc(g.name||g.jid));",
  "h+='<main><button class=\"ghost back\" onclick=\"renderNumber()\">← Groups</button>';",
  "h+='<div class=\"stats\"><div class=\"stat\"><b>'+(g.members!=null?g.members:ml.length)+'</b><span>Members</span></div>'",
  "+'<div class=\"stat\"><b>'+admins+'</b><span>Admins</span></div>'",
  "+'<div class=\"stat\"><b>'+(g.botAdmin?'👑':'—')+'</b><span>Bot Admin</span></div></div>';",
  "h+='<div class=\"card\"><h2>👥 All Members ('+ml.length+')</h2>';",
  "if(!g.botAdmin)h+='<p class=\"mut\">Bot ei group-e admin na, tai promote/demote hobe na. Age bot-ke group admin koro.</p>';",
  "for(i=0;i<ml.length;i++){var m=ml[i];",
  "h+='<div class=\"mem\"><div class=\"grow\"><b>'+(m.phone?'+'+esc(m.phone):esc(m.jid))+'</b> '",
  "+(m.superAdmin?'<span class=\"pill gold\">👑 CREATOR</span>':m.admin?'<span class=\"pill gold\">ADMIN</span>':'')",
  "+(m.phone===PHONE?' <span class=\"pill ok\">BOT</span>':'')+'</div>';",
  "if(g.botAdmin&&m.phone&&m.phone!==PHONE&&!m.superAdmin){",
  "if(m.admin)h+='<button class=\"ghost small\" onclick=\"act(\\'demote\\',\\''+esc(m.phone)+'\\',this)\">⬇️ Remove Admin</button>';",
  "else h+='<button class=\"small\" onclick=\"act(\\'promote\\',\\''+esc(m.phone)+'\\',this)\">👑 Make Admin</button>';}",
  "h+='</div>'}",
  "if(!ml.length)h+='<p class=\"mut\">Member list paoa jay ni — Refresh Groups koro.</p>';",
  "h+='<div class=\"rowbtns\"><button class=\"danger\" onclick=\"act(\\'leave\\',\\'\\',this)\">🚪 Leave Group</button></div>';",
  "h+='</div></main>';app.innerHTML=h}",
  "function act(action,member,btn){",
  "var q=action==='leave'?'Bot ei group LEAVE korbe. Sure?':action==='promote'?('+'+member+' ke admin banabe?'):('+'+member+' er admin sorabe?');",
  "if(!confirm(q))return;btn.disabled=true;",
  "xhr('POST','/admin/api/group-action',{action:action,jid:GROUP.jid,phone:PHONE,member:member},function(st,d){",
  "if(st!==200||!d||!d.ok){btn.disabled=false;alert('❌ '+((d&&d.error)||('Failed '+st)));return}",
  "alert(action==='leave'?'Bot group leave koreche ✅':action==='promote'?'Admin banano hoyeche 👑':'Admin sorano hoyeche ✅');",
  "openNumber(PHONE)})}",
  "function logout(){xhr('POST','/admin/logout',{},function(){location.href='/admin?v=250&t='+Date.now()})}",
  "load();",
].join('\n');

const PANEL_PAGE = '<!DOCTYPE html><html><head><meta charset="utf-8">' +
  '<meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<title>VIP MAMUN Admin</title><style>' + CSS + '</style></head><body>' +
  '<div id="app"><header><h1>👑 VIP MAMUN <span class="gold">Admin</span></h1>' +
  '<div class="sub">Panel load hocche...</div></header><main><div class="card">' +
  '⏳ Ek second... na khulle <button onclick="location.href=\'/admin?v=250&t=\'+Date.now()">🔄 Retry</button>' +
  '</div></main></div><script>' + CLIENT + '</script></body></html>';

function handleAdminRequest(req, res) {
  const url = new URL(req.url, 'http://localhost');
  if (!url.pathname.startsWith('/admin')) return false;
  if (url.pathname === '/admin' && (req.method === 'GET' || req.method === 'HEAD')) {
    const html = validToken(cookieToken(req)) ? PANEL_PAGE : loginHtml(url.searchParams.get('err') || '');
    res.writeHead(200, Object.assign({ 'Content-Type': 'text/html; charset=utf-8' }, NO_CACHE));
    res.end(req.method === 'HEAD' ? undefined : html);
    return true;
  }
  const readBody = (limit, cb) => {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > limit) req.destroy(); });
    req.on('end', () => cb(body));
  };
  const loginFail = (ip) => {
    const f = loginFails.get(ip) || { count: 0, until: 0 };
    f.count++;
    if (f.count >= 5) { f.until = Date.now() + 15 * 60 * 1000; f.count = 0; }
    loginFails.set(ip, f);
  };
  if (url.pathname === '/admin/login-form' && req.method === 'POST') {
    if (!adminPassword()) {
      res.writeHead(503, Object.assign({ 'Content-Type': 'text/html; charset=utf-8' }, NO_CACHE));
      res.end(loginHtml('ADMIN_PASSWORD not set')); return true;
    }
    const ip = req.socket.remoteAddress || 'unknown';
    const fail = loginFails.get(ip);
    if (fail && fail.until > Date.now()) {
      res.writeHead(429, Object.assign({ 'Content-Type': 'text/html; charset=utf-8' }, NO_CACHE));
      res.end(loginHtml('Too many wrong attempts. Wait 15 minutes.')); return true;
    }
    readBody(4096, (body) => {
      const pw = new URLSearchParams(body).get('password') || '';
      if (!passwordOk(pw)) {
        loginFail(ip);
        res.writeHead(401, Object.assign({ 'Content-Type': 'text/html; charset=utf-8' }, NO_CACHE));
        res.end(loginHtml('Wrong password.')); return;
      }
      loginFails.delete(ip);
      res.writeHead(303, Object.assign({ Location: '/admin?v=250&t=' + Date.now(),
        'Set-Cookie': cookieHeader(req, encodeURIComponent(makeToken()), SESSION_MS / 1000) }, NO_CACHE));
      res.end();
    });
    return true;
  }
  if (url.pathname === '/admin/login' && req.method === 'POST') {
    if (!adminPassword()) { sendJson(res, 503, { error: 'ADMIN_PASSWORD not set on server.' }); return true; }
    const ip = req.socket.remoteAddress || 'unknown';
    const fail = loginFails.get(ip);
    if (fail && fail.until > Date.now()) { sendJson(res, 429, { error: 'Too many wrong attempts. Wait 15 minutes.' }); return true; }
    readBody(4096, (body) => {
      let pw = '';
      try { pw = JSON.parse(body).password; } catch {}
      if (!passwordOk(pw)) { loginFail(ip); sendJson(res, 401, { error: 'Wrong password.' }); return; }
      loginFails.delete(ip);
      res.writeHead(200, Object.assign({ 'Content-Type': 'application/json',
        'Set-Cookie': cookieHeader(req, encodeURIComponent(makeToken()), SESSION_MS / 1000) }, NO_CACHE));
      res.end(JSON.stringify({ ok: true }));
    });
    return true;
  }
  if (url.pathname === '/admin/logout' && req.method === 'POST') {
    res.writeHead(200, Object.assign({ 'Content-Type': 'application/json',
      'Set-Cookie': cookieHeader(req, '', 0) }, NO_CACHE));
    res.end(JSON.stringify({ ok: true }));
    return true;
  }
  const authed = validToken(cookieToken(req));
  if (url.pathname === '/admin/api/overview' && req.method === 'GET') {
    if (!authed) { sendJson(res, 401, { error: 'Login required.' }); return true; }
    overview().then((o) => sendJson(res, 200, o))
      .catch((e) => { activity.recordError('admin.overview', e); sendJson(res, 500, { error: e.message }); });
    return true;
  }
  if (url.pathname === '/admin/api/number' && req.method === 'GET') {
    if (!authed) { sendJson(res, 401, { error: 'Login required.' }); return true; }
    numberDetail(url.searchParams.get('phone'))
      .then((o) => sendJson(res, 200, o))
      .catch((e) => sendJson(res, 400, { error: e.message }));
    return true;
  }
  if (url.pathname === '/admin/api/group-action' && req.method === 'POST') {
    if (!authed) { sendJson(res, 401, { error: 'Login required.' }); return true; }
    readBody(16384, (body) => {
      let b; try { b = JSON.parse(body || '{}'); } catch { sendJson(res, 400, { error: 'Bad JSON.' }); return; }
      groupAction(b).then((o) => sendJson(res, 200, o))
        .catch((e) => { activity.recordError('admin.groupAction', e); sendJson(res, 400, { error: e.message }); });
    });
    return true;
  }
  if (url.pathname === '/admin/api/broadcast' && req.method === 'POST') {
    if (!authed) { sendJson(res, 401, { error: 'Login required.' }); return true; }
    readBody(16384, (body) => {
      let b; try { b = JSON.parse(body || '{}'); } catch { sendJson(res, 400, { error: 'Bad JSON.' }); return; }
      broadcastMessage(b.message).then((o) => sendJson(res, 200, o))
        .catch((e) => { activity.recordError('admin.broadcast', e); sendJson(res, 400, { error: e.message }); });
    });
    return true;
  }
  sendJson(res, 404, { error: 'Not found.' });
  return true;
}
module.exports = { handleAdminRequest,
  _test: { botAdminInMeta, membersView, groupAction, numberDetail, broadcastMessage, PANEL_PAGE, loginHtml } };
