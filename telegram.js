// VIP MAMUN Bot — Telegram pairing bot (no extra dependencies)
//
// Lets anyone connect their own WhatsApp bot from Telegram:
//   /start              -> welcome + how to pair
//   /pair 91XXXXXXXXXX  -> pairing code VIPMAMUN + linking steps
//   /menu               -> WhatsApp bot command menu
//   /owner              -> owner contact numbers
//
// Setup (owner only, one time):
//   1. On Telegram, open @BotFather -> /newbot -> copy the token
//   2. Set env TELEGRAM_TOKEN=<token> on the host (Railway/Render/Termux)
//   3. Restart. Without the token this file does nothing.
//
// Uses the Telegram Bot API with fetch long-polling (Node 18+).

const config = require('./config');

const TOKEN = process.env.TELEGRAM_TOKEN || '';
// Force-join gate: users must join the Telegram channel before
// /start, /help, /menu and /pair.
// TG_CHANNEL = @channelusername or -100xxxxxxxxxx (bot must be admin there)
// TG_CHANNEL_URL = https://t.me/yourchannel   IG_URL = https://instagram.com/you
const TG_CHANNEL = process.env.TG_CHANNEL || '@vipmamunbug';
const TG_CHANNEL_URL = process.env.TG_CHANNEL_URL ||
  (TG_CHANNEL.startsWith('@') ? `https://t.me/${TG_CHANNEL.slice(1)}` : '');
const IG_URL = process.env.IG_URL || 'https://instagram.com/its_mamun_king_';
const pendingPair = new Map(); // userId -> { chatId, arg } waiting for join
const pendingStart = new Map(); // userId -> { chatId, cmd, name } waiting for join
const API = TOKEN ? `https://api.telegram.org/bot${TOKEN}` : '';

let started = false;
let offset = 0;

