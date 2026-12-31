// Robust .song / .video downloader (yt-dlp + ffmpeg).
// Fixes vs v2.0: JS runtime for YouTube n-sig challenge (node is in the
// Docker image; yt-dlp only auto-detects deno), non-live search results,
// multiple player-client fallbacks, mp4 h264+aac faststart, hard 55MB cap
// (83MB video was unplayable in WhatsApp), duration-based quality,
// ffmpeg transcode-to-fit, clear error reasons.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);

const MAX_BYTES = 55 * 1024 * 1024;
const CLIENTS = [null, 'tv', 'mweb', 'android,web', 'ios,web', 'web_safari'];

function baseArgs(client) {
  const args = [
    '--no-playlist', '--no-warnings', '--no-progress',
    '--socket-timeout', '30', '--retries', '10', '--fragment-retries', '10', '--http-chunk-size', '1M',
    '--concurrent-fragments', '4',
    // YouTube signature/n-challenge solving needs a JS runtime.
    '--js-runtimes', `node:${process.execPath}`,
  ];
  if (process.env.YTDLP_NO_CHECK_CERT === '1') args.push('--no-check-certificates');
  if (process.env.YTDLP_COOKIES_FILE) args.push('--cookies', process.env.YTDLP_COOKIES_FILE);
  if (client) args.push('--extractor-args', `youtube:player_client=${client}`);
  return args;
}

async function runYtDlp(args, timeout = 300000) {
  return execFileAsync('yt-dlp', args, { timeout, maxBuffer: 20 * 1024 * 1024 });
}

async function ytDlpAvailable() {
  try { await execFileAsync('yt-dlp', ['--version'], { timeout: 10000 }); return true; }
  catch { return false; }
}
async function ffmpegAvailable() {
  try { await execFileAsync('ffmpeg', ['-version'], { timeout: 10000 }); return true; }
  catch { return false; }
}

// Probe first search result / URL: title + duration, skipping live streams.
async function probe(target) {
  const isSearch = target.startsWith('ytsearch');
  for (const client of CLIENTS.slice(0, 3)) {
    try {
      const { stdout } = await runYtDlp([
        ...baseArgs(client), '--dump-single-json', '--skip-download',
        ...(isSearch ? ['--flat-playlist'] : []), target,
      ], 90000);
      const j = JSON.parse(stdout);
      let entry = j;
      if (j.entries) {
        const ok = j.entries.filter((e) => e && !e.is_live && e.live_status !== 'is_live');
        entry = ok.find((e) => e.duration >= 30 && e.duration <= 1800) || ok[0];
      }
      if (entry) return {
        title: entry.title || '', duration: Number(entry.duration) || 0,
        url: entry.webpage_url || (entry.id ? `https://www.youtube.com/watch?v=${entry.id}` : target),
      };
    } catch (e) { console.error('[probe]', String(e.stderr || e.message).slice(-200)); }
  }
  return null;
}

function friendlyError(stderr, label) {
  const s = String(stderr || '');
  if (/Sign in to confirm|bot|cookies/i.test(s)) return `YouTube is asking for sign-in/bot-check on the server right now. Try again in a few minutes or send a direct link.`;
  if (/Video unavailable|Private video|removed/i.test(s)) return `That ${label} is unavailable/private on YouTube.`;
  if (/max-filesize|File is larger/i.test(s)) return `That ${label} is too big for WhatsApp even in low quality.`;
  if (/Unsupported URL|Unable to extract/i.test(s)) return `Could not read that link. Try the ${label} name instead.`;
  return `Download failed. Try a different name or a direct YouTube link.`;
}

async function tryDownload(dir, kind, target, height) {
  const outTemplate = path.join(dir, 'media.%(ext)s');
  let lastErr = null;
  for (const client of CLIENTS) {
    // clean partials between attempts
    for (const f of await fs.promises.readdir(dir).catch(() => [])) {
      await fs.promises.rm(path.join(dir, f), { force: true }).catch(() => {});
    }
    const format = kind === 'audio'
      ? 'ba/bestaudio/best'
      : `bv*[height<=${height}][vcodec^=avc1]+ba[ext=m4a]/b[height<=${height}][ext=mp4]/bv*[height<=${height}]+ba[ext=m4a]/bv*[height<=${height}]+ba/b[height<=${height}]/b`;
    const args = kind === 'audio'
      ? [...baseArgs(client), '-f', format, '-x', '--audio-format', 'mp3', '--audio-quality', '192K',
         '--match-filter', '!is_live', '--max-downloads', '1', '--max-filesize', '55M', '-o', outTemplate, target]
      : [...baseArgs(client), '-f', format, '--merge-output-format', 'mp4',
         '--match-filter', '!is_live', '--max-downloads', '1', '--max-filesize', '55M', '-o', outTemplate, target];
    try {
      await runYtDlp(args);
      const files = (await fs.promises.readdir(dir)).filter((f) => f.startsWith('media.') && !f.endsWith('.part'));
      if (!files.length) throw new Error('no file produced');
      const filePath = path.join(dir, files[0]);
      const { size } = await fs.promises.stat(filePath);
      if (size < 10000) throw new Error('file too small');
      return { filePath, size };
    } catch (e) {
      lastErr = e;
      console.error(`[yt-dlp ${kind} client=${client || 'default'}]`, String(e.stderr || e.message).slice(-400));
      // Too-big / unavailable won't be fixed by another client.
      if (/max-filesize|Video unavailable|Private video/i.test(String(e.stderr || ''))) break;
    }
  }
  throw lastErr || new Error('download failed');
}

