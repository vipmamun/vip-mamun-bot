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
@media (prefers-reduced-motion:reduce){*{animation-duration:.01s!important;animation-iteration-count:1!important;transition-duration:.01s!important}}
</style></head><body>
<div id="app"><main><div class="skel"></div><div class="skel"></div><div class="skel"></div></main></div>
<script>
const app=document.getElementById('app');
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const time=t=>new Date(t).toLocaleString('en-IN',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'});
let data=null,query='',soundOn=localStorage.getItem('vm_snd')==='1',firstRender=true;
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
function toggleSound(){soundOn=!soundOn;localStorage.setItem('vm_snd',soundOn?'1':'0');if(soundOn)sndOk();render()}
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
  const r=await fetch('/admin/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:pw})});
  const d=await r.json().catch(()=>({}));
  if(!r.ok)return loginPage(d.error||'Login failed');
  sndOk();load();
}
const match=o=>!query||JSON.stringify(o).toLowerCase().includes(query);
function render(){
  if(!data)return;
  const b=data.bot,s=data.stats;
  const up=Math.floor(b.uptimeSec/3600)+'h '+Math.floor(b.uptimeSec%3600/60)+'m';
  const rows=(list,fn,empty)=>{const f=list.filter(match);return f.length?f.slice(0,100).map((x,i)=>fn(x).replace('class="row"','class="row" style="animation-delay:'+Math.min(i*0.045,0.6)+'s"')).join(''):'<p class="mut">'+empty+'</p>'};
  app.innerHTML=
  '<header><h1><span class="crown">👑</span> VIP MAMUN <span class="gold">Admin</span></h1>'+
  '<div class="sub"><span class="dot"></span> v'+esc(b.version)+' • uptime '+up+' • mode '+esc(b.mode)+' • auto-refresh 15s'+
  '<button class="sndbtn" onclick="toggleSound()">'+(soundOn?'🔊 Sound on':'🔇 Sound off')+'</button></div></header><main>'+
  '<input id="q" placeholder="🔍 Search number / command / group…" value="'+esc(query)+'">'+
  '<div class="cards">'+
  [['Connected',s.connected],['Sessions',s.sessions],['Commands',s.commands],['Pair requests',s.pairs],['Errors',s.errors],['Groups',s.groups]]
    .map(c=>'<div class="card"><b data-n="'+c[1]+'">'+(firstRender?0:c[1])+'</b><span>'+c[0]+'</span></div>').join('')+'</div>'+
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
  if(firstRender){countUp();firstRender=false}
  const q=document.getElementById('q');
  q.addEventListener('input',()=>{query=q.value.toLowerCase();const p=q.selectionStart;render();const n=document.getElementById('q');n.focus();n.setSelectionRange(p,p)});
}
async function logout(){await fetch('/admin/logout',{method:'POST'});data=null;firstRender=true;loginPage()}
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
