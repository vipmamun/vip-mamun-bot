// Premium VIP MAMUN formatting — consistent boxed style for all replies.
// Text only (light/fast). The animation video plays ONLY on .menu.
const DIV = '♡︎•━━━━━━━━━━━━•♡';
function header(title, icon = '👑') {
  return `╭══ ${icon} *${title}* ${icon} ══⊷`;
}
function footer() {
  return `╰════════════⊷\n${DIV}\n👑 *VIP MAMUN Bot* 💎 _Darkest World_`;
}
// box('TITLE', ['line1','line2'], '🔥')
function box(title, lines, icon = '👑') {
  const body = (Array.isArray(lines) ? lines : [lines])
    .flatMap((l) => String(l).split('\n'))
    .map((l) => (l ? `┃ ${l}` : '┃'))
    .join('\n');
  return `${header(title, icon)}\n${body}\n${footer()}`;
}
const ok = (title, lines, icon = '✅') => box(title, lines, icon);
const err = (msg, hint) => box('ERROR', [`❌ ${msg}`, ...(hint ? [`💡 ${hint}`] : [])], '⚠️');
const loading = (what) => `╭══ ⏳ *VIP MAMUN Bot* ⏳ ══⊷\n┃ 🔄 ${what}\n┃ ✨ একটু অপেক্ষা করো King...\n╰════════════⊷`;
const usage = (cmd, example) => box('USAGE', [`📌 *${cmd}*`, ...(example ? [`💡 Example: ${example}`] : [])], '📖');
module.exports = { box, ok, err, loading, usage, header, footer, DIV };
