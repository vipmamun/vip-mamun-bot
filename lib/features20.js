// v2.4.0 — 20 new useful commands + fixed .save (status/media -> own DM)
const crypto = require('crypto');
const { box, usage, err } = require('./style');
const num = (j) => (j || '').split('@')[0].split(':')[0];
const fmtINR = (n) => '₹' + Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
async function fetchJSON(url, ms = 10000) {
  const r = await fetch(url, { signal: AbortSignal.timeout(ms), headers: { 'User-Agent': 'VIP-MAMUN-Bot' } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
const nums = (ctx) => (ctx.text.match(/-?\d+(\.\d+)?/g) || []).map(Number);

// ---------- .save helpers ----------
const WRAP = ['ephemeralMessage','viewOnceMessage','viewOnceMessageV2','viewOnceMessageV2Extension','deviceSentMessage','documentWithCaptionMessage'];
function unwrap(msg) {
  let cur = msg;
  for (let i = 0; i < 8 && cur; i++) {
    const w = WRAP.find((k) => cur[k]?.message);
    if (!w) break; cur = cur[w].message;
  }
  return cur || {};
}
function mediaKind(q) {
  const m = unwrap(q);
  if (m.imageMessage) return ['image', m.imageMessage];
  if (m.videoMessage) return ['video', m.videoMessage];
  if (m.audioMessage) return ['audio', m.audioMessage];
  if (m.stickerMessage) return ['sticker', m.stickerMessage];
  if (m.documentMessage) return ['document', m.documentMessage];
  return [null, null];
}
async function downloadQuoted(sock, ctx) {
  if (ctx.cachedViewOnce?.buffer?.length) return ctx.cachedViewOnce.buffer;
  const dl = (await require('./baileys').loadBaileys()).downloadMediaMessage;
  const logger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {}, trace: () => {}, child: () => logger };
  const cands = [
    ctx.quotedFull,
    ctx.recentMessage,
    ctx.quotedKey && ctx.quoted ? { key: ctx.quotedKey, message: ctx.quoted } : null,
    ctx.quoted ? { key: { remoteJid: ctx.jid, id: 'save', fromMe: false }, message: ctx.quoted } : null,
  ].filter(Boolean);
  let last;
  for (const c of cands) {
    try {
      const buf = await Promise.race([dl(c, 'buffer', {}, { logger, reuploadRequest: sock.updateMediaMessage?.bind(sock) }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 30000))]);
      if (buf?.length) return buf;
    } catch (e) { last = e; }
  }
  throw last || new Error('download failed');
}
async function saveQuoted(sock, ctx) {
  const me = (ctx.botPhone || num(sock.user?.id)) + '@s.whatsapp.net';
  const q = unwrap(ctx.quoted);
  const text = q.conversation || q.extendedTextMessage?.text;
  const [kind, media] = mediaKind(ctx.quoted);
  if (!kind && text) { await sock.sendMessage(me, { text: `💾 *Saved*\n\n${text}` }); return 'text'; }
  if (!kind) throw new Error('no media/text in quoted');
  const buf = await downloadQuoted(sock, ctx);
  const caption = `💾 *Saved*${media.caption ? '\n' + media.caption : ''}\n👑 VIP MAMUN Bot`;
  if (kind === 'image') await sock.sendMessage(me, { image: buf, caption });
  else if (kind === 'video') await sock.sendMessage(me, { video: buf, caption, mimetype: media.mimetype || 'video/mp4' });
  else if (kind === 'audio') await sock.sendMessage(me, { audio: buf, mimetype: media.mimetype || 'audio/mpeg', ptt: !!media.ptt });
  else if (kind === 'sticker') await sock.sendMessage(me, { sticker: buf });
  else await sock.sendMessage(me, { document: buf, mimetype: media.mimetype || 'application/octet-stream', fileName: media.fileName || 'saved-file', caption });
  return kind;
}

function register(def) {
  // Fixed .save — overrides old one (document .bin, owner-only gate).
  // Reply .save to any photo/video/status -> sent to own DM (bot number
  // self chat) as photo/video. Only paired number / owner can use it.
  def('save', 'OWNER', 'Save status/photo/video to own DM (reply .save)', async (ctx) => {
    if (!ctx.isBotSelf && !ctx.isOwner) return;
    if (!ctx.quoted) return ctx.reply(usage('Status/photo/video-তে reply দিয়ে *.save* মারো — নিজের DM-এ save হবে।'));
    try {
      const kind = await saveQuoted(ctx.sock, ctx);
      if (ctx.jid !== (ctx.botPhone + '@s.whatsapp.net'))
        await ctx.reply(box('SAVED', [`💾 ${kind} নিজের DM-এ save হলো ✅`], '💾'));
    } catch (e) { await ctx.reply(err('Save করতে পারলাম না: ' + e.message, 'Status টা আবার খুলে reply দিয়ে try করো।')); }
  });

  def('date', 'UTILITY', 'Today date + weekday (IST)', async (ctx) => {
    const now = new Date();
    const d = now.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const t = now.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
    const doy = Math.floor((now - new Date(now.getFullYear(), 0, 0)) / 864e5);
    await ctx.reply(box('DATE', [`📅 *${d}*`, `🕐 ${t} IST`, `📌 বছরের ${doy} নম্বর দিন`], '📅'));
  });
  def('pincode', 'UTILITY', 'PIN code area info (.pincode 742166)', async (ctx) => {
    const pin = (ctx.text.match(/\d{6}/) || [])[0];
    if (!pin) return ctx.reply(usage('.pincode 742166'));
    const j = await fetchJSON('https://api.postalpincode.in/pincode/' + pin);
    const offices = j?.[0]?.PostOffice;
    if (!offices?.length) return ctx.reply(err('এই PIN code-এর info পেলাম না।'));
    const o = offices[0];
    await ctx.reply(box('PINCODE ' + pin, [`📮 Post Office: *${o.Name}*`, `🏙️ District: *${o.District}*`, `🗺️ State: *${o.State}*`, `📍 Circle: ${o.Circle}`, `🏢 Offices: ${offices.length}টা (${offices.slice(0, 5).map(x => x.Name).join(', ')})`], '📮'));
  });
  def('namaz', 'UTILITY', 'Namaz times (.namaz Kolkata)', async (ctx) => {
    const city = ctx.text.trim() || 'Kolkata';
    const j = await fetchJSON(`https://api.aladhan.com/v1/timingsByCity?city=${encodeURIComponent(city)}&country=India&method=1`);
    const t = j?.data?.timings; if (!t) return ctx.reply(err('Namaz time পেলাম না, city name ঠিক করে দাও।'));
    await ctx.reply(box('NAMAZ • ' + city.toUpperCase(), [`🌅 Fajr: *${t.Fajr}*`, `☀️ Sunrise: ${t.Sunrise}`, `🕌 Dhuhr: *${t.Dhuhr}*`, `🌤️ Asr: *${t.Asr}*`, `🌇 Maghrib: *${t.Maghrib}*`, `🌙 Isha: *${t.Isha}*`, `📅 ${j.data.date.readable}`], '🕌'));
  });
  def('holiday', 'UTILITY', 'Upcoming India holidays', async (ctx) => {
    // Fixed-date national holidays + major festivals (movable = approx, moon-based may shift)
    const y = new Date().getFullYear();
    const fixed = [[1,1,'New Year'],[1,26,'Republic Day 🇮🇳'],[8,15,'Independence Day 🇮🇳'],[10,2,'Gandhi Jayanti'],[12,25,'Christmas 🎄']];
    const today = new Date(new Date().toDateString());
    let list = [];
    for (const yr of [y, y + 1]) for (const [m, d, n] of fixed) list.push({ date: new Date(yr, m - 1, d), name: n });
    list = list.filter(h => h.date >= today).sort((a, b) => a.date - b.date).slice(0, 6);
    await ctx.reply(box('INDIA HOLIDAYS', [...list.map(h => `🎉 *${h.date.toDateString()}* — ${h.name}`), '', 'ℹ️ Eid/Holi/Diwali-র date চাঁদ/পঞ্জিকা অনুযায়ী বদলায়।'], '🎉'));
  });
  def('emi', 'TOOLS', 'Loan EMI calc (.emi 100000 12 24)', async (ctx) => {
    const [p, rate, months] = nums(ctx);
    if (!p || !rate || !months) return ctx.reply(usage('.emi <amount> <interest%> <months>', '.emi 100000 12 24'));
    const r = rate / 1200, emi = p * r * Math.pow(1 + r, months) / (Math.pow(1 + r, months) - 1);
    await ctx.reply(box('EMI CALCULATOR', [`💰 Loan: *${fmtINR(p)}*`, `📈 Interest: ${rate}% • ${months} months`, `🧾 Monthly EMI: *${fmtINR(Math.round(emi))}*`, `💸 Total interest: ${fmtINR(Math.round(emi * months - p))}`, `🏁 Total payable: ${fmtINR(Math.round(emi * months))}`], '🧾'));
  });
  def('gst', 'TOOLS', 'GST calc (.gst 1000 18 / .gst 1180 18 incl)', async (ctx) => {
    const [amt, rate] = nums(ctx);
    if (!amt || rate == null) return ctx.reply(usage('.gst <amount> <rate%>', '.gst 1000 18'));
    if (/incl/i.test(ctx.text)) {
      const base = amt * 100 / (100 + rate);
      return ctx.reply(box('GST (INCLUDED)', [`🧾 Total: *${fmtINR(amt)}*`, `💵 Base price: ${fmtINR(Math.round(base))}`, `🏛️ GST ${rate}%: ${fmtINR(Math.round(amt - base))}`], '🏛️'));
    }
    const gst = amt * rate / 100;
    await ctx.reply(box('GST CALCULATOR', [`💵 Amount: *${fmtINR(amt)}*`, `🏛️ GST ${rate}%: ${fmtINR(Math.round(gst))} (CGST ${fmtINR(Math.round(gst / 2))} + SGST ${fmtINR(Math.round(gst / 2))})`, `🧾 Total: *${fmtINR(Math.round(amt + gst))}*`], '🏛️'));
  });
  def('discount', 'TOOLS', 'Discount calc (.discount 2000 40)', async (ctx) => {
    const [price, off] = nums(ctx);
    if (!price || off == null) return ctx.reply(usage('.discount <price> <off%>', '.discount 2000 40'));
    const save = price * off / 100;
    await ctx.reply(box('DISCOUNT', [`🏷️ Price: ${fmtINR(price)}`, `🎉 ${off}% off — save *${fmtINR(Math.round(save))}*`, `💵 Pay: *${fmtINR(Math.round(price - save))}*`], '🎉'));
  });
  def('percentage', 'TOOLS', 'Marks percentage (.percentage 450 500)', async (ctx) => {
    const [got, total] = nums(ctx);
    if (got == null || !total) return ctx.reply(usage('.percentage <got> <total>', '.percentage 450 500'));
    const pct = got / total * 100;
    const grade = pct >= 90 ? 'A+ 🏆' : pct >= 80 ? 'A ⭐' : pct >= 70 ? 'B 👍' : pct >= 60 ? 'C 🙂' : pct >= 50 ? 'D 😐' : pct >= 33 ? 'Pass ✅' : 'Fail ❌';
    await ctx.reply(box('PERCENTAGE', [`📝 ${got}/${total}`, `📊 *${pct.toFixed(2)}%*`, `🎓 Grade: *${grade}*`], '📊'));
  });
  def('attendance', 'TOOLS', 'Attendance 75% calc (.attendance 60 80)', async (ctx) => {
    const [present, total] = nums(ctx);
    if (present == null || !total) return ctx.reply(usage('.attendance <present> <total classes>', '.attendance 60 80'));
    const pct = present / total * 100;
    let extra;
    if (pct >= 75) { const bunk = Math.floor(present / 0.75 - total); extra = `😎 আর *${Math.max(0, bunk)}টা* class bunk করা যাবে, তবু 75% থাকবে।`; }
    else { const need = Math.ceil((0.75 * total - present) / 0.25); extra = `⚠️ 75% করতে পরের *${need}টা* class একটানা present থাকতে হবে।`; }
    await ctx.reply(box('ATTENDANCE', [`🎓 ${present}/${total} = *${pct.toFixed(1)}%*`, extra], '🎓'));
  });
  def('sip', 'TOOLS', 'SIP return calc (.sip 5000 12 10)', async (ctx) => {
    const [monthly, rate, years] = nums(ctx);
    if (!monthly || !rate || !years) return ctx.reply(usage('.sip <monthly> <return%> <years>', '.sip 5000 12 10'));
    const i = rate / 1200, n = years * 12;
    const fv = monthly * ((Math.pow(1 + i, n) - 1) / i) * (1 + i);
    await ctx.reply(box('SIP CALCULATOR', [`💰 Monthly: *${fmtINR(monthly)}* • ${years} years • ${rate}%`, `🏦 Invested: ${fmtINR(monthly * n)}`, `📈 Est. gain: ${fmtINR(Math.round(fv - monthly * n))}`, `🏆 Maturity: *${fmtINR(Math.round(fv))}*`], '📈'));
  });
  def('unit', 'TOOLS', 'Unit convert (.unit 5 km / .unit 100 f)', async (ctx) => {
    const [v] = nums(ctx); const u = (ctx.text.toLowerCase().match(/[a-z]+/) || [])[0];
    const conv = { km: ['mile', v * 0.621371], mile: ['km', v * 1.60934], kg: ['pound', v * 2.20462], pound: ['kg', v * 0.453592], lb: ['kg', v * 0.453592], cm: ['inch', v * 0.393701], inch: ['cm', v * 2.54], feet: ['meter', v * 0.3048], ft: ['meter', v * 0.3048], meter: ['feet', v * 3.28084], m: ['feet', v * 3.28084], liter: ['gallon', v * 0.264172], litre: ['gallon', v * 0.264172], acre: ['hectare', v * 0.404686], hectare: ['acre', v * 2.47105], c: ['°F', v * 9 / 5 + 32], f: ['°C', (v - 32) * 5 / 9], gb: ['MB', v * 1024], mb: ['KB', v * 1024] };
    if (v == null || !conv[u]) return ctx.reply(usage('.unit <value> <unit>', '.unit 5 km • .unit 70 kg • .unit 100 f'));
    await ctx.reply(box('UNIT CONVERT', [`🔄 *${v} ${u}* = *${Math.round(conv[u][1] * 1000) / 1000} ${conv[u][0]}*`], '🔄'));
  });
  def('base64', 'TOOLS', 'Base64 encode/decode (.base64 text / .base64 decode xxx)', async (ctx) => {
    const dec = /^decode\s+/i.test(ctx.text.trim());
    const input = ctx.text.trim().replace(/^decode\s+/i, '');
    if (!input) return ctx.reply(usage('.base64 <text>  অথবা  .base64 decode <code>'));
    const out = dec ? Buffer.from(input, 'base64').toString('utf8') : Buffer.from(input, 'utf8').toString('base64');
    await ctx.reply(box('BASE64 ' + (dec ? 'DECODE' : 'ENCODE'), [out.slice(0, 1500)], '🔐'));
  });
  def('hash', 'TOOLS', 'MD5/SHA256 hash (.hash text)', async (ctx) => {
    if (!ctx.text.trim()) return ctx.reply(usage('.hash <text>'));
    await ctx.reply(box('HASH', [`🔐 MD5:\n${crypto.createHash('md5').update(ctx.text).digest('hex')}`, `🛡️ SHA256:\n${crypto.createHash('sha256').update(ctx.text).digest('hex')}`], '🔐'));
  });
  def('uuid', 'TOOLS', 'Generate UUID', async (ctx) => ctx.reply(box('UUID', [`🆔 ${crypto.randomUUID()}`, `🆔 ${crypto.randomUUID()}`], '🆔')));
  const MORSE = { a:'.-',b:'-...',c:'-.-.',d:'-..',e:'.',f:'..-.',g:'--.',h:'....',i:'..',j:'.---',k:'-.-',l:'.-..',m:'--',n:'-.',o:'---',p:'.--.',q:'--.-',r:'.-.',s:'...',t:'-',u:'..-',v:'...-',w:'.--',x:'-..-',y:'-.--',z:'--..',1:'.----',2:'..---',3:'...--',4:'....-',5:'.....',6:'-....',7:'--...',8:'---..',9:'----.',0:'-----' };
  def('morse', 'TOOLS', 'Morse code (.morse hello / .morse decode ... --- ...)', async (ctx) => {
    const dec = /^decode\s+/i.test(ctx.text.trim());
    const input = ctx.text.trim().replace(/^decode\s+/i, '');
    if (!input) return ctx.reply(usage('.morse <text>  অথবা  .morse decode <code>'));
    let out;
    if (dec) { const rev = Object.fromEntries(Object.entries(MORSE).map(([k, v]) => [v, k])); out = input.split(/\s+/).map(c => c === '/' ? ' ' : (rev[c] || '?')).join(''); }
    else out = input.toLowerCase().split('').map(c => c === ' ' ? '/' : (MORSE[c] || '')).filter(Boolean).join(' ');
    await ctx.reply(box('MORSE CODE', [out.slice(0, 1500)], '📡'));
  });
  def('textstats', 'TOOLS', 'Word/letter count (.textstats text)', async (ctx) => {
    const t = ctx.text.trim(); if (!t) return ctx.reply(usage('.textstats <text>'));
    await ctx.reply(box('TEXT STATS', [`🔤 Letters: *${t.replace(/\s/g, '').length}*`, `📝 Words: *${t.split(/\s+/).length}*`, `📄 Sentences: *${(t.match(/[.!?।]+/g) || []).length || 1}*`, `⏱️ Reading time: ~${Math.max(1, Math.round(t.split(/\s+/).length / 200 * 60))} sec`], '🔤'));
  });
  def('countdown', 'UTILITY', 'Days to a date (.countdown 2027-12-31)', async (ctx) => {
    const m = ctx.text.match(/(\d{4})-(\d{1,2})-(\d{1,2})/) || ctx.text.match(/(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})/);
    if (!m) return ctx.reply(usage('.countdown YYYY-MM-DD', '.countdown 2027-12-31'));
    const target = m[1].length === 4 ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(+m[3], +m[2] - 1, +m[1]);
    const days = Math.ceil((target - new Date(new Date().toDateString())) / 864e5);
    await ctx.reply(box('COUNTDOWN', [`🎯 ${target.toDateString()}`, days > 0 ? `⏳ আর *${days} দিন* বাকি` : days === 0 ? '🎉 *আজই সেই দিন!*' : `📅 ${-days} দিন আগে হয়ে গেছে`], '⏳'));
  });
  def('worldclock', 'UTILITY', 'World time now', async (ctx) => {
    const zones = [['🇮🇳 India', 'Asia/Kolkata'], ['🇧🇩 Bangladesh', 'Asia/Dhaka'], ['🇦🇪 Dubai', 'Asia/Dubai'], ['🇸🇦 Saudi', 'Asia/Riyadh'], ['🇬🇧 London', 'Europe/London'], ['🇺🇸 New York', 'America/New_York'], ['🇯🇵 Tokyo', 'Asia/Tokyo']];
    const lines = zones.map(([n, z]) => `${n}: *${new Date().toLocaleTimeString('en-IN', { timeZone: z, hour: '2-digit', minute: '2-digit', hour12: true })}*`);
    await ctx.reply(box('WORLD CLOCK', lines, '🌍'));
  });
  def('book', 'INFO', 'Book search (.book atomic habits)', async (ctx) => {
    const q = ctx.text.trim(); if (!q) return ctx.reply(usage('.book <book name>', '.book atomic habits'));
    const j = await fetchJSON('https://openlibrary.org/search.json?limit=3&fields=title,author_name,first_publish_year,ratings_average&q=' + encodeURIComponent(q));
    if (!j?.docs?.length) return ctx.reply(err('Book পেলাম না।'));
    await ctx.reply(box('BOOK SEARCH', j.docs.map(b => `📚 *${b.title}*\n┃ ✍️ ${(b.author_name || []).join(', ') || '—'} • ${b.first_publish_year || '—'}${b.ratings_average ? ' • ⭐ ' + b.ratings_average.toFixed(1) : ''}`), '📚'));
  });
  def('dns', 'TOOLS', 'DNS lookup (.dns google.com)', async (ctx) => {
    const domain = (ctx.text.trim().toLowerCase().match(/[a-z0-9.-]+\.[a-z]{2,}/) || [])[0];
    if (!domain) return ctx.reply(usage('.dns <domain>', '.dns google.com'));
    const [a, mx, ns] = await Promise.all(['A', 'MX', 'NS'].map(t => fetchJSON(`https://dns.google/resolve?name=${domain}&type=${t}`).catch(() => null)));
    const get = (j) => (j?.Answer || []).map(x => x.data).slice(0, 4);
    if (!get(a).length) return ctx.reply(err('DNS record পেলাম না — domain ঠিক আছে তো?'));
    await ctx.reply(box('DNS • ' + domain, [`🌐 A: ${get(a).join(', ')}`, ...(get(mx).length ? [`📧 MX: ${get(mx).join(' | ')}`] : []), ...(get(ns).length ? [`🖥️ NS: ${get(ns).join(', ')}`] : [])], '🌐'));
  });
}
module.exports = { register, saveQuoted, mediaKind, unwrap };
