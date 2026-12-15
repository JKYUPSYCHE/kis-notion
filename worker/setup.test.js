// Self-check for setup.js: no network, no wrangler, no Notion. Run: node setup.test.js
// Each check is its own t(...) so one failure does not hide the others. SETUP_MODULE=./other.js runs the same checks against another copy of setup.js.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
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
const SECRET = { APP: 'AppKeyVALUE-111', APP_SECRET: 'AppSecretVALUE-222', CANO: '48271956', ACNT_PRDT_CD: '01', TOKEN: 'ntn_TokenVALUE-333', WEB: 'WebhookTyped-444' };
const GOODACC = JSON.stringify([{ name: '연금저축', type: 'pension', app: 'AccAppVALUE-555', secret: 'AccSecretVALUE-666', cano: '87654321', prdt: '22' }]);
const BADACC = '[{"name":"ISA","type":"pension","app":"BadAppVALUE-777","secret":"s","cano":"87654321","prdt":"22"}]'; // name collides with the ISA
const URLANS = () => 'https://www.notion.so/ws/Invest-' + U(1).replace(/-/g, '');
function rig(o = {}) {
  let dir = o.reuse?.dir;
  if (!dir) { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kn-')); fs.mkdirSync(path.join(dir, 'src')); fs.writeFileSync(path.join(dir, 'wrangler.toml'), o.toml ?? TRACKED); fs.writeFileSync(path.join(dir, 'src/ids.example.js'), EXAMPLE);
    if (o.local != null) fs.writeFileSync(path.join(dir, 'wrangler.local.toml'), o.local); if (o.ids != null) fs.writeFileSync(path.join(dir, 'src/ids.js'), o.ids); }
  const note = o.reuse?.note ?? fakeNotion(o.nopt), calls = [], out = [], prompts = [], applied = [], state = o.reuse?.state ?? { kv: o.kv ?? [], secrets: o.secrets ?? [], deployed: !o.noWorker };
  const fakeRun = async (cmd, args, opt = {}) => {
    calls.push({ cmd, args: [...args], input: opt.input }); const a = args.join(' '), ok = (out = '', err = '') => ({ code: 0, out, err });
    if (cmd === 'npm') return o.npmFail ? { code: 1, out: 'assert failed', err: '' } : ok('tests ok');
    if (/ whoami$/.test(a)) return o.loggedOut ? ok('You are not authenticated.') : ok(o.whoami ?? 'logged in as someone@example.com');
    if (/kv namespace list/.test(a)) return o.kvListFail ? { code: 1, out: '', err: o.kvListFail } : ok(JSON.stringify(state.kv));
    if (/kv namespace create/.test(a)) { state.kv.push({ id: H32('d'), title: 'kis-notion-KIS_CACHE' }); return ok(`Add the following to your configuration file:\n[[kv_namespaces]]\nbinding = "KIS_CACHE"\nid = "${H32('d')}"`); }
    if (/secret list/.test(a)) return state.deployed ? ok(JSON.stringify(state.secrets.map(name => ({ name, type: 'secret_text' })))) : { code: 1, out: '', err: 'This Worker does not exist on your account. [code: 10007]' };
    if (/secret put/.test(a)) { const name = args[4]; if (!state.deployed) return { code: 1, out: '', err: 'Cannot confirm creating a new Worker without a terminal' };
      if (o.failPut === name) return { code: 1, out: '', err: o.failErr ? o.failErr(opt.input) : `upload failed for value ${opt.input}` }; state.secrets.push(name); return ok('Success'); }
    if (/ deploy/.test(a)) { if (o.deployFail) return { code: 1, out: '', err: 'deploy exploded' }; state.deployed = true; return ok('Deployed kis-notion triggers\n  https://kis-notion.my-sub.workers.dev\n'); }
    throw new Error('unexpected command ' + a);
  };
  const answers = (o.answers ?? []).map(x => [...x, false]);
  const io = { say: s => out.push(s), close() {}, async ask(q, op = {}) { prompts.push({ q, hidden: !!op.hidden }); const x = answers.find(a => !a[2] && a[0].test(q)); if (!x) return null; x[2] = true; return typeof x[1] === 'function' ? x[1]() : x[1]; } };
  return { dir, go: () => setup({ dir, io, run: fakeRun, fetch: note.fetch, applied, timeoutMs: 1000, env: o.env ?? {} }), calls, out, prompts, applied, state, note, file: f => { try { return fs.readFileSync(path.join(dir, f), 'utf8'); } catch { return null; } }, text: () => out.join('\n') };
}
const secretAns = (extra = []) => [[/Invest 페이지 URL/, URLANS], [/Notion 토큰:/, SECRET.TOKEN], [/\(APP\)/, SECRET.APP], [/\(APP_SECRET\)/, SECRET.APP_SECRET], [/\(CANO\)/, SECRET.CANO], [/\(ACNT_PRDT_CD\)/, SECRET.ACNT_PRDT_CD],
  [/WEBHOOK_SECRET/, SECRET.WEB], [/ISA_NAME/, ''], [/ACCOUNTS/, ''], [/추가할까요/, 'y'], ...extra];
