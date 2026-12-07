// Usage: node e2e.js <worker-url>   (secret read from ../.env.txt; prints only non-secret results)
import fs from 'node:fs';
const url = process.argv[2];
if (!url) { console.error('usage: node e2e.js <worker-url>'); process.exit(1); }
const env = {};
for (const l of fs.readFileSync(new URL('../.env.txt', import.meta.url), 'utf8').split(/\r?\n/)) {
  const i = l.indexOf('='); if (i > 0) env[l.slice(0, i).trim()] = l.slice(i + 1).trim();
}
if (!env.WEBHOOK_SECRET) { console.error('WEBHOOK_SECRET missing in .env.txt'); process.exit(1); }
const call = (h) => fetch(url, { method: 'POST', headers: h, body: '{}', signal: AbortSignal.timeout(60000) });
console.log('no secret ->', (await call({})).status, '(expect 401)');
console.log('GET ->', (await fetch(url, { signal: AbortSignal.timeout(15000) })).status, '(expect 405)');
const r = await call({ 'X-Webhook-Secret': env.WEBHOOK_SECRET });
console.log('with secret ->', r.status, await r.text());
