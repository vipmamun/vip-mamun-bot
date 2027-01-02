const config = require('../config');
const store = require('./store');
const { commands, num } = require('./commands');
const { resolveSender, participantMatches, botIdentity } = require('./identity');
const { box } = require('./style');
const activity = require('./activity');
const { getBotMode, isBotSelf } = require('./mode');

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

// ---- View-once auto-save: download the buffer the moment it arrives,
// because by the time someone replies .vv the quoted mediaKey is often
// empty/expired ("Cannot derive from empty media key"). .vv then just
// re-sends this buffer.
const viewOnceCache = new Map(); // msgId -> {buffer,isImg,caption,at}
const viewOncePending = new Map(); // msgId -> Promise<entry|null> (download in flight)
const lastViewOnceByChat = new Map(); // jid -> msgId (for bare .vv, no reply)
const lastMediaByChat = new Map(); // jid -> msgId (bare .vv fallback: latest photo/video)
// Newsletters/broadcast flood the caches and evict real chat media
// (2027-01-01 live logs: [vv] seen lines were mostly newsletters and the
// .vv target was recent=false — evicted/never stored). Never cache them.
function isSkippableJid(jid) {
  return !jid || jid === 'status@broadcast' || jid.endsWith('@newsletter') || jid.endsWith('@broadcast');
}
const VO_MAX = 100, VO_MAX_BYTES = 50 * 1024 * 1024, VO_TTL = 60 * 60 * 1000;
// Every wrapper WhatsApp can put around a view-once (or any) message.
// deviceSentMessage = sent from the owner's own phone (linked device view);
// missing it meant own view-once was never cached (v2.2.0 .vv bug).
const WRAPPERS = ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2',
  'viewOnceMessageV2Extension', 'deviceSentMessage', 'documentWithCaptionMessage',
  'editedMessage'];
