// Robust .song / .video downloader (yt-dlp + ffmpeg).
// Fixes vs v2.0: JS runtime for YouTube n-sig challenge (node is in the
// Docker image; yt-dlp only auto-detects deno), non-live search results,
// multiple player-client fallbacks, mp4 h264+aac faststart, hard 55MB cap
// (83MB video was unplayable in WhatsApp), duration-based quality,
// ffmpeg transcode-to-fit, clear error reasons.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);

const MAX_BYTES = 55 * 1024 * 1024;
// v2.2.4: Railway datacenter IPs get YouTube bot-checks (403 / "Sign in
// to confirm you're not a bot") on the default web client. tv_embedded /
// android_vr / tv are the clients least likely to be challenged, so try
// them FIRST, and .song falls back to SoundCloud when every YouTube
// candidate is blocked — a song must arrive even if YouTube says no.
const CLIENTS = ['tv_embedded', 'android_vr', 'tv', null, 'mweb', 'ios,web', 'web_safari'];
const { box, loading } = require('./style');
const { createProgress } = require('./progress');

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

// v2.2.8: streaming yt-dlp with real % progress for the single
// editable progress message. Hard timeout kills the process.
function runYtDlpProgress(args, timeout, onProgress) {
  return new Promise((resolve, reject) => {
    const child = spawn('yt-dlp', [...args, '--progress', '--newline',
      '--progress-template', 'download:DLPCT %(progress._percent_str)s'], { stdio: ['ignore','pipe','pipe'] });
    let out='', err='';
    const timer=setTimeout(()=>{ try{child.kill('SIGKILL');}catch{} }, timeout);
    child.stdout.on('data',(d)=>{ const t=d.toString(); out+=t;
      for(const line of t.split(/\r?\n/)){ const m=line.match(/DLPCT\s+([0-9.]+)%/); if(m&&onProgress) onProgress(parseFloat(m[1])); }});
    child.stderr.on('data',(d)=>{ err+=d.toString(); if(err.length>20000) err=err.slice(-20000); });
    child.on('error',(e)=>{clearTimeout(timer); reject(e);});
    child.on('close',(code)=>{ clearTimeout(timer);
      if(code===0) resolve({stdout:out,stderr:err});
      else reject(Object.assign(new Error('yt-dlp exit '+code),{stderr:err,stdout:out})); });
  });
}
// Smart format pick (v2.2.8): score real formats from probe JSON —
// h264(avc1)+aac(mp4a) first (WhatsApp playable, no black screen),
// height near target, estimated size must fit ~45MB so download
// completes instead of dying at max-filesize after ~98%.
function estBytes(f,duration){
  if(f.filesize) return f.filesize;
  if(f.filesize_approx) return f.filesize_approx;
  const tbr=f.tbr||f.vbr||f.abr||0;
  return (tbr&&duration)? Math.round(tbr*1000/8*duration):0;
}
function pickSmartFormat(formats,height,duration){
  const list=(formats||[]).filter(f=>f&&f.format_id);
  const budget=45*1024*1024;
  const vids=list.filter(f=>f.vcodec&&f.vcodec!=='none'&&(f.height||0)<=height&&(f.height||0)>=144);
  const auds=list.filter(f=>f.acodec&&f.acodec!=='none'&&(!f.vcodec||f.vcodec==='none'));
  const scoreV=(f)=>{ let sc=0;
    if(/^avc1/.test(f.vcodec)) sc+=100; else if(/^(vp9|av01)/.test(f.vcodec)) sc-=60;
    if(f.ext==='mp4') sc+=20;
    sc+=Math.min(f.height||0,height)/10;
    const est=estBytes(f,duration); if(est&&est>budget) sc-=200; if(est&&est<=budget) sc+=30;
    return sc; };
  const scoreA=(f)=>{ let sc=0; if(/^mp4a/.test(f.acodec)) sc+=50; if(f.ext==='m4a') sc+=20; sc+=Math.min(f.abr||0,160)/10; return sc; };
  const bestA=auds.sort((a,b)=>scoreA(b)-scoreA(a))[0];
  // combined (audio+video in one) h264 mp4 is fastest/most reliable
  const combined=vids.filter(f=>f.acodec&&f.acodec!=='none').sort((a,b)=>scoreV(b)-scoreV(a))[0];
  const vOnly=vids.filter(f=>!f.acodec||f.acodec==='none').sort((a,b)=>scoreV(b)-scoreV(a))[0];
  const cands=[];
  if(vOnly&&bestA&&/^avc1/.test(vOnly.vcodec)) cands.push(`${vOnly.format_id}+${bestA.format_id}`);
  if(combined&&/^avc1/.test(combined.vcodec)) cands.push(String(combined.format_id));
  if(vOnly&&bestA) cands.push(`${vOnly.format_id}+${bestA.format_id}`);
  if(combined) cands.push(String(combined.format_id));
  return [...new Set(cands)];
}
async function probeFormats(target,client){
  try{ const {stdout}=await runYtDlp([...baseArgs(client),'--dump-single-json','--skip-download',target],45000);
    const j=JSON.parse(stdout); return {formats:j.formats||[],duration:Number(j.duration)||0,title:j.title||''};
  }catch(e){ console.error('[probeFormats]',String(e.stderr||e.message).slice(-200)); return null; }
}
async function ytDlpAvailable() {
  try { await execFileAsync('yt-dlp', ['--version'], { timeout: 10000 }); return true; }
  catch { return false; }
}
async function ffmpegAvailable() {
  try { await execFileAsync('ffmpeg', ['-version'], { timeout: 10000 }); return true; }
  catch { return false; }
}

