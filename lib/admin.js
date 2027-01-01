// VIP MAMUN Bot — owner admin panel (v2.3.0)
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
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

let groupCache = { at: 0, groups: [] };
async function fetchGroups(pair, store, snap) {
  if (Date.now() - groupCache.at < 60000 && groupCache.groups.length) return groupCache.groups;
  const byJid = new Map();
  // Saved group settings
  try {
    for (const [jid, g] of Object.entries(store.load().groups || {})) {
      byJid.set(jid, { jid, name: '', members: null, bot: '', welcome: !!g.welcome?.on,
        goodbye: !!g.goodbye?.on, antilink: !!g.antilink, antispam: !!g.antispam });
    }
  } catch {}
  // Live groups each connected bot session is in (name + member count)
  for (const [phone, entry] of pair.sessions || []) {
    if (entry.status !== 'connected' || !entry.sock?.groupFetchAllParticipating) continue;
    try {
      const all = await Promise.race([
        entry.sock.groupFetchAllParticipating(),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 6000)),
      ]);
      for (const meta of Object.values(all || {})) {
        const cur = byJid.get(meta.id) || { jid: meta.id };
        cur.name = meta.subject || cur.name || '';
        cur.members = meta.participants?.length ?? cur.members ?? null;
        cur.bot = phone;
        byJid.set(meta.id, cur);
      }
    } catch (e) { activity.recordError('admin.groups ' + phone, e); }
  }
  // Per-group bot activity / errors (commands only)
  for (const g of byJid.values()) {
    const acts = snap.activity.filter((a) => a.chat === g.jid);
    g.commands = acts.length;
    g.commandErrors = acts.filter((a) => !a.ok).length;
    g.lastActivity = acts[0]?.at || 0;
    if (!g.name && acts[0]?.chatName) g.name = acts[0].chatName;
  }
  const groups = [...byJid.values()].sort((a, b) => (b.lastActivity || 0) - (a.lastActivity || 0));
  groupCache = { at: Date.now(), groups };
  return groups;
}

async function overview() {
  const pair = require('../pair'); // lazy: pair -> handler cycle guard
  const store = require('./store');
  const snap = activity.snapshot();
  let sessions = [];
  try { sessions = pair.getSessionsInfo(); } catch (e) { activity.recordError('admin.sessions', e); }
  const groups = await fetchGroups(pair, store, snap).catch(() => []);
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
    sessions, groups,
    activity: cmds, pairs: snap.pairs, errors: snap.errors, logs: snap.logs,
    note: 'Bot activity only — commands sent to the bot. Private chats of connected users are never read or shown. History resets on redeploy (Railway storage is temporary).',
  };
}

