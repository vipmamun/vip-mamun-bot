// VIP MAMUN Bot — multi-user pairing
// Anyone can pair their own WhatsApp number:
//   Web:      GET  /pair            -> page, enter number
//             POST /pair {phone}    -> { code: 'VIPMAMUN', phone, status }
//             GET  /pair/status?phone=91XXXXXXXXXX
//   WhatsApp: .pair 91XXXXXXXXXX    -> replies with code VIPMAMUN
// Each user gets their own session folder: sessions/<number>/
// and their own bot socket running all commands.
const fs = require('fs');
const path = require('path');
const config = require('./config');

const PAIR_CODE = 'VIPMAMUN';
const SESSIONS_DIR = path.join(__dirname, 'sessions');
const MAX_SESSIONS = Number(process.env.MAX_SESSIONS || 50);

// phone -> { sock, status: 'pairing'|'connected'|'closed', code, startedAt }
const sessions = new Map();
const ipCooldown = new Map(); // ip -> last pair request ts

function normalizePhone(raw) {
  let phone = String(raw || '').replace(/\D/g, '');
  // Undo accidental doubling, e.g. 9185...9185...
  if (phone.length % 2 === 0 && phone.length >= 20 &&
      phone.slice(0, phone.length / 2) === phone.slice(phone.length / 2)) {
    phone = phone.slice(0, phone.length / 2);
  }
  if (phone.length === 10) phone = '91' + phone; // India default
  if (phone.length < 11 || phone.length > 15) return null;
  return phone;
}

function sessionFolder(phone) {
  return path.join(SESSIONS_DIR, phone);
}

// Main bot number (index.js pairs it from PHONE_NUMBER). Pairing it again
// via pair.js would start a SECOND socket requesting VIPMAMUN for the same
// number -> WhatsApp "Couldn't link device". Never do that.
function mainPhone() {
  return normalizePhone(process.env.PHONE_NUMBER || config.phoneNumber);
}
function isMainPhone(phone) {
  const main = mainPhone();
  return !!main && phone === main;
}

async function startSession(phone, { folder, isMain = false } = {}) {
  const existing = sessions.get(phone);
  if (existing && existing.status !== 'closed') return existing;
  if (!isMain && isMainPhone(phone)) {
    throw new Error('That is the main bot number — just enter VIPMAMUN in WhatsApp Linked devices.');
  }
  if (!isMain && sessions.size >= MAX_SESSIONS) {
    throw new Error('Bot is full right now, try again later.');
  }

  let baileys;
  try {
    baileys = require('@whiskeysockets/baileys');
  } catch {
    throw new Error('Baileys not installed. Run: npm install');
  }
  const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion,
  } = baileys;
  const pino = require('pino');
  // Lazy require: handler -> commands -> (lazy) pair, avoids a cycle.
  const { handleMessage, handleParticipants } = require('./lib/handler');

  const authFolder = folder || sessionFolder(phone);
  fs.mkdirSync(authFolder, { recursive: true });
  const { state, saveCreds } = await useMultiFileAuthState(authFolder);
  const { version } = await fetchLatestBaileysVersion();
  const sock = makeWASocket({
    version,
    auth: state,
    logger: pino({ level: 'silent' }),
    printQRInTerminal: false,
    browser: ['Ubuntu', 'Chrome', '20.0.04'],
  });

  const entry = {
    sock,
    phone,
    folder: authFolder,
    isMain,
    status: sock.authState.creds.registered ? 'connecting' : 'pairing',
    code: null,
    startedAt: Date.now(),
  };
  sessions.set(phone, entry);

  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('connection.update', (u) => {
    const { connection, lastDisconnect } = u;
    if (connection === 'open') {
      entry.status = 'connected';
      console.log(`✅ ${config.botName} connected for ${phone}! Mode: ${config.mode}, prefix: ${config.prefix}`);
    }
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      entry.status = 'closed';
      sessions.delete(phone);
      if (code === DisconnectReason.loggedOut) {
        console.log(`🚪 ${phone} logged out. Clearing session so they can pair again.`);
        // Only ever clear a validated per-user folder, never the main one.
        if (!isMain && authFolder.startsWith(SESSIONS_DIR + path.sep)) {
          fs.rm(authFolder, { recursive: true, force: true }, () => {});
        }
      } else {
        console.log(`🔄 ${phone} connection closed, reconnecting...`);
        setTimeout(() => {
          startSession(phone, { folder: authFolder, isMain }).catch((e) =>
            console.error(`Reconnect failed for ${phone}:`, e.message));
        }, 2000);
      }
    }
  });
  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const m of messages) await handleMessage(sock, m);
  });
  sock.ev.on('group-participants.update', (u) => handleParticipants(sock, u));

  if (!sock.authState.creds.registered) {
    // Give the socket a moment to open before asking for a pairing code.
    await new Promise((r) => setTimeout(r, 3000));
    entry.code = await sock.requestPairingCode(phone, PAIR_CODE);
    console.log(`🔑 Pairing code for ${phone}: ${entry.code}`);
  }
  return entry;
}

