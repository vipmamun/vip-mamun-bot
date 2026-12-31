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
async function aiImageBuffer(prompt) {
  const en = await toEnglish(prompt);
  let lastErr;
  for (const model of ['flux', 'turbo']) {
    try {
      const seed = Math.floor(Math.random() * 1e9);
      const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(en + ', high quality, detailed')}?width=1024&height=1024&seed=${seed}&nologo=true&model=${model}`;
      const res = await fetchTimeout(url, {}, 120000);
      if (!res.ok) throw new Error('Image AI HTTP ' + res.status);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 1000) throw new Error('Image AI returned empty image');
      return { buffer: buf, englishPrompt: en };
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('Image AI unavailable');
}
module.exports = { aiText, aiImageBuffer, toEnglish, fetchTimeout };
