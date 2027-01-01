// VIP MAMUN Bot — WhatsApp group bot (Baileys), multi-user
// Main bot: set PHONE_NUMBER=91XXXXXXXXXX (country code + number) or pass as arg:
//   node index.js 91XXXXXXXXXX
// Anyone else can pair their own number:
//   Web page:  /pair   (enter number -> code VIPMAMUN)
//   WhatsApp:  .pair 91XXXXXXXXXX
//   Telegram:  /pair 91XXXXXXXXXX  (needs TELEGRAM_TOKEN env, see telegram.js)
// Each user runs in sessions/<number>/ with their own bot socket.
// Crash guard (v2.2.3): Baileys decrypt/retry errors (bad-request in
// sendRetryRequest) must never kill the whole bot for everyone.
process.on('unhandledRejection', (err) => {
  console.error('[guard] unhandledRejection (ignored):', err && err.message ? err.message : err);
});
process.on('uncaughtException', (err) => {
  console.error('[guard] uncaughtException (ignored):', err && err.message ? err.message : err);
});
const http = require('http');
const config = require('./config');
const { startSession, restoreSessions, handlePairRequest, normalizePhone } = require('./pair');
const { handleAdminRequest } = require('./lib/admin');
require('./lib/activity').captureConsole();

// Keep-alive HTTP server for free hosting (Render/Railway etc.) — also
// serves the /pair page and is the target for UptimeRobot pings.
const PORT = process.env.PORT || 3000;
http.createServer((req, res) => {
  if (handleAdminRequest(req, res)) return;
  if (handlePairRequest(req, res)) return;
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('VIP MAMUN Bot alive — pair your own bot at /pair');
}).listen(PORT, () => console.log(`🌐 Keep-alive + pair server on port ${PORT} (/pair, /admin)`));

async function start() {
  // Main bot (owner's number, original session folder)
  const phone = normalizePhone(process.argv[2] || config.phoneNumber);
  if (phone) {
    // No pairing code at boot: a boot-time code expires / gets
    // invalidated by reconnects before the user can type it. The code
    // is generated fresh only when the user asks (Telegram Pair ->
    // number, web /pair, or .pair). If already linked, this connects.
    await startSession(phone, {
      folder: config.sessionFolder, isMain: true, requestCode: false,
    });
  } else {
    console.log('📱 No main PHONE_NUMBER set. Anyone can still pair at /pair or with .pair <number>');
  }
  // Restart bots for users who paired before
  await restoreSessions();
  // Telegram pairing bot (only if TELEGRAM_TOKEN is set)
  const { startTelegram } = require('./telegram');
  await startTelegram().catch((e) => console.error('Telegram start error:', e.message));
}

start().catch((e) => { console.error(e); process.exit(1); });
