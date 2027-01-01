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
const activity = require('./lib/activity');

const PAIR_CODE = 'VIPMAMUN';
const SESSIONS_DIR = path.join(__dirname, 'sessions');
const MAX_SESSIONS = Math.max(50, Number(process.env.MAX_SESSIONS || 60)); // 50+ users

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
// After an on-demand pair request, keep ONE socket alive for this window.
// The unregistered socket often closes ~25s after the code is requested
// (before the user can type it); during the window we reconnect (single
// socket) and re-request the same VIPMAMUN code automatically, until
// linked or the window expires. No code at boot, ever.
const PAIR_WINDOW_MS = Number(process.env.PAIR_WINDOW_MS || 5 * 60 * 1000);
const PAIR_RECONNECT_MS = Number(process.env.PAIR_RECONNECT_MS || 2000);
// phone -> { expiresAt, timer, reconnectTimer, folder, isMain }
const pairWindows = new Map();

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

function clearPairWindow(phone) {
  const win = pairWindows.get(phone);
  if (!win) return;
  clearTimeout(win.timer);
  clearTimeout(win.reconnectTimer);
  pairWindows.delete(phone);
}

// Open (or, on a fresh user ask, extend) the pairing window for a phone.
// Internal reconnects pass expiresAt and must NOT extend it.
function openPairWindow(phone, { folder, isMain = false, expiresAt } = {}) {
  const existing = pairWindows.get(phone);
  if (existing) {
    if (folder) existing.folder = folder;
    existing.isMain = existing.isMain || isMain;
    if (!expiresAt) {
      // Fresh user ask: restart the 5-minute window.
      existing.expiresAt = Date.now() + PAIR_WINDOW_MS;
      clearTimeout(existing.timer);
      existing.timer = setTimeout(() => expirePairWindow(phone), PAIR_WINDOW_MS);
      existing.timer.unref?.();
    }
    return existing;
  }
  const exp = expiresAt || Date.now() + PAIR_WINDOW_MS;
  if (exp <= Date.now()) return null;
  const win = { expiresAt: exp, folder, isMain, timer: null, reconnectTimer: null };
  win.timer = setTimeout(() => expirePairWindow(phone), exp - Date.now());
  win.timer.unref?.();
  pairWindows.set(phone, win);
  return win;
}

function expirePairWindow(phone) {
  const win = pairWindows.get(phone);
  if (!win) return;
  pairWindows.delete(phone);
  clearTimeout(win.reconnectTimer);
  const entry = sessions.get(phone);
  if (entry && entry.status !== 'connected' &&
      !entry.sock.authState?.creds?.registered) {
    console.log(`⌛ ${phone} pairing window expired — stopping. Ask to pair again for a new code.`);
    entry.status = 'closed';
    sessions.delete(phone);
    try { entry.sock.end?.(new Error('pairing window expired')); } catch { /* already dead */ }
  }
}

