const config = require('../config');
const store = require('./store');
const { commands, num } = require('./commands');
const { resolveSender, participantMatches, botIdentity } = require('./identity');

const startedAt = Date.now();
const LINK_RE = /(https?:\/\/|www\.|chat\.whatsapp\.com|t\.me\/|\.com\b|\.net\b|\.org\b|\.xyz\b|\.io\b)/i;
const spamLog = new Map();
const msgCache = new Map(); // id -> full message (for .vv / retries)
const MSG_CACHE_MAX = 1000;
// Group metadata cache (60s TTL + in-flight dedupe) — the #1 speed win
// when 50 users spam commands: no groupMetadata() round-trip per message.
const metaCache = new Map(); // jid -> { at, meta, promise }
const META_TTL = Number(process.env.META_TTL_MS || 60000);
const xpCooldown = new Map();

async function groupMeta(sock, jid) {
  const hit = metaCache.get(jid);
  if (hit && Date.now() - hit.at < META_TTL) return hit.meta;
  if (hit?.promise) return hit.promise;
  const promise = sock.groupMetadata(jid).then((meta) => {
    metaCache.set(jid, { at: Date.now(), meta, promise: null });
    if (metaCache.size > 500) metaCache.delete(metaCache.keys().next().value);
    return meta;
  }).catch((e) => { metaCache.delete(jid); throw e; });
  metaCache.set(jid, { at: hit?.at || 0, meta: hit?.meta || null, promise });
  return promise;
}
function invalidateMeta(jid) { metaCache.delete(jid); }
function getCachedMessage(key) {
  if (!key?.id) return null;
  return msgCache.get(key.id)?.message || null;
}

function extractText(m) {
  const msg = m.message || {};
  const inner = msg.ephemeralMessage?.message || msg.viewOnceMessageV2?.message || msg.viewOnceMessage?.message || msg;
  return (
    inner.conversation ||
    inner.extendedTextMessage?.text ||
    inner.imageMessage?.caption ||
    inner.videoMessage?.caption ||
    inner.documentMessage?.caption ||
    ''
  ).trim();
}
function contextInfoOf(m) {
  const msg = m.message || {};
  const inner = msg.ephemeralMessage?.message || msg;
  return inner.extendedTextMessage?.contextInfo || inner.imageMessage?.contextInfo ||
    inner.videoMessage?.contextInfo || inner.stickerMessage?.contextInfo ||
    inner.audioMessage?.contextInfo || inner.documentMessage?.contextInfo || {};
}

