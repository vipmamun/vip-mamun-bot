// Command registry for VIP MAMUN Bot. Each command: { cat, desc, owner?, admin?, group?, run(ctx) }
// ctx: { sock, jid, sender, isGroup, isAdmin, isOwner, args, text, quoted, mentioned, reply, config, store, startedAt }
const store = require('./store');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const { participantIsBotOrOwner, ownerNumbers } = require('./identity');
const { getBotMode, setBotMode } = require('./mode');
const { box, loading, usage } = require('./style');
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
  bleh: '😛 bleh at', blowkiss: '💋 blows a flying kiss to', bored: '🥱 is bored with',
  carry: '🤲 carries', facepalm: '🤦 facepalms at', feed: '🍰 feeds', handhold: '🤝 holds hands with',
  kabedon: '🧱 kabedons', lappillow: '🛏️ gives lap pillow to', nod: '🙂 nods at',
  nope: '🙅 says nope to', nya: '🐱 nyaa at', peck: '😚 pecks', pout: '🥺 pouts at',
  run: '🏃 runs to', shake: '🫨 shakes', sip: '🧋 sips with', smug: '😏 smirks at',
  spin: '🌀 spins with', tableflip: '┻━┻ flips table at', teehee: '🤭 teehee at',
  think: '🤔 thinks about', yeet: '🚀 yeets',
};

const commands = new Map();
function def(name, cat, desc, run, opts = {}) {
  commands.set(name, { name, cat, desc, run, ...opts });
}
function alias(name, of) { const c = commands.get(of); if (c) commands.set(name, { ...c, name, aliasOf: of }); }

