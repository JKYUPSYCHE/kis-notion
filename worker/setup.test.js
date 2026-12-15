// Self-check for setup.js: no network, no wrangler, no Notion. Run: node setup.test.js
// Each check is its own t(...) so one failure does not hide the others. SETUP_MODULE=./other.js runs the same checks against another copy of setup.js.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { ROUTES, ORDER_CARD } from './src/routes.js';
const S = await import(process.env.SETUP_MODULE || './setup.js');
const { Stop, RULES, NEW_COLS, kvIdOf, withKvId, workerName, parseKvList, writeAtomic, renderIds, idsDiff, findPageId, notionApi, discoverIds, run, setup, createIo } = S;

const here = path.dirname(fileURLToPath(import.meta.url)), read = (...p) => fs.readFileSync(path.join(here, ...p), 'utf8');
const TRACKED = read('wrangler.toml'), EXAMPLE = read('src/ids.example.js');
const results = [];
const t = async (name, fn) => { try { await fn(); results.push([name, null]); } catch (e) { results.push([name, e]); } };
const rejects = async (p, re, msg) => { try { await p; } catch (e) { assert.match(e.message, re, msg); return e; } assert.fail(`no error: ${msg}`); };
const U = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, H32 = c => c.repeat(32);
const NAMES = [...EXAMPLE.matchAll(/export const (\w+) =/g)].map(m => m[1]);

// ---------- fake Notion: the structure of the real page ----------
// Page: [info callout (fresh copy only)] heading_2 Overview | column_list [col1: Overview callout + button, col2: decoy callout] | callout 추이 [linked views, column_lists] |
// callout 주문 [views, buttons, order card callout] | callout 포트폴리오 [views] | divider | callout [toggle 보유 상세, toggle 사용법, toggle dbs = the 7 originals, child_page AI(live)].
// Live page also has two top-level child_pages, each a full copy with its own 7 tables. opt.linked = how linked views come back:
// 'child_database' (block whose database is the same data source) | 'unsupported' | 'omit' | 'link404' (child_database block that cannot be read as a database).
function fakeNotion(opt = {}) {
  const linked = opt.linked ?? 'child_database', PAGE = U(1), kids = {}, dbs = {}, dss = {}, rowsOf = {}, pageIds = []; let n = 100;
  const id = () => U(n++);
  const blk = (type, extra = {}, ch) => { const b = { id: id(), type, has_children: !!ch, ...extra }; if (ch) kids[b.id] = ch.filter(Boolean); return b; };
  const rich = s => ({ rich_text: [{ plain_text: s }] });
  const callout = (s, ch) => blk('callout', { callout: rich(s) }, ch), head = (ty, s) => blk(ty, { [ty]: rich(s) }), toggle = (s, ch) => blk('toggle', { toggle: rich(s) }, ch);
  const cols = (...cs) => blk('column_list', {}, cs.map(c => blk('column', {}, c)));
  const cpage = (title, ch) => { const b = blk('child_page', { child_page: { title } }, ch); pageIds.push(b.id); return b; };
  const original = (rule, props) => { const d = id(), s = id(); dbs[d] = { data_sources: [{ id: s, name: rule }] }; dss[s] = { properties: Object.fromEntries(props.map(p => [p, { type: 'rich_text' }])) };
    return { ds: s, block: { id: d, type: 'child_database', has_children: false, child_database: { title: rule } } }; };
  const view = ds => { if (linked === 'omit' || !ds) return null; if (linked === 'unsupported') return blk('unsupported'); const b = blk('child_database', { child_database: { title: 'view' } }); if (linked === 'child_database') dbs[b.id] = { data_sources: [{ id: ds, name: 'view' }] }; return b; };
  const structure = (o = {}) => {
    const made = {}, originals = [];
    for (const [k, r] of Object.entries(RULES)) { if (o.drop === k) continue;
      for (let i = 0; i < (o.dup === k ? 2 : 1); i++) { const x = original(k, [...r.need, ...(k === 'HOLD_DS' && !opt.noAcct ? ['계좌'] : []), ...(k === 'PORT_DS' && !opt.noIncl ? ['포함 종목코드'] : [])]); if (!i) made[k] = x.ds; originals.push(x.block); } }
    const row = id(); if (made.SUMMARY_DS) rowsOf[made.SUMMARY_DS] = o.rows ?? [{ id: row }];
    const v = k => view(made[k]), dash = callout(o.dashText ?? '평가금액  ₩1,000'), last = callout('', [toggle('보유 상세', [v('HOLD_DS'), v('HOLD_DS')]), toggle('사용법', [blk('paragraph', { paragraph: rich('사용법') })]), toggle('dbs', originals)]);
    const top = [...(o.info ? [callout('ℹ️ 안내')] : []), ...(o.noHeading ? [] : [head('heading_2', 'Overview')]),
      o.noCols ? blk('paragraph', { paragraph: rich('x') }) : cols([dash, blk('unsupported')], [callout('다른 콜아웃')]),
      callout('', [head('heading_3', '추이'), v('DAILY_DS'), v('CMP_DS'), cols([v('ASSET_DS')], [v('MONTH_DS')])]),
      callout('', [head('heading_3', '주문'), v('SUMMARY_DS'), v('HOLD_DS'), blk('unsupported'), callout('주문 미리보기 카드'), blk('unsupported')]),
      callout('', [head('heading_3', '포트폴리오'), v('HOLD_DS'), v('HOLD_DS'), v('HOLD_DS')]), blk('divider'), last];
    return { top, made, row, dash, last };
  };
  const main = structure({ info: !opt.live, dashText: opt.dashText, drop: opt.drop, dup: opt.dup, rows: opt.rows, noHeading: opt.noHeading, noCols: opt.noCols }), top = [...main.top];
  if (opt.live) { kids[main.last.id].push(cpage('AI를 위한 판단기준', [blk('paragraph', { paragraph: rich('기준') })])); top.push(cpage('Invest 템플릿', structure({ info: true }).top), cpage('Invest (데모 · 가상 데이터)', structure().top)); }
  if (opt.deep) { let c = toggle('x', []); for (let i = 0; i < 10; i++) c = toggle('x', [c]); top.push(c); }
  if (opt.manyDbs) top.push(toggle('many', Array.from({ length: 45 }, () => original('X', ['a']).block)));
  kids[PAGE] = top;
  const users = opt.users ?? [{ id: U(60), type: 'person', name: 'Me' }, { id: U(61), type: 'bot', name: 'Bot' }], hits = [];
  const fetch = async (url, init) => {
    const p = url.slice('https://api.notion.com/v1'.length), [pp, qs] = p.split('?'), q = new URLSearchParams(qs || ''), m = init.method; hits.push(`${m} ${pp}`);
    assert.ok(/^Bearer [!-~]+$/.test(init.headers.Authorization) && init.signal, 'auth header + timeout signal on every call');
    const ok = b => new Response(JSON.stringify(b)), bad = (s, code) => new Response(JSON.stringify({ code }), { status: s });
    let x;
    if (m === 'GET' && pp === `/pages/${PAGE}`) return opt.status ? bad(opt.status, 'object_not_found') : ok({ id: PAGE });
    if (m === 'GET' && (x = /^\/blocks\/(.+)\/children$/.exec(pp)) && kids[x[1]]) {
      const l = kids[x[1]], s = Number(q.get('start_cursor') || 0), inf = opt.infinite && x[1] === PAGE; // 2 per page: paging is exercised
      return ok({ results: l.slice(s, s + 2), has_more: inf || s + 2 < l.length, next_cursor: String(inf ? 0 : s + 2) });
    }
    if (m === 'GET' && (x = /^\/databases\/(.+)$/.exec(pp)) && dbs[x[1]]) return ok(dbs[x[1]]);
    if (m === 'GET' && (x = /^\/data_sources\/(.+)$/.exec(pp)) && dss[x[1]]) return ok(dss[x[1]]);
    if (m === 'PATCH' && (x = /^\/data_sources\/(.+)$/.exec(pp)) && dss[x[1]]) { Object.assign(dss[x[1]].properties, JSON.parse(init.body).properties); return ok({}); }
    if (m === 'POST' && (x = /^\/data_sources\/(.+)\/query$/.exec(pp)) && dss[x[1]]) return ok({ results: rowsOf[x[1]] ?? [] });
    if (m === 'GET' && pp === '/users') return opt.users403 ? bad(403, 'restricted_resource') : ok({ results: users, has_more: !!opt.usersMore, next_cursor: 'c' });
    return bad(404, 'object_not_found');
  };
  return { fetch, hits, PAGE, made: main.made, row: main.row, dash: main.dash.id, pageIds, dss };
}
const expectIds = f => { const { SUMMARY_DS, ...six } = f.made; return { ...six, INVEST_PAGE: U(1), SUMMARY_PAGE: f.row, DASH_BLOCK: f.dash, NOTIFY_USER: U(60) }; };
const discover = (opt, extra) => { const f = fakeNotion(opt); return discoverIds(notionApi('ntn_test_token', f.fetch), U(1), extra).then(r => ({ ...r, f })); };

