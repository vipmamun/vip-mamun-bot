// .apk <app name> — direct APK download, sent as a WhatsApp document.
// Sources verified live 2027-01-01 from the server:
//  - F-Droid (official open-source repo): search API + repo .apk direct.
//  - Aptoide API: search returns a direct pool.apk.aptoide.com .apk URL
//    with version, size and signing-certificate owner.
// APKPure/APKMirror block datacenter IPs (403), so they are link-only
// fallbacks in the error message. No modded/cracked sources.
const { box, loading, usage } = require('./style');
const { createProgress } = require('./progress');

const MAX_APK_BYTES = 100 * 1024 * 1024; // WhatsApp document cap headroom
const UA = { 'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36 VIP-MAMUN-Bot' };

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
// 3 exact, 2 starts-with, 1 contains/all-tokens, 0 no match
function nameScore(query, name) {
  const q = norm(query), n = norm(name);
  if (!q || !n) return 0;
  if (n === q) return 3;
  if (n.startsWith(q + ' ') || q.startsWith(n + ' ')) return 2;
  if (n.includes(q)) return 1;
  const qt = q.split(' '), nt = new Set(n.split(' '));
  return qt.every((t) => nt.has(t)) ? 1 : 0;
}
function isRealApk(buf) {
  // ZIP magic + AndroidManifest.xml entry name in the central directory.
  return !!buf && buf.length > 100000
    && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04
    && buf.includes(Buffer.from('AndroidManifest.xml'));
}

async function fetchJson(url, ms = 25000) {
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(ms) });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}
// Streamed download with a hard cap — never buffer an unbounded file.
async function downloadCapped(url, maxBytes = MAX_APK_BYTES, ms = 240000, onProgress = null) {
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(ms), redirect: 'follow' });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const declared = Number(res.headers.get('content-length')) || 0;
  if (declared > maxBytes) throw Object.assign(new Error('too-big'), { size: declared });
  const chunks = []; let total = 0;
  for await (const chunk of res.body) {
    total += chunk.length;
    if (onProgress && declared) onProgress(Math.min(100, total / declared * 100));
    if (total > maxBytes) throw Object.assign(new Error('too-big'), { size: total });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function findOnFdroid(query) {
  const j = await fetchJson(`https://search.f-droid.org/api/search_apps?q=${encodeURIComponent(query)}`);
  const apps = (j.apps || [])
    .map((a) => ({ ...a, score: nameScore(query, a.name) }))
    .filter((a) => a.score >= 2)
    .sort((a, b) => b.score - a.score);
  if (!apps.length) return null;
  const pkg = (apps[0].url || '').split('/packages/')[1];
  if (!pkg) return null;
  const meta = await fetchJson(`https://f-droid.org/api/v1/packages/${pkg}`);
  const code = meta.suggestedVersionCode;
  const ver = (meta.packages || []).find((p) => p.versionCode === code);
  if (!code) return null;
  return {
    name: apps[0].name, package: pkg, version: ver?.versionName || '',
    url: `https://f-droid.org/repo/${pkg}_${code}.apk`,
    source: 'F-Droid (official)', signer: '',
  };
}

async function findOnAptoide(query) {
  const j = await fetchJson(`https://ws75.aptoide.com/api/7/apps/search/query=${encodeURIComponent(query)}/limit=10`);
  const list = (j.datalist?.list || [])
    .map((a) => ({ a, score: nameScore(query, a.name) }))
    .filter((x) => x.score >= 1 && x.a.file?.path && /\.apk($|\?)/.test(x.a.file.path))
    .sort((x, y) => y.score - x.score
      || (y.a.store?.stats?.subscribers || 0) - (x.a.store?.stats?.subscribers || 0));
  if (!list.length) return null;
  const a = list[0].a;
  return {
    name: a.name, package: a.package, version: a.file.vername || '',
    size: a.file.filesize || 0, url: a.file.path, source: 'Aptoide',
    signer: (a.file.signature?.owner || '').replace(/^CN=/, '').split(',')[0],
  };
}

async function apkCommand(ctx) {
  const query = (ctx.text || '').trim();
  if (!query) return ctx.reply(usage('.apk <app name>', '.apk whatsapp'));
  const q = encodeURIComponent(query);
  const links = [
    `🔗 APKMirror: https://www.apkmirror.com/?post_type=app_release&searchtype=apk&s=${q}`,
    `🔗 APKPure: https://apkpure.com/search?q=${q}`,
    `🔗 Play Store: https://play.google.com/store/search?q=${q}&c=apps`,
  ];
  const prog = createProgress(ctx, '📱 APK');
  await prog.start(`📱 *${query.slice(0,50)}* APK খুঁজছি`);
  let found = null, lastErr = null;
  for (const finder of [findOnFdroid, findOnAptoide]) {
    try { found = await finder(query); if (found) break; }
    catch (e) { lastErr = e; console.error('[apk find]', e.message); }
  }
  if (!found) {
    await prog.fail(`*${query}* এর direct APK পেলাম না`);
    return ctx.reply(box('APK', ['নামটা ঠিক করে আবার try করো, অথবা এখান থেকে download করো:', ...links], '📱'));
  }
  if (found.size && found.size > MAX_APK_BYTES) {
    await prog.fail(`*${found.name}* অনেক বড়, WhatsApp-এ যাবে না`);
    return ctx.reply(box('APK', [
      `⚠️ *${found.name}* v${found.version} অনেক বড় (${(found.size / 1048576).toFixed(0)} MB) — WhatsApp-এ পাঠানো যাবে না (limit 100 MB)।`,
      ...links,
    ], '📱'));
  }
  try {
    await prog.stage('found', `✅ পেয়েছি: *${found.name}* v${found.version} (${found.source})`);
    const buf = await downloadCapped(found.url, MAX_APK_BYTES, 240000, (pct) => prog.update('downloading', '⬇️ APK download হচ্ছে', pct));
    if (!isRealApk(buf)) throw new Error('not a real apk');
    const fileName = `${found.name.replace(/[^\w.-]+/g, '_')}-${found.version || 'latest'}.apk`;
    await ctx.sock.sendMessage(ctx.jid, {
      document: buf,
      mimetype: 'application/vnd.android.package-archive',
      fileName,
      caption: [
        `📱 *${found.name}* v${found.version}`,
        `📦 ${(buf.length / 1048576).toFixed(1)} MB • Source: ${found.source}`,
        found.signer ? `✍️ Signed by: ${found.signer}` : '',
        '💡 File-এ tap করে install করো। "Unknown apps" permission চাইলে Allow দাও।',
        '⚠️ Install-এর আগে app-এর নাম/version মিলিয়ে নাও।',
        '👑 VIP MAMUN Bot 💎',
      ].filter(Boolean).join('\n'),
    });
    await prog.done(`📱 ${found.name} ready ✅`);
    console.log(`[apk] sent ${found.package} v${found.version} ${(buf.length / 1048576).toFixed(1)}MB via ${found.source}`);
  } catch (e) {
    console.error('[apk]', e.message);
    await prog.fail('APK download fail হলো');
    await ctx.reply(box('APK', [
      e.message === 'too-big'
        ? `⚠️ *${found.name}* 100 MB-এর বেশি, WhatsApp-এ পাঠানো যাবে না।`
        : `❌ *${found.name}* download fail হলো (${found.source} server block/error)।`,
      'এখান থেকে download করো:', ...links,
    ], '📱'));
  }
}

module.exports = { apkCommand, nameScore, isRealApk, findOnFdroid, findOnAptoide, downloadCapped, MAX_APK_BYTES };
