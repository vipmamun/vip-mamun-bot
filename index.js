// VIP MAMUN Bot — WhatsApp group bot (Baileys)
// Login: pairing code. Set PHONE_NUMBER=91XXXXXXXXXX (country code + number) or pass as arg:
//   node index.js 91XXXXXXXXXX
const http = require('http');
const config = require('./config');
const { handleMessage, handleParticipants } = require('./lib/handler');

// Tiny keep-alive HTTP server for free hosting (Render etc.) — also the
// target for UptimeRobot pings so the free instance does not sleep.
const PORT = process.env.PORT || 3000;
http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('VIP MAMUN Bot alive');
}).listen(PORT, () => console.log(`🌐 Keep-alive server on port ${PORT}`));

async function start() {
  let baileys;
  try {
    baileys = require('@whiskeysockets/baileys');
  } catch {
    console.error('❌ Baileys not installed. Run: npm install');
    process.exit(1);
  }
  const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion,
  } = baileys;
  const pino = require('pino');

  const { state, saveCreds } = await useMultiFileAuthState(config.sessionFolder);
  const { version } = await fetchLatestBaileysVersion();
  const sock = makeWASocket({
    version,
    auth: state,
    logger: pino({ level: 'silent' }),
    printQRInTerminal: false,
    browser: ['Ubuntu', 'Chrome', '20.0.04'],
  });

  // Pairing-code login (no QR scan needed)
  let phone = (process.argv[2] || config.phoneNumber || '').replace(/\D/g, '');
  if (phone.length % 2 === 0 && phone.slice(0, phone.length/2) === phone.slice(phone.length/2)) phone = phone.slice(0, phone.length/2);
  if (!sock.authState.creds.registered) {
    if (!phone) {
      console.log('📱 No session found. Start with your number for a pairing code:');
      console.log('   node index.js 91XXXXXXXXXX   (country code + number, digits only)');
      console.log('   or set PHONE_NUMBER in the environment.');
    } else {
      setTimeout(async () => {
        try {
          const code = await sock.requestPairingCode(phone, 'VIPMAMUN');
          console.log(`\n🔑 Pairing code for ${phone}: ${code}`);
          console.log('WhatsApp → Settings → Linked devices → Link a device → Link with phone number instead\n');
        } catch (e) {
          console.error('Pairing code failed:', e.message);
        }
      }, 3000);
    }
  }

  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('connection.update', (u) => {
    const { connection, lastDisconnect } = u;
    if (connection === 'open') console.log(`✅ ${config.botName} connected! Mode: ${config.mode}, prefix: ${config.prefix}`);
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      if (code === DisconnectReason.loggedOut) {
        console.log('🚪 Logged out. Delete the session folder and pair again.');
      } else {
        console.log('🔄 Connection closed, reconnecting...');
        start();
      }
    }
  });
  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const m of messages) await handleMessage(sock, m);
  });
  sock.ev.on('group-participants.update', (u) => handleParticipants(sock, u));
}

start().catch((e) => { console.error(e); process.exit(1); });
