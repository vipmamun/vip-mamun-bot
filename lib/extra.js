// Extra premium features for VIP MAMUN Bot (registered from commands.js)
const store = require('./store');
const { aiText, aiImageBuffer, fetchTimeout } = require('./ai');
const { heavy, image: imageQueue, ai: aiQueue } = require('./queue');
const { box, loading, usage } = require('./style');
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const num = (jid) => (jid || '').split('@')[0].split(':')[0];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const userId = (ctx) => ctx.senderNumber || num(ctx.sender);
const levelOf = (xp) => Math.floor(Math.sqrt(xp / 100)) + 1;

async function aiReply(ctx, prompt, system) {
  if (!prompt) {
    if (['ai','gpt','copilot','ask'].includes(ctx.cmd)) {
      return ctx.reply('🤖 *VIP MAMUN Bot AI*\n\nQuestion লিখে মারো, যেকোনো ভাষায়:\n• .ai তুমি কে?\n• .ai Bangladesh er rajdhani kothay?\n• .ai Write a sad caption\n• .ai একটা গল্প বলো');
    }
    return ctx.reply(`Usage: ${ctx.config.prefix}${ctx.cmd} <text>`);
  }
  await ctx.sock.sendPresenceUpdate?.('composing', ctx.jid).catch(() => {});
  try {
    const out = await aiQueue.run(() => aiText(prompt, system ? { system } : {}));
    await ctx.reply(out.slice(0, 3500));
  } catch {
    await ctx.reply('🤖 AI is busy right now, try again in a minute.');
  }
}

