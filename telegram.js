// 👑 VIP MAMUN Bot — Telegram pairing bot (GOD LEVEL premium, no deps)
//
//   /start              -> 👑 premium welcome text + buttons (instant, no video)
//   🔗 Pair WhatsApp    -> wizard: send number -> code VIPMAMUN -> steps
//   /pair 91XXXXXXXXXX  -> same wizard directly
//   📋 Menu / /menu     -> WhatsApp bot command menu
//   👑 Owner / /owner   -> owner contact + WhatsApp buttons
//
// Force-join gate on /start, /help, /menu, /pair and the Pair button:
// join @vipmamunbug + follow Instagram first, then ✅ I Joined.
//
// Setup: BotFather token in env TELEGRAM_TOKEN. Bot must be admin in
// TG_CHANNEL for the gate check to enforce (fails open otherwise).

const config = require('./config');

const TOKEN = process.env.TELEGRAM_TOKEN || '';
const TG_CHANNEL = process.env.TG_CHANNEL || '@vipmamunbug';
const TG_CHANNEL_URL = process.env.TG_CHANNEL_URL ||
  (TG_CHANNEL.startsWith('@') ? `https://t.me/${TG_CHANNEL.slice(1)}` : '');
const IG_URL = process.env.IG_URL || 'https://instagram.com/its_mamun_king_';
const API = TOKEN ? `https://api.telegram.org/bot${TOKEN}` : '';

const pendingPair = new Map(); // userId -> { chatId, arg } waiting for join
const pendingStart = new Map(); // userId -> { chatId, cmd, name } waiting for join
const awaitingNumber = new Map(); // userId -> chatId, wizard step: send number
let started = false;
let offset = 0;

const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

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

// HTML message, split at Telegram's 4096-char cap (keyboard on last chunk).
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
  let last;
  for (let i = 0; i < chunks.length; i++) {
    last = await tg('sendMessage', {
      chat_id: chatId,
      text: chunks[i],
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      ...(i === chunks.length - 1 ? extra : {}),
    });
  }
  return last;
}

// ── 💎 Premium branding ──────────────────────────────────────────────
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

function startKeyboard() {
  const rows = [
    [
      { text: '🔗 Pair WhatsApp', callback_data: 'pair' },
      { text: '📋 Menu', callback_data: 'menu' },
    ],
    [
      { text: '👑 Owner', callback_data: 'owner' },
      ...(TG_CHANNEL_URL ? [{ text: '📢 Channel', url: TG_CHANNEL_URL }] : []),
    ],
  ];
  if (IG_URL) rows.push([{ text: '📸 Instagram', url: IG_URL }]);
  return { inline_keyboard: rows };
}

function homeRow() {
  return [{ text: '🏠 Home', callback_data: 'home' }];
}

function startText(name) {
  return [
    header('Welcome, ' + esc(name || 'King') + ' 👑'),
    '',
    '🚀 Connect your <b>own WhatsApp bot</b> in 1 minute —',
    '138+ commands: group guard 🛡️, anti-link 🚫,',
    'song MP3 🎵, games 🎮, view-once 👀 &amp; more!',
    '',
    LINE,
    '🔗 Tap <b>Pair WhatsApp</b> below and send your number',
    '📋 Tap <b>Menu</b> to see every command',
    '👑 Tap <b>Owner</b> for the developer',
    LINE,
    '⚡ <i>Powered by VIP MAMUN — Darkest World</i> 🌑',
  ].join('\n');
}

function ownerText() {
  const numbers = (config.ownerNumbers || [])
    .map((n) => `📱 <code>+${esc(n)}</code>`).join('\n');
  return [
    header('Owner / Developer'),
    '',
    `👑 <b>${esc(config.ownerName)}</b>`,
    '🌑 Founder — <b>Darkest World</b>',
    '',
    numbers,
    '',
    '💬 Tap a button below to chat on WhatsApp 👇',
  ].join('\n');
}

function ownerKeyboard() {
  const rows = (config.ownerNumbers || []).map((n) => [
    { text: `💬 WhatsApp +${n}`, url: `https://wa.me/${n}` },
  ]);
  if (IG_URL) rows.push([{ text: '📸 Instagram', url: IG_URL }]);
  rows.push(homeRow());
  return { inline_keyboard: rows };
}