function unwrapMsg(msg, deep = false) {
  let cur = msg, wasViewOnce = false;
  for (let i = 0; i < 8 && cur; i++) {
    if (cur.viewOnceMessageV2 || cur.viewOnceMessage || cur.viewOnceMessageV2Extension) wasViewOnce = true;
    let next = null;
    for (const w of WRAPPERS) { if (cur[w]?.message) { next = cur[w].message; break; } }
    if (!next) break;
    cur = next;
  }
  let media = cur?.imageMessage || cur?.videoMessage || null;
  let isImg = !!cur?.imageMessage;
  // Deep fallback: WhatsApp keeps inventing wrappers (deviceSent,
  // messageContextInfo siblings, future-proof containers). If the
  // shallow unwrap found no media, search the whole tree for an
  // image/video marked viewOnce, or any media under a viewOnce wrapper.
  // v2.2.1 live logs had NO cache-save/fail line at all = detection
  // returned early (or download hung); deep search + logs fix both.
  if (deep && msg && typeof msg === 'object') {
    // v2.2.5: deep-search for ANY image/video, not only view-once-marked
    // ones. Live logs showed view-once arriving in a shape detection
    // missed (wasViewOnce never true), so caching must not depend on
    // recognising view-once at all. Never descend into quotedMessage:
    // a reply quoting media is not itself that media.
    const seen = new Set();
    const walk = (o, depth, underVO) => {
      if (!o || typeof o !== 'object' || depth > 8 || seen.has(o) || ArrayBuffer.isView(o)) return;
      seen.add(o);
      const vo = underVO || !!(o.viewOnceMessage || o.viewOnceMessageV2 || o.viewOnceMessageV2Extension);
      if (vo) wasViewOnce = true;
      for (const [k, v] of Object.entries(o)) {
        if (k === 'jpegThumbnail' || k === 'mediaKey' || k === 'fileEncSha256' || k === 'fileSha256') continue;
        if (k === 'quotedMessage' || k === 'messageContextInfo' && v?.quotedMessage) {
          if (k === 'messageContextInfo') { const { quotedMessage, ...rest } = v || {}; walk(rest, depth + 1, vo); }
          continue;
        }
        if (!media && (k === 'imageMessage' || k === 'videoMessage') && v && typeof v === 'object') {
          media = v; isImg = k === 'imageMessage'; cur = { [k]: v };
          if (vo || v.viewOnce) wasViewOnce = true;
          continue;
        }
        walk(v, depth + 1, vo);
      }
    };
    walk(msg, 0, false);
  }
  if (media?.viewOnce) wasViewOnce = true;
  return { inner: cur, media, isImg, wasViewOnce };
}
const vvLogger = { info: (...a) => console.log('[vv] baileys', ...a), warn: () => {}, error: () => {}, debug: () => {}, trace: () => {}, child: () => vvLogger };
function vvDlCtx(sock) {
  // Baileys 6.7 downloadMediaMessage(msg,type,options,ctx): reupload
  // path calls ctx.logger.info — missing logger throws inside Baileys.
  return { reuploadRequest: sock.updateMediaMessage ? sock.updateMediaMessage.bind(sock) : undefined, logger: vvLogger };
}
function withTimeout(promise, ms, label) {
  return Promise.race([promise, new Promise((_, rej) => { const t = setTimeout(() => rej(new Error(label + ' timeout ' + ms + 'ms')), ms); t.unref?.(); })]);
}
// Try every message shape Baileys might accept, each with a hard
// timeout so a hung CDN/reupload can never silently eat the cache
// (v2.2.1: no save/fail log = download never settled).
async function downloadViewOnceBuffer(sock, m, inner) {
  const dl = (await require('./baileys').loadBaileys()).downloadMediaMessage;
  const ctx = vvDlCtx(sock);
  const variants = [
    ['original', { key: m.key, message: m.message }],
    ['inner', { key: m.key, message: inner }],
  ].filter((v, i, a) => v[1].message && a.findIndex((x) => x[1].message === v[1].message) === i);
  let lastErr = null;
  for (const [name, cand] of variants) {
    try {
      const buf = await withTimeout(dl(cand, 'buffer', {}, ctx), 30000, 'vv download ' + name);
      if (buf?.length) { console.log(`[vv] download ok via ${name} id=${m.key?.id} bytes=${buf.length}`); return buf; }
      lastErr = new Error('empty buffer via ' + name);
    } catch (e) { lastErr = e; console.error(`[vv] download fail via ${name} id=${m.key?.id}:`, e.message); }
  }
  // Last resort: explicit re-upload request on the ORIGINAL message,
  // then download whatever fresh copy WhatsApp returns.
  if (sock.updateMediaMessage && m.key?.id) {
    try {
      const fresh = await withTimeout(sock.updateMediaMessage(m), 20000, 'vv reupload');
      const buf = await withTimeout(dl({ key: fresh.key || m.key, message: fresh.message }, 'buffer', {}, ctx), 30000, 'vv download reuploaded');
      if (buf?.length) { console.log(`[vv] download ok via reupload id=${m.key.id} bytes=${buf.length}`); return buf; }
    } catch (e) { lastErr = e; console.error(`[vv] reupload fail id=${m.key.id}:`, e.message); }
  }
  throw lastErr || new Error('vv download failed');
}
let mediaDlActive = 0;
const MEDIA_DL_MAX = 3; // concurrent proactive downloads, never flood CDN/socket
function maybeCacheViewOnce(sock, m) {
  try {
    if (!m?.message || !m.key?.id) return;
    if (isSkippableJid(m.key.remoteJid)) return;
    // A text/command reply quoting media is NOT itself media. (Deep
    // search also refuses to descend into quotedMessage.)
    const shallow = unwrapMsg(m.message).inner;
    if (shallow?.extendedTextMessage || shallow?.conversation) return;
    const { inner, media, isImg, wasViewOnce } = unwrapMsg(m.message, true);
    if (!media) return;
    if (viewOnceCache.has(m.key.id) || viewOncePending.has(m.key.id)) return; // ingest+handle double-call dedupe
    const hasKey = !!(media.mediaKey && (media.mediaKey.length === undefined || media.mediaKey.length > 0));
    const hasUrl = !!(media.url || media.directPath);
    console.log(`[vv] seen id=${m.key.id} jid=${m.key.remoteJid} fromMe=${!!m.key.fromMe} keys=${Object.keys(m.message).join(',')} wasViewOnce=${wasViewOnce} media=${isImg ? 'image' : 'video'} hasMediaKey=${hasKey} hasUrl=${hasUrl}`);
    // Remember EVERY photo/video original (full message, mediaKey intact)
    // regardless of view-once detection, incl. owner-sent (fromMe).
    rememberMessage(m);
    if (m.key.remoteJid) {
      lastMediaByChat.set(m.key.remoteJid, m.key.id);
      if (wasViewOnce) lastViewOnceByChat.set(m.key.remoteJid, m.key.id);
    }
    if (viewOnceCache.has(m.key.id) || viewOncePending.has(m.key.id)) return;
    if (!hasKey && !hasUrl) {
      console.error(`[vv] cached-original-only id=${m.key.id}: no mediaKey/url (own-device copy stripped?) — recent store kept for .vv retry`);
      return;
    }
    // Proactively download the buffer NOW (arrival = mediaKey guaranteed).
    // View-once always; normal media too, size-capped, so .vv works even
    // when WhatsApp's view-once shape is one detection does not know.
    const fileLen = Number(media.fileLength || 0);
    const cap = wasViewOnce ? VO_MAX_BYTES : 16 * 1024 * 1024;
    if (fileLen && fileLen > cap) {
      console.log(`[vv] cached-original-only id=${m.key.id}: fileLength=${fileLen} over proactive cap, .vv will download on demand`);
      return;
    }
    if (mediaDlActive >= MEDIA_DL_MAX && !wasViewOnce) {
      console.log(`[vv] cached-original-only id=${m.key.id}: download queue busy, .vv will download on demand`);
      return;
    }
    mediaDlActive++;
    const reason = wasViewOnce ? 'viewonce' : 'media';
    const job = downloadViewOnceBuffer(sock, m, inner).then((buf) => {
      if (!buf?.length || buf.length > VO_MAX_BYTES) { console.error(`[vv] auto-save rejected id=${m.key.id} bytes=${buf?.length || 0}`); return null; }
      const entry = { buffer: buf, isImg, caption: media.caption || '', at: Date.now(), wasViewOnce };
      viewOnceCache.set(m.key.id, entry);
      while (viewOnceCache.size > VO_MAX) viewOnceCache.delete(viewOnceCache.keys().next().value);
      console.log(`[vv] cached id=${m.key.id} reason=${reason} bytes=${buf.length}`);
      return entry;
    }).catch((e) => { console.error(`[vv] auto-save failed ${m.key.id}:`, e.message); return null; })
      .finally(() => { mediaDlActive--; viewOncePending.delete(m.key.id); });
    viewOncePending.set(m.key.id, job);
  } catch (e) { console.error('[vv] maybeCacheViewOnce error:', e.message); }
}
function getViewOnce(id) {
  const hit = id && viewOnceCache.get(id);
  if (!hit) return null;
  if (Date.now() - hit.at > VO_TTL) { viewOnceCache.delete(id); return null; }
  return hit;
}
// Recent full-message store (msgCache): ANY message seen in upsert is
// retrievable by id at .vv time, even if buffer auto-save failed.
function getRecentMessage(id) { return (id && msgCache.get(id)) || null; }
function rememberMessage(m) {
  if (!m?.key?.id || !m.message) return;
  const ks = Object.keys(m.message);
  if (ks.length && ks.every((k) => k === 'senderKeyDistributionMessage' || k === 'messageContextInfo')) return; // stub must not poison cache
  if (isSkippableJid(m.key.remoteJid)) return; // newsletter flood evicts real media
  msgCache.set(m.key.id, m);
  while (msgCache.size > MSG_CACHE_MAX) msgCache.delete(msgCache.keys().next().value);
}
async function resolveViewOnce(id) {
  const hit = getViewOnce(id);
  console.log(`[vv] lookup id=${id || 'none'} cache=${hit ? 'HIT' : 'miss'} pending=${!!(id && viewOncePending.get(id))} recent=${!!getRecentMessage(id)}`);
  if (hit || !id) return hit;
  const pending = viewOncePending.get(id);
  if (!pending) return null;
  return Promise.race([pending, new Promise((r) => { const t = setTimeout(() => r(null), 35000); t.unref?.(); })])
    .then(() => getViewOnce(id));
}
function cacheOnlyMessage(sock, m) {
  try {
    if (!m?.message || isSkippableJid(m.key?.remoteJid)) return;
    rememberMessage(m);
    maybeCacheViewOnce(sock, m);
  } catch (e) { console.error('[vv] cacheOnlyMessage error:', e.message); }
}
// v2.2.6 diagnostic + ingest-first. Live 2027-01-01: other-sender group
// view-once produced NO [vv] seen line at all, while fromMe media cached
// fine. Either it never reached upsert, arrived with empty content
// (decrypt/sender-key failure placeholder), or a filter ate it. So:
// cache in the upsert loop BEFORE any handling/filter, log every
// non-skippable arrival, and explicitly log + placeholder-resend
// content-less arrivals (Baileys decrypt failures surface that way).
function jidType(jid) {
  if (!jid) return 'none';
  if (jid.endsWith('@g.us')) return 'group';
  if (jid.endsWith('@lid')) return 'lid';
  if (jid.endsWith('@newsletter')) return 'newsletter';
  if (jid.endsWith('@broadcast')) return 'broadcast';
  return 'dm';
}
let placeholderTimes = [];
function placeholderBudget() {
  const now = Date.now();
  placeholderTimes = placeholderTimes.filter((t) => now - t < 60000);
  if (placeholderTimes.length >= 10) return false;
  placeholderTimes.push(now); return true;
}
function ingestMessage(sock, m, type = 'notify') {
  try {
    const jid = m?.key?.remoteJid;
    if (!m?.key?.id || isSkippableJid(jid)) return false;
    const keys = m.message ? Object.keys(m.message).join(',') : 'NO-CONTENT';
    console.log(`[msg] type=${type} jid=${jidType(jid)} fromMe=${!!m.key.fromMe} participant=${jidType(m.key.participant || '')} id=${m.key.id} keys=${keys}${m.messageStubType ? ' stub=' + m.messageStubType : ''}${m.messageStubParameters?.length ? ' stubParams=' + m.messageStubParameters.join('|') : ''}${m.key.isViewOnce ? ' isViewOnce=true' : ''}`);
    const keyNames = m.message ? Object.keys(m.message) : [];
    const skdmOnly = keyNames.length > 0 && keyNames.every((k) => k === 'senderKeyDistributionMessage' || k === 'messageContextInfo');
    if (!m.message || skdmOnly) {
      // Decrypt/sender-key failure placeholder: ask WhatsApp to resend
      // (Baileys requestPlaceholderResend) instead of silently dropping.
      console.error(`[vv] NO-CONTENT arrival id=${m.key.id} stub=${m.messageStubType || 'none'} skdmOnly=${skdmOnly} — decrypt failure? requesting placeholder resend`);
      // v2.2.8: NEVER flood placeholder resends (history sync produced
      // a flood 15:24:51 IST). Only live notify, deduped, capped.
      // View-once withheld by WhatsApp will NEVER come via placeholder
      // (phone won't share it) — Android companion identity is the fix.
      const withheld = !!m.key.isViewOnce || (m.messageStubParameters || []).some((x) => /view_once/.test(String(x)));
      if (withheld) console.error(`[vv] view-once WITHHELD by WhatsApp for this companion id=${m.key.id} — re-pair as Android companion (v2.2.8)`);
      if (!withheld && type === 'notify' && typeof sock?.requestPlaceholderResend === 'function'
          && placeholderBudget()) {
        const resendKey = { remoteJid: m.key.remoteJid, fromMe: m.key.fromMe, id: m.key.id, participant: m.key.participant }; // verbatim id, -1 is part of it
        Promise.resolve(sock.requestPlaceholderResend(resendKey, m))
          .then((r) => console.log(`[vv] placeholder resend id=${m.key.id} result=${r || 'pending'}`))
          .catch((e) => console.error(`[vv] placeholder resend failed id=${m.key.id}:`, e.message));
      }
      return false;
    }
    rememberMessage(m);
    maybeCacheViewOnce(sock, m);
    return true;
  } catch (e) { console.error('[vv] ingestMessage error:', e.message); return false; }
}

