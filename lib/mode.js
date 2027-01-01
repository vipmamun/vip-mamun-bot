// Per-bot-number public/private mode (v2.3.1).
// Each paired WhatsApp number has its OWN mode: settings key
// mode:<botPhone>. The old global 'mode' setting is ignored on
// purpose — one user setting .private used to lock EVERY paired
// bot (and its owner) out. Default: public for every bot.
const store = require('./store');
const config = require('../config');

const digits = (v) => String(v || '').replace(/\D/g, '');

function getBotMode(botPhone) {
  const phone = digits(botPhone);
  if (!phone) return 'public';
  const v = store.getSetting('mode:' + phone, null);
  if (v === 'private' || v === 'public') return v;
  // No per-bot setting yet: only a global BOT_MODE=private env
  // default applies; old global 'mode' setting is NOT migrated.
  return config.mode === 'private' ? 'private' : 'public';
}
function setBotMode(botPhone, mode) {
  const phone = digits(botPhone);
  if (!phone || !['public', 'private'].includes(mode)) return false;
  store.setSetting('mode:' + phone, mode);
  return true;
}
// Is this message from the paired bot number itself?
// fromMe (sent from owner's phone/linked device), or sender phone
// == bot phone, or sender lid == bot lid. Global owner numbers do
// NOT count — private means only jar number e bot lagano ache.
function isBotSelf(ident, m) {
  if (m?.key?.fromMe) return true;
  if (!ident) return false;
  if (ident.isBot) return true;
  const bot = ident.bot || {};
  if (ident.senderNumber && bot.phone && digits(ident.senderNumber) === digits(bot.phone)) return true;
  if (ident.senderLid && bot.lid && digits(ident.senderLid) === digits(bot.lid)) return true;
  return false;
}
module.exports = { getBotMode, setBotMode, isBotSelf };