// 👑 Premium welcome — text + buttons only, instant reply (no video).
async function sendStart(chatId, name) {
  return send(chatId, startText(name), { reply_markup: startKeyboard() });
}

// ── 🔒 Force-join gate ───────────────────────────────────────────────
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
    return true; // fail open, never lock everyone out
  }
}

function joinKeyboard() {
  const rows = [];
  if (TG_CHANNEL_URL) rows.push([{ text: '📢 Join Telegram Channel', url: TG_CHANNEL_URL }]);
  if (IG_URL) rows.push([{ text: '📸 Follow on Instagram', url: IG_URL }]);
  rows.push([{ text: '✅ I Joined — Unlock 🔓', callback_data: 'check_join' }]);
  return { inline_keyboard: rows };
}

async function sendJoinGate(chatId) {
  return send(chatId, [
    header('🔒 VIP Access Locked'),
    '',
    '👑 King, first unlock your <b>VIP access</b>:',
    '',
    '1️⃣ 📢 Join our <b>Telegram channel</b>',
    '2️⃣ 📸 Follow us on <b>Instagram</b>',
    '3️⃣ ✅ Tap <b>I Joined — Unlock</b>',
    '',
    LINE,
    '💎 <i>Free forever for channel members</i> 💎',
  ].join('\n'), { reply_markup: joinKeyboard() });
}

// Returns true when blocked by the gate (gate message sent).
async function blockedByGate(chatId, userId, pending) {
  if (!userId || (await isChannelMember(userId))) return false;
  if (pending.pair) pendingPair.set(userId, pending.pair);
  else pendingStart.set(userId, pending.start);
  await sendJoinGate(chatId);
  return true;
}

// ── 📋 Menu ──────────────────────────────────────────────────────────
async function sendMenu(chatId, name) {
  const { commands } = require('./lib/commands');
  const { buildMenu } = require('./lib/menu');
  const menu = esc(buildMenu(config, commands, name || 'User'));
  return send(chatId, `${header('Command Menu')}\n<pre>${menu}</pre>`, {
    reply_markup: {
      inline_keyboard: [
        [{ text: '🔗 Pair WhatsApp', callback_data: 'pair' }],
        homeRow(),
      ],
    },
  });
}

// ── 🔗 Pairing wizard ────────────────────────────────────────────────
async function askNumber(chatId, userId) {
  if (userId) awaitingNumber.set(userId, chatId);
  return send(chatId, [
    header('🔗 Pair Your WhatsApp'),
    '',
    '📱 <b>Step 1 of 2</b> — send your WhatsApp number',
    'with country code, just the number:',
    '',
    '👉 Example: <code>919876543210</code>',
    '',
    '💡 <i>Use a spare number if you have one —',
    'the bot runs on that number.</i>',
  ].join('\n'), { reply_markup: { inline_keyboard: [homeRow()] } });
}

function statusKeyboard(phone) {
  return {
    inline_keyboard: [
      [{ text: '🔍 Check Status', callback_data: `status:${phone}` }],
      [
        { text: '🔁 Pair Again', callback_data: 'pair' },
        { text: '📋 Menu', callback_data: 'menu' },
      ],
      homeRow(),
    ],
  };
}

// Light animation only (no video): typing action + ⏳. .. ... progress edits.
function typing(chatId) {
  tg('sendChatAction', { chat_id: chatId, action: 'typing' }, 5000).catch(() => {});
}