// Pair a new user by number. Returns { phone, code, status }.
// Main number: status 'main' — index.js already requested the code,
// do NOT start a second socket; user just enters VIPMAMUN in WhatsApp.
async function pairNumber(rawPhone) {
  const phone = normalizePhone(rawPhone);
  if (!phone) throw new Error('Enter a valid WhatsApp number with country code, e.g. 919876543210');
  if (isMainPhone(phone)) {
    const entry = sessions.get(phone);
    if (entry && entry.status === 'connected') {
      return { phone, code: PAIR_CODE, status: 'connected', isMain: true };
    }
    console.log(`🔑 Pair request for main number ${phone} — no second socket, code ${PAIR_CODE} already requested by main bot`);
    return { phone, code: PAIR_CODE, status: 'main', isMain: true };
  }
  const entry = await startSession(phone);
  return { phone, code: entry.code || PAIR_CODE, status: entry.status };
}

function pairStatus(rawPhone) {
  const phone = normalizePhone(rawPhone);
  if (!phone) return { status: 'invalid' };
  const entry = sessions.get(phone);
  if (entry) return { phone, status: entry.status, isMain: isMainPhone(phone) };
  if (isMainPhone(phone)) return { phone, status: 'main', isMain: true };
  // Session folder on disk but not running (e.g. after restart, before restore)
  const creds = path.join(sessionFolder(phone), 'creds.json');
  return { phone, status: fs.existsSync(creds) ? 'saved' : 'not-paired' };
}

// On boot, restart bots for everyone who paired before.
async function restoreSessions() {
  let dirs = [];
  try { dirs = fs.readdirSync(SESSIONS_DIR); } catch { return; }
  for (const dir of dirs) {
    const phone = normalizePhone(dir);
    if (!phone || phone !== dir) continue;
    if (isMainPhone(phone)) continue; // main bot is started by index.js only
    if (!fs.existsSync(path.join(SESSIONS_DIR, dir, 'creds.json'))) continue;
    startSession(phone).catch((e) =>
      console.error(`Restore failed for ${phone}:`, e.message));
  }
}