async function tg(method, params = {}, timeoutMs = 15000) {
  const res = await fetch(`${API}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await res.json().catch(() => ({}));
  if (!data.ok) {
    throw new Error(`Telegram ${method} failed: ${data.description || res.status}`);
  }
  return data.result;
}

// Telegram caps a message at 4096 chars — split long texts (e.g. /menu).
async function send(chatId, text, extra = {}) {
  const chunks = [];
  let rest = String(text);
  while (rest.length > 4000) {
    let cut = rest.lastIndexOf('\n', 4000);
    if (cut < 1000) cut = 4000;
    chunks.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\n/, '');
  }
  chunks.push(rest);
  for (const chunk of chunks) {
    await tg('sendMessage', { chat_id: chatId, text: chunk, ...extra });
  }
}

function ownerText() {
  const numbers = (config.ownerNumbers || []).map((n) => `+${n}`).join('\n');
  return `👑 Owner / Developer: ${config.ownerName}\n📱 Contact:\n${numbers}`;
}

function startText() {
  return [
    `👑 Welcome to ${config.botName}!`,
    '',
    'Connect your own WhatsApp bot from here — easy:',
    '',
    '1️⃣ Send: /pair 91XXXXXXXXXX',
    '   (your WhatsApp number with country code)',
    '2️⃣ You will get the pairing code: VIPMAMUN',
    '3️⃣ Open WhatsApp → Settings → Linked devices',
    '4️⃣ Tap Link a device → Link with phone number instead',
    '5️⃣ Enter the code VIPMAMUN',
    '6️⃣ Send .menu in any WhatsApp chat 🎉',
    '',
    'Commands:',
    '/pair <number> — pair your WhatsApp bot',
    '/menu — see all bot commands',
    '/owner — owner contact',
  ].join('\n');
}

async function isChannelMember(userId) {
  if (!TG_CHANNEL) return true; // gate off until owner sets TG_CHANNEL
  try {
    const m = await tg('getChatMember', { chat_id: TG_CHANNEL, user_id: userId });
    return ['creator', 'administrator', 'member'].includes(m.status) ||
      (m.status === 'restricted' && m.is_member);
  } catch (e) {
    // Bot not admin in channel / wrong TG_CHANNEL: don't lock everyone out.
    console.error('Force-join check failed (bot must be admin in TG_CHANNEL):', e.message);
    return true;
  }
}

function joinKeyboard() {
  const rows = [];
  if (TG_CHANNEL_URL) rows.push([{ text: '📢 Join Telegram Channel', url: TG_CHANNEL_URL }]);
  if (IG_URL) rows.push([{ text: '📸 Follow on Instagram', url: IG_URL }]);
  rows.push([{ text: '✅ I Joined — Check', callback_data: 'check_join' }]);
  return { inline_keyboard: rows };
}

async function sendJoinGate(chatId) {
  return send(chatId,
    '🔒 First join our channels, then tap ✅ I Joined:\n\n' +
    '1️⃣ Join the Telegram channel\n' +
    '2️⃣ Follow on Instagram\n\n' +
    'After joining, tap the check button below 👇',
    { reply_markup: joinKeyboard() });
}

async function sendMenu(chatId, name) {
  const { commands } = require('./lib/commands');
  const { buildMenu } = require('./lib/menu');
  return send(chatId, buildMenu(config, commands, name || 'User'));
}

// Returns true when the user is blocked by the force-join gate (gate sent).
async function blockedByGate(chatId, userId, pending) {
  if (!userId || (await isChannelMember(userId))) return false;
  if (pending.pair) pendingPair.set(userId, pending.pair);
  else pendingStart.set(userId, pending.start);
  await sendJoinGate(chatId);
  return true;
}

async function handlePair(chatId, arg) {
  const target = String(arg || '').replace(/\D/g, '');
  if (!target) {
    return send(chatId,
      '📱 Usage: /pair 91XXXXXXXXXX\n' +
      'Send your own WhatsApp number with country code.\n' +
      'Example: /pair 919876543210');
  }
  await send(chatId, `⏳ Generating pairing code for +${target}...`);
  try {
    // Lazy require: pair -> handler -> commands, avoids any require cycle.
    const { pairNumber } = require('./pair');
    const { phone, code, status } = await pairNumber(target);
    if (status === 'connected') {
      return send(chatId,
        `✅ +${phone} is already connected!\n` +
        'Send .menu in any WhatsApp chat to use your bot 🎉');
    }
    return send(chatId, [
      `🔑 Pairing code for +${phone}: ${code}`,
      '',
      'Now on your phone:',
      '1. Open WhatsApp → Settings → Linked devices',
      '2. Tap Link a device',
      '3. Tap Link with phone number instead',
      `4. Enter the code: ${code}`,
      '',
      'Then send .menu in any WhatsApp chat 🎉',
      '(Code expires fast — enter it now. If it fails, send /pair again.)',
    ].join('\n'));
  } catch (e) {
    return send(chatId, `❌ ${e.message}`);
  }
}

async function handleUpdate(update) {
  if (update.callback_query) {
    const cq = update.callback_query;
    const chatId = cq.message?.chat?.id;
    await tg('answerCallbackQuery', { callback_query_id: cq.id }).catch(() => {});
    if (cq.data === 'check_join' && chatId) {
      if (await isChannelMember(cq.from.id)) {
        const pending = pendingPair.get(cq.from.id);
        const pendingCmd = pendingStart.get(cq.from.id);
        pendingPair.delete(cq.from.id);
        pendingStart.delete(cq.from.id);
        await send(chatId, '✅ Thanks for joining!');
        if (pending) return handlePair(chatId, pending.arg);
        if (pendingCmd?.cmd === 'menu') return sendMenu(chatId, pendingCmd.name);
        return send(chatId, startText());
      }
      return sendJoinGate(chatId);
    }
    return;
  }
  const msg = update.message;
  if (!msg || !msg.chat || typeof msg.text !== 'string') return;
  const chatId = msg.chat.id;
  const text = msg.text.trim();
  // "/pair@BotName 91..." in groups -> cmd "pair", arg "91..."
  const match = text.match(/^\/([a-zA-Z]+)(?:@\S+)?\s*([\s\S]*)$/);
  if (!match) {
    return send(chatId, '👋 Send /start to see how to pair your WhatsApp bot.');
  }
  const cmd = match[1].toLowerCase();
  const arg = (match[2] || '').trim();

  const userId = msg.from?.id;
  const name = msg.from?.first_name || 'User';
  if (cmd === 'start' || cmd === 'help' || cmd === 'menu') {
    if (await blockedByGate(chatId, userId, { start: { chatId, cmd, name } })) return;
    return cmd === 'menu' ? sendMenu(chatId, name) : send(chatId, startText());
  }
  if (cmd === 'pair') {
    if (await blockedByGate(chatId, userId, { pair: { chatId, arg } })) return;
    return handlePair(chatId, arg);
  }
  if (cmd === 'owner') return send(chatId, ownerText());
  return send(chatId, '❓ Unknown command. Send /start to see the list.');
}

async function pollLoop() {
  let delay = 1000;
  for (;;) {
    try {
      // Long-poll: Telegram holds the request up to 30s until updates arrive.
      const updates = await tg('getUpdates', {
        offset,
        timeout: 30,
        allowed_updates: ['message', 'callback_query'],
      }, 40000);
      delay = 1000;
      for (const update of updates) {
        offset = update.update_id + 1;
        handleUpdate(update).catch((e) =>
          console.error('Telegram handleUpdate error:', e.message));
      }
    } catch (e) {
      console.error('Telegram polling error:', e.message);
      await new Promise((r) => setTimeout(r, delay));
      delay = Math.min(delay * 2, 30000); // back off, max 30s
    }
  }
}

// Start the Telegram bot if TELEGRAM_TOKEN is set. Safe to call once;
// returns true if started, false if no token (bot keeps running as before).
async function startTelegram() {
  if (!TOKEN) {
    console.log('📨 Telegram bot off (set TELEGRAM_TOKEN to enable /pair from Telegram)');
    return false;
  }
  if (started) return true;
  started = true;
  try {
    // Long-polling and webhooks can't run together — clear any old webhook.
    await tg('deleteWebhook', { drop_pending_updates: false }).catch(() => {});
    const me = await tg('getMe');
    await tg('setMyCommands', {
      commands: [
        { command: 'start', description: 'How to pair your WhatsApp bot' },
        { command: 'pair', description: 'Pair: /pair 91XXXXXXXXXX' },
        { command: 'menu', description: 'All WhatsApp bot commands' },
        { command: 'owner', description: 'Owner contact' },
      ],
    }).catch(() => {});
    console.log(`📨 Telegram bot @${me.username} started — /pair <number> gives code VIPMAMUN`);
  } catch (e) {
    console.error('📨 Telegram bot failed to start (check TELEGRAM_TOKEN):', e.message);
    started = false;
    return false;
  }
  pollLoop(); // runs forever in background
  return true;
}

module.exports = { startTelegram, _handleUpdate: handleUpdate };