async function handlePair(chatId, arg) {
  const target = String(arg || '').replace(/\D/g, '');
  if (!target) return askNumber(chatId, null);
  typing(chatId);
  const progress = await send(chatId, [
    header('⏳ Generating Your Code'),
    '',
    `📱 Number: <code>+${esc(target)}</code>`,
    '⚙️ Starting your personal bot ⏳.',
  ].join('\n')).catch(() => null);
  let dots = 1;
  const anim = progress?.message_id ? setInterval(() => {
    dots = dots % 3 + 1;
    typing(chatId);
    tg('editMessageText', {
      chat_id: chatId,
      message_id: progress.message_id,
      parse_mode: 'HTML',
      text: [
        header('⏳ Generating Your Code'),
        '',
        `📱 Number: <code>+${esc(target)}</code>`,
        `⚙️ Starting your personal bot ⏳${'.'.repeat(dots)}`,
      ].join('\n'),
    }, 5000).catch(() => {});
  }, 800) : null;
  try {
    const { pairNumber } = require('./pair'); // lazy: avoids require cycle
    const { phone, code, status } = await pairNumber(target);
    if (anim) clearInterval(anim);
    if (status === 'main') {
      return send(chatId, [
        header('🔑 Main Bot — Enter Code'),
        '',
        `📱 Number: <code>+${esc(phone)}</code>`,
        '👑 This is the <b>main bot number</b> — code is ready!',
        '',
        LINE,
        '📱 On your phone:',
        '1️⃣ Open <b>WhatsApp</b> → ⚙️ <b>Settings</b>',
        '2️⃣ Tap <b>Linked devices</b> → <b>Link a device</b>',
        '3️⃣ Tap <b>Link with phone number instead</b>',
        `4️⃣ Just enter: <code>${esc(code)}</code>`,
        LINE,
        '🎉 Then send <code>.menu</code> in any WhatsApp chat!',
      ].join('\n'), { reply_markup: statusKeyboard(phone) });
    }
    if (status === 'connected') {
      return send(chatId, [
        header('✅ Already Connected'),
        '',
        `🎉 <code>+${esc(phone)}</code> is <b>live</b>, King!`,
        'Send <code>.menu</code> in any WhatsApp chat 👑',
      ].join('\n'), { reply_markup: statusKeyboard(phone) });
    }
    return send(chatId, [
      header('🔑 Your Pairing Code'),
      '',
      `📱 Number: <code>+${esc(phone)}</code>`,
      `🔑 Code (tap to copy): <code>${esc(code)}</code>`,
      '',
      LINE,
      '📱 <b>Step 2 of 2</b> — on your phone:',
      '1️⃣ Open <b>WhatsApp</b> → ⚙️ <b>Settings</b>',
      '2️⃣ Tap <b>Linked devices</b>',
      '3️⃣ Tap <b>Link a device</b>',
      '4️⃣ Tap <b>Link with phone number instead</b>',
      `5️⃣ Enter the code: <code>${esc(code)}</code>`,
      LINE,
      '🎉 Then send <code>.menu</code> in any WhatsApp chat!',
      '⏰ <i>Code expires fast — enter it now.',
      'If it fails, tap Pair Again.</i>',
    ].join('\n'), { reply_markup: statusKeyboard(phone) });
  } catch (e) {
    if (anim) clearInterval(anim);
    return send(chatId, [
      header('❌ Pairing Failed'),
      '',
      esc(e.message),
      '',
      '🔁 Tap <b>Pair Again</b> and check the number.',
    ].join('\n'), {
      reply_markup: { inline_keyboard: [[{ text: '🔁 Pair Again', callback_data: 'pair' }], homeRow()] },
    });
  }
}

async function handleStatus(chatId, phone) {
  let status = 'unknown';
  try {
    status = require('./pair').pairStatus(phone).status;
  } catch { /* pair module unavailable */ }
  const lines = {
    connected: ['✅ <b>CONNECTED &amp; LIVE!</b> 🎉', 'Send <code>.menu</code> in WhatsApp, King 👑'],
    pairing: ['⏳ <b>Waiting for code entry…</b>', 'Enter <code>VIPMAMUN</code> in WhatsApp Linked devices, then check again.'],
    main: ['👑 <b>Main bot — code ready!</b>', 'Just enter <code>VIPMAMUN</code> in WhatsApp → Linked devices → Link with phone number instead.'],
    saved: ['💾 <b>Session saved</b> — bot is restarting it.', 'Give it a few seconds, then check again.'],
    closed: ['🔴 <b>Disconnected.</b>', 'Tap Pair Again to reconnect.'],
    'not-paired': ['⚪ <b>Not paired yet.</b>', 'Tap Pair Again and enter the code.'],
    invalid: ['❌ <b>Invalid number.</b>', 'Tap Pair Again with a correct number.'],
  }[status] || ['❓ <b>Status unknown.</b>', 'Try checking again in a moment.'];
  return send(chatId, [
    header('🔍 Bot Status'),
    '',
    `📱 <code>+${esc(phone)}</code>`,
    ...lines,
  ].join('\n'), { reply_markup: statusKeyboard(phone) });
}