// Probe search results / URL: candidate list (title+duration+url),
// non-live first, 30s-30min preferred. .song/.video walk this list:
// if the top hit is DRM/403/bot-blocked (live log 2026-12-31: video
// AX6OrbgS8lI failed every client), try the NEXT result automatically
// instead of giving up on the first one.
async function probeCandidates(target) {
  const isSearch = /^(ytsearch|scsearch)/.test(target);
  for (const client of CLIENTS.slice(0, 2)) {
    try {
      const { stdout } = await runYtDlp([
        ...baseArgs(client), '--dump-single-json', '--skip-download',
        ...(isSearch ? ['--flat-playlist'] : []), target,
      ], 45000);
      const j = JSON.parse(stdout);
      const entries = (j.entries || [j]).filter((e) => e && !e.is_live && e.live_status !== 'is_live');
      const map = (e) => ({
        title: e.title || '', duration: Number(e.duration) || 0,
        url: e.webpage_url || (e.id ? `https://www.youtube.com/watch?v=${e.id}` : target),
      });
      const good = entries.filter((e) => e.duration >= 30 && e.duration <= 1800).map(map);
      const rest = entries.filter((e) => !(e.duration >= 30 && e.duration <= 1800)).map(map);
      const out = [...good, ...rest].filter((c, i, a) => c.url && a.findIndex((x) => x.url === c.url) === i);
      if (out.length) return out;
    } catch (e) { console.error('[probe]', String(e.stderr || e.message).slice(-200)); }
  }
  return [];
}
async function probe(target) { return (await probeCandidates(target))[0] || null; }

