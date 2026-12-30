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

// Main bot number (index.js starts it from PHONE_NUMBER). Pairing it again
// via a SECOND socket requesting VIPMAMUN for the same number causes
// WhatsApp "Couldn't link device". Never do that.
//
// Pairing codes are requested ON DEMAND only: when the user actually asks
// (Telegram Pair -> number, web /pair, WhatsApp .pair). A code requested at
// boot expires / is invalidated by reconnects long before the user types
// it, and the entry then logs out. So boot/reconnect NEVER requests a
// code; requestPairingCodeNow() below is the only place that does.
const SOCKET_WAIT_MS = Number(process.env.PAIR_SOCKET_WAIT_MS || 3000);

function mainPhone() {
  return normalizePhone(process.env.PHONE_NUMBER || config.phoneNumber);
}
function isMainPhone(phone) {
  const main = mainPhone();
  return !!main && phone === main;
}
function mainFolder() {
  return path.resolve(__dirname, config.sessionFolder || 'session');
}

// Clear an auth folder on logout, but only a folder inside this project
// (per-user sessions/<number>/ or the main session folder) — never
// anything outside, never the project dir itself.
function clearAuthFolder(authFolder) {
  const resolved = path.resolve(authFolder);
  if (resolved === __dirname || !resolved.startsWith(__dirname + path.sep)) {
    console.error(`Refusing to clear auth folder outside project: ${resolved}`);
    return;
  }
  fs.rm(resolved, { recursive: true, force: true }, () => {});
}

// Request a FRESH pairing code on an existing socket, right now.
// Concurrent calls share one in-flight request (double-tap safe).
async function requestPairingCodeNow(entry) {
  if (entry.status === 'connected') return entry.code || PAIR_CODE;
  if (entry.codeRequest) return entry.codeRequest;
  entry.codeRequest = (async () => {
    // Give a just-started socket a moment to open before asking.
    const age = Date.now() - entry.startedAt;
    if (age < SOCKET_WAIT_MS) {
      await new Promise((r) => setTimeout(r, SOCKET_WAIT_MS - age));
    }
    entry.code = await entry.sock.requestPairingCode(entry.phone, PAIR_CODE);
    entry.codeRequestedAt = Date.now();
    entry.status = 'pairing';
    console.log(`🔑 Pairing code for ${entry.phone}: ${entry.code} (on demand)`);
    return entry.code;
  })();
  try {
    return await entry.codeRequest;
  } finally {
    entry.codeRequest = null;
  }
}

// Main number, on demand: reuse the boot socket if it is still alive,
// otherwise start a fresh main socket. Exactly one socket, one fresh
// code request per user ask. If the idle boot socket died silently and
// the request fails, restart the main socket once and request there.
async function requestMainPairingCode() {
  const phone = mainPhone();
  if (!phone) throw new Error('No main PHONE_NUMBER set.');
  let entry = sessions.get(phone);
  if (entry && entry.status === 'connected') {
    return { phone, code: PAIR_CODE, status: 'connected', isMain: true };
  }
  if (!entry || entry.status === 'closed') {
    entry = await startSession(phone, {
      folder: mainFolder(), isMain: true, requestCode: true,
    });
    return { phone, code: entry.code || PAIR_CODE, status: 'main', isMain: true };
  }
  try {
    const code = await requestPairingCodeNow(entry);
    return { phone, code, status: 'main', isMain: true };
  } catch (e) {
    console.error(`Main pairing request failed (${e.message}), restarting main socket once...`);
    try { entry.sock.end?.(new Error('restart for pairing')); } catch { /* already dead */ }
    sessions.delete(phone);
    entry = await startSession(phone, {
      folder: mainFolder(), isMain: true, requestCode: true,
    });
    return { phone, code: entry.code || PAIR_CODE, status: 'main', isMain: true };
  }
}

async function startSession(phone, { folder, isMain = false, requestCode = false } = {}) {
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

  const registered = !!sock.authState.creds.registered;
  const entry = {
    sock,
    phone,
    folder: authFolder,
    isMain,
    // Unregistered + no code asked yet = 'waiting' (boot socket idling).
    status: registered ? 'connecting' : 'waiting',
    code: null,
    codeRequestedAt: 0,
    codeRequest: null,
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
      const wasRegistered = !!sock.authState.creds.registered;
      entry.status = 'closed';
      if (sessions.get(phone) === entry) sessions.delete(phone);
      if (code === DisconnectReason.loggedOut) {
        // Clear the dead session and WAIT. No reconnect, no new code
        // until the user asks to pair again (on demand).
        console.log(`🚪 ${phone} logged out. Session cleared — waiting for next pair request.`);
        clearAuthFolder(authFolder);
      } else if (!wasRegistered) {
        // Unregistered socket closed (idle boot socket, or code not
        // entered in time). Do NOT reconnect-loop re-requesting codes —
        // that invalidates the code the user is typing. Wait for the
        // next on-demand pair request, which starts a fresh socket.
        console.log(`⏸️ ${phone} pairing socket closed before linking — waiting for next pair request.`);
      } else {
        console.log(`🔄 ${phone} connection closed, reconnecting...`);
        setTimeout(() => {
          startSession(phone, { folder: authFolder, isMain, requestCode: false }).catch((e) =>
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

  // Code ONLY when explicitly asked for (user just tapped Pair and gave
  // the number). Boot and reconnect pass requestCode:false.
  if (requestCode && !registered) {
    await requestPairingCodeNow(entry);
  } else if (!registered) {
    console.log(`⏸️ ${phone} not linked yet — pairing code will be generated when the user asks (Telegram Pair / web /pair / .pair).`);
  }
  return entry;
}

// Pair a user by number — this IS the on-demand moment: the user just
// gave their number, so generate the code now. Returns { phone, code,
// status }. Main number: fresh code on the single main socket, status
// 'main'. Other numbers: their own socket + fresh code.
async function pairNumber(rawPhone) {
  const phone = normalizePhone(rawPhone);
  if (!phone) throw new Error('Enter a valid WhatsApp number with country code, e.g. 919876543210');
  if (isMainPhone(phone)) return requestMainPairingCode();
  const existing = sessions.get(phone);
  if (existing && existing.status === 'connected') {
    return { phone, code: PAIR_CODE, status: 'connected' };
  }
  if (existing && existing.status !== 'closed') {
    const code = await requestPairingCodeNow(existing);
    return { phone, code, status: existing.status };
  }
  const entry = await startSession(phone, { requestCode: true });
  return { phone, code: entry.code || PAIR_CODE, status: entry.status };
}

function pairStatus(rawPhone) {
  const phone = normalizePhone(rawPhone);
  if (!phone) return { status: 'invalid' };
  const entry = sessions.get(phone);
  if (entry) {
    // 'waiting' = socket up but no code generated yet (user hasn't
    // asked); report as not-paired so UIs say "tap Pair".
    const status = entry.status === 'waiting' ? 'not-paired' : entry.status;
    return { phone, status, isMain: isMainPhone(phone) };
  }
  if (isMainPhone(phone)) return { phone, status: 'not-paired', isMain: true };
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
  requestPairingCodeNow,
  requestMainPairingCode,
  pairNumber,
  pairStatus,
  restoreSessions,
  handlePairRequest,
  sessions,
};
