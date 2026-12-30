// Command registry for VIP MAMUN Bot. Each command: { cat, desc, owner?, admin?, group?, run(ctx) }
// ctx: { sock, jid, sender, isGroup, isAdmin, isOwner, args, text, quoted, mentioned, reply, config, store, startedAt }
const store = require('./store');

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const num = (jid) => (jid || '').split('@')[0].split(':')[0];
const toJid = (raw) => {
  const d = String(raw || '').replace(/\D/g, '');
  return d ? `${d}@s.whatsapp.net` : null;
};
const targetOf = (ctx) => ctx.mentioned[0] || toJid(ctx.args[0]) || ctx.quotedSender || null;

function safeCalc(expr) {
  if (!/^[0-9+\-*/(). %^]+$/.test(expr)) throw new Error('Only numbers and + - * / ( ) % ^ allowed');
  const js = expr.replace(/\^/g, '**');
  // charset is strictly validated above, no identifiers can appear
  const val = Function(`"use strict"; return (${js})`)();
  if (typeof val !== 'number' || !isFinite(val)) throw new Error('Invalid result');
  return Math.round(val * 1e10) / 1e10;
}

const FONTS = {
  bold: (s) => s.replace(/[a-zA-Z0-9]/g, (c) => {
    const o = c.charCodeAt(0);
    if (c >= 'A' && c <= 'Z') return String.fromCodePoint(0x1d400 + o - 65);
    if (c >= 'a' && c <= 'z') return String.fromCodePoint(0x1d41a + o - 97);
    return String.fromCodePoint(0x1d7ce + o - 48);
  }),
  mono: (s) => s.replace(/[a-zA-Z0-9]/g, (c) => {
    const o = c.charCodeAt(0);
    if (c >= 'A' && c <= 'Z') return String.fromCodePoint(0x1d670 + o - 65);
    if (c >= 'a' && c <= 'z') return String.fromCodePoint(0x1d68a + o - 97);
    return String.fromCodePoint(0x1d7f6 + o - 48);
  }),
  smallcaps: (s) => s.toLowerCase().replace(/[a-z]/g, (c) => 'ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡxʏᴢ'[c.charCodeAt(0) - 97]),
  circled: (s) => s.replace(/[a-zA-Z]/g, (c) => {
    const o = c.toLowerCase().charCodeAt(0) - 97;
    return String.fromCodePoint(0x24d0 + o);
  }),
};

const ANIME_QUOTES = [
  '“Hard work is worthless for those that don’t believe in themselves.” — Naruto',
  '“A lesson without pain is meaningless.” — Edward Elric',
  '“Whatever you lose, you’ll find it again. But what you throw away you’ll never get back.” — Kenshin',
  '“If you don’t take risks, you can’t create a future!” — Monkey D. Luffy',
  '“The world isn’t perfect. But it’s there for us, doing the best it can.” — Roy Mustang',
  '“People’s lives don’t end when they die. It ends when they lose faith.” — Itachi Uchiha',
];
const ANIME_CHARS = ['Naruto 🍥', 'Luffy 🏴‍☠️', 'Goku 🔥', 'Levi ⚔️', 'Gojo 😎', 'Tanjiro 🌊', 'Zoro 🗡️', 'Saitama 👊'];
const TRUTHS = ['What is your biggest fear?', 'Who was your first crush?', 'What is a secret you never told anyone?', 'What is your most embarrassing moment?'];
const DARES = ['Send a voice note singing your favourite song 🎤', 'Change your DP for 1 hour 🖼️', 'Text your crush “hi” right now 😏', 'Do 20 push-ups and send proof 💪'];
const REACTIONS = {
  hug: '🤗 gives a warm hug to', kiss: '😘 blows a kiss to', slap: '👋 slaps', pat: '🫳 pats',
  poke: '👉 pokes', wave: '👋 waves at', wink: '😉 winks at', smile: '😊 smiles at',
  laugh: '😂 laughs with', cry: '😭 cries with', dance: '💃 dances with', clap: '👏 claps for',
  angry: '😠 is angry at', blush: '😳 blushes at', bonk: '🔨 bonks', bite: '🦷 bites',
  cuddle: '🥰 cuddles', highfive: '🙌 high-fives', handshake: '🤝 shakes hands with',
  punch: '👊 punches', salute: '🫡 salutes', shocked: '😱 is shocked by', shrug: '🤷 shrugs at',
  stare: '👀 stares at', thumbsup: '👍 gives thumbs up to', tickle: '🤭 tickles', yawn: '🥱 yawns at',
  happy: '😄 is happy with', confused: '😕 is confused by', baka: '😤 calls baka to',
};