// ---------- 1. discovery on the real structure ----------
for (const live of [false, true]) for (const linked of ['child_database', 'unsupported', 'omit', 'link404']) {
  await t(`discovery: real page, ${live ? 'live (template + demo copies)' : 'fresh copy'}, linked views = ${linked}`, async () => {
    const r = await discover({ live, linked, dashText: live ? undefined : 'worker를 연결하면 이 칸에 평가금액·수익률·포트폴리오 상태가 표시됩니다.' });
    assert.deepEqual(r.ids, expectIds(r.f), 'exactly the 7 originals, the 현재 row, the Overview callout, the given page');
    assert.equal(new Set(Object.values(r.ids)).size, 10);
    assert.equal(r.f.hits.filter(h => h.startsWith('GET /data_sources/')).length, 7, 'a view and its original are one candidate');
    for (const pid of r.f.pageIds) assert.ok(!r.f.hits.includes(`GET /blocks/${pid}/children`), 'child pages are not entered');
  });
}
await t('discovery: paging (2 per page) and a missing table', async () => { const e = await rejects(discover({ drop: 'MONTH_DS' }), /MONTH_DS: 찾지 못함.*월.*해결/s, 'missing table'); assert.ok(!/HOLD_DS:/.test(e.message)); });
await t('discovery: duplicate tables (two originals)', () => rejects(discover({ dup: 'HOLD_DS' }), /HOLD_DS: 후보가 2개/, 'duplicate tables'));
await t('discovery: integration not connected (404) / bad token (401)', async () => { await rejects(discover({ status: 404 }), /INVEST_PAGE.*연결/s); await rejects(discover({ status: 401 }), /INVEST_PAGE.*토큰/s); });
await t('discovery: summary row count', async () => { await rejects(discover({ rows: [] }), /SUMMARY_PAGE.*0개/); await rejects(discover({ rows: [{ id: U(50) }, { id: U(51) }] }), /SUMMARY_PAGE.*2개 이상/); });
await t('DASH_BLOCK: first callout of the column_list after "Overview" (not the decoy in column 2)', async () => { const r = await discover({}); assert.equal(r.ids.DASH_BLOCK, r.f.dash); });
await t('DASH_BLOCK: no Overview heading / no column_list after it -> stop', async () => { await rejects(discover({ noHeading: true }), /DASH_BLOCK.*Overview" 제목이 없음/); await rejects(discover({ noCols: true }), /DASH_BLOCK.*열 묶음이 아님/); });
await t('DASH_BLOCK: the order-card callout is never taken', () => rejects(discover({ dashText: '주문 미리보기 카드' }), /DASH_BLOCK.*주문 미리보기 카드/));
await t('ORDER_CARD is one shared regex (routes.js), same value as before', () => {
  assert.ok(ORDER_CARD instanceof RegExp && ORDER_CARD.source === '^(주문 미리보기|리밸런싱 (미리보기|\\d단계))' && ORDER_CARD.test('리밸런싱 2단계') && !ORDER_CARD.test('평가금액'));
  for (const f of ['src/index.js', 'setup.js']) { const s = read(f); assert.ok(s.includes('ORDER_CARD') && !s.includes('주문 미리보기|리밸런싱'), `${f} uses the shared regex, not its own copy`); } });
await t('users: single / chosen / ambiguous / none', async () => {
  const two = [{ id: U(60), type: 'person', name: 'A' }, { id: U(62), type: 'person', name: 'B' }];
  await rejects(discover({ users: two }), /NOTIFY_USER.*2명/); assert.equal((await discover({ users: two }, { chooseUser: async l => l[1].id })).ids.NOTIFY_USER, U(62));
  await rejects(discover({ users: two }, { chooseUser: async () => 'bogus' }), /NOTIFY_USER/); // NOTIFY_USER is optional (user decision 2026-12-15): no readable users -> keep the known id, else '' (comment without mention)
  assert.equal((await discover({ users: [] })).ids.NOTIFY_USER, ''); assert.equal((await discover({ users403: true }, { knownUser: U(70) })).ids.NOTIFY_USER, U(70));
  const notes = []; assert.equal((await discover({ users403: true }, { note: m => notes.push(m) })).ids.NOTIFY_USER, ''); assert.ok(notes.some(m => /403/.test(m)) && notes.some(m => /멘션 없이/.test(m)));
  const r0 = await discover({}); assert.ok(renderIds(EXAMPLE, { ...r0.ids, NOTIFY_USER: '' }).includes("NOTIFY_USER = ''")); });
await t('caps: block calls (endless has_more) names the cap, no hang', async () => { const t0 = Date.now(); await rejects(discover({ infinite: true }), /블록 조회 횟수 한도\(60\)/); assert.ok(Date.now() - t0 < 5000); });
await t('caps: depth', () => rejects(discover({ deep: true }), /블록 깊이 한도\(8\)/));
await t('caps: database blocks', () => rejects(discover({ manyDbs: true }), /데이터베이스 블록 수 한도\(40\)/));
await t('caps: user pages (everything else found)', () => rejects(discover({ usersMore: true }), /사용자 목록 페이지 수 한도\(5\)/));
await t('discovery: several problems reported together', async () => { const e = await rejects(discover({ drop: 'PORT_DS', dup: 'HOLD_DS', rows: [] }), /./); assert.ok(/PORT_DS/.test(e.message) && /HOLD_DS/.test(e.message) && /SUMMARY_PAGE/.test(e.message)); });
await t('ids.js rendering: bad id never written, only values change', () => {
  const ids = Object.fromEntries(NAMES.map((n, i) => [n, U(200 + i)]));
  assert.throws(() => renderIds(EXAMPLE, { ...ids, HOLD_DS: "x'; process.exit(1); //" }), /HOLD_DS.*형식/); assert.throws(() => renderIds(EXAMPLE, { HOLD_DS: U(7) }), /이름이 다름/);
  const out = renderIds(EXAMPLE, ids); assert.equal(idsDiff(EXAMPLE, out).length, 10); assert.equal(idsDiff(out, out).length, 0);
  assert.equal(out.replace(/'[0-9a-f-]{36}'/g, "''"), EXAMPLE.replace(/'[0-9a-f-]{36}'/g, "''")); });
await t('notion call timeout / token format', async () => {
  const api = notionApi('ntn_x', (u, i) => new Promise((_, rej) => i.signal.addEventListener('abort', () => rej(new Error('aborted')))), 100), t0 = Date.now(), keep = setInterval(() => {}, 50); // AbortSignal.timeout does not keep the loop alive; a real fetch does
  try { await rejects(api('GET', '/pages/x'), /응답 없음/); } finally { clearInterval(keep); } assert.ok(Date.now() - t0 < 2000);
  assert.throws(() => notionApi('bad token\r\nX: y'), /토큰 형식/); });
await t('page URL parsing, incl. malformed %', () => {
  const id = '430a3b3c-4859-819f-8711-e0a28510d110';
  assert.equal(findPageId('https://www.notion.so/ws/Invest-430a3b3c4859819f8711e0a28510d110?pvs=4'), id); assert.equal(findPageId('430a3b3c4859819f8711e0a28510d110'), id);
  assert.equal(findPageId('https://www.notion.so/ws/Inv%zz-430a3b3c4859819f8711e0a28510d110'), id, 'malformed % with a valid id still works');
  assert.equal(findPageId('https://app.notion.com/p/Invest-430a3b3c4859819f8711e0a28510d110?source=copy_link'), id, 'app.notion.com links (Notion app copy link)');
  for (const bad of ['', 'https://evil.example/Invest-430a3b3c4859819f8711e0a28510d110', 'http://www.notion.so/x-430a3b3c4859819f8711e0a28510d110', 'https://www.notion.so/ws/Invest', 'https://www.notion.so/ws/Inv%zz%E0%A4%A', 'file:///etc/passwd', 'a; rm -rf /']) assert.throws(() => findPageId(bad), Stop, `a hint (Stop), not another error type: ${bad}`); });

// ---------- 2. wrangler.toml ----------
await t('wrangler.toml: placeholder only, rewrite byte-identical but the id', () => {
  assert.equal(kvIdOf(TRACKED), 'SET_BY_NPM_RUN_SETUP'); assert.ok(!/[0-9a-f]{32}/.test(TRACKED), 'no real id in the tracked file'); assert.equal(workerName(TRACKED), 'kis-notion');
  for (const x of [TRACKED, TRACKED.replace(/\n/g, '\r\n'), TRACKED.replace(/\n$/, '')]) {
    const out = withKvId(x, H32('a')), a = x.split(/(?<=\n)/), b = out.split(/(?<=\n)/);
    assert.equal(kvIdOf(out), H32('a')); assert.equal(a.length, b.length); assert.equal(a.filter((l, i) => l !== b[i]).length, 1, 'exactly one line differs');
    assert.equal(out.replace(H32('a'), 'SET_BY_NPM_RUN_SETUP'), x, 'byte-identical apart from the id'); }
  for (const k of ['crons', 'new_sqlite_classes', 'class_name', 'tag = "v1"', 'ORDER_GUARD']) assert.ok(withKvId(TRACKED, H32('c')).includes(TRACKED.split('\n').find(l => l.includes(k))), `${k} line unchanged`);
  assert.throws(() => withKvId(TRACKED, 'nothex'), /형식/); assert.throws(() => withKvId(TRACKED, H32('a') + '"; x'), /형식/);
  assert.throws(() => withKvId('name = "x"\n', H32('a')), /KIS_CACHE/); assert.throws(() => withKvId('[[kv_namespaces]]\nbinding = "OTHER"\nid = "x"\n', H32('a')), /KIS_CACHE/);
  assert.equal(workerName('name = "w"\n[[durable_objects.bindings]]\nname = "ORDER_GUARD"\n'), 'w');
  assert.deepEqual(parseKvList('Resource\n[\n { "id": "a", "title": "t", "supports_url_encoding": true }\n]\n'), [{ id: 'a', title: 't', supports_url_encoding: true }]);
  assert.deepEqual(parseKvList('[]'), []); assert.throws(() => parseKvList('Error: nope'), /읽지 못함/); assert.throws(() => parseKvList('[{"id":1}]'), /읽지 못함/); });
await t('malformed config error names the file actually read', () => {
  assert.throws(() => kvIdOf('x = 1\n', 'wrangler.local.toml'), /^Stop: wrangler\.local\.toml에서|wrangler\.local\.toml에서/); assert.throws(() => withKvId('x = 1\n', H32('a'), 'wrangler.local.toml'), /wrangler\.local\.toml에서/);
  assert.throws(() => kvIdOf('x = 1\n'), /wrangler\.toml에서/); });
await t('.gitignore: generated config and temp files; README/package.json agree', () => {
  const g = read('..', '.gitignore').split(/\r?\n/); for (const l of ['worker/wrangler.local.toml', 'worker/*.tmp', 'worker/src/*.tmp']) assert.ok(g.includes(l), l);
  assert.ok(JSON.parse(read('package.json')).scripts.deploy.includes('wrangler@4'), 'deploy script pinned to wrangler 4'); assert.ok(JSON.parse(read('package.json')).scripts.deploy.includes('--config wrangler.local.toml')); });
await t('atomic write: failure leaves the old file and no temp file', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kn-')), f = path.join(d, 'a.txt'); fs.writeFileSync(f, 'old'); const ren = fs.renameSync; fs.renameSync = () => { throw new Error('boom'); };
  try { assert.throws(() => writeAtomic(f, 'new'), /boom/); } finally { fs.renameSync = ren; }
  assert.equal(fs.readFileSync(f, 'utf8'), 'old'); assert.deepEqual(fs.readdirSync(d), ['a.txt']); writeAtomic(f, 'new'); assert.equal(fs.readFileSync(f, 'utf8'), 'new'); assert.deepEqual(fs.readdirSync(d), ['a.txt']); fs.rmSync(d, { recursive: true }); });

// ---------- 3. child processes ----------
await t('run: hang is killed, input goes to stdin, missing command, unsafe arg', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kn-')), s = path.join(d, 's.cjs');
  fs.writeFileSync(s, "setInterval(()=>{},1000)"); const t0 = Date.now(); await rejects(run('node', [s], { timeout: 400 }), /초 안에 끝나지 않아/, 'hang is killed'); assert.ok(Date.now() - t0 < 5000);
  fs.writeFileSync(s, "let b='';process.stdin.on('data',d=>b+=d).on('end',()=>process.stdout.write('got:'+b+' argv:'+process.argv.length))");
  assert.equal((await run('node', [s], { input: 'secret-value' })).out, 'got:secret-value argv:2'); await rejects(run('nonexistent-cmd-xyz', []), /실행 실패/); fs.rmSync(d, { recursive: true });
  if (process.platform === 'win32') await rejects(run('npx', ['x & calc']), /안전하지 않은/); });
await t('run: a timeout kills the whole tree (grandchild), not just the child', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kn-')), s = path.join(d, 's.cjs'), pidf = path.join(d, 'pid');
  fs.writeFileSync(s, `require('child_process').spawn(process.execPath,['-e','require("fs").writeFileSync(process.argv[1],String(process.pid));setInterval(()=>{},1000)',${JSON.stringify(pidf)}],{stdio:'ignore'});setInterval(()=>{},1000)`);
  await rejects(run('node', [s], { timeout: 1500 }), /초 안에 끝나지 않아/); const pid = Number(fs.readFileSync(pidf, 'utf8')), alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
  for (let i = 0; i < 30 && alive(); i++) await new Promise(r => setTimeout(r, 100)); assert.ok(!alive(), 'grandchild survived the timeout'); fs.rmSync(d, { recursive: true }); });

// ---------- 4. terminal ----------
await t('createIo: a multi-line paste stops instead of shifting later answers', async () => {
  if (process.env.SETUP_MODULE) throw new Error('(comparison run) the old createIo takes no input/output options: not testable');
  const input = new PassThrough(), io = createIo(() => {}, { input, output: new Writable({ write: (c, e, cb) => cb() }), detectPaste: true });
  try { const p = io.ask('q1: '); input.write('{"a":\n1}\n'); await rejects(p, /여러 줄/); const q = io.ask('q2: '); input.write('ok\n'); assert.equal(await q, 'ok', 'one line is fine afterwards');
    input.write('typed ahead\n'); await rejects(io.ask('q3: '), /여러 줄/, 'a line that arrived while nothing was asked also stops'); } finally { io.close(); } });