function friendlyError(stderr, label) {
  const s = String(stderr || '');
  if (/DRM|403|Forbidden|Requested format is not available|formats.*unavailable/i.test(s)) return `এই ${label}-এর এই version-টা protected/blocked (DRM/403)। অন্য নাম বা অন্য version try করো।`;
  if (/Sign in to confirm|bot|cookies/i.test(s)) return `YouTube server-কে bot-check করছে এখন। ২-৩ মিনিট পরে আবার try করো, অথবা direct YouTube link দাও।`;
  if (/Video unavailable|Private video|removed/i.test(s)) return `এই ${label} টা YouTube-এ unavailable/private। অন্য নাম দিয়ে try করো।`;
  if (/max-filesize|File is larger/i.test(s)) return `এই ${label} টা WhatsApp-এর জন্য অনেক বড় (55MB limit)। ছোট/অন্য version try করো।`;
  if (/Unsupported URL|Unable to extract/i.test(s)) return `Link টা পড়তে পারলাম না। ${label}-এর নাম লিখে try করো।`;
  if (/timed out|timeout|ETIMEDOUT|ECONNRESET|network/i.test(s)) return `Network slow/timeout হয়েছে। আবার try করো King।`;
  return `Download fail হয়েছে। অন্য নাম বা direct YouTube link দিয়ে try করো।`;
}


// Merged output first: yt-dlp separate-stream leftovers look like
// media.f137.mp4 / media.f140.m4a — sending the audio-only one as a
// "video" gives exactly the black-screen-with-audio bug.
function pickMediaFile(names) {
  const files = names.filter((f) => f.startsWith('media.') && !f.endsWith('.part'));
  const rank = (f) => (/^media\.mp4$/.test(f) ? 0
    : /^media\.(mkv|webm|mov)$/.test(f) ? 1
    : /^media\.f\d+\./.test(f) ? 3 : 2);
  return files.sort((a, b) => rank(a) - rank(b));
}

async function tryDownload(dir, kind, target, height, deadline = Date.now() + 240000, maxClients = CLIENTS.length, onProgress = null, duration = 0) {
  const outTemplate = path.join(dir, 'media.%(ext)s');
  let lastErr = null;
  for (const client of CLIENTS.slice(0, maxClients)) {
    if (Date.now() > deadline) throw lastErr || new Error('download timeout');
    // clean partials between attempts
    for (const f of await fs.promises.readdir(dir).catch(() => [])) {
      await fs.promises.rm(path.join(dir, f), { force: true }).catch(() => {});
    }
    let format = kind === 'audio'
      ? 'ba/bestaudio/best'
      : `bv*[height<=${height}][vcodec^=avc1][ext=mp4]+ba[acodec^=mp4a]/bv*[height<=${height}][vcodec^=avc1]+ba[ext=m4a]/b[height<=${height}][vcodec^=avc1]/bv*[height<=${height}]+ba/b[height<=${height}]/b`;
    // v2.2.8 smart detection: probe real formats once per client and
    // pick an exact format id that is h264+aac AND fits the size
    // budget — selector chains could pick a >55MB stream that dies
    // at max-filesize after downloading ~98% (Motu Patlu report).
    if (kind === 'video' && /^https?:/.test(target)) {
      const pf = await probeFormats(target, client);
      const smart = pf && pickSmartFormat(pf.formats, height, duration || pf.duration);
      if (smart && smart.length) { format = smart.join('/'); console.log(`[video] smart format=${format} h<=${height}`); }
    }
    const args = kind === 'audio'
      ? [...baseArgs(client), '-f', format, '-x', '--audio-format', 'mp3', '--audio-quality', '192K',
         '--match-filter', '!is_live', '--max-filesize', '55M', '-o', outTemplate, target]
      : [...baseArgs(client), '-f', format, '--merge-output-format', 'mp4',
         '--match-filter', '!is_live', '--max-filesize', '55M', '-o', outTemplate, target];
    try {
      await runYtDlpProgress(args, Math.max(30000, Math.min(150000, deadline - Date.now())), onProgress);
      const files = pickMediaFile(await fs.promises.readdir(dir));
      if (!files.length) throw new Error('no file produced');
      const filePath = path.join(dir, files[0]);
      const { size } = await fs.promises.stat(filePath);
      if (size < 10000) throw new Error('file too small');
      return { filePath, size };
    } catch (e) {
      // yt-dlp can exit non-zero after a successful download
      // (e.g. --max-downloads reached = exit 101). Trust the file.
      try {
        const files = pickMediaFile(await fs.promises.readdir(dir));
        if (files.length) {
          const filePath = path.join(dir, files[0]);
          const { size } = await fs.promises.stat(filePath);
          if (size >= 10000) return { filePath, size };
        }
      } catch {}
      lastErr = e;
      console.error(`[yt-dlp ${kind} client=${client || 'default'}]`, String(e.stderr || e.message).slice(-400));
      // Too-big / unavailable / DRM won't be fixed by another client —
      // fail fast so the caller can move to the NEXT search result.
      if (/max-filesize|Video unavailable|Private video|DRM|Requested format is not available/i.test(String(e.stderr || ''))) break;
    }
  }
  throw lastErr || new Error('download failed');
}

