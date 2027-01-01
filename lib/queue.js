function makeLimiter(max, name = 'queue', timeoutMs = 360000) {
  let active = 0; const waiting = [];
  const pump = () => { while (active < max && waiting.length) { const job = waiting.shift(); active++;
    // v2.2.4: hard timeout so one hung download can never block the
    // queue forever (that reads as "media commands not working").
    const timed = Promise.race([
      Promise.resolve().then(job.fn),
      new Promise((_, rej) => { const t = setTimeout(() => rej(new Error(name + ' job timeout')), timeoutMs); t.unref?.(); }),
    ]);
    timed.then(job.resolve, job.reject).finally(() => { active--; pump(); }); } };
  return { run(fn) { return new Promise((resolve, reject) => { waiting.push({ fn, resolve, reject }); pump(); }); },
    get active() { return active; }, get waiting() { return waiting.length; } };
}
// Separate queues so a long .video download never blocks .img/.song
// silently (that looked like "not working" to the user).
const heavy = makeLimiter(Number(process.env.HEAVY_CONCURRENCY || 3), 'download', 420000); // downloads
const image = makeLimiter(Number(process.env.IMAGE_CONCURRENCY || 3), 'image', 300000); // AI image / ephoto
const ai = makeLimiter(Number(process.env.AI_CONCURRENCY || 5), 'ai', 180000);
module.exports = { makeLimiter, heavy, image, ai };