function register(def, { targetOf }) {
  // ---------- AI ----------
  const aiCmd = (name) => def(name, 'AI', 'AI chat, any language (.ai <question>)', (ctx) =>
    aiReply(ctx, ctx.text, 'You are VIP MAMUN Bot AI, friendly and smart. Reply in the same language as the user (Bengali/English/Hindi/Urdu). Keep answers helpful and not too long.'));
  aiCmd('ai'); aiCmd('gpt'); aiCmd('copilot'); aiCmd('ask');
  def('image', 'AI', 'AI image from text, any language (.img <text>)', async (ctx) => {
    if (!ctx.text) return ctx.reply(box('AI IMAGE', ['🎨 *.img <কি আঁকবো>* — যেকোনো ভাষায়!', '💡 Example: *.img একটি সুন্দর বিড়াল*', '🔎 Image search চাইলে: *.gimg <keyword>*'], '🎨'));
    await ctx.reply(loading(`🎨 Image বানাচ্ছি: *${ctx.text}*`));
    try {
      const { buffer, source } = await imageQueue.run(() => aiImageBuffer(ctx.text));
      const note = source === 'photo' ? '\n⚠️ AI image server busy, তাই একটা photo পাঠালাম। একটু পরে আবার .img মারলে AI image আসবে।' : '';
      await ctx.sock.sendMessage(ctx.jid, { image: buffer, caption: `🎨 *${ctx.text}*${note}\n👑 VIP MAMUN Bot AI 💎` });
    } catch (e) {
      console.error('[img]', e.message);
      await ctx.reply(box('AI IMAGE', ['❌ Image AI এখন busy/rate-limited।', '💡 ১ মিনিট পরে আবার *.img* মারো King।'], '🎨'));
    }
  });
  def('summarize', 'AI', 'Summarize text (.summarize <text> or reply)', (ctx) => {
    const src = ctx.text || ctx.quoted?.conversation || ctx.quoted?.extendedTextMessage?.text || '';
    return aiReply(ctx, src ? `Summarize this in short bullet points:\n${src}` : '', 'You summarize text clearly.');
  });
  def('grammar', 'AI', 'Fix grammar (.grammar <text>)', (ctx) =>
    aiReply(ctx, ctx.text ? `Fix grammar and spelling, return only corrected text plus one line explanation:\n${ctx.text}` : '', 'You are a grammar expert.'));
  def('caption', 'AI', 'Instagram caption ideas (.caption <topic>)', (ctx) =>
    aiReply(ctx, ctx.text ? `Write 5 premium Instagram captions with emojis about: ${ctx.text}` : '', 'You write viral Instagram captions.'));
  def('bio', 'AI', 'Premium bio maker (.bio <about you>)', (ctx) =>
    aiReply(ctx, ctx.text ? `Write 5 stylish premium Instagram bios (short lines, emojis) for: ${ctx.text}` : '', 'You write premium Instagram bios.'));
  def('hashtag', 'AI', 'Hashtags (.hashtag <topic>)', async (ctx) => {
    if (!ctx.text) return ctx.reply('Usage: .hashtag <topic>');
    const base = ctx.text.toLowerCase().replace(/[^a-z0-9 ]/g, '').split(/\s+/).filter(Boolean);
    const tags = [...new Set([...base, base.join(''), 'viral', 'trending', 'reels', 'instagram', 'explore', 'vipmamun', 'darkestworld'])].filter(Boolean);
    await ctx.reply(tags.map((t) => '#' + t).join(' '));
  });
  def('wallpaper', 'MEDIA', 'AI wallpaper (.wallpaper <theme>)', async (ctx) => {
    const theme = ctx.text || pick(['anime girl under moon', 'dark king throne', 'neon city rain', 'mountain sunset', 'galaxy astronaut']);
    await ctx.reply(loading(`🖼️ Wallpaper বানাচ্ছি: *${theme}*`));
    try {
      const { buffer } = await imageQueue.run(() => aiImageBuffer(theme + ', stunning phone wallpaper, vertical, ultra detailed'));
      await ctx.sock.sendMessage(ctx.jid, { image: buffer, caption: `🖼️ *Wallpaper:* ${theme}\n👑 VIP MAMUN Bot 💎` });
    } catch { await ctx.reply(box('WALLPAPER', ['❌ Wallpaper AI busy, একটু পরে try করো।'], '🖼️')); }
  });

  // ---------- FUN: .hack joke ----------
  def('hack', 'FUN', 'Fake hack prank (joke)', async (ctx) => {
    const target = targetOf(ctx);
    const who = target ? '@' + num(target) : (ctx.text || 'your phone');
    const bar = (p) => '█'.repeat(Math.round(p / 10)) + '░'.repeat(10 - Math.round(p / 10));
    const steps = [
      `☠️ *DARKNET TERMINAL v6.6.6*\n🎯 Target: ${who}\n🔌 Connecting to device...`,
      `☠️ Bypassing firewall...\n[${bar(10)}] 10%`,
      `🔓 Password cracked: ********\n[${bar(20)}] 20%`,
      `📂 Accessing gallery & files...\n[${bar(30)}] 30%`,
      `📸 Camera activated...\n[${bar(40)}] 40%`,
      `🎤 Microphone listening...\n[${bar(50)}] 50%`,
      `📍 Location traced...\n[${bar(60)}] 60%`,
      `💬 Reading WhatsApp chats...\n[${bar(70)}] 70%`,
      `🏦 Bank details copied...\n[${bar(80)}] 80%`,
      `☁️ Uploading data to dark server...\n[${bar(90)}] 90%`,
      `☠️ *YOUR PHONE IS HACKED!* ☠️\n[${bar(100)}] 100%\n💀 All data stolen by VIP MAMUN 💀`,
      `😂😂😂\n\n🎉 *It's just a joke!* 🎉\nYour phone is totally safe, King 👑\n— VIP MAMUN Bot`,
    ];
    let key = null;
    try {
      const sent = await ctx.sock.sendMessage(ctx.jid, { text: steps[0], mentions: target ? [target] : [] });
      key = sent?.key;
    } catch { await ctx.reply(steps[0]); }
    for (let i = 1; i < steps.length; i++) {
      await sleep(800);
      try {
        if (key) await ctx.sock.sendMessage(ctx.jid, { text: steps[i], edit: key });
        else await ctx.reply(steps[i]);
      } catch { await ctx.reply(steps[i]).catch(() => {}); key = null; }
    }
  });

  // ---------- ANTICALL ----------
  def('anticall', 'OWNER', 'Reject incoming calls (.anticall on/off)', async (ctx) => {
    const v = (ctx.args[0] || '').toLowerCase();
    const key = 'anticall:' + (ctx.botPhone || 'main');
    if (!['on', 'off'].includes(v)) return ctx.reply(`📵 Anti-call is *${store.getSetting(key, false) ? 'ON' : 'OFF'}*. Usage: .anticall on/off`);
    store.setSetting(key, v === 'on');
    await ctx.reply(v === 'on' ? '📵 Anti-call *ON* — incoming WhatsApp calls will be auto-rejected.' : '📞 Anti-call *OFF* — calls will ring normally.');
  }, { owner: true });

  // ---------- TTS ----------
  def('tts', 'MEDIA', 'Text to voice (.tts <text>)', async (ctx) => {
    if (!ctx.text) return ctx.reply('🔊 Usage: .tts <text> (any language)');
    const lang = /[\u0980-\u09FF]/.test(ctx.text) ? 'bn' : /[\u0900-\u097F]/.test(ctx.text) ? 'hi' : /[\u0600-\u06FF]/.test(ctx.text) ? 'ur' : 'en';
    try {
      const buf = await heavy.run(async () => {
        const res = await fetchTimeout(`https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${lang}&q=${encodeURIComponent(ctx.text.slice(0, 180))}`, {}, 30000);
        if (!res.ok) throw new Error('tts ' + res.status);
        return Buffer.from(await res.arrayBuffer());
      });
      await ctx.sock.sendMessage(ctx.jid, { audio: buf, mimetype: 'audio/mpeg', ptt: true });
    } catch { await ctx.reply('❌ Voice maker busy, try again.'); }
  });

  // ---------- PERSONAL: note/todo/expense/remind ----------
  def('note', 'TOOLS', 'Notes (.note add <text> / list / del <n>)', async (ctx) => {
    const u = store.getUser(userId(ctx));
    const sub = (ctx.args[0] || 'list').toLowerCase();
    if (sub === 'add') { const t = ctx.args.slice(1).join(' '); if (!t) return ctx.reply('Usage: .note add <text>'); u.notes.push(t); store.save(); return ctx.reply(`📝 Note saved (${u.notes.length}).`); }
    if (sub === 'del') { const i = parseInt(ctx.args[1], 10) - 1; if (u.notes[i] === undefined) return ctx.reply('❌ No such note.'); u.notes.splice(i, 1); store.save(); return ctx.reply('🗑️ Note deleted.'); }
    if (!u.notes.length) return ctx.reply('📝 No notes yet. Add: .note add <text>');
    await ctx.reply('📝 *Your notes:*\n' + u.notes.map((n, i) => `${i + 1}. ${n}`).join('\n'));
  });
  def('todo', 'TOOLS', 'To-do list (.todo add <task> / list / done <n>)', async (ctx) => {
    const u = store.getUser(userId(ctx));
    const sub = (ctx.args[0] || 'list').toLowerCase();
    if (sub === 'add') { const t = ctx.args.slice(1).join(' '); if (!t) return ctx.reply('Usage: .todo add <task>'); u.todos.push(t); store.save(); return ctx.reply(`✅ Task added (${u.todos.length}).`); }
    if (sub === 'done' || sub === 'del') { const i = parseInt(ctx.args[1], 10) - 1; if (u.todos[i] === undefined) return ctx.reply('❌ No such task.'); const [t] = u.todos.splice(i, 1); store.save(); return ctx.reply(`🎉 Done: ${t}`); }
    if (!u.todos.length) return ctx.reply('✅ No tasks. Add: .todo add <task>');
    await ctx.reply('📌 *Your tasks:*\n' + u.todos.map((n, i) => `${i + 1}. ${n}`).join('\n'));
  });
  def('expense', 'TOOLS', 'Expense tracker (.expense add 500 food / list / total)', async (ctx) => {
    const u = store.getUser(userId(ctx));
    const sub = (ctx.args[0] || 'list').toLowerCase();
    if (sub === 'add') {
      const amt = parseFloat(ctx.args[1]);
      if (!amt) return ctx.reply('Usage: .expense add <amount> <what>');
      u.expenses.push({ amt, what: ctx.args.slice(2).join(' ') || 'expense', at: Date.now() }); store.save();
      return ctx.reply(`💸 Added ₹${amt}. Total: ₹${u.expenses.reduce((a, e) => a + e.amt, 0)}`);
    }
    if (sub === 'clear') { u.expenses = []; store.save(); return ctx.reply('🧹 Expenses cleared.'); }
    if (!u.expenses.length) return ctx.reply('💸 No expenses. Add: .expense add 500 food');
    const total = u.expenses.reduce((a, e) => a + e.amt, 0);
    await ctx.reply('💸 *Expenses:*\n' + u.expenses.slice(-15).map((e) => `• ₹${e.amt} — ${e.what}`).join('\n') + `\n\n🧮 *Total: ₹${total}*`);
  });
  def('remind', 'TOOLS', 'Reminder (.remind 10m <text> / 1h / 30s)', async (ctx) => {
    const m = (ctx.args[0] || '').match(/^(\d+)(s|m|h)$/i);
    const text = ctx.args.slice(1).join(' ');
    if (!m || !text) return ctx.reply('⏰ Usage: .remind 10m Drink water  (s=seconds, m=minutes, h=hours)');
    const ms = Math.min(parseInt(m[1], 10) * { s: 1000, m: 60000, h: 3600000 }[m[2].toLowerCase()], 24 * 3600000);
    const { sock, jid, sender } = ctx;
    setTimeout(() => { sock.sendMessage(jid, { text: `⏰ *Reminder* @${num(sender)}: ${text}`, mentions: [sender] }).catch(() => {}); }, ms).unref?.();
    await ctx.reply(`⏰ Reminder set for ${m[1]}${m[2]}: ${text}`);
  });

  // ---------- INFO: currency/gold/cricket/forecast/github/anime ----------
  def('currency', 'INFO', 'Currency convert (.currency 100 USD INR)', async (ctx) => {
    const amt = parseFloat(ctx.args[0]) || 1;
    const from = (ctx.args[1] || 'USD').toUpperCase();
    const to = (ctx.args[2] || 'INR').toUpperCase();
    try {
      const j = await (await fetchTimeout(`https://api.frankfurter.dev/v1/latest?base=${from}&symbols=${to}`, {}, 15000)).json();
      const rate = j.rates?.[to];
      if (!rate) throw new Error('bad currency');
      await ctx.reply(`💱 ${amt} ${from} = *${(amt * rate).toFixed(2)} ${to}*\n(1 ${from} = ${rate} ${to}, ${j.date})`);
    } catch { await ctx.reply('❌ Use valid codes: .currency 100 USD INR'); }
  });
  def('gold', 'INFO', 'Gold & silver price', async (ctx) => {
    try {
      const [g, s] = await Promise.all([
        fetchTimeout('https://api.gold-api.com/price/XAU', {}, 15000).then((r) => r.json()),
        fetchTimeout('https://api.gold-api.com/price/XAG', {}, 15000).then((r) => r.json()),
      ]);
      const perGramINR = (usdOz) => (usdOz / 31.1035 * 93).toFixed(0);
      await ctx.reply(`🥇 *Gold:* $${g.price.toFixed(2)}/oz (~₹${perGramINR(g.price)}/gram)\n🥈 *Silver:* $${s.price.toFixed(2)}/oz (~₹${perGramINR(s.price)}/gram)\n🕐 ${g.updatedAtReadable || ''}`);
    } catch { await ctx.reply('❌ Gold price unavailable right now.'); }
  });
  async function googleNews(q, n = 5) {
    const res = await fetchTimeout(`https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-IN&gl=IN&ceid=IN:en`, {}, 20000);
    const xml = await res.text();
    const items = [...xml.matchAll(/<item>[\s\S]*?<title>([\s\S]*?)<\/title>[\s\S]*?<link>([\s\S]*?)<\/link>/g)].slice(0, n);
    return items.map((m) => ({ title: m[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim(), link: m[2].trim() }));
  }
  def('cricket', 'INFO', 'Cricket latest scores/news', async (ctx) => {
    try {
      const items = await googleNews('cricket live score ' + (ctx.text || 'India'), 5);
      if (!items.length) throw new Error('none');
      await ctx.reply('🏏 *Cricket latest:*\n\n' + items.map((i, x) => `${x + 1}. ${i.title}`).join('\n\n'));
    } catch { await ctx.reply('🏏 Cricket: https://www.google.com/search?q=cricket+live+score'); }
  });
  def('forecast', 'INFO', '3-day weather forecast (.forecast <city>)', async (ctx) => {
    const city = ctx.text || 'Kolkata';
    try {
      const j = await (await fetchTimeout(`https://wttr.in/${encodeURIComponent(city)}?format=j1`, {}, 20000)).json();
      const days = j.weather.slice(0, 3).map((d) => `📅 ${d.date}: ${d.hourly[4]?.weatherDesc?.[0]?.value || ''} 🌡️ ${d.mintempC}°C – ${d.maxtempC}°C`);
      await ctx.reply(`🌤️ *${city} forecast:*\n` + days.join('\n'));
    } catch { await ctx.reply('❌ Forecast unavailable. Try .weather <city>'); }
  });
  def('github', 'SEARCH', 'GitHub user info (.github <username>)', async (ctx) => {
    const user = (ctx.args[0] || 'vipmamun').replace(/[^a-zA-Z0-9-]/g, '');
    try {
      const j = await (await fetchTimeout(`https://api.github.com/users/${user}`, {}, 15000)).json();
      if (!j.login) throw new Error('not found');
      await ctx.reply(`🐙 *${j.name || j.login}* (@${j.login})\n📝 ${j.bio || '—'}\n📦 Repos: ${j.public_repos} | 👥 Followers: ${j.followers} | Following: ${j.following}\n🔗 ${j.html_url}`);
    } catch { await ctx.reply('❌ GitHub user not found.'); }
  });
  def('anime', 'ANIME', 'Anime search (.anime <name>)', async (ctx) => {
    if (!ctx.text) return ctx.reply('Usage: .anime <name>');
    try {
      const j = await (await fetchTimeout(`https://api.jikan.moe/v4/anime?q=${encodeURIComponent(ctx.text)}&limit=3`, {}, 20000)).json();
      if (!j.data?.length) throw new Error('none');
      await ctx.reply(j.data.map((a) => `🌸 *${a.title}* ⭐${a.score || '?'}\n📺 ${a.episodes || '?'} eps | ${a.status}\n${(a.synopsis || '').slice(0, 180)}...`).join('\n\n'));
    } catch { await ctx.reply('❌ Anime not found.'); }
  });

  // ---------- GROUP: antibadword ----------
  def('antibadword', 'GROUP', 'Anti bad-word (.antibadword on/off/add <word>)', async (ctx) => {
    const g = store.getGroup(ctx.jid);
    const sub = (ctx.args[0] || '').toLowerCase();
    if (sub === 'on' || sub === 'off') { g.antibadword = sub === 'on'; store.save(); return ctx.reply(`🤬 Anti bad-word *${sub.toUpperCase()}*`); }
    if (sub === 'add') { const w = ctx.args.slice(1).join(' ').toLowerCase(); if (!w) return ctx.reply('Usage: .antibadword add <word>'); g.badwords.push(w); g.antibadword = true; store.save(); return ctx.reply(`✅ Bad word added. Total: ${g.badwords.length}`); }
    if (sub === 'list') return ctx.reply(`🤬 Bad words (${g.badwords.length}): ${g.badwords.join(', ') || 'none'}`);
    await ctx.reply('Usage: .antibadword on/off | add <word> | list');
  }, { group: true, admin: true });

  // ---------- LEVEL / DAILY / QUIZ / MATH ----------
  def('level', 'FUN', 'Your level & XP', async (ctx) => {
    const u = store.getUser(userId(ctx));
    const lvl = levelOf(u.xp);
    const next = Math.pow(lvl, 2) * 100;
    await ctx.reply(`⭐ *${ctx.pushName}*\n🏆 Level: *${lvl}*\n✨ XP: ${u.xp} (next level at ${next})\n🪙 Coins: ${u.coins}`);
  });
  def('leaderboard', 'FUN', 'Top users by XP', async (ctx) => {
    const rows = Object.entries(store.allUsers()).sort((a, b) => b[1].xp - a[1].xp).slice(0, 10);
    if (!rows.length) return ctx.reply('🏆 No one yet — use commands to earn XP!');
    await ctx.reply('🏆 *Leaderboard*\n' + rows.map(([id, u], i) => `${i + 1}. ${u.name || '+' + id} — Lv.${levelOf(u.xp)} (${u.xp} XP, 🪙${u.coins})`).join('\n'));
  });
  def('daily', 'FUN', 'Daily coin reward', async (ctx) => {
    const u = store.getUser(userId(ctx));
    const now = Date.now();
    if (now - u.lastDaily < 20 * 3600000) {
      const h = Math.ceil((20 * 3600000 - (now - u.lastDaily)) / 3600000);
      return ctx.reply(`🎁 Already claimed today. Come back in ~${h}h. 🪙 Coins: ${u.coins}`);
    }
    const reward = 50 + Math.floor(Math.random() * 150);
    u.coins += reward; u.xp += 20; u.lastDaily = now; store.save();
    await ctx.reply(`🎁 Daily reward: *+${reward} coins* 🪙\nBalance: ${u.coins} coins`);
  });
  const QUIZ = [
    ['Capital of India?', 'new delhi'], ['2 + 2 x 2 = ?', '6'], ['Largest planet?', 'jupiter'],
    ['Water chemical formula?', 'h2o'], ['Who wrote Romeo and Juliet?', 'shakespeare'],
    ['Fastest land animal?', 'cheetah'], ['Capital of West Bengal?', 'kolkata'],
    ['How many days in a leap year?', '366'], ['First prime number?', '2'], ['Color of sky on clear day?', 'blue'],
  ];
  const quizGames = new Map();
  def('quiz', 'GAMES', 'Quiz game (.quiz / .quiz <answer>)', async (ctx) => {
    const key = ctx.jid + ':' + userId(ctx);
    const cur = quizGames.get(key);
    if (cur && ctx.text) {
      quizGames.delete(key);
      if (ctx.text.toLowerCase().includes(cur[1])) {
        const u = store.getUser(userId(ctx)); u.coins += 30; u.xp += 15; store.save();
        return ctx.reply(`🎉 Correct! +30 coins 🪙 (balance ${u.coins})`);
      }
      return ctx.reply(`❌ Wrong. Answer was: *${cur[1]}*`);
    }
    const q = pick(QUIZ);
    quizGames.set(key, q);
    await ctx.reply(`🧠 *Quiz:* ${q[0]}\nAnswer: .quiz <your answer>`);
  });
  const mathGames = new Map();
  def('math', 'GAMES', 'Math game (.math / .math <answer>)', async (ctx) => {
    const key = ctx.jid + ':' + userId(ctx);
    const cur = mathGames.get(key);
    if (cur !== undefined && ctx.text) {
      mathGames.delete(key);
      if (parseFloat(ctx.text) === cur) {
        const u = store.getUser(userId(ctx)); u.coins += 20; u.xp += 10; store.save();
        return ctx.reply(`🎉 Correct! +20 coins 🪙 (balance ${u.coins})`);
      }
      return ctx.reply(`❌ Wrong. Answer was *${cur}*`);
    }
    const a = 2 + Math.floor(Math.random() * 48), b = 2 + Math.floor(Math.random() * 12);
    const op = pick(['+', '-', 'x']);
    const ans = op === '+' ? a + b : op === '-' ? a - b : a * b;
    mathGames.set(key, ans);
    await ctx.reply(`🧮 *Math:* ${a} ${op} ${b} = ?\nAnswer: .math <number>`);
  });

  // ---------- TOOLS: convert/bmi/age/qrcode/time ----------
  def('convert', 'CONVERTER', 'Unit convert (.convert 10 km mi)', async (ctx) => {
    const v = parseFloat(ctx.args[0]);
    const from = (ctx.args[1] || '').toLowerCase(), to = (ctx.args[2] || '').toLowerCase();
    const table = { km: 1000, m: 1, cm: 0.01, mi: 1609.34, ft: 0.3048, kg: 1, g: 0.001, lb: 0.4536 };
    if (!v || !table[from] || !table[to]) return ctx.reply('Usage: .convert 10 km mi  (km m cm mi ft kg g lb)');
    const len = ['km', 'm', 'cm', 'mi', 'ft'], mass = ['kg', 'g', 'lb'];
    if (len.includes(from) !== len.includes(to)) return ctx.reply('❌ Cannot convert length to weight.');
    await ctx.reply(`🔄 ${v} ${from} = *${(v * table[from] / table[to]).toFixed(4)} ${to}*`);
  });
  def('bmi', 'TOOLS', 'BMI calculator (.bmi <kg> <cm>)', async (ctx) => {
    const kg = parseFloat(ctx.args[0]), cm = parseFloat(ctx.args[1]);
    if (!kg || !cm) return ctx.reply('Usage: .bmi 65 170  (weight kg, height cm)');
    const bmi = kg / Math.pow(cm / 100, 2);
    const cat = bmi < 18.5 ? 'Underweight' : bmi < 25 ? 'Healthy ✅' : bmi < 30 ? 'Overweight' : 'Obese';
    await ctx.reply(`⚖️ BMI: *${bmi.toFixed(1)}* — ${cat}`);
  });
  def('age', 'TOOLS', 'Age calculator (.age YYYY-MM-DD)', async (ctx) => {
    const d = new Date(ctx.args[0] || '');
    if (isNaN(d)) return ctx.reply('Usage: .age 2008-05-20');
    const now = new Date();
    let years = now.getFullYear() - d.getFullYear();
    if (now < new Date(now.getFullYear(), d.getMonth(), d.getDate())) years--;
    const days = Math.floor((now - d) / 86400000);
    await ctx.reply(`🎂 Age: *${years} years* (${days.toLocaleString()} days old)`);
  });
  def('qrcode', 'TOOLS', 'QR code image (.qrcode <text>)', async (ctx) => {
    if (!ctx.text) return ctx.reply('Usage: .qrcode <text or link>');
    try {
      await ctx.sock.sendMessage(ctx.jid, {
        image: { url: `https://api.qrserver.com/v1/create-qr-code/?size=512x512&data=${encodeURIComponent(ctx.text)}` },
        caption: `🔳 QR: ${ctx.text}`,
      });
    } catch { await ctx.reply('❌ QR failed.'); }
  });
  def('time', 'INFO', 'World time (.time)', async (ctx) => {
    const zones = [['🇮🇳 India', 'Asia/Kolkata'], ['🇧🇩 Bangladesh', 'Asia/Dhaka'], ['🇵🇰 Pakistan', 'Asia/Karachi'], ['🇦🇪 Dubai', 'Asia/Dubai'], ['🇬🇧 London', 'Europe/London'], ['🇺🇸 New York', 'America/New_York']];
    const lines = zones.map(([label, tz]) => `${label}: ${new Date().toLocaleString('en-IN', { timeZone: tz, hour: '2-digit', minute: '2-digit', day: '2-digit', month: 'short', hour12: true })}`);
    await ctx.reply('🕐 *World Time*\n' + lines.join('\n'));
  });
  def('ip', 'TOOLS', 'IP info (.ip <address>)', async (ctx) => {
    const ip = (ctx.args[0] || '').trim();
    if (!ip) return ctx.reply('Usage: .ip 8.8.8.8');
    try {
      const j = await (await fetchTimeout(`https://ipapi.co/${encodeURIComponent(ip)}/json/`, {}, 15000)).json();
      if (j.error) throw new Error(j.reason || 'bad ip');
      await ctx.reply(`🌐 *${j.ip}*\n📍 ${j.city}, ${j.region}, ${j.country_name}\n🏢 ${j.org || ''}`);
    } catch { await ctx.reply('❌ IP lookup failed.'); }
  });
  return { googleNews };
}

module.exports = { register };