const commands = new Map();
function def(name, cat, desc, run, opts = {}) {
  commands.set(name, { name, cat, desc, run, ...opts });
}
function alias(name, of) { const c = commands.get(of); if (c) commands.set(name, { ...c, name, aliasOf: of }); }

// ---------- GENERAL ----------
def('menu', 'GENERAL', 'Show bot menu', async (ctx) => {
  const { buildMenu } = require('./menu');
  await ctx.reply(buildMenu(ctx.config, commands, ctx.pushName));
});
def('alive', 'GENERAL', 'Check bot is alive', async (ctx) => ctx.reply(`✅ *${ctx.config.botName}* is alive!\n👑 Owner: ${ctx.config.ownerName}\n⚡ Mode: ${store.getSetting('mode', ctx.config.mode).toUpperCase()}`));
def('ping', 'GENERAL', 'Ping / speed', async (ctx) => {
  const t = Date.now();
  await ctx.reply('🏓 Pong!');
  await ctx.reply(`⚡ Speed: ${Date.now() - t} ms`);
});
def('uptime', 'GENERAL', 'Bot uptime', async (ctx) => {
  const s = Math.floor((Date.now() - ctx.startedAt) / 1000);
  await ctx.reply(`⏱️ Uptime: ${Math.floor(s / 3600)}h ${Math.floor(s % 3600 / 60)}m ${s % 60}s`);
});
def('owner', 'GENERAL', 'Bot owner', async (ctx) => ctx.reply(`👑 Owner / Developer: *${ctx.config.ownerName}*`));
def('list', 'GENERAL', 'List commands', async (ctx) => ctx.reply([...commands.keys()].map((c) => ctx.config.prefix + c).join('\n')));

