// Free no-key AI helpers (Pollinations), timeouts + small cache + retries.
const cache = new Map();
async function fetchTimeout(url, opts = {}, ms = 45000) {
  return fetch(url, { ...opts, signal: AbortSignal.timeout(ms), headers: { 'User-Agent': 'Mozilla/5.0 VIP-MAMUN-Bot/2.0', ...(opts.headers || {}) } });
}
async function openAiCompat(url, model, system, prompt, ms) {
  const res = await fetchTimeout(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, max_tokens: 1200, messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }] }),
  }, ms);
  const raw = await res.text();
  if (!res.ok) throw new Error('AI HTTP ' + res.status + ' ' + raw.slice(0, 120));
  let text = raw.trim();
  try { const j = JSON.parse(raw); text = (j.choices?.[0]?.message?.content || j.choices?.[0]?.text || '').trim(); } catch {}
  if (!text || /Free limit reached|FREE_LIMIT/i.test(text)) throw new Error('AI free limit reached');
  return text;
}
async function aiText(prompt, { system = 'You are a helpful assistant. Answer clearly and concisely. Reply in the same language as the user (Bengali/English/Hindi/Urdu).', ms = 60000 } = {}) {
  const key = system + '\n' + prompt;
  if (cache.has(key)) return cache.get(key);
  const save = (text) => { if (cache.size >= 100) cache.delete(cache.keys().next().value); cache.set(key, text); return text; };
  let lastErr;
  // 1) Pollinations classic OpenAI endpoint (referrer lifts anonymous quota).
  //    NOTE: old code POSTed to text.pollinations.ai/ root, which broke.
  //    Free limit ~30-100 replies/day per server IP, resets 00:00 UTC.
  for (const model of ['openai-fast', 'openai']) {
    try { return save(await openAiCompat('https://text.pollinations.ai/openai?referrer=vipmamunbot', model, system, prompt, ms)); }
    catch (e) { lastErr = e; }
  }
  // 2) flm free gateway (no key, 60/min, 20k/day per IP) — tested live.
  try { return save(await openAiCompat('https://flm.stonech.at/v1/chat/completions', 'auto', system, prompt, ms)); }
  catch (e) { lastErr = e; }
  // 3) APIsFreeLLM (no key) — tested, sometimes over-filters.
  try { return save(await openAiCompat('https://api.apisfreellm.com/v1/chat/completions', 'free-ai', system, prompt, ms)); }
  catch (e) { lastErr = e; }
  // 4) Pollinations plain GET fallback.
  try {
    const res = await fetchTimeout(`https://text.pollinations.ai/${encodeURIComponent(system + '\nUser: ' + prompt)}?model=openai-fast&referrer=vipmamunbot`, {}, ms);
    const text = (await res.text()).trim();
    if (!res.ok || !text || /Free limit reached/i.test(text)) throw new Error('AI free limit reached');
    return save(text);
  } catch (e) { lastErr = e; }
  throw lastErr || new Error('AI unavailable');
}
async function toEnglish(text) {
  if (/^[\x00-\x7F\s]+$/.test(text)) return text;
  try {
    const res = await fetchTimeout(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=autodetect|en`, {}, 15000);
    const j = await res.json();
    const out = j?.responseData?.translatedText;
    if (out && !/INVALID|QUERY LENGTH|MYMEMORY WARNING/i.test(out)) return out;
  } catch {}
  try { return await aiText(`Translate this image prompt to English only, no explanation: ${text}`, { system: 'You translate text to English.' }); }
  catch { return text; }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function isImageBuffer(buf) {
  if (!buf || buf.length < 3000) return false;
  // JPEG / PNG / WEBP magic bytes — Pollinations sometimes returns a
  // JSON/text error with HTTP 200 when rate-limited; never send that
  // as an "image" (WhatsApp shows it as broken = "not working").
  return (buf[0] === 0xff && buf[1] === 0xd8) ||
    (buf[0] === 0x89 && buf[1] === 0x50) ||
    (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP');
}
async function aiImageBuffer(prompt) {
  const en = await toEnglish(prompt);
  let lastErr;
  // Verified live 2026-12-31: flux + turbo both return real JPEGs fast.
  // Chain with backoff: anonymous Pollinations rate-limits per IP, so a
  // single 429 must not fail the command. 768px = faster + still premium.
  // v2.2.4: datacenter IPs (Railway) hit Pollinations anonymous rate
  // limits harder. More attempts, smaller sizes, and a no-referrer
  // variant before giving up; picsum photo as honest last resort.
  const attempts = [
    { model: 'flux', size: 768 }, { model: 'turbo', size: 768 },
    { model: 'flux', size: 512 }, { model: 'turbo', size: 512 },
    { model: null, size: 512 }, { model: 'turbo', size: 384, noRef: true },
  ];
  for (let i = 0; i < attempts.length; i++) {
    const { model, size, noRef } = attempts[i];
    try {
      const seed = Math.floor(Math.random() * 1e9);
      const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(en + ', high quality, detailed')}` +
        `?width=${size}&height=${size}&seed=${seed}&nologo=true${noRef ? '' : '&referrer=vipmamunbot'}${model ? '&model=' + model : ''}`;
      const res = await fetchTimeout(url, {}, 90000);
      const buf = Buffer.from(await res.arrayBuffer());
      if (!res.ok) throw new Error('Image AI HTTP ' + res.status);
      if (!isImageBuffer(buf)) throw new Error('Image AI busy/rate-limited (no image returned)');
      return { buffer: buf, englishPrompt: en, model: model || 'default' };
    } catch (e) {
      lastErr = e;
      console.error(`[aiImage ${model || 'default'}]`, e.message);
      if (i < attempts.length - 1) await sleep(2500 * (i + 1));
    }
  }
  // Last resort so .img never returns nothing: a real photo (picsum).
  // Labeled via source so the caption can say so honestly.
  try {
    const res = await fetchTimeout(`https://picsum.photos/seed/${encodeURIComponent(en.slice(0, 40))}/768/768`, {}, 30000);
    const buf = Buffer.from(await res.arrayBuffer());
    if (res.ok && isImageBuffer(buf)) return { buffer: buf, englishPrompt: en, model: 'photo-fallback', source: 'photo' };
  } catch (e) { lastErr = e; }
  throw lastErr || new Error('Image AI unavailable');
}
module.exports = { aiText, aiImageBuffer, toEnglish, fetchTimeout };
