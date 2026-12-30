function makeLimiter(max) {
  let active = 0; const waiting = [];
  const pump = () => { while (active < max && waiting.length) { const job = waiting.shift(); active++;
    job.fn().then(job.resolve, job.reject).finally(() => { active--; pump(); }); } };
  return { run(fn) { return new Promise((resolve, reject) => { waiting.push({ fn, resolve, reject }); pump(); }); },
    get active() { return active; }, get waiting() { return waiting.length; } };
}
const heavy = makeLimiter(Number(process.env.HEAVY_CONCURRENCY || 3));
const ai = makeLimiter(Number(process.env.AI_CONCURRENCY || 5));
module.exports = { makeLimiter, heavy, ai };