// ---- Other-bot detection (.checkbot): WhatsApp exposes no bot flag, so
// track bot-like behaviour per group: bot commands, menu-like boxes,
// automated burst replies. Confirmed = paired VIP MAMUN sessions.
const BOT_CMD_RE = /^[!#]\s*(menu|help|ping|alive|owner|kick|kickall|tagall|hidetag|song|play|video|ai|gpt|sticker|vv|antilink|antistatus|welcome|goodbye|pair|dp|hack|image|broadcast|public|private|warn|promote|demote|groupinfo|checkbot)\b/i; // !/# = other bot (ours uses .)
const burstLog = new Map(); // group|sender -> [ts]
function trackBotSuspect(jid, sender, pushName, text, isOwner, fromMe) {
  if (isOwner || fromMe || !text) return [];
  const reasons = [];
  if (BOT_CMD_RE.test(text)) reasons.push('other-bot command: ' + text.slice(0, 24));
  // Dot command that is NOT ours but looks like a bot command = another bot.
  const dotCmd = text.match(/^\.([a-z][a-z0-9_-]{1,19})\b/i);
  if (dotCmd && !commands.has(dotCmd[1].toLowerCase()) && /^(menu|alive|ping|owner|kick|song|video|ai|gpt|sticker|vv|pair|dp|hack|image|antilink|welcome|tagall|broadcast|setpp|setbio|join|leave|block|unblock|mode|public|private|warn|promote|demote|del|poll|groupinfo|hidetag|everyone|admins|invite|close|open|lock|unlock|add|remove|mute|unmute|ban|unban|restart|update|eval|exec|term|shell|get|fetch|download|play|ytmp3|ytmp4|tiktok|ig|fb|fbdl|igdl|ttdl|tts|translate|weather|lyrics|news|joke|quote|fact|dice|coin|slots|truth|dare|ship|rate|waifu|neko|anime|manga|wallpaper|caption|bio|hashtag|remind|note|todo|expense|level|daily|quiz|math|cricket|currency|gold|forecast|github|qrcode|shorturl|calc|font|password|reverse|upper|lower|url|toimage|tomp3|ssweb|define|wiki|antispam|antisticker|antivoice|antimedia|antidelete|antibadword|anticall|setwelcome|setgoodbye|warncount|warnreset|groupstats|approve|reject|requests|snake|guess|rps|ludo|tictactoe|aquote|achar|uptime|list|runtime|speed|gmenu|help|commands|ask|copilot|aiimage|img|imagine|summarize|grammar|checkbot|chatbot|bots|mamun|play2|song2|video2|menu2|allmenu|ownermenu|groupmenu|funmenu|gamemenu|aimenu|downloadmenu|stickermenu|toolsmenu|infomenu|searchmenu|animemenu|reactionmenu|convertmenu|mediamenu|generalmenu)$/i.test(dotCmd[1])) reasons.push('other-bot command: ' + text.slice(0, 24));
  const dotLines = (text.match(/(^|\n)\s*[.!#][a-z]{2,}/gi) || []).length;
  if ((/[╔╭┏]/.test(text) && dotLines >= 2) || dotLines >= 4 || /commands?\s*[:：]\s*\d+/i.test(text)) reasons.push('menu-like message');
  const key = jid + '|' + sender, now = Date.now();
  const arr = (burstLog.get(key) || []).filter((t) => now - t < 10000);
  arr.push(now); burstLog.set(key, arr);
  if (burstLog.size > 3000) burstLog.clear();
  if (arr.length >= 8) { reasons.push('automated burst (' + arr.length + ' msgs/10s)'); burstLog.set(key, []); }
  if (!reasons.length) return [];
  const g = store.getGroup(jid);
  if (!g.botsuspects) g.botsuspects = {};
  const rec = g.botsuspects[sender] || { name: pushName || '', count: 0, reasons: [], last: 0 };
  rec.name = pushName || rec.name; rec.count++; rec.last = now;
  for (const r of reasons) if (!rec.reasons.includes(r)) rec.reasons.push(r);
  rec.reasons = rec.reasons.slice(-4);
  g.botsuspects[sender] = rec; store.save();
  return reasons;
}

// Did-you-mean for typo dot commands (.vp -> .vv). Dot prefix ONLY.
function levenshtein(a, b) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    dp[i][j] = Math.min(dp[i-1][j]+1, dp[i][j-1]+1, dp[i-1][j-1] + (a[i-1] === b[j-1] ? 0 : 1));
  }
  return dp[a.length][b.length];
}
function suggestCommands(cmd) {
  if (!/^[a-z][a-z0-9_-]{0,19}$/.test(cmd)) return [];
  return [...commands.values()].filter((c) => !c.aliasOf)
    .map((c) => ({ c, d: levenshtein(cmd, c.name), pre: c.name.startsWith(cmd) || cmd.startsWith(c.name) }))
    .filter((x) => x.d <= 2 || x.pre)
    .sort((a, b) => ((a.d - (a.c.name[0] === cmd[0] ? 0.6 : 0) - (a.pre ? 0.4 : 0)) - (b.d - (b.c.name[0] === cmd[0] ? 0.6 : 0) - (b.pre ? 0.4 : 0))) || a.c.name.localeCompare(b.c.name))
    .slice(0, 3).map((x) => x.c);
}

function extractText(m) {
  const { inner } = unwrapMsg(m.message || {});
  return (
    inner?.conversation ||
    inner?.extendedTextMessage?.text ||
    inner?.imageMessage?.caption ||
    inner?.videoMessage?.caption ||
    inner?.documentMessage?.caption ||
    ''
  ).trim();
}
function contextInfoOf(m) {
  const { inner } = unwrapMsg(m.message || {});
  if (!inner) return {};
  return inner.extendedTextMessage?.contextInfo || inner.imageMessage?.contextInfo ||
    inner.videoMessage?.contextInfo || inner.stickerMessage?.contextInfo ||
    inner.audioMessage?.contextInfo || inner.documentMessage?.contextInfo || {};
}


// Multiple auto-reacts: WhatsApp keeps ONE reaction per sender per
// message, so send a quick sequence of different emojis (~600ms apart)
// — the user sees several reacts land, the last (❤️) stays visible.
// Guards: never own/bot/protocol/reaction messages (no loops), one
// sequence per chat at a time, >=3s between sequences per chat,
// max 3 chats reacting concurrently.
const AUTOREACT_EMOJIS = ['🔥', '😍', '👏', '😂', '❤️'];
const autoreactState = new Map(); // jid -> {running,last}
let autoreactActive = 0;
async function autoReactSequence(sock, jid, m, delayMs = 600) {
  const msg = m.message || {};
  if (m.key.fromMe || jid.endsWith('@newsletter') || jid.endsWith('@broadcast')) return false;
  if (msg.reactionMessage || msg.protocolMessage || msg.senderKeyDistributionMessage && Object.keys(msg).length <= 2) return false;
  const st = autoreactState.get(jid) || { running: false, last: 0 };
  if (st.running || Date.now() - st.last < 3000 || autoreactActive >= 3) return false;
  st.running = true; st.last = Date.now(); autoreactState.set(jid, st);
  autoreactActive++;
  try {
    for (const emoji of AUTOREACT_EMOJIS) {
      await sock.sendMessage(jid, { react: { text: emoji, key: m.key } });
      if (emoji !== AUTOREACT_EMOJIS[AUTOREACT_EMOJIS.length - 1])
        await new Promise((r) => setTimeout(r, delayMs));
    }
    return true;
  } catch { return false; }
  finally { st.running = false; autoreactActive--; }
}

async function handleMessage(sock, m) {
  if (!m.message || !m.key?.remoteJid) return;
  rememberMessage(m);
  // Cache view-once FIRST, before status/anti/identity work can return
  // or throw — arrival is the only moment the mediaKey is guaranteed.
  maybeCacheViewOnce(sock, m); // skips status/newsletter itself
  const jid = m.key.remoteJid;
  if (jid === 'status@broadcast') {
    // .save in status context: owner replies .save to a status ->
    // media goes to own DM as photo/video.
    try {
      const stText = extractText(m);
      if (/^\.save\b/i.test(stText)) {
        const ci = contextInfoOf(m);
        const botPhone = (sock.user?.id || '').split('@')[0].split(':')[0];
        const ident0 = resolveSender(sock, m);
        if (m.key.fromMe || ident0.isOwner) {
          await require('./features20').saveQuoted(sock, {
            jid, botPhone, quoted: ci.quotedMessage || null,
            quotedKey: ci.stanzaId ? { remoteJid: jid, id: ci.stanzaId, participant: ci.participant, fromMe: false } : null,
            quotedFull: ci.stanzaId ? msgCache.get(ci.stanzaId) : null,
            recentMessage: ci.stanzaId ? msgCache.get(ci.stanzaId) : null,
          }).catch((e) => console.error('[save-status]', e.message));
        }
        return;
      }
    } catch (e) { console.error('[save-status]', e.message); }
    // .autostatus / .autostatusreact (owner toggles, per bot number)
    try {
      const botNum = (sock.user?.id || '').split('@')[0].split(':')[0];
      if (store.getSetting('autostatus:' + botNum, false) && sock.readMessages)
        await sock.readMessages([m.key]).catch(() => {});
      if (store.getSetting('autostatusreact:' + botNum, false))
        await sock.sendMessage('status@broadcast',
          { react: { text: '❤️', key: m.key } },
          { statusJidList: [m.key.participant || m.participant].filter(Boolean) }).catch(() => {});
    } catch {}
    return;
  }
  const isGroup = jid.endsWith('@g.us');
  const ident = resolveSender(sock, m);
  const sender = ident.sender;
  const isOwner = ident.isOwner;
  const botSelf = isBotSelf(ident, m); // paired number itself
  const text = extractText(m);
  const reply = (t, mentions) => sock.sendMessage(jid, { text: t, mentions }, { quoted: m });
  const botReasons = isGroup ? trackBotSuspect(jid, sender, m.pushName, text, isOwner, !!m.key.fromMe) : [];

  const botNum0 = (sock.user?.id || '').split('@')[0].split(':')[0];
  if (!m.key.fromMe && store.getSetting('autoread:' + botNum0, false) && sock.readMessages)
    sock.readMessages([m.key]).catch(() => {});
  if (!m.key.fromMe && store.getSetting('autoreact:' + botNum0, false))
    autoReactSequence(sock, jid, m);

  const isCommand = !!text && text.startsWith(config.prefix);
  if (isCommand && store.getSetting('autotyping:' + botNum0, false) && sock.sendPresenceUpdate)
    sock.sendPresenceUpdate('composing', jid).catch(() => {});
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
    const { inner, wasViewOnce } = unwrapMsg(msg);
    const hasKey = (o, keys, depth = 0) => !!o && depth < 5 && Object.entries(o).some(([k, v]) => keys.includes(k) || (v && typeof v === 'object' && hasKey(v, keys, depth + 1)));
    const isGroupStatus = hasKey(msg, ['groupStatusMessageV2', 'groupStatusMessage']);
    const badHit = g.antibadword && !isCommand && text && (g.badwords || []).some((w) => w && text.toLowerCase().includes(String(w).toLowerCase()));
    // View-once media is never punished (it must stay available for .vv).
    const antiHit = !wasViewOnce && (
      (g.antisticker && inner.stickerMessage && ['stickers', 'antisticker']) ||
      (g.antivoice && inner.audioMessage && ['voice/audio messages', 'antivoice']) ||
      (g.antimedia && (inner.imageMessage || inner.videoMessage || inner.documentMessage) && ['media files', 'antimedia']));
    const linkHit = g.antilink && !isCommand && LINK_RE.test(text);
    const statusHit = g.antistatus && isGroupStatus;
    const emojiCount = text ? (text.match(/\p{Extended_Pictographic}/gu) || []).length : 0;
    const emojiHit = g.antiemoji && !isCommand && emojiCount > 10;
    const mentionCount = (contextInfoOf(m).mentionedJid || []).length;
    const mentionHit = g.antimention && !isCommand && (mentionCount >= 5 || /@(all|everyone)\b/i.test(text));
    const botHit = g.antibot && !m.key.fromMe && botReasons.length > 0;
    // Only fetch metadata when a protection actually triggered or an
    // admin command needs the admin check. Normal chat = zero API calls.
    const needMeta = !isOwner && !botSelf && (linkHit || statusHit || antiHit || badHit || emojiHit || mentionHit || botHit || command?.admin);
    if (needMeta) {
      try {
        meta = await groupMeta(sock, jid);
        const bot = botIdentity(sock);
        var meAdmin = meta.participants.some((p) => participantMatches(p, { senderNumber: bot.phone, senderLid: bot.lid, sender: sock.user?.id }) && p.admin);
        isAdmin = meta.participants.some((p) => participantMatches(p, ident) && p.admin);
      } catch { /* metadata unavailable (demo/offline): treat as non-admin */ }
    }
    // Our own known commands are never punished by anti protections
    // (antispam/antibot burst used to swallow .vv while testing fast).
    // Other bots' commands are not in our registry, so antibot still hits.
    const ourCommand = isCommand && !!command;
    if (!isAdmin && !isOwner && !botSelf && !ourCommand) {
      // mode: delete (just delete) | warn (delete+warn, kick at limit) |
      // kick (delete+kick now). Per-protection via .antiX delete/warn/kick.
      const punish = async (label, key, defaultMode) => {
        const mode = (g.antiModes && g.antiModes[key]) || defaultMode;
        const limit = g.warnLimit || 3;
        await sock.sendMessage(jid, { delete: m.key }).catch(() => {});
        if (mode === 'delete') {
          await reply(`🚫 @${num(sender)} ${label}! Message deleted.`, [sender]);
          return;
        }
        g.warns[sender] = (g.warns[sender] || 0) + 1; store.save();
        await reply(`🚫 @${num(sender)} ${label}! Warn ${g.warns[sender]}/${limit}`, [sender]);
        if (mode === 'kick' || g.warns[sender] >= limit) {
          g.warns[sender] = 0; store.save();
          try {
            await sock.groupParticipantsUpdate(jid, [sender], 'remove');
            await reply(`🚫 @${num(sender)} kicked.`, [sender]);
          } catch {
            await reply('⚠️ Kick করতে পারলাম না — bot-কে group *admin* করো, তাহলে protection kick করতে পারবে।');
          }
        }
      };
      if (linkHit) { await punish('links are not allowed here', 'antilink', 'kick'); return; }
      if (statusHit) { await punish('group status is not allowed here', 'antistatus', 'kick'); return; }
      if (botHit) { await punish('other bots are not allowed here', 'antibot', 'kick'); return; }
      if (mentionHit) { await punish('mass tagging is not allowed here', 'antimention', 'warn'); return; }
      if (emojiHit) { await punish('emoji flooding is not allowed here', 'antiemoji', 'warn'); return; }
      if (badHit) { await punish('bad words are not allowed here', 'antibadword', 'warn'); return; }
      if (antiHit) { await punish(`${antiHit[0]} are not allowed here`, antiHit[1], 'warn'); return; }
      if (g.antispam) {
        const now = Date.now();
        const arr = (spamLog.get(sender) || []).filter((t) => now - t < 5000);
        arr.push(now); spamLog.set(sender, arr);
        if (spamLog.size > 2000) spamLog.clear();
        if (arr.length > 6) { await reply(`⚠️ @${num(sender)} slow down, no spam!`, [sender]); spamLog.set(sender, []); return; }
      }
    }
  }

  // Per-bot-number mode: this bot's own setting only.
  const mode0 = getBotMode(ident.bot?.phone || botNum0);
  if (isCommand && !command && cmd && (mode0 !== 'private' || botSelf)) {
    const sugg = suggestCommands(cmd);
    if (sugg.length) {
      const lines = sugg.map((c) => `• *${config.prefix}${c.name}* — ${c.desc}`);
      await reply(box('DID YOU MEAN?', [...lines, '', `${config.prefix}${sugg[0].name} মারলেই হবে King। Full list: ${config.prefix}menu`], '🤔'));
    }
    return;
  }
  if (!isCommand || !command) return;
  const mode = mode0;
  // Mode change: ONLY the paired bot number itself. Anyone else
  // (even global owner on another number) is silently ignored.
  const isModeCmd = ['mode', 'public', 'private'].includes(command.name);
  const modeChange = isModeCmd && (command.name !== 'mode' || ['public', 'private'].includes((args[0] || '').toLowerCase()));
  if (modeChange && !botSelf) return;
  // Private: only the paired number can run ANY command.
  if (mode === 'private' && !botSelf) return;
  if (command.owner && !isOwner && !botSelf) return reply('👑 This command is for the bot owner only.');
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
    botPhone: ident.bot?.phone || botNum0, botLid: ident.bot?.lid || '', isBotSelf: botSelf, mode, isGroup, isAdmin, isOwner, cmd, args,
    text: args.join(' '), config, store, startedAt, meta,
    pushName: m.pushName || ident.senderNumber || num(sender),
    mentioned: ctxInfo.mentionedJid || [],
    quotedSender: ctxInfo.participant || null,
    quoted: quotedFull?.message || ctxInfo.quotedMessage || null,
    quotedFull,
    // .vv family: reply target, else latest view-once in this chat (bare .vv).
    vvTargetId: ctxInfo.stanzaId || lastViewOnceByChat.get(jid) || lastMediaByChat.get(jid) || null,
    recentMessage: getRecentMessage(ctxInfo.stanzaId || lastViewOnceByChat.get(jid) || lastMediaByChat.get(jid)),
    cachedViewOnce: (command.name === 'vv' || command.aliasOf === 'vv')
      ? await resolveViewOnce(ctxInfo.stanzaId || lastViewOnceByChat.get(jid) || lastMediaByChat.get(jid))
      : (ctxInfo.stanzaId ? getViewOnce(ctxInfo.stanzaId) : null),
    message: m.message,
    fullMessage: m,
    quotedKey: ctxInfo.stanzaId ? { remoteJid: ctxInfo.remoteJid || jid, id: ctxInfo.stanzaId, participant: ctxInfo.participant, fromMe: false } : null,
    reply,
  };
  const actBase = {
    command: config.prefix + cmd, text: args.join(' ').slice(0, 80),
    sender: ident.senderNumber || num(sender), pushName: m.pushName || '',
    bot: ident.bot?.phone || botNum0, chat: jid,
    chatName: isGroup ? (metaCache.get(jid)?.meta?.subject || 'Group ' + jid.split('@')[0]) : 'DM',
  };
  try {
    await command.run(ctx);
    activity.recordActivity({ ...actBase, ok: true });
  } catch (e) {
    activity.recordActivity({ ...actBase, ok: false, error: String(e.message || e).slice(0, 200) });
    activity.recordError('command ' + cmd, e);
    console.error(`[${cmd}]`, e);
    await reply(box('ERROR', ['❌ কিছু একটা সমস্যা হলো King।', '💡 একটু পরে আবার try করো।'], '⚠️')).catch(() => {});
  }
}