// ---------- GROUP ----------
const groupAdmin = { group: true, admin: true };
async function participantAction(ctx, action, verb) {
  const t = targetOf(ctx);
  if (!t) return ctx.reply(`Usage: ${ctx.config.prefix}${ctx.cmd} @user or number`);
  await ctx.sock.groupParticipantsUpdate(ctx.jid, [t], action);
  await ctx.reply(`${verb} @${num(t)}`, [t]);
}
def('kick', 'GROUP', 'Kick a member', (ctx) => participantAction(ctx, 'remove', '🚫 Kicked'), groupAdmin);
def('kickall', 'GROUP', 'Kick all members (owner)', async (ctx) => {
  const meta = await ctx.sock.groupMetadata(ctx.jid);
  const me = ctx.sock.user?.id;
  const targets = meta.participants.map(p=>p.id).filter(id=>id!==me && !id.startsWith(ctx.config.ownerNumber||'___'));
  if (!targets.length) return ctx.reply('No members to kick.');
  await ctx.sock.groupParticipantsUpdate(ctx.jid, targets, 'remove');
  await ctx.reply(`🚫 Kicked all (${targets.length}) members.`);
}, { group: true, owner: true });
def('add', 'GROUP', 'Add a member by number', (ctx) => participantAction(ctx, 'add', '➕ Added'), groupAdmin);
def('promote', 'GROUP', 'Make admin', (ctx) => participantAction(ctx, 'promote', '⭐ Promoted'), groupAdmin);
def('demote', 'GROUP', 'Remove admin', (ctx) => participantAction(ctx, 'demote', '⬇️ Demoted'), groupAdmin);
def('tagall', 'GROUP', 'Tag everyone', async (ctx) => {
  const meta = await ctx.sock.groupMetadata(ctx.jid);
  const ids = meta.participants.map((p) => p.id);
  const msg = ctx.text || '📢 Attention everyone!';
  await ctx.reply(`${msg}\n\n${ids.map((i) => '@' + num(i)).join(' ')}`, ids);
}, groupAdmin);
def('hidetag', 'GROUP', 'Hidden tag everyone', async (ctx) => {
  const meta = await ctx.sock.groupMetadata(ctx.jid);
  await ctx.reply(ctx.text || '👀', meta.participants.map((p) => p.id));
}, groupAdmin);
def('tagadmins', 'GROUP', 'Tag admins', async (ctx) => {
  const meta = await ctx.sock.groupMetadata(ctx.jid);
  const admins = meta.participants.filter((p) => p.admin).map((p) => p.id);
  await ctx.reply(`🛡️ Admins:\n${admins.map((i) => '@' + num(i)).join(' ')}`, admins);
}, { group: true });
def('admins', 'GROUP', 'List admins', async (ctx) => {
  const meta = await ctx.sock.groupMetadata(ctx.jid);
  const admins = meta.participants.filter((p) => p.admin).map((p) => p.id);
  await ctx.reply(`🛡️ Group admins (${admins.length}):\n${admins.map((i) => '• @' + num(i)).join('\n')}`, admins);
}, { group: true });
def('groupinfo', 'GROUP', 'Group information', async (ctx) => {
  const meta = await ctx.sock.groupMetadata(ctx.jid);
  await ctx.reply(`👥 *${meta.subject}*\n🆔 ${meta.id}\n👤 Members: ${meta.participants.length}\n📝 ${meta.desc || 'No description'}`);
}, { group: true });
def('invite', 'GROUP', 'Group invite link', async (ctx) => {
  const code = await ctx.sock.groupInviteCode(ctx.jid);
  await ctx.reply(`🔗 https://chat.whatsapp.com/${code}`);
}, groupAdmin);
def('revoke', 'GROUP', 'Reset invite link', async (ctx) => {
  await ctx.sock.groupRevokeInvite(ctx.jid);
  await ctx.reply('♻️ Invite link reset.');
}, groupAdmin);
def('close', 'GROUP', 'Only admins can message', async (ctx) => { await ctx.sock.groupSettingUpdate(ctx.jid, 'announcement'); await ctx.reply('🔒 Group closed. Only admins can message.'); }, groupAdmin);
def('open', 'GROUP', 'Everyone can message', async (ctx) => { await ctx.sock.groupSettingUpdate(ctx.jid, 'not_announcement'); await ctx.reply('🔓 Group opened. Everyone can message.'); }, groupAdmin);
def('lock', 'GROUP', 'Lock group info edit', async (ctx) => { await ctx.sock.groupSettingUpdate(ctx.jid, 'locked'); await ctx.reply('🔐 Group info locked.'); }, groupAdmin);
def('unlock', 'GROUP', 'Unlock group info edit', async (ctx) => { await ctx.sock.groupSettingUpdate(ctx.jid, 'unlocked'); await ctx.reply('🔓 Group info unlocked.'); }, groupAdmin);