const PAGE = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>VIP MAMUN Admin</title>
<style>
*{box-sizing:border-box}body{margin:0;font-family:system-ui,sans-serif;background:#070b12;color:#e8eef7}
header{position:sticky;top:0;background:linear-gradient(135deg,#0d1526,#101d33);padding:16px;border-bottom:1px solid #1e2c47;z-index:5}
h1{margin:0;font-size:20px}.gold{color:#f5c542}.sub{color:#8fa3bf;font-size:12px;margin-top:4px}
main{padding:14px;max-width:900px;margin:auto}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(100px,1fr));gap:10px;margin-bottom:14px}
.card{background:#0e1626;border:1px solid #1e2c47;border-radius:14px;padding:14px;text-align:center}
.card b{font-size:24px;display:block;color:#f5c542}.card span{color:#8fa3bf;font-size:11px;text-transform:uppercase;letter-spacing:.5px}
section{background:#0e1626;border:1px solid #1e2c47;border-radius:14px;padding:14px;margin-bottom:14px}
h2{margin:0 0 10px;font-size:15px}
input{width:100%;padding:12px;border-radius:10px;border:1px solid #2a3c5e;background:#0a1120;color:#e8eef7;font-size:15px;margin-bottom:12px}
.row{display:flex;gap:10px;align-items:flex-start;padding:9px 0;border-bottom:1px solid #16233c;font-size:13px}
.row:last-child{border:0}.grow{flex:1;min-width:0;word-break:break-word}
.mut{color:#8fa3bf;font-size:11px}.ok{color:#2ecc71}.bad{color:#ff5c6c}.warn{color:#f5c542}
.pill{font-size:10px;padding:2px 8px;border-radius:99px;background:#16233c;white-space:nowrap}
button{width:100%;padding:13px;border:0;border-radius:10px;background:linear-gradient(135deg,#f5c542,#e09f1f);color:#1a1200;font-weight:700;font-size:15px;cursor:pointer}
.login{max-width:380px;margin:12vh auto;padding:0 14px}
a{color:#f5c542}
</style></head><body>
<div id="app"></div>
<script>
const app=document.getElementById('app');
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const time=t=>new Date(t).toLocaleString('en-IN',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'});
let data=null,query='';
function loginPage(msg){
  app.innerHTML='<div class="login"><section><h1>👑 VIP MAMUN <span class="gold">Admin</span></h1>'+
  '<p class="sub">Owner only. Enter admin password.</p>'+
  '<input id="pw" type="password" placeholder="Admin password" autocomplete="current-password">'+
  '<button onclick="doLogin()">Login</button>'+(msg?'<p class="bad">'+esc(msg)+'</p>':'')+'</section></div>';
  document.getElementById('pw').addEventListener('keydown',e=>{if(e.key==='Enter')doLogin()});
}
async function doLogin(){
  const pw=document.getElementById('pw').value;
  const r=await fetch('/admin/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:pw})});
  const d=await r.json().catch(()=>({}));
  if(!r.ok)return loginPage(d.error||'Login failed');
  load();
}
const match=o=>!query||JSON.stringify(o).toLowerCase().includes(query);
function render(){
  if(!data)return;
  const b=data.bot,s=data.stats;
  const up=Math.floor(b.uptimeSec/3600)+'h '+Math.floor(b.uptimeSec%3600/60)+'m';
  const rows=(list,fn,empty)=>{const f=list.filter(match);return f.length?f.slice(0,100).map(fn).join(''):'<p class="mut">'+empty+'</p>'};
  app.innerHTML=
  '<header><h1>👑 VIP MAMUN <span class="gold">Admin</span></h1>'+
  '<div class="sub">v'+esc(b.version)+' • uptime '+up+' • mode '+esc(b.mode)+' • auto-refresh 15s</div></header><main>'+
  '<input id="q" placeholder="🔍 Search number / command / group…" value="'+esc(query)+'">'+
  '<div class="cards">'+
  [['Connected',s.connected],['Sessions',s.sessions],['Commands',s.commands],['Pair requests',s.pairs],['Errors',s.errors],['Groups',s.groups]]
    .map(c=>'<div class="card"><b>'+c[1]+'</b><span>'+c[0]+'</span></div>').join('')+'</div>'+
  '<section><h2>📱 Connected WhatsApp Numbers</h2>'+rows(data.sessions,x=>
    '<div class="row"><div class="grow"><b>+'+esc(x.phone)+'</b>'+(x.isMain?' <span class="pill">MAIN</span>':'')+
    '<div class="mut">since '+time(x.startedAt)+'</div></div>'+
    '<span class="pill '+(x.status==='connected'?'ok':x.status==='pairing'?'warn':'mut')+'">'+esc(x.status)+'</span></div>',
    'No sessions yet — pair a number at /pair')+'</section>'+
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
    '<div class="mut">'+[x.welcome&&'welcome',x.goodbye&&'goodbye',x.antilink&&'antilink',x.antispam&&'antispam'].filter(Boolean).join(' • ')+'</div></div>'+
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
  const q=document.getElementById('q');
  q.addEventListener('input',()=>{query=q.value.toLowerCase();const p=q.selectionStart;render();const n=document.getElementById('q');n.focus();n.setSelectionRange(p,p)});
}
async function logout(){await fetch('/admin/logout',{method:'POST'});data=null;loginPage()}
async function load(){
  const r=await fetch('/admin/api/overview');
  if(r.status===401)return loginPage();
  if(!r.ok)return loginPage('Panel error '+r.status);
  data=await r.json();render();
}
load();setInterval(()=>{if(data)load()},15000);
</script></body></html>`;

function handleAdminRequest(req, res) {
  const url = new URL(req.url, 'http://localhost');
  if (!url.pathname.startsWith('/admin')) return false;
  if (url.pathname === '/admin' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(PAGE);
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
      const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Set-Cookie': `${COOKIE}=${encodeURIComponent(makeToken())}; HttpOnly; SameSite=Lax; Path=/admin; Max-Age=${SESSION_MS / 1000}${secure}`,
      });
      res.end(JSON.stringify({ ok: true }));
    });
    return true;
  }
  if (url.pathname === '/admin/logout' && req.method === 'POST') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/admin; Max-Age=0` });
    res.end(JSON.stringify({ ok: true }));
    return true;
  }
  if (url.pathname === '/admin/api/overview' && req.method === 'GET') {
    if (!validToken(cookieToken(req))) { sendJson(res, 401, { error: 'Login required.' }); return true; }
    overview().then((o) => sendJson(res, 200, o))
      .catch((e) => { activity.recordError('admin.overview', e); sendJson(res, 500, { error: e.message }); });
    return true;
  }
  sendJson(res, 404, { error: 'Not found.' });
  return true;
}
module.exports = { handleAdminRequest };
