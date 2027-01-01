// Single-message progress UX (v2.2.8, user request 2027-01-01):
// ONE bot message that edits itself through the stages
// (searching -> found -> downloading % -> done) with an animated
// indicator, instead of 4-5 separate loading messages. Final media
// is sent right below it. WhatsApp edit = sendMessage with
// { text, edit: originalKey } (protocolMessage MESSAGE_EDIT).
// Edits are throttled (>=1200ms apart, only on visible change) so
// animation never floods the socket / triggers rate limits.
// If edit fails (old WhatsApp, group restriction), we silently keep
// the first message and only send the final result — never spam.
const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
const DOTS = ['', '.', '..', '...'];

function bar(pct, width = 12) {
  const p = Math.max(0, Math.min(100, Math.round(pct || 0)));
  const filled = Math.round((p / 100) * width);
  return '█'.repeat(filled) + '░'.repeat(width - filled);
}

function render({ title, stage, pct, detail, frame }) {
  const spin = FRAMES[frame % FRAMES.length];
  const dots = DOTS[frame % DOTS.length];
  const lines = [`╭══ ⏳ *${title}* ⏳ ══⊷`];
  if (stage === 'done') lines.push(`┃ ✅ ${detail || 'Done!'}`);
  else if (stage === 'error') lines.push(`┃ ❌ ${detail || 'Failed'}`);
  else {
    lines.push(`┃ ${spin} ${detail || stage}${dots}`);
    if (typeof pct === 'number' && pct >= 0)
      lines.push(`┃ ${bar(pct)} ${Math.min(100, Math.round(pct))}%`);
  }
  lines.push('╰════════════⊷');
  return lines.join('\n');
}

// createProgress(ctx, title) -> { update(stage,detail,pct), done(detail), fail(detail), key }
// ctx: { sock, jid, fullMessage? } — first message quotes the command.
function createProgress(ctx, title) {
  let key = null;
  let frame = 0;
  let lastSentAt = 0;
  let lastText = '';
  let timer = null;
  let state = { stage: 'searching', detail: 'খুঁজছি', pct: null };
  let editBroken = false;
  let finished = false;
  let sendFails = 0;
  let chain = Promise.resolve();
  const startedAt = Date.now();

  function push(force = false) {
    chain = chain.then(() => pushNow(force)).catch(() => {});
    return chain;
  }
  async function pushNow(force = false) {
    if (finished && !force) return;
    const text = render({ title, ...state, frame });
    if (text === lastText && !force) return;
    const now = Date.now();
    if (!force && now - lastSentAt < 2500) return; // throttle edits
    lastSentAt = now;
    lastText = text;
    try {
      if (!key) {
        const sent = await ctx.sock.sendMessage(ctx.jid, { text },
          ctx.fullMessage ? { quoted: ctx.fullMessage } : {});
        key = sent?.key || null;
        if (!key) editBroken = true;
      } else if (!editBroken) {
        await ctx.sock.sendMessage(ctx.jid, { text, edit: key });
      }
    } catch (e) {
      if (!key && ++sendFails >= 3) { editBroken = true; if (timer) clearInterval(timer); }
      // Edit unsupported/failed: keep first message, stop editing.
      editBroken = true;
      console.error('[progress] edit failed, single-message fallback:', e.message);
    }
  }

  return {
    // Start animation ticker (frame advance + throttled edit).
    async start(detail) {
      if (detail) state.detail = detail;
      await push(true);
      timer = setInterval(() => { if (Date.now() - startedAt > 600000) { clearInterval(timer); return; } frame++; push(false).catch(() => {}); }, 2000);
      timer.unref?.();
    },
    async update(stage, detail, pct) {
      state = { stage, detail: detail ?? state.detail, pct: pct === undefined ? state.pct : pct };
      frame++;
      await push(false);
    },
    // Force an immediate edit (stage change user must see).
    async stage(stage, detail, pct = null) {
      state = { stage, detail, pct };
      frame++;
      await push(true);
    },
    async done(detail, fallbackText) {
      finished = true;
      if (timer) clearInterval(timer);
      state = { stage: 'done', detail, pct: 100 };
      await push(true).catch(() => {});
      if (editBroken && fallbackText && ctx.reply) await ctx.reply(fallbackText).catch(() => {});
    },
    async fail(detail, fallbackText) {
      finished = true;
      if (timer) clearInterval(timer);
      state = { stage: 'error', detail, pct: null };
      await push(true).catch(() => {});
      if (editBroken && fallbackText && ctx.reply) await ctx.reply(fallbackText).catch(() => {});
    },
    stop() { if (timer) clearInterval(timer); finished = true; },
    get key() { return key; },
  };
}

module.exports = { createProgress, render, bar, FRAMES };