// ---------- GENERAL ----------
def('menu', 'GENERAL', 'Premium menu (.menu / .menu <package>)', async (ctx) => {
  const { buildMenu, buildMenuCaption } = require('./menu');
  const onlyCat = (ctx.args[0] || '').toUpperCase();
  const menuText = buildMenu(ctx.config, commands, ctx.pushName, ctx.startedAt, onlyCat, ctx.botPhone);
  // Animation video plays ONLY on .menu (nowhere else). Caption stays
  // under WhatsApp's ~1024-char limit; full menu follows as text.
  try {
    const vid = path.join(__dirname, '..', 'menu.mp4');
    if (!onlyCat && fs.existsSync(vid)) {
      await ctx.sock.sendMessage(ctx.jid, {
        video: fs.readFileSync(vid), gifPlayback: true,
        caption: buildMenuCaption(ctx.config, commands, ctx.pushName, ctx.startedAt, ctx.botPhone),
      });
    }
  } catch {}
  await ctx.reply(menuText);
});
def('alive', 'GENERAL', 'Check bot is alive', async (ctx) => {
  const unique = [...commands.values()].filter((c) => !c.aliasOf).length;
  const s = Math.floor((Date.now() - ctx.startedAt) / 1000);
  await ctx.reply(box('VIP MAMUN BOT IS ALIVE', [
    '💓 Status: *ONLINE* ✅', `👑 Owner: *${ctx.config.ownerName}*`,
    `🔧 Commands: *${unique}*`, `🌐 Mode: *${getBotMode(ctx.botPhone).toUpperCase()}*`,
    `⏱️ Uptime: *${Math.floor(s / 3600)}h ${Math.floor(s % 3600 / 60)}m ${s % 60}s*`,
    '💎 _Darkest World — Where Code Becomes Creation_',
  ], '💓'));
});
def('ping', 'GENERAL', 'Ping / speed', async (ctx) => {
  const t = Date.now();
  await ctx.reply(box('PONG', ['🏓 *Pong!*', `⚡ Speed: *${Date.now() - t} ms*`, '👑 VIP MAMUN Bot 💎'], '🏓'));
});
def('uptime', 'GENERAL', 'Bot uptime', async (ctx) => {
  const s = Math.floor((Date.now() - ctx.startedAt) / 1000);
  await ctx.reply(`⏱️ Uptime: ${Math.floor(s / 3600)}h ${Math.floor(s % 3600 / 60)}m ${s % 60}s`);
});
def('owner', 'GENERAL', 'Bot owner contact', async (ctx) => ctx.reply([
  '╔══════════════════════╗','   👑 *VIP MAMUN* 👑','   💎 _Owner / Developer_ 💎','╚══════════════════════╝',
  '🌑 Founder — *Darkest World*','','📱 *WhatsApp:*',
  ...ownerNumbers().map(n=>'  • +'+n),'',
  '📧 *Email:* vipmamundeveloper@gmail.com',
  '📸 *Instagram:* https://instagram.com/its_mamun_king_',
  '📢 *Telegram Channel:* https://t.me/vipmamunbug',
  '🤖 *Telegram Bot:* https://t.me/vipmamun_xbot',
  '🐙 *GitHub:* https://github.com/vipmamun','',
  '💎 _Where Code Becomes Creation_ 🌑',
].join('\n')));
def('list', 'GENERAL', 'All commands + aliases + details', async (ctx) => {
  const { grouped, ORDER, CAT_ICON } = require('./menu');
  const { unique, cats } = grouped(commands);
  const aliasOf = {};
  for (const c of commands.values()) if (c.aliasOf) (aliasOf[c.aliasOf] = aliasOf[c.aliasOf] || []).push(c.name);
  let chunk = `╭══ 👑 *𝐕𝐈𝐏 𝐌𝐀𝐌𝐔𝐍 𝐁𝐎𝐓* • ${unique.length} commands ══⊷\n`;
  const flush = async () => { if (chunk.trim()) await ctx.reply(chunk + '╰════════════⊷'); chunk = ''; };
  for (const cat of ORDER) {
    if (!cats[cat]) continue;
    chunk += `\n╔══ ❖ ${CAT_ICON[cat] || '✦'} *${cat}* • ${cats[cat].length} ❖ ══╗\n`;
    for (const c of cats[cat]) {
      chunk += `║ ✨ *.${c.name}*${aliasOf[c.name] ? ' ↳ `' + aliasOf[c.name].join(', ') + '`' : ''}\n┃    ${c.desc}\n`;
      if (chunk.length > 3200) await flush();
    }
    chunk += '╚════════════════╝\n';
  }
  await flush();
});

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
  const targets = meta.participants.filter(p=>!participantIsBotOrOwner(p, ctx.sock)).map(p=>p.id);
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
  const isAnti = key.startsWith('anti');
  const isGreeting = key === 'welcome' || key === 'goodbye';
  def(name, isAnti ? 'ANTI' : 'GROUP', isGreeting ? `${label} on/off/bn/en, .${name} dp on/off (DP photo)` : `${label} on/off${isAnti ? '/delete/warn/kick' : ''}`, async (ctx) => {
    const v = (ctx.args[0] || '').toLowerCase();
    const g = store.getGroup(ctx.jid);
    // .welcome dp on/off — profile-picture welcome (only fires when
    // welcome itself is ON; dp on also turns welcome on for convenience)
    if (isGreeting && v === 'dp') {
      const dv = (ctx.args[1] || '').toLowerCase();
      if (!['on', 'off'].includes(dv))
        return ctx.reply(box(label.toUpperCase() + ' DP', [
          `🖼️ DP mode: *${g[key].dp ? 'ON' : 'OFF'}*`,
          `📌 *.${name} dp on* — নতুন member-এর DP সহ ${name}`,
          `📌 *.${name} dp off* — শুধু text ${name}`], '🖼️'));
      g[key].dp = dv === 'on';
      if (dv === 'on') g[key].on = true;
      store.save();
      return ctx.reply(box(label.toUpperCase() + ' DP', [
        `${dv === 'on' ? '✅' : '❌'} DP mode *${dv.toUpperCase()}* করা হলো।`,
        dv === 'on' ? `🖼️ এখন নতুন member এলে তার DP সহ premium ${name} যাবে (শুধু এই group-এ)।` : `💬 এখন শুধু text ${name} যাবে।`], '🖼️'));
    }
    if (key === 'welcome' || key === 'goodbye') {
      const texts = key === 'welcome'
        ? { bn: '👋 স্বাগতম @user *{group}*-এ! Rules পড়ে নাও, enjoy করো 🎉', en: store.WELCOME_EN }
        : { bn: '👋 বিদায় @user, তোমাকে miss করবো!', en: store.GOODBYE_EN };
      if (v === 'bn' || v === 'en') {
        g[key] = { on: true, dp: !!g[key].dp, text: texts[v] }; store.save();
        return ctx.reply(box(label.toUpperCase(), [`✅ *ON* (${v === 'bn' ? 'বাংলা' : 'English'})`, `💬 ${texts[v]}`], '👋'));
      }
      if (!v) return ctx.reply(box(label.toUpperCase(), [
        `${g[key].on ? '✅' : '❌'} এখন: *${g[key].on ? 'ON' : 'OFF'}*`, `🖼️ DP mode: *${g[key].dp ? 'ON' : 'OFF'}*`, `💬 ${g[key].text}`,
        `📌 *.${name} on/off/bn/en*`, `📌 *.${name} dp on/off* — DP সহ ${name}`], '👋'));
    }
    if (isAnti && ['delete', 'warn', 'kick'].includes(v)) {
      if (!g.antiModes) g.antiModes = {};
      g[key] = true; g.antiModes[key] = v; store.save();
      return ctx.reply(box(label.toUpperCase(), [`🛡️ *ON* — action: *${v.toUpperCase()}*`], '🛡️'));
    }
    if (!['on', 'off'].includes(v))
      return ctx.reply(usage(`.${name} on/off${isAnti ? '/delete/warn/kick' : key === 'welcome' || key === 'goodbye' ? '/bn/en, .' + name + ' dp on/off' : ''}`));
    if (key === 'welcome' || key === 'goodbye') g[key].on = v === 'on';
    else g[key] = v === 'on';
    store.save();
    await ctx.reply(box(label.toUpperCase(), [`${v === 'on' ? '✅' : '❌'} *${v.toUpperCase()}* করা হলো।`,
      ...((key === 'welcome' || key === 'goodbye') && v === 'on' ? ['📌 শুধু এই group-এই যাবে, যেখানে ON করা আছে।'] : [])], isAnti ? '🛡️' : '⚙️'));
  }, groupAdmin);
}
toggleCmd('antilink', 'antilink', 'Anti-link');
toggleCmd('antispam', 'antispam', 'Anti-spam');
toggleCmd('welcome', 'welcome', 'Welcome message');
toggleCmd('goodbye', 'goodbye', 'Goodbye message');
def('setwelcome', 'GROUP', 'Set welcome text (@user, {group}, {count})', async (ctx) => {
  if (!ctx.text) return ctx.reply(`Usage: ${ctx.config.prefix}setwelcome Welcome @user to {group}! Members: {count}`);
  { const g = store.getGroup(ctx.jid); g.welcome = { on: true, dp: !!g.welcome.dp, text: ctx.text }; store.save(); }
  await ctx.reply('✅ Welcome message set.');
}, groupAdmin);
def('setgoodbye', 'GROUP', 'Set goodbye text (@user, {group}, {count})', async (ctx) => {
  if (!ctx.text) return ctx.reply(`Usage: ${ctx.config.prefix}setgoodbye Goodbye @user! {group} members: {count}`);
  { const g = store.getGroup(ctx.jid); g.goodbye = { on: true, dp: !!g.goodbye.dp, text: ctx.text }; store.save(); }
  await ctx.reply('✅ Goodbye message set.');
}, groupAdmin);
def('warn', 'GROUP', 'Warn a member (limit = kick)', async (ctx) => {
  const t = targetOf(ctx);
  if (!t) return ctx.reply(`Usage: ${ctx.config.prefix}warn @user`);
  const g = store.getGroup(ctx.jid);
  const limit = g.warnLimit || 3;
  g.warns[t] = (g.warns[t] || 0) + 1; store.save();
  await ctx.reply(`⚠️ @${num(t)} warned (${g.warns[t]}/${limit})`, [t]);
  if (g.warns[t] >= limit) {
    g.warns[t] = 0; store.save();
    await ctx.sock.groupParticipantsUpdate(ctx.jid, [t], 'remove');
    await ctx.reply(`🚫 @${num(t)} kicked after 3 warns.`, [t]);
  }
}, groupAdmin);
def('warncount', 'GROUP', 'Check warns', async (ctx) => {
  const t = targetOf(ctx) || ctx.sender;
  const g = store.getGroup(ctx.jid); await ctx.reply(`⚠️ @${num(t)} has ${g.warns[t] || 0}/${g.warnLimit || 3} warns.`, [t]);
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
def('lyrics', 'INFO', 'Song lyrics (.lyrics <song>)', async (ctx) => {
  if (!ctx.text) return ctx.reply('🎵 Usage: .lyrics <song name>');
  try {
    const j = await (await fetch('https://lrclib.net/api/search?q=' + encodeURIComponent(ctx.text))).json();
    const hit = (j || []).find(x => x.plainLyrics);
    if (!hit) throw new Error('none');
    await ctx.reply(('🎵 *' + hit.trackName + '* — ' + hit.artistName + '\n\n' + hit.plainLyrics).slice(0, 3500));
  } catch { await ctx.reply('🎵 Lyrics search: https://www.google.com/search?q=' + encodeURIComponent(ctx.text + ' lyrics')); }
});
def('wiki', 'SEARCH', 'Wikipedia search', async (ctx) => ctx.reply(`📚 https://en.wikipedia.org/wiki/Special:Search?search=${encodeURIComponent(ctx.text || '')}`));

// ---------- DOWNLOADER (.song / .video via yt-dlp) ----------
const { downloadMedia } = require('./downloader');
def('song', 'DOWNLOADER', 'Download song as mp3 (.song <name>)', async (ctx) => {
  await require('./queue').heavy.run(() => downloadMedia(ctx, 'audio'));
});
def('video', 'DOWNLOADER', 'Download full video mp4, max 55MB (.video <name>)', async (ctx) => {
  await require('./queue').heavy.run(() => downloadMedia(ctx, 'video'));
});
// v2.2.4 diagnostic: tests media services FROM the server itself, so a
// .song/.img/.video failure can be diagnosed without server logs.
def('mediacheck', 'OWNER', 'Check media services from server (.mediacheck)', async (ctx) => {
  await ctx.reply(loading('🩺 Server থেকে media service check করছি...'));
  const { mediaCheck } = require('./downloader');
  const q = require('./queue');
  const r = await mediaCheck();
  await ctx.reply(box('MEDIA CHECK', [
    `⬇️ yt-dlp: ${r.ytdlp}`,
    `🎞️ ffmpeg: ${r.ffmpeg}`,
    `▶️ YouTube: ${r.youtube}`,
    `🎵 SoundCloud: ${r.soundcloud}`,
    `🎨 Pollinations: ${r.pollinations}`,
    `🧵 Queue download active=${q.heavy.active} waiting=${q.heavy.waiting} • image active=${q.image.active} waiting=${q.image.waiting}`,
    `⏱️ Uptime: ${Math.floor((Date.now() - ctx.startedAt) / 60000)} min`,
  ], '🩺'));
}, { owner: true });

// .fb/.insta/.tiktok/.twitter real downloaders live in krishna.js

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
def('sticker', 'MEDIA', 'Image to sticker (reply to image)', async (ctx) => {
  if (!ctx.quoted?.imageMessage && !ctx.quoted?.videoMessage) return ctx.reply('🖼️ Reply to an image with .sticker');
  if (!(await ffmpegAvailable())) return ctx.reply('⚠️ ffmpeg not installed. Termux: pkg install ffmpeg -y');
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'vip-bot-'));
  try {
    const buf = await quotedMediaBuffer(ctx);
    const inp = path.join(dir, 'in.bin'), out = path.join(dir, 'out.webp');
    await fs.promises.writeFile(inp, buf);
    await execFileAsync('ffmpeg', ['-y','-i',inp,'-vf','scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000','-c:v','libwebp','-lossless','0','-q:v','80',out], { timeout: 120000 });
    await ctx.sock.sendMessage(ctx.jid, { sticker: await fs.promises.readFile(out) });
  } catch { await ctx.reply('❌ Sticker conversion failed.'); }
  finally { await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {}); }
});
def('toimage', 'MEDIA', 'Sticker to image (reply to sticker)', async (ctx) => {
  if (!ctx.quoted?.stickerMessage) return ctx.reply('🖼️ Reply to a sticker with .toimage');
  if (!(await ffmpegAvailable())) return ctx.reply('⚠️ ffmpeg not installed. Termux: pkg install ffmpeg -y');
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'vip-bot-'));
  try {
    const buf = await quotedMediaBuffer(ctx);
    const inp = path.join(dir, 'in.webp'), out = path.join(dir, 'out.png');
    await fs.promises.writeFile(inp, buf);
    await execFileAsync('ffmpeg', ['-y','-i',inp,out], { timeout: 120000 });
    await ctx.sock.sendMessage(ctx.jid, { image: await fs.promises.readFile(out), caption: '🖼️ Sticker to image' });
  } catch { await ctx.reply('❌ Conversion failed.'); }
  finally { await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {}); }
});

