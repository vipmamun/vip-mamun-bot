// .vv (view-once) regression test — mock socket + stubbed Baileys downloader.
// Simulates real WhatsApp behaviour: the quoted copy of a view-once message
// has an EMPTY mediaKey and no url, so only the auto-save cache (or the full
// original message) can open it. Run: node test-vv.js
process.env.OWNER_NUMBER = '919999999999';
process.env.BOT_DATA_FILE = require('path').join(__dirname, 'data', 'test-vv-groups.json');
try { require('fs').unlinkSync(process.env.BOT_DATA_FILE); } catch {}

// --- Stub @whiskeysockets/baileys downloadMediaMessage ---
const Module = require('module');
const origLoad = Module._load;
let dlDelayMs = 0;
let dlFailNext = 0;
Module._load = function (request, ...rest) {
  if (request === '@whiskeysockets/baileys') {
    return {
      downloadMediaMessage: async (msg) => {
        if (dlDelayMs) await new Promise((r) => setTimeout(r, dlDelayMs));
        if (dlFailNext > 0) { dlFailNext--; throw new Error('simulated CDN hang/fail'); }
        const inner = msg.message || {};
        const media = inner.imageMessage || inner.videoMessage;
        if (!media) throw new Error('no media in message');
        if (!media.mediaKey || !(media.url || media.directPath))
          throw new Error('Cannot derive from empty media key');
        return Buffer.from('MEDIA:' + media.mediaKey);
      },
    };
  }
  return origLoad.call(this, request, ...rest);
};

const { handleMessage } = require('./lib/handler');
const store = require('./lib/store');

const OWNER = '919999999999@s.whatsapp.net';
const MEMBER = '918888888888@s.whatsapp.net';
const sent = [];
const sock = {
  user: { id: OWNER, name: 'VIP MAMUN Bot' },
  async sendMessage(jid, content) {
    sent.push({ jid, content });
    return { key: { remoteJid: jid, id: 'sent' + sent.length, fromMe: true } };
  },
  async groupMetadata(jid) {
    return { id: jid, subject: 'Test', participants: [
      { id: OWNER, admin: 'superadmin' }, { id: MEMBER, admin: null }] };
  },
  async groupParticipantsUpdate() { return []; },
  async readMessages() {}, async sendPresenceUpdate() {},
  async updateMediaMessage(m) { return m; },
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let seq = 0;
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? '✅' : '❌ FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
}
const imgMedia = (key) => ({ url: 'https://mmg.whatsapp.net/x', directPath: '/x', mediaKey: key, mimetype: 'image/jpeg', caption: 'secret pic', viewOnce: true });
const vidMedia = (key) => ({ url: 'https://mmg.whatsapp.net/y', directPath: '/y', mediaKey: key, mimetype: 'video/mp4', caption: 'secret vid', viewOnce: true });
const strippedImg = () => ({ imageMessage: { mimetype: 'image/jpeg', viewOnce: true } }); // quoted copy: no mediaKey/url

async function scenario(label, group, voMessage, vvText, { reply = true, sender = OWNER, waitMs = 60 } = {}) {
  const voId = 'VO' + (++seq);
  const before = sent.length;
  await handleMessage(sock, {
    key: { remoteJid: group, participant: MEMBER, id: voId, fromMe: false },
    pushName: 'Member', message: voMessage,
  });
  if (waitMs) await sleep(waitMs);
  const vvMsg = reply
    ? { extendedTextMessage: { text: vvText, contextInfo: { stanzaId: voId, participant: MEMBER, quotedMessage: { viewOnceMessageV2: { message: strippedImg() } } } } }
    : { conversation: vvText };
  await handleMessage(sock, {
    key: { remoteJid: group, participant: sender, id: 'CMD' + (++seq), fromMe: sender === OWNER },
    pushName: 'Tester', message: vvMsg,
  });
  const out = sent.slice(before).filter((s) => s.jid === group);
  return out;
}
const hasMedia = (out, kind) => out.some((s) => s.content[kind]?.length);
const textOf = (out) => out.map((s) => s.content.text || s.content.caption || '').join(' | ');

