// VIP MAMUN Bot — admin activity store (v2.3.0)
// In-memory ring buffers + data/activity.json persistence.
// NOTE: Railway filesystem is ephemeral — history resets on redeploy.
const fs = require('fs');
const path = require('path');
const FILE = process.env.ACTIVITY_FILE || path.join(__dirname, '..', 'data', 'activity.json');
const MAX = { activity: 500, pairs: 200, errors: 200, logs: 200 };
const state = { activity: [], pairs: [], errors: [], logs: [], startedAt: Date.now() };
let loaded = false, saveTimer = null;

function redact(s) {
  return String(s ?? '')
    .replace(/(\d{6,}:[A-Za-z0-9_-]{20,})/g, '[redacted]') // telegram-token-like
    .replace(/(token|password|secret|api[_-]?key)\s*[:=]\s*\S+/gi, '$1=[redacted]')
    .slice(0, 500);
}
function load() {
  if (loaded) return;
  loaded = true;
  try {
    const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    for (const k of Object.keys(MAX)) if (Array.isArray(d[k])) state[k] = d[k].slice(-MAX[k]);
  } catch { /* fresh start */ }
}
function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      fs.mkdirSync(path.dirname(FILE), { recursive: true });
      const { activity, pairs, errors } = state;
      fs.writeFile(FILE, JSON.stringify({ activity, pairs, errors }), () => {});
    } catch { /* ephemeral fs: ignore */ }
  }, 1000);
  saveTimer.unref?.();
}
function push(kind, entry) {
  load();
  state[kind].push({ at: Date.now(), ...entry });
  while (state[kind].length > MAX[kind]) state[kind].shift();
  if (kind !== 'logs') save();
}
const recordActivity = (e) => { try { push('activity', { ...e, text: redact(e.text).slice(0, 160) }); } catch {} };
const recordPair = (e) => { try { push('pairs', e); } catch {} };
const recordError = (where, err) => { try { push('errors', { where, message: redact(err?.message || err) }); } catch {} };
const recordLog = (level, line) => { try { push('logs', { level, line: redact(line) }); } catch {} };

// Capture console output into the log ring (originals still print).
let captured = false;
function captureConsole() {
  if (captured) return;
  captured = true;
  for (const level of ['log', 'warn', 'error']) {
    const orig = console[level].bind(console);
    console[level] = (...args) => {
      try { recordLog(level, args.map((a) => (a instanceof Error ? a.message : typeof a === 'string' ? a : JSON.stringify(a))).join(' ')); } catch {}
      orig(...args);
    };
  }
}
function snapshot() {
  load();
  return {
    startedAt: state.startedAt,
    activity: [...state.activity].reverse(),
    pairs: [...state.pairs].reverse(),
    errors: [...state.errors].reverse(),
    logs: [...state.logs].reverse(),
  };
}
module.exports = { recordActivity, recordPair, recordError, recordLog, captureConsole, snapshot, redact };