// Probe real stream details. Codec NAME alone is not enough: h264
// 10-bit (yuv420p10le) and AV1/VP9 both give WhatsApp a black screen
// with working audio (user report 2027-01-01, .video Motu Patlu).
async function probeVideo(filePath) {
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v', 'error', '-show_entries',
      'stream=index,codec_type,codec_name,pix_fmt,profile,width,height:stream_disposition=attached_pic:format=duration',
      '-of', 'json', filePath,
    ], { timeout: 30000 });
    const j = JSON.parse(stdout);
    const streams = j.streams || [];
    const video = streams.find((st) => st.codec_type === 'video' && !(st.disposition && st.disposition.attached_pic))
      || streams.find((st) => st.codec_type === 'video') || null;
    const audio = streams.find((st) => st.codec_type === 'audio') || null;
    return { video, audio, duration: Number(j.format && j.format.duration) || 0 };
  } catch { return { video: null, audio: null, duration: 0 }; }
}
function isWhatsAppPlayable(p) {
  return !!(p.video && p.video.codec_name === 'h264'
    && p.video.pix_fmt === 'yuv420p'
    && p.video.width > 0 && p.video.height > 0
    && p.video.width % 2 === 0 && p.video.height % 2 === 0
    && (!p.audio || p.audio.codec_name === 'aac'));
}