function toggleCmd(name, key, label) {
  def(name, 'GROUP', `${label} on/off`, async (ctx) => {
    const v = (ctx.args[0] || '').toLowerCase();
    if (!['on', 'off'].includes(v)) return ctx.reply(`Usage: ${ctx.config.prefix}${name} on/off`);
    const g = store.getGroup(ctx.jid);
    if (key === 'welcome' || key === 'goodbye') g[key].on = v === 'on';
    else g[key] = v === 'on';
    store.save();
    await ctx.reply(`${v === 'on' ? '✅' : '❌'} ${label} turned *${v.toUpperCase()}*`);
  }, groupAdmin);
}
toggleCmd('antilink', 'antilink', 'Anti-link');
toggleCmd('antispam', 'antispam', 'Anti-spam');
toggleCmd('welcome', 'welcome', 'Welcome message');
toggleCmd('goodbye', 'goodbye', 'Goodbye message');
def('setwelcome', 'GROUP', 'Set welcome text (@user, {group})', async (ctx) => {
  if (!ctx.text) return ctx.reply(`Usage: ${ctx.config.prefix}setwelcome Welcome @user to {group}!`);
  store.getGroup(ctx.jid).welcome = { on: true, text: ctx.text }; store.save();
  await ctx.reply('✅ Welcome message set.');
}, groupAdmin);
def('setgoodbye', 'GROUP', 'Set goodbye text (@user)', async (ctx) => {
  if (!ctx.text) return ctx.reply(`Usage: ${ctx.config.prefix}setgoodbye Goodbye @user!`);
  store.getGroup(ctx.jid).goodbye = { on: true, text: ctx.text }; store.save();
  await ctx.reply('✅ Goodbye message set.');
}, groupAdmin);
def('warn', 'GROUP', 'Warn a member (3 = kick)', async (ctx) => {
  const t = targetOf(ctx);
  if (!t) return ctx.reply(`Usage: ${ctx.config.prefix}warn @user`);
  const g = store.getGroup(ctx.jid);
  g.warns[t] = (g.warns[t] || 0) + 1; store.save();
  await ctx.reply(`⚠️ @${num(t)} warned (${g.warns[t]}/3)`, [t]);
  if (g.warns[t] >= 3) {
    g.warns[t] = 0; store.save();
    await ctx.sock.groupParticipantsUpdate(ctx.jid, [t], 'remove');
    await ctx.reply(`🚫 @${num(t)} kicked after 3 warns.`, [t]);
  }
}, groupAdmin);
def('warncount', 'GROUP', 'Check warns', async (ctx) => {
  const t = targetOf(ctx) || ctx.sender;
  await ctx.reply(`⚠️ @${num(t)} has ${store.getGroup(ctx.jid).warns[t] || 0}/3 warns.`, [t]);
}, { group: true });
def('warnreset', 'GROUP', 'Reset warns', async (ctx) => {
  const t = targetOf(ctx);
  if (t) { delete store.getGroup(ctx.jid).warns[t]; store.save(); }
  await ctx.reply('✅ Warns reset.');
}, groupAdmin);
def('del', 'GROUP', 'Delete quoted message', async (ctx) => {
  if (!ctx.quotedKey) return ctx.reply('Reply to a message with .del');
  await ctx.sock.sendMessage(ctx.jid, { delete: ctx.quotedKey });
}, groupAdmin);

// ---------- GAMES / FUN ----------
def('dice', 'GAMES', 'Roll a dice', async (ctx) => ctx.reply(`🎲 You rolled: *${1 + Math.floor(Math.random() * 6)}*`));
def('coin', 'GAMES', 'Flip a coin', async (ctx) => ctx.reply(`🪙 ${pick(['Heads', 'Tails'])}!`));
def('slots', 'GAMES', 'Slot machine', async (ctx) => {
  const e = ['🍒', '🍋', '🍇', '⭐', '💎', '7️⃣'];
  const r = [pick(e), pick(e), pick(e)];
  await ctx.reply(`🎰 [ ${r.join(' | ')} ]\n${r[0] === r[1] && r[1] === r[2] ? '🎉 JACKPOT!' : r[0] === r[1] || r[1] === r[2] ? '✨ Two of a kind!' : '😢 Try again!'}`);
});
def('truth', 'FUN', 'Truth question', async (ctx) => ctx.reply(`🤔 Truth: ${pick(TRUTHS)}`));
def('dare', 'FUN', 'Dare challenge', async (ctx) => ctx.reply(`🔥 Dare: ${pick(DARES)}`));
def('ship', 'FUN', 'Love percentage', async (ctx) => {
  const t = targetOf(ctx);
  await ctx.reply(`💘 Love meter: *${Math.floor(Math.random() * 101)}%*${t ? ` with @${num(t)}` : ''}`, t ? [t] : []);
});
def('rate', 'FUN', 'Rate something', async (ctx) => ctx.reply(`⭐ ${ctx.text || 'You'}: *${(Math.random() * 10).toFixed(1)}/10*`));
def('8ball', 'FUN', 'Magic 8 ball', async (ctx) => ctx.reply(`🎱 ${pick(['Yes, definitely!', 'No way.', 'Ask again later.', 'Most likely.', 'Very doubtful.', 'Signs point to yes.'])}`));
const tttGames = new Map();
def('tictactoe', 'GAMES', 'Tic-tac-toe vs bot (.tictactoe 1-9)', async (ctx) => {
  let board = tttGames.get(ctx.jid) || Array(9).fill('⬜');
  const pos = parseInt(ctx.args[0], 10) - 1;
  const draw = () => [0, 3, 6].map((i) => board.slice(i, i + 3).join('')).join('\n');
  const win = (s) => [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]].some((l) => l.every((i) => board[i] === s));
  if (!(pos >= 0 && pos < 9) || board[pos] !== '⬜') {
    tttGames.set(ctx.jid, board);
    return ctx.reply(`❌⭕ Tic-Tac-Toe\n${draw()}\nPlay: ${ctx.config.prefix}tictactoe <1-9>`);
  }
  board[pos] = '❌';
  if (win('❌')) { tttGames.delete(ctx.jid); return ctx.reply(`${draw()}\n🎉 You win!`); }
  const free = board.map((v, i) => v === '⬜' ? i : -1).filter((i) => i >= 0);
  if (!free.length) { tttGames.delete(ctx.jid); return ctx.reply(`${draw()}\n🤝 Draw!`); }
  board[pick(free)] = '⭕';
  if (win('⭕')) { tttGames.delete(ctx.jid); return ctx.reply(`${draw()}\n🤖 Bot wins!`); }
  tttGames.set(ctx.jid, board);
  await ctx.reply(`${draw()}\nYour turn: ${ctx.config.prefix}tictactoe <1-9>`);
});

