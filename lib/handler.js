const config = require('../config');
const store = require('./store');
const { commands, num } = require('./commands');
const { resolveSender, participantMatches, botIdentity } = require('./identity');

const startedAt = Date.now();
const LINK_RE = /(https?:\/\/|www\.|chat\.whatsapp\.com|t\.me\/|\.com\b|\.net\b|\.org\b|\.xyz\b|\.io\b)/i;
const spamLog = new Map();
const msgCache = new Map();

function extractText(m) {
  const msg = m.message || {};
  return (
    msg.conversation ||
    msg.extendedTextMessage?.text ||
    msg.imageMessage?.caption ||
    msg.videoMessage?.caption ||
    ''
  ).trim();
}

async function handleMessage(sock, m) {
  if (!m.message) return;
  if (m.key?.id) { msgCache.set(m.key.id, m); if (msgCache.size>500) msgCache.delete(msgCache.keys().next().value); }
  const jid = m.key.remoteJid;
  const isGroup = jid.endsWith('@g.us');
  const ident = resolveSender(sock, m);
  const sender = ident.sender;
  const isOwner = ident.isOwner;
  const text = extractText(m);
  const reply = (t, mentions) => sock.sendMessage(jid, { text: t, mentions }, { quoted: m });

  let isAdmin = false;
  let groupMeta = null;
  if (isGroup) {
    try {
      groupMeta = await sock.groupMetadata(jid);
      const bot = botIdentity(sock);
      const meAdmin = groupMeta.participants.some((p) => participantMatches(p, { senderNumber: bot.phone, senderLid: bot.lid, sender: sock.user?.id }) && p.admin);
      isAdmin = isOwner || groupMeta.participants.some((p) => participantMatches(p, ident) && p.admin);
      const g = store.getGroup(jid);
      const msg = m.message || {};

      // Anti-link: delete + kick (admins exempt)
      if (g.antilink && !isAdmin && !isOwner && LINK_RE.test(text) && !text.startsWith(config.prefix)) {
        await sock.sendMessage(jid, { delete: m.key }).catch(() => {});
        await reply(`🚫 @${num(sender)} links are not allowed here!`, [sender]);
        if (meAdmin) await sock.groupParticipantsUpdate(jid, [sender], 'remove').catch(() => {});
        return;
      }
      const isGroupStatus = !!(msg.groupStatusMessageV2 || msg.groupStatusMessage);
      if (g.antistatus && isGroupStatus && !isAdmin && !isOwner) {
        await sock.sendMessage(jid, { delete: m.key }).catch(() => {});
        await reply(`🚫 @${num(sender)} group status is not allowed here!`, [sender]);
        if (meAdmin) await sock.groupParticipantsUpdate(jid, [sender], 'remove').catch(() => {});
        return;
      }
      // Anti-sticker / anti-voice / anti-media: delete + warn (admins exempt)
      const isSticker = !!msg.stickerMessage;
      const isVoice = !!msg.audioMessage; // voice notes and audio
      const isMedia = !!(msg.imageMessage || msg.videoMessage || msg.documentMessage);
      const antiHit =
        (g.antisticker && isSticker && 'stickers') ||
        (g.antivoice && isVoice && 'voice/audio messages') ||
        (g.antimedia && isMedia && 'media files');
      if (antiHit && !isAdmin && !isOwner) {
        await sock.sendMessage(jid, { delete: m.key }).catch(() => {});
        g.warns[sender] = (g.warns[sender] || 0) + 1; store.save();
        await reply(`🚫 @${num(sender)} ${antiHit} are not allowed here! Warn ${g.warns[sender]}/3`, [sender]);
        if (g.warns[sender] >= 3 && meAdmin) {
          g.warns[sender] = 0; store.save();
          await sock.groupParticipantsUpdate(jid, [sender], 'remove').catch(() => {});
        }
        return;
      }
      // Anti-spam: >6 msgs in 5s -> warn
      if (g.antispam && !isAdmin && !isOwner) {
        const now = Date.now();
        const arr = (spamLog.get(sender) || []).filter((t) => now - t < 5000);
        arr.push(now); spamLog.set(sender, arr);
        if (arr.length > 6) { await reply(`⚠️ @${num(sender)} slow down, no spam!`, [sender]); spamLog.set(sender, []); return; }
      }
    } catch { /* metadata unavailable (demo/offline) */ }
  }

  if (!text || !text.startsWith(config.prefix)) return;
  const body = text.slice(config.prefix.length).trim();
  const [rawCmd, ...args] = body.split(/\s+/);
  const cmd = (rawCmd || '').toLowerCase();
  const command = commands.get(cmd);
  if (!command) return;

  const mode = store.getSetting('mode', config.mode);
  if (mode === 'private' && !isOwner) return;
  if (command.owner && !isOwner) return reply('👑 This command is for the bot owner only.');
  if (command.group && !isGroup) return reply('👥 This command works in groups only.');
  if (command.admin && !isAdmin && !isOwner) return reply('🛡️ This command is for group admins only.');

  const ctxInfo = m.message.extendedTextMessage?.contextInfo || {};
  const ctx = {
    sock, jid, sender, senderNumber: ident.senderNumber, senderLid: ident.senderLid, isGroup, isAdmin, isOwner, cmd, args,
    text: args.join(' '), config, store, startedAt,
    pushName: m.pushName || ident.senderNumber || num(sender),
    mentioned: ctxInfo.mentionedJid || [],
    quotedSender: ctxInfo.participant || null,
    quoted: (ctxInfo.stanzaId && msgCache.get(ctxInfo.stanzaId)?.message) || ctxInfo.quotedMessage || null,
    quotedKey: ctxInfo.stanzaId ? { remoteJid: jid, id: ctxInfo.stanzaId, participant: ctxInfo.participant } : null,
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
  const g = store.getGroup(jid);
  let groupName = 'the group';
  try { groupName = (await sock.groupMetadata(jid)).subject; } catch {}
  for (const user of participants) {
    if (action === 'add' && g.welcome.on) {
      const text = g.welcome.text.replace(/@user/g, '@' + num(user)).replace(/\{group\}/g, groupName);
      await sock.sendMessage(jid, { text, mentions: [user] });
    }
    if ((action === 'remove' || action === 'leave') && g.goodbye.on) {
      const text = g.goodbye.text.replace(/@user/g, '@' + num(user)).replace(/\{group\}/g, groupName);
      await sock.sendMessage(jid, { text, mentions: [user] });
    }
  }
}

module.exports = { handleMessage, handleParticipants, startedAt };