await t('createIo: piped answers (no paste detection) are served in order; blank lines ignored when detecting', async () => {
  if (process.env.SETUP_MODULE) throw new Error('(comparison run) the old createIo takes no input/output options: not testable');
  let input = new PassThrough(), io = createIo(() => {}, { input, output: new Writable({ write: (c, e, cb) => cb() }), detectPaste: false });
  try { input.write('a\nb\n'); assert.equal(await io.ask('1'), 'a'); assert.equal(await io.ask('2'), 'b'); } finally { io.close(); } // piped answers are queued ahead of the questions
  input = new PassThrough(); io = createIo(() => {}, { input, output: new Writable({ write: (c, e, cb) => cb() }), detectPaste: true });
  try { const p = io.ask('1'); input.write('a\n\n'); assert.equal(await p, 'a'); const q = io.ask('2'); input.write('b\n'); assert.equal(await q, 'b'); } finally { io.close(); } });
await t('createIo: one SIGINT handler, removed on close', () => {
  if (process.env.SETUP_MODULE) throw new Error('(comparison run) the old createIo takes no input/output options: not testable');
  const before = process.listenerCount('SIGINT'), io = createIo(() => {}, { input: new PassThrough(), output: new Writable({ write: (c, e, cb) => cb() }), detectPaste: false });
  assert.equal(process.listenerCount('SIGINT'), before + 1, 'exactly one process handler'); io.close(); io.close(); assert.equal(process.listenerCount('SIGINT'), before, 'removed'); });