// Single reconnect during the window: guarded so duplicate close events
// or double timers can never spawn a second socket.
function schedulePairReconnect(phone, win) {
  if (win.reconnectTimer) return;
  const delay = Math.min(PAIR_RECONNECT_MS, Math.max(0, win.expiresAt - Date.now()));
  win.reconnectTimer = setTimeout(() => {
    win.reconnectTimer = null;
    if (pairWindows.get(phone) !== win || Date.now() >= win.expiresAt) return;
    const current = sessions.get(phone);
    if (current && current.status !== 'closed') return; // one socket only
    startSession(phone, {
      folder: win.folder, isMain: win.isMain,
      requestCode: true, pairWindowExpiresAt: win.expiresAt,
    }).catch((e) => {
      console.error(`Pairing reconnect failed for ${phone}: ${e.message}`);
      // Drop the half-dead entry and retry while the window is open.
      const entry = sessions.get(phone);
      if (entry && entry.status !== 'connected') {
        entry.status = 'closed';
        sessions.delete(phone);
        try { entry.sock.end?.(e); } catch { /* already dead */ }
      }
      if (pairWindows.get(phone) === win && Date.now() < win.expiresAt) {
        schedulePairReconnect(phone, win);
      }
    });
  }, delay);
  win.reconnectTimer.unref?.();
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
  openPairWindow(phone, { folder: mainFolder(), isMain: true });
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

async function startSession(phone, { folder, isMain = false, requestCode = false, pairWindowExpiresAt } = {}) {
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
    // v2.2.7: Baileys 7.x (ESM-only) — 6.7 legacy cannot decrypt
    // LID-participant group sender-key messages (live .vv evidence:
    // senderKeyDistributionMessage-only arrival + bad-request).
    baileys = await require('./lib/baileys').loadBaileys();
  } catch (e) {
    throw new Error('Baileys not installed. Run: npm install (' + e.message + ')');
  }
  const {
    default: makeWASocket,
    useMultiFileAuthState,
    makeCacheableSignalKeyStore,
    DisconnectReason,
    fetchLatestBaileysVersion,
    Browsers,
  } = baileys;
  const pino = require('pino');
  // Lazy require: handler -> commands -> (lazy) pair, avoids a cycle.
  const { handleMessage, handleParticipants, handleMessageUpdate, getCachedMessage, ingestMessage } = require('./lib/handler');
  const store = require('./lib/store');

  const authFolder = folder || sessionFolder(phone);
  fs.mkdirSync(authFolder, { recursive: true });
  const { state, saveCreds } = await useMultiFileAuthState(authFolder);
  if (!global.__baileysVersion) global.__baileysVersion = fetchLatestBaileysVersion().then(v => v.version).catch(() => undefined);
  const version = await global.__baileysVersion;
  // v2.2.6: msgRetryCounterCache is REQUIRED for Baileys retry receipts
  // to work (decrypt/sender-key failures ask sender to re-encrypt).
  // Without it undecryptable group messages (incl. view-once) are
  // silently dropped — live evidence: other-sender view-once never
  // produced a [vv] seen line while fromMe media cached fine.
  const retryCache = new Map();
  const msgRetryCounterCache = {
    get: (k) => retryCache.get(k),
    set: (k, v) => { retryCache.set(k, v); if (retryCache.size > 2000) retryCache.delete(retryCache.keys().next().value); },
    del: (k) => retryCache.delete(k),
  };
  const logger = pino({ level: process.env.BAILEYS_LOG_LEVEL || 'warn' });
  const sock = makeWASocket({
    version,
    // v2.2.7: cacheable signal key store (official Baileys pattern).
    // Raw multi-file store has write-then-read races: a sender key
    // just distributed (SKDM) may not be visible to the group decrypt
    // that immediately follows -> senderKeyDistribution-only stub.
    auth: {
      creds: state.creds,
      keys: makeCacheableSignalKeyStore(state.keys, logger),
    },
    logger,
    printQRInTerminal: false,
    // v2.2.8 .vv ROOT CAUSE: WhatsApp withholds view-once media from
    // web-class companions (Ubuntu/Chrome) — only SKDM stub arrives,
    // placeholder resend never delivers view-once (Baileys wiki:
    // view_once_unavailable_fanout; phone won't share view-once).
    // Android companion identity receives view-once fanout.
    // Requires RE-PAIR after deploy. WA_BROWSER=web to revert.
    browser: (process.env.WA_BROWSER === 'web' || !Browsers?.android)
      ? ['Ubuntu', 'Chrome', '20.0.04']
      : Browsers.android('13'),
    syncFullHistory: false,
    markOnlineOnConnect: false,
    generateHighQualityLinkPreview: false,
    msgRetryCounterCache,
    getMessage: async (key) => {
      const msg = getCachedMessage(key);
      // Baileys 7: only return when fromMe matches the key.
      return msg && (!!key.fromMe) ? msg : (msg && key.fromMe === undefined ? msg : undefined);
    },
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
      clearPairWindow(phone); // linked — window done
      console.log(`✅ ${config.botName} connected for ${phone}! Mode: ${config.mode}, prefix: ${config.prefix}`);
      activity.recordPair({ phone, source: 'session', status: 'connected' });
    }
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      const wasRegistered = !!sock.authState.creds.registered;
      entry.status = 'closed';
      if (sessions.get(phone) === entry) sessions.delete(phone);
      const win = pairWindows.get(phone);
      if (!wasRegistered && win && Date.now() < win.expiresAt) {
        // Closed before linking, but the user asked to pair within the
        // last 5 minutes and may still be typing the code. Reconnect
        // (single socket) and re-request the same VIPMAMUN code.
        if (code === DisconnectReason.loggedOut) clearAuthFolder(authFolder);
        const secs = Math.round((win.expiresAt - Date.now()) / 1000);
        console.log(`🔄 ${phone} pairing socket closed before linking — reconnecting and re-requesting code (${secs}s left in pairing window).`);
        schedulePairReconnect(phone, win);
      } else if (code === DisconnectReason.loggedOut) {
        // Clear the dead session and WAIT. No reconnect, no new code
        // until the user asks to pair again (on demand).
        clearPairWindow(phone);
        console.log(`🚪 ${phone} logged out. Session cleared — waiting for next pair request.`);
        clearAuthFolder(authFolder);
      } else if (!wasRegistered) {
        // Unregistered socket closed with no active pairing window
        // (idle boot socket, or window expired). Wait for the next
        // on-demand pair request, which starts a fresh socket + window.
        console.log(`⏸️ ${phone} pairing socket closed before linking — waiting for next pair request.`);
      } else {
        clearPairWindow(phone); // registered: pairing is done
        console.log(`🔄 ${phone} connection closed, reconnecting...`);
        setTimeout(() => {
          startSession(phone, { folder: authFolder, isMain, requestCode: false }).catch((e) =>
            console.error(`Reconnect failed for ${phone}:`, e.message));
        }, 2000);
      }
    }
  });
  let inflight = 0;
  sock.ev.on('messages.upsert', ({ messages, type }) => {
    // v2.2.6: INGEST FIRST for every message of every type, synchronously,
    // before any filter/handling — cache media + [msg] diagnostic log +
    // placeholder-resend for decrypt-failure arrivals. Commands only
    // from live 'notify' messages.
    const list = type === 'notify' ? (messages || []) : (messages || []).slice(-200);
    for (const m of list) ingestMessage(sock, m, type);
    if (type !== 'notify') return; // append/prepend: cache only, no commands
    for (const m of list) {
      if (!m.message) continue;
      if (inflight >= 30) continue; // flood guard: already ingested/cached
      inflight++;
      handleMessage(sock, m).catch((e) => console.error('handleMessage:', e.message))
        .finally(() => { inflight--; });
    }
  });
  // History sync can also carry view-once sent while offline: ingest
  // (cache only) so .vv reply lookup can hit.
  sock.ev.on('messaging-history.set', ({ messages }) => {
    for (const m of (messages || []).slice(-200)) ingestMessage(sock, m, 'history');
  });
  // Anti-call: reject incoming calls when owner turned .anticall on
  sock.ev.on('call', async (calls) => {
    if (!store.getSetting('anticall:' + phone, false)) return;
    for (const call of calls || []) {
      if (call.status !== 'offer') continue;
      try {
        if (typeof sock.rejectCall === 'function') await sock.rejectCall(call.id, call.from);
        console.log(`📵 Anti-call rejected call from ${call.from} for ${phone}`);
        await sock.sendMessage(call.from, { text: '📵 Calls are not accepted on this number. Please send a message. — VIP MAMUN Bot' }).catch(() => {});
      } catch (e) { console.error('Anti-call reject failed:', e.message); }
    }
  });
  sock.ev.on('group-participants.update', (u) => handleParticipants(sock, u));
  sock.ev.on('messages.update', (updates) => handleMessageUpdate(sock, updates));

  // Code ONLY when explicitly asked for (user just tapped Pair and gave
  // the number). Boot and reconnect pass requestCode:false.
  if (requestCode && !registered) {
    openPairWindow(phone, { folder: authFolder, isMain, expiresAt: pairWindowExpiresAt });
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
async function pairNumber(rawPhone, source = 'whatsapp') {
  const phone = normalizePhone(rawPhone);
  if (!phone) throw new Error('Enter a valid WhatsApp number with country code, e.g. 919876543210');
  try {
  if (isMainPhone(phone)) { const r = await requestMainPairingCode(); activity.recordPair({ phone, source, status: r.status }); return r; }
  const existing = sessions.get(phone);
  if (existing && existing.status === 'connected') {
    activity.recordPair({ phone, source, status: 'connected' });
    return { phone, code: PAIR_CODE, status: 'connected' };
  }
  if (existing && existing.status !== 'closed') {
    openPairWindow(phone, { folder: existing.folder, isMain: existing.isMain });
    const code = await requestPairingCodeNow(existing);
    activity.recordPair({ phone, source, status: existing.status });
    return { phone, code, status: existing.status };
  }
  openPairWindow(phone, {});
  const entry = await startSession(phone, { requestCode: true });
  activity.recordPair({ phone, source, status: entry.status });
  return { phone, code: entry.code || PAIR_CODE, status: entry.status };
  } catch (e) {
    activity.recordPair({ phone, source, status: 'failed', error: String(e.message || e).slice(0, 200) });
    throw e;
  }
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
    const delay = restoreSessions._n = (restoreSessions._n || 0) + 250;
    setTimeout(() => startSession(phone).catch((e) =>
      console.error(`Restore failed for ${phone}:`, e.message)), delay).unref?.();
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
    if (ipCooldown.size > 1000) ipCooldown.clear();
    ipCooldown.set(ip, Date.now());
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 4096) req.destroy(); });
    req.on('end', async () => {
      try {
        let phone = '';
        try { phone = JSON.parse(body).phone; }
        catch { phone = new URLSearchParams(body).get('phone'); }
        const result = await pairNumber(phone, 'web');
        sendJson(res, 200, result);
      } catch (e) {
        sendJson(res, 400, { error: e.message });
      }
    });
    return true;
  }
  return false;
}

function getSessionsInfo() {
  const out = [];
  const seen = new Set();
  for (const [phone, e] of sessions) {
    seen.add(phone);
    out.push({ phone, status: e.status === 'waiting' ? 'not-paired' : e.status, isMain: !!e.isMain, startedAt: e.startedAt });
  }
  // Saved-but-not-running sessions on disk
  try {
    for (const dir of fs.readdirSync(SESSIONS_DIR)) {
      const phone = normalizePhone(dir);
      if (!phone || phone !== dir || seen.has(phone)) continue;
      if (fs.existsSync(path.join(SESSIONS_DIR, dir, 'creds.json')))
        out.push({ phone, status: 'saved', isMain: false, startedAt: 0 });
    }
  } catch {}
  const main = mainPhone();
  if (main && !seen.has(main)) out.push({ phone: main, status: 'not-paired', isMain: true, startedAt: 0 });
  return out.sort((a, b) => (b.isMain - a.isMain) || a.phone.localeCompare(b.phone));
}

module.exports = {
  getSessionsInfo,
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
  pairWindows,
  PAIR_WINDOW_MS,
};