// ---------- ANIME / INFO / AI ----------
def('aquote', 'ANIME', 'Anime quote', async (ctx) => ctx.reply(`🌸 ${pick(ANIME_QUOTES)}`));
def('achar', 'ANIME', 'Random anime character', async (ctx) => ctx.reply(`🎌 Your anime character: *${pick(ANIME_CHARS)}*`));
def('waifu', 'ANIME', 'Waifu (text)', async (ctx) => ctx.reply(`💖 Your waifu today: *${pick(['Rem', 'Asuna', 'Hinata', 'Mikasa', 'Zero Two', 'Nami'])}*`));
def('neko', 'ANIME', 'Neko (text)', async (ctx) => ctx.reply('🐱 Nyaa~ (=^･ω･^=)'));
def('weather', 'INFO', 'Weather of a city', async (ctx) => {
  const city = ctx.text || 'Kolkata';
  try {
    const res = await fetch(`https://wttr.in/${encodeURIComponent(city)}?format=%l:+%C+%t+%h+%w`);
    await ctx.reply(`🌤️ ${await res.text()}`);
  } catch { await ctx.reply('❌ Could not fetch weather right now.'); }
});
def('lyrics', 'INFO', 'Song lyrics search', async (ctx) => ctx.reply(`🎵 Lyrics search: https://www.google.com/search?q=${encodeURIComponent((ctx.text || '') + ' lyrics')}`));
def('wiki', 'SEARCH', 'Wikipedia search', async (ctx) => ctx.reply(`📚 https://en.wikipedia.org/wiki/Special:Search?search=${encodeURIComponent(ctx.text || '')}`));
def('gpt', 'AI', 'AI chat (placeholder)', async (ctx) => ctx.reply('🤖 AI chat needs an API key. Add your OpenAI/Gemini key in config to enable .gpt — meanwhile try .menu!'));
def('copilot', 'AI', 'AI chat (placeholder)', async (ctx) => ctx.reply('🤖 AI chat needs an API key. Add your API key in config to enable it.'));