async function handleParticipants(sock, update) {
  const { id: jid, participants, action } = update;
  if (!jid.endsWith('@g.us')) return;
  invalidateMeta(jid);
  const g = store.getGroup(jid);
  let groupName = 'the group', memberCount = '';
  try { const meta = await groupMeta(sock, jid); groupName = meta.subject; memberCount = String(meta.participants?.length || ''); } catch {}
  // Premium English default text is preset, but welcome/goodbye are
  // ONLY sent where an admin turned them ON (g.welcome.on/g.goodbye.on).
  const fill = (text, uid) => String(text || '')
    .replace(/@user/g, '@' + num(uid))
    .replace(/\{group\}/g, groupName)
    .replace(/\{(count|members)\}/g, memberCount);
  if (g.autoadmin && !g.autoadminApplied) {
    for (const k of ['antilink', 'antispam', 'antistatus', 'antibot', 'antimention']) g[k] = true;
    g.autoadminApplied = true; store.save();
  }
  for (const user of participants) {
    const uid = typeof user === 'string' ? user : (user.id || user.jid || user.phoneNumber || '');
    if (!uid) continue;
    if (action === 'add' && g.antifake && (g.fakeCodes || []).length) {
      const phone = num(user.phoneNumber || uid);
      if ((g.fakeCodes || []).some((c) => phone.startsWith(c))) {
        await sock.groupParticipantsUpdate(jid, [uid], 'remove').catch(() => {});
        await sock.sendMessage(jid, { text: `🚫 @${num(uid)} removed — blocked country code (antifake).`, mentions: [uid] }).catch(() => {});
        continue;
      }
    }
    // Welcome/goodbye ONLY where admin turned them ON. DP mode
    // (.welcome dp on): send member's profile picture with the text as
    // caption; privacy/no-DP/fetch failure falls back to text-only.
    const sendGreeting = async (cfg, uid2) => {
      const text = fill(cfg.text, uid2);
      if (cfg.dp && sock.profilePictureUrl) {
        try {
          const url = await sock.profilePictureUrl(uid2, 'image');
          if (url) {
            await sock.sendMessage(jid, { image: { url }, caption: text, mentions: [uid2] });
            return;
          }
        } catch (e) { console.log('[welcome] DP fetch failed, text fallback:', e.message); }
      }
      await sock.sendMessage(jid, { text, mentions: [uid2] }).catch(() => {});
    };
    if (action === 'add' && g.welcome.on) await sendGreeting(g.welcome, uid);
    if ((action === 'remove' || action === 'leave') && g.goodbye.on) await sendGreeting(g.goodbye, uid);
  }
}