// ---------- REACTIONS ----------
for (const [name, phrase] of Object.entries(REACTIONS)) {
  def(name, 'REACTIONS', `${name} reaction GIF`, async (ctx) => {
    const t = targetOf(ctx);
    const caption = `${phrase} ${t ? '@' + num(t) : 'everyone'}`;
    // GIF chain: otakugifs (verified) -> nekos.best -> text fallback.
    for (const url of [`https://api.otakugifs.xyz/gif?reaction=${name}`,
                       `https://nekos.best/api/v2/${name}`]) {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
        if (!res.ok) continue;
        const j = await res.json();
        const gifUrl = j.url || j.results?.[0]?.url;
        if (!gifUrl) continue;
        const g = await fetch(gifUrl, { signal: AbortSignal.timeout(20000) });
        if (!g.ok) continue;
        const buf = Buffer.from(await g.arrayBuffer());
        if (buf.length < 1000 || buf.length > 12 * 1024 * 1024) continue;
        await ctx.sock.sendMessage(ctx.jid, { video: buf, gifPlayback: true, caption, mentions: t ? [t] : [] });
        return;
      } catch {}
    }
    await ctx.reply(caption, t ? [t] : []);
  });
}

// ---------- OWNER ----------
// Mode is per bot number; handler only lets the paired number
// itself change it (others silently ignored).
def('mode', 'OWNER', 'Bot mode public/private (own number only)', async (ctx) => {
  const v = (ctx.args[0] || '').toLowerCase();
  if (!['public', 'private'].includes(v))
    return ctx.reply(box('BOT MODE', [`🌐 This bot: *${getBotMode(ctx.botPhone).toUpperCase()}*`, `📱 Number: *${ctx.botPhone || 'unknown'}*`, '💡 Change: *.mode public* / *.mode private*', '👑 Only this number can change it.'], '🌐'));
  setBotMode(ctx.botPhone, v);
  await ctx.reply(v === 'private'
    ? box('PRIVATE MODE ON', ['🔒 Bot is now *PRIVATE*.', '👑 Only *this number* can use commands.', '💡 Off korte: *.public*'], '🔒')
    : box('PUBLIC MODE ON', ['🌐 Bot is now *PUBLIC*.', '👥 Everyone can use commands.'], '🌐'));
});
def('public', 'OWNER', 'Public mode: everyone can use commands', async (ctx) => {
  setBotMode(ctx.botPhone, 'public');
  await ctx.reply(box('PUBLIC MODE ON', ['🌐 Bot is now *PUBLIC*.', '👥 Everyone can use the menu and commands.'], '🌐'));
});
def('private', 'OWNER', 'Private mode: only this bot number can use commands', async (ctx) => {
  setBotMode(ctx.botPhone, 'private');
  await ctx.reply(box('PRIVATE MODE ON', ['🔒 Bot is now *PRIVATE*.', '👑 Only *this number* (jar phone e bot lagano) can use commands.', '💡 Off korte: *.public*'], '🔒'));
});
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