// ---------- DOWNLOADER (search-link replies, no scraping) ----------
const dl = (name, site) => def(name, 'DOWNLOADER', `${site} search link`, async (ctx) => {
  if (!ctx.text) return ctx.reply(`Usage: ${ctx.config.prefix}${name} <title or link>`);
  const q = encodeURIComponent(ctx.text);
  const urls = {
    YouTube: `https://www.youtube.com/results?search_query=${q}`,
    TikTok: `https://www.tiktok.com/search?q=${q}`,
    Instagram: `https://www.instagram.com/explore/search/keyword/?q=${q}`,
    Facebook: `https://www.facebook.com/search/videos?q=${q}`,
    Pinterest: `https://www.pinterest.com/search/pins/?q=${q}`,
  };
  await ctx.reply(`⬇️ ${site}: ${urls[site] || 'https://www.google.com/search?q=' + q}\nℹ️ Direct downloading needs a downloader API key — this bot gives you the search link.`);
});
dl('song', 'YouTube'); dl('play', 'YouTube'); dl('video', 'YouTube'); dl('ytmp3', 'YouTube'); dl('ytmp4', 'YouTube');
dl('tiktok', 'TikTok'); dl('ig', 'Instagram'); dl('instagram', 'Instagram'); dl('fb', 'Facebook'); dl('facebook', 'Facebook'); dl('pint', 'Pinterest');

// ---------- TOOLS / CONVERTER ----------
def('calc', 'TOOLS', 'Calculator', async (ctx) => {
  try { await ctx.reply(`🧮 ${ctx.text} = *${safeCalc(ctx.text)}*`); }
  catch (e) { await ctx.reply(`❌ ${e.message}. Example: .calc 50*20+100`); }
});
def('qr', 'TOOLS', 'QR code link for text', async (ctx) => {
  if (!ctx.text) return ctx.reply('Usage: .qr <text or link>');
  await ctx.reply(`🔳 QR for: ${ctx.text}\nhttps://api.qrserver.com/v1/create-qr-code/?size=512x512&data=${encodeURIComponent(ctx.text)}`);
});
def('shorturl', 'TOOLS', 'Shorten a URL', async (ctx) => {
  const url = ctx.args[0];
  if (!url) return ctx.reply('Usage: .shorturl <url>');
  try {
    const res = await fetch(`https://is.gd/create.php?format=simple&url=${encodeURIComponent(url)}`);
    await ctx.reply(`🔗 ${await res.text()}`);
  } catch { await ctx.reply('❌ Shortener unavailable right now.'); }
});
def('font', 'TOOLS', 'Fancy text (.font bold/mono/smallcaps/circled text)', async (ctx) => {
  const style = (ctx.args[0] || '').toLowerCase();
  const rest = ctx.args.slice(1).join(' ');
  if (FONTS[style] && rest) return ctx.reply(FONTS[style](rest));
  await ctx.reply(Object.entries(FONTS).map(([k, f]) => `${k}: ${f(ctx.text || 'VIP MAMUN')}`).join('\n'));
});
def('reverse', 'TOOLS', 'Reverse text', async (ctx) => ctx.reply([...(ctx.text || '')].reverse().join('')));
def('upper', 'TOOLS', 'UPPERCASE text', async (ctx) => ctx.reply((ctx.text || '').toUpperCase()));
def('lower', 'TOOLS', 'lowercase text', async (ctx) => ctx.reply((ctx.text || '').toLowerCase()));
def('password', 'TOOLS', 'Generate strong password', async (ctx) => {
  const crypto = require('crypto');
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%^&*';
  const pwd = Array.from({ length: 16 }, () => chars[crypto.randomInt(chars.length)]).join('');
  await ctx.reply(`🔐 \`${pwd}\``);
});
def('url', 'CONVERTER', 'URL encode/decode', async (ctx) => {
  try { await ctx.reply(`🔗 ${ctx.text.includes('%') ? decodeURIComponent(ctx.text) : encodeURIComponent(ctx.text)}`); }
  catch { await ctx.reply('❌ Invalid URL text.'); }
});
def('sticker', 'MEDIA', 'Sticker (placeholder)', async (ctx) => ctx.reply('🖼️ Reply to an image with .sticker — media conversion needs ffmpeg installed (pkg install ffmpeg).'));
def('toimage', 'MEDIA', 'Sticker to image (placeholder)', async (ctx) => ctx.reply('🖼️ Reply to a sticker with .toimage — needs ffmpeg installed.'));