// ---------- 5. the whole flow with fakes ----------
// The accounts come from account.csv (one ISA row, up to 3 extra rows): the ISA row becomes APP, APP_SECRET, CANO, ACNT_PRDT_CD, ISA_NAME; the others ACCOUNTS (list, no keys) + ACCT_<cano><prdt> (keys).
const SECRET = { APP: 'AppKeyVALUE-111', APP_SECRET: 'AppSecretVALUE-222', CANO: '48271956', ACNT_PRDT_CD: '01', TOKEN: 'ntn_TokenVALUE-333', WEB: 'WebhookTyped-444' };
const HEAD = ['계좌명', '종류', '계좌번호', '상품코드', '앱키', '시크릿'];
const ISAROW = ['ISA', 'ISA', SECRET.CANO, SECRET.ACNT_PRDT_CD, SECRET.APP, SECRET.APP_SECRET], PEN = ['연금저축', '연금저축', '87654321', '22', 'AccAppVALUE-555', 'AccSecretVALUE-666'], IRPROW = ['IRP', 'IRP', '11223344', '29', 'IrpAppVALUE-888', 'IrpSecretVALUE-999'];
const cell = c => (/[",\r\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c);
const csvText = (rows, { bom = true, nl = '\r\n', head = HEAD } = {}) => (bom ? '\uFEFF' : '') + [head, ...rows].map(r => r.map(cell).join(',')).join(nl) + nl;
const GOODCSV = () => csvText([ISAROW, PEN]);
const CP = (() => { const m = new Map(), d = new TextDecoder('euc-kr'); for (let a = 0xA1; a <= 0xFD; a++) for (let b = 0xA1; b <= 0xFE; b++) { const c = d.decode(Uint8Array.of(a, b)); if (c.length === 1 && c !== '\uFFFD' && !m.has(c)) m.set(c, [a, b]); } return m; })();
const cp949 = s => Buffer.from([...s].flatMap(c => (c.charCodeAt(0) < 128 ? [c.charCodeAt(0)] : CP.get(c) ?? (() => { throw new Error('no CP949 code for ' + c); })()))); // Excel's "CSV" (plain) bytes
const URLANS = () => 'https://www.notion.so/ws/Invest-' + U(1).replace(/-/g, '');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kn-'));
function rig(o = {}) {
  let dir = o.reuse?.dir, csvFile = o.reuse?.csvFile;
  if (!dir) { dir = tmp(); fs.mkdirSync(path.join(dir, 'src')); fs.writeFileSync(path.join(dir, 'wrangler.toml'), o.toml ?? TRACKED); fs.writeFileSync(path.join(dir, 'src/ids.example.js'), EXAMPLE);
    if (o.local != null) fs.writeFileSync(path.join(dir, 'wrangler.local.toml'), o.local); if (o.ids != null) fs.writeFileSync(path.join(dir, 'src/ids.js'), o.ids);
    csvFile = path.join(tmp(), 'account.csv'); if (o.csv !== null) fs.writeFileSync(csvFile, o.csv ?? GOODCSV()); } // the csv lives outside the worker folder: the "no secret in any file" check walks only that folder
  const opened = [], note = o.reuse?.note ?? fakeNotion(o.nopt), calls = [], out = [], prompts = [], applied = [], state = o.reuse?.state ?? { kv: o.kv ?? [], secrets: [...(o.secrets ?? [])], deployed: !o.noWorker, out: !!o.loggedOut, sub: !o.noSub };
  const fakeRun = async (cmd, args, opt = {}) => {
    calls.push({ cmd, args: [...args], input: opt.input, inherit: !!opt.inherit }); const a = args.join(' '), ok = (out = '', err = '') => ({ code: 0, out, err });
    if (cmd === 'npm') return o.npmFail ? { code: 1, out: 'assert failed', err: '' } : ok('tests ok');
    if (/ login$/.test(a)) { assert.ok(opt.inherit, 'login shares the terminal'); if (!o.loginFail) state.out = false; return ok(); }
    if (/ whoami$/.test(a)) return state.out ? ok('You are not authenticated.') : ok(o.whoami ?? 'logged in as someone@example.com');
    if (/kv namespace list/.test(a)) return o.kvListFail ? { code: 1, out: '', err: o.kvListFail } : ok(JSON.stringify(state.kv));
    if (/kv namespace create/.test(a)) { state.kv.push({ id: H32('d'), title: 'kis-notion-KIS_CACHE' }); return ok(`Add the following to your configuration file:\n[[kv_namespaces]]\nbinding = "KIS_CACHE"\nid = "${H32('d')}"`); }
    if (/secret list/.test(a) && o.listErr) return { code: 1, out: '', err: o.listErr };
    if (/secret list/.test(a)) return state.deployed ? ok(JSON.stringify(state.secrets.map(name => ({ name, type: 'secret_text' })))) : { code: 1, out: '', err: 'This Worker does not exist on your account. [code: 10007]' };
    if (/secret put/.test(a)) { const name = args[4]; if (!state.deployed) return { code: 1, out: '', err: 'Cannot confirm creating a new Worker without a terminal' };
      if (o.failPut === name) return { code: 1, out: '', err: o.failErr ? o.failErr(opt.input) : `upload failed for value ${opt.input}` }; if (!state.secrets.includes(name)) state.secrets.push(name); return ok('Success'); }
    if (/secret delete/.test(a)) { if (o.failDelete) return { code: 1, out: '', err: typeof o.failDelete === 'string' ? o.failDelete : 'delete failed' }; state.secrets = state.secrets.filter(n => n !== args[4]); return ok('Deleted'); }
    if (/ deploy/.test(a)) { if (!state.sub) { if (opt.inherit) { if (o.subDeclined) return { code: 1, out: '', err: '' }; state.sub = true; state.justReg = true; return ok(); } return { code: 1, out: '', err: `You can either deploy your worker to one or more routes by specifying them in your wrangler.toml file, or register a workers.dev subdomain here:\nhttps://dash.cloudflare.com/${H32('a')}/workers/onboarding` }; }
      if (o.deployFail) return { code: 1, out: '', err: o.deployErr ?? 'deploy exploded' }; if (state.justReg && o.afterSubFail) { state.justReg = false; return { code: 1, out: '', err: 'network down' }; } state.deployed = true; return ok('Deployed kis-notion triggers\n  https://kis-notion.my-sub.workers.dev\n'); }
    throw new Error('unexpected command ' + a);
  };
  const answers = (o.answers ?? []).map(x => [...x, false]);
  const holds = []; const io = { say: s => out.push(s), close() {}, hold: async fn => { holds.push(1); return fn(); }, async ask(q, op = {}) { prompts.push({ q, hidden: !!op.hidden }); const x = answers.find(a => !a[2] && a[0].test(q)); if (!x) return null; x[2] = true; return typeof x[1] === 'function' ? x[1]() : x[1]; } };
  return { dir, csvFile, go: () => setup({ dir, io, run: fakeRun, fetch: note.fetch, applied, timeoutMs: 1000, env: o.env ?? {}, csvFile, fsio: o.fsio, tty: !!o.tty, open: f => { opened.push(f); return o.openFails ? false : true; } }), opened, holds, fakeRun, io, calls, out, prompts, applied, state, note, file: f => { try { return fs.readFileSync(path.join(dir, f), 'utf8'); } catch { return null; } }, csv: () => fs.readFileSync(csvFile), text: () => out.join('\n') };
}
const secretAns = (extra = []) => [...extra, [/Invest 페이지 URL/, URLANS], [/Notion 토큰:/, SECRET.TOKEN], [/비울까요/, 'n']]; // extra answers first: the first unused matching one is taken
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
const allValues = [...Object.values(SECRET).filter(v => v.length > 2), PEN[4], PEN[5], IRPROW[4], IRPROW[5]];
const putsOf = r => r.calls.filter(c => c.args.includes('put')), kinds = r => r.calls.map(c => c.cmd === 'npm' ? 'test' : ['whoami', 'kv', 'secret', 'deploy'].find(k => c.args.includes(k)) + (c.args.includes('put') ? 'P' : ''));
const names = r => putsOf(r).map(c => c.args[4]);
let FIRST; // the first full run, reused by the re-run check

await t('flow: fresh clone (Worker not created yet): deploy before any secret put; generated webhook secret shown once; accounts come from account.csv, no key prompt', async () => {
  const r = rig({ noWorker: true, answers: secretAns([[/WEBHOOK_SECRET/, ''], [/비울까요/, 'y']]) }); FIRST = r; await r.go();
  const k = kinds(r); assert.ok(k[0] === 'whoami' && k.indexOf('test') < k.indexOf('deploy') && k.indexOf('deploy') < k.indexOf('secretP'), k.join());
  assert.equal(r.file('wrangler.toml'), TRACKED, 'tracked wrangler.toml untouched'); const loc = r.file('wrangler.local.toml'); assert.equal(kvIdOf(loc), H32('d')); assert.equal(loc.replace(H32('d'), 'SET_BY_NPM_RUN_SETUP'), TRACKED, 'generated config = tracked except the KV id');
  const ids = r.file('src/ids.js'); assert.equal(idsDiff(EXAMPLE, ids).length, 10); assert.ok(ids.includes(`SUMMARY_PAGE = '${r.note.row}'`) && ids.includes(`DASH_BLOCK = '${r.note.dash}'`) && ids.includes(`NOTIFY_USER = '${U(60)}'`));
  const put = putsOf(r); assert.deepEqual(names(r), ['APP', 'APP_SECRET', 'CANO', 'ACNT_PRDT_CD', 'ISA_NAME', 'ACCT_8765432122', 'ACCOUNTS', 'NOTION_TOKEN', 'WEBHOOK_SECRET']);
  const val = n => put.find(c => c.args[4] === n).input; assert.deepEqual([val('APP'), val('APP_SECRET'), val('CANO'), val('ACNT_PRDT_CD'), val('ISA_NAME'), val('NOTION_TOKEN')], [SECRET.APP, SECRET.APP_SECRET, SECRET.CANO, '01', 'ISA', SECRET.TOKEN]);
  assert.deepEqual(JSON.parse(val('ACCOUNTS')), [{ name: '연금저축', type: 'pension', cano: '87654321', prdt: '22' }]); assert.ok(!val('ACCOUNTS').includes('AccApp'), 'the list carries no key'); assert.deepEqual(JSON.parse(val('ACCT_8765432122')), { app: PEN[4], secret: PEN[5] });
  const gen = val('WEBHOOK_SECRET'); assert.ok(gen.length >= 30 && gen !== SECRET.WEB);
  assert.ok(put.every(c => c.args.includes('--config') && c.args.includes('wrangler.local.toml')) && r.calls.some(c => c.args.includes('deploy') && c.args.includes('wrangler.local.toml')), 'wrangler calls use the generated config');
  assert.ok(r.calls.filter(c => c.cmd === 'npx').every(c => c.args[1] === 'wrangler@4'), 'wrangler pinned to its major');
  const argv = JSON.stringify(r.calls.map(c => [c.cmd, c.args])); for (const v of [...allValues, gen, SECRET.CANO]) assert.ok(!argv.includes(v), `secret in argv: ${v.slice(0, 6)}`);
  const so = r.text(); for (const v of allValues) assert.ok(!so.includes(v), `secret on stdout: ${v.slice(0, 6)}`);
  assert.equal(so.split(gen).length - 1, 2, 'generated webhook secret: once right after its upload, once in the final block'); assert.ok(so.indexOf(gen) > so.indexOf('6/7 배포 완료') && so.indexOf(gen) < so.indexOf('7/7 시크릿 등록 완료'), 'shown right after its upload'); assert.ok(so.lastIndexOf(gen) > so.indexOf('7/7 시크릿 등록 완료') && so.includes(`X-Webhook-Secret: ${gen}`));
  for (const f of walk(r.dir)) { const c = fs.readFileSync(f, 'utf8'); for (const v of [...allValues, gen]) assert.ok(!c.includes(v), `secret in file ${path.basename(f)}`); }
  assert.ok(r.prompts.filter(p => /NOTION_TOKEN|WEBHOOK|Notion 토큰:/.test(p.q)).every(p => p.hidden), 'secret prompts are hidden'); assert.ok(!r.prompts.some(p => /\((APP|APP_SECRET|CANO|ACNT_PRDT_CD)\)|ISA_NAME|ACCOUNTS/.test(p.q)), 'no ISA / account / key prompt any more');
  assert.ok(r.prompts.some(p => /^파일의 앱키·시크릿 칸을 비울까요\? \[y\/N\] $/.test(p.q)), 'asked after the upload, default no');
  for (const p of Object.values(ROUTES)) assert.ok(so.includes('https://kis-notion.my-sub.workers.dev' + p), 'webhook url ' + p); assert.ok(so.includes('Worker 주소: https://kis-notion.my-sub.workers.dev')); assert.ok(r.applied.length >= 5); });
await t('flow: re-run after the keys were cleared from the file: nothing to type, the keys on Cloudflare are kept, no overwrite/column prompt, no KV create', async () => {
  const r = FIRST, before = r.file('wrangler.local.toml'), idsBefore = r.file('src/ids.js'), csv0 = r.csv();
  assert.ok(!csv0.toString('utf8').includes(PEN[4]) && !csv0.toString('utf8').includes(SECRET.APP), 'the first run emptied the key cells'); assert.deepEqual([...csv0.subarray(0, 3)], [0xEF, 0xBB, 0xBF], 'UTF-8 with BOM');
  const r2 = rig({ reuse: r, answers: [[/Invest 페이지 URL/, URLANS], [/Notion 토큰:/, SECRET.TOKEN]] }); await r2.go();
  assert.equal(r.file('wrangler.local.toml'), before); assert.equal(r.file('src/ids.js'), idsBefore); assert.deepEqual(names(r2), ['CANO', 'ACNT_PRDT_CD', 'ISA_NAME', 'ACCOUNTS', 'NOTION_TOKEN'], 'no key and no webhook secret re-sent; the token typed this run is');
  assert.ok(!r2.calls.some(c => c.args.includes('create')) && !r2.prompts.some(p => /덮어쓸까요|추가할까요|비울까요|그대로 둘까요|WEBHOOK/.test(p.q)), 'only the page and the token are asked'); assert.ok(r2.text().includes('X-Webhook-Secret: 기존 값'), r2.text());
  assert.deepEqual(r.csv(), csv0, 'nothing to clear: file untouched'); assert.equal(r2.applied.filter(a => !/^시크릿 /.test(a)).join(), 'Worker 배포'); });
await t('flow: existing Worker: secrets still go after the deploy', async () => { const r = rig({ answers: secretAns() }); await r.go(); const k = kinds(r); assert.ok(k.indexOf('deploy') < k.indexOf('secretP')); });
await t('webhook secret: failed test / failed deploy -> nothing uploaded, nothing printed; failed later put -> already shown once', async () => {
  const wa = () => secretAns([[/WEBHOOK_SECRET/, '']]);
  for (const o of [{ npmFail: true }, { deployFail: true }]) { const r = rig({ ...o, answers: wa() }); await rejects(r.go(), /테스트 실패|deploy/); assert.equal(putsOf(r).length, 0); assert.ok(!/등록 완료/.test(r.text()), 'no value shown that was never uploaded'); }
  const r = rig({ failPut: 'ACCT_8765432122', answers: wa() }); const e = await rejects(r.go(), /ACCT_8765432122 등록 실패/);
  assert.ok(!e.message.includes(PEN[4]) && !e.message.includes(PEN[5]), 'key scrubbed from the error: ' + e.message); assert.ok(!putsOf(r).some(c => c.args[4] === 'WEBHOOK_SECRET'), 'webhook secret goes after the account keys'); });
await t('secrets: error text scrubbed before the 300-char cut; short values (01) are not scrubbed', async () => {
  let r = rig({ failPut: 'APP', failErr: v => 'x'.repeat(285) + ' value ' + v, answers: secretAns() }); let e = await rejects(r.go(), /APP 등록 실패/); assert.ok(!e.message.includes('AppKey') && !e.message.includes('VALUE-111'), 'no part of the secret straddling the cut: ' + e.message.slice(-40));
  r = rig({ failPut: 'ACNT_PRDT_CD', failErr: v => `failed on 2026-01-01 with ${v}`, answers: secretAns() }); e = await rejects(r.go(), /ACNT_PRDT_CD 등록 실패/); assert.ok(e.message.includes('2026-01-01'), '"01" is not a secret: ' + e.message); });
await t('secrets: upload fails midway -> applied list shows what was sent', async () => {
  const r = rig({ failPut: 'CANO', answers: secretAns() }); const e = await rejects(r.go(), /CANO 등록 실패/); assert.ok(!e.message.includes(SECRET.CANO) && e.message.includes('***'), e.message);
  assert.ok(r.applied.includes('Worker 배포') && r.applied.includes('시크릿 APP 등록') && !r.applied.includes('시크릿 CANO 등록')); });
await t('KV: owned id kept / exactly one title match used and named without a question / other cases still asked / none -> create', async () => {
  const own = H32('1'), foreign = H32('2'), yesAns = [[/이걸 쓸까요/, '']];
  let r = rig({ toml: withKvId(TRACKED, own), kv: [{ id: own, title: 'whatever' }] }); await rejects(r.go(), /입력이 끝났습니다/); assert.equal(kvIdOf(r.file('wrangler.local.toml')), own); assert.ok(!r.calls.some(c => c.args.includes('create')) && !r.prompts.some(p => /이걸 쓸까요/.test(p.q)));
  r = rig({ toml: withKvId(TRACKED, foreign), kv: [{ id: H32('3'), title: 'kis-notion-KIS_CACHE' }, { id: H32('4'), title: 'other' }] }); await rejects(r.go(), /입력이 끝났습니다/); assert.equal(kvIdOf(r.file('wrangler.local.toml')), H32('3'));
  assert.ok(!r.prompts.some(p => /이걸 쓸까요|재사용할 번호/.test(p.q)), 'exactly one candidate: no question'); assert.ok(r.text().includes('kis-notion-KIS_CACHE') && r.text().includes(H32('3')), 'prints which one: ' + r.text()); assert.equal(kvIdOf(r.file('wrangler.toml')), foreign, 'tracked file not touched');
  r = rig({ kv: [{ id: H32('5'), title: 'KIS_CACHE' }] }); await rejects(r.go(), /입력이 끝났습니다/); assert.equal(kvIdOf(r.file('wrangler.local.toml')), H32('5'), 'dashboard-made namespace titled KIS_CACHE: used without a question'); assert.equal(r.prompts.filter(p => /KV|재사용|쓸까요/.test(p.q)).length, 0);
  r = rig({ kv: [{ id: H32('5'), title: 'someone-else' }] }); await rejects(r.go(), /입력이 끝났습니다/); assert.ok(r.prompts.some(p => /재사용할 번호/.test(p.q)), 'one unrelated namespace is still only offered, never used silently'); assert.equal(r.file('wrangler.local.toml'), null);
  r = rig({ kv: [{ id: H32('5'), title: 'someone-else' }], answers: [[/재사용할 번호/, '']] }); await rejects(r.go(), /입력이 끝났습니다/); assert.equal(kvIdOf(r.file('wrangler.local.toml')), H32('d'), 'Enter: new one'); assert.ok(r.calls.some(c => c.args.includes('create')));
  r = rig({ toml: withKvId(TRACKED, foreign), kv: [{ id: H32('3'), title: 'a' }, { id: H32('4'), title: 'b' }], answers: [[/재사용할 번호/, '2']] }); await rejects(r.go(), /입력이 끝났습니다/); assert.equal(kvIdOf(r.file('wrangler.local.toml')), H32('4'));
  r = rig({ kv: [{ id: H32('3'), title: 'a' }], answers: [[/재사용할 번호/, '9']] }); await rejects(r.go(), /번호.*목록에 없/s); assert.equal(r.file('wrangler.local.toml'), null);
  r = rig({ kv: [{ id: H32('3'), title: 'kis-notion-KIS_CACHE' }, { id: H32('4'), title: 'KIS_CACHE' }] }); await rejects(r.go(), /2개/); assert.equal(r.file('wrangler.local.toml'), null);
  r = rig({ kv: [] }); await rejects(r.go(), /입력이 끝났습니다/); assert.equal(kvIdOf(r.file('wrangler.local.toml')), H32('d'), 'none: created'); assert.equal(r.file('wrangler.local.toml').replace(H32('d'), 'SET_BY_NPM_RUN_SETUP'), TRACKED); });
await t('KV: a malformed wrangler.local.toml is reported by its own name', async () => { const r = rig({ local: 'name = "x"\n' }); await rejects(r.go(), /wrangler\.local\.toml에서.*지우고/s); });
await t('login: not logged in stops first; several Cloudflare accounts stop with CLOUDFLARE_ACCOUNT_ID', async () => {
  let r = rig({ loggedOut: true }); await rejects(r.go(), /npx wrangler login/); assert.equal(r.calls.length, 1); assert.equal(r.file('wrangler.local.toml'), null);
  const two = `${H32('a')} | ${H32('b')}`; r = rig({ whoami: two }); await rejects(r.go(), /CLOUDFLARE_ACCOUNT_ID/); assert.equal(r.calls.length, 1, 'stopped before anything else');
  r = rig({ whoami: two, env: { CLOUDFLARE_ACCOUNT_ID: H32('a') } }); await rejects(r.go(), /입력이 끝났습니다/); // chosen by env: goes on
  r = rig({ kvListFail: 'More than one account available but unable to select one in non-interactive mode.' }); await rejects(r.go(), /CLOUDFLARE_ACCOUNT_ID/); });
await t('flow: discovery failure writes no ids.js and nothing after it', async () => {
  const r = rig({ nopt: { drop: 'CMP_DS' }, answers: secretAns() }); await rejects(r.go(), /CMP_DS: 찾지 못함/); assert.equal(r.file('src/ids.js'), null); assert.ok(!putsOf(r).length && !r.calls.some(c => c.args.includes('deploy'))); assert.ok(r.applied.some(a => /wrangler.local.toml/.test(a))); });
await t('flow: ids.js placeholder replaced silently; different real file -> diff + confirm', async () => {
  let r = rig({ ids: EXAMPLE, answers: secretAns() }); await r.go(); assert.ok(!r.prompts.some(p => /덮어쓸까요/.test(p.q))); assert.ok(r.file('src/ids.js').includes(r.note.row));
  const old = EXAMPLE.replace(/'00000000-0000-0000-0000-000000000001'/, "'11111111-1111-1111-1111-111111111111'");
  r = rig({ ids: old, answers: secretAns([[/덮어쓸까요/, 'n']]) }); await r.go(); assert.equal(r.file('src/ids.js'), old); assert.ok(r.text().includes('11111111-1111-1111-1111-111111111111 ->'));
  r = rig({ ids: old, answers: secretAns([[/덮어쓸까요/, 'y']]) }); await r.go(); assert.ok(r.file('src/ids.js').includes(r.note.row)); });
await t('flow: missing Notion columns are added without a question and reported; present columns cause no PATCH', async () => {
  let r = rig({ nopt: { noIncl: true, noAcct: true }, answers: secretAns() }); await r.go(); assert.equal(r.note.hits.filter(h => h.startsWith('PATCH')).length, 2); assert.ok(!r.prompts.some(p => /추가할까요/.test(p.q))); assert.ok(/Notion에 칸 추가: .*"포함 종목코드".*"계좌"/.test(r.text()), r.text()); assert.ok(r.applied.some(a => /Notion 칸 추가: 계좌/.test(a)));
  r = rig({ answers: secretAns() }); await r.go(); assert.ok(!r.note.hits.some(h => h.startsWith('PATCH')) && !/칸 추가/.test(r.text())); assert.deepEqual(NEW_COLS.map(c => c[1]), ['포함 종목코드', '계좌']); });
await t('flow: failing tests stop before the deploy; input ending is a clean stop', async () => {
  let r = rig({ npmFail: true, answers: secretAns() }); await rejects(r.go(), /테스트 실패.*배포하지 않았습니다/s); assert.ok(!r.calls.some(c => c.args.includes('deploy')));
  r = rig({ answers: secretAns().slice(0, 2) }); await rejects(r.go(), /입력이 끝났습니다/); });
await t('secrets: WEBHOOK_SECRET generated without a question when absent, kept silently when present; the NOTION_TOKEN typed this run is uploaded with no question', async () => {
  let r = rig({ secrets: ['NOTION_TOKEN', 'WEBHOOK_SECRET'], answers: secretAns() }); await r.go(); assert.ok(!names(r).includes('WEBHOOK_SECRET') && names(r).includes('NOTION_TOKEN'), names(r).join()); assert.equal(putsOf(r).find(c => c.args[4] === 'NOTION_TOKEN').input, SECRET.TOKEN);
  assert.ok(!r.prompts.some(p => /그대로 둘까요|WEBHOOK_SECRET/.test(p.q)), 'no secret question'); assert.ok(r.text().includes('X-Webhook-Secret: 기존 값 (버튼에 이미 넣은 값)') && !/등록 완료. 버튼 헤더/.test(r.text()));
  r = rig({ answers: secretAns() }); await r.go(); const gen = putsOf(r).find(c => c.args[4] === 'WEBHOOK_SECRET').input; assert.ok(gen.length >= 30 && !r.prompts.some(p => /WEBHOOK/.test(p.q)) && r.text().includes(`X-Webhook-Secret: ${gen}`)); });
// ---------- 6. account.csv ----------
const { loadAccounts, clearedText, parseCsv, decodeBytes, LIMITS } = await import('./accounts.js'), { account } = await import('./account.js');
const csvAt = buf => { const f = path.join(tmp(), 'account.csv'); fs.writeFileSync(f, buf); return f; };
const shapeOf = L => JSON.stringify([L.isa, L.extras, L.list]);
const blank = r => [r[0], r[1], r[2], r[3], '', ''];
await t('account.csv: UTF-8 with / without BOM, CP949 (Excel plain "CSV"), CRLF / LF / CR, quotes, trailing empty rows: all read the same', () => {
  const rows = [ISAROW, ['연금 "저축", 1', '연금저축', '87654321', '22', PEN[4], PEN[5]], IRPROW], text = csvText(rows, { bom: false, nl: '\n' }), base = shapeOf(loadAccounts(csvAt(Buffer.from(text))));
  const L = loadAccounts(csvAt(Buffer.from(text))); assert.deepEqual([L.isa.name, L.isa.type, L.isa.cano, L.isa.prdt, L.isa.app, L.isa.secret], ['ISA', 'isa', SECRET.CANO, '01', SECRET.APP, SECRET.APP_SECRET]); assert.deepEqual(L.extras.map(x => [x.rowNo, x.name, x.type, x.cano, x.prdt]), [[3, '연금 "저축", 1', 'pension', '87654321', '22'], [4, 'IRP', 'irp', '11223344', '29']]);
  for (const [label, buf] of [['BOM', Buffer.from('\uFEFF' + text)], ['CP949', cp949(text)], ['CP949 + CRLF', cp949(text.replace(/\n/g, '\r\n'))], ['CRLF + empty rows', Buffer.from(text.replace(/\n/g, '\r\n') + '\r\n\r\n,,,,,\r\n ,  ,,,,\r\n')], ['CR only', Buffer.from(text.replace(/\n/g, '\r'))], ['no final newline', Buffer.from(text.trimEnd())]])
    assert.equal(shapeOf(loadAccounts(csvAt(buf))), base, label);
  assert.ok(![...cp949(text)].slice(0, 20).every(b => b < 128), 'the CP949 variant really is not UTF-8'); assert.throws(() => new TextDecoder('utf-8', { fatal: true }).decode(cp949(text))); });
await t('account.csv: Excel drops leading zeros: 계좌번호 and 상품코드 are padded; anything not all digits is refused', () => {
  const L = loadAccounts(csvAt(csvText([['ISA', 'ISA', '271956', '1', '', ''], ['연금', 'IRP', '12', '9', '', '']]))); assert.deepEqual([L.isa.cano, L.isa.prdt, L.extras[0].cano, L.extras[0].prdt], ['00271956', '01', '00000012', '09']);
  for (const [col, v, i] of [['계좌번호', '1234a678', 2], ['계좌번호', '123456789', 2], ['계좌번호', '12 34', 2], ['계좌번호', '', 2], ['상품코드', '123', 3], ['상품코드', '0x', 3], ['상품코드', '-1', 3]]) {
    const r = ISAROW.slice(); r[i] = v; assert.throws(() => loadAccounts(csvAt(csvText([r]))), e => e instanceof Stop && e.message.includes(`2행 (ISA) "${col}" 칸`) && /해결:/.test(e.message), `${col} ${v}`); } });
await t('account.csv: a bad row stops with row, column and fix; every problem listed; no key value in the message; setup touches nothing', async () => {
  const csv = csvText([ISAROW, ['연금저축', '연금저축', '8765432a', '22', PEN[4], PEN[5]], ['IRP', 'IRPx', '11223344', '29', 'OnlyAppVALUE-123', ''], ['긴이름'.repeat(8), 'IRP', '33445566', '29', '', '']]);
  const r = rig({ csv, answers: secretAns() }); const e = await rejects(r.go(), /account\.csv를 고쳐야 합니다. 아무것도 올리지 않았습니다/); const m = e.message;
  assert.match(m, /account\.csv 3행 \(연금저축\) "계좌번호" 칸: 숫자 아닌 글자가 있거나 너무 김. 해결: 8자리 이하의 숫자만/); assert.match(m, /4행 \(IRP\) "종류" 칸: 알 수 없는 값. 해결: ISA, 연금저축, IRP 중 하나/); assert.match(m, /4행 \(IRP\) "시크릿" 칸: 한쪽만 채워져 있음/); assert.match(m, /5행 "계좌명" 칸: 20자 초과/);
  for (const v of [...allValues, 'OnlyAppVALUE-123']) assert.ok(!m.includes(v), 'no key in the message: ' + v); assert.equal(r.calls.length, 0, 'not even wrangler was called'); assert.equal(r.file('src/ids.js'), null); assert.equal(r.prompts.length, 0, 'nothing asked'); });
await t('account.csv: exactly one ISA row, at most 3 other rows, names / accounts unique, headers present, file sane', async () => {
  const bad = (rows, re, o = {}) => assert.throws(() => loadAccounts(csvAt(typeof rows === 'string' || Buffer.isBuffer(rows) ? rows : csvText(rows, o))), e => e instanceof Stop && re.test(e.message), String(re));
  bad([PEN], /ISA 행이 0개입니다.*정확히 1개/); bad([ISAROW, ['ISA2', 'ISA', '99999999', '01', '', '']], /ISA 행이 2개입니다 \(2행, 3행\)/);
  bad([ISAROW, PEN, IRPROW, ['연금2', '연금저축', '55667788', '22', '', ''], ['연금3', '연금저축', '55667789', '22', '', '']], /연금저축·IRP 행이 4개입니다 \(최대 3개\)/);
  bad([ISAROW, PEN, ['연금저축', 'IRP', '11223344', '29', '', '']], /4행 연금저축: name 중복.*해결: 계좌 이름과/); bad([ISAROW, ['isa', 'IRP', '11223344', '29', '', '']], /3행 isa: name 중복/);
  bad([ISAROW, ['IRP', 'IRP', SECRET.CANO, '01', '', '']], /3행 IRP: 계좌 중복 \(ISA와 같은/); bad([ISAROW, PEN, ['IRP', 'IRP', '87654321', '22', '', '']], /4행 IRP: 계좌 중복 \(연금저축와 같은/);
  bad([ISAROW], /칸 이름 "시크릿" 없음/, { head: HEAD.slice(0, 5) }); bad('', /칸 이름 .*없음/); bad([ISAROW], /같은 칸 이름이 두 번/, { head: [...HEAD, '앱키'] });
  bad(Buffer.from(csvText([ISAROW]) + 'x'.repeat(LIMITS.bytes)), /너무 큽니다/); bad(Buffer.from('계좌명,종류,계좌번호,상품코드,앱키,시크릿\n"ISA,ISA,1,1,,\n'), /따옴표.*닫히지 않았습니다/); bad(Buffer.from([0x80, 0xFF, 0xFF, 0x80, 0x2C]), /글자 코드/);
  bad(Buffer.from(csvText([ISAROW]) + 'x\n'.repeat(LIMITS.rows + 1)), /내용이 있는 행이 52개입니다 \(최대 50개\)/); bad(Buffer.from('계좌명,종류,계좌번호,상품코드,앱키,시크릿\n' + ('"' + 'x'.repeat(LIMITS.cell + 5) + '",ISA,1,1,,\n')), /한 칸이 1000자를 넘습니다/);
  assert.throws(() => loadAccounts(path.join(tmp(), 'account.csv')), /account\.csv 파일이 없습니다. 해결: account\.example\.csv를 account\.csv로 복사해/); assert.throws(() => loadAccounts(tmp()), /파일이 아닙니다/);
  assert.throws(() => loadAccounts(path.join(here, '..', 'account.example.csv')), e => e instanceof Stop && /account\.csv 2행 \(ISA\) "계좌번호" 칸: 예시 파일의 자리표시 번호\(12345678\)임. 해결: 내 실제 계좌번호/.test(e.message), 'the example as copied is refused'); assert.throws(() => loadAccounts(csvAt(csvText([ISAROW, ['연금저축', '연금저축', '12345678', '22', '', '']]))), /3행 \(연금저축\) "계좌번호" 칸: 예시 파일의 자리표시/, 'any row, any 상품코드');
  assert.ok(read('..', '.gitignore').split(/\r?\n/).includes('account.csv'), 'account.csv is git-ignored');
  assert.deepEqual(parseCsv('a,"b""c",\r\n,,\r\n'), [['a', 'b"c', ''], ['', '', '']]); });
await t('setup: missing account.csv stops first with the copy hint', async () => { const r = rig({ csv: null, answers: secretAns() }); await rejects(r.go(), /account\.example\.csv를 account\.csv로 복사해 .*채운 뒤 다시 실행/); assert.equal(r.calls.length, 0); assert.equal(r.file('wrangler.local.toml'), null); });
await t('keys: a blank 앱키/시크릿 pair keeps the secret on Cloudflare; with no secret behind it the row is named and nothing is uploaded', async () => {
  const have = ['APP', 'APP_SECRET', 'ACCT_8765432122'], csv = csvText([blank(ISAROW), blank(PEN)]);
  const r = rig({ csv, secrets: have, answers: secretAns() }); await r.go(); assert.deepEqual(names(r), ['CANO', 'ACNT_PRDT_CD', 'ISA_NAME', 'ACCOUNTS', 'NOTION_TOKEN', 'WEBHOOK_SECRET'], 'no key re-sent'); assert.ok(!r.prompts.some(p => /비울까요/.test(p.q)), 'nothing to clear');
  const mix = rig({ csv: csvText([ISAROW, blank(PEN)]), secrets: have, answers: secretAns() }); await mix.go(); assert.deepEqual(names(mix).slice(0, 3), ['APP', 'APP_SECRET', 'CANO'], 'filled cells are uploaded, blank ones kept');
  for (const [label, secrets, re] of [['extra account', ['APP', 'APP_SECRET'], /3행 \(연금저축\) "앱키"·"시크릿" 칸: 비어 있는데 Cloudflare에도 계좌 키 시크릿\(ACCT_8765432122\)이 없음. 해결: 칸에 앱키와 시크릿을 채우세요/], ['ISA', ['ACCT_8765432122'], /2행 \(ISA\) .*ISA 시크릿\(APP, APP_SECRET\)이 없음/], ['fresh Worker', [], /APP, APP_SECRET.*ACCT_8765432122/s]]) {
    const x = rig({ csv, secrets, answers: secretAns(), noWorker: label === 'fresh Worker' }); const e = await rejects(x.go(), re, label); assert.equal(putsOf(x).length, 0, label + ': nothing uploaded'); assert.ok(!x.calls.some(c => c.args.includes('deploy')), label + ': not deployed'); void e; } });
await t('keys: clear-the-file round trip: only the 앱키/시크릿 cells are emptied; other cells, column order, row order and unknown columns kept; UTF-8 with BOM; declined = file untouched', async () => {
  const head = ['메모', '시크릿', '앱키', '상품코드', '계좌번호', '종류', '계좌명'], row = r => [`m "${r[0]}", x`, r[5], r[4], r[3], r[2], r[1], r[0]], rows = [ISAROW, ['연금 "저축", 1', '연금저축', '87654321', '22', PEN[4], PEN[5]], IRPROW].map(row);
  const src = cp949(csvText(rows, { head, bom: false, nl: '\r\n' }) + '\r\n'); const before = parseCsv(decodeBytes(src)); assert.ok(before[1].includes(SECRET.APP_SECRET));
  const no = rig({ csv: src, answers: secretAns([[/비울까요/, 'n']]) }); await no.go(); assert.deepEqual(no.csv(), src, 'declined: byte-identical, still CP949');
  const r = rig({ csv: src, answers: secretAns([[/비울까요/, 'y']]) }); await r.go(); const out = r.csv(); assert.deepEqual([...out.subarray(0, 3)], [0xEF, 0xBB, 0xBF]); const after = parseCsv(out.toString('utf8').replace(/^\uFEFF/, ''));
  assert.equal(after.length, before.length); assert.deepEqual(after[0], head, 'header and column order kept');
  after.forEach((rw, i) => rw.forEach((c, j) => assert.equal(c, i && (before[0][j] === '앱키' || before[0][j] === '시크릿') ? '' : before[i][j], `cell ${i},${j}`))); assert.ok(!out.toString('utf8').match(/Value-|VALUE-/), 'no key left in the file');
  assert.ok(out.toString('utf8').includes('연금 ""저축"", 1'), 'quoted cell written back RFC-style'); assert.equal(clearedText(loadAccounts(r.csvFile)), out.toString('utf8'), 'clearing a cleared file changes nothing');
  assert.ok(r.applied.some(a => /앱키·시크릿 칸 비움/.test(a))); const L2 = loadAccounts(r.csvFile); assert.deepEqual([L2.isa.app, L2.extras[0].app, L2.extras[1].secret, L2.isa.cano, L2.extras[0].name, L2.extras[1].type], ['', '', '', SECRET.CANO, '연금 "저축", 1', 'irp']); });
await t('keys: accounts that left the file: their ACCT_* secret is deleted only after a yes, one question each; other secrets are never offered', async () => {
  const csv = csvText([blank(ISAROW), blank(PEN)]), have = ['APP', 'APP_SECRET', 'ACCT_8765432122', 'ACCT_1111111122', 'ACCT_2222222229', 'ACCT_NOPE', 'ACCT_123'];
  const dels = r => r.calls.filter(c => c.args.includes('delete')).map(c => c.args[4]);
  let r = rig({ csv, secrets: [...have], answers: secretAns([[/ACCT_1111111122 시크릿이/, ''], [/ACCT_2222222229 시크릿이/, 'n']]) }); await r.go(); assert.deepEqual(dels(r), [], 'no yes = no delete (Enter = no)'); assert.equal(r.prompts.filter(p => /삭제할까요/.test(p.q)).length, 2, 'ACCT_1111111122 and ACCT_2222222229 only'); assert.ok(r.state.secrets.includes('ACCT_1111111122'));
  r = rig({ csv, secrets: [...have], answers: secretAns([[/ACCT_1111111122 시크릿이/, 'n'], [/ACCT_2222222229 시크릿이/, 'y']]) }); await r.go(); assert.deepEqual(dels(r), ['ACCT_2222222229']); assert.ok(r.state.secrets.includes('ACCT_1111111122') && !r.state.secrets.includes('ACCT_2222222229') && r.state.secrets.includes('ACCT_8765432122') && r.state.secrets.includes('ACCT_NOPE'));
  r = rig({ csv, secrets: [...have], failDelete: true, answers: secretAns([[/ACCT_1111111122 시크릿이/, 'y']]) }); await rejects(r.go(), /시크릿 ACCT_1111111122 삭제 실패/); });

// ---------- 7. npm run account (account.js) against fakes ----------
function accRig(o = {}) {
  const r = rig({ ...o, csv: o.csv, reuse: undefined }); // same fake wrangler; the account flow needs the generated config and no Notion
  const dir = r.dir; if (!o.noLocal) fs.writeFileSync(path.join(dir, 'wrangler.local.toml'), withKvId(TRACKED, H32('a'))); r.state.deployed = !o.noWorker;
  return { ...r, go: () => account({ dir, io: o.io ?? r.io, run: r.fakeRun, applied: r.applied, csvFile: r.csvFile, fsio: o.fsio, tty: !!o.tty }) };
}
await t('account: add a key, replace a key, delete an orphan only on yes, upload only; key values never in argv / files / stdout; nothing else called', async () => {
  const csv = csvText([blank(ISAROW), PEN, ['IRP', 'IRP', '11223344', '29', 'NewIrpAppVALUE-1', 'NewIrpSecretVALUE-2']]);
  const r = accRig({ csv, secrets: ['APP', 'APP_SECRET', 'ACCT_8765432122', 'ACCT_5555555522'], answers: [[/ACCT_5555555522 시크릿이/, 'y'], [/비울까요/, 'y']] }); await r.go();
  assert.deepEqual(names(r), ['CANO', 'ACNT_PRDT_CD', 'ISA_NAME', 'ACCT_8765432122', 'ACCT_1122334429', 'ACCOUNTS'], 'ISA key kept; the filled cells replace / add the others'); assert.deepEqual(JSON.parse(putsOf(r).find(c => c.args[4] === 'ACCOUNTS').input).map(x => x.name), ['연금저축', 'IRP']);
  assert.equal(putsOf(r).find(c => c.args[4] === 'ACCT_1122334429').input, JSON.stringify({ app: 'NewIrpAppVALUE-1', secret: 'NewIrpSecretVALUE-2' })); assert.deepEqual(r.calls.filter(c => c.args.includes('delete')).map(c => c.args[4]), ['ACCT_5555555522']);
  assert.ok(r.calls.every(c => c.cmd === 'npx' && c.args[1] === 'wrangler@4' && c.args.includes('--config') && c.args.includes('wrangler.local.toml')) && !r.calls.some(c => c.args.includes('deploy') || c.args.includes('whoami')), 'secret list / put / delete only: no deploy, no Notion');
  const everything = [PEN[4], PEN[5], 'NewIrpAppVALUE-1', 'NewIrpSecretVALUE-2', SECRET.APP]; assert.ok(!JSON.stringify(r.calls.map(c => c.args)).match(/VALUE-/), 'argv'); const so = r.text(); for (const v of everything) assert.ok(!so.includes(v), 'stdout ' + v); assert.ok(/배포는 필요 없습니다/.test(so), 'says no deploy is needed');
  for (const f of walk(r.dir)) for (const v of everything) assert.ok(!fs.readFileSync(f, 'utf8').includes(v), 'file ' + f); assert.ok(!r.csv().toString('utf8').includes('VALUE-'), 'cleared on yes'); assert.equal(r.note.hits.length, 0, 'no Notion call'); });
await t('account: no yes = nothing deleted and the file keeps its keys; bad file / no config / no Worker / failed put stop with a hint and never print a key', async () => {
  const csv = csvText([ISAROW, PEN]), r = accRig({ csv, secrets: ['ACCT_5555555522'], answers: [] }); await rejects(r.go(), /입력이 끝났습니다/); assert.ok(!r.calls.some(c => c.args.includes('delete')));
  const r2 = accRig({ csv, secrets: ['ACCT_5555555522'], answers: [[/삭제할까요/, 'n'], [/비울까요/, 'n']] }); await r2.go(); assert.ok(!r2.calls.some(c => c.args.includes('delete'))); assert.ok(r2.csv().toString('utf8').includes(PEN[4]), 'declined: keys stay in the file'); assert.ok(/키 칸은 그대로/.test(r2.text()));
  await rejects(accRig({ csv: null }).go(), /account\.example\.csv를 account\.csv로 복사/); const bad = accRig({ csv: csvText([PEN]) }); await rejects(bad.go(), /ISA 행이 0개/); assert.equal(bad.calls.length, 0);
  await rejects(accRig({ csv, noLocal: true }).go(), /npm run setup을 실행하세요/); const nw = accRig({ csv, noWorker: true }); await rejects(nw.go(), /시크릿 목록 조회.*npm run setup을 먼저/s); assert.equal(putsOf(nw).length, 0);
  const f = accRig({ csv, failPut: 'APP', secrets: [] }); const e = await rejects(f.go(), /시크릿 APP 등록 실패/); assert.ok(!e.message.includes(SECRET.APP), e.message); assert.ok(!f.text().includes(SECRET.APP_SECRET));
  const k = accRig({ csv: csvText([blank(ISAROW), PEN]), secrets: [] }); await rejects(k.go(), /2행 \(ISA\) "앱키"·"시크릿" 칸: 비어 있는데/); assert.equal(putsOf(k).length, 0, 'validated before any upload'); });
await t('account: a multi-line paste stops instead of shifting the next answer', async () => {
  if (process.env.SETUP_MODULE) throw new Error('(comparison run) the old createIo takes no input/output options: not testable');
  const input = new PassThrough(), io = createIo(() => {}, { input, output: new Writable({ write: (c, e, cb) => cb() }), detectPaste: true }); const r = accRig({ csv: csvText([ISAROW, PEN]), secrets: ['ACCT_5555555522'], io });
  try { const p = r.go(); setTimeout(() => input.write('n\nn\n'), 50); await rejects(p, /여러 줄/); assert.ok(!r.calls.some(c => c.args.includes('delete'))); } finally { io.close(); } });
// ---------- 8. review fixes (EDITH) ----------
await t('account.csv: Excel leaves many blank rows: 60+ trailing ",,,," rows and empty lines are fine (they do not count toward the 50-row cap)', () => {
  const L = loadAccounts(csvAt(Buffer.from(csvText([ISAROW, PEN]) + ',,,,,\r\n'.repeat(60) + '\r\n\r\n' + ' , ,,,,\r\n'.repeat(40)))); assert.deepEqual([L.isa.name, L.extras.length], ['ISA', 1]);
  const big = loadAccounts(csvAt(Buffer.from(csvText([ISAROW]) + ',,,,,\r\n'.repeat(5000)))); assert.equal(big.extras.length, 0, '5000 blank rows (30 KB): still within the byte cap, still fine');
  assert.throws(() => loadAccounts(csvAt(Buffer.from(csvText([ISAROW]) + ',,,,,\r\n'.repeat(15000)))), /너무 큽니다/, 'the 64 KB cap still bounds the file'); });
await t('upload order: the ACCT_* key secrets go before ACCOUNTS; a failed key put means ACCOUNTS is never uploaded, and what was applied is reported', async () => {
  const csv = csvText([ISAROW, PEN, IRPROW]);
  const ok = rig({ csv, answers: secretAns() }); await ok.go(); const n = names(ok); assert.ok(n.indexOf('ACCT_8765432122') < n.indexOf('ACCOUNTS') && n.indexOf('ACCT_1122334429') < n.indexOf('ACCOUNTS'), n.join());
  const r = rig({ csv, failPut: 'ACCT_1122334429', answers: secretAns() }); await rejects(r.go(), /ACCT_1122334429 등록 실패/);
  assert.ok(!names(r).includes('ACCOUNTS') && names(r).includes('ACCT_8765432122'), 'setup: ' + names(r).join()); assert.ok(r.applied.includes('시크릿 ACCT_8765432122 등록') && !r.applied.includes('시크릿 ACCT_1122334429 등록') && !r.applied.some(a => /ACCOUNTS/.test(a)), r.applied.join());
  const a = accRig({ csv, failPut: 'ACCT_8765432122', secrets: ['APP', 'APP_SECRET'] }); await rejects(a.go(), /ACCT_8765432122 등록 실패/); assert.ok(!names(a).includes('ACCOUNTS') && !names(a).includes('ACCT_1122334429'), 'account: ' + names(a).join()); assert.ok(a.applied.every(x => !/ACCOUNTS|ACCT_/.test(x)) && a.applied.includes('시크릿 CANO 등록'), a.applied.join()); });
await t('account / setup: several Cloudflare accounts give the CLOUDFLARE_ACCOUNT_ID hint on the secret list, a put and a delete (one shared helper)', async () => {
  const multi = 'More than one account available but unable to select one in non-interactive mode. CLOUDFLARE_ACCOUNT_ID';
  await rejects(accRig({ csv: csvText([ISAROW, PEN]), listErr: multi }).go(), /CLOUDFLARE_ACCOUNT_ID로 지정/);
  await rejects(accRig({ csv: csvText([ISAROW, PEN]), failPut: 'APP', failErr: () => multi }).go(), /CLOUDFLARE_ACCOUNT_ID로 지정/);
  await rejects(accRig({ csv: csvText([blank(ISAROW), blank(PEN)]), secrets: ['APP', 'APP_SECRET', 'ACCT_8765432122', 'ACCT_5555555522'], answers: [[/삭제할까요/, 'y']], failDelete: multi }).go(), /CLOUDFLARE_ACCOUNT_ID로 지정/);
  const one = await rejects(accRig({ csv: csvText([ISAROW, PEN]), listErr: 'boom' }).go(), /시크릿 목록 조회.*boom.*npm run setup을 먼저/s); assert.ok(!/CLOUDFLARE_ACCOUNT_ID/.test(one.message));
  const src = ['setup.js', 'account.js'].map(f => read(f)); for (const [i, f] of ['setup.js', 'account.js'].entries()) { assert.ok(!/const yes = async|const fail = \(|'secret', 'delete'/.test(src[i]), f + ' has no private copy of yes / fail / delete'); } });
await t('clear keys: the file is re-read at that moment (edits made during setup are kept); a file that no longer parses is not written; a locked file is reported, not an "unexpected" abort', async () => {
  const csv = csvText([ISAROW, PEN]), ans = [[/삭제할까요/, 'n'], [/비울까요/, 'y']], fresh = csvText([[...ISAROW.slice(0, 5), SECRET.APP_SECRET].map((c, i) => (i ? c : 'ISA-수정')), [...PEN]]);
  // 1. the user edited the name cell while setup ran: the rewrite is made from the fresh content
  let r = accRig({ csv, answers: ans, fsio: { read: () => Buffer.from(fresh) } }); await r.go(); const out = r.csv().toString('utf8');
  assert.ok(out.includes('ISA-수정') && !out.includes('VALUE-') && out.startsWith('\uFEFF'), 'fresh content, keys emptied: ' + out); assert.ok(r.applied.some(a => /앱키·시크릿 칸 비움/.test(a)));
  // 2. it no longer parses (unterminated quote / no header): nothing written, hand-clearing hint, the run still completes with its uploads applied
  for (const bad of ['"x,y\r\n', '이름,값\r\n1,2\r\n', Buffer.from([0x80, 0xFF, 0xFF])]) {
    r = accRig({ csv, answers: ans, fsio: { read: () => Buffer.from(bad) } }); const before = r.csv(); await r.go(); assert.deepEqual(r.csv(), before, 'not written'); assert.match(r.text(), /읽을 수 없어 키 칸을 비우지 않았습니다.*직접 비우세요/); assert.ok(!r.applied.some(a => /칸 비움/.test(a)) && r.applied.includes('시크릿 ACCOUNTS 등록'), 'uploads reported, run completed'); assert.match(r.text(), /키 칸은 그대로/); }
  // 3. the write fails: EBUSY / EPERM (Excel has the file open) in plain words, anything else generic; never thrown, file untouched, uploads kept
  for (const code of ['EBUSY', 'EPERM', 'EACCES']) { r = accRig({ csv, answers: ans, fsio: { write: () => { throw Object.assign(new Error('locked: ' + PEN[4]), { code }); } } }); const before = r.csv(); await r.go();
    assert.match(r.text(), /account\.csv가 다른 프로그램\(엑셀\)에서 열려 있어 키 칸을 비우지 못했습니다. 해결: 엑셀을 닫고 앱키·시크릿 칸을 직접 비우세요/, code); assert.deepEqual(r.csv(), before); assert.ok(!r.text().includes(PEN[4]) && !/unexpected/.test(r.text()), code); assert.ok(r.applied.includes('시크릿 ACCOUNTS 등록') && !r.applied.some(a => /칸 비움/.test(a))); }
  r = accRig({ csv, answers: ans, fsio: { write: () => { throw Object.assign(new Error('x'), { code: 'EIO' }); } } }); await r.go(); assert.match(r.text(), /쓰지 못해 키 칸을 비우지 못했습니다 \(EIO\)/);
  // the same through setup (its own finishSync call)
  const s = rig({ csv, answers: secretAns([[/비울까요/, 'y']]), fsio: { write: () => { throw Object.assign(new Error('x'), { code: 'EBUSY' }); } } }); await s.go(); assert.match(s.text(), /엑셀을 닫고/); assert.ok(s.csv().toString('utf8').includes(PEN[4])); });
await t('README: paths table, account.csv flow, no ACCOUNTS / table instructions left', () => {
  const rd = read('..', 'README.md'); for (const p of Object.values(ROUTES)) assert.ok(rd.includes('| `' + p + '` |'), 'README table has ' + p);
  for (const w of ['account.csv', 'account.example.csv', 'npm run account', 'npm run deploy', '앱키·시크릿 칸을 비울까요']) assert.ok(rd.includes(w), 'README mentions ' + w);
  assert.ok(!/wrangler secret put ACCOUNTS|ACCOUNTS 시크릿 하나|계좌 표/.test(rd), 'old instructions removed'); });


// ---------- 9. one-command install ----------
const { openFile, getAccounts } = await import('./accounts.js');
const EXAMPLE_CSV = path.join(here, '..', 'account.example.csv'), putExample = r => fs.copyFileSync(EXAMPLE_CSV, path.join(path.dirname(r.csvFile), 'account.example.csv'));
await t('login: with a terminal setup runs `wrangler login` itself (terminal attached), re-checks and goes on; no terminal / failed login stop with a hint', async () => {
  const r = rig({ loggedOut: true, tty: true, answers: secretAns() }); await r.go(); const k = r.calls.map(c => c.args[2]);
  assert.deepEqual(k.slice(0, 3), ['whoami', 'login', 'whoami'], k.join()); assert.ok(r.calls[1].inherit && r.holds.length === 1, 'login shares the terminal, our prompt is held'); assert.ok(r.calls.some(c => c.args.includes('deploy')), 'continued');
  const x = rig({ loggedOut: true, tty: true, loginFail: true }); await rejects(x.go(), /로그인하지 못했습니다.\n해결: /); assert.equal(x.calls.length, 3);
  const n = rig({ loggedOut: true }); await rejects(n.go(), /로그인되어 있지 않습니다.\n해결: `npx wrangler login`/); assert.equal(n.calls.length, 1, 'no terminal: nothing run');
  const two = rig({ loggedOut: true, tty: true, whoami: `${H32('a')} | ${H32('b')}` }); await rejects(two.go(), /CLOUDFLARE_ACCOUNT_ID/); assert.ok(two.calls.some(c => c.args.includes('login'))); });
await t('deploy: no workers.dev name yet -> deploy again with the terminal attached, then the address is read from a captured deploy; no terminal / declined -> plain stop with the dashboard link; accounts with a name see no change', async () => {
  const r = rig({ noSub: true, tty: true, answers: secretAns() }); await r.go(); const dep = r.calls.filter(c => c.args.includes('deploy'));
  assert.deepEqual(dep.map(c => c.inherit), [false, true, false], 'piped, terminal, piped again'); assert.equal(r.holds.length, 1); assert.ok(r.text().includes('https://kis-notion.my-sub.workers.dev/order/preview'), 'address known after the second capture'); assert.equal(r.applied.filter(a => a === 'Worker 배포').length, 1);
  for (const o of [{ tty: false }, { tty: true, subDeclined: true }]) { const x = rig({ noSub: true, ...o, answers: secretAns() }); const e = await rejects(x.go(), /workers\.dev 주소 이름이 없어.*\n해결: https:\/\/dash\.cloudflare\.com\/a{32}\/workers\/onboarding .*Workers & Pages/s); assert.equal(putsOf(x).length, 0, 'nothing uploaded'); assert.equal(x.calls.filter(c => c.inherit).length, o.tty ? 1 : 0); void e; }
  const ok = rig({ tty: true, answers: secretAns() }); await ok.go(); assert.ok(ok.calls.every(c => !c.inherit) && ok.holds.length === 0, 'subdomain exists + logged in: no terminal child at all');
  const fail = rig({ tty: true, deployFail: true, answers: secretAns() }); await rejects(fail.go(), /wrangler deploy.*deploy exploded/); assert.equal(fail.calls.filter(c => c.inherit).length, 0, 'an unrelated deploy failure never opens a terminal prompt'); });
await t('account.csv: missing + terminal -> copied from the example, opened (path as the only argument), 2 hint lines, waits for Enter, before wrangler; an existing file is never overwritten; no terminal -> the old Stop', async () => {
  const good = GOODCSV(), r = rig({ csv: null, tty: true, answers: secretAns([[/저장했으면/, () => { assert.equal(fs.readFileSync(r.csvFile, 'utf8'), fs.readFileSync(EXAMPLE_CSV, 'utf8'), 'a copy of the example'); assert.equal(r.calls.length, 0, 'before wrangler'); fs.writeFileSync(r.csvFile, good); return ''; }]]) }); putExample(r); await r.go();
  assert.deepEqual(r.opened, [r.csvFile]); assert.ok(r.text().includes('account.csv를 만들었습니다') && r.text().split('\n').filter(l => /줄/.test(l)).length >= 2); assert.ok(r.calls.length > 5, 'continued after Enter');
  const e = rig({ csv: GOODCSV(), tty: true, answers: secretAns() }); putExample(e); const before = e.csv(); await e.go(); assert.deepEqual(e.opened, []); assert.deepEqual(e.csv(), before, 'existing file untouched');
  const bad = rig({ csv: null, tty: true, openFails: true, answers: secretAns([[/저장했으면/, () => { fs.writeFileSync(bad.csvFile, GOODCSV()); return ''; }]]) }); putExample(bad); await bad.go(); assert.ok(bad.text().includes(bad.csvFile), 'opener failed: the path is printed');
  const n = rig({ csv: null, answers: secretAns() }); putExample(n); await rejects(n.go(), /account\.example\.csv를 account\.csv로 복사해/); assert.ok(!fs.existsSync(n.csvFile), 'no terminal: nothing created'); assert.deepEqual(n.opened, []);
  const m = rig({ csv: null, tty: true }); await rejects(m.go(), /account\.csv를 만들지 못했습니다.*\n해결: account\.example\.csv/s); assert.ok(!fs.existsSync(m.csvFile), 'example missing: a plain stop, no empty file'); });
await t('account.csv: errors keep the row/column/fix list and retry in place (nothing uploaded meanwhile); closed input in the loop stops, never spins', async () => {
  const badCsv = csvText([ISAROW, ['연금저축', '연금저축', '8765432a', '22', PEN[4], PEN[5]]]), fix = () => { fs.writeFileSync(r.csvFile, GOODCSV()); return ''; };
  const r = rig({ csv: badCsv, tty: true, answers: secretAns([[/고친 뒤 저장하고 Enter \(그만두려면 Ctrl\+C\)/, () => { assert.equal(r.calls.length, 0); return ''; }], [/고친 뒤/, fix]]) }); await r.go();
  assert.equal(r.prompts.filter(p => /고친 뒤/.test(p.q)).length, 2, 'asked again while still wrong'); assert.match(r.text(), /account\.csv 3행 \(연금저축\) "계좌번호" 칸: .*해결: 8자리 이하/); assert.ok(r.calls.length > 5);
  const c = rig({ csv: badCsv, tty: true }); await rejects(c.go(), /입력이 끝났습니다/); assert.equal(c.calls.length, 0);
  const n = rig({ csv: badCsv, answers: secretAns() }); await rejects(n.go(), /account\.csv를 고쳐야 합니다/); assert.equal(n.prompts.length, 0, 'no terminal: old Stop, no prompt');
  const a = accRig({ csv: badCsv, tty: true, answers: [[/고친 뒤/, () => { fs.writeFileSync(a.csvFile, GOODCSV()); return ''; }], [/삭제할까요/, 'n'], [/비울까요/, 'n']] }); await a.go(); assert.ok(names(a).includes('ACCOUNTS'), 'npm run account retries in place too');
  const nf = accRig({ csv: null, tty: true }); await rejects(nf.go(), /account\.example\.csv를 account\.csv로 복사/); assert.deepEqual(nf.opened, []); });
await t('opener: a path is one argument, never a shell string; cmd metacharacters in the path are not opened (path printed instead)', () => {
  const src = read('accounts.js'), body = src.slice(src.indexOf('export function openFile'), src.indexOf('export async function getAccounts')); assert.ok(!/shell\s*:\s*true|exec\(|execSync|`\$\{/.test(body), 'no shell, no built string'); assert.ok(/args = \['\/c', 'start', '', file\]/.test(body) && /cmd = 'open'; args = \[file\]/.test(body));
  if (process.platform === 'win32') for (const p of ['C:\\a&b\\account.csv', 'C:\\a%PATH%\\x.csv', 'C:\\a^b\\x', 'C:\\a"b\\x']) assert.equal(openFile(p), false, p);
  assert.ok(/\['xdg-open', \[file\]\]|cmd = 'xdg-open'; args = \[file\]/.test(body), 'Linux: xdg-open with the path as one argument'); });
await t('run: inherit mode returns the exit code with empty output, a hang is killed, a missing command is reported; hold pauses our prompt while a child has the terminal', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kn-')), s = path.join(d, 's.cjs'); fs.writeFileSync(s, 'process.exit(3)');
  assert.deepEqual(await run('node', [s], { inherit: true }), { code: 3, out: '', err: '' }); fs.writeFileSync(s, 'setInterval(()=>{},1000)'); const t0 = Date.now(); await rejects(run('node', [s], { inherit: true, timeout: 400 }), /초 안에 끝나지 않아/); assert.ok(Date.now() - t0 < 5000); await rejects(run('nonexistent-cmd-xyz', [], { inherit: true }), /실행 실패/); fs.rmSync(d, { recursive: true });
  if (process.env.SETUP_MODULE) return;
  const input = new PassThrough(), io = createIo(() => {}, { input, output: new Writable({ write: (c, e, cb) => cb() }), detectPaste: false }); // typed while held must wait for the resume
  try { const p = io.ask('q'); let got = false; p.then(() => (got = true)); await io.hold(async () => { input.write('a\n'); await new Promise(r => setTimeout(r, 100)); assert.ok(!got, 'the prompt did not read while held'); }); assert.equal(await p, 'a'); } finally { io.close(); } });
await t('final block: Worker address, the 5 button URLs (address + ROUTES) and the header line; the value only when generated this run', async () => {
  const gen = rig({ answers: secretAns() }); await gen.go(); const tail = gen.text().split('7/7 시크릿 등록 완료')[1], g = putsOf(gen).find(c => c.args[4] === 'WEBHOOK_SECRET').input;
  for (const p of Object.values(ROUTES)) assert.ok(tail.includes(`https://kis-notion.my-sub.workers.dev${p}\n`) || tail.includes(`https://kis-notion.my-sub.workers.dev${p}`), p); assert.equal(tail.split('https://kis-notion.my-sub.workers.dev').length - 1, 1 + 5, 'address + 5 URLs'); assert.ok(tail.includes(`  X-Webhook-Secret: ${g}\n`));
  const old = rig({ secrets: ['WEBHOOK_SECRET'], answers: secretAns() }); await old.go(); assert.ok(old.text().includes('X-Webhook-Secret: 기존 값 (버튼에 이미 넣은 값)') && !names(old).includes('WEBHOOK_SECRET')); });
await t('root package.json: setup / account / deploy / test run the worker scripts from the project root, no dependencies; same working folder as in worker/', () => {
  const root = JSON.parse(read('..', 'package.json')), w = JSON.parse(read('package.json')); assert.deepEqual(Object.keys(root.scripts).sort(), ['account', 'deploy', 'setup', 'test']); assert.ok(!root.dependencies && !root.devDependencies);
  for (const k of Object.keys(root.scripts)) { assert.equal(root.scripts[k], `npm --prefix worker ${k === 'test' ? 'test' : 'run ' + k} --`, 'trailing -- forwards `npm run x -- args`'); assert.ok(w.scripts[k], 'worker has ' + k); }
  const d = tmp(); fs.mkdirSync(path.join(d, 'worker')); fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify(root)); fs.writeFileSync(path.join(d, 'worker', 'package.json'), JSON.stringify({ scripts: { setup: 'node p.js' } })); fs.writeFileSync(path.join(d, 'worker', 'p.js'), "console.log('CWD=' + process.cwd() + '|ARGV=' + JSON.stringify(process.argv.slice(2)))");
  const o = spawnSync('npm run setup --silent -- --help x', { cwd: d, shell: true, encoding: 'utf8' }); assert.equal(o.status, 0, o.stderr); const [cwd, argv] = o.stdout.trim().split('|ARGV='); assert.equal(path.resolve(cwd.replace('CWD=', '')), path.join(d, 'worker'), 'the script runs in worker/'); assert.deepEqual(JSON.parse(argv), ['--help', 'x'], 'arguments reach the worker script like in worker/'); fs.rmSync(d, { recursive: true }); });

await t('deploy: address-reading second deploy fails -> says the deploy itself worked and to run setup again; only the two exact wrangler texts start the terminal retry', async () => {
  const r = rig({ noSub: true, tty: true, afterSubFail: true, answers: secretAns() }); const e = await rejects(r.go(), /Worker는 배포됐지만 Worker 주소를 읽지 못했습니다.\n해결: npm run setup을 다시 실행/); assert.ok(!/deploy 실패|wrangler deploy/.test(e.message)); assert.ok(r.applied.includes('Worker 배포') && putsOf(r).length === 0);
  for (const msg of ['workers.dev subdomain lookup timed out', 'Could not read your workers.dev subdomain settings']) { const x = rig({ tty: true, deployFail: true, deployErr: msg, answers: secretAns() }); await rejects(x.go(), /wrangler deploy.*실패/); assert.equal(x.calls.filter(c => c.inherit).length, 0, msg); }
  for (const msg of ['You need to register a workers.dev subdomain before publishing to workers.dev', 'or register a workers.dev subdomain here:\nhttps://x']) { const x = rig({ tty: false, deployFail: true, deployErr: msg, answers: secretAns() }); await rejects(x.go(), /workers\.dev 주소 이름이 없어/); } });
await t('account.csv made in this run: the example as copied is refused (placeholder number), every row needs its own keys; nothing is uploaded even when the Worker already holds ISA secrets', async () => {
  const full = csvText([ISAROW, PEN]), noKeys = csvText([blank(ISAROW), blank(PEN)]);
  // pressing Enter on the untouched example, then fixing it
  const a = rig({ csv: null, tty: true, secrets: ['APP', 'APP_SECRET', 'CANO'], answers: secretAns([[/저장했으면/, ''], [/고친 뒤/, () => { assert.equal(a.calls.length, 0, 'nothing touched while the example is wrong'); fs.writeFileSync(a.csvFile, noKeys); return ''; }], [/고친 뒤/, () => { fs.writeFileSync(a.csvFile, full); return ''; }]]) }); putExample(a); await a.go();
  assert.equal(a.prompts.filter(p => /고친 뒤/.test(p.q)).length, 2); assert.match(a.text(), /"계좌번호" 칸: 예시 파일의 자리표시 번호\(12345678\)임/); assert.match(a.text(), /2행 \(ISA\) "앱키"·"시크릿" 칸: 비어 있음.*3행|2행 \(ISA\) "앱키"·"시크릿" 칸: 비어 있음/s);
  assert.equal(putsOf(a).find(c => c.args[4] === 'CANO').input, SECRET.CANO, 'only the fixed value is ever uploaded'); assert.ok(!putsOf(a).some(c => c.input === '12345678'));
  // never fixed: closed input stops, nothing uploaded, existing ISA secrets untouched
  const b = rig({ csv: null, tty: true, secrets: ['APP', 'APP_SECRET', 'CANO', 'ACNT_PRDT_CD'] }); putExample(b); await rejects(b.go(), /입력이 끝났습니다/); assert.equal(b.calls.length, 0); assert.equal(putsOf(b).length, 0);
  // an existing file with blank keys is still fine (the Worker holds them): the rule is only for a file made in this run
  const c = rig({ csv: csvText([blank(ISAROW), blank(PEN)]), tty: true, secrets: ['APP', 'APP_SECRET', 'ACCT_8765432122'], answers: secretAns() }); await c.go(); assert.ok(!c.prompts.some(p => /고친 뒤/.test(p.q))); });
const failed = results.filter(r => r[1]);
if (process.env.SETUP_TEST_VERBOSE) for (const [n, e] of results) console.log(`${e ? 'FAIL' : 'ok  '} ${n}${e ? '\n       ' + String(e.message).split('\n')[0].slice(0, 160) : ''}`);
else for (const [n, e] of failed) console.log(`FAIL ${n}\n     ${String(e.stack || e).split('\n').slice(0, 4).join('\n     ')}`);
if (failed.length) { console.log(`setup tests: ${failed.length} of ${results.length} FAILED`); process.exit(1); }
console.log(`setup tests OK (${results.length})`);
