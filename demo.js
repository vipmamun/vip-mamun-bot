// Demo simulator — no dependencies, no WhatsApp login.
// Simulates a group chat and shows the bot working. Run: node demo.js
process.env.OWNER_NUMBER = '919999999999';
process.env.BOT_DATA_FILE = require('path').join(__dirname, 'data', 'demo-groups.json');
try { require('fs').unlinkSync(process.env.BOT_DATA_FILE); } catch {}

const { handleMessage, handleParticipants } = require('./lib/handler');
const { commands } = require('./lib/commands');

const GROUP = '120363000000000000@g.us';
const OWNER = '919999999999@s.whatsapp.net';   // VIP MAMUN (admin + owner)
const RAHUL = '918888888888@s.whatsapp.net';   // normal member
const SPAMMER = '917777777777@s.whatsapp.net'; // will send a link

const members = [
  { id: OWNER, admin: 'superadmin' },
  { id: RAHUL, admin: null },
  { id: SPAMMER, admin: null },
];

// Mock WhatsApp socket
const sock = {
  user: { id: OWNER },
  async sendMessage(jid, content) {
    if (content.delete) { console.log(`   🗑️  [bot deleted a message]`); return {}; }
    if (content.poll) { console.log(`🤖 BOT: [poll] ${content.poll.name} -> ${content.poll.values.join(' / ')}`); return {}; }
    if (content.audio) { console.log(`🤖 BOT: [audio mp3 sent]`); return {}; }
    if (content.video) { console.log(`🤖 BOT: [video sent] ${content.caption||''}`); return {}; }
    if (content.image) { console.log(`🤖 BOT: [image sent] ${content.caption||''}`); return {}; }
    if (content.sticker) { console.log(`🤖 BOT: [sticker sent]`); return {}; }
    console.log(`🤖 BOT: ${content.text}`);
    return {};
  },
  async groupMetadata() {
    return { id: GROUP, subject: 'Darkest World 🌑', desc: 'VIP group', participants: members };
  },
  async groupParticipantsUpdate(jid, users, action) {
    console.log(`   ⚙️  [group action: ${action} ${users.join(', ')}]`);
    if (action === 'remove') {
      const i = members.findIndex((m) => m.id === users[0]);
      if (i >= 0) members.splice(i, 1);
    }
    return [];
  },
  async groupSettingUpdate(jid, setting) { console.log(`   ⚙️  [group setting: ${setting}]`); },
  async groupInviteCode() { return 'DemoInviteCode123'; },
  async groupRevokeInvite() { console.log('   ⚙️  [invite link reset]'); },
  async updateBlockStatus(jid, action) { console.log(`   ⚙️  [${action} ${jid}]`); },
  async groupFetchAllParticipating() { return { [GROUP]: {} }; },
  async groupLeave() { console.log('   ⚙️  [bot left group]'); },
};

let id = 0;
const msg = (sender, text, name) => ({
  key: { remoteJid: GROUP, participant: sender, id: 'demo' + (++id), fromMe: false },
  pushName: name,
  message: { conversation: text },
});

async function say(sender, text, name) {
  console.log(`\n👤 ${name}: ${text}`);
  await handleMessage(sock, msg(sender, text, name));
}

(async () => {
  console.log('════════════════════════════════════════');
  console.log('   VIP MAMUN Bot — DEMO (simulated group)');
  console.log('════════════════════════════════════════');

  await say(OWNER, '.menu', 'VIP MAMUN');
  await say(RAHUL, '.ping', 'Rahul');
  await say(RAHUL, '.calc 50*20+100', 'Rahul');
  await say(RAHUL, '.dice', 'Rahul');
  await say(RAHUL, '.hug @918888888888', 'Rahul');
  await say(RAHUL, '.rps rock', 'Rahul');
  await say(RAHUL, '.guess 50', 'Rahul');
  await say(OWNER, '.poll Best game? | Snake | Ludo', 'VIP MAMUN');
  await say(OWNER, '.groupstats', 'VIP MAMUN');

  console.log('\n--- New member joins ---');
  await handleParticipants(sock, { id: GROUP, participants: ['916666666666@s.whatsapp.net'], action: 'add' });

  console.log('\n--- Member leaves ---');
  await handleParticipants(sock, { id: GROUP, participants: ['916666666666@s.whatsapp.net'], action: 'remove' });

  await say(OWNER, '.antilink on', 'VIP MAMUN');
  await say(SPAMMER, 'join my group https://chat.whatsapp.com/evil', 'Spammer');

  await say(OWNER, '.kick 918888888888', 'VIP MAMUN');
  await say(OWNER, '.close', 'VIP MAMUN');
  await say(OWNER, '.open', 'VIP MAMUN');
  await say(OWNER, '.private', 'VIP MAMUN');
  await say(RAHUL, '.ping', 'Rahul (should be ignored in private mode)');
  await say(OWNER, '.public', 'VIP MAMUN');
  await say(RAHUL, '.alive', 'Rahul');

  const unique = [...commands.values()].filter((c) => !c.aliasOf).length;
  console.log(`\n✅ Demo finished. Total commands: ${unique}+ (plus aliases: ${commands.size})`);
})();