// Ensure WhatsApp-playable mp4: h264 + aac + faststart, and <=55MB.
async function fixVideo(dir, filePath, duration) {
  const out = path.join(dir, 'fixed.mp4');
  let codecs = '';
  try {
    const { stdout } = await execFileAsync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', filePath], { timeout: 30000 });
    codecs = stdout.trim().replace(/\s+/g, ',');
  } catch {}
  const { size } = await fs.promises.stat(filePath);
  const playable = /^h264,aac/.test(codecs) || codecs === 'h264';
  if (playable && size <= MAX_BYTES) {
    // Cheap remux for faststart (moov at front) so WhatsApp can stream it.
    try {
      await execFileAsync('ffmpeg', ['-y', '-i', filePath, '-c', 'copy', '-movflags', '+faststart', out], { timeout: 120000 });
      const s2 = (await fs.promises.stat(out)).size;
      if (s2 > 10000 && s2 <= MAX_BYTES) return { filePath: out, size: s2 };
    } catch {}
    return { filePath, size };
  }
  // Transcode to fit: bitrate budget from duration (target ~48MB).
  const dur = duration > 0 ? duration : 600;
  const totalKbps = Math.max(250, Math.floor((48 * 8 * 1024) / dur));
  const vKbps = Math.max(150, totalKbps - 96);
  const height = dur > 1200 ? 360 : 480;
  await execFileAsync('ffmpeg', [
    '-y', '-i', filePath, '-vf', `scale=-2:${height}`, '-c:v', 'libx264', '-preset', 'veryfast',
    '-b:v', `${vKbps}k`, '-maxrate', `${vKbps}k`, '-bufsize', `${vKbps * 2}k`,
    '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', out,
  ], { timeout: 600000 });
  const s2 = (await fs.promises.stat(out)).size;
  return { filePath: out, size: s2 };
}

async function downloadMedia(ctx, kind) {
  const query = (ctx.text || '').trim();
  const label = kind === 'audio' ? 'song' : 'video';
  if (!query) return ctx.reply(`Usage: ${ctx.config.prefix}${label} <name or YouTube link>\nExample: .${label} ${kind === 'audio' ? 'Anuv Jain Husn' : 'Doraemon Hindi episode'}`);
  const searchLink = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
  if (!(await ytDlpAvailable())) {
    return ctx.reply(`⚠️ yt-dlp is not installed on the server yet.\n🔎 Search: ${searchLink}`);
  }
  const isUrl = /^https?:\/\//i.test(query);
  // Search 5 and take first non-live (old ytsearch1 often picked a live stream).
  const target = isUrl ? query : `ytsearch5:${query}`;
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'vip-mamun-bot-'));
  try {
    await ctx.reply(`⬇️ Searching & downloading ${label}: *${query}* ...`);
    const info = await probe(target);
    const duration = info?.duration || 0;
    const title = info?.title || query;
    const dlTarget = info?.url && /^https?:/.test(info.url) ? info.url : target;
    if (kind === 'audio') {
      const { filePath, size } = await tryDownload(dir, 'audio', dlTarget, 0);
      if (size > MAX_BYTES) return ctx.reply(`❌ Song is too big (${(size / 1048576).toFixed(1)} MB, limit 55 MB).\n🔎 ${searchLink}`);
      await ctx.sock.sendMessage(ctx.jid, {
        audio: await fs.promises.readFile(filePath), mimetype: 'audio/mpeg',
        fileName: `${title.slice(0, 60)}.mp3`,
      });
      return;
    }
    // Video: quality by duration so long videos stay under the cap.
    let height = duration > 1500 ? 360 : duration > 700 ? 480 : 720;
    let result = null, lastErr = null;
    for (const h of [height, 480, 360].filter((v, i, a) => a.indexOf(v) === i && v <= height)) {
      try { result = await tryDownload(dir, 'video', dlTarget, h); height = h; break; }
      catch (e) { lastErr = e; if (!/max-filesize|File is larger/i.test(String(e.stderr || ''))) break; }
    }
    if (!result) throw lastErr || new Error('download failed');
    if (await ffmpegAvailable()) result = await fixVideo(dir, result.filePath, duration);
    const buffer = await fs.promises.readFile(result.filePath);
    if (result.size > MAX_BYTES) {
      // Last resort: document (WhatsApp allows bigger documents), with note.
      await ctx.sock.sendMessage(ctx.jid, {
        document: buffer, mimetype: 'video/mp4', fileName: `${title.slice(0, 60)}.mp4`,
        caption: `🎬 ${title}\n📦 ${(result.size / 1048576).toFixed(1)} MB — sent as document (too big for normal video). Download & play.`,
      });
      return;
    }
    await ctx.sock.sendMessage(ctx.jid, {
      video: buffer, mimetype: 'video/mp4',
      caption: `🎬 ${title}\n📦 ${(result.size / 1048576).toFixed(1)} MB • ${height}p`,
    });
  } catch (e) {
    console.error(`[${label}]`, String(e.stderr || e.message).slice(-500));
    await ctx.reply(`❌ ${friendlyError(e.stderr, label)}\n🔎 ${searchLink}`);
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

module.exports = { downloadMedia, ytDlpAvailable, ffmpegAvailable, MAX_BYTES };