// Ensure WhatsApp-playable mp4: h264 (8-bit yuv420p) + aac + faststart,
// <=55MB. Anything else is transcoded; if that fails we throw rather
// than send a black-screen video.
async function fixVideo(dir, filePath, duration) {
  const out = path.join(dir, 'fixed.mp4');
  const probe = await probeVideo(filePath);
  const { size } = await fs.promises.stat(filePath);
  console.log(`[video] probe v=${probe.video ? `${probe.video.codec_name}/${probe.video.pix_fmt}/${probe.video.width}x${probe.video.height}` : 'none'} a=${probe.audio ? probe.audio.codec_name : 'none'} size=${(size / 1048576).toFixed(1)}MB`);
  if (!probe.video) throw new Error('no video stream in download');
  if (isWhatsAppPlayable(probe) && size <= MAX_BYTES) {
    // Cheap remux for faststart (moov at front) so WhatsApp can stream it.
    try {
      await execFileAsync('ffmpeg', ['-y', '-i', filePath,
        '-map', `0:${probe.video.index}`, ...(probe.audio ? ['-map', `0:${probe.audio.index}`] : []),
        '-c', 'copy', '-movflags', '+faststart', out], { timeout: 120000 });
      const s2 = (await fs.promises.stat(out)).size;
      if (s2 > 10000 && s2 <= MAX_BYTES) return { filePath: out, size: s2 };
    } catch {}
    return { filePath, size };
  }
  // Transcode: explicit stream map (never an attached thumbnail),
  // even dimensions, 8-bit yuv420p, High profile, AAC, faststart.
  // Bitrate budget from duration targets ~48MB when size is the issue;
  // codec-only fixes keep quality with CRF instead.
  const dur = duration > 0 ? duration : (probe.duration > 0 ? probe.duration : 600);
  const srcH = probe.video.height || 480;
  const height = Math.min(srcH, dur > 1200 ? 360 : 480);
  const evenH = height % 2 ? height - 1 : height;
  const sizeDriven = size > MAX_BYTES;
  const totalKbps = Math.max(250, Math.floor((48 * 8 * 1024) / dur));
  const vKbps = Math.max(150, totalKbps - 96);
  await execFileAsync('ffmpeg', [
    '-y', '-i', filePath,
    '-map', `0:${probe.video.index}`, ...(probe.audio ? ['-map', `0:${probe.audio.index}`] : ['-an']),
    '-vf', `scale=-2:${evenH}:flags=lanczos,format=yuv420p`,
    '-c:v', 'libx264', '-profile:v', 'high', '-level', '4.0', '-pix_fmt', 'yuv420p',
    '-preset', dur > 600 ? 'ultrafast' : 'veryfast',
    ...(sizeDriven ? ['-b:v', `${vKbps}k`, '-maxrate', `${vKbps}k`, '-bufsize', `${vKbps * 2}k`]
                    : ['-crf', '23', '-maxrate', '2500k', '-bufsize', '5000k']),
    ...(probe.audio ? ['-c:a', 'aac', '-b:a', '96k', '-ac', '2'] : []),
    '-movflags', '+faststart', out,
  ], { timeout: 240000 });
  const s2 = (await fs.promises.stat(out)).size;
  const check = await probeVideo(out);
  console.log(`[video] fixed v=${check.video ? `${check.video.codec_name}/${check.video.pix_fmt}` : 'none'} a=${check.audio ? check.audio.codec_name : 'none'} size=${(s2 / 1048576).toFixed(1)}MB`);
  if (!isWhatsAppPlayable(check)) throw new Error('transcode did not produce playable h264');
  return { filePath: out, size: s2 };
}

// WhatsApp media upload can fail once on a flaky socket even when the
// download worked — retry the send before telling the user it failed.
async function sendWithRetry(ctx, content) {
  try { return await ctx.sock.sendMessage(ctx.jid, content); }
  catch (e) {
    console.error('[media send retry]', e.message);
    await new Promise((r) => setTimeout(r, 3000));
    return ctx.sock.sendMessage(ctx.jid, content);
  }
}