(async () => {
  // 1. viewOnceMessageV2 image + .vv reply (quoted stripped) -> cache path
  let out = await scenario('v2', '111@g.us', { viewOnceMessageV2: { message: { imageMessage: imgMedia('k1') } } }, '.vv');
  check('1. viewOnceMessageV2 image + .vv reply', hasMedia(out, 'image'), textOf(out).slice(0, 90));

  // 2. viewOnceMessageV2Extension video + .vv2 reply
  out = await scenario('ext', '222@g.us', { viewOnceMessageV2Extension: { message: { videoMessage: vidMedia('k2') } } }, '.vv2');
  check('2. V2Extension video + .vv2 reply', hasMedia(out, 'video'), textOf(out).slice(0, 90));

  // 3. ephemeral wrapper around viewOnceMessageV2
  out = await scenario('eph', '333@g.us', { ephemeralMessage: { message: { viewOnceMessageV2: { message: { imageMessage: imgMedia('k3') } } } } }, '.vv');
  check('3. ephemeral>viewOnceV2 image + .vv reply', hasMedia(out, 'image'), textOf(out).slice(0, 90));

  // 4. deviceSentMessage wrapper (owner sent view-once from own phone)
  out = await scenario('dev', '444@g.us', { deviceSentMessage: { destinationJid: '444@g.us', message: { viewOnceMessageV2: { message: { imageMessage: imgMedia('k4') } } } } }, '.vv');
  check('4. deviceSentMessage>viewOnceV2 + .vv reply', hasMedia(out, 'image'), textOf(out).slice(0, 90));

  // 5. .vv with NO reply -> open latest view-once in chat
  out = await scenario('noreply', '555@g.us', { viewOnceMessageV2: { message: { imageMessage: imgMedia('k5') } } }, '.vv', { reply: false });
  check('5. .vv without reply opens latest view-once', hasMedia(out, 'image'), textOf(out).slice(0, 90));

  // 6. .vv no reply, nothing cached in this chat -> Bengali usage, no crash
  const before6 = sent.length;
  await handleMessage(sock, { key: { remoteJid: '666@g.us', participant: OWNER, id: 'CMD' + (++seq), fromMe: true }, pushName: 'T', message: { conversation: '.vv' } });
  out = sent.slice(before6);
  check('6. .vv bare, empty chat -> usage reply', out.length > 0 && /view-once/i.test(textOf(out)), textOf(out).slice(0, 90));

  // 7. antispam ON + member burst, then .vv reply must still work
  const g7 = store.getGroup('777@g.us'); g7.antispam = true; store.save();
  // view-once arrives, member chats fast (5 msgs), then .vv is the 7th
  // message inside the 5s antispam window -> must not be blocked.
  await handleMessage(sock, { key: { remoteJid: '777@g.us', participant: MEMBER, id: 'VO7', fromMe: false }, pushName: 'M', message: { viewOnceMessageV2: { message: { imageMessage: imgMedia('k7') } } } });
  await sleep(60);
  for (let i = 0; i < 5; i++)
    await handleMessage(sock, { key: { remoteJid: '777@g.us', participant: MEMBER, id: 'SPAM' + i, fromMe: false }, pushName: 'M', message: { conversation: 'hi ' + i } });
  const before7 = sent.length;
  await handleMessage(sock, { key: { remoteJid: '777@g.us', participant: MEMBER, id: 'CMD7', fromMe: false }, pushName: 'M', message: { extendedTextMessage: { text: '.vv', contextInfo: { stanzaId: 'VO7', participant: MEMBER, quotedMessage: { viewOnceMessageV2: { message: strippedImg() } } } } } });
  out = sent.slice(before7);
  check('7. antispam burst does not block .vv', hasMedia(out, 'image'), textOf(out).slice(0, 90));

  // 8. cache miss but quotedMessage carries full media -> fallback download
  const before8 = sent.length;
  await handleMessage(sock, {
    key: { remoteJid: '888@g.us', participant: OWNER, id: 'CMD' + (++seq), fromMe: true }, pushName: 'T',
    message: { extendedTextMessage: { text: '.vv', contextInfo: { stanzaId: 'NEVERSEEN1', participant: MEMBER, quotedMessage: { viewOnceMessageV2: { message: { imageMessage: imgMedia('k8') } } } } } },
  });
  out = sent.slice(before8);
  check('8. fallback download from quoted full media', hasMedia(out, 'image'), textOf(out).slice(0, 90));

  // 9. expired: quoted stripped, never cached -> clear Bengali error (resend hint)
  const before9 = sent.length;
  await handleMessage(sock, {
    key: { remoteJid: '999@g.us', participant: OWNER, id: 'CMD' + (++seq), fromMe: true }, pushName: 'T',
    message: { extendedTextMessage: { text: '.vv', contextInfo: { stanzaId: 'NEVERSEEN2', participant: MEMBER, quotedMessage: { viewOnceMessageV2: { message: strippedImg() } } } } },
  });
  out = sent.slice(before9);
  check('9. expired view-once -> Bengali resend error', /আবার|resend/i.test(textOf(out)), textOf(out).slice(0, 110));

  // 10. race: .vv immediately, auto-save download still in flight (slow)
  dlDelayMs = 150;
  out = await scenario('race', '1010@g.us', { viewOnceMessageV2: { message: { imageMessage: imgMedia('k10') } } }, '.vv', { waitMs: 0 });
  dlDelayMs = 0;
  check('10. .vv waits for in-flight auto-save', hasMedia(out, 'image'), textOf(out).slice(0, 90));

  // 11. emoji alias .😀 reply
  out = await scenario('emoji', '1111@g.us', { viewOnceMessageV2: { message: { imageMessage: imgMedia('k11') } } }, '.😀');
  check('11. .😀 alias opens view-once', hasMedia(out, 'image'), textOf(out).slice(0, 90));


  // 12. unknown/future wrapper around viewOnce (deep detection)
  out = await scenario('future', '1212@g.us', { futureProofMessage: { message: { viewOnceMessageV2: { message: { imageMessage: imgMedia('k12') } } } } }, '.vv');
  check('12. unknown wrapper deep view-once detection', hasMedia(out, 'image'), textOf(out).slice(0, 90));

  // 13. auto-save download fails at arrival -> .vv retries from recent original
  dlFailNext = 3; // original + inner + reupload attempts at arrival all fail
  out = await scenario('retry', '1313@g.us', { viewOnceMessageV2: { message: { imageMessage: imgMedia('k13') } } }, '.vv', { waitMs: 120 });
  check('13. cache-miss but recent-store retry downloads', hasMedia(out, 'image'), textOf(out).slice(0, 90));

  // 14. lid participant stanza lookup (group lid addressing)
  const before14 = sent.length;
  await handleMessage(sock, { key: { remoteJid: '1414@g.us', participant: '123456@lid', participantAlt: MEMBER, id: 'VOLID1', fromMe: false }, pushName: 'M', message: { viewOnceMessageV2: { message: { imageMessage: imgMedia('k14') } } } });
  await sleep(60);
  await handleMessage(sock, { key: { remoteJid: '1414@g.us', participant: '999@lid', id: 'CMDLID', fromMe: false }, pushName: 'M', message: { extendedTextMessage: { text: '.vv', contextInfo: { stanzaId: 'VOLID1', participant: '123456@lid', quotedMessage: { viewOnceMessageV2: { message: strippedImg() } } } } } });
  out = sent.slice(before14);
  check('14. lid participant stanza lookup', hasMedia(out, 'image'), textOf(out).slice(0, 90));

  // 15. bare imageMessage viewOnce:true, no wrapper (modern WA shape)
  out = await scenario('bare', '1515@g.us', { imageMessage: imgMedia('k15') }, '.vv');
  check('15. bare imageMessage viewOnce:true', hasMedia(out, 'image'), textOf(out).slice(0, 90));

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  if (failed.length) { console.log('FAILED:', failed.map((f) => f.name).join('; ')); process.exit(1); }
  console.log('✅ all .vv tests passed');
})().catch((e) => { console.error('TEST CRASH', e); process.exit(1); });
