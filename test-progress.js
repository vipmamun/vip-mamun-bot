// v2.2.8 tests: single-message progress + smart format pick.
const assert = require('assert');
const { createProgress, render, bar } = require('./lib/progress');
const { pickSmartFormat } = require('./lib/downloader');

(async () => {
  assert.strictEqual(bar(0), '░░░░░░░░░░░░');
  assert.strictEqual(bar(100), '████████████');
  assert.ok(render({ title: 'VIDEO', stage: 'downloading', detail: 'x', pct: 50, frame: 1 }).includes('50%'));

  // One message, edits itself; throttle; done final edit.
  const sent = [];
  const ctx = { jid: 'g@g.us', fullMessage: { key: { id: 'cmd' } },
    sock: { sendMessage: async (jid, content) => { sent.push(content); return { key: { id: 'p1', remoteJid: jid } }; } } };
  const prog = createProgress(ctx, '🎬 VIDEO');
  await prog.start('খুঁজছি');
  await prog.stage('found', 'পেয়েছি');
  await prog.update('downloading', 'Download', 42); // throttled (may skip)
  await new Promise((r) => setTimeout(r, 1300));
  await prog.update('downloading', 'Download', 80);
  await prog.done('ready');
  assert.ok(sent.length >= 3, 'progress sends: ' + sent.length);
  assert.ok(!sent[0].edit, 'first is new message');
  assert.ok(sent.slice(1).every((c) => c.edit && c.edit.id === 'p1'), 'rest are edits of same message');
  assert.ok(sent[sent.length - 1].text.includes('ready'));

  // Edit failure -> no spam, no throw.
  let n = 0;
  const ctx2 = { jid: 'g@g.us', sock: { sendMessage: async () => { n++; if (n > 1) throw new Error('edit unsupported'); return { key: { id: 'p2' } }; } } };
  const p2 = createProgress(ctx2, 'X');
  await p2.start('a'); await p2.stage('found', 'b'); await p2.done('c');

  // Smart format: h264+aac fitting budget beats AV1 and oversized 720p.
  const formats = [
    { format_id: '248', vcodec: 'vp9', acodec: 'none', height: 720, ext: 'webm', filesize: 20e6 },
    { format_id: '136', vcodec: 'avc1.64001f', acodec: 'none', height: 720, ext: 'mp4', filesize: 80e6 },
    { format_id: '135', vcodec: 'avc1.4d401f', acodec: 'none', height: 480, ext: 'mp4', filesize: 25e6 },
    { format_id: '140', vcodec: 'none', acodec: 'mp4a.40.2', ext: 'm4a', abr: 128 },
    { format_id: '18', vcodec: 'avc1.42001E', acodec: 'mp4a.40.2', height: 360, ext: 'mp4', filesize: 15e6 },
  ];
  const pick = pickSmartFormat(formats, 720, 660);
  assert.strictEqual(pick[0], '135+140', JSON.stringify(pick));
  assert.ok(pick.includes('18'));
  console.log('test-progress: ALL PASS');
})().catch((e) => { console.error(e); process.exit(1); });
