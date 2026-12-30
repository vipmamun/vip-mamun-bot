// VIP MAMUN Bot configuration
module.exports = {
  botName: 'VIP MAMUN Bot',
  developer: 'VIP MAMUN',
  ownerName: 'VIP MAMUN',
  // Owner number(s) with country code, digits only. Set OWNER_NUMBER env or edit here.
  ownerNumbers: (process.env.OWNER_NUMBER || '').split(',').map(s => s.trim()).filter(Boolean),
  prefix: process.env.PREFIX || '.',
  mode: process.env.BOT_MODE || 'public', // public | private
  platform: 'LINUX',
  sessionFolder: process.env.SESSION_FOLDER || 'session',
  // Phone number for pairing-code login (country code + number, digits only)
  phoneNumber: process.env.PHONE_NUMBER || '',
};