// .antiedit — report edited messages (needs messages.update from pair.js)
async function handleMessageUpdate(sock, updates) {
  try {
    // v2.2.6: retry-decrypted content can arrive via messages.update
    // (update.message) instead of a fresh upsert. Cache media from it
    // FIRST, regardless of antiedit setting — this is a .vv path.
    for (const u of updates || []) {
      const msg = u.update?.message;
      if (msg && u.key?.id && !isSkippableJid(u.key.remoteJid)) {
        console.log(`[msg] type=update jid=${jidType(u.key.remoteJid)} fromMe=${!!u.key.fromMe} id=${u.key.id} keys=${Object.keys(msg).join(',')}`);
        cacheOnlyMessage(sock, { key: u.key, message: msg, pushName: u.pushName });
      }
    }
    const botNum = (sock.user?.id || '').split('@')[0].split(':')[0];
    if (!store.getSetting('antiedit:' + botNum, false)) return;
    for (const u of updates || []) {
      const key = u.key || {};
      const jid = key.remoteJid;
      if (!jid || jid === 'status@broadcast' || key.fromMe) continue;
      const edited = u.update?.message?.protocolMessage?.editedMessage ||
        u.update?.message?.editedMessage?.message;
      if (!edited) continue;
      const newText = edited.conversation || edited.extendedTextMessage?.text || '';
      const old = key.id ? msgCache.get(key.id) : null;
      const oldText = old ? extractText(old) : '';
      if (!newText || newText === oldText) continue;
      const who = key.participant || jid;
      await sock.sendMessage(jid, {
        text: box('MESSAGE EDITED', [`👤 @${num(who)}`, `📝 আগে: ${oldText || '(unknown)'}`, `✏️ এখন: ${newText}`], '✏️'),
        mentions: [who],
      }).catch(() => {});
    }
  } catch (e) { console.error('[antiedit]', e.message); }
}

module.exports = { autoReactSequence, AUTOREACT_EMOJIS, handleMessage, handleParticipants, handleMessageUpdate, startedAt, groupMeta, invalidateMeta, getCachedMessage, getRecentMessage, rememberMessage, getViewOnce, resolveViewOnce, cacheOnlyMessage, ingestMessage, maybeCacheViewOnce, downloadViewOnceBuffer, unwrapMsg, suggestCommands, isSkippableJid, lastMediaByChat, lastViewOnceByChat };
