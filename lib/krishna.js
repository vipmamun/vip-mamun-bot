// v2.2.0 — Krishna XMD-style command pack for VIP MAMUN Bot.
// Every external API below was verified live (curl) on 2026-12-31 or has
// an honest local fallback / Bengali error. No fake success.
// Excluded by policy: .porn, .loli, .lolicon (never added, never in menu).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);
const store = require('./store');
const { box, ok, err, loading, usage } = require('./style');
const { aiText, aiImageBuffer, fetchTimeout } = require('./ai');
const { heavy, image: imageQueue, ai: aiQueue } = require('./queue');
const { downloadMedia, downloadUrl, ytSearch } = require('./downloader');
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const num = (jid) => (jid || '').split('@')[0].split(':')[0];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UA = { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36 VIP-MAMUN-Bot/2.2' };

async function fetchJson(url, ms = 20000, opts = {}) {
  const res = await fetchTimeout(url, { ...opts, headers: { ...UA, ...(opts.headers || {}) } }, ms);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}
async function fetchBuf(url, ms = 30000, maxBytes = 12 * 1024 * 1024) {
  const res = await fetchTimeout(url, { headers: UA }, ms);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const buf = Buffer.from(await res.arrayBuffer());
  if (!buf.length || buf.length > maxBytes) throw new Error('bad size ' + buf.length);
  return buf;
}
function stripHtml(s) {
  return String(s || '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/\s+/g, ' ').trim();
}
// Upload a buffer to catbox.moe (verified live). Returns public URL.
async function catboxUpload(buffer, filename) {
  const form = new FormData();
  form.append('reqtype', 'fileupload');
  form.append('fileToUpload', new Blob([buffer]), filename || 'file.bin');
  const res = await fetchTimeout('https://catbox.moe/user/api.php', { method: 'POST', body: form }, 60000);
  const text = (await res.text()).trim();
  if (!res.ok || !/^https:\/\//.test(text)) throw new Error('catbox: ' + text.slice(0, 80));
  return text;
}
const FONT_CANDIDATES = [
  '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
  '/usr/share/fonts/TTF/DejaVuSans-Bold.ttf',
];
function findFont() { return FONT_CANDIDATES.find((f) => fs.existsSync(f)) || null; }

function register(def, alias, helpers) {
  const { targetOf, commands, quotedMediaBuffer, ffmpegAvailable } = helpers;
  const groupAdmin = { group: true, admin: true };
  const ownerOnly = { owner: true };
  // Wrap: styled Bengali error, never crash the handler.
  const safe = (fn) => async (ctx) => {
    try { await fn(ctx); }
    catch (e) {
      console.error(`[${ctx.cmd}]`, e.message);
      await ctx.reply(err('কিছু একটা সমস্যা হলো King।', 'একটু পরে আবার try করো।')).catch(() => {});
    }
  };
  const D = (name, cat, desc, fn, opts) => def(name, cat, desc, safe(fn), opts);

  // ================= AI =================
  const aiCmd = (name, label) => D(name, 'AI', `${label} AI chat (.${name} <question>)`, async (ctx) => {
    if (!ctx.text) return ctx.reply(box(label.toUpperCase() + ' AI', [`🤖 Question লিখে মারো: *.${name} তুমি কে?*`], '🤖'));
    await ctx.sock.sendPresenceUpdate?.('composing', ctx.jid).catch(() => {});
    try {
      const out = await aiQueue.run(() => aiText(ctx.text, {
        system: `You are VIP MAMUN Bot AI (${label} style). Reply in the same language as the user (Bengali/English/Hindi/Urdu). Helpful, not too long.`,
      }));
      await ctx.reply(out.slice(0, 3500));
    } catch { await ctx.reply(err('AI এখন busy আছে।', 'এক মিনিট পরে আবার try করো।')); }
  });
  aiCmd('groq', 'Groq');
  aiCmd('gemini', 'Gemini');

  // ================= ANIME IMAGES =================
  // Chain: nekos.best -> waifu.pics -> AI-generated anime art (verified).
  async function animeImage(ctx, nekosCat, prompt, caption) {
    await ctx.reply(loading('🌸 Anime image আনছি...'));
    for (const url of [`https://nekos.best/api/v2/${nekosCat}`, `https://api.waifu.pics/sfw/${nekosCat}`]) {
      try {
        const j = await fetchJson(url, 15000);
        const imgUrl = j.results?.[0]?.url || j.url;
        if (!imgUrl) continue;
        const buf = await fetchBuf(imgUrl, 30000);
        return ctx.sock.sendMessage(ctx.jid, { image: buf, caption });
      } catch {}
    }
    const { buffer } = await imageQueue.run(() => aiImageBuffer(prompt));
    return ctx.sock.sendMessage(ctx.jid, { image: buffer, caption: caption + '\n🎨 AI art' });
  }
  const charCmd = (name, prompt, label) => D(name, 'ANIME', `${label} anime image`, async (ctx) => {
    await ctx.reply(loading(`🌸 ${label} image বানাচ্ছি...`));
    try {
      const { buffer } = await imageQueue.run(() => aiImageBuffer(prompt + ', anime art, vibrant, high quality'));
      await ctx.sock.sendMessage(ctx.jid, { image: buffer, caption: `🌸 *${label}*\n👑 VIP MAMUN Bot 💎` });
    } catch { await ctx.reply(err('Image বানাতে পারলাম না এখন।', 'একটু পরে আবার try করো।')); }
  });
  charCmd('itachi', 'Itachi Uchiha from Naruto, sharingan eyes, akatsuki cloak', 'Itachi Uchiha');
  charCmd('itori', 'Yuji Itadori from Jujutsu Kaisen, pink hair, fighting pose', 'Yuji Itadori');
  charCmd('miku', 'Hatsune Miku vocaloid, turquoise twin tails, singing', 'Hatsune Miku');
  charCmd('naruto', 'Naruto Uzumaki, orange jacket, rasengan', 'Naruto Uzumaki');
  charCmd('nezuko', 'Nezuko Kamado from Demon Slayer, pink kimono, bamboo muzzle', 'Nezuko Kamado');
  // .waifu/.neko upgraded from text to image (krishna registers last, wins).
  D('waifu', 'ANIME', 'Random waifu image', (ctx) =>
    animeImage(ctx, 'waifu', 'beautiful anime girl, smiling, colorful hair', '🌸 *Waifu*\n👑 VIP MAMUN Bot 💎'));
  D('neko', 'ANIME', 'Random neko image', (ctx) =>
    animeImage(ctx, 'neko', 'cute anime cat girl, neko ears', '🐱 *Neko* nyaa~\n👑 VIP MAMUN Bot 💎'));
  D('astatus', 'ANIME', 'Anime status image + quote', async (ctx) => {
    const quotes = ['“Hard work is worthless for those that don’t believe in themselves.” — Naruto',
      '“If you don’t take risks, you can’t create a future!” — Luffy',
      '“A lesson without pain is meaningless.” — Edward Elric',
      '“People’s lives don’t end when they die. It ends when they lose faith.” — Itachi'];
    await animeImage(ctx, 'waifu', 'anime girl under moon and stars, sad beautiful, status wallpaper vertical',
      `🌸 *Anime Status*\n${pick(quotes)}\n👑 VIP MAMUN Bot 💎`);
  });
  D('couplepp', 'ANIME', 'Matching anime couple DPs', async (ctx) => {
    await ctx.reply(loading('💑 Couple DP বানাচ্ছি...'));
    try {
      const seed = Math.floor(Math.random() * 1e6);
      const [a, b] = await imageQueue.run(async () => Promise.all([
        aiImageBuffer(`anime couple matching profile picture part 1, boy looking right, cute, seed style ${seed}`),
        aiImageBuffer(`anime couple matching profile picture part 2, girl looking left, cute, seed style ${seed}`),
      ]));
      await ctx.sock.sendMessage(ctx.jid, { image: a.buffer, caption: '💑 Couple DP 1/2 👑 VIP MAMUN Bot' });
      await ctx.sock.sendMessage(ctx.jid, { image: b.buffer, caption: '💑 Couple DP 2/2 👑 VIP MAMUN Bot' });
    } catch { await ctx.reply(err('Couple DP বানাতে পারলাম না এখন।')); }
  });

  // ================= ANTI SUITE =================
  const ANTI_KEYS = ['antilink', 'antispam', 'antisticker', 'antistatus', 'antivoice', 'antimedia',
    'antibadword', 'antibot', 'antiemoji', 'antimention', 'antifake'];
  D('antiall', 'ANTI', 'All protections on/off (.antiall on/off)', async (ctx) => {
    const v = (ctx.args[0] || '').toLowerCase();
    if (!['on', 'off'].includes(v)) return ctx.reply(usage('.antiall on/off'));
    const g = store.getGroup(ctx.jid);
    for (const k of ANTI_KEYS) g[k] = v === 'on';
    store.save();
    await ctx.reply(box('ANTI ALL', [`🛡️ সব protection *${v.toUpperCase()}* করা হলো।`,
      `📦 ${ANTI_KEYS.map((k) => '.' + k).join(' ')}`], '🛡️'));
  }, groupAdmin);
  // Generic anti toggle with mode: .antibot on/off/delete/warn/kick
  const antiToggle = (name, key, label) => D(name, 'ANTI', `${label} (.${name} on/off/delete/warn/kick)`, async (ctx) => {
    const v = (ctx.args[0] || '').toLowerCase();
    const g = store.getGroup(ctx.jid);
    if (!g.antiModes) g.antiModes = {};
    if (['delete', 'warn', 'kick'].includes(v)) {
      g[key] = true; g.antiModes[key] = v; store.save();
      return ctx.reply(box(label.toUpperCase(), [`🛡️ *ON* — action: *${v.toUpperCase()}*`], '🛡️'));
    }
    if (!['on', 'off'].includes(v))
      return ctx.reply(box(label.toUpperCase(), [`🛡️ এখন: *${g[key] ? 'ON' : 'OFF'}* (action: ${g.antiModes[key] || 'default'})`,
        `📌 *.${name} on/off/delete/warn/kick*`], '🛡️'));
    g[key] = v === 'on'; store.save();
    await ctx.reply(box(label.toUpperCase(), [`🛡️ *${v.toUpperCase()}* করা হলো।`], '🛡️'));
  }, groupAdmin);
  antiToggle('antibot', 'antibot', 'Anti-bot');
  antiToggle('antiemoji', 'antiemoji', 'Anti-emoji flood');
  antiToggle('antimention', 'antimention', 'Anti mass-mention');
  D('antiword', 'ANTI', 'Anti bad-word (.antiword on/off/add <word>/list)', async (ctx) => {
    const g = store.getGroup(ctx.jid);
    const sub = (ctx.args[0] || '').toLowerCase();
    if (sub === 'on' || sub === 'off') { g.antibadword = sub === 'on'; store.save(); return ctx.reply(box('ANTI WORD', [`🤬 *${sub.toUpperCase()}*`], '🛡️')); }
    if (sub === 'add') { const w = ctx.args.slice(1).join(' ').toLowerCase(); if (!w) return ctx.reply(usage('.antiword add <word>')); g.badwords.push(w); g.antibadword = true; store.save(); return ctx.reply(box('ANTI WORD', [`✅ Word added. Total: ${g.badwords.length}`], '🛡️')); }
    if (sub === 'list') return ctx.reply(box('ANTI WORD', [`🤬 Words (${g.badwords.length}): ${g.badwords.join(', ') || 'none'}`], '🛡️'));
    await ctx.reply(usage('.antiword on/off | add <word> | list'));
  }, groupAdmin);
  D('antifake', 'ANTI', 'Block joiners by country code (.antifake on/off/add 92/list)', async (ctx) => {
    const g = store.getGroup(ctx.jid);
    if (!g.fakeCodes) g.fakeCodes = [];
    const sub = (ctx.args[0] || '').toLowerCase();
    if (sub === 'on' || sub === 'off') { g.antifake = sub === 'on'; store.save(); return ctx.reply(box('ANTI FAKE', [`🛡️ *${sub.toUpperCase()}*`, `🚫 Blocked codes: ${g.fakeCodes.map((c) => '+' + c).join(', ') || 'none — .antifake add 92 দিয়ে যোগ করো'}`], '🛡️')); }
    if (sub === 'add' || sub === 'remove') {
      const code = (ctx.args[1] || '').replace(/\D/g, '');
      if (!code) return ctx.reply(usage(`.antifake ${sub} <country code>`, '.antifake add 92'));
      if (sub === 'add' && !g.fakeCodes.includes(code)) g.fakeCodes.push(code);
      if (sub === 'remove') g.fakeCodes = g.fakeCodes.filter((c) => c !== code);
      if (sub === 'add') g.antifake = true;
      store.save();
      return ctx.reply(box('ANTI FAKE', [`🚫 Blocked codes: ${g.fakeCodes.map((c) => '+' + c).join(', ') || 'none'}`], '🛡️'));
    }
    if (sub === 'list') return ctx.reply(box('ANTI FAKE', [`🛡️ ${g.antifake ? 'ON' : 'OFF'}`, `🚫 Codes: ${g.fakeCodes.map((c) => '+' + c).join(', ') || 'none'}`], '🛡️'));
    await ctx.reply(usage('.antifake on/off/add <code>/remove <code>/list'));
  }, groupAdmin);
  D('autoadmin', 'ANTI', 'Auto-protection when bot is admin (.autoadmin on/off)', async (ctx) => {
    const v = (ctx.args[0] || '').toLowerCase();
    const g = store.getGroup(ctx.jid);
    if (!['on', 'off'].includes(v)) return ctx.reply(box('AUTO ADMIN', [`🛡️ এখন: *${g.autoadmin ? 'ON' : 'OFF'}*`, '📌 *.autoadmin on/off*'], '🛡️'));
    g.autoadmin = v === 'on';
    if (v === 'on') {
      for (const k of ['antilink', 'antispam', 'antistatus', 'antibot', 'antimention']) g[k] = true;
      g.autoadminApplied = true;
    }
    store.save();
    await ctx.reply(box('AUTO ADMIN', [`🛡️ *${v.toUpperCase()}*${v === 'on' ? ' — main protections ON করা হলো। Bot-কে admin রাখো।' : ''}`], '🛡️'));
  }, groupAdmin);
  D('panic', 'ANTI', 'Emergency lockdown (.panic on/off)', async (ctx) => {
    const v = (ctx.args[0] || '').toLowerCase();
    if (!['on', 'off'].includes(v)) return ctx.reply(usage('.panic on/off'));
    const g = store.getGroup(ctx.jid);
    if (v === 'on') {
      for (const k of ANTI_KEYS) g[k] = true;
      store.save();
      await ctx.sock.groupSettingUpdate(ctx.jid, 'announcement').catch(() => {});
      return ctx.reply(box('PANIC LOCKDOWN', ['🚨 Group *CLOSED* — শুধু admin message করতে পারবে।', '🛡️ সব protection *ON*।', '💡 খুলতে: *.panic off*'], '🚨'));
    }
    store.save();
    await ctx.sock.groupSettingUpdate(ctx.jid, 'not_announcement').catch(() => {});
    await ctx.reply(box('PANIC OFF', ['🔓 Group আবার *OPEN*। Protection আগের মতোই আছে, বন্ধ করতে *.antiall off*'], '🔓'));
  }, groupAdmin);
  D('protection', 'ANTI', 'Show all protection settings', async (ctx) => {
    const g = store.getGroup(ctx.jid);
    const modes = g.antiModes || {};
    const rows = ANTI_KEYS.concat(['antidelete']).map((k) =>
      `${g[k] ? '✅' : '❌'} .${k}${modes[k] ? ' (' + modes[k] + ')' : ''}`);
    await ctx.reply(box('GROUP PROTECTION', [...rows, `⚠️ Warn limit: *${g.warnLimit || 3}*`, `🛡️ Autoadmin: *${g.autoadmin ? 'ON' : 'OFF'}*`], '🛡️'));
  }, { group: true });
  D('rules', 'ANTI', 'Show group rules', async (ctx) => {
    const g = store.getGroup(ctx.jid);
    await ctx.reply(box('GROUP RULES', [g.rules || '📜 এখনো rules set করা হয়নি। Admin: *.setrules <text>*'], '📜'));
  }, { group: true });
  D('setrules', 'ANTI', 'Set group rules (.setrules <text>)', async (ctx) => {
    if (!ctx.text) return ctx.reply(usage('.setrules <text>'));
    store.getGroup(ctx.jid).rules = ctx.text; store.save();
    await ctx.reply(ok('RULES SET', ['📜 Group rules save হলো। দেখতে: *.rules*']));
  }, groupAdmin);
  D('setwarn', 'ANTI', 'Warn limit before kick (.setwarn 2-10)', async (ctx) => {
    const n = parseInt(ctx.args[0], 10);
    if (!(n >= 2 && n <= 10)) return ctx.reply(usage('.setwarn <2-10>', '.setwarn 5'));
    store.getGroup(ctx.jid).warnLimit = n; store.save();
    await ctx.reply(box('WARN LIMIT', [`⚠️ এখন *${n}* warn = kick।`], '⚠️'));
  }, groupAdmin);

  // ================= CONVERTER: media -> URL =================
  D('url', 'CONVERTER', 'Upload quoted media to URL (.url reply to media)', async (ctx) => {
    const q = ctx.quoted;
    const media = q?.imageMessage || q?.videoMessage || q?.audioMessage || q?.documentMessage || q?.stickerMessage;
    if (!media) {
      if (ctx.text) { // keep old encode/decode behaviour for plain text
        try { return ctx.reply(box('URL', [`🔗 ${ctx.text.includes('%') ? decodeURIComponent(ctx.text) : encodeURIComponent(ctx.text)}`], '🔄')); }
        catch { return ctx.reply(err('Invalid URL text.')); }
      }
      return ctx.reply(usage('Media-তে reply দিয়ে *.url* মারো', 'photo-তে reply .url'));
    }
    await ctx.reply(loading('☁️ Upload হচ্ছে...'));
    const buf = await quotedMediaBuffer(ctx);
    if (!buf?.length) return ctx.reply(err('Media টা পড়তে পারলাম না।'));
    const ext = q.imageMessage ? 'jpg' : q.videoMessage ? 'mp4' : q.audioMessage ? 'mp3' : q.stickerMessage ? 'webp' : 'bin';
    const link = await catboxUpload(buf, `vip-mamun.${ext}`);
    await ctx.reply(box('MEDIA URL', [`🔗 ${link}`, `📦 ${(buf.length / 1048576).toFixed(2)} MB`], '☁️'));
  });

  // ================= DEVOTION =================
  const GITA_QUOTES = [
    '“You have the right to work, but never to the fruit of work.” — Bhagavad Gita 2.47',
    '“The soul is neither born, nor does it ever die.” — Bhagavad Gita 2.20',
    '“Man is made by his belief. As he believes, so he is.” — Bhagavad Gita 17.3',
    '“When meditation is mastered, the mind is unwavering like a lamp in a windless place.” — Bhagavad Gita 6.19',
    '“There is nothing lost or wasted in this life.” — Bhagavad Gita 2.40',
    '“The mind is restless, but it can be controlled by practice and detachment.” — Bhagavad Gita 6.35',
    '“Perform your duty without attachment to results.” — Bhagavad Gita 3.19',
    '“Change is the law of the universe. What you think of as death is indeed life.” — Bhagavad Gita',
  ];
  const KRISHNA_QUOTES = [
    '“Whenever dharma declines, I manifest Myself.” — Lord Krishna',
    '“Do everything you have to do, but not with greed, ego or envy — with love and compassion.” — Lord Krishna',
    '“A person can rise through the efforts of his own mind, or draw himself down.” — Lord Krishna',
    '“The key to happiness is the reduction of desires.” — Lord Krishna',
    '“Whatever happened, happened for the good. Whatever is happening, is happening for the good.” — Lord Krishna',
    '“You came empty-handed, and you will leave empty-handed.” — Lord Krishna',
  ];
  const RAMAYANA_QUOTES = [
    '“Truth is the highest virtue; there is nothing higher than truth.” — Ramayana',
    '“A person should not be too honest; straight trees are cut first.” — Ramayana',
    '“Even a small act of kindness is never wasted.” — Ramayana',
    '“Dharma protects those who protect dharma.” — Ramayana',
    '“Patience and devotion conquer every hardship.” — Ramayana',
    '“One who controls anger controls the world.” — Ramayana',
  ];
  const GITA_CHAPTERS = [
    'Arjuna Vishada Yoga — Arjuna’s sorrow and confusion on the battlefield.',
    'Sankhya Yoga — The immortal soul and the path of knowledge.',
    'Karma Yoga — Selfless action without attachment.',
    'Jnana Karma Sanyasa Yoga — Knowledge and renunciation of action.',
    'Karma Sanyasa Yoga — Renunciation and the path of action.',
    'Dhyana Yoga — Meditation and control of the mind.',
    'Jnana Vijnana Yoga — Knowledge and realization of the Divine.',
    'Akshara Brahma Yoga — The imperishable Absolute.',
    'Raja Vidya Yoga — The royal knowledge and royal secret.',
    'Vibhuti Yoga — The divine manifestations of Krishna.',
    'Vishvarupa Darshana Yoga — The cosmic form of Krishna.',
    'Bhakti Yoga — The path of devotion.',
    'Kshetra Kshetrajna Yoga — The field and the knower of the field.',
    'Gunatraya Vibhaga Yoga — The three gunas of nature.',
    'Purushottama Yoga — The supreme person.',
    'Daivasura Sampad Yoga — Divine and demonic qualities.',
    'Shraddhatraya Vibhaga Yoga — The three types of faith.',
    'Moksha Sanyasa Yoga — Liberation through renunciation.',
  ];
  D('gitaquotes', 'DEVOTION', 'Random Gita quote', async (ctx) =>
    ctx.reply(box('BHAGAVAD GITA', [`🕉️ ${pick(GITA_QUOTES)}`], '🙏')));
  D('krishnaquotes', 'DEVOTION', 'Random Krishna quote', async (ctx) =>
    ctx.reply(box('LORD KRISHNA', [`🦚 ${pick(KRISHNA_QUOTES)}`], '🙏')));
  D('ramayanaquotes', 'DEVOTION', 'Random Ramayana quote', async (ctx) =>
    ctx.reply(box('RAMAYANA', [`🏹 ${pick(RAMAYANA_QUOTES)}`], '🙏')));
  D('gitachapter', 'DEVOTION', 'Gita chapter summary (.gitachapter 2)', async (ctx) => {
    const n = parseInt(ctx.args[0], 10);
    if (!(n >= 1 && n <= 18)) return ctx.reply(usage('.gitachapter <1-18>', '.gitachapter 2'));
    await ctx.reply(box(`GITA CHAPTER ${n}`, [`🕉️ ${GITA_CHAPTERS[n - 1]}`], '🙏'));
  });
  D('gitaverse', 'DEVOTION', 'Gita verse (.gitaverse 2 47)', async (ctx) => {
    const ch = parseInt(ctx.args[0], 10) || 2;
    const vs = parseInt(ctx.args[1], 10) || 47;
    try {
      const j = await fetchJson(`https://vedicscriptures.github.io/slok/${ch}/${vs}/`, 20000);
      const eng = j.siva?.et || j.purohit?.et || j.gambir?.et || '';
      await ctx.reply(box(`GITA ${ch}.${vs}`, [`🕉️ ${String(j.slok || '').trim()}`, ...(eng ? ['', `📖 ${eng}`] : [])], '🙏'));
    } catch { await ctx.reply(err(`Gita ${ch}.${vs} verse পেলাম না।`, 'Chapter 1-18, সঠিক verse number দাও।')); }
  });
  D('bibleverse', 'DEVOTION', 'Bible verse (.bibleverse john 3:16)', async (ctx) => {
    const ref = ctx.text || 'john 3:16';
    try {
      const j = await fetchJson(`https://bible-api.com/${encodeURIComponent(ref)}`, 20000);
      await ctx.reply(box('BIBLE', [`✝️ *${j.reference}*`, `📖 ${String(j.text || '').trim()}`], '🙏'));
    } catch { await ctx.reply(err('Verse পেলাম না।', 'Example: .bibleverse psalm 23:1')); }
  });
  D('quranverse', 'DEVOTION', 'Quran verse (.quranverse 2:255)', async (ctx) => {
    const ref = (ctx.args[0] || '2:255').trim();
    try {
      const j = await fetchJson(`https://api.alquran.cloud/v1/ayah/${encodeURIComponent(ref)}/en.asad`, 20000);
      const d = j.data;
      await ctx.reply(box('QURAN', [`☪️ *Surah ${d.surah.englishName} ${d.surah.number}:${d.numberInSurah}*`, `📖 ${d.text}`], '🙏'));
    } catch { await ctx.reply(err('Verse পেলাম না।', 'Example: .quranverse 2:255')); }
  });
  D('quranchapter', 'DEVOTION', 'Quran surah (.quranchapter 1)', async (ctx) => {
    const n = parseInt(ctx.args[0], 10) || 1;
    if (!(n >= 1 && n <= 114)) return ctx.reply(usage('.quranchapter <1-114>'));
    try {
      const j = await fetchJson(`https://api.alquran.cloud/v1/surah/${n}/en.asad`, 30000);
      const d = j.data;
      const ayahs = d.ayahs.slice(0, 10).map((a) => `${a.numberInSurah}. ${a.text}`).join('\n');
      await ctx.reply(box(`SURAH ${d.englishName.toUpperCase()}`, [
        `☪️ *${d.englishName}* (${d.englishNameTranslation}) — ${d.numberOfAyahs} ayahs, ${d.revelationType}`,
        '', ayahs.slice(0, 2800),
        ...(d.numberOfAyahs > 10 ? ['', `…আরো ${d.numberOfAyahs - 10} ayahs। পুরোটা: .quranverse ${n}:11 থেকে`] : []),
      ], '🙏'));
    } catch { await ctx.reply(err('Surah আনতে পারলাম না এখন।')); }
  });

  // ================= DOWNLOADER (real, yt-dlp) =================
  const urlDl = (name, label, searchUrl) => D(name, 'DOWNLOADER', `${label} download (.${name} <link>)`, async (ctx) => {
    const url = (ctx.args.find((a) => /^https?:\/\//i.test(a)) || '').trim();
    if (!url) return ctx.reply(box(label.toUpperCase(), [`📌 *.${name} <${label} link>*`, `🔎 ${searchUrl}`], '📥'));
    await heavy.run(() => downloadUrl(ctx, url, label));
  });
  urlDl('fb', 'Facebook', 'https://www.facebook.com/search/videos');
  urlDl('insta', 'Instagram', 'https://www.instagram.com/explore/');
  urlDl('tiktok', 'TikTok', 'https://www.tiktok.com/search');
  urlDl('twitter', 'Twitter/X', 'https://x.com/search');
  D('sendaudio', 'DOWNLOADER', 'Audio from URL (.sendaudio <link>)', async (ctx) => {
    const url = (ctx.args.find((a) => /^https?:\/\//i.test(a)) || '').trim();
    if (!url) return ctx.reply(usage('.sendaudio <link>'));
    await heavy.run(() => downloadUrl(ctx, url, 'Audio', 'audio'));
  });
  D('sendvideo', 'DOWNLOADER', 'Video from URL (.sendvideo <link>)', async (ctx) => {
    const url = (ctx.args.find((a) => /^https?:\/\//i.test(a)) || '').trim();
    if (!url) return ctx.reply(usage('.sendvideo <link>'));
    await heavy.run(() => downloadUrl(ctx, url, 'Video', 'video'));
  });
  D('gitclone', 'DOWNLOADER', 'GitHub repo zip (.gitclone <repo link>)', async (ctx) => {
    const m = (ctx.text || '').match(/github\.com\/([\w.-]+)\/([\w.-]+)/i);
    if (!m) return ctx.reply(usage('.gitclone https://github.com/user/repo'));
    const [, user, repoRaw] = m;
    const repo = repoRaw.replace(/\.git$/i, '');
    await ctx.reply(loading(`🐙 ${user}/${repo} zip আনছি...`));
    for (const branch of ['main', 'master']) {
      try {
        const buf = await fetchBuf(`https://codeload.github.com/${user}/${repo}/zip/refs/heads/${branch}`, 90000, 55 * 1024 * 1024);
        return ctx.sock.sendMessage(ctx.jid, {
          document: buf, mimetype: 'application/zip', fileName: `${repo}-${branch}.zip`,
          caption: `🐙 *${user}/${repo}* (${branch})\n📦 ${(buf.length / 1048576).toFixed(1)} MB\n👑 VIP MAMUN Bot 💎`,
        });
      } catch {}
    }
    await ctx.reply(box('GIT CLONE', ['❌ Zip আনতে পারলাম না (repo private/বড় হতে পারে)।',
      `🔗 https://github.com/${user}/${repo}/archive/refs/heads/main.zip`], '🐙'));
  });
  D('apk', 'DOWNLOADER', 'APK search (.apk <app name>)', async (ctx) => {
    if (!ctx.text) return ctx.reply(usage('.apk <app name>', '.apk whatsapp'));
    const q = encodeURIComponent(ctx.text);
    await ctx.reply(box('APK SEARCH', [`📱 *${ctx.text}*`,
      `🔗 APKMirror: https://www.apkmirror.com/?post_type=app_release&searchtype=apk&s=${q}`,
      `🔗 APKPure: https://apkpure.com/search?q=${q}`,
      '💡 Direct APK file bot পাঠায় না (safety) — trusted site থেকে download করো।'], '📱'));
  });
  D('spotifysearch', 'SEARCH', 'Spotify/iTunes song search (.spotifysearch <song>)', async (ctx) => {
    if (!ctx.text) return ctx.reply(usage('.spotifysearch <song name>'));
    try {
      const j = await fetchJson(`https://itunes.apple.com/search?term=${encodeURIComponent(ctx.text)}&entity=song&limit=5`, 20000);
      if (!j.results?.length) throw new Error('none');
      const rows = j.results.map((r, i) => `${i + 1}. 🎵 *${r.trackName}* — ${r.artistName}`);
      await ctx.reply(box('SONG SEARCH', [...rows, '', `💡 Download: *.song ${j.results[0].artistName} ${j.results[0].trackName}*`], '🎵'));
    } catch { await ctx.reply(err('Song search fail হলো।')); }
  });
  D('spotify', 'DOWNLOADER', 'Song by name/Spotify search (.spotify <song>)', async (ctx) => {
    if (!ctx.text) return ctx.reply(usage('.spotify <song name>'));
    let query = ctx.text;
    if (!/^https?:/i.test(query)) {
      try {
        const j = await fetchJson(`https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=song&limit=1`, 15000);
        const r = j.results?.[0];
        if (r) query = `${r.artistName} ${r.trackName}`;
      } catch {}
    } else {
      return ctx.reply(box('SPOTIFY', ['🎵 Spotify link থেকে direct download হয় না (DRM)।',
        '💡 Song-এর নাম লিখো: *.spotify Husn Anuv Jain*'], '🎵'));
    }
    await heavy.run(() => downloadMedia({ ...ctx, text: query }, 'audio'));
  });
  D('pinsearch', 'DOWNLOADER', 'Pinterest-style image search (.pinsearch <keyword>)', async (ctx) => {
    if (!ctx.text) return ctx.reply(usage('.pinsearch <keyword>'));
    await ctx.reply(loading('📌 Image খুঁজছি...'));
    const sent = await sendSearchedImages(ctx, ctx.text, 3, '📌');
    if (!sent) await ctx.reply(box('PINSEARCH', ['❌ Image পেলাম না এখন।',
      `🔎 https://www.pinterest.com/search/pins/?q=${encodeURIComponent(ctx.text)}`], '📌'));
  });
  D('edit', 'DOWNLOADER', 'Anime edit image (.edit eren/gojo/...)', async (ctx) => {
    const who = ctx.text || pick(['eren yeager', 'gojo satoru', 'itachi uchiha', 'levi ackerman']);
    await ctx.reply(loading(`🎬 ${who} edit বানাচ্ছি...`));
    try {
      const { buffer } = await imageQueue.run(() => aiImageBuffer(`${who}, dark anime edit style, dramatic lighting, glowing eyes, ultra detailed`));
      await ctx.sock.sendMessage(ctx.jid, { image: buffer, caption: `🎬 *${who}* edit\n👑 VIP MAMUN Bot 💎` });
    } catch { await ctx.reply(err('Edit বানাতে পারলাম না এখন।')); }
  });

  // ================= EPHOTO (local ffmpeg text effects) =================
  // Presets rendered locally with drawtext — no external API, always works
  // (needs a font: Dockerfile installs fonts-dejavu-core).
  const EPHOTO = {
    '1917style':      { bg: '0x1a1408', fg: '0xd4af37', shadow: 'black', extra: 'eq=saturation=0.6:contrast=1.1' },
    advancedglow:     { bg: 'black', fg: 'white', shadow: 'cyan', glow: 3 },
    amongustext:      { bg: '0x0b0e2a', fg: '0xff4655', shadow: 'white' },
    blackpinklogo:    { bg: 'black', fg: '0xff6ec7', shadow: 'white', glow: 2 },
    blackpinkstyle:   { bg: '0x14060f', fg: '0xff8fd8', shadow: '0xff2e9a', glow: 2 },
    cartoonstyle:     { bg: '0x87ceeb', fg: '0xffeb3b', shadow: 'black' },
    deletingtext:     { bg: '0x101010', fg: '0xff3b30', shadow: 'white' },
    effectclouds:     { bg: '0x6ec6ff', fg: 'white', shadow: '0x1565c0', glow: 2 },
    flag3dtext:       { bg: '0x0d2b12', fg: '0xff9933', shadow: '0x138808' },
    flagtext:         { bg: '0x111111', fg: '0xff9933', shadow: '0x138808' },
    freecreate:       { bg: '0x1b1b2f', fg: '0xe94560', shadow: '0x0f3460', glow: 2 },
    galaxystyle:      { bg: '0x05001a', fg: '0xb388ff', shadow: '0x651fff', glow: 3, stars: true },
    galaxywallpaper:  { bg: '0x020024', fg: 'white', shadow: '0x7c4dff', glow: 2, stars: true, tall: true },
    glitchtext:       { bg: 'black', fg: 'white', shadow: 'red', glitch: true },
    glowingtext:      { bg: 'black', fg: '0x00e5ff', shadow: '0x00e5ff', glow: 3 },
    gradienttext:     { bg: '0x12002f', fg: '0xffd54f', shadow: '0xff4081', glow: 2 },
    lighteffects:     { bg: 'black', fg: '0xfff59d', shadow: '0xffb300', glow: 3 },
    logomaker:        { bg: '0x0a0a0a', fg: '0xffd700', shadow: '0x8d6e00', glow: 1 },
    luxurygold:       { bg: '0x0d0d0d', fg: '0xf5c542', shadow: '0x7a5c00', glow: 2 },
    makingneon:       { bg: 'black', fg: '0xff2eec', shadow: '0xff2eec', glow: 3 },
    multicoloredneon: { bg: 'black', fg: '0x00ffcc', shadow: '0xff00aa', glow: 3 },
    neonglitch:       { bg: 'black', fg: '0x00e5ff', shadow: '0xff00aa', glow: 2, glitch: true },
    papercutstyle:    { bg: '0xf5e6c8', fg: '0x5d4037', shadow: '0xbcaaa4' },
    pixelglitch:      { bg: '0x0f0f1a', fg: '0x76ff03', shadow: '0xd500f9', pixel: true },
    rainytext:        { bg: '0x263238', fg: '0xb0bec5', shadow: '0x37474f', glow: 1 },
    royaltext:        { bg: '0x1a0033', fg: '0xffd700', shadow: '0x6a1b9a', glow: 2 },
    sandsummer:       { bg: '0xf2d492', fg: '0x8d5a00', shadow: 'white' },
    summerbeach:      { bg: '0x4fc3f7', fg: '0xfff176', shadow: '0x0277bd', glow: 1 },
    typographytext:   { bg: 'white', fg: 'black', shadow: '0x9e9e9e' },
    underwatertext:   { bg: '0x01579b', fg: '0xb3e5fc', shadow: '0x29b6f6', glow: 2 },
    watercolortext:   { bg: '0xfce4ec', fg: '0x6a1b9a', shadow: '0xf48fb1', glow: 1 },
    writetext:        { bg: '0xfff8e1', fg: '0x3e2723', shadow: '0xd7ccc8' },
  };
  async function renderEphoto(styleName, text) {
    const p = EPHOTO[styleName];
    const font = findFont();
    if (!font) throw new Error('no font on server');
    const W = 1024, H = p.tall ? 1024 : 512;
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'vip-ephoto-'));
    try {
      const txtFile = path.join(dir, 'text.txt');
      await fs.promises.writeFile(txtFile, text.slice(0, 40));
      const size = text.length > 18 ? 64 : text.length > 10 ? 88 : 120;
      const dt = (color, x, y, alpha) =>
        `drawtext=fontfile=${font}:textfile=${txtFile}:fontcolor=${color}${alpha ? '@' + alpha : ''}:fontsize=${size}:x=(w-text_w)/2${x ? (x > 0 ? '+' + x : x) : ''}:y=(h-text_h)/2${y ? (y > 0 ? '+' + y : y) : ''}`;
      const layers = [];
      if (p.glow) for (let i = p.glow; i >= 1; i--) layers.push(dt(p.shadow, 0, 0, 0.35));
      layers.push(`drawtext=fontfile=${font}:textfile=${txtFile}:fontcolor=${p.fg}:fontsize=${size}:x=(w-text_w)/2:y=(h-text_h)/2:shadowcolor=${p.shadow}:shadowx=4:shadowy=4`);
      let vf = layers.join(',');
      if (p.extra) vf += ',' + p.extra;
      if (p.glitch) vf += ',rgbashift=rh=6:bh=-6';
      if (p.pixel) vf += ',scale=256:128:flags=neighbor,scale=1024:512:flags=neighbor';
      const out = path.join(dir, 'out.png');
      const inputs = ['-f', 'lavfi', '-i', `color=c=${p.bg}:s=${W}x${H}`];
      if (p.stars) {
        // sprinkle stars: noise threshold blended under the text
        await execFileAsync('ffmpeg', ['-y', ...inputs,
          '-filter_complex', `[0]noise=alls=60:allf=t,eq=brightness=-0.35:contrast=2.2[bg];[bg]${vf}[v]`,
          '-map', '[v]', '-frames:v', '1', out], { timeout: 60000 });
      } else {
        await execFileAsync('ffmpeg', ['-y', ...inputs, '-vf', vf, '-frames:v', '1', out], { timeout: 60000 });
      }
      return await fs.promises.readFile(out);
    } finally { await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {}); }
  }
  D('ephoto', 'EPHOTO', 'List text-effect styles (.ephoto)', async (ctx) => {
    const names = Object.keys(EPHOTO);
    const rows = [];
    for (let i = 0; i < names.length; i += 2)
      rows.push(`✨ .${names[i]}${names[i + 1] ? '  •  .' + names[i + 1] : ''}`);
    await ctx.reply(box(`EPHOTO • ${names.length} STYLES`, [...rows, '', '💡 Example: *.luxurygold VIP MAMUN*'], '✨'));
  });
  for (const styleName of Object.keys(EPHOTO)) {
    D(styleName, 'EPHOTO', `"${styleName}" text effect (.${styleName} <text>)`, async (ctx) => {
      if (!ctx.text) return ctx.reply(usage(`.${styleName} <text>`, `.${styleName} VIP MAMUN`));
      await ctx.reply(loading(`✨ ${styleName} style বানাচ্ছি...`));
      try {
        const buf = await imageQueue.run(() => renderEphoto(styleName, ctx.text));
        await ctx.sock.sendMessage(ctx.jid, { image: buf, caption: `✨ *${ctx.text}*\n🎨 ${styleName} • 👑 VIP MAMUN Bot 💎` });
      } catch (e) {
        console.error('[ephoto]', e.message);
        await ctx.reply(err('Text effect বানাতে পারলাম না।', 'Server-এ font/ffmpeg issue হতে পারে, পরে try করো।'));
      }
    });
  }

  // ================= GAMES (extra, honest text versions) =================
  D('gamemenu', 'GAMES', 'All games list', async (ctx) => {
    const games = [...commands.values()].filter((c) => !c.aliasOf && c.cat === 'GAMES').map((c) => c.name).sort();
    const rows = [];
    for (let i = 0; i < games.length; i += 2)
      rows.push(`🎮 .${games[i]}${games[i + 1] ? '  •  .' + games[i + 1] : ''}`);
    await ctx.reply(box(`GAMES • ${games.length}`, rows, '🎮'));
  });
  D('flappy', 'GAMES', 'Flappy text game (.flappy tap)', async (ctx) => {
    const score = Math.floor(Math.pow(Math.random(), 1.6) * 30);
    await ctx.reply(box('FLAPPY BIRD', ['🐤💨 🟩   🟩   🟩', `🏆 Score: *${score}* pipe পার হলে!`,
      score >= 20 ? '🔥 Pro player!' : score >= 10 ? '✨ ভালো খেলেছো!' : '😅 আবার try করো: *.flappy*'], '🐤'));
  });
  const mineGames = new Map();
  D('minesweeper', 'GAMES', 'Minesweeper (.minesweeper <1-25>)', async (ctx) => {
    let g = mineGames.get(ctx.jid);
    if (!g) { g = { bombs: new Set(), open: new Set() };
      while (g.bombs.size < 5) g.bombs.add(Math.floor(Math.random() * 25));
      mineGames.set(ctx.jid, g); }
    const pos = parseInt(ctx.args[0], 10) - 1;
    const draw = () => { let s = ''; for (let y = 0; y < 5; y++) { for (let x = 0; x < 5; x++) {
      const i = y * 5 + x; s += g.open.has(i) ? '🟩' : '⬜'; } s += '\n'; } return s; };
    if (!(pos >= 0 && pos < 25)) return ctx.reply(box('MINESWEEPER', [draw(), '💣 5টা bomb লুকানো। খুলো: *.minesweeper <1-25>*'], '💣'));
    if (g.bombs.has(pos)) { mineGames.delete(ctx.jid);
      return ctx.reply(box('MINESWEEPER', ['💥 *BOOM!* Bomb-এ পা দিলে!', `🟩 খুলেছিলে: ${g.open.size}টা`, 'আবার: *.minesweeper*'], '💣')); }
    g.open.add(pos);
    if (g.open.size >= 20) { mineGames.delete(ctx.jid); return ctx.reply(box('MINESWEEPER', ['🎉 *YOU WIN!* সব safe ঘর খুলেছো!'], '🏆')); }
    await ctx.reply(box('MINESWEEPER', [draw(), `🟩 Safe: ${g.open.size}/20 — আরেকটা খুলো: *.minesweeper <1-25>*`], '💣'));
  });
  D('fishing', 'GAMES', 'Fishing game — catch fish, earn coins', async (ctx) => {
    const fish = [['🐟 ছোট মাছ', 10], ['🐠 রঙিন মাছ', 25], ['🐡 পটকা মাছ', 40], ['🦈 হাঙর', 100], ['🐙 অক্টোপাস', 60], ['🥾 পুরনো জুতা', 0], ['💎 হীরা', 200]];
    const [name, coins] = pick(fish);
    const u = store.getUser(ctx.senderNumber || num(ctx.sender));
    u.coins += coins; store.save();
    await ctx.reply(box('FISHING', [`🎣 ধরলে: *${name}*`, `🪙 +${coins} coins (balance: ${u.coins})`], '🎣'));
  });
  const rhythm = (name, icon, label) => D(name, 'GAMES', `${label} rhythm text game`, async (ctx) => {
    const notes = ['🎵', '🎶', '🎼', '🎹', '🥁'];
    const seq = Array.from({ length: 8 }, () => pick(notes)).join(' ');
    const score = 50 + Math.floor(Math.random() * 51);
    await ctx.reply(box(label.toUpperCase(), [`${icon} ${seq}`, `🏆 Rhythm score: *${score}/100*`,
      score >= 90 ? '🔥 Perfect!' : score >= 70 ? '✨ Great!' : '🎧 Practice করো!'], icon));
  });
  rhythm('drum', '🥁', 'Drum Hero');
  rhythm('guitar', '🎸', 'Guitar Hero');
  rhythm('piano', '🎹', 'Piano');
  D('blockblast', 'GAMES', 'Block Blast text game', async (ctx) => {
    const blocks = ['🟥', '🟦', '🟩', '🟨', '🟪', '⬛'];
    let grid = '';
    for (let y = 0; y < 6; y++) { for (let x = 0; x < 6; x++) grid += pick(blocks); grid += '\n'; }
    await ctx.reply(box('BLOCK BLAST', [grid, `🏆 Score: *${Math.floor(Math.random() * 5000)}*`], '🧱'));
  });
  D('playgame', 'GAMES', 'Dino runner text game', async (ctx) => {
    const dist = Math.floor(Math.pow(Math.random(), 1.4) * 2000);
    await ctx.reply(box('DINO RUNNER', ['🦖💨    🌵   🌵     🦅', `🏃 Distance: *${dist}m*`,
      dist >= 1000 ? '🔥 Legend runner!' : 'আবার: *.playgame*'], '🦖'));
  });

  // ================= GROUP (extra) =================
  D('desc', 'GROUP', 'Set group description (.desc <text>)', async (ctx) => {
    if (!ctx.text) return ctx.reply(usage('.desc <new description>'));
    await ctx.sock.groupUpdateDescription(ctx.jid, ctx.text);
    await ctx.reply(ok('DESCRIPTION SET', ['📝 Group description update হলো।']));
  }, groupAdmin);
  D('subject', 'GROUP', 'Set group name (.subject <name>)', async (ctx) => {
    if (!ctx.text) return ctx.reply(usage('.subject <new group name>'));
    await ctx.sock.groupUpdateSubject(ctx.jid, ctx.text.slice(0, 100));
    await ctx.reply(ok('GROUP NAME SET', [`👥 নতুন নাম: *${ctx.text.slice(0, 100)}*`]));
  }, groupAdmin);
  D('disappear', 'GROUP', 'Disappearing messages (.disappear off/24h/7d/90d)', async (ctx) => {
    const map = { off: 0, '24h': 86400, '7d': 604800, '90d': 7776000 };
    const v = (ctx.args[0] || '').toLowerCase();
    if (!(v in map)) return ctx.reply(usage('.disappear off/24h/7d/90d'));
    if (typeof ctx.sock.groupToggleEphemeral !== 'function')
      return ctx.reply(err('এই Baileys version-এ disappearing toggle নেই।'));
    await ctx.sock.groupToggleEphemeral(ctx.jid, map[v]);
    await ctx.reply(box('DISAPPEARING', [`⏳ Disappearing messages: *${v.toUpperCase()}*`], '⏳'));
  }, groupAdmin);
  D('pinmsg', 'GROUP', 'Pin quoted message (.pinmsg 1d/7d/30d)', async (ctx) => {
    if (!ctx.quotedKey) return ctx.reply(usage('Message-এ reply দিয়ে *.pinmsg*'));
    const days = { '1d': 86400, '7d': 604800, '30d': 2592000 }[(ctx.args[0] || '7d').toLowerCase()] || 604800;
    await ctx.sock.sendMessage(ctx.jid, { pin: ctx.quotedKey, type: 1, time: days });
    await ctx.reply(box('PINNED', [`📌 Message pin হলো (${Math.round(days / 86400)} days)।`], '📌'));
  }, groupAdmin);
  D('unpin', 'GROUP', 'Unpin quoted message', async (ctx) => {
    if (!ctx.quotedKey) return ctx.reply(usage('Pinned message-এ reply দিয়ে *.unpin*'));
    await ctx.sock.sendMessage(ctx.jid, { pin: ctx.quotedKey, type: 2 });
    await ctx.reply(box('UNPINNED', ['📌 Message unpin হলো।'], '📌'));
  }, groupAdmin);
  D('vcf', 'GROUP', 'Export group contacts as VCF', async (ctx) => {
    const meta = ctx.meta || await ctx.sock.groupMetadata(ctx.jid);
    const cards = meta.participants.map((p) => {
      const phone = num(p.phoneNumber || p.id);
      return `BEGIN:VCARD\nVERSION:3.0\nFN:+${phone}\nTEL;TYPE=CELL:+${phone}\nEND:VCARD`;
    }).join('\n');
    await ctx.sock.sendMessage(ctx.jid, {
      document: Buffer.from(cards), mimetype: 'text/vcard',
      fileName: `${(meta.subject || 'group').replace(/[^\w ]/g, '')}-contacts.vcf`,
      caption: `📇 *${meta.subject}* — ${meta.participants.length} contacts\n👑 VIP MAMUN Bot 💎`,
    });
  }, groupAdmin);
  D('rtag', 'GROUP', 'Tag random members (.rtag [count])', async (ctx) => {
    const meta = ctx.meta || await ctx.sock.groupMetadata(ctx.jid);
    const ids = meta.participants.map((p) => p.id).sort(() => Math.random() - 0.5)
      .slice(0, Math.min(20, Math.max(1, parseInt(ctx.args[0], 10) || 5)));
    await ctx.reply(`🎲 Lucky ones:\n${ids.map((i) => '@' + num(i)).join(' ')}`, ids);
  }, { group: true });
  D('totag', 'GROUP', 'Tag quoted sender + mentioned', async (ctx) => {
    const ids = [...new Set([ctx.quotedSender, ...ctx.mentioned].filter(Boolean))];
    if (!ids.length) return ctx.reply(usage('কারো message-এ reply দিয়ে *.totag*'));
    await ctx.reply(`📣 ${ids.map((i) => '@' + num(i)).join(' ')}`, ids);
  }, { group: true });
  D('getgcpp', 'GROUP', 'Group profile picture', async (ctx) => {
    try {
      const url = await ctx.sock.profilePictureUrl(ctx.jid, 'image');
      await ctx.sock.sendMessage(ctx.jid, { image: { url }, caption: '🖼️ Group DP\n👑 VIP MAMUN Bot 💎' });
    } catch { await ctx.reply(err('Group DP পেলাম না / privacy hidden।')); }
  }, { group: true });
  D('setgcpp', 'GROUP', 'Set group DP (reply to image)', async (ctx) => {
    if (!ctx.quoted?.imageMessage) return ctx.reply(usage('Image-এ reply দিয়ে *.setgcpp*'));
    const buf = await quotedMediaBuffer(ctx);
    await ctx.sock.updateProfilePicture(ctx.jid, buf);
    await ctx.reply(ok('GROUP DP SET', ['🖼️ Group profile picture update হলো।']));
  }, groupAdmin);
  D('inviteuser', 'GROUP', 'Invite user via DM (.inviteuser 91XXXXXXXXXX)', async (ctx) => {
    const t = targetOf(ctx);
    if (!t) return ctx.reply(usage('.inviteuser <number>'));
    const code = await ctx.sock.groupInviteCode(ctx.jid);
    const meta = ctx.meta || await ctx.sock.groupMetadata(ctx.jid).catch(() => ({ subject: 'our group' }));
    await ctx.sock.sendMessage(t, { text: `👋 তোমাকে *${meta.subject}* group-এ invite করা হয়েছে!\n🔗 https://chat.whatsapp.com/${code}\n👑 VIP MAMUN Bot` });
    await ctx.reply(box('INVITED', [`📩 @${num(t)}-কে invite পাঠালাম।`], '📩'), [t]);
  }, groupAdmin);
  D('announce', 'GROUP', 'DM announcement to all members (.announce <text>)', async (ctx) => {
    if (!ctx.text) return ctx.reply(usage('.announce <message>'));
    const meta = ctx.meta || await ctx.sock.groupMetadata(ctx.jid);
    const ids = meta.participants.map((p) => p.id).filter((id) => id.endsWith('@s.whatsapp.net')).slice(0, 100);
    await ctx.reply(loading(`📢 ${ids.length} জনকে announcement পাঠাচ্ছি...`));
    let sent = 0;
    for (const id of ids) {
      try { await ctx.sock.sendMessage(id, { text: `📢 *${meta.subject} — Announcement*\n\n${ctx.text}\n\n👑 VIP MAMUN Bot` }); sent++; } catch {}
      await sleep(400);
    }
    await ctx.reply(box('ANNOUNCEMENT', [`✅ ${sent}/${ids.length} জনকে পাঠানো হলো।`], '📢'));
  }, groupAdmin);
  async function sendGroupStatus(ctx, jid, text) {
    // Best-effort Group Status V2 via Baileys proto relay. WhatsApp may
    // reject on some versions — caller reports honestly on failure.
    const baileys = require('@whiskeysockets/baileys');
    const proto = baileys.proto || baileys.default?.proto;
    if (!proto || typeof ctx.sock.relayMessage !== 'function') throw new Error('not supported');
    const msg = proto.Message.fromObject({
      groupStatusMessageV2: { message: { extendedTextMessage: { text } } },
    });
    await ctx.sock.relayMessage(jid, msg, {});
  }
  D('gstatus', 'GROUP', 'Send group status (.gstatus <text>)', async (ctx) => {
    if (!ctx.text) return ctx.reply(usage('.gstatus <text>'));
    try {
      await sendGroupStatus(ctx, ctx.jid, ctx.text);
      await ctx.reply(box('GROUP STATUS', ['📣 Group status পাঠানো হলো।'], '📣'));
    } catch (e) {
      console.error('[gstatus]', e.message);
      await ctx.reply(err('Group status পাঠাতে পারলাম না — WhatsApp এই version-এ block করতে পারে।'));
    }
  }, groupAdmin);
  D('allgstatus', 'GROUP', 'Group status to ALL groups (owner)', async (ctx) => {
    if (!ctx.text) return ctx.reply(usage('.allgstatus <text>'));
    const groups = await ctx.sock.groupFetchAllParticipating();
    let sent = 0, failed = 0;
    for (const jid of Object.keys(groups)) {
      try { await sendGroupStatus(ctx, jid, ctx.text); sent++; } catch { failed++; }
      await sleep(500);
    }
    await ctx.reply(box('ALL GROUP STATUS', [`📣 Sent: *${sent}* • Failed: *${failed}*`], '📣'));
  }, ownerOnly);
  D('delgcstatus', 'GROUP', 'Delete quoted group status', async (ctx) => {
    if (!ctx.quotedKey) return ctx.reply(usage('Group status-এ reply দিয়ে *.delgcstatus*'));
    await ctx.sock.sendMessage(ctx.jid, { delete: ctx.quotedKey });
    await ctx.reply(box('DELETED', ['🗑️ Group status delete করা হলো।'], '🗑️'));
  }, groupAdmin);

  // ================= INFO =================
  D('checkid', 'INFO', 'Group/channel ID from invite link (.checkid <link>)', async (ctx) => {
    const text = ctx.text || '';
    const chan = text.match(/whatsapp\.com\/channel\/([A-Za-z0-9]+)/);
    const grp = text.match(/chat\.whatsapp\.com\/([A-Za-z0-9]+)/);
    if (chan) {
      try {
        const meta = await ctx.sock.newsletterMetadata('invite', chan[1]);
        return ctx.reply(box('CHANNEL ID', [`📢 *${meta.name || 'Channel'}*`, `🆔 ${meta.id}`,
          `👥 Subscribers: ${meta.subscribers ?? '?'}`], '📢'));
      } catch { return ctx.reply(err('Channel info আনতে পারলাম না।')); }
    }
    if (grp) {
      try {
        const info = await ctx.sock.groupGetInviteInfo(grp[1]);
        return ctx.reply(box('GROUP ID', [`👥 *${info.subject}*`, `🆔 ${info.id}`,
          `👤 Members: ${info.size ?? info.participants?.length ?? '?'}`], '👥'));
      } catch { return ctx.reply(err('Group info আনতে পারলাম না। Link expired হতে পারে।')); }
    }
    await ctx.reply(usage('.checkid <group/channel invite link>'));
  });
  D('cinfo', 'INFO', 'WhatsApp channel info (.cinfo <channel link>)', async (ctx) => {
    const chan = (ctx.text || '').match(/whatsapp\.com\/channel\/([A-Za-z0-9]+)/);
    if (!chan) return ctx.reply(usage('.cinfo https://whatsapp.com/channel/XXXX'));
    try {
      const meta = await ctx.sock.newsletterMetadata('invite', chan[1]);
      await ctx.reply(box('CHANNEL INFO', [`📢 *${meta.name || 'Channel'}*`, `🆔 ${meta.id}`,
        `👥 Subscribers: ${meta.subscribers ?? '?'}`, `📝 ${meta.description || '—'}`], '📢'));
    } catch { await ctx.reply(err('Channel info আনতে পারলাম না।')); }
  });

  // ================= MEDIA =================
  D('imagehelp', 'MEDIA', 'Image conversion help', async (ctx) => {
    await ctx.reply(box('IMAGE HELP', [
      '🖼️ *.sticker* — image → sticker (reply)',
      '🖼️ *.toimage* — sticker → image (reply)',
      '🎞️ *.video2img* — video → photo frame (reply)',
      '✨ *.remini* — photo enhance (reply)',
      'ℹ️ *.imageinfo* — media details (reply)',
      '🎨 *.img <text>* — AI image বানাও',
      '🔎 *.gimg <keyword>* — image search',
      '☁️ *.url* — media → public link (reply)',
    ], '🖼️'));
  });
  D('imageinfo', 'MEDIA', 'Media file info (reply to media)', async (ctx) => {
    if (!ctx.quoted) return ctx.reply(usage('Media-তে reply দিয়ে *.imageinfo*'));
    const buf = await quotedMediaBuffer(ctx).catch(() => null);
    if (!buf?.length) return ctx.reply(err('Media টা পড়তে পারলাম না।'));
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'vip-info-'));
    try {
      const inp = path.join(dir, 'in.bin');
      await fs.promises.writeFile(inp, buf);
      let info = '';
      try {
        const { stdout } = await execFileAsync('ffprobe', ['-v', 'error', '-show_entries',
          'stream=codec_name,width,height:format=duration,size', '-of', 'default=noprint_wrappers=1', inp], { timeout: 30000 });
        info = stdout.trim();
      } catch {}
      await ctx.reply(box('MEDIA INFO', [`📦 Size: *${(buf.length / 1048576).toFixed(2)} MB*`,
        ...(info ? [info] : ['ℹ️ Details পাওয়া গেল না।'])], 'ℹ️'));
    } finally { await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {}); }
  });
  D('video2img', 'MEDIA', 'Video to image frame (reply to video)', async (ctx) => {
    if (!ctx.quoted?.videoMessage) return ctx.reply(usage('Video-তে reply দিয়ে *.video2img*'));
    if (!(await ffmpegAvailable())) return ctx.reply(err('ffmpeg server-এ নেই।'));
    await ctx.reply(loading('🎞️ Frame বের করছি...'));
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'vip-v2i-'));
    try {
      const buf = await quotedMediaBuffer(ctx);
      const inp = path.join(dir, 'in.mp4'), out = path.join(dir, 'out.jpg');
      await fs.promises.writeFile(inp, buf);
      await execFileAsync('ffmpeg', ['-y', '-i', inp, '-ss', '1', '-frames:v', '1', '-q:v', '2', out], { timeout: 120000 });
      await ctx.sock.sendMessage(ctx.jid, { image: await fs.promises.readFile(out), caption: '🎞️ Video frame\n👑 VIP MAMUN Bot 💎' });
    } catch { await ctx.reply(err('Frame বের করতে পারলাম না।')); }
    finally { await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {}); }
  });
  D('remini', 'MEDIA', 'Enhance photo quality (reply to image)', async (ctx) => {
    if (!ctx.quoted?.imageMessage) return ctx.reply(usage('Photo-তে reply দিয়ে *.remini*'));
    if (!(await ffmpegAvailable())) return ctx.reply(err('ffmpeg server-এ নেই।'));
    await ctx.reply(loading('✨ Photo enhance হচ্ছে...'));
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'vip-remini-'));
    try {
      const buf = await quotedMediaBuffer(ctx);
      const inp = path.join(dir, 'in.jpg'), out = path.join(dir, 'out.jpg');
      await fs.promises.writeFile(inp, buf);
      // 2x lanczos upscale + sharpen + slight color boost (local enhance,
      // honestly labelled — not a cloud AI upscaler).
      await execFileAsync('ffmpeg', ['-y', '-i', inp, '-vf',
        'scale=iw*2:ih*2:flags=lanczos,unsharp=5:5:0.8:3:3:0.4,eq=saturation=1.08:contrast=1.03',
        '-q:v', '2', out], { timeout: 180000 });
      await ctx.sock.sendMessage(ctx.jid, { image: await fs.promises.readFile(out),
        caption: '✨ *Enhanced* (2x upscale + sharpen)\n👑 VIP MAMUN Bot 💎' });
    } catch { await ctx.reply(err('Enhance fail হলো। ছোট photo দিয়ে try করো।')); }
    finally { await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {}); }
  });
  D('take', 'MEDIA', 'Sticker pack rename (reply sticker .take Pack | Author)', async (ctx) => {
    if (!ctx.quoted?.stickerMessage) return ctx.reply(usage('Sticker-এ reply দিয়ে *.take Pack Name | Author*'));
    const [pack = 'VIP MAMUN', author = 'VIP MAMUN Bot'] = ctx.text.split('|').map((s) => s.trim());
    const buf = await quotedMediaBuffer(ctx);
    if (!buf?.length) return ctx.reply(err('Sticker টা পড়তে পারলাম না।'));
    try {
      const withExif = addStickerExif(buf, pack || 'VIP MAMUN', author || 'VIP MAMUN Bot');
      await ctx.sock.sendMessage(ctx.jid, { sticker: withExif });
    } catch { await ctx.sock.sendMessage(ctx.jid, { sticker: buf }); }
  });
  // Inject WhatsApp sticker-pack EXIF into a WebP buffer.
  function addStickerExif(webp, pack, author) {
    const json = Buffer.from(JSON.stringify({
      'sticker-pack-id': 'vip-mamun-bot-' + Date.now(),
      'sticker-pack-name': pack, 'sticker-pack-publisher': author, emojis: ['👑'],
    }));
    const exif = Buffer.concat([
      Buffer.from([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x41, 0x57, 0x07, 0x00]),
      (() => { const b = Buffer.alloc(4); b.writeUInt32LE(json.length); return b; })(),
      Buffer.from([0x16, 0x00, 0x00, 0x00]), json,
    ]);
    const chunk = Buffer.alloc(8 + exif.length + (exif.length % 2));
    chunk.write('EXIF', 0); chunk.writeUInt32LE(exif.length, 4); exif.copy(chunk, 8);
    const out = Buffer.concat([webp, chunk]);
    out.writeUInt32LE(out.length - 8, 4); // RIFF size
    return out;
  }

  // ================= OWNER (extra) =================
  const botKey = (ctx) => ctx.botPhone || num(ctx.sock.user?.id) || 'main';
  const ownerToggle = (name, label, desc) => D(name, 'OWNER', desc, async (ctx) => {
    const v = (ctx.args[0] || '').toLowerCase();
    const key = name + ':' + botKey(ctx);
    if (!['on', 'off'].includes(v))
      return ctx.reply(box(label.toUpperCase(), [`⚙️ এখন: *${store.getSetting(key, false) ? 'ON' : 'OFF'}*`, `📌 *.${name} on/off*`], '👑'));
    store.setSetting(key, v === 'on');
    await ctx.reply(box(label.toUpperCase(), [`⚙️ *${v.toUpperCase()}* করা হলো।`], '👑'));
  }, ownerOnly);
  ownerToggle('autoreact', 'Auto react', 'Auto-react to messages (.autoreact on/off)');
  ownerToggle('autoread', 'Auto read', 'Auto-read messages (.autoread on/off)');
  ownerToggle('autotyping', 'Auto typing', 'Auto typing presence (.autotyping on/off)');
  ownerToggle('autostatus', 'Auto status view', 'Auto-view WhatsApp status (.autostatus on/off)');
  ownerToggle('autostatusreact', 'Auto status react', 'Auto-react to status (.autostatusreact on/off)');
  ownerToggle('antiedit', 'Anti-edit', 'Show edited messages (.antiedit on/off)');
  D('blocklist', 'OWNER', 'List blocked users', async (ctx) => {
    try {
      const list = await ctx.sock.fetchBlocklist();
      if (!list?.length) return ctx.reply(box('BLOCKLIST', ['✅ কেউ blocked নেই।'], '🚫'));
      await ctx.reply(box(`BLOCKLIST • ${list.length}`, list.map((j) => `🚫 +${num(j)}`), '🚫'));
    } catch { await ctx.reply(err('Blocklist আনতে পারলাম না।')); }
  }, ownerOnly);
  D('unblockall', 'OWNER', 'Unblock everyone', async (ctx) => {
    const list = await ctx.sock.fetchBlocklist().catch(() => []);
    for (const j of list || []) await ctx.sock.updateBlockStatus(j, 'unblock').catch(() => {});
    await ctx.reply(box('UNBLOCK ALL', [`✅ ${(list || []).length} জনকে unblock করা হলো।`], '✅'));
  }, ownerOnly);
  D('getbio', 'OWNER', 'Get user bio/status (.getbio @user)', async (ctx) => {
    const t = targetOf(ctx) || ctx.sender;
    try {
      const s = await ctx.sock.fetchStatus(t);
      await ctx.reply(box('BIO', [`👤 @${num(t)}`, `📝 ${s?.status || '—'}`], '📝'), [t]);
    } catch { await ctx.reply(err('Bio পেলাম না / privacy hidden।')); }
  });
  D('getname', 'OWNER', 'Get user name/number (.getname @user)', async (ctx) => {
    const t = targetOf(ctx);
    if (!t) return ctx.reply(usage('.getname @user (বা reply)'));
    await ctx.reply(box('USER', [`👤 @${num(t)}`, `📱 +${num(t)}`], '👤'), [t]);
  });
  D('jid', 'OWNER', 'Get JID of user/group', async (ctx) => {
    const t = targetOf(ctx);
    await ctx.reply(box('JID', [`🆔 Chat: ${ctx.jid}`, ...(t ? [`👤 User: ${t}`] : []),
      `🤖 Bot: ${ctx.sock.user?.id || '?'}`], '🆔'));
  }, ownerOnly);
  D('listgc', 'OWNER', 'List all groups', async (ctx) => {
    const groups = await ctx.sock.groupFetchAllParticipating();
    const rows = Object.values(groups).map((g, i) => `${i + 1}. 👥 *${g.subject}* (${g.participants?.length ?? '?'})`);
    await ctx.reply(box(`GROUPS • ${rows.length}`, rows.length ? rows.slice(0, 50) : ['কোনো group নেই।'], '👥'));
  }, ownerOnly);
  D('quoted', 'OWNER', 'Quoted message info (reply)', async (ctx) => {
    if (!ctx.quoted) return ctx.reply(usage('Message-এ reply দিয়ে *.quoted*'));
    const type = Object.keys(ctx.quoted)[0] || '?';
    const text = ctx.quoted.conversation || ctx.quoted.extendedTextMessage?.text || '';
    await ctx.reply(box('QUOTED', [`📩 Type: *${type}*`, `👤 From: @${num(ctx.quotedSender || '')}`,
      ...(text ? [`💬 ${text.slice(0, 300)}`] : [])], '📩'), ctx.quotedSender ? [ctx.quotedSender] : []);
  }, ownerOnly);
  D('raw', 'OWNER', 'Raw JSON of quoted message (reply)', async (ctx) => {
    if (!ctx.quoted) return ctx.reply(usage('Message-এ reply দিয়ে *.raw*'));
    const json = JSON.stringify(ctx.quoted, null, 2);
    if (json.length > 3000) {
      await ctx.sock.sendMessage(ctx.jid, { document: Buffer.from(json), mimetype: 'application/json',
        fileName: 'raw-message.json', caption: '🧾 Raw message JSON\n👑 VIP MAMUN Bot' });
    } else await ctx.reply('🧾 ```' + json.slice(0, 2900) + '```');
  }, ownerOnly);
  D('save', 'OWNER', 'Save quoted message to owner DM (reply)', async (ctx) => {
    if (!ctx.quoted) return ctx.reply(usage('Message-এ reply দিয়ে *.save*'));
    const me = (ctx.botPhone || num(ctx.sock.user?.id)) + '@s.whatsapp.net';
    const text = ctx.quoted.conversation || ctx.quoted.extendedTextMessage?.text;
    if (text) await ctx.sock.sendMessage(me, { text: `💾 *Saved*\n\n${text}` });
    else {
      const buf = await quotedMediaBuffer(ctx).catch(() => null);
      if (!buf?.length) return ctx.reply(err('Save করতে পারলাম না।'));
      await ctx.sock.sendMessage(me, { document: buf, mimetype: 'application/octet-stream', fileName: 'saved-media.bin', caption: '💾 Saved media' });
    }
    await ctx.reply(box('SAVED', ['💾 Owner DM-এ save হলো।'], '💾'));
  }, ownerOnly);
  D('whois', 'OWNER', 'User profile (.whois @user)', async (ctx) => {
    const t = targetOf(ctx) || ctx.sender;
    let bio = '—';
    try { bio = (await ctx.sock.fetchStatus(t))?.status || '—'; } catch {}
    const lines = [`👤 @${num(t)}`, `📱 +${num(t)}`, `📝 Bio: ${bio}`, `🆔 ${t}`];
    try {
      const url = await ctx.sock.profilePictureUrl(t, 'image');
      await ctx.sock.sendMessage(ctx.jid, { image: { url }, caption: box('WHOIS', lines, '👤'), mentions: [t] });
    } catch { await ctx.reply(box('WHOIS', lines, '👤'), [t]); }
  });
  D('removepp', 'OWNER', 'Remove bot profile picture', async (ctx) => {
    if (typeof ctx.sock.removeProfilePicture !== 'function')
      return ctx.reply(err('এই Baileys version-এ remove DP নেই।'));
    await ctx.sock.removeProfilePicture(ctx.sock.user.id);
    await ctx.reply(box('DP REMOVED', ['🖼️ Bot DP remove হলো।'], '🖼️'));
  }, ownerOnly);
  D('fullpp', 'OWNER', 'Set bot DP full (reply to image)', async (ctx) => {
    if (!ctx.quoted?.imageMessage) return ctx.reply(usage('Image-এ reply দিয়ে *.fullpp*'));
    const buf = await quotedMediaBuffer(ctx);
    await ctx.sock.updateProfilePicture(ctx.sock.user.id, buf);
    await ctx.reply(box('FULL PP SET', ['🖼️ Bot DP update হলো। (WhatsApp নিজে crop করতে পারে)'], '🖼️'));
  }, ownerOnly);
  D('delme', 'OWNER', 'Delete quoted message', async (ctx) => {
    if (!ctx.quotedKey) return ctx.reply(usage('Message-এ reply দিয়ে *.delme*'));
    await ctx.sock.sendMessage(ctx.jid, { delete: ctx.quotedKey });
  }, ownerOnly);
  D('forward', 'OWNER', 'Forward quoted to number (.forward 91XXXXXXXXXX)', async (ctx) => {
    if (!ctx.quoted) return ctx.reply(usage('Message-এ reply দিয়ে *.forward <number>*'));
    const t = targetOf(ctx);
    if (!t) return ctx.reply(usage('.forward <number>'));
    const text = ctx.quoted.conversation || ctx.quoted.extendedTextMessage?.text;
    if (text) await ctx.sock.sendMessage(t, { text });
    else {
      const buf = await quotedMediaBuffer(ctx).catch(() => null);
      if (!buf?.length) return ctx.reply(err('Forward করতে পারলাম না।'));
      await ctx.sock.sendMessage(t, { document: buf, mimetype: 'application/octet-stream', fileName: 'forwarded.bin' });
    }
    await ctx.reply(box('FORWARDED', [`📩 @${num(t)}-কে পাঠালাম।`], '📩'), [t]);
  }, ownerOnly);
  D('broadcastmedia', 'OWNER', 'Broadcast quoted media/text to all groups (reply)', async (ctx) => {
    const groups = await ctx.sock.groupFetchAllParticipating();
    const jids = Object.keys(groups);
    await ctx.reply(loading(`📢 ${jids.length} group-এ broadcast হচ্ছে...`));
    let buf = null;
    if (ctx.quoted && !ctx.quoted.conversation && !ctx.quoted.extendedTextMessage)
      buf = await quotedMediaBuffer(ctx).catch(() => null);
    let sent = 0;
    for (const jid of jids) {
      try {
        if (buf?.length && ctx.quoted?.imageMessage)
          await ctx.sock.sendMessage(jid, { image: buf, caption: ctx.text || '📢 Broadcast\n👑 VIP MAMUN Bot' });
        else if (buf?.length && ctx.quoted?.videoMessage)
          await ctx.sock.sendMessage(jid, { video: buf, caption: ctx.text || '📢 Broadcast\n👑 VIP MAMUN Bot' });
        else await ctx.sock.sendMessage(jid, { text: `📢 *Broadcast*\n\n${ctx.text || ctx.quoted?.conversation || ''}` });
        sent++;
      } catch {}
      await sleep(600);
    }
    await ctx.reply(box('BROADCAST DONE', [`✅ ${sent}/${jids.length} group-এ গেল।`], '📢'));
  }, ownerOnly);
  D('smartbroadcast', 'OWNER', 'Broadcast + tag all in every group (owner)', async (ctx) => {
    if (!ctx.text && !ctx.quoted) return ctx.reply(usage('.smartbroadcast <text>'));
    const groups = await ctx.sock.groupFetchAllParticipating();
    const jids = Object.keys(groups);
    await ctx.reply(loading(`📢 Smart broadcast: ${jids.length} group...`));
    let sent = 0;
    for (const jid of jids) {
      try {
        const meta = groups[jid];
        const mentions = (meta.participants || []).map((p) => p.id);
        await ctx.sock.sendMessage(jid, { text: `📢 *Broadcast*\n\n${ctx.text}`, mentions });
        sent++;
      } catch {}
      await sleep(600);
    }
    await ctx.reply(box('SMART BROADCAST', [`✅ ${sent}/${jids.length} group-এ গেল (tag-all সহ)।`], '📢'));
  }, ownerOnly);
  D('myname', 'OWNER', 'Bot current name', async (ctx) =>
    ctx.reply(box('BOT NAME', [`🤖 ${ctx.sock.user?.name || ctx.config.botName}`], '🤖')), ownerOnly);
  D('mystatus', 'OWNER', 'Bot current bio/status', async (ctx) => {
    let s = '—';
    try { s = (await ctx.sock.fetchStatus(ctx.sock.user.id))?.status || '—'; } catch {}
    await ctx.reply(box('BOT STATUS', [`📝 ${s}`], '📝'));
  }, ownerOnly);
  D('myprivacy', 'OWNER', 'Bot privacy settings', async (ctx) => {
    try {
      const p = await ctx.sock.fetchPrivacySettings(true);
      const rows = Object.entries(p || {}).map(([k, v]) => `🔒 ${k}: *${v}*`);
      await ctx.reply(box('PRIVACY', rows.length ? rows : ['ℹ️ Privacy info পাওয়া গেল না।'], '🔒'));
    } catch { await ctx.reply(err('Privacy settings আনতে পারলাম না।')); }
  }, ownerOnly);
  D('checknumber', 'UTILITY', 'Check WhatsApp numbers (.checknumber 91..,91..)', async (ctx) => {
    const nums = (ctx.text || '').split(/[\s,]+/).map((s) => s.replace(/\D/g, '')).filter((s) => s.length >= 10).slice(0, 20);
    if (!nums.length) return ctx.reply(usage('.checknumber 919876543210,918509389749'));
    await ctx.reply(loading(`🔎 ${nums.length}টা number check হচ্ছে...`));
    const rows = [];
    for (const n of nums) {
      try {
        const [r] = await ctx.sock.onWhatsApp(n + '@s.whatsapp.net');
        rows.push(`${r?.exists ? '✅' : '❌'} +${n}${r?.exists ? ' — WhatsApp আছে' : ' — নেই'}`);
      } catch { rows.push(`⚠️ +${n} — check fail`); }
    }
    await ctx.reply(box('NUMBER CHECK', rows, '🔎'));
  });

  // ================= SEARCH =================
  async function imageSearchUrls(query, n = 3) {
    const urls = [];
    try { // Wallhaven (verified live, SFW)
      const j = await fetchJson(`https://wallhaven.cc/api/v1/search?q=${encodeURIComponent(query)}&purity=100&sorting=relevance`, 20000);
      for (const d of j.data || []) if (d.path) urls.push(d.path);
    } catch {}
    if (urls.length < n) try { // Openverse (anon, sometimes throttled)
      const j = await fetchJson(`https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}&page_size=5&license_type=all`, 20000);
      for (const r of j.results || []) if (r.url) urls.push(r.url);
    } catch {}
    if (urls.length < n) try { // Wikimedia Commons
      const j = await fetchJson('https://commons.wikimedia.org/w/api.php?action=query&generator=search' +
        `&gsrsearch=${encodeURIComponent(query)}&gsrnamespace=6&prop=imageinfo&iiprop=url&iiurlwidth=900&format=json&gsrlimit=5`, 20000);
      for (const p of Object.values(j.query?.pages || {})) {
        const u = p.imageinfo?.[0]?.thumburl || p.imageinfo?.[0]?.url;
        if (u && /\.(jpe?g|png)$/i.test(u.split('?')[0])) urls.push(u);
      }
    } catch {}
    return [...new Set(urls)].slice(0, n);
  }
  async function sendSearchedImages(ctx, query, n, icon) {
    const urls = await imageSearchUrls(query, n);
    let sent = 0;
    for (const u of urls) {
      try {
        const buf = await fetchBuf(u, 30000);
        await ctx.sock.sendMessage(ctx.jid, { image: buf, caption: `${icon} *${query}*\n👑 VIP MAMUN Bot 💎` });
        sent++;
      } catch {}
    }
    return sent;
  }
  D('gimg', 'SEARCH', 'Image search (.gimg <keyword>)', async (ctx) => {
    if (!ctx.text) return ctx.reply(usage('.gimg <keyword>', '.gimg anime girl'));
    await ctx.reply(loading(`🔎 Image খুঁজছি: *${ctx.text}*`));
    const sent = await sendSearchedImages(ctx, ctx.text, 3, '🖼️');
    if (!sent) await ctx.reply(box('IMAGE SEARCH', ['❌ Image পেলাম না এখন।',
      `🔎 https://www.google.com/search?tbm=isch&q=${encodeURIComponent(ctx.text)}`], '🔎'));
  });
  D('google', 'SEARCH', 'Web search (.google <query>)', async (ctx) => {
    if (!ctx.text) return ctx.reply(usage('.google <query>'));
    try {
      const res = await fetchTimeout(`https://www.bing.com/search?q=${encodeURIComponent(ctx.text)}&count=6`,
        { headers: UA }, 25000);
      const html = await res.text();
      const items = [];
      for (const m of html.matchAll(/<h2[^>]*><a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a><\/h2>/g)) {
        let link = m[1].replace(/&amp;/g, '&');
        const u = link.match(/[?&]u=a1([A-Za-z0-9_-]+)/);
        if (u) { try { link = Buffer.from(u[1], 'base64url').toString('utf8'); } catch {} }
        const title = stripHtml(m[2]);
        if (title && /^https?:/.test(link)) items.push({ title, link });
        if (items.length >= 5) break;
      }
      if (!items.length) throw new Error('none');
      await ctx.reply(box('SEARCH RESULTS', items.flatMap((r, i) => [`${i + 1}. *${r.title}*`, `🔗 ${r.link}`]), '🔎'));
    } catch {
      await ctx.reply(box('SEARCH', [`🔎 https://www.google.com/search?q=${encodeURIComponent(ctx.text)}`], '🔎'));
    }
  });
  D('wiki', 'SEARCH', 'Wikipedia summary (.wiki <topic>)', async (ctx) => {
    if (!ctx.text) return ctx.reply(usage('.wiki <topic>', '.wiki Naruto'));
    try {
      const j = await fetchJson(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(ctx.text.replace(/ /g, '_'))}`, 20000);
      if (!j.extract) throw new Error('none');
      const lines = [`📚 *${j.title}*`, '', j.extract.slice(0, 1500), '', `🔗 ${j.content_urls?.desktop?.page || ''}`];
      if (j.thumbnail?.source) {
        try {
          const buf = await fetchBuf(j.thumbnail.source, 20000);
          return ctx.sock.sendMessage(ctx.jid, { image: buf, caption: box('WIKIPEDIA', lines, '📚').slice(0, 1000) });
        } catch {}
      }
      await ctx.reply(box('WIKIPEDIA', lines, '📚'));
    } catch {
      await ctx.reply(box('WIKIPEDIA', [`📚 https://en.wikipedia.org/wiki/Special:Search?search=${encodeURIComponent(ctx.text)}`], '📚'));
    }
  });
  D('npm', 'SEARCH', 'NPM package search (.npm <name>)', async (ctx) => {
    if (!ctx.text) return ctx.reply(usage('.npm <package>'));
    try {
      const j = await fetchJson(`https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(ctx.text)}&size=5`, 20000);
      if (!j.objects?.length) throw new Error('none');
      const rows = j.objects.map((o, i) => `${i + 1}. 📦 *${o.package.name}* v${o.package.version}\n   ${String(o.package.description || '').slice(0, 90)}`);
      await ctx.reply(box('NPM SEARCH', rows, '📦'));
    } catch { await ctx.reply(err('NPM search fail হলো।')); }
  });
  D('ytsearch', 'SEARCH', 'YouTube search (.ytsearch <query>)', async (ctx) => {
    if (!ctx.text) return ctx.reply(usage('.ytsearch <query>'));
    try {
      const results = await ytSearch(ctx.text, 5);
      if (!results.length) throw new Error('none');
      const fmt = (s) => s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : '';
      const rows = results.flatMap((r, i) => [`${i + 1}. 🎬 *${r.title}* ${fmt(r.duration)}`, `🔗 ${r.url}`]);
      await ctx.reply(box('YOUTUBE SEARCH', [...rows, '', `💡 Download: *.song ${ctx.text}* / *.video ${ctx.text}*`], '🎬'));
    } catch {
      await ctx.reply(box('YOUTUBE SEARCH', [`🔎 https://www.youtube.com/results?search_query=${encodeURIComponent(ctx.text)}`], '🎬'));
    }
  });
  D('gifsearch', 'SEARCH', 'GIF search (.gifsearch <keyword>)', async (ctx) => {
    if (!ctx.text) return ctx.reply(usage('.gifsearch <keyword>', '.gifsearch hug'));
    const key = ctx.text.toLowerCase().replace(/[^a-z]/g, '');
    try {
      const j = await fetchJson(`https://api.otakugifs.xyz/gif?reaction=${encodeURIComponent(key)}`, 15000);
      if (!j.url) throw new Error('none');
      const buf = await fetchBuf(j.url, 30000);
      await ctx.sock.sendMessage(ctx.jid, { video: buf, gifPlayback: true, caption: `🎞️ *${ctx.text}*\n👑 VIP MAMUN Bot 💎` });
    } catch {
      await ctx.reply(box('GIF SEARCH', [`❌ "${ctx.text}" GIF পেলাম না।`,
        '💡 Try: hug, kiss, slap, pat, dance, laugh, cry, wave, wink, smile'], '🎞️'));
    }
  });
  D('unsplash', 'SEARCH', 'HD photo (.unsplash <keyword>)', async (ctx) => {
    const q = ctx.text || 'nature';
    await ctx.reply(loading(`📸 HD photo আনছি: *${q}*`));
    const sent = await sendSearchedImages(ctx, q, 2, '📸');
    if (!sent) {
      try {
        const buf = await fetchBuf(`https://picsum.photos/seed/${encodeURIComponent(q)}/1024/768`, 30000);
        await ctx.sock.sendMessage(ctx.jid, { image: buf, caption: `📸 *${q}*\n👑 VIP MAMUN Bot 💎` });
      } catch { await ctx.reply(err('Photo আনতে পারলাম না এখন।')); }
    }
  });
  D('wallpapers', 'SEARCH', 'HD wallpapers (.wallpapers <keyword>)', async (ctx) => {
    const q = ctx.text || 'anime';
    await ctx.reply(loading(`🖼️ Wallpaper খুঁজছি: *${q}*`));
    try {
      const j = await fetchJson(`https://wallhaven.cc/api/v1/search?q=${encodeURIComponent(q)}&purity=100&sorting=toplist`, 20000);
      const items = (j.data || []).slice(0, 3);
      if (!items.length) throw new Error('none');
      for (const d of items) {
        const buf = await fetchBuf(d.path, 40000, 16 * 1024 * 1024);
        await ctx.sock.sendMessage(ctx.jid, { image: buf, caption: `🖼️ *${q}* • ${d.resolution}\n👑 VIP MAMUN Bot 💎` });
      }
    } catch { await ctx.reply(err('Wallpaper পেলাম না এখন।')); }
  });
  D('bbc', 'SEARCH', 'BBC World News headlines', async (ctx) => {
    try {
      const res = await fetchTimeout('https://feeds.bbci.co.uk/news/world/rss.xml', { headers: UA }, 20000);
      const xml = await res.text();
      const items = [...xml.matchAll(/<item>[\s\S]*?<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>[\s\S]*?<link>([\s\S]*?)<\/link>/g)]
        .slice(0, 6).map((m) => ({ title: stripHtml(m[1]), link: m[2].trim() }));
      if (!items.length) throw new Error('none');
      await ctx.reply(box('BBC WORLD NEWS', items.flatMap((r, i) => [`${i + 1}. 📰 *${r.title}*`, `🔗 ${r.link}`]), '📰'));
    } catch { await ctx.reply(box('BBC NEWS', ['📰 https://www.bbc.com/news/world'], '📰')); }
  });
  D('wattpad', 'SEARCH', 'Wattpad story search (.wattpad <title>)', async (ctx) => {
    if (!ctx.text) return ctx.reply(usage('.wattpad <story title>'));
    await ctx.reply(box('WATTPAD', [`📖 *${ctx.text}*`,
      `🔗 https://www.wattpad.com/search/${encodeURIComponent(ctx.text)}`], '📖'));
  });

  // ================= STICKER / TOOLS =================
  async function textSticker(ctx, animated) {
    if (!ctx.text) return ctx.reply(usage(`.${animated ? 'attp' : 'ttp'} <text>`, `.${animated ? 'attp' : 'ttp'} VIP MAMUN`));
    const font = findFont();
    if (!font || !(await ffmpegAvailable())) return ctx.reply(err('Server-এ font/ffmpeg নেই।'));
    await ctx.reply(loading('🖼️ Sticker বানাচ্ছি...'));
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'vip-ttp-'));
    try {
      const txtFile = path.join(dir, 'text.txt');
      await fs.promises.writeFile(txtFile, ctx.text.slice(0, 30));
      const out = path.join(dir, 'out.webp');
      const size = ctx.text.length > 14 ? 52 : ctx.text.length > 8 ? 72 : 96;
      const dt = `drawtext=fontfile=${font}:textfile=${txtFile}:fontcolor=white:fontsize=${size}:x=(w-text_w)/2:y=(h-text_h)/2:shadowcolor=black:shadowx=3:shadowy=3`;
      if (animated) {
        await execFileAsync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'color=c=0x1b1b2f:s=512x512:r=10:d=1.2',
          '-vf', `${dt},hue=h='t*300'`, '-c:v', 'libwebp', '-lossless', '0', '-q:v', '70', '-loop', '0', out], { timeout: 90000 });
      } else {
        await execFileAsync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'color=c=0x1b1b2f:s=512x512',
          '-vf', dt, '-frames:v', '1', '-c:v', 'libwebp', '-lossless', '0', '-q:v', '85', out], { timeout: 60000 });
      }
      await ctx.sock.sendMessage(ctx.jid, { sticker: await fs.promises.readFile(out) });
    } catch { await ctx.reply(err('Sticker বানাতে পারলাম না।')); }
    finally { await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {}); }
  }
  D('ttp', 'STICKER', 'Text to sticker (.ttp <text>)', (ctx) => textSticker(ctx, false));
  D('attp', 'STICKER', 'Animated text sticker (.attp <text>)', (ctx) => textSticker(ctx, true));
  D('emojimix', 'TOOLS', 'Mix two emojis (.emojimix 😀🔥)', async (ctx) => {
    const emojis = [...(ctx.text || '')].filter((c) => /\p{Extended_Pictographic}/u.test(c));
    if (emojis.length < 2) return ctx.reply(usage('.emojimix 😀🔥'));
    const code = (e) => 'u' + e.codePointAt(0).toString(16);
    const [a, b] = [code(emojis[0]), code(emojis[1])];
    const dates = ['20201001', '20210218', '20210521', '20210831', '20220110', '20220815', '20230301', '20230803', '20231113', '20240206'];
    for (const d of dates) {
      for (const [x, y] of [[a, b], [b, a]]) {
        try {
          const buf = await fetchBuf(`https://www.gstatic.com/android/keyboard/emojikitchen/${d}/${x}/${x}_${y}.png`, 12000);
          return ctx.sock.sendMessage(ctx.jid, { image: buf, caption: `${emojis[0]} + ${emojis[1]} = ✨\n👑 VIP MAMUN Bot 💎` });
        } catch {}
      }
    }
    await ctx.reply(err('এই দুই emoji mix হয় না।', 'অন্য emoji দিয়ে try করো।'));
  });
  D('readqr', 'TOOLS', 'Read QR code (reply to QR image)', async (ctx) => {
    if (!ctx.quoted?.imageMessage) return ctx.reply(usage('QR image-এ reply দিয়ে *.readqr*'));
    await ctx.reply(loading('🔳 QR পড়ছি...'));
    const buf = await quotedMediaBuffer(ctx);
    if (!buf?.length) return ctx.reply(err('Image টা পড়তে পারলাম না।'));
    const link = await catboxUpload(buf, 'qr.jpg');
    const j = await fetchJson(`https://api.qrserver.com/v1/read-qr-code/?fileurl=${encodeURIComponent(link)}`, 30000);
    const data = j?.[0]?.symbol?.[0]?.data;
    if (!data) return ctx.reply(err('QR code পড়া গেল না। Clear photo দাও।'));
    await ctx.reply(box('QR CODE', [`🔳 ${data}`], '🔳'));
  });
  D('rename', 'TOOLS', 'Rename quoted file (reply .rename newname.ext)', async (ctx) => {
    if (!ctx.quoted) return ctx.reply(usage('File-এ reply দিয়ে *.rename <new name>*'));
    if (!ctx.text) return ctx.reply(usage('.rename <new name.ext>'));
    const buf = await quotedMediaBuffer(ctx).catch(() => null);
    if (!buf?.length) return ctx.reply(err('File টা পড়তে পারলাম না।'));
    await ctx.sock.sendMessage(ctx.jid, { document: buf, mimetype: 'application/octet-stream',
      fileName: ctx.text.slice(0, 80), caption: `📄 Renamed: *${ctx.text}*\n👑 VIP MAMUN Bot 💎` });
  });
  D('rmbg', 'TOOLS', 'Remove image background (info)', async (ctx) => {
    await ctx.reply(box('REMOVE BG', [
      'ℹ️ Free keyless background-remover API reliable না, তাই bot fake result দেয় না।',
      '🔗 Free website: https://www.remove.bg/upload',
      '💡 Photo upload করলেই background remove হয়ে যাবে।',
    ], '🖼️'));
  });
  const shortener = (name, label, make) => D(name, 'TOOLS', `${label} URL shortener (.${name} <url>)`, async (ctx) => {
    const url = (ctx.args.find((a) => /^https?:\/\//i.test(a)) || '').trim();
    if (!url) return ctx.reply(usage(`.${name} <url>`));
    try {
      const short = await make(url);
      if (!/^https?:/.test(short)) throw new Error(short.slice(0, 60));
      await ctx.reply(box(label.toUpperCase(), [`🔗 ${short}`], '🔗'));
    } catch { await ctx.reply(err(`${label} এখন কাজ করছে না।`, 'Try: .tinyurl / .shorturl')); }
  });
  shortener('tinyurl', 'TinyURL', async (url) =>
    (await (await fetchTimeout(`https://tinyurl.com/api-create.php?url=${encodeURIComponent(url)}`, {}, 20000)).text()).trim());
  shortener('vgd', 'v.gd', async (url) =>
    (await (await fetchTimeout(`https://v.gd/create.php?format=simple&url=${encodeURIComponent(url)}`, {}, 20000)).text()).trim());
  shortener('cleanuri', 'CleanURI', async (url) => {
    const res = await fetchTimeout('https://cleanuri.com/api/v1/shorten', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'url=' + encodeURIComponent(url),
    }, 20000);
    const j = await res.json().catch(() => ({}));
    return j.result_url || '';
  });
  const screenshot = (name, width, label) => D(name, 'TOOLS', `Website screenshot ${label} (.${name} <url>)`, async (ctx) => {
    let url = (ctx.args[0] || '').trim();
    if (!url) return ctx.reply(usage(`.${name} <url>`));
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
    const shot = `https://image.thum.io/get/width/${width}/${url}`;
    try {
      const buf = await fetchBuf(shot, 60000);
      await ctx.sock.sendMessage(ctx.jid, { image: buf, caption: `🌐 ${url}\n👑 VIP MAMUN Bot 💎` });
    } catch { await ctx.reply(box('SCREENSHOT', [`🌐 ${shot}`], '🌐')); }
  });
  screenshot('sspc', 1280, 'PC view');
  screenshot('ssphone', 390, 'mobile view');
  screenshot('sstablet', 768, 'tablet view');
  D('get', 'TOOLS', 'Download file from URL (.get <url>)', async (ctx) => {
    const url = (ctx.args.find((a) => /^https?:\/\//i.test(a)) || '').trim();
    if (!url) return ctx.reply(usage('.get <direct file url>'));
    await ctx.reply(loading('⬇️ File download হচ্ছে...'));
    try {
      const buf = await fetchBuf(url, 90000, 55 * 1024 * 1024);
      const name = decodeURIComponent(url.split('/').pop().split('?')[0]) || 'file.bin';
      const ext = path.extname(name).toLowerCase();
      if (['.jpg', '.jpeg', '.png', '.webp'].includes(ext))
        await ctx.sock.sendMessage(ctx.jid, { image: buf, caption: `🖼️ ${name}\n👑 VIP MAMUN Bot 💎` });
      else if (['.mp4', '.mov', '.webm'].includes(ext))
        await ctx.sock.sendMessage(ctx.jid, { video: buf, mimetype: 'video/mp4', caption: `🎬 ${name}\n👑 VIP MAMUN Bot 💎` });
      else if (['.mp3', '.m4a', '.ogg'].includes(ext))
        await ctx.sock.sendMessage(ctx.jid, { audio: buf, mimetype: 'audio/mpeg', fileName: name });
      else
        await ctx.sock.sendMessage(ctx.jid, { document: buf, mimetype: 'application/octet-stream', fileName: name.slice(0, 80),
          caption: `📦 ${(buf.length / 1048576).toFixed(1)} MB\n👑 VIP MAMUN Bot 💎` });
    } catch { await ctx.reply(err('File download fail হলো (55MB-এর বড় বা link dead হতে পারে)।')); }
  });
  D('calcui', 'TOOLS', 'Calculator help', async (ctx) => {
    await ctx.reply(box('CALCULATOR', [
      '🧮 *.calc <expression>*',
      '💡 .calc 50*20+100', '💡 .calc (15+5)^2', '💡 .calc 1000/8',
    ], '🧮'));
  });
  D('instastalk', 'TOOLS', 'Instagram profile info (.instastalk <username>)', async (ctx) => {
    const user = (ctx.args[0] || '').replace(/^@/, '').trim();
    if (!user) return ctx.reply(usage('.instastalk <username>'));
    try {
      const j = await fetchJson(`https://www.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(user)}`,
        20000, { headers: { 'x-ig-app-id': '936619743392459' } });
      const u = j.data?.user;
      if (!u) throw new Error('none');
      const lines = [`📸 *@${u.username}* — ${u.full_name || ''}`,
        `👥 Followers: ${u.edge_followed_by?.count ?? '?'} • Following: ${u.edge_follow?.count ?? '?'}`,
        `📷 Posts: ${u.edge_owner_to_timeline_media?.count ?? '?'} • ${u.is_private ? '🔒 Private' : '🌐 Public'}`,
        `📝 ${u.biography || '—'}`, `🔗 https://instagram.com/${u.username}`];
      if (u.profile_pic_url_hd) {
        try {
          const buf = await fetchBuf(u.profile_pic_url_hd, 20000);
          return ctx.sock.sendMessage(ctx.jid, { image: buf, caption: box('INSTAGRAM', lines, '📸').slice(0, 1000) });
        } catch {}
      }
      await ctx.reply(box('INSTAGRAM', lines, '📸'));
    } catch {
      await ctx.reply(box('INSTAGRAM', [`📸 *@${user}*`, `🔗 https://instagram.com/${user}`,
        'ℹ️ Instagram এখন details দিচ্ছে না (login wall)। Link থেকে দেখো।'], '📸'));
    }
  });
  D('tgstalk', 'TOOLS', 'Telegram info (.tgstalk <username>)', async (ctx) => {
    const user = (ctx.args[0] || '').replace(/^@/, '').trim();
    if (!user) return ctx.reply(usage('.tgstalk <username>'));
    try {
      const res = await fetchTimeout(`https://t.me/${encodeURIComponent(user)}`, { headers: UA }, 20000);
      const html = await res.text();
      const title = stripHtml((html.match(/property="og:title" content="([^"]*)"/) || [])[1] || '');
      const desc = stripHtml((html.match(/property="og:description" content="([^"]*)"/) || [])[1] || '');
      if (!title || /Telegram: View/.test(title)) throw new Error('none');
      await ctx.reply(box('TELEGRAM', [`✈️ *${title}*`, `👤 @${user}`, ...(desc ? [`📝 ${desc}`] : []),
        `🔗 https://t.me/${user}`], '✈️'));
    } catch {
      await ctx.reply(box('TELEGRAM', [`✈️ @${user}`, `🔗 https://t.me/${user}`,
        'ℹ️ Details পাওয়া গেল না।'], '✈️'));
    }
  });
  D('tiktokstalk', 'TOOLS', 'TikTok profile (.tiktokstalk <username>)', async (ctx) => {
    const user = (ctx.args[0] || '').replace(/^@/, '').trim();
    if (!user) return ctx.reply(usage('.tiktokstalk <username>'));
    await ctx.reply(box('TIKTOK', [`🎵 *@${user}*`, `🔗 https://www.tiktok.com/@${user}`,
      'ℹ️ TikTok login ছাড়া details দেয় না — link থেকে দেখো।'], '🎵'));
  });
  D('shorteners', 'TOOLS', 'List URL shorteners', async (ctx) => {
    await ctx.reply(box('URL SHORTENERS', [
      '🔗 *.tinyurl <url>*', '🔗 *.shorturl <url>* (is.gd)',
      '🔗 *.vgd <url>*', '🔗 *.cleanuri <url>*',
    ], '🔗'));
  });
}

module.exports = { register };
