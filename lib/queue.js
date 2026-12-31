function makeLimiter(max) {
  let active = 0; const waiting = [];
  const pump = () => { while (active < max && waiting.length) { const job = waiting.shift(); active++;
    job.fn().then(job.resolve, job.reject).finally(() => { active--; pump(); }); } };
  return { run(fn) { return new Promise((resolve, reject) => { waiting.push({ fn, resolve, reject }); pump(); }); },
    get active() { return active; }, get waiting() { return waiting.length; } };
}
// Separate queues so a long .video download never blocks .img/.song
// silently (that looked like "not working" to the user).
const heavy = makeLimiter(Number(process.env.HEAVY_CONCURRENCY || 3)); // downloads
const image = makeLimiter(Number(process.env.IMAGE_CONCURRENCY || 3)); // AI image / ephoto
const ai = makeLimiter(Number(process.env.AI_CONCURRENCY || 5));
module.exports = { makeLimiter, heavy, image, ai };
