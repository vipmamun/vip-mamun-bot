// Baileys 7.x is ESM-only; bot is CommonJS (Node 20 on Railway cannot
// require() ESM). Single cached dynamic-import loader for all callers.
let cached = null;
let stub = null;
function loadBaileys() {
  if (stub) return Promise.resolve(stub);
  if (!cached) cached = import('@whiskeysockets/baileys');
  return cached;
}
// Tests inject a fake downloader without installing Baileys.
function _setBaileysForTest(fake) { stub = fake; }
module.exports = { loadBaileys, _setBaileysForTest };