// ── 🎛️ Update handling ───────────────────────────────────────────────
async function handleCallback(cq) {
  const chatId = cq.message?.chat?.id;
  const userId = cq.from?.id;
  const name = cq.from?.first_name || 'King';
  const data = cq.data || '';
  const toast = (text) =>
    tg('answerCallbackQuery', { callback_query_id: cq.id, text }).catch(() => {});
  if (!chatId) return toast();

  if (data === 'check_join') {
    if (await isChannelMember(userId)) {
      await toast('🔓 VIP access unlocked!');
      const pending = pendingPair.get(userId);
      const pendingCmd = pendingStart.get(userId);
      pendingPair.delete(userId);
      pendingStart.delete(userId);
      await send(chatId, '✅ <b>Thanks for joining, King!</b> 👑');
      if (pending) {
        return pending.arg ? handlePair(chatId, pending.arg) : askNumber(chatId, userId);
      }
      if (pendingCmd?.cmd === 'menu') return sendMenu(chatId, pendingCmd.name);
      return sendStart(chatId, pendingCmd?.name || name);
    }
    await toast('🔒 Join the channel first!');
    return sendJoinGate(chatId);
  }

  if (data === 'home') {
    await toast('🏠 Home');
    if (await blockedByGate(chatId, userId, { start: { chatId, cmd: 'start', name } })) return;
    return sendStart(chatId, name);
  }
  if (data === 'pair') {
    await toast('🔗 Pair WhatsApp');
    if (await blockedByGate(chatId, userId, { pair: { chatId, arg: '' } })) return;
    return askNumber(chatId, userId);
  }
  if (data === 'menu') {
    await toast('📋 Menu');
    if (await blockedByGate(chatId, userId, { start: { chatId, cmd: 'menu', name } })) return;
    return sendMenu(chatId, name);
  }
  if (data === 'owner') {
    await toast('👑 Owner');
    return send(chatId, ownerText(), { reply_markup: ownerKeyboard() });
  }
  if (data.startsWith('status:')) {
    await toast('🔍 Checking…');
    return handleStatus(chatId, data.slice('status:'.length));
  }
  return toast();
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
    // Wizard: plain number message pairs. Also accept a bare number anytime.
    const digits = text.replace(/\D/g, '');
    const looksLikeNumber = /^\+?[\d\s-]{10,17}$/.test(text) &&
      digits.length >= 10 && digits.length <= 15;
    if (looksLikeNumber && (awaitingNumber.has(userId) || digits.length >= 11)) {
      awaitingNumber.delete(userId);
      if (await blockedByGate(chatId, userId, { pair: { chatId, arg: digits } })) return;
      return handlePair(chatId, digits);
    }
    return send(chatId, [
      header('👋 Hello, King!'),
      '',
      'Tap <b>🔗 Pair WhatsApp</b> to connect your bot,',
      'or send /start for the full menu 👇',
    ].join('\n'), { reply_markup: startKeyboard() });
  }

  const cmd = match[1].toLowerCase();
  const arg = (match[2] || '').trim();
  if (cmd === 'start' || cmd === 'help' || cmd === 'menu') {
    if (await blockedByGate(chatId, userId, { start: { chatId, cmd, name } })) return;
    return cmd === 'menu' ? sendMenu(chatId, name) : sendStart(chatId, name);
  }
  if (cmd === 'pair') {
    if (await blockedByGate(chatId, userId, { pair: { chatId, arg } })) return;
    return arg ? handlePair(chatId, arg) : askNumber(chatId, userId);
  }
  if (cmd === 'owner') {
    return send(chatId, ownerText(), { reply_markup: ownerKeyboard() });
  }
  return send(chatId, [
    header('❓ Unknown Command'),
    '',
    'Tap a button below, King 👇',
  ].join('\n'), { reply_markup: startKeyboard() });
  } catch (e) {
    console.error('Telegram handleUpdate error:', e.message);
  }
}

async function pollLoop() {
  let delay = 1000;
  for (;;) {
    try {
      const updates = await tg('getUpdates', {
        offset, timeout: 30, allowed_updates: ['message', 'callback_query'],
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
        { command: 'start', description: '👑 VIP MAMUN Bot — home' },
        { command: 'pair', description: '🔗 Pair your WhatsApp bot' },
        { command: 'menu', description: '📋 All WhatsApp bot commands' },
        { command: 'owner', description: '👑 Owner contact' },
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