// ---------- REACTIONS ----------
for (const [name, phrase] of Object.entries(REACTIONS)) {
  def(name, 'REACTIONS', `${name} someone`, async (ctx) => {
    const t = targetOf(ctx);
    await ctx.reply(`${phrase} ${t ? '@' + num(t) : 'everyone'}`, t ? [t] : []);
  });
}

// ---------- OWNER ----------
def('mode', 'OWNER', 'Bot mode public/private', async (ctx) => {
  const v = (ctx.args[0] || '').toLowerCase();
  if (!['public', 'private'].includes(v)) return ctx.reply(`Mode: *${store.getSetting('mode', ctx.config.mode)}*. Usage: .mode public/private`);
  store.setSetting('mode', v);
  await ctx.reply(`✅ Mode set to *${v.toUpperCase()}*`);
}, { owner: true });
def('public', 'OWNER', 'Public mode: everyone can use commands', async (ctx) => {
  store.setSetting('mode', 'public');
  await ctx.reply('🌐 Bot is now *PUBLIC* — everyone can use the menu and commands.');
}, { owner: true });
def('private', 'OWNER', 'Private mode: only owner can use commands', async (ctx) => {
  store.setSetting('mode', 'private');
  await ctx.reply('🔒 Bot is now *PRIVATE* — only the owner can use commands.');
}, { owner: true });
def('broadcast', 'OWNER', 'Broadcast to all groups', async (ctx) => {
  if (!ctx.text) return ctx.reply('Usage: .broadcast <message>');
  const groups = await ctx.sock.groupFetchAllParticipating();
  let n = 0;
  for (const jid of Object.keys(groups)) { await ctx.sock.sendMessage(jid, { text: `📢 *Broadcast*\n\n${ctx.text}` }); n++; }
  await ctx.reply(`✅ Broadcast sent to ${n} groups.`);
}, { owner: true });
def('block', 'OWNER', 'Block a user', async (ctx) => {
  const t = targetOf(ctx); if (!t) return ctx.reply('Usage: .block @user');
  await ctx.sock.updateBlockStatus(t, 'block'); await ctx.reply(`🚫 Blocked @${num(t)}`, [t]);
}, { owner: true });
def('unblock', 'OWNER', 'Unblock a user', async (ctx) => {
  const t = targetOf(ctx); if (!t) return ctx.reply('Usage: .unblock @user');
  await ctx.sock.updateBlockStatus(t, 'unblock'); await ctx.reply(`✅ Unblocked @${num(t)}`, [t]);
}, { owner: true });
def('leave', 'OWNER', 'Bot leaves group', async (ctx) => { await ctx.reply('👋 Bye!'); await ctx.sock.groupLeave(ctx.jid); }, { owner: true, group: true });
def('setprefix', 'OWNER', 'Info: change prefix in config', async (ctx) => ctx.reply(`Prefix is *${ctx.config.prefix}* — change it in config.js / PREFIX env and restart.`), { owner: true });

def('vv', 'MEDIA', 'View-once to normal (reply to view-once photo)', async (ctx) => {
  const q = ctx.quoted;
  const vo = q?.viewOnceMessageV2?.message || q?.viewOnceMessage?.message || q;
  const img = vo?.imageMessage, vid = vo?.videoMessage;
  if (!img && !vid) return ctx.reply('👁️ Reply to a view-once photo/video with .vv');
  const { downloadMediaMessage } = require('@whiskeysockets/baileys');
  const buf = await downloadMediaMessage({ message: vo }, 'buffer', {});
  if (img) await ctx.sock.sendMessage(ctx.jid, { image: buf, caption: img.caption || '👁️ View-once opened' });
  else await ctx.sock.sendMessage(ctx.jid, { video: buf, caption: vid.caption || '👁️ View-once opened' });
});

alias('gmenu', 'menu'); alias('help', 'menu'); alias('commands', 'menu');
alias('runtime', 'uptime'); alias('speed', 'ping');

module.exports = { commands, safeCalc, FONTS, num, toJid };