async function handleMessage(sock, m) {
  if (!m.message || !m.key?.remoteJid) return;
  if (m.key.id) {
    msgCache.set(m.key.id, m);
    if (msgCache.size > MSG_CACHE_MAX) msgCache.delete(msgCache.keys().next().value);
  }
  const jid = m.key.remoteJid;
  if (jid === 'status@broadcast') return;
  const isGroup = jid.endsWith('@g.us');
  const ident = resolveSender(sock, m);
  const sender = ident.sender;
  const isOwner = ident.isOwner;
  const text = extractText(m);
  const reply = (t, mentions) => sock.sendMessage(jid, { text: t, mentions }, { quoted: m });

  const isCommand = !!text && text.startsWith(config.prefix);
  let cmd = '', args = [], command = null;
  if (isCommand) {
    const body = text.slice(config.prefix.length).trim();
    const parts = body.split(/\s+/);
    cmd = (parts[0] || '').toLowerCase();
    args = parts.slice(1);
    command = commands.get(cmd) || null;
  }

  let isAdmin = isOwner;
  let meta = null;
  if (isGroup) {
    const g = store.getGroup(jid);
    const msg = m.message || {};
    const inner = msg.ephemeralMessage?.message || msg;
    const isGroupStatus = !!(msg.groupStatusMessageV2 || msg.groupStatusMessage || inner.groupStatusMessageV2);
    const badHit = g.antibadword && !isCommand && text && (g.badwords || []).some((w) => w && text.toLowerCase().includes(String(w).toLowerCase()));
    const antiHit =
      (g.antisticker && inner.stickerMessage && 'stickers') ||
      (g.antivoice && inner.audioMessage && 'voice/audio messages') ||
      (g.antimedia && (inner.imageMessage || inner.videoMessage || inner.documentMessage) && 'media files');
    const linkHit = g.antilink && !isCommand && LINK_RE.test(text);
    const statusHit = g.antistatus && isGroupStatus;
    // Only fetch metadata when a protection actually triggered or an
    // admin command needs the admin check. Normal chat = zero API calls.
    const needMeta = !isOwner && (linkHit || statusHit || antiHit || badHit || command?.admin);
    if (needMeta) {
      try {
        meta = await groupMeta(sock, jid);
        const bot = botIdentity(sock);
        var meAdmin = meta.participants.some((p) => participantMatches(p, { senderNumber: bot.phone, senderLid: bot.lid, sender: sock.user?.id }) && p.admin);
        isAdmin = meta.participants.some((p) => participantMatches(p, ident) && p.admin);
      } catch { /* metadata unavailable (demo/offline): treat as non-admin */ }
    }
    if (!isAdmin && !isOwner) {
      const punish = async (label, kickNow) => {
        await sock.sendMessage(jid, { delete: m.key }).catch(() => {});
        g.warns[sender] = (g.warns[sender] || 0) + 1; store.save();
        await reply(`🚫 @${num(sender)} ${label}! Warn ${g.warns[sender]}/3`, [sender]);
        if ((kickNow || g.warns[sender] >= 3) && meAdmin) {
          g.warns[sender] = 0; store.save();
          await sock.groupParticipantsUpdate(jid, [sender], 'remove').catch(() => {});
        }
      };
      if (linkHit) { await punish('links are not allowed here', true); return; }
      if (statusHit) { await punish('group status is not allowed here', true); return; }
      if (badHit) { await punish('bad words are not allowed here', false); return; }
      if (antiHit) { await punish(`${antiHit} are not allowed here`, false); return; }
      if (g.antispam) {
        const now = Date.now();
        const arr = (spamLog.get(sender) || []).filter((t) => now - t < 5000);
        arr.push(now); spamLog.set(sender, arr);
        if (spamLog.size > 2000) spamLog.clear();
        if (arr.length > 6) { await reply(`⚠️ @${num(sender)} slow down, no spam!`, [sender]); spamLog.set(sender, []); return; }
      }
    }
  }

  if (!isCommand || !command) return;
  const mode = store.getSetting('mode', config.mode);
  if (mode === 'private' && !isOwner) return;
  if (command.owner && !isOwner) return reply('👑 This command is for the bot owner only.');
  if (command.group && !isGroup) return reply('👥 This command works in groups only.');
  if (command.admin && !isAdmin && !isOwner) return reply('🛡️ This command is for group admins only.');

  // XP for using commands (1/min per user, cheap)
  const xpKey = ident.senderNumber || sender;
  if (Date.now() - (xpCooldown.get(xpKey) || 0) > 60000) {
    xpCooldown.set(xpKey, Date.now());
    const u = store.getUser(xpKey);
    u.xp += 5; u.name = m.pushName || u.name; store.save();
  }

  const ctxInfo = contextInfoOf(m);
  const quotedFull = ctxInfo.stanzaId ? msgCache.get(ctxInfo.stanzaId) || null : null;
  const ctx = {
    sock, jid, sender, senderNumber: ident.senderNumber, senderLid: ident.senderLid,
    botPhone: ident.bot?.phone || '', isGroup, isAdmin, isOwner, cmd, args,
    text: args.join(' '), config, store, startedAt, meta,
    pushName: m.pushName || ident.senderNumber || num(sender),
    mentioned: ctxInfo.mentionedJid || [],
    quotedSender: ctxInfo.participant || null,
    quoted: quotedFull?.message || ctxInfo.quotedMessage || null,
    quotedFull,
    message: m.message,
    fullMessage: m,
    quotedKey: ctxInfo.stanzaId ? { remoteJid: jid, id: ctxInfo.stanzaId, participant: ctxInfo.participant, fromMe: false } : null,
    reply,
  };
  try {
    await command.run(ctx);
  } catch (e) {
    console.error(`[${cmd}]`, e);
    await reply(`❌ Error: ${e.message}`).catch(() => {});
  }
}

async function handleParticipants(sock, update) {
  const { id: jid, participants, action } = update;
  if (!jid.endsWith('@g.us')) return;
  invalidateMeta(jid);
  const g = store.getGroup(jid);
  let groupName = 'the group';
  try { groupName = (await groupMeta(sock, jid)).subject; } catch {}
  for (const user of participants) {
    const uid = typeof user === 'string' ? user : (user.id || user.jid || '');
    if (!uid) continue;
    if (action === 'add' && g.welcome.on) {
      const text = g.welcome.text.replace(/@user/g, '@' + num(uid)).replace(/\{group\}/g, groupName);
      await sock.sendMessage(jid, { text, mentions: [uid] }).catch(() => {});
    }
    if ((action === 'remove' || action === 'leave') && g.goodbye.on) {
      const text = g.goodbye.text.replace(/@user/g, '@' + num(uid)).replace(/\{group\}/g, groupName);
      await sock.sendMessage(jid, { text, mentions: [uid] }).catch(() => {});
    }
  }
}

module.exports = { handleMessage, handleParticipants, startedAt, groupMeta, invalidateMeta, getCachedMessage };