def('vv', 'MEDIA', 'View-once to normal (reply to view-once, or bare .vv = latest)', async (ctx) => {
  const caption = (orig) => [orig, '👁️ *View-once opened* 👑 VIP MAMUN Bot 💎'].filter(Boolean).join('\n');
  const send = async (buf, isImg, orig) => {
    if (isImg) await ctx.sock.sendMessage(ctx.jid, { image: buf, caption: caption(orig) });
    else await ctx.sock.sendMessage(ctx.jid, { video: buf, caption: caption(orig) });
  };
  // 1) Auto-saved cache (handler downloads view-once the moment it arrives;
  //    bare .vv = latest view-once in this chat, reply .vv = that message).
  if (ctx.cachedViewOnce?.buffer?.length) {
    const c = ctx.cachedViewOnce;
    await send(c.buffer, c.isImg, c.caption);
    return;
  }
  // 2) Fallback: download from the RECENT full original (handler store,
  //    keyed by stanzaId / latest-in-chat) — never trust the quoted copy,
  //    WhatsApp strips its mediaKey. Handler helper tries original +
  //    inner + reupload, each with timeout + [vv] logs.
  // Deep unwrap (handler): finds image/video under ANY wrapper, never
  // inside quotedMessage. v2.2.5 — shallow unwrap missed live shapes.
  const { unwrapMsg } = require('./handler');
  const unwrap = (x) => unwrapMsg(x, true).inner;
  const originals = [ctx.recentMessage, ctx.quotedFull].filter(Boolean);
  const quotedCand = ctx.quoted ? { key: ctx.quotedKey, message: ctx.quoted } : null;
  const probe = (msg) => { const u = unwrap(msg?.message || msg); return u?.imageMessage || u?.videoMessage || null; };
  const anyMedia = [...originals, quotedCand].filter(Boolean).find((c) => probe(c));
  if (!anyMedia) {
    return ctx.reply(box('VIEW-ONCE', [
      '👁️ এই chat-এ খোলার মতো view-once পাইনি King।',
      '📌 View-once photo/video-তে *reply* করে *.vv* মারো,',
      '📌 অথবা view-once আসার পর শুধু *.vv* মারলেই latest-টা খুলবে।',
      '💡 Bot online থাকা অবস্থায় view-once-টা আসতে হবে।',
    ], '👁️'));
  }
  const media0 = probe(anyMedia);
  const isImg = !!unwrap(anyMedia.message || anyMedia)?.imageMessage;
  const { downloadViewOnceBuffer } = require('./handler');
  let buf = null, lastErr = null;
  for (const orig of [...originals, quotedCand].filter(Boolean)) {
    const inner = unwrap(orig.message);
    if (!inner?.imageMessage && !inner?.videoMessage) continue;
    try { buf = await downloadViewOnceBuffer(ctx.sock, orig, inner); if (buf?.length) break; }
    catch (e) { lastErr = e; }
  }
  if (!buf?.length) {
    console.error('[vv] download failed:', lastErr?.message, 'target=', ctx.vvTargetId || 'none', 'recent=', !!ctx.recentMessage);
    return ctx.reply(box('VIEW-ONCE', [
      '❌ এই view-once-টা খুলতে পারলাম না King — bot offline থাকা অবস্থায় বা pair করার আগে এসেছিল, তাই cache হয়নি।',
      '💡 Sender-কে আবার view-once পাঠাতে বলো, bot online থাকতেই reply করে *.vv* মারো — সাথে সাথে খুলে দেবো।',
    ], '👁️'));
  }
  await send(buf, isImg, media0.caption);
});


// ---------- MORE GAMES ----------
const snakeGames = new Map();
def('snake', 'GAMES', 'Snake game (.snake up/down/left/right)', async (ctx) => {
  const W = 8, H = 8;
  let g = snakeGames.get(ctx.jid);
  if (!g) { g = { body: [[4,4],[4,5]], food: [2,2], score: 0 }; snakeGames.set(ctx.jid, g); }
  const dir = { up:[0,-1], down:[0,1], left:[-1,0], right:[1,0] }[(ctx.args[0]||'').toLowerCase()];
  if (dir) {
    const head = [g.body[0][0]+dir[0], g.body[0][1]+dir[1]];
    if (head[0]<0||head[1]<0||head[0]>=W||head[1]>=H||g.body.some(b=>b[0]===head[0]&&b[1]===head[1])) {
      snakeGames.delete(ctx.jid);
      return ctx.reply(`🐍💥 Game over! Score: ${g.score}. Play again: .snake`);
    }
    g.body.unshift(head);
    if (head[0]===g.food[0]&&head[1]===g.food[1]) { g.score++; g.food=[Math.floor(Math.random()*W),Math.floor(Math.random()*H)]; }
    else g.body.pop();
  }
  let board='';
  for(let y=0;y<H;y++){ for(let x=0;x<W;x++){
    board += (g.body[0][0]===x&&g.body[0][1]===y)?'🟢':g.body.some(b=>b[0]===x&&b[1]===y)?'🟩':(g.food[0]===x&&g.food[1]===y)?'🍎':'⬛';
  } board+='\n'; }
  await ctx.reply(`🐍 Snake | Score: ${g.score}\n${board}Move: .snake up/down/left/right`);
});
const guessGames = new Map();
def('guess', 'GAMES', 'Guess number 1-100 (.guess <n>)', async (ctx) => {
  let g = guessGames.get(ctx.jid);
  if (!g) { g = { n: 1+Math.floor(Math.random()*100), tries: 0 }; guessGames.set(ctx.jid, g);
    if (!ctx.args[0]) return ctx.reply('🔢 I picked a number 1-100. Guess: .guess <number>'); }
  const v = parseInt(ctx.args[0],10);
  if (!(v>=1&&v<=100)) return ctx.reply('🔢 Guess a number between 1 and 100: .guess <number>');
  g.tries++;
  if (v===g.n) { guessGames.delete(ctx.jid); return ctx.reply(`🎉 Correct! Number was ${g.n}. Tries: ${g.tries}`); }
  await ctx.reply(v<g.n ? `⬆️ Higher! (tries: ${g.tries})` : `⬇️ Lower! (tries: ${g.tries})`);
});
def('rps', 'GAMES', 'Rock paper scissors (.rps rock/paper/scissors)', async (ctx) => {
  const choices=['rock','paper','scissors']; const emoji={rock:'🪨',paper:'📄',scissors:'✂️'};
  const mine=(ctx.args[0]||'').toLowerCase();
  if(!choices.includes(mine)) return ctx.reply('✊ Usage: .rps rock / paper / scissors');
  const bot=pick(choices);
  const win={rock:'scissors',paper:'rock',scissors:'paper'};
  const res = mine===bot?'🤝 Draw!':win[mine]===bot?'🎉 You win!':'🤖 Bot wins!';
  await ctx.reply(`${emoji[mine]} You: ${mine}\n${emoji[bot]} Bot: ${bot}\n${res}`);
});
const ludoGames = new Map();
def('ludo', 'GAMES', 'Ludo dice race to 30 (.ludo roll)', async (ctx) => {
  let g=ludoGames.get(ctx.jid);
  if(!g){ g={you:0,bot:0}; ludoGames.set(ctx.jid,g); }
  const track=(pos)=>{ let t=''; for(let i=0;i<30;i++) t+= i===pos?'🔴':'⬜'; return t; };
  if((ctx.args[0]||'').toLowerCase()==='roll'){
    const d1=1+Math.floor(Math.random()*6), d2=1+Math.floor(Math.random()*6);
    g.you=Math.min(29,g.you+d1); g.bot=Math.min(29,g.bot+d2);
    let msg=`🎲 You rolled ${d1} → ${g.you+1}/30\n🎲 Bot rolled ${d2} → ${g.bot+1}/30`;
    if(g.you>=29||g.bot>=29){ msg+= g.you>=29?'\n🎉 You win the race!':'\n🤖 Bot wins the race!'; ludoGames.delete(ctx.jid); return ctx.reply(msg); }
    return ctx.reply(`🎲 Ludo Race\nYou ${track(g.you)}\nBot ${track(g.bot)}\n${msg}\nRoll again: .ludo roll`);
  }
  await ctx.reply(`🎲 Ludo Race (first to 30)\nYou ${track(g.you)} ${g.you+1}/30\nBot ${track(g.bot)} ${g.bot+1}/30\nRoll: .ludo roll`);
});

