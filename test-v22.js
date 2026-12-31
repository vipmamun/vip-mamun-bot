// v2.2.0 smoke test — mock WhatsApp socket, no login.
// Run: node test-v22.js   (some commands hit free APIs; needs internet)
process.env.OWNER_NUMBER = '919999999999';
process.env.BOT_DATA_FILE = require('path').join(__dirname, 'data', 'test-groups.json');
try { require('fs').unlinkSync(process.env.BOT_DATA_FILE); } catch {}

const { handleMessage, handleParticipants } = require('./lib/handler');
const { commands } = require('./lib/commands');
const { buildMenu, buildMenuCaption } = require('./lib/menu');
const config = require('./config');

const GROUP = '120363000000000000@g.us';
const OWNER = '919999999999@s.whatsapp.net';
const MEMBER = '918888888888@s.whatsapp.net';
const members = [
  { id: OWNER, admin: 'superadmin' },
  { id: MEMBER, admin: null },
  { id: '917777777777@s.whatsapp.net', admin: null },
];
const sent = [];
const sock = {
  user: { id: OWNER, name: 'VIP MAMUN Bot' },
  async sendMessage(jid, content) {
    sent.push({ jid, content });
    return { key: { remoteJid: jid, id: 'sent' + sent.length, fromMe: true } };
  },
  async groupMetadata() { return { id: GROUP, subject: 'Darkest World 🌑', desc: 'VIP group', participants: members }; },
  async groupParticipantsUpdate(jid, users, action) { return []; },
  async groupSettingUpdate() {},
  async groupInviteCode() { return 'DemoInvite123'; },
  async groupRevokeInvite() {},
  async groupUpdateDescription() {}, async groupUpdateSubject() {},
  async groupToggleEphemeral() {},
  async groupFetchAllParticipating() { return { [GROUP]: { subject: 'Darkest World 🌑', participants: members } }; },
  async groupLeave() {},
  async groupGetInviteInfo() { return { id: GROUP, subject: 'Darkest World 🌑', size: 3 }; },
  async newsletterMetadata() { return { id: '120363@newsletter', name: 'VIP Channel', subscribers: 100, description: 'test' }; },
  async updateBlockStatus() {}, async fetchBlocklist() { return []; },
  async fetchStatus() { return { status: 'Darkest World 🌑' }; },
  async fetchPrivacySettings() { return { last: 'contacts', profile: 'all' }; },
  async profilePictureUrl() { return 'https://example.com/dp.jpg'; },
  async updateProfilePicture() {}, async removeProfilePicture() {},
  async onWhatsApp(jid) { return [{ exists: true, jid }]; },
  async readMessages() {}, async sendPresenceUpdate() {},
  async relayMessage() { throw new Error('relay not supported in test'); },
};
let id = 0;
const msg = (sender, text, extra = {}) => ({
  key: { remoteJid: GROUP, participant: sender, id: 'test' + (++id), fromMe: false },
  pushName: 'Tester', message: { conversation: text }, ...extra,
});
async function say(text, sender = OWNER) {
  const before = sent.length;
  await Promise.race([
    handleMessage(sock, msg(sender, text)),
    new Promise((r) => setTimeout(r, 30000)),
  ]);
  const out = sent.slice(before);
  const preview = out.map((s) => s.content.text || s.content.caption ||
    (s.content.image ? '[image]' : s.content.video ? '[video/gif]' : s.content.audio ? '[audio]' :
     s.content.sticker ? '[sticker]' : s.content.document ? '[doc ' + (s.content.fileName || '') + ']' : '[other]'))
    .join(' | ').replace(/\n/g, ' ⏎ ').slice(0, 160);
  console.log(`${out.length ? '✅' : '⚠️ NO-REPLY'} ${text}  →  ${preview}`);
  return out;
}

(async () => {
  const unique = [...commands.values()].filter((c) => !c.aliasOf);
  console.log(`Commands: unique=${unique.length} total=${commands.size}`);
  const caption = buildMenuCaption(config, commands, 'Tester', Date.now());
  const menu = buildMenu(config, commands, 'Tester', Date.now());
  console.log(`Menu caption ${caption.length} chars (limit ~1024), full menu ${menu.length} chars`);
  console.log('--- core regression ---');
  for (const t of ['.menu', '.menu anti', '.ping', '.alive', '.list', '.owner', '.mamun', '.calc 50*20+100',
    '.dice', '.vp', 'hello no dot', '.ai', '.song', '.video', '.img', '.vv', '.checkbot', '.uptime', '.btpn'])
    await say(t);
  console.log('--- anti suite ---');
  for (const t of ['.antiall on', '.antibot kick', '.antiemoji warn', '.antimention delete', '.antiword add badword123',
    '.antifake add 92', '.antifake list', '.protection', '.setrules Be nice', '.rules', '.setwarn 5',
    '.autoadmin on', '.panic on', '.panic off', '.antilink kick', '.welcome bn', '.goodbye en', '.welcome'])
    await say(t);
  await say('hey badword123 you', MEMBER);
  await say('😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀', MEMBER);
  await say('!menu', MEMBER); // other-bot command -> antibot kick path
  console.log('--- devotion / search / info ---');
  for (const t of ['.gitaquotes', '.krishnaquotes', '.ramayanaquotes', '.gitachapter 2', '.gitaverse 2 47',
    '.bibleverse john 3:16', '.quranverse 2:255', '.quranchapter 1', '.wiki Naruto', '.npm baileys',
    '.google naruto anime', '.bbc', '.spotifysearch Husn Anuv Jain', '.checkid https://chat.whatsapp.com/AbCdEf123',
    '.cinfo https://whatsapp.com/channel/AbCdEf123', '.lyricsbasic husn'])
    await say(t);
  console.log('--- ephoto / sticker / tools ---');
  for (const t of ['.ephoto', '.luxurygold VIP MAMUN', '.glitchtext KING', '.galaxystyle Darkest',
    '.ttp VIP', '.attp KING', '.emojimix 😀🔥', '.calcui', '.tinyurl https://example.com',
    '.vgd https://example.com', '.shorteners', '.rmbg', '.imagehelp', '.checknumber 918509389749',
    '.apk whatsapp', '.wattpad love story', '.tgstalk vipmamunbug', '.tiktokstalk test'])
    await say(t);
  console.log('--- games / group / owner ---');
  for (const t of ['.gamemenu', '.flappy', '.minesweeper', '.minesweeper 3', '.fishing', '.drum', '.guitar',
    '.piano', '.blockblast', '.playgame', '.desc New description', '.subject Darkest World',
    '.disappear 7d', '.vcf', '.rtag 2', '.admin', '.autoreact on', '.autoreact off', '.antiedit on',
    '.blocklist', '.listgc', '.jid', '.myname', '.mystatus', '.myprivacy', '.getbio', '.whois',
    '.gstatus hello status', '.groq', '.gemini'])
    await say(t);
  console.log('--- reactions (GIF) ---');
  for (const t of ['.hug', '.bleh', '.yeet', '.facepalm']) await say(t, MEMBER);
  console.log('--- antifake participant ---');
  await handleParticipants(sock, { id: GROUP, participants: ['923001234567@s.whatsapp.net'], action: 'add' });
  console.log('antifake add-participant handled, sent total =', sent.length);
  console.log('\n✅ test-v22 finished without handler crash');
})().catch((e) => { console.error('TEST CRASH', e); process.exit(1); });