async function downloadMedia(ctx, kind) {
  const query = (ctx.text || '').trim();
  const label = kind === 'audio' ? 'song' : 'video';
  if (!query) return ctx.reply(box('USAGE', [`📌 *.${label} <name or YouTube link>*`, `💡 Example: .${label} ${kind === 'audio' ? 'Anuv Jain Husn' : 'Doraemon Hindi episode'}`], '📖'));
  const searchLink = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
  if (!(await ytDlpAvailable())) {
    return ctx.reply(box('DOWNLOADER', ['⚠️ Downloader server-এ এখনো ready না।', `🔎 Search: ${searchLink}`], '⬇️'));
  }
  const isUrl = /^https?:\/\//i.test(query);
  // Search 5 and take first non-live (old ytsearch1 often picked a live stream).
  const target = isUrl ? query : `ytsearch5:${query}`;
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'vip-mamun-bot-'));
  const prog = createProgress(ctx, kind === 'audio' ? '🎵 SONG' : '🎬 VIDEO');
  try {
    await prog.start(`${kind === 'audio' ? '🎵 Song' : '🎬 Video'} খুঁজছি: *${query.slice(0, 60)}*`);
    const candidates = isUrl
      ? [{ title: query, duration: 0, url: query }]
      : await probeCandidates(`ytsearch8:${query}`);
    if (!candidates.length) candidates.push({ title: query, duration: 0, url: target });
    const totalDeadline = Date.now() + (kind === 'audio' ? 240000 : 300000);
    if (candidates[0]) await prog.stage('found', `✅ পেয়েছি: *${(candidates[0].title || query).slice(0, 60)}*`);
    let lastErr = null, done = false;
    for (let ci = 0; ci < candidates.length && !done; ci++) {
      const info = candidates[ci];
      const duration = info.duration || 0;
      const title = info.title || query;
      const dlTarget = info.url;
      const perCandidate = Math.min(totalDeadline, Date.now() + (ci === 0 ? 150000 : 90000));
      try {
        if (kind === 'audio') {
          const { filePath, size } = await tryDownload(dir, 'audio', dlTarget, 0, perCandidate, ci === 0 ? CLIENTS.length : 3, (pct) => prog.update('downloading', '⬇️ Download হচ্ছে', pct), duration);
          if (size > MAX_BYTES) throw Object.assign(new Error('max-filesize'), { stderr: 'max-filesize' });
          await sendWithRetry(ctx, {
            audio: await fs.promises.readFile(filePath), mimetype: 'audio/mpeg',
            fileName: `${title.slice(0, 60)}.mp3`,
          });
          done = true; break;
        }
        let height = duration > 900 ? 360 : duration > 420 ? 480 : 720;
        let result = null, candErr = null;
        for (const h of [height, 480, 360].filter((v, i, a) => a.indexOf(v) === i && v <= height)) {
          try { result = await tryDownload(dir, 'video', dlTarget, h, perCandidate, ci === 0 ? CLIENTS.length : 3, (pct) => prog.update('downloading', `⬇️ Download হচ্ছে (${h}p)`, pct), duration); height = h; break; }
          catch (e) { candErr = e; if (!/max-filesize|File is larger/i.test(String(e.stderr || ''))) break; }
        }
        if (!result) throw candErr || new Error('download failed');
        await prog.stage('processing', '🎞️ WhatsApp-ready করছি');
        if (await ffmpegAvailable()) result = await fixVideo(dir, result.filePath, duration);
        const buffer = await fs.promises.readFile(result.filePath);
        if (result.size > 15 * 1024 * 1024) { // WhatsApp inline video stalls ~98% over ~15MB; document delivers
          await sendWithRetry(ctx, {
            document: buffer, mimetype: 'video/mp4', fileName: `${title.slice(0, 60)}.mp4`,
            caption: `🎬 ${title}\n📦 ${(result.size / 1048576).toFixed(1)} MB — বড় video তাই document হিসেবে পাঠালাম, tap করে download/play করো।\n👑 VIP MAMUN Bot`,
          });
        } else {
          await sendWithRetry(ctx, {
            video: buffer, mimetype: 'video/mp4',
            caption: `🎬 *${title}*\n📦 ${(result.size / 1048576).toFixed(1)} MB • ${height}p\n👑 VIP MAMUN Bot 💎`,
          });
        }
        done = true;
      } catch (e) {
        lastErr = e;
        console.error(`[${label} candidate ${ci + 1}/${candidates.length} ${dlTarget}]`, String(e.stderr || e.message).slice(-300));
        if (Date.now() > totalDeadline - 20000) break;
        if (ci + 1 < candidates.length)
          await prog.stage('retry', `⚠️ এই version হলো না, পরেরটা try করছি (${ci + 2}/${candidates.length})`);
      }
    }
    // v2.2.4: YouTube blocks datacenter IPs (Railway) with bot-checks.
    // If every YouTube candidate failed, .song tries SoundCloud before
    // giving up — the user gets the song either way.
    if (!done && kind === 'audio' && !isUrl) {
      console.log(`[song] YouTube failed (${String(lastErr?.stderr || lastErr?.message || '').slice(-160)}), trying SoundCloud fallback`);
      await prog.stage('retry', '⚠️ YouTube block করছে, অন্য source থেকে আনছি');
      const sc = await probeCandidates(`scsearch5:${query}`);
      const scList = sc.length ? sc : [{ title: query, duration: 0, url: `scsearch1:${query}` }];
      for (let ci = 0; ci < scList.length && !done; ci++) {
        try {
          const { filePath, size } = await tryDownload(dir, 'audio', scList[ci].url, 0, Date.now() + 120000, 1, (pct) => prog.update('downloading', '⬇️ Download হচ্ছে', pct));
          if (size > MAX_BYTES) throw new Error('max-filesize');
          await sendWithRetry(ctx, {
            audio: await fs.promises.readFile(filePath), mimetype: 'audio/mpeg',
            fileName: `${(scList[ci].title || query).slice(0, 60)}.mp3`,
          });
          console.log(`[song] SoundCloud fallback OK: ${scList[ci].title} ${(size / 1048576).toFixed(1)}MB`);
          done = true;
        } catch (e) {
          lastErr = e;
          console.error(`[song soundcloud ${ci + 1}/${scList.length}]`, String(e.stderr || e.message).slice(-300));
        }
      }
    }
    if (!done) throw lastErr || new Error('download failed');
    await prog.done(`${label === 'song' ? '🎵 Song' : '🎬 Video'} ready ✅`);
  } catch (e) {
    console.error(`[${label}]`, String(e.stderr || e.message).slice(-500));
    await prog.fail(friendlyError(e.stderr || e.message, label));
    await ctx.reply(box(label.toUpperCase(), [`🔎 ${searchLink}`], kind === 'audio' ? '🎵' : '🎬')).catch(() => {});
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// Generic URL download (.fb/.insta/.tiktok/.twitter/.sendaudio/.sendvideo):
// yt-dlp handles most sites; hard 55MB cap; send by real file type.
async function downloadUrl(ctx, url, label = 'Video', forceKind = null) {
  if (!(await ytDlpAvailable())) return ctx.reply(box('DOWNLOADER', ['⚠️ Downloader server-এ এখনো ready না।'], '⬇️'));
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'vip-mamun-bot-'));
  const prog = createProgress(ctx, `⬇️ ${label.toUpperCase()}`);
  try {
    await prog.start(`${label} download হচ্ছে`);
    const outTemplate = path.join(dir, 'media.%(ext)s');
    const format = forceKind === 'audio' ? 'ba/bestaudio/best'
      : 'bv*[height<=720][vcodec^=avc1][ext=mp4]+ba[acodec^=mp4a]/bv*[height<=720][vcodec^=avc1]+ba[ext=m4a]/b[height<=720][vcodec^=avc1]/bv*[height<=720]+ba/b[height<=720]/best';
    const args = [...baseArgs(null), '-f', format, '--merge-output-format', 'mp4',
      ...(forceKind === 'audio' ? ['-x', '--audio-format', 'mp3', '--audio-quality', '192K'] : []),
      '--max-filesize', '55M', '-o', outTemplate, url];
    await runYtDlpProgress(args, 240000, (pct) => prog.update('downloading', `⬇️ ${label} download হচ্ছে`, pct));
    const files = (await fs.promises.readdir(dir)).filter((f) => f.startsWith('media.') && !f.endsWith('.part'));
    if (!files.length) throw new Error('no file produced');
    let filePath = path.join(dir, files[0]);
    let size = (await fs.promises.stat(filePath)).size;
    if (size < 5000) throw new Error('file too small');
    if (size > MAX_BYTES) { await prog.fail(`File অনেক বড় (${(size / 1048576).toFixed(1)} MB, limit 55 MB)`); return; }
    const ext = path.extname(filePath).toLowerCase();
    const buffer = await fs.promises.readFile(filePath);
    const cap = `${label} ✅\n📦 ${(size / 1048576).toFixed(1)} MB\n👑 VIP MAMUN Bot 💎`;
    if (forceKind === 'audio' || ['.mp3', '.m4a', '.ogg', '.opus'].includes(ext))
      await ctx.sock.sendMessage(ctx.jid, { audio: buffer, mimetype: 'audio/mpeg', fileName: files[0] });
    else if (['.jpg', '.jpeg', '.png', '.webp'].includes(ext))
      await ctx.sock.sendMessage(ctx.jid, { image: buffer, caption: cap });
    else if (['.mp4', '.mkv', '.webm', '.mov'].includes(ext)) {
      // Any container/codec goes through fixVideo; on failure the error
      // reply below fires instead of sending a black-screen video.
      if (await ffmpegAvailable()) {
        const fixed = await fixVideo(dir, filePath, 0);
        filePath = fixed.filePath; size = fixed.size;
      }
      await ctx.sock.sendMessage(ctx.jid, { video: await fs.promises.readFile(filePath), mimetype: 'video/mp4', caption: cap });
    } else
      await ctx.sock.sendMessage(ctx.jid, { document: buffer, mimetype: 'application/octet-stream', fileName: files[0], caption: cap });
    await prog.done(`${label} ready ✅`);
  } catch (e) {
    console.error('[downloadUrl]', String(e.stderr || e.message).slice(-400));
    await prog.fail(`${friendlyError(e.stderr || e.message, label.toLowerCase())} Link public কিনা check করো।`);
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
async function ytSearch(query, n = 5) {
  const { stdout } = await runYtDlp([...baseArgs(null), '--dump-single-json', '--skip-download', '--flat-playlist', `ytsearch${n}:${query}`], 60000);
  const j = JSON.parse(stdout);
  return (j.entries || []).filter(Boolean).map((e) => ({
    title: e.title || '', duration: Number(e.duration) || 0,
    url: e.webpage_url || (e.id ? `https://www.youtube.com/watch?v=${e.id}` : ''),
  }));
}
// Server-side truth for .mediacheck: what can THIS host actually reach?
async function mediaCheck() {
  const out = {};
  try { out.ytdlp = (await execFileAsync('yt-dlp', ['--version'], { timeout: 10000 })).stdout.trim(); }
  catch (e) { out.ytdlp = 'MISSING: ' + e.message; }
  try { out.ffmpeg = (await execFileAsync('ffmpeg', ['-version'], { timeout: 10000 })).stdout.split('\n')[0]; }
  catch (e) { out.ffmpeg = 'MISSING: ' + e.message; }
  try {
    const c = await probeCandidates('ytsearch3:Anuv Jain Husn');
    out.youtube = c.length ? `OK (${c.length} results, first: ${c[0].title.slice(0, 40)})` : 'NO RESULTS (bot-check?)';
  } catch (e) { out.youtube = 'FAIL: ' + String(e.stderr || e.message).slice(-120); }
  try {
    const c = await probeCandidates('scsearch3:Anuv Jain Husn');
    out.soundcloud = c.length ? `OK (${c.length} results)` : 'NO RESULTS';
  } catch (e) { out.soundcloud = 'FAIL: ' + String(e.stderr || e.message).slice(-120); }
  try {
    const res = await fetch('https://image.pollinations.ai/prompt/test%20cat?width=256&height=256&seed=1&model=turbo&referrer=vipmamunbot',
      { signal: AbortSignal.timeout(60000), headers: { 'User-Agent': 'Mozilla/5.0 VIP-MAMUN-Bot' } });
    const buf = Buffer.from(await res.arrayBuffer());
    out.pollinations = `HTTP ${res.status}, ${buf.length} bytes, jpeg=${buf[0] === 0xff && buf[1] === 0xd8}`;
  } catch (e) { out.pollinations = 'FAIL: ' + e.message; }
  return out;
}
module.exports = { downloadMedia, downloadUrl, ytSearch, ytDlpAvailable, ffmpegAvailable, mediaCheck, MAX_BYTES, fixVideo, probeVideo, isWhatsAppPlayable, pickMediaFile, pickSmartFormat, estBytes };
