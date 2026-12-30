// Free no-key AI helpers (Pollinations), timeouts + small cache + retries.
const cache = new Map();
async function fetchTimeout(url, opts = {}, ms = 45000) {
  return fetch(url, { ...opts, signal: AbortSignal.timeout(ms), headers: { 'User-Agent': 'Mozilla/5.0 VIP-MAMUN-Bot/2.0', ...(opts.headers || {}) } });
}
async function aiText(prompt, { system = 'You are a helpful assistant. Answer clearly and concisely. Reply in the same language as the user.', ms = 60000 } = {}) {
  const key = system + '\n' + prompt;
  if (cache.has(key)) return cache.get(key);
  let lastErr;
  // POST chat API first (handles long/Bengali prompts), GET as fallback
  try {
    const res = await fetchTimeout('https://text.pollinations.ai/', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }], model: 'openai' }),
    }, ms);
    if (!res.ok) throw new Error('AI HTTP ' + res.status);
    const text = (await res.text()).trim();
    if (/Free limit reached/i.test(text)) throw new Error('AI free limit reached, resets 00:00 UTC');
    if (text) { if (cache.size >= 100) cache.delete(cache.keys().next().value); cache.set(key, text); return text; }
    throw new Error('Empty AI reply');
  } catch (e) { lastErr = e; }
  for (const model of ['openai-fast']) {
    try {
      const res = await fetchTimeout(`https://text.pollinations.ai/${encodeURIComponent(prompt)}?model=${model}`, {}, ms);
      if (!res.ok) throw new Error('AI HTTP ' + res.status);
      const text = (await res.text()).trim();
      if (!text || /Free limit reached/i.test(text)) throw new Error('AI free limit reached');
      if (cache.size >= 100) cache.delete(cache.keys().next().value);
      cache.set(key, text); return text;
    } catch (e) { lastErr = e; }
  }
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