const without = (...res) => secretAns().filter(a => !res.some(r => r.test(a[0].source)));
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
const allValues = [...Object.values(SECRET).filter(v => v.length > 2), GOODACC, 'AccAppVALUE-555', 'AccSecretVALUE-666', BADACC, 'BadAppVALUE-777'];
const putsOf = r => r.calls.filter(c => c.args.includes('put')), kinds = r => r.calls.map(c => c.cmd === 'npm' ? 'test' : ['whoami', 'kv', 'secret', 'deploy'].find(k => c.args.includes(k)) + (c.args.includes('put') ? 'P' : ''));
let FIRST; // the first full run, reused by the re-run check

await t('flow: fresh clone (Worker not created yet): deploy before any secret put; generated webhook secret shown once, right after upload', async () => {
  const r = rig({ noWorker: true, answers: without(/WEBHOOK|ACCOUNTS/).concat([[/WEBHOOK_SECRET/, ''], [/ACCOUNTS/, BADACC], [/ACCOUNTS/, GOODACC]]) }); FIRST = r; await r.go();
  const k = kinds(r); assert.ok(k[0] === 'whoami' && k.indexOf('test') < k.indexOf('deploy') && k.indexOf('deploy') < k.indexOf('secretP'), k.join());
  assert.equal(r.file('wrangler.toml'), TRACKED, 'tracked wrangler.toml untouched'); const loc = r.file('wrangler.local.toml'); assert.equal(kvIdOf(loc), H32('d')); assert.equal(loc.replace(H32('d'), 'SET_BY_NPM_RUN_SETUP'), TRACKED, 'generated config = tracked except the KV id');
  const ids = r.file('src/ids.js'); assert.equal(idsDiff(EXAMPLE, ids).length, 10); assert.ok(ids.includes(`SUMMARY_PAGE = '${r.note.row}'`) && ids.includes(`DASH_BLOCK = '${r.note.dash}'`) && ids.includes(`NOTIFY_USER = '${U(60)}'`));
  const put = putsOf(r), names = put.map(c => c.args[4]); assert.deepEqual(names, ['APP', 'APP_SECRET', 'CANO', 'ACNT_PRDT_CD', 'NOTION_TOKEN', 'WEBHOOK_SECRET', 'ACCOUNTS']);
  assert.equal(put.find(c => c.args[4] === 'APP').input, SECRET.APP); assert.equal(put.find(c => c.args[4] === 'NOTION_TOKEN').input, SECRET.TOKEN); assert.equal(put.find(c => c.args[4] === 'ACCOUNTS').input, GOODACC);
  const gen = put.find(c => c.args[4] === 'WEBHOOK_SECRET').input; assert.ok(gen.length >= 30 && gen !== SECRET.WEB);
  assert.ok(put.every(c => c.args.includes('--config') && c.args.includes('wrangler.local.toml')) && r.calls.some(c => c.args.includes('deploy') && c.args.includes('wrangler.local.toml')), 'wrangler calls use the generated config');
  assert.ok(r.calls.filter(c => c.cmd === 'npx').every(c => c.args[1] === 'wrangler@4'), 'wrangler pinned to its major');
  const argv = JSON.stringify(r.calls.map(c => [c.cmd, c.args])); for (const v of [...allValues, gen]) assert.ok(!argv.includes(v), `secret in argv: ${v.slice(0, 6)}`);
  const so = r.text(); for (const v of allValues) assert.ok(!so.includes(v), `secret on stdout: ${v.slice(0, 6)}`);
  assert.equal(so.split(gen).length - 1, 1, 'generated webhook secret printed exactly once'); assert.ok(so.indexOf(gen) > so.indexOf('6/7 배포 완료') && so.indexOf(gen) < so.indexOf('7/7'), 'right after its upload'); assert.ok(so.includes('다시 표시하지 않습니다'));
  for (const f of walk(r.dir)) { const c = fs.readFileSync(f, 'utf8'); for (const v of [...allValues, gen]) assert.ok(!c.includes(v), `secret in file ${path.basename(f)}`); }
  assert.ok(r.prompts.filter(p => /APP|CANO|ACNT|WEBHOOK|ACCOUNTS|ISA_NAME|Notion 토큰:/.test(p.q) && !/URL/.test(p.q)).every(p => p.hidden), 'secret prompts are hidden');
  assert.ok(/거절: ACCOUNTS #1 ISA: name 중복/.test(so), 'bad ACCOUNTS rejected with the parseAccounts message'); assert.ok(!put.some(c => c.input === BADACC));
  for (const p of Object.values(ROUTES)) assert.ok(so.includes('https://kis-notion.my-sub.workers.dev' + p), 'webhook url ' + p); assert.ok(so.includes('X-Webhook-Secret')); assert.ok(r.applied.length >= 5); });
await t('flow: re-run changes nothing, no overwrite/column prompt, no put, no KV create', async () => {
  const r = FIRST, before = r.file('wrangler.local.toml'), idsBefore = r.file('src/ids.js');
  const r2 = rig({ reuse: r, answers: [[/Invest 페이지 URL/, URLANS], [/Notion 토큰:/, SECRET.TOKEN], ...Array(8).fill([/이미 등록/, 'y']), [/ISA_NAME/, '']] }); await r2.go(); // ISA_NAME was skipped, so it is asked again
  assert.equal(r.file('wrangler.local.toml'), before); assert.equal(r.file('src/ids.js'), idsBefore);
  assert.ok(!r2.calls.some(c => c.args.includes('put') || c.args.includes('create')) && !r2.prompts.some(p => /덮어쓸까요|추가할까요/.test(p.q))); assert.ok(r2.text().includes('이미 최신') && r2.text().includes('변경 없음'), r2.text());
  assert.ok(r2.text().includes('등록돼 있는 토큰을 그대로 씁니다'), 'kept NOTION_TOKEN: said once that the typed token was only for discovery'); assert.equal(r2.text().split('등록돼 있는 토큰').length - 1, 1); assert.equal(r2.applied.join(), 'Worker 배포'); });
await t('flow: existing Worker: secrets still go after the deploy', async () => { const r = rig({ answers: secretAns() }); await r.go(); const k = kinds(r); assert.ok(k.indexOf('deploy') < k.indexOf('secretP')); });
await t('webhook secret: failed test / failed deploy -> nothing uploaded, nothing printed; failed later put -> already shown once', async () => {
  for (const o of [{ npmFail: true }, { deployFail: true }]) { const r = rig({ ...o, answers: without(/WEBHOOK/).concat([[/WEBHOOK_SECRET/, '']]) }); await rejects(r.go(), /테스트 실패|deploy/); assert.equal(putsOf(r).length, 0); assert.ok(!/등록 완료/.test(r.text()), 'no value shown that was never uploaded'); }
  const r = rig({ failPut: 'ACCOUNTS', answers: without(/WEBHOOK|ACCOUNTS/).concat([[/WEBHOOK_SECRET/, ''], [/ACCOUNTS/, GOODACC]]) }); const e = await rejects(r.go(), /ACCOUNTS 등록 실패/);
  const gen = putsOf(r).find(c => c.args[4] === 'WEBHOOK_SECRET').input; assert.equal(r.text().split(gen).length - 1, 1, 'shown once before the failure'); assert.ok(!e.message.includes(gen)); });
await t('secrets: error text scrubbed before the 300-char cut; short values (01) are not scrubbed', async () => {
  let r = rig({ failPut: 'APP', failErr: v => 'x'.repeat(285) + ' value ' + v, answers: secretAns() }); let e = await rejects(r.go(), /APP 등록 실패/); assert.ok(!e.message.includes('AppKey') && !e.message.includes('VALUE-111'), 'no part of the secret straddling the cut: ' + e.message.slice(-40));
  r = rig({ failPut: 'ACNT_PRDT_CD', failErr: v => `failed on 2026-01-01 with ${v}`, answers: secretAns() }); e = await rejects(r.go(), /ACNT_PRDT_CD 등록 실패/); assert.ok(e.message.includes('2026-01-01'), '"01" is not a secret: ' + e.message); });
await t('secrets: upload fails midway -> applied list shows what was sent', async () => {
  const r = rig({ failPut: 'CANO', answers: secretAns() }); const e = await rejects(r.go(), /CANO 등록 실패/); assert.ok(!e.message.includes(SECRET.CANO) && e.message.includes('***'), e.message);
  assert.ok(r.applied.includes('Worker 배포') && r.applied.includes('시크릿 APP 등록') && !r.applied.includes('시크릿 CANO 등록')); });
await t('secrets: existing ones asked and kept; ACCOUNTS check notes that CANO/ISA_NAME were kept', async () => {
  let r = rig({ secrets: ['APP', 'CANO'], answers: secretAns([[/APP: 이미/, ''], [/CANO: 이미/, 'n']]) }); await r.go(); const names = putsOf(r).map(c => c.args[4]); assert.ok(!names.includes('APP') && names.includes('CANO'), names.join());
  r = rig({ secrets: ['CANO'], answers: without(/ACCOUNTS/).concat([[/CANO: 이미/, 'y'], [/ACCOUNTS/, GOODACC]]) }); await r.go(); assert.ok(/ISA와 이름·계좌가 겹치는지는 Worker가 실행할 때만/.test(r.text()), 'one line about the skipped duplicate check');
  r = rig({ answers: without(/ACCOUNTS/).concat([[/ACCOUNTS/, GOODACC]]) }); await r.go(); assert.ok(!/실행할 때만/.test(r.text()), 'no note when every value is known'); });
await t('secrets: format check re-asks; typed-ahead blank is not a value', async () => {
  const r = rig({ answers: secretAns().map(a => /ACNT/.test(a[0].source) ? [a[0], '1'] : a).concat([[/ACNT_PRDT_CD/, '01']]) }); await r.go(); assert.ok(r.text().includes('거절: ACNT_PRDT_CD 숫자 2자리')); });
await t('KV: owned id kept / foreign id replaced by title match (asked, default yes) / declined -> create', async () => {
  const own = H32('1'), foreign = H32('2'), yesAns = [[/이걸 쓸까요/, '']];
  let r = rig({ toml: withKvId(TRACKED, own), kv: [{ id: own, title: 'whatever' }] }); await rejects(r.go(), /입력이 끝났습니다/); assert.equal(kvIdOf(r.file('wrangler.local.toml')), own); assert.ok(!r.calls.some(c => c.args.includes('create')) && !r.prompts.some(p => /이걸 쓸까요/.test(p.q)));
  r = rig({ toml: withKvId(TRACKED, foreign), kv: [{ id: H32('3'), title: 'kis-notion-KIS_CACHE' }, { id: H32('4'), title: 'other' }], answers: yesAns }); await rejects(r.go(), /입력이 끝났습니다/); assert.equal(kvIdOf(r.file('wrangler.local.toml')), H32('3'));
  assert.ok(r.prompts.some(p => /kis-notion-KIS_CACHE.*3{32}.*이걸 쓸까요/.test(p.q)), 'shows title and id'); assert.equal(kvIdOf(r.file('wrangler.toml')), foreign, 'tracked file not touched');
  r = rig({ kv: [{ id: H32('5'), title: 'KIS_CACHE' }], answers: yesAns }); await rejects(r.go(), /입력이 끝났습니다/); assert.equal(kvIdOf(r.file('wrangler.local.toml')), H32('5'), 'dashboard-made namespace titled KIS_CACHE');
  r = rig({ kv: [{ id: H32('5'), title: 'KIS_CACHE' }] }); await rejects(r.go(), /입력이 끝났습니다/); assert.equal(r.file('wrangler.local.toml'), null, 'no answer = nothing written (it is asked, not assumed)');
  r = rig({ kv: [{ id: H32('5'), title: 'KIS_CACHE' }], answers: [[/이걸 쓸까요/, 'n'], [/재사용할 번호/, '']] }); await rejects(r.go(), /입력이 끝났습니다/); assert.equal(kvIdOf(r.file('wrangler.local.toml')), H32('d'), 'declined: new one'); assert.ok(r.calls.some(c => c.args.includes('create')));
  r = rig({ toml: withKvId(TRACKED, foreign), kv: [{ id: H32('3'), title: 'a' }, { id: H32('4'), title: 'b' }], answers: [[/재사용할 번호/, '2']] }); await rejects(r.go(), /입력이 끝났습니다/); assert.equal(kvIdOf(r.file('wrangler.local.toml')), H32('4'));
  r = rig({ kv: [{ id: H32('3'), title: 'a' }], answers: [[/재사용할 번호/, '9']] }); await rejects(r.go(), /번호.*목록에 없음/); assert.equal(r.file('wrangler.local.toml'), null);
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
await t('flow: new columns offered; declined -> manual step, no PATCH; accepted -> two PATCH', async () => {
  let r = rig({ nopt: { noIncl: true, noAcct: true }, answers: without(/추가할까요/).concat([[/추가할까요/, 'n']]) }); await r.go();
  assert.ok(!r.note.hits.some(h => h.startsWith('PATCH'))); const tail = r.text().split('7/7')[1]; assert.ok(/포함 종목코드/.test(tail) && /계좌/.test(tail));
  r = rig({ nopt: { noIncl: true, noAcct: true }, answers: secretAns() }); await r.go(); assert.equal(r.note.hits.filter(h => h.startsWith('PATCH')).length, 2); assert.deepEqual(NEW_COLS.map(c => c[1]), ['포함 종목코드', '계좌']); });
await t('flow: failing tests stop before the deploy; input ending is a clean stop', async () => {
  let r = rig({ npmFail: true, answers: secretAns() }); await rejects(r.go(), /테스트 실패.*배포하지 않았습니다/s); assert.ok(!r.calls.some(c => c.args.includes('deploy')));
  r = rig({ answers: secretAns().slice(0, 4) }); await rejects(r.go(), /입력이 끝났습니다/); });
await t('README: paths, one-line ACCOUNTS example, overwrite prompt and regenerate notes', () => {
  const rd = read('..', 'README.md'); for (const p of Object.values(ROUTES)) assert.ok(rd.includes('| `' + p + '` |'), 'README table has ' + p);
  assert.ok(!/\}\s*,\s*\r?\n\s*\{"name"/.test(rd), 'ACCOUNTS example is one line'); assert.ok(rd.includes('덮어쓸지 묻') && rd.includes('wrangler.local.toml') && /다시 실행/.test(rd) && rd.includes('복제본')); });

const failed = results.filter(r => r[1]);
if (process.env.SETUP_TEST_VERBOSE) for (const [n, e] of results) console.log(`${e ? 'FAIL' : 'ok  '} ${n}${e ? '\n       ' + String(e.message).split('\n')[0].slice(0, 160) : ''}`);
else for (const [n, e] of failed) console.log(`FAIL ${n}\n     ${String(e.stack || e).split('\n').slice(0, 4).join('\n     ')}`);
if (failed.length) { console.log(`setup tests: ${failed.length} of ${results.length} FAILED`); process.exit(1); }
console.log(`setup tests OK (${results.length})`);
