// .vv (view-once) regression test — mock socket + stubbed Baileys downloader.
// Simulates real WhatsApp behaviour: the quoted copy of a view-once message
// has an EMPTY mediaKey and no url, so only the auto-save cache (or the full
// original message) can open it. Run: node test-vv.js
process.env.OWNER_NUMBER = '919999999999';
process.env.BOT_DATA_FILE = require('path').join(__dirname, 'data', 'test-vv-groups.json');
try { require('fs').unlinkSync(process.env.BOT_DATA_FILE); } catch {}

// --- Stub Baileys downloader via loader injection (Baileys 7 ESM) ---
let dlDelayMs = 0;
let dlFailNext = 0;
require('./lib/baileys')._setBaileysForTest({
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
});

const { handleMessage, handleParticipants, handleMessageUpdate, ingestMessage, getRecentMessage, getViewOnce } = require('./lib/handler');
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
  async profilePictureUrl(jid) {
    if (global.__dpFail) throw new Error('401 privacy');
    return 'https://pps.whatsapp.net/' + jid.split('@')[0] + '.jpg';
  },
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


  // 16. NORMAL image, NO viewOnce flag anywhere (detection-miss shape):
  // must still be cached, .vv reply opens it. This is the v2.2.5 core fix.
  const normalImg = (key) => ({ url: 'https://mmg.whatsapp.net/x', directPath: '/x', mediaKey: key, mimetype: 'image/jpeg', caption: 'normal pic' });
  out = await scenario('normal', '1616@g.us', { imageMessage: normalImg('k16') }, '.vv');
  check('16. normal image (no viewOnce signal) cached + .vv reply', hasMedia(out, 'image'), textOf(out).slice(0, 90));

  // 17. bare .vv after normal video (no viewOnce) -> latest media fallback
  out = await scenario('normalvid', '1717@g.us',
    { videoMessage: { url: 'https://mmg.whatsapp.net/y', directPath: '/y', mediaKey: 'k17', mimetype: 'video/mp4', caption: 'normal vid' } },
    '.vv', { reply: false });
  check('17. bare .vv opens latest media (no viewOnce signal)', hasMedia(out, 'video'), textOf(out).slice(0, 90));

  // 18. owner-sent (fromMe) view-once in DM, then .vv reply by owner
  const before18 = sent.length;
  await handleMessage(sock, { key: { remoteJid: MEMBER, id: 'VO18DM', fromMe: true }, pushName: 'VIP', message: { viewOnceMessageV2: { message: { imageMessage: imgMedia('k18') } } } });
  await sleep(60);
  await handleMessage(sock, { key: { remoteJid: MEMBER, id: 'CMD18', fromMe: true }, pushName: 'VIP', message: { extendedTextMessage: { text: '.vv', contextInfo: { stanzaId: 'VO18DM', quotedMessage: { viewOnceMessageV2: { message: strippedImg() } } } } } });
  out = sent.slice(before18);
  check('18. fromMe view-once in DM cached + .vv reply', hasMedia(out, 'image'), textOf(out).slice(0, 90));

  // 19. newsletter media is NOT cached (flood protection)
  await handleMessage(sock, { key: { remoteJid: '120363@newsletter', id: 'NEWS1', fromMe: false }, pushName: 'N', message: { imageMessage: normalImg('knews') } });
  await sleep(60);
  check('19. newsletter media skipped (no cache, no recent)', !getViewOnce('NEWS1') && !getRecentMessage('NEWS1'));

  // 20. reply quoting media does not cache the QUOTED media under reply id
  await handleMessage(sock, { key: { remoteJid: '2020@g.us', participant: MEMBER, id: 'REPLY20', fromMe: false }, pushName: 'M',
    message: { extendedTextMessage: { text: 'nice pic', contextInfo: { stanzaId: 'SOMEONEELSE', participant: MEMBER, quotedMessage: { imageMessage: normalImg('kquoted') } } } } });
  await sleep(60);
  check('20. text reply does not cache quoted media', !getViewOnce('REPLY20'));

  // 21. welcome OFF by default -> no message on join; ON -> premium English
  const before21 = sent.length;
  await handleParticipants(sock, { id: '2121@g.us', participants: [MEMBER], action: 'add' });
  const offOut = sent.slice(before21).filter((x) => x.jid === '2121@g.us');
  check('21a. welcome default OFF -> silent on join', offOut.length === 0, textOf(offOut).slice(0, 80));
  const g21 = store.getGroup('2121@g.us'); g21.welcome.on = true; g21.goodbye.on = true; store.save();
  const before21b = sent.length;
  await handleParticipants(sock, { id: '2121@g.us', participants: [MEMBER], action: 'add' });
  out = sent.slice(before21b).filter((x) => x.jid === '2121@g.us');
  check('21b. welcome ON -> premium English with group+count',
    /WELCOME/.test(textOf(out)) && /Test/.test(textOf(out)) && /member number \*2\*/.test(textOf(out)) && !/VIP MAMUN/.test(textOf(out)),
    textOf(out).slice(0, 120));
  const before21c = sent.length;
  await handleParticipants(sock, { id: '2121@g.us', participants: [MEMBER], action: 'remove' });
  out = sent.slice(before21c).filter((x) => x.jid === '2121@g.us');
  check('21c. goodbye ON -> premium English', /GOODBYE/.test(textOf(out)) && /empty|hard to say/.test(textOf(out)), textOf(out).slice(0, 120));
  g21.welcome.on = false; g21.goodbye.on = false; store.save();
  const before21d = sent.length;
  await handleParticipants(sock, { id: '2121@g.us', participants: [MEMBER], action: 'add' });
  await handleParticipants(sock, { id: '2121@g.us', participants: [MEMBER], action: 'remove' });
  check('21d. welcome/goodbye OFF again -> silent', sent.slice(before21d).filter((x) => x.jid === '2121@g.us').length === 0);

  // 22. custom setwelcome text still respected (not overwritten by premium)
  const g22 = store.getGroup('2222@g.us');
  g22.welcome = { on: true, text: 'Custom hi @user in {group} ({count})' }; store.save();
  const before22 = sent.length;
  await handleParticipants(sock, { id: '2222@g.us', participants: [MEMBER], action: 'add' });
  out = sent.slice(before22).filter((x) => x.jid === '2222@g.us');
  check('22. custom welcome text + {count} placeholder', /Custom hi @918888888888 in Test \(2\)/.test(textOf(out)), textOf(out).slice(0, 100));


  // 23. welcome ON + DP ON -> image (member DP) + premium caption
  const g23 = store.getGroup('2323@g.us');
  g23.welcome = { on: true, dp: true, text: store.WELCOME_EN }; store.save();
  global.__dpFail = false;
  const before23 = sent.length;
  await handleParticipants(sock, { id: '2323@g.us', participants: [MEMBER], action: 'add' });
  out = sent.slice(before23).filter((x) => x.jid === '2323@g.us');
  check('23. welcome dp on -> DP image + happy premium caption',
    out.some((x) => x.content.image?.url?.includes('918888888888')) && /WELCOME/.test(textOf(out)) && /Yayyy/.test(textOf(out)),
    textOf(out).slice(0, 100));

  // 24. DP fetch fails (privacy) -> text-only fallback, still welcomes
  global.__dpFail = true;
  const before24 = sent.length;
  await handleParticipants(sock, { id: '2323@g.us', participants: [MEMBER], action: 'add' });
  out = sent.slice(before24).filter((x) => x.jid === '2323@g.us');
  global.__dpFail = false;
  check('24. DP fetch fail -> text welcome fallback',
    out.length === 1 && !out[0].content.image && /WELCOME/.test(textOf(out)), textOf(out).slice(0, 100));

  // 25. welcome OFF (even with dp on in config) -> nothing
  g23.welcome.on = false; store.save();
  const before25 = sent.length;
  await handleParticipants(sock, { id: '2323@g.us', participants: [MEMBER], action: 'add' });
  check('25. welcome off -> silent even if dp flag on',
    sent.slice(before25).filter((x) => x.jid === '2323@g.us').length === 0);

  // 26. .welcome dp on command turns dp+welcome on; .welcome dp off keeps text
  const before26 = sent.length;
  await handleMessage(sock, { key: { remoteJid: '2626@g.us', participant: OWNER, id: 'CMD26', fromMe: true }, pushName: 'T', message: { conversation: '.welcome dp on' } });
  const g26 = store.getGroup('2626@g.us');
  check('26a. .welcome dp on sets dp=true and welcome on', g26.welcome.dp === true && g26.welcome.on === true, textOf(sent.slice(before26)).slice(0, 100));
  await handleMessage(sock, { key: { remoteJid: '2626@g.us', participant: OWNER, id: 'CMD26b', fromMe: true }, pushName: 'T', message: { conversation: '.welcome dp off' } });
  check('26b. .welcome dp off sets dp=false, welcome stays on', g26.welcome.dp === false && g26.welcome.on === true);
  await handleMessage(sock, { key: { remoteJid: '2626@g.us', participant: OWNER, id: 'CMD26c', fromMe: true }, pushName: 'T', message: { conversation: '.goodbye en' } });
  check('26c. .goodbye en sets sad premium text, on', g26.goodbye.on === true && /GOODBYE/.test(g26.goodbye.text) && /miss|empty/.test(g26.goodbye.text));

  // 27. v2.2.6 ingest-first: other-sender group viewOnceV2 via ingestMessage
  // (append type, LID participant, senderKeyDistribution sibling) + .vv reply
  ingestMessage(sock, { key: { remoteJid: '2727@g.us', participant: '555@lid', id: 'VO27', fromMe: false },
    message: { senderKeyDistributionMessage: { groupId: '2727@g.us' }, viewOnceMessageV2: { message: { imageMessage: imgMedia('k27') } } } }, 'append');
  await sleep(60);
  const before27 = sent.length;
  await handleMessage(sock, { key: { remoteJid: '2727@g.us', participant: OWNER, id: 'CMD27', fromMe: true }, pushName: 'T',
    message: { extendedTextMessage: { text: '.vv', contextInfo: { stanzaId: 'VO27', participant: '555@lid', quotedMessage: { viewOnceMessageV2: { message: strippedImg() } } } } } });
  check('27. ingest append+LID+senderKey sibling view-once + .vv', hasMedia(sent.slice(before27), 'image'), textOf(sent.slice(before27)).slice(0, 90));

  // 28. NO-CONTENT arrival (decrypt failure) -> placeholder resend requested
  let resendKey = null;
  const sock28 = { ...sock, requestPlaceholderResend: async (k) => { resendKey = k; } };
  const ok28 = ingestMessage(sock28, { key: { remoteJid: '2828@g.us', participant: MEMBER, id: 'VO28', fromMe: false }, messageStubType: 2 }, 'notify');
  await sleep(20);
  check('28. no-content arrival -> placeholder resend + not cached', ok28 === false && resendKey?.id === 'VO28' && !getViewOnce('VO28'));

  // 29. retry-decrypted content via messages.update -> cached, .vv hits
  await handleMessageUpdate(sock, [{ key: { remoteJid: '2929@g.us', participant: MEMBER, id: 'VO29', fromMe: false },
    update: { message: { viewOnceMessageV2: { message: { imageMessage: imgMedia('k29') } } } } }]);
  await sleep(60);
  const before29 = sent.length;
  await handleMessage(sock, { key: { remoteJid: '2929@g.us', participant: OWNER, id: 'CMD29', fromMe: true }, pushName: 'T',
    message: { extendedTextMessage: { text: '.vv', contextInfo: { stanzaId: 'VO29', participant: MEMBER, quotedMessage: { viewOnceMessageV2: { message: strippedImg() } } } } } });
  check('29. messages.update decrypted view-once cached + .vv', hasMedia(sent.slice(before29), 'image'), textOf(sent.slice(before29)).slice(0, 90));

  // 30. ephemeral-wrapped other-sender view-once via ingest (notify)
  ingestMessage(sock, { key: { remoteJid: '3030@g.us', participant: MEMBER, id: 'VO30', fromMe: false },
    message: { ephemeralMessage: { message: { viewOnceMessageV2Extension: { message: { videoMessage: vidMedia('k30') } } } } } }, 'notify');
  await sleep(60);
  check('30. ingest ephemeral>V2Extension video cached', !!getViewOnce('VO30') && getViewOnce('VO30').isImg === false);

  // 31. v2.2.7 live shape: SKDM-only stub, id with '-1' suffix ->
  // placeholder resend requested with BASE id, not cached as media
  let resendKey31 = null;
  const sock31 = { ...sock, requestPlaceholderResend: async (k) => { resendKey31 = k; } };
  const ok31 = ingestMessage(sock31, { key: { remoteJid: '3131@g.us', participant: '777@lid', id: 'VO31-1', fromMe: false },
    message: { senderKeyDistributionMessage: { groupId: '3131@g.us' }, messageContextInfo: {} } }, 'notify');
  await sleep(20);
  check('31. SKDM-only stub -> placeholder resend base id', ok31 === false && resendKey31?.id === 'VO31-1' && !getViewOnce('VO31-1'));

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  if (failed.length) { console.log('FAILED:', failed.map((f) => f.name).join('; ')); process.exit(1); }
  console.log('✅ all .vv tests passed');
})().catch((e) => { console.error('TEST CRASH', e); process.exit(1); });