// ---------- Web page (served by the same HTTP server as index.js) ----------
const PAIR_PAGE = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>VIP MAMUN Bot — Pair your WhatsApp</title>
<style>
body{font-family:system-ui,sans-serif;background:#0b141a;color:#e9edef;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:16px;box-sizing:border-box}
.card{background:#111b21;border:1px solid #222d34;border-radius:16px;padding:28px;max-width:420px;width:100%;text-align:center}
h1{font-size:22px;margin:0 0 6px}.sub{color:#8696a0;font-size:14px;margin-bottom:20px}
input{width:100%;box-sizing:border-box;padding:14px;border-radius:10px;border:1px solid #2a3942;background:#202c33;color:#e9edef;font-size:17px;text-align:center}
button{width:100%;margin-top:12px;padding:14px;border:0;border-radius:10px;background:#00a884;color:#fff;font-size:16px;font-weight:600;cursor:pointer}
button:disabled{opacity:.5}.code{font-size:34px;letter-spacing:6px;font-weight:700;margin:18px 0 6px;color:#00a884}
.steps{text-align:left;color:#8696a0;font-size:14px;line-height:1.7;margin-top:16px}
.err{color:#f15c6d;margin-top:12px;font-size:14px}.ok{color:#00a884;margin-top:12px;font-size:14px}
</style></head><body><div class="card">
<h1>👑 VIP MAMUN Bot</h1>
<div class="sub">Enter your WhatsApp number and pair your own bot</div>
<input id="phone" inputmode="tel" placeholder="91XXXXXXXXXX" autocomplete="tel">
<button id="btn" onclick="pair()">Get Pairing Code</button>
<div id="out"></div>
<div class="steps">
1. Open WhatsApp → Settings → Linked devices<br>
2. Tap <b>Link a device</b> → <b>Link with phone number instead</b><br>
3. Enter the code shown here<br>
4. Send <b>.menu</b> in any chat to test your bot 🎉
</div></div>
<script>
async function pair(){
  const phone=document.getElementById('phone').value.trim();
  const btn=document.getElementById('btn'),out=document.getElementById('out');
  btn.disabled=true;out.innerHTML='<div class="ok">Generating code…</div>';
  try{
    const r=await fetch('/pair',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({phone})});
    const d=await r.json();
    if(!r.ok)throw new Error(d.error||'Something went wrong');
    if(d.status==='connected'){out.innerHTML='<div class="ok">✅ Already connected! Send .menu in WhatsApp.</div>';}
    else{
      out.innerHTML='<div class="code">'+d.code+'</div><div class="ok">Enter this code in WhatsApp for +'+d.phone+'</div>';
      const t=setInterval(async()=>{
        const s=await(await fetch('/pair/status?phone='+encodeURIComponent(d.phone))).json();
        if(s.status==='connected'){clearInterval(t);out.innerHTML='<div class="ok">✅ Connected! Your bot is live — send .menu in WhatsApp 🎉</div>';}
      },3000);
      setTimeout(()=>clearInterval(t),180000);
    }
  }catch(e){out.innerHTML='<div class="err">❌ '+e.message+'</div>';}
  btn.disabled=false;
}
</script></body></html>`;

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

// Returns true if the request was a /pair route and has been handled.
function handlePairRequest(req, res) {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/pair' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(PAIR_PAGE);
    return true;
  }
  if (url.pathname === '/pair/status' && req.method === 'GET') {
    sendJson(res, 200, pairStatus(url.searchParams.get('phone')));
    return true;
  }
  if (url.pathname === '/pair' && req.method === 'POST') {
    const ip = req.socket.remoteAddress || 'unknown';
    const last = ipCooldown.get(ip) || 0;
    if (Date.now() - last < 15000) {
      sendJson(res, 429, { error: 'Wait a few seconds and try again.' });
      return true;
    }
    ipCooldown.set(ip, Date.now());
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 4096) req.destroy(); });
    req.on('end', async () => {
      try {
        let phone = '';
        try { phone = JSON.parse(body).phone; }
        catch { phone = new URLSearchParams(body).get('phone'); }
        const result = await pairNumber(phone);
        sendJson(res, 200, result);
      } catch (e) {
        sendJson(res, 400, { error: e.message });
      }
    });
    return true;
  }
  return false;
}

module.exports = {
  PAIR_CODE,
  normalizePhone,
  mainPhone,
  isMainPhone,
  startSession,
  pairNumber,
  pairStatus,
  restoreSessions,
  handlePairRequest,
  sessions,
};
