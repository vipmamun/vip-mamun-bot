// 👑 VIP MAMUN Bot — Telegram PAIR-ONLY bot (GOD LEVEL premium, no deps)
// Flow: /start -> force-join gate FIRST (@vipmamunbug + Instagram)
//       -> ✅ I Joined -> 🔗 Pair WhatsApp -> send number -> VIPMAMUN code.
// Nothing else: no menu, no owner, no WhatsApp info. No video (instant).
// Premium animation only during pairing: typing + progress bar edits.
const TOKEN = process.env.TELEGRAM_TOKEN || '';
const TG_CHANNEL = process.env.TG_CHANNEL || '@vipmamunbug';
const TG_CHANNEL_URL = process.env.TG_CHANNEL_URL ||
  (TG_CHANNEL.startsWith('@') ? `https://t.me/${TG_CHANNEL.slice(1)}` : '');
const IG_URL = process.env.IG_URL || 'https://instagram.com/its_mamun_king_';
const API = TOKEN ? `https://api.telegram.org/bot${TOKEN}` : '';

const pending = new Map(); // userId -> { arg } waiting for force-join
const awaitingNumber = new Map(); // userId -> chatId
let started = false;
let offset = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function tg(method, params = {}, timeoutMs = 15000) {
  const res = await fetch(`${API}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params), signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await res.json().catch(() => ({}));
  if (!data.ok) throw new Error(`Telegram ${method} failed: ${data.description || res.status}`);
  return data.result;
}
async function send(chatId, text, extra = {}) {
  return tg('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true, ...extra });
}
const LINE = '━'.repeat(24);
function header(subtitle) {
  return [
    '╔══════════════════════════╗',
    '   👑 <b>VIP MAMUN BOT</b> 👑',
    '   💎 <i>GOD LEVEL EDITION</i> 💎',
    '╚══════════════════════════╝',
    subtitle ? `✨ <b>${subtitle}</b> ✨` : '',
  ].filter(Boolean).join('\n');
}
const pairKeyboard = () => ({ inline_keyboard: [[{ text: '🔗 Pair WhatsApp', callback_data: 'pair' }]] });
const joinKeyboard = () => ({
  inline_keyboard: [
    ...(TG_CHANNEL_URL ? [[{ text: '📢 Join Telegram Channel', url: TG_CHANNEL_URL }]] : []),
    ...(IG_URL ? [[{ text: '📸 Follow on Instagram', url: IG_URL }]] : []),
    [{ text: '✅ I Joined — Unlock 🔓', callback_data: 'check_join' }],
  ],
});
const statusKeyboard = (phone) => ({
  inline_keyboard: [
    [{ text: '🔍 Check Status', callback_data: `status:${phone}` }],
    [{ text: '🔁 Pair Again', callback_data: 'pair' }],
  ],
});

async function isChannelMember(userId) {
  if (!TG_CHANNEL) return true;
  try {
    const m = await tg('getChatMember', { chat_id: TG_CHANNEL, user_id: userId }, 5000);
    const member = ['creator', 'administrator', 'member'].includes(m.status) ||
      (m.status === 'restricted' && m.is_member);
    console.log(`🔒 Force-join gate: user ${userId} status=${m.status} -> ${member ? 'allowed' : 'BLOCKED'}`);
    return member;
  } catch (e) {
    console.error(`🔒 Force-join gate: user ${userId} check failed, fail-open (bot must be admin in ${TG_CHANNEL}):`, e.message);
    return true;
  }
}
async function sendJoinGate(chatId) {
  return send(chatId, [
    header('🔒 VIP Access Locked'), '',
    '👑 King, first unlock your <b>VIP access</b>:', '',
    '1️⃣ 📢 Join our <b>Telegram channel</b>',
    '2️⃣ 📸 Follow us on <b>Instagram</b>',
    '3️⃣ ✅ Tap <b>I Joined — Unlock</b>', '',
    LINE, '💎 <i>Free forever for channel members</i> 💎',
  ].join('\n'), { reply_markup: joinKeyboard() });
}
// Gate FIRST for everything except the check_join callback itself.
async function blockedByGate(chatId, userId, arg = '') {
  if (!userId || (await isChannelMember(userId))) return false;
  pending.set(userId, { arg });
  await sendJoinGate(chatId);
  return true;
}
async function sendStart(chatId, name) {
  return send(chatId, [
    header('Welcome, ' + esc(name || 'King') + ' 👑'), '',
    '🔗 Connect your <b>own WhatsApp bot</b> in 1 minute.', '',
    LINE,
    '👇 Tap <b>Pair WhatsApp</b> and send your number.',
    LINE,
    '⚡ <i>Powered by VIP MAMUN — Darkest World</i> 🌑',
  ].join('\n'), { reply_markup: pairKeyboard() });
}
async function askNumber(chatId, userId) {
  if (userId) awaitingNumber.set(userId, chatId);
  return send(chatId, [
    header('🔗 Pair Your WhatsApp'), '',
    '📱 Send your WhatsApp number with country code,',
    'just the number:', '',
    '👉 Example: <code>919876543210</code>', '',
    '💡 <i>The bot runs on that number.</i>',
  ].join('\n'));
}

// Premium pairing animation: typing + progress edits, while code generates.
async function handlePair(chatId, arg) {
  const target = String(arg || '').replace(/\D/g, '');
  if (!target) return askNumber(chatId, null);
  const bar = (p) => '▰'.repeat(Math.round(p / 10)) + '▱'.repeat(10 - Math.round(p / 10));
  let progressMsg = null;
  try {
    progressMsg = await send(chatId, `${header('🔗 Pairing...')}\n\n⚡ Generating your code...\n[${bar(10)}] 10%`);
  } catch {}
  const animate = (async () => {
    for (const p of [30, 55, 80]) {
      await sleep(350);
      tg('sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {});
      if (progressMsg) {
        await tg('editMessageText', {
          chat_id: chatId, message_id: progressMsg.message_id, parse_mode: 'HTML',
          text: `${header('🔗 Pairing...')}\n\n⚡ Generating your code...\n[${bar(p)}] ${p}%`,
        }).catch(() => {});
      }
    }
  })();
  try {
    const { pairNumber } = require('./pair');
    const [{ phone, code, status }] = await Promise.all([pairNumber(target, 'telegram'), animate]);
    if (progressMsg) {
      await tg('editMessageText', {
        chat_id: chatId, message_id: progressMsg.message_id, parse_mode: 'HTML',
        text: `${header('🔗 Pairing...')}\n\n✅ Code ready!\n[${bar(100)}] 100%`,
      }).catch(() => {});
    }
    const steps = [
      LINE, '📱 <b>On your phone:</b>',
      '1️⃣ Open <b>WhatsApp</b> → ⚙️ <b>Settings</b>',
      '2️⃣ Tap <b>Linked devices</b> → <b>Link a device</b>',
      '3️⃣ Tap <b>Link with phone number instead</b>',
      `4️⃣ Enter code: <code>${esc(code)}</code>`,
      LINE, '🎉 Then send <code>.menu</code> in any WhatsApp chat!',
      '⏰ <i>Enter it now — code window is 5 minutes.</i>',
    ];
    if (status === 'connected') {
      return send(chatId, [header('✅ Already Connected'), '',
        `🎉 <code>+${esc(phone)}</code> is <b>live</b>, King!`,
        'Send <code>.menu</code> in any WhatsApp chat 👑'].join('\n'),
        { reply_markup: statusKeyboard(phone) });
    }
    return send(chatId, [
      header(status === 'main' ? '🔑 Main Bot — Enter Code' : '🔑 Your Pairing Code'), '',
      `📱 Number: <code>+${esc(phone)}</code>`,
      `🔑 Code (tap to copy): <code>${esc(code)}</code>`, '',
      ...steps,
    ].join('\n'), { reply_markup: statusKeyboard(phone) });
  } catch (e) {
    await animate.catch(() => {});
    return send(chatId, [header('❌ Pairing Failed'), '', esc(e.message), '',
      '🔁 Tap <b>Pair Again</b> and check the number.'].join('\n'),
      { reply_markup: { inline_keyboard: [[{ text: '🔁 Pair Again', callback_data: 'pair' }]] } });
  }
}
async function handleStatus(chatId, phone) {
  let status = 'unknown';
  try { status = require('./pair').pairStatus(phone).status; } catch {}
  const lines = {
    connected: ['✅ <b>CONNECTED &amp; LIVE!</b> 🎉', 'Send <code>.menu</code> in WhatsApp, King 👑'],
    pairing: ['⏳ <b>Waiting for code entry…</b>', 'Enter <code>VIPMAMUN</code> in WhatsApp Linked devices, then check again.'],
    saved: ['💾 <b>Session saved</b> — bot is restarting it.', 'Give it a few seconds, then check again.'],
    closed: ['🔴 <b>Disconnected.</b>', 'Tap Pair Again to reconnect.'],
    'not-paired': ['⚪ <b>Not paired yet.</b>', 'Tap Pair Again and enter the code.'],
    invalid: ['❌ <b>Invalid number.</b>', 'Tap Pair Again with a correct number.'],
  }[status] || ['❓ <b>Status unknown.</b>', 'Try checking again in a moment.'];
  return send(chatId, [header('🔍 Bot Status'), '', `📱 <code>+${esc(phone)}</code>`, ...lines].join('\n'),
    { reply_markup: statusKeyboard(phone) });
}

async function handleCallback(cq) {
  const chatId = cq.message?.chat?.id;
  const userId = cq.from?.id;
  const name = cq.from?.first_name || 'King';
  const data = cq.data || '';
  const toast = (text) => tg('answerCallbackQuery', { callback_query_id: cq.id, text }).catch(() => {});
  if (!chatId) return toast();
  if (data === 'check_join') {
    if (await isChannelMember(userId)) {
      await toast('🔓 VIP access unlocked!');
      const p = pending.get(userId);
      pending.delete(userId);
      await send(chatId, '✅ <b>Thanks for joining, King!</b> 👑');
      if (p?.arg) return handlePair(chatId, p.arg);
      if (p) return askNumber(chatId, userId);
      return sendStart(chatId, name);
    }
    await toast('🔒 Join the channel first!');
    return sendJoinGate(chatId);
  }
  if (data === 'pair' || data === 'home') {
    await toast('🔗 Pair WhatsApp');
    if (await blockedByGate(chatId, userId, '')) return;
    return data === 'pair' ? askNumber(chatId, userId) : sendStart(chatId, name);
  }
  if (data.startsWith('status:')) {
    await toast('🔍 Checking…');
    if (await blockedByGate(chatId, userId, '')) return;
    return handleStatus(chatId, data.slice('status:'.length));
  }
  // Old menu/owner buttons from previous version -> pair only
  await toast('🔗 Pair WhatsApp');
  if (await blockedByGate(chatId, userId, '')) return;
  return sendStart(chatId, name);
}

async function handleUpdate(update) {
  try {
    const label = update.callback_query
      ? `callback:${update.callback_query.data || ''}`
      : (update.message?.text || '').slice(0, 40);
    console.log('📨 Telegram update:', label);
    if (update.callback_query) return await handleCallback(update.callback_query);
    const msg = update.message;
    if (!msg || !msg.chat || typeof msg.text !== 'string') return;
    const chatId = msg.chat.id;
    const userId = msg.from?.id;
    const name = msg.from?.first_name || 'King';
    const text = msg.text.trim();
    const match = text.match(/^\/([a-zA-Z]+)(?:@\S+)?\s*([\s\S]*)$/);
    if (!match) {
      const digits = text.replace(/\D/g, '');
      const looksLikeNumber = /^\+?[\d\s-]{10,17}$/.test(text) && digits.length >= 10 && digits.length <= 15;
      if (looksLikeNumber && (awaitingNumber.has(userId) || digits.length >= 11)) {
        awaitingNumber.delete(userId);
        if (await blockedByGate(chatId, userId, digits)) return;
        return handlePair(chatId, digits);
      }
      if (await blockedByGate(chatId, userId, '')) return;
      return sendStart(chatId, name);
    }
    const cmd = match[1].toLowerCase();
    const arg = (match[2] || '').trim();
    // Pair-only bot: every command goes through force-join first.
    if (cmd === 'pair') {
      if (await blockedByGate(chatId, userId, arg)) return;
      return arg ? handlePair(chatId, arg) : askNumber(chatId, userId);
    }
    if (await blockedByGate(chatId, userId, '')) return;
    return sendStart(chatId, name);
  } catch (e) {
    console.error('Telegram handleUpdate error:', e.message);
  }
}

async function pollLoop() {
  let delay = 1000;
  for (;;) {
    try {
      const updates = await tg('getUpdates', { offset, timeout: 30, allowed_updates: ['message', 'callback_query'] }, 40000);
      delay = 1000;
      for (const update of updates) {
        offset = update.update_id + 1;
        handleUpdate(update).catch((e) => console.error('Telegram handleUpdate error:', e.message));
      }
    } catch (e) {
      console.error('Telegram polling error:', e.message);
      await sleep(delay);
      delay = Math.min(delay * 2, 30000);
    }
  }
}
async function startTelegram() {
  if (!TOKEN) {
    console.log('📨 Telegram bot off (set TELEGRAM_TOKEN to enable /pair from Telegram)');
    return false;
  }
  if (started) return true;
  started = true;
  try {
    await tg('deleteWebhook', { drop_pending_updates: false }).catch(() => {});
    const me = await tg('getMe');
    await tg('setMyCommands', {
      commands: [
        { command: 'start', description: '👑 VIP MAMUN Bot — pair your WhatsApp' },
        { command: 'pair', description: '🔗 Pair your WhatsApp bot' },
      ],
    }).catch(() => {});
    console.log(`📨 Telegram bot @${me.username} started — /pair <number> gives code VIPMAMUN`);
  } catch (e) {
    console.error('📨 Telegram bot failed to start (check TELEGRAM_TOKEN):', e.message);
    started = false;
    return false;
  }
  pollLoop();
  return true;
}
module.exports = { startTelegram, _handleUpdate: handleUpdate };