// ---------- MORE GROUP ----------
toggleCmd('antisticker','antisticker','Anti-sticker');
toggleCmd('antistatus','antistatus','Anti group-status');
toggleCmd('antivoice','antivoice','Anti-voice');
toggleCmd('antimedia','antimedia','Anti-media');
def('antidelete','GROUP','Anti-delete on/off (note)',async(ctx)=>{
  const v=(ctx.args[0]||'').toLowerCase();
  if(!['on','off'].includes(v)) return ctx.reply('Usage: .antidelete on/off');
  store.getGroup(ctx.jid).antidelete = v==='on'; store.save();
  await ctx.reply(`🗑️ Anti-delete *${v.toUpperCase()}*. Note: WhatsApp does not always deliver deleted-message content, so recovery works only when the bot received the message before deletion.`);
},groupAdmin);
alias('everyone','tagall');
def('poll','GROUP','Create poll (.poll Question | opt1 | opt2)',async(ctx)=>{
  const parts=ctx.text.split('|').map(s=>s.trim()).filter(Boolean);
  if(parts.length<3) return ctx.reply('📊 Usage: .poll Question | Option 1 | Option 2');
  await ctx.sock.sendMessage(ctx.jid,{ poll:{ name:parts[0], values:parts.slice(1,13), selectableCount:1 } });
},{group:true});
def('groupstats','GROUP','Group statistics',async(ctx)=>{
  const meta=await ctx.sock.groupMetadata(ctx.jid);
  const admins=meta.participants.filter(p=>p.admin).length;
  const g=store.getGroup(ctx.jid);
  const warns=Object.values(g.warns||{}).reduce((a,b)=>a+b,0);
  await ctx.reply(`📊 *${meta.subject}*\n👥 Members: ${meta.participants.length}\n🛡️ Admins: ${admins}\n⚠️ Total warns: ${warns}\n🔗 Anti-link: ${g.antilink?'ON':'OFF'} | Anti-spam: ${g.antispam?'ON':'OFF'}\n🚫 Anti-sticker: ${g.antisticker?'ON':'OFF'} | Anti-voice: ${g.antivoice?'ON':'OFF'} | Anti-media: ${g.antimedia?'ON':'OFF'}`);
},{group:true});
async function joinRequestAction(ctx,action,label){
  const t=targetOf(ctx);
  if(!t) return ctx.reply(`Usage: .${ctx.cmd} @user or number`);
  if(typeof ctx.sock.groupRequestParticipantsUpdate!=='function')
    return ctx.reply('⚠️ Join-request approval is not supported by this Baileys version.');
  await ctx.sock.groupRequestParticipantsUpdate(ctx.jid,[t],action);
  await ctx.reply(`${label} @${num(t)}`,[t]);
}
def('approve','GROUP','Approve join request',(ctx)=>joinRequestAction(ctx,'approve','✅ Approved'),groupAdmin);
def('reject','GROUP','Reject join request',(ctx)=>joinRequestAction(ctx,'reject','❌ Rejected'),groupAdmin);
def('requests','GROUP','List join requests',async(ctx)=>{
  if(typeof ctx.sock.groupRequestParticipantsList!=='function')
    return ctx.reply('⚠️ Join-request listing is not supported by this Baileys version.');
  const list=await ctx.sock.groupRequestParticipantsList(ctx.jid);
  if(!list||!list.length) return ctx.reply('📥 No pending join requests.');
  await ctx.reply(`📥 Join requests (${list.length}):\n${list.map(r=>'• @'+num(r.jid||r.id||r)).join('\n')}`,
    list.map(r=>r.jid||r.id||r));
},groupAdmin);

