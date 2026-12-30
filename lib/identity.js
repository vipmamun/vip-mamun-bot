// WhatsApp identity resolution: phone-number JIDs vs @lid JIDs.
// Newer WhatsApp/Baileys may address users by @lid (privacy id, NOT a phone
// number); the real number then rides in participantPn/participantAlt/
// remoteJidAlt. Owner checks must use the phone number, never lid digits.
const config = require('../config');

const digits = (v) => String(v || '').replace(/\D/g, '');
const isLid = (jid) => String(jid || '').endsWith('@lid');
const isPn = (jid) => String(jid || '').endsWith('@s.whatsapp.net');
// Phone number of a JID, '' for @lid/group/unknown (lid digits are not a number)
const phoneOf = (jid) => (isPn(jid) ? digits(String(jid).split('@')[0].split(':')[0]) : '');
const lidOf = (jid) => (isLid(jid) ? digits(String(jid).split('@')[0].split(':')[0]) : '');
const bare = (jid) => String(jid || '').split('@')[0].split(':')[0];

function ownerNumbers() {
  const set = new Set((config.ownerNumbers || []).map(digits).filter(Boolean));
  for (const v of [process.env.OWNER_NUMBER, process.env.OWNER_NUMBERS]) {
    String(v || '').split(/[,\s]+/).map(digits).filter(Boolean).forEach((n) => set.add(n));
  }
  return [...set];
}

// Bot's own identities (paired account = owner of its own bot)
function botIdentity(sock) {
  const u = sock?.user || {};
  const credsMe = sock?.authState?.creds?.me || {};
  const ids = [u.id, u.lid, u.phoneNumber, credsMe.id, credsMe.lid].filter(Boolean);
  return {
    phone: ids.map(phoneOf).find(Boolean) || digits(u.phoneNumber || ''),
    lid: ids.map(lidOf).find(Boolean) || '',
    jids: ids,
  };
}

// Resolve sender from a message key, preferring phone-number JID over @lid
function resolveSender(sock, m) {
  const key = m?.key || {};
  const jid = key.remoteJid || '';
  const isGroup = jid.endsWith('@g.us');
  const bot = botIdentity(sock);
  if (key.fromMe) {
    const sender = bot.phone ? `${bot.phone}@s.whatsapp.net` : (sock?.user?.id || jid);
    return { sender, senderNumber: bot.phone, senderLid: bot.lid, isOwner: true, isBot: true, bot };
  }
  const candidates = isGroup
    ? [key.participantPn, key.participantAlt, key.participant, m.participantPn, m.participant]
    : [key.remoteJidAlt, key.participantPn, key.participantAlt, jid, key.participant];
  const list = candidates.filter(Boolean);
  const pnJid = list.find(isPn);
  const lidJid = list.find(isLid);
  const sender = pnJid || list[0] || jid;
  const senderNumber = phoneOf(pnJid || sender);
  const senderLid = lidOf(lidJid || sender);
  const isBot = (!!senderNumber && senderNumber === bot.phone) || (!!senderLid && senderLid === bot.lid);
  const isOwner = isBot || (!!senderNumber && ownerNumbers().includes(senderNumber));
  return { sender, senderNumber, senderLid, isOwner, isBot, bot };
}

// Does a group participant entry match this identity? Participants may carry
// id=@lid plus phoneNumber/lid fields, or id=@s.whatsapp.net plus lid.
function participantMatches(p, ident) {
  if (!p || !ident) return false;
  const pPhones = [p.id, p.phoneNumber, p.jid].map(phoneOf).filter(Boolean);
  const pLids = [p.id, p.lid].map(lidOf).filter(Boolean);
  if (ident.senderNumber && pPhones.includes(ident.senderNumber)) return true;
  if (ident.senderLid && pLids.includes(ident.senderLid)) return true;
  return !!ident.sender && [p.id, p.jid, p.lid, p.phoneNumber].includes(ident.sender);
}
function participantIsBotOrOwner(p, sock) {
  const bot = botIdentity(sock);
  const ident = { senderNumber: bot.phone, senderLid: bot.lid, sender: sock?.user?.id };
  if (participantMatches(p, ident)) return true;
  const phone = [p?.id, p?.phoneNumber, p?.jid].map(phoneOf).find(Boolean);
  return !!phone && ownerNumbers().includes(phone);
}

module.exports = { digits, isLid, isPn, phoneOf, lidOf, bare, ownerNumbers, botIdentity, resolveSender, participantMatches, participantIsBotOrOwner };