// ---------- MEDIA / CONVERTER (ffmpeg) ----------
async function ffmpegAvailable(){ try{ await execFileAsync('ffmpeg',['-version'],{timeout:10000}); return true; }catch{ return false; } }
async function quotedMediaBuffer(ctx){
  const q=ctx.quoted; if(!q) return null;
  const { downloadMediaMessage }=await require('./baileys').loadBaileys();
  const dlCtx={ reuploadRequest: ctx.sock.updateMediaMessage ? ctx.sock.updateMediaMessage.bind(ctx.sock) : undefined };
  return downloadMediaMessage({key:ctx.quotedKey,message:q},'buffer',{},dlCtx);
}
def('tomp3','CONVERTER','Convert quoted video/audio to mp3 (reply)',async(ctx)=>{
  if(!ctx.quoted) return ctx.reply('🎵 Reply to a video/audio with .tomp3');
  if(!(await ffmpegAvailable())) return ctx.reply('⚠️ ffmpeg not installed. Termux: pkg install ffmpeg -y');
  const dir=await fs.promises.mkdtemp(path.join(os.tmpdir(),'vip-bot-'));
  try{
    const buf=await quotedMediaBuffer(ctx);
    const inp=path.join(dir,'in.bin'), out=path.join(dir,'out.mp3');
    await fs.promises.writeFile(inp,buf);
    await execFileAsync('ffmpeg',['-y','-i',inp,'-vn','-codec:a','libmp3lame','-q:a','2',out],{timeout:180000});
    await ctx.sock.sendMessage(ctx.jid,{audio:await fs.promises.readFile(out),mimetype:'audio/mpeg',fileName:'audio.mp3'});
  }catch(e){ await ctx.reply('❌ Conversion failed. Reply to a valid video/audio.'); }
  finally{ await fs.promises.rm(dir,{recursive:true,force:true}).catch(()=>{}); }
});
def('ssweb','TOOLS','Website screenshot (.ssweb <url>)',async(ctx)=>{
  let url=(ctx.args[0]||'').trim();
  if(!url) return ctx.reply('Usage: .ssweb <url>');
  if(!/^https?:\/\//i.test(url)) url='https://'+url;
  const shot=`https://image.thum.io/get/width/1024/${url}`;
  try{ await ctx.sock.sendMessage(ctx.jid,{image:{url:shot},caption:`🌐 ${url}`}); }
  catch{ await ctx.reply(`🌐 Screenshot: ${shot}`); }
});

// ---------- INFO / FUN APIs ----------
def('translate','TOOLS','Translate (.translate <lang> <text>)',async(ctx)=>{
  const lang=(ctx.args[0]||'en').toLowerCase();
  const text=ctx.args.slice(1).join(' ');
  if(!text) return ctx.reply('Usage: .translate en <text>  (lang codes: en bn hi ur ar es)');
  try{
    const res=await fetch(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=autodetect|${encodeURIComponent(lang)}`);
    const j=await res.json();
    let out=j?.responseData?.translatedText; if(out && /MYMEMORY WARNING|INVALID/i.test(out)) out=null; if(!out){ try{ out=await require('./ai').aiText('Translate to '+lang+' only, no explanation: '+text,{system:'You are a translator.'}); }catch{} }
    await ctx.reply(out?`🌍 ${out}`:'❌ Translation failed.');
  }catch{ await ctx.reply('❌ Translation service unavailable right now.'); }
});
def('define','INFO','Dictionary meaning (.define <word>)',async(ctx)=>{
  const word=(ctx.args[0]||'').trim();
  if(!word) return ctx.reply('Usage: .define <word>');
  try{
    const res=await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`);
    const j=await res.json();
    const m=j?.[0]?.meanings?.[0];
    const d=m?.definitions?.[0];
    if(!d) return ctx.reply(`❌ No definition found for "${word}".`);
    await ctx.reply(`📖 *${word}* (${m.partOfSpeech})\n${d.definition}${d.example?`\n💬 "${d.example}"`:''}`);
  }catch{ await ctx.reply('❌ Dictionary unavailable right now.'); }
});
def('news','INFO','Latest news headlines (.news <topic>)',async(ctx)=>{
  const q=ctx.text||'India latest news';
  try{
    const res=await fetch('https://news.google.com/rss/search?q='+encodeURIComponent(q)+'&hl=en-IN&gl=IN&ceid=IN:en');
    const xml=await res.text();
    const items=[...xml.matchAll(/<item>[\s\S]*?<title>([\s\S]*?)<\/title>/g)].slice(0,6).map(m=>m[1].replace(/<!\[CDATA\[|\]\]>/g,'').trim());
    if(!items.length) throw new Error('none');
    await ctx.reply('📰 *Latest News — '+q+'*\n\n'+items.map((t,i)=>(i+1)+'. '+t).join('\n\n'));
  }catch{ await ctx.reply('📰 News: https://news.google.com/search?q='+encodeURIComponent(q)); }
});
def('joke','FUN','Random joke',async(ctx)=>{
  try{ const j=await (await fetch('https://official-joke-api.appspot.com/random_joke')).json();
    await ctx.reply(`😂 ${j.setup}\n\n${j.punchline}`); }
  catch{ await ctx.reply('😂 Why did the bot cross the road? To reach the other chat!'); }
});
def('quote','FUN','Random quote',async(ctx)=>{
  try{ const j=await (await fetch('https://zenquotes.io/api/random')).json();
    await ctx.reply(`💭 "${j[0].q}"\n— ${j[0].a}`); }
  catch{ await ctx.reply(`💭 ${pick(ANIME_QUOTES)}`); }
});
def('fact','FUN','Random fact',async(ctx)=>{
  try{ const j=await (await fetch('https://uselessfacts.jsph.pl/api/v2/facts/random?language=en')).json();
    await ctx.reply(`🧠 ${j.text}`); }
  catch{ await ctx.reply('🧠 Honey never spoils — archaeologists found 3000-year-old honey still edible!'); }
});
def('ownerinfo','GENERAL','Owner information',async(ctx)=>{
  await ctx.reply(`👑 *Owner Info*\n🤖 Bot: ${ctx.config.botName}\n👤 Owner/Developer: ${ctx.config.ownerName}\n📱 Number: ${ctx.config.ownerNumbers[0]||'not set'}\n🌐 Mode: ${getBotMode(ctx.botPhone).toUpperCase()}\n⚡ Prefix: ${ctx.config.prefix}`);
});

// ---------- OWNER EXTRAS ----------
def('setpp','OWNER','Set bot profile photo (reply to image)',async(ctx)=>{
  if(!ctx.quoted?.imageMessage) return ctx.reply('🖼️ Reply to an image with .setpp');
  const buf=await quotedMediaBuffer(ctx);
  await ctx.sock.updateProfilePicture(ctx.sock.user.id,buf);
  await ctx.reply('✅ Profile photo updated.');
},{owner:true});
def('setname','OWNER','Set bot name (.setname <name>)',async(ctx)=>{
  if(!ctx.text) return ctx.reply('Usage: .setname <name>');
  await ctx.sock.updateProfileName(ctx.text);
  await ctx.reply(`✅ Name updated: ${ctx.text}`);
},{owner:true});
def('setbio','OWNER','Set bot bio (.setbio <text>)',async(ctx)=>{
  if(!ctx.text) return ctx.reply('Usage: .setbio <text>');
  await ctx.sock.updateProfileStatus(ctx.text);
  await ctx.reply('✅ Bio updated.');
},{owner:true});
def('join','OWNER','Join group via invite link (.join <link>)',async(ctx)=>{
  const m=(ctx.text||'').match(/chat\.whatsapp\.com\/([A-Za-z0-9]+)/);
  const code=m?m[1]:(ctx.args[0]||'').trim();
  if(!code) return ctx.reply('Usage: .join https://chat.whatsapp.com/XXXX');
  const jid=await ctx.sock.groupAcceptInvite(code);
  await ctx.reply(`✅ Joined group: ${jid||''}`);
},{owner:true});
def('leaveall','OWNER','Leave all groups',async(ctx)=>{
  const groups=await ctx.sock.groupFetchAllParticipating();
  let n=0;
  for(const jid of Object.keys(groups)){ await ctx.sock.groupLeave(jid).catch(()=>{}); n++; }
  await ctx.reply(`👋 Left ${n} groups.`);
},{owner:true});

require('./extra').register(def, { targetOf });
require('./krishna').register(def, alias, { targetOf, commands, quotedMediaBuffer, ffmpegAvailable });
require('./features20').register(def); // v2.4.0: 20 new + fixed .save (overrides)
// Aliases (registered last so they point at the final command versions)
alias('aiimage', 'image'); alias('img', 'image'); alias('imagine', 'image');
alias('gmenu', 'menu'); alias('help', 'menu'); alias('commands', 'menu');
alias('runtime', 'uptime'); alias('speed', 'ping'); alias('btpn', 'ping');
alias('play', 'song'); alias('ytmp3', 'song'); alias('yta', 'song');
alias('mp4', 'video'); alias('ytmp4', 'video'); alias('video2', 'video'); alias('playvideo2', 'video');
alias('ig', 'insta'); alias('instagram', 'insta'); alias('reel', 'insta');
alias('facebook', 'fb'); alias('tt', 'tiktok'); alias('ttdl', 'tiktok');
alias('tw', 'twitter'); alias('x', 'twitter');
alias('pint', 'pinsearch'); alias('pinterest', 'pinsearch'); alias('pindl', 'pinsearch'); alias('pindown', 'pinsearch');
alias('git', 'gitclone'); alias('sp', 'spotify'); alias('splay', 'spotify');
alias('dlmp3', 'sendaudio'); alias('dlmp4', 'sendvideo');
alias('groqai', 'groq'); alias('chat', 'groq');
alias('animestatus', 'astatus'); alias('couple', 'couplepp'); alias('itadori', 'itori'); alias('animegirl', 'waifu');
alias('antigroupstatus', 'antistatus'); alias('ags', 'antistatus'); alias('antigs', 'antistatus');
alias('antigroupmention', 'antimention'); alias('antigm', 'antimention'); alias('antigmention', 'antimention');
alias('lockdown', 'panic'); alias('gpstatus', 'protection'); alias('groupprotect', 'protection');
alias('warns', 'warncount'); alias('checkwarn', 'warncount'); alias('resetwarn', 'warnreset'); alias('clearwarn', 'warnreset');
alias('verse', 'bibleverse'); alias('bible', 'bibleverse');
alias('gita', 'gitaquotes'); alias('gitashlok', 'gitaverse'); alias('readgita', 'gitachapter');
alias('krishna', 'krishnaquotes'); alias('quran', 'quranchapter'); alias('surah', 'quranchapter');
alias('qverse', 'quranverse'); alias('ayat', 'quranverse'); alias('ramayana', 'ramayanaquotes');
alias('admin', 'tagadmins'); alias('setdesc', 'desc'); alias('ephemeral', 'disappear');
alias('ginfo', 'groupinfo'); alias('gcinfo', 'groupinfo'); alias('link', 'invite'); alias('grouplink', 'invite');
alias('inv', 'inviteuser'); alias('remove', 'kick'); alias('mute', 'close'); alias('unmute', 'open');
alias('acceptall', 'approve'); alias('rejectall', 'reject'); alias('pending', 'requests');
alias('delstatus', 'delgcstatus'); alias('dgs', 'delgcstatus');
alias('swgc', 'gstatus'); alias('allgst', 'allgstatus');
alias('contacts', 'vcf'); alias('savecontact', 'vcf');
alias('cekid', 'checkid'); alias('getid', 'checkid'); alias('channelinfo', 'cinfo');
alias('lyricsbasic', 'lyrics'); alias('lrclib', 'lyrics');
alias('imghelp', 'imagehelp'); alias('imginfo', 'imageinfo');
alias('s', 'sticker'); alias('vs', 'sticker'); alias('sticker2img', 'toimage');
alias('antidel', 'antidelete'); alias('autodl', 'sendaudio');
alias('bc', 'broadcast'); alias('broadc', 'broadcastmedia'); alias('sbc', 'smartbroadcast');
alias('getpp', 'dp'); alias('profile', 'whois'); alias('delete', 'delme');
alias('fwd', 'forward'); alias('setdp', 'setpp'); alias('setstatus', 'setbio'); alias('setabout', 'setbio');
alias('exit', 'leave'); alias('grouplist', 'listgc'); alias('q', 'quoted'); alias('getraw', 'raw');
alias('removedp', 'removepp'); alias('setfullpp', 'fullpp'); alias('mybio', 'mystatus');
alias('googleimage', 'gimg'); alias('gimage', 'gimg');
alias('ggle', 'google'); alias('npmsearch', 'npm'); alias('yts', 'ytsearch');
alias('searchgif', 'gifsearch'); alias('giphy', 'gifsearch');
alias('spsearch', 'spotifysearch'); alias('songlyrics', 'lyrics'); alias('getlyrics', 'lyrics');
alias('textsticker', 'attp'); alias('textpic', 'ttp'); alias('emomix', 'emojimix'); alias('mixemoji', 'emojimix');
alias('decodeqr', 'readqr'); alias('scanqr', 'readqr'); alias('createqr', 'qrcode'); alias('makeqr', 'qrcode');
alias('mathexpr', 'calc'); alias('calculator', 'calcui'); alias('meaning', 'define');
alias('tiny', 'tinyurl'); alias('clean', 'cleanuri'); alias('cleanurl', 'cleanuri');
alias('pcss', 'sspc'); alias('ssmobile', 'ssphone');
alias('igstalk', 'instastalk'); alias('stalktg', 'tgstalk'); alias('ttstalk', 'tiktokstalk');
alias('checkwa', 'checknumber'); alias('say', 'tts'); alias('voice', 'tts');
alias('vv2', 'vv'); alias('😀', 'vv'); alias('😂', 'vv');
alias('ttt', 'tictactoe'); alias('xogame', 'tictactoe'); alias('slot', 'slots');
alias('snakegame', 'snake'); alias('flappybird', 'flappy');
alias('webgames', 'gamemenu'); alias('blast', 'blockblast'); alias('fishingmaster', 'fishing'); alias('fish', 'fishing');
alias('dino', 'playgame'); alias('drumgame', 'drum'); alias('pianogame', 'piano'); alias('keys', 'piano');

module.exports = { commands, safeCalc, FONTS, num, toJid };

def('dp', 'TOOLS', 'Get profile picture (.dp number / reply / mention)', async (ctx) => {
  let target = ctx.mentioned?.[0] || ctx.quotedSender || null;
  const digits = (ctx.text || '').replace(/\D/g, '');
  if (digits.length >= 10) target = (digits.length === 10 ? '91' + digits : digits) + '@s.whatsapp.net';
  if (!target && !ctx.isGroup) target = ctx.jid;
  if (!target) return ctx.reply('🖼️ Use: .dp 91XXXXXXXXXX or reply/mention someone');
  try {
    const url = await ctx.sock.profilePictureUrl(target, 'image');
    await ctx.sock.sendMessage(ctx.jid, { image: { url }, caption: `🖼️ DP of +${num(target)}` });
  } catch { return ctx.reply('❌ No DP found / privacy hidden'); }
});

def('pair', 'GENERAL', 'Pair your own bot (.pair 91XXXXXXXXXX)', async (ctx) => {
  const { pairNumber } = require('../pair'); // lazy: avoids require cycle
  const target = (ctx.text || '').replace(/\D/g, '');
  if (!target) return ctx.reply('📱 Usage: .pair 91XXXXXXXXXX\nEnter your own WhatsApp number with country code.');
  await ctx.reply(`⏳ Generating pairing code for +${target}...`);
  try {
    const { phone, code, status } = await pairNumber(target);
    if (status === 'connected') return ctx.reply(`✅ +${phone} is already connected! Send .menu to use your bot.`);
    if (status === 'main') return ctx.reply(`👑 +${phone} is the main bot number — fresh code generated now!\n\nEnter *${code}* right away in WhatsApp → Settings → Linked devices → Link a device → Link with phone number instead.\nThen send .menu 🎉`);
    return ctx.reply(`🔑 Pairing code for +${phone}: *${code}*\n\nWhatsApp → Settings → Linked devices → Link a device → Link with phone number instead → enter *${code}*\nThen send .menu 🎉`);
  } catch (e) {
    return ctx.reply(`❌ ${e.message}`);
  }
});

// ---------- .checkbot / .mamun ----------
def('checkbot', 'GROUP', 'Check bots in this group (.checkbot)', async (ctx) => {
  const meta = ctx.meta || await ctx.sock.groupMetadata(ctx.jid);
  const parts = meta.participants || [];
  const phoneOfP = (p) => [p.id, p.phoneNumber, p.jid].map((j) => String(j || '').endsWith('@s.whatsapp.net') ? num(j) : '').find(Boolean) || '';
  const inGroup = new Map(parts.map((p) => [phoneOfP(p), p]));
  // Confirmed: VIP MAMUN Bot paired sessions currently connected
  let paired = [];
  try {
    const { sessions } = require('../pair');
    paired = [...sessions.values()].filter((e) => e.status === 'connected').map((e) => e.phone);
  } catch {}
  const confirmed = paired.filter((ph) => inGroup.has(ph));
  // Suspected: other bots detected from behaviour tracking in this group
  const suspects = store.getGroup(ctx.jid).botsuspects || {};
  const suspected = Object.entries(suspects)
    .filter(([jid]) => parts.some((p) => p.id === jid || phoneOfP(p) === num(jid)))
    .sort((a, b) => b[1].count - a[1].count);
  const mentions = [];
  const lines = [
    '╔══════════════════════╗', '   🤖 *BOT CHECK* 🤖', '╚══════════════════════╝',
    `👥 Group: *${meta.subject}* (${parts.length} members)`, '',
    `✅ *Confirmed VIP MAMUN Bot (${confirmed.length}):*`,
  ];
  if (confirmed.length) for (const ph of confirmed) { lines.push(`  👑 @${ph} (+${ph})`); mentions.push(ph + '@s.whatsapp.net'); }
  else lines.push('  — none connected here');
  lines.push('', `🕵️ *Suspected other bots (${suspected.length}):*`);
  if (suspected.length) for (const [jid, r] of suspected) {
    lines.push(`  🤖 @${num(jid)}${r.name ? ' (' + r.name + ')' : ''} — ${r.count}x: ${r.reasons.join('; ')}`);
    mentions.push(jid);
  } else lines.push('  — none detected yet');
  lines.push('', 'ℹ️ WhatsApp bot কিনা সরাসরি বলে না। Confirmed = VIP MAMUN Bot paired, Suspected = bot-এর মতো command/menu পাঠানো দেখে ধরা। Bot চুপ থাকলে ধরা যাবে না।');
  await ctx.reply(lines.join('\n'), mentions);
}, { group: true });
alias('chatbot', 'checkbot'); alias('bots', 'checkbot');

def('mamun', 'GENERAL', 'VIP MAMUN profile card', async (ctx) => ctx.reply([
  '╔══════════════════════╗', '   👑 *VIP MAMUN* 👑', '   💎 _Developer / Founder_ 💎', '╚══════════════════════╝',
  '🌑 Founder — *Darkest World*', '💻 Developer — WhatsApp Bot, AI, Termux & Web Tools', '',
  '📱 *WhatsApp:*', '  • +918509389749', '  • +918016682101', '',
  '📸 *Instagram:* @its_mamun_king_', '   https://instagram.com/its_mamun_king_',
  '📢 *Telegram:* https://t.me/vipmamunbug',
  '🤖 *Bot:* https://t.me/vipmamun_xbot',
  '🐙 *GitHub:* https://github.com/vipmamun',
  '📧 *Email:* vipmamundeveloper@gmail.com', '',
  '🌐 *Websites:*',
  '  • https://darkestworldlabsvipmamundev.lovable.app',
  '  • https://vipmamunwptools.lovable.app', '',
  '📍 *Address:* Domkal, Murshidabad,', '   West Bengal, India', '',
  '💎 _Where Code Becomes Creation_ 🌑',
].join('\n')));
