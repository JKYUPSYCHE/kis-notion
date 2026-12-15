// npm run setup: one-command install (KV, ids.js, tests, deploy, secrets). Re-runnable; every step skips what is already done.
// Safety rules: no secret on disk / in argv / on stdout (a generated WEBHOOK_SECRET is shown once, right after it is uploaded); child processes get argument arrays
// (on Windows npx/npm need a shell, so args must match SAFE and no user value is ever an arg); every network call and child has a timeout.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { parseAccounts } from './src/compute.js';
import { ROUTES, ORDER_CARD } from './src/routes.js';

export class Stop extends Error {}
const NOTION = 'https://api.notion.com/v1';
const LOCAL = 'wrangler.local.toml'; // generated copy of wrangler.toml with this account's KV id; git-ignored, used by every wrangler call and by `npm run deploy`
const WRANGLER = ['--yes', 'wrangler@4']; // npx arguments: the one place that pins wrangler's major version (package.json's deploy script says the same)
const clean = (s, n = 40) => String(s ?? '').replace(/\x1b\[[0-9;]*[A-Za-z]|[\x00-\x1f\x7f-\x9f]/g, ' ').trim().slice(0, n); // text from the API shown in messages: no control characters
const ACCT_MSG = '이 로그인에 Cloudflare 계정이 여러 개라 wrangler가 고르지 못합니다. 해결: 쓸 계정의 id를 환경변수 CLOUDFLARE_ACCOUNT_ID로 지정하고 다시 실행하세요 (id는 `npx wrangler whoami` 표에 있음. bash: CLOUDFLARE_ACCOUNT_ID=<id> npm run setup, PowerShell: $env:CLOUDFLARE_ACCOUNT_ID="<id>"; npm run setup).';
const PASTE_MSG = '여러 줄이 한 번에 입력됐습니다. 줄이 다음 질문의 답으로 밀려 들어가지 않도록 중단합니다. 해결: ACCOUNTS 같은 JSON은 한 줄로 붙여넣고 npm run setup을 다시 실행하세요.';

// ---------- wrangler.toml ----------
const eol = l => l.replace(/\r?\n$/, '');
function kvLines(text, file) { // -> {lines, i} : index of the `id = "..."` line inside the [[kv_namespaces]] block with binding KIS_CACHE
  const lines = text.split(/(?<=\n)/);
  for (let s = 0; s < lines.length; s++) {
    if (!/^\s*\[\[kv_namespaces\]\]\s*(#.*)?$/.test(eol(lines[s]))) continue;
    let e = s + 1; while (e < lines.length && !/^\s*\[/.test(lines[e])) e++;
    const block = lines.slice(s + 1, e);
    if (!block.some(l => /^\s*binding\s*=\s*"KIS_CACHE"/.test(l))) continue;
    const i = block.findIndex(l => /^\s*id\s*=\s*"[^"]*"/.test(l));
    if (i >= 0) return { lines, i: s + 1 + i };
  }
  throw new Stop(`${file}에서 [[kv_namespaces]] binding = "KIS_CACHE"의 id 줄을 찾지 못함. 해결: ${file === 'wrangler.toml' ? '저장소의 wrangler.toml을 원래대로 되돌리세요 (git checkout worker/wrangler.toml).' : `${file}은 setup이 만드는 파일이니 지우고 다시 실행하세요.`}`);
}
export const kvIdOf = (text, file = 'wrangler.toml') => { const { lines, i } = kvLines(text, file); return /"([^"]*)"/.exec(lines[i])[1]; };
export function withKvId(text, id, file = 'wrangler.toml') {
  if (!/^[0-9a-f]{32}$/.test(id)) throw new Stop(`KV id 형식 오류 (32자리 16진수여야 함): ${clean(id)}`);
  const { lines, i } = kvLines(text, file);
  lines[i] = lines[i].replace(/^(\s*id\s*=\s*")[^"]*(")/, (_, a, b) => a + id + b);
  return lines.join('');
}
export const workerName = text => /^name\s*=\s*"([^"]+)"/m.exec(text.split(/^\s*\[/m)[0])?.[1] ?? 'kis-notion'; // top-level name only (not [[durable_objects.bindings]] name)

// wrangler kv namespace list -> [{id, title}]
export function parseKvList(out) {
  let a; try { a = JSON.parse(out.slice(out.indexOf('['), out.lastIndexOf(']') + 1)); } catch { a = null; }
  if (!Array.isArray(a) || a.some(x => typeof x?.id !== 'string' || typeof x?.title !== 'string')) throw new Stop('`wrangler kv namespace list` 출력을 읽지 못함. 해결: `npx wrangler kv namespace list`를 직접 실행해 오류를 확인하세요.');
  return a;
}

// ---------- files ----------
export function writeAtomic(file, text) { // temp file in the same folder + rename: an interrupt leaves the old file or the new one, never half of one
  const tmp = `${file}.${process.pid}.tmp`;
  try { fs.writeFileSync(tmp, text); fs.renameSync(tmp, file); }
  catch (e) { try { fs.unlinkSync(tmp); } catch {} throw e; }
}
const readOr = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };

// ---------- ids.js ----------
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const idsIn = text => Object.fromEntries([...text.matchAll(/export const (\w+) = '([^']*)'/g)].map(m => [m[1], m[2]]));
export function renderIds(example, ids) { // example text with its values replaced (comments kept); names must match 1:1
  const names = Object.keys(idsIn(example)), have = Object.keys(ids);
  const bad = [...names.filter(n => !(n in ids)), ...have.filter(n => !names.includes(n))];
  if (bad.length) throw new Stop(`ids.example.js와 찾기 규칙의 이름이 다름: ${bad.join(', ')}. 해결: setup.js의 RULES를 ids.example.js와 맞추세요.`);
  for (const n of names) if (!UUID.test(ids[n]) && !(n === 'NOTIFY_USER' && ids[n] === '')) throw new Stop(`${n}: Notion이 준 id 형식이 이상함 (${clean(ids[n])}). ids.js를 쓰지 않았습니다.`);
  return names.reduce((t, n) => t.replace(new RegExp(`(export const ${n} = ')[^']*(')`), (_, a, b) => a + ids[n] + b), example);
}
export function idsDiff(oldText, newText) {
  const o = idsIn(oldText), n = idsIn(newText);
  return Object.keys(n).filter(k => o[k] !== n[k]).map(k => `  ${k}: ${o[k] ?? '(없음)'} -> ${n[k]}`);
}

// ---------- Notion ----------
export function findPageId(input) {
  const s = String(input ?? '').trim(); let p;
  if (/^[0-9a-f]{32}$/i.test(s.replace(/-/g, ''))) p = s.replace(/-/g, '');
  else {
    let u; try { u = new URL(s); } catch { u = null; }
    if (!u || u.protocol !== 'https:' || !/(^|\.)notion\.(so|site|com)$/.test(u.hostname)) throw new Stop('Notion 페이지 URL이 아님. 해결: 복제한 Invest 페이지를 열어 주소창의 https://www.notion.so/... 또는 https://app.notion.com/... 주소를 붙여넣으세요.');
    p = /[0-9a-f]{32}$/i.exec(u.pathname.replace(/\/+$/, '').replace(/-/g, ''))?.[0]; // the id is plain hex at the end: no percent-decoding needed
    if (!p) throw new Stop('URL 끝에서 페이지 id(32자리)를 찾지 못함. 해결: 페이지 자체의 주소를 붙여넣으세요 (데이터베이스 보기 주소 아님).');
  }
  p = p.toLowerCase(); return `${p.slice(0, 8)}-${p.slice(8, 12)}-${p.slice(12, 16)}-${p.slice(16, 20)}-${p.slice(20)}`;
}
export function notionApi(token, fetchImpl = fetch, timeoutMs = 15000) {
  if (!/^[!-~]+$/.test(token || '')) throw new Stop('Notion 토큰 형식 오류 (공백·줄바꿈 없는 한 덩어리여야 함). 해결: 통합 설정 > 시크릿에서 다시 복사하세요.');
  return async (method, p, body) => {
    let r;
    try { r = await fetchImpl(NOTION + p, { method, headers: { Authorization: `Bearer ${token}`, 'Notion-Version': '2025-09-03', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeoutMs) }); }
    catch (e) { throw Object.assign(new Stop(`Notion 응답 없음 (${timeoutMs / 1000}초 제한, ${method} ${p.split('?')[0]}). 해결: 네트워크를 확인하고 다시 실행하세요.`), { status: 0 }); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Stop(`Notion ${r.status} ${clean(j.code)} (${method} ${p.split('?')[0]})`), { status: r.status });
    return j;
  };
}

// What index.js reads or writes in each table; a data source is recognised by these column names (titles of the tables are not used).
// A rule matches when every `need` name exists and no `not` name exists. Keys = names in ids.example.js (SUMMARY_PAGE/DASH_BLOCK/INVEST_PAGE/NOTIFY_USER are found differently).
export const RULES = {
  SUMMARY_DS: { need: ['판정', '메시지', '갱신 시각', '매수 후 잔액'] }, // one row = SUMMARY_PAGE
  HOLD_DS: { need: ['종목명', '종목코드', '현재 비중', '차이(%p)', '매수 주수'] },
  PORT_DS: { need: ['종목명', '종목코드', '목표 비중'], not: ['현재 비중'] },
  DAILY_DS: { need: ['기록', '일자', '총자산', '매입금액', '일간 수익률'] },
  CMP_DS: { need: ['항목', '일자', '대상', '누적 수익률'] },
  ASSET_DS: { need: ['항목', '일자', '구분', '금액'], not: ['대상'] },
  MONTH_DS: { need: ['항목', '월', '구분', '금액', '상태'] },
};
export const NEW_COLS = [['PORT_DS', '포함 종목코드'], ['HOLD_DS', '계좌']]; // phase-1 text columns; the Worker works without them
export const CAPS = { blockCalls: 60, depth: 8, dbs: 40, userPages: 5 }; // walk limits: hitting one stops setup (a capped walk is never trusted)
const capHit = (what, n, fix) => Object.assign(new Stop(`${what} 한도(${n})에 도달해 중단했습니다. ${fix}`), { cap: true });
const text = b => (b?.[b.type]?.rich_text || []).map(t => t.plain_text).join('');

// -> {ids, cols: {PORT_DS: Set, HOLD_DS: Set}}. Throws Stop with every problem found. Never returns a partial result.
// The page holds the 7 original tables in a toggle; the views of them elsewhere are linked views (maybe child_database blocks of the same data source, maybe unsupported, maybe absent).
// Sub pages (the template / demo copies of a live page) are never entered: each has its own 7 tables.
export async function discoverIds(api, pageId, { chooseUser, knownUser = '', note = () => {} } = {}) {
  let page;
  try { page = await api('GET', `/pages/${pageId}`); }
  catch (e) {
    if (e.status === 404 || e.status === 401 || e.status === 403) throw new Stop(`INVEST_PAGE: 페이지를 읽지 못함 (Notion ${e.status}). 찾은 것: ${pageId}. 해결: 토큰이 맞는지, 통합이 그 페이지에 연결됐는지 확인하세요 (페이지 우상단 ... > 연결 > 통합 선택). 템플릿 원본 주소가 아니라 내 계정으로 복제한 페이지여야 합니다.`);
    throw e;
  }
  const investId = page.id, kids = new Map(), dbBlocks = new Set(), queue = [{ id: investId, d: 0 }]; let calls = 0;
  while (queue.length) {
    const { id, d } = queue.shift(), all = []; let cur = '';
    do {
      if (++calls > CAPS.blockCalls) throw capHit('블록 조회 횟수', CAPS.blockCalls, '해결: Invest 페이지 안에 다른 큰 내용을 넣었다면 빼고 다시 실행하세요.');
      const j = await api('GET', `/blocks/${id}/children?page_size=100${cur ? '&start_cursor=' + cur : ''}`);
      all.push(...(j.results || [])); cur = j.has_more ? j.next_cursor : '';
    } while (cur);
    kids.set(id, all);
    for (const b of all) {
      if (b.type === 'child_database') dbBlocks.add(b.id);
      else if (b.has_children && b.type !== 'child_page') {
        if (d + 1 > CAPS.depth) throw capHit('블록 깊이', CAPS.depth, '해결: 템플릿보다 훨씬 깊게 중첩된 구조입니다. 구조를 원래대로 되돌리고 다시 실행하세요.');
        queue.push({ id: b.id, d: d + 1 });
      }
    }
  }
  if (dbBlocks.size > CAPS.dbs) throw capHit('데이터베이스 블록 수', CAPS.dbs, '해결: 템플릿(원본 7개와 연결된 보기 십여 개)보다 훨씬 많습니다. 구조를 확인하세요.');
  const dss = new Map(); let unreadable = 0; // by data source id: a view and its original are one candidate
  for (const id of dbBlocks) {
    let d; try { d = await api('GET', `/databases/${id}`); } catch (e) { if (e.status === 404 || e.status === 400) { unreadable++; continue; } throw e; } // a linked view is not always readable as a database
    for (const s of d.data_sources || []) if (!dss.has(s.id)) {
      if (dss.size >= CAPS.dbs) throw capHit('데이터 소스 수', CAPS.dbs, '해결: 구조를 확인하세요.');
      dss.set(s.id, { id: s.id, title: clean(s.name), props: new Set(Object.keys((await api('GET', `/data_sources/${s.id}`)).properties || {})) });
    }
  }
  const probs = [], ids = {}, list = [...dss.values()], why = unreadable ? ` (읽지 못한 데이터베이스 블록 ${unreadable}개 있음)` : '';
  for (const [name, r] of Object.entries(RULES)) {
    const hit = list.filter(s => r.need.every(k => s.props.has(k)) && !(r.not || []).some(k => s.props.has(k)));
    if (hit.length === 1) ids[name] = hit[0].id;
    else if (!hit.length) probs.push(`${name}: 찾지 못함. 찾은 조건: 칸 이름 ${r.need.join(', ')}${r.not ? ` (${r.not.join(', ')} 없음)` : ''} 를 가진 표, Invest 페이지에서 본 표 ${list.length}개 중 0개${why}. 해결: 통합이 이 페이지에 연결됐는지, 표 칸 이름을 바꾸지 않았는지 확인하세요.`);
    else probs.push(`${name}: 후보가 ${hit.length}개 (${hit.map(s => `"${s.title}" ${s.id}`).join(', ')}). 해결: 같은 구조의 표를 하나만 남기고 다시 실행하세요.`);
  }
  const dup = Object.entries(ids).filter(([, v], i, a) => a.findIndex(x => x[1] === v) !== i).map(([k]) => k);
  if (dup.length) probs.push(`${dup.join(', ')}: 다른 항목과 같은 표로 잡힘. 해결: 표 칸 이름이 템플릿과 같은지 확인하세요.`);
  if (ids.SUMMARY_DS) { // the summary table holds one row: that row is SUMMARY_PAGE
    const rows = (await api('POST', `/data_sources/${ids.SUMMARY_DS}/query`, { page_size: 2 })).results || [];
    if (rows.length === 1) ids.SUMMARY_PAGE = rows[0].id;
    else probs.push(`SUMMARY_PAGE: 요약 표(${ids.SUMMARY_DS})의 행이 ${rows.length ? '2개 이상' : '0개'}. 해결: 행을 정확히 1개만 두세요.`);
  }
  delete ids.SUMMARY_DS;
  // DASH_BLOCK: the first callout in the column_list right after the page's "Overview" heading_2
  const top = kids.get(investId) || [], ov = top.findIndex(b => b.type === 'heading_2' && /overview/i.test(text(b))), cl = ov >= 0 && top[ov + 1]?.type === 'column_list' ? top[ov + 1] : null;
  let dash = null; for (const col of cl ? kids.get(cl.id) || [] : []) { dash = (kids.get(col.id) || []).find(b => b.type === 'callout'); if (dash) break; }
  if (!dash) probs.push(`DASH_BLOCK: 찾지 못함. 찾은 조건: Invest 페이지 맨 위 레벨의 "Overview" 제목(heading_2) 바로 다음 열 묶음(column_list) 안의 첫 콜아웃 (${ov < 0 ? '"Overview" 제목이 없음' : cl ? '열 묶음 안에 콜아웃이 없음' : '제목 바로 다음 블록이 열 묶음이 아님'}). 해결: Overview 구조를 템플릿 그대로 두세요.`);
  else if (ORDER_CARD.test(text(dash).trim())) probs.push(`DASH_BLOCK: 찾은 콜아웃 "${clean(text(dash))}"이 주문 미리보기 카드임. 해결: Overview 열 묶음의 첫 콜아웃이 평가금액을 보여 주는 칸이어야 합니다.`);
  else ids.DASH_BLOCK = dash.id;
  let persons = [], cursor = '';
  try {
    for (let n = 0; ; n++) {
      if (n >= CAPS.userPages) throw capHit('사용자 목록 페이지 수', CAPS.userPages, '해결: 워크스페이스 사용자가 너무 많습니다. 알림 대상을 직접 정해야 하면 알려 주세요.');
      const j = await api('GET', `/users?page_size=100${cursor ? '&start_cursor=' + cursor : ''}`);
      persons.push(...(j.results || []).filter(u => u.type === 'person')); if (!j.has_more) break; cursor = j.next_cursor;
    }
  } catch (e) { if (e.cap) throw e; persons = []; note(`알림 대상 사용자 목록을 읽지 못함 (${clean(e.message, 100)}).`); }
  // NOTIFY_USER is optional: without the integration's "사용자 정보 읽기" capability, keep the id already in ids.js, else comment without a mention
  if (!persons.length) { ids.NOTIFY_USER = knownUser; note(knownUser ? 'NOTIFY_USER: 기존 ids.js 값을 그대로 씁니다.' : 'NOTIFY_USER: 비워 둡니다. 알림 댓글은 멘션 없이 남습니다. 멘션을 받으려면 통합 설정 > 기능에서 "사용자 정보 읽기"를 켜고 다시 실행하세요.'); }
  else {
    if (persons.length === 1) ids.NOTIFY_USER = persons[0].id;
    else { const u = chooseUser ? await chooseUser(persons.map(p => ({ id: p.id, name: clean(p.name) }))) : null;
      if (u && persons.some(p => p.id === u)) ids.NOTIFY_USER = u; else probs.push(`NOTIFY_USER: 사용자가 ${persons.length}명이라 정하지 못함 (${persons.slice(0, 5).map(p => clean(p.name)).join(', ')}). 해결: 알림 받을 사용자를 선택하세요.`); }
  }
  if (probs.length) throw new Stop(`Notion에서 ID를 다 찾지 못해 ids.js를 쓰지 않았습니다:\n- ${probs.join('\n- ')}`);
  ids.INVEST_PAGE = investId;
  const cols = {}; for (const [k] of NEW_COLS) cols[k] = dss.get(ids[k]).props;
  return { ids, cols };
}

// ---------- child processes ----------
const SAFE = /^[A-Za-z0-9_.:\/=@-]+$/, kids = new Set();
function killTree(c) { // the child and everything it started (wrangler must not outlive a timeout or Ctrl-C)
  try { if (process.platform === 'win32') spawn('taskkill', ['/pid', String(c.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); else process.kill(-c.pid, 'SIGKILL'); } catch { try { c.kill('SIGKILL'); } catch {} }
}
export const killAll = () => kids.forEach(killTree);
// run(cmd, args, {input, timeout, cwd}) -> {code, out, err}. input goes to stdin (never argv). On Windows npx/npm are .cmd files and need a shell: args must be SAFE, so nothing typed can reach it.
export function run(cmd, args, { input, timeout = 180e3, cwd } = {}) {
  return new Promise((resolve, reject) => {
    const sh = process.platform === 'win32' && (cmd === 'npx' || cmd === 'npm');
    if (sh && !args.every(a => SAFE.test(a))) return reject(new Stop(`내부 오류: 안전하지 않은 명령 인자 (${args.filter(a => !SAFE.test(a)).map(clean).join(' ')})`));
    const c = sh ? spawn(`${cmd} ${args.join(' ')}`, { shell: true, cwd, windowsHide: true }) : spawn(cmd, args, { cwd, windowsHide: true, detached: process.platform !== 'win32' }); // detached on POSIX = own process group, killed as a whole
    kids.add(c); let out = '', err = '', done = false;
    const cap = (s, d) => (s + d).slice(-200000);
    const timer = setTimeout(() => { killTree(c); fin(() => reject(new Stop(`${cmd} ${args.slice(0, 4).join(' ')} 가 ${timeout / 1000}초 안에 끝나지 않아 중단했습니다. 해결: 네트워크와 로그인 상태를 확인하고 다시 실행하세요.`))); }, timeout);
    const fin = f => { if (done) return; done = true; clearTimeout(timer); kids.delete(c); f(); };
    c.stdout.on('data', d => out = cap(out, d)); c.stderr.on('data', d => err = cap(err, d));
    c.on('error', e => fin(() => reject(new Stop(`${cmd} 실행 실패: ${e.code || e.message}. 해결: Node 18+와 npm이 설치돼 있는지 확인하세요.`))));
    c.on('close', code => fin(() => resolve({ code, out, err })));
    c.stdin.on('error', () => {}); c.stdin.end(input ?? '');
  });
}

// ---------- terminal ----------
// detectPaste (terminal only): lines that arrive while no question is waiting are a multi-line paste or typing ahead; answering later questions with them would shift every value, so stop instead.
export function createIo(onSigint, { input = process.stdin, output = process.stdout, detectPaste = !!input.isTTY } = {}) {
  let muted = false, fired = false; const lines = [], waiters = []; let closed = false;
  const out = new Writable({ write(c, e, cb) { if (!muted) output.write(c, e); cb(); } }); // hidden input: typed characters are echoed here, so mute it
  const rl = readline.createInterface({ input, output: out, terminal: !!input.isTTY });
  rl.on('line', l => (waiters.length ? waiters.shift()(l) : lines.push(l)));
  rl.on('close', () => { closed = true; waiters.splice(0).forEach(w => w(null)); });
  const h = () => { if (fired) return; fired = true; onSigint(); }; // rl emits SIGINT in terminal mode, process otherwise: one handler, runs once, removed on close
  rl.on('SIGINT', h); process.on('SIGINT', h);
  const stray = () => { while (lines[0] === '') lines.shift(); if (detectPaste && lines.length) { lines.length = 0; throw new Stop(PASTE_MSG); } };
  return {
    say: s => output.write(s + '\n'),
    async ask(q, { hidden = false } = {}) {
      stray();
      muted = false; if (!closed) { rl.setPrompt(q); rl.prompt(); if (hidden && input.isTTY) output.write('(화면에 표시되지 않습니다. 붙여넣고 Enter) '); muted = hidden; } // after EOF the prompt would throw
      const v = await new Promise(res => { const done = x => { muted = false; if (hidden && input.isTTY) output.write(x ? `  (입력됨: ${x.length}자)\n` : '\n'); res(x); }; lines.length ? done(lines.shift()) : closed ? done(null) : waiters.push(done); });
      stray(); return v; // lines pasted together with this answer are already queued here
    },
    close: () => { process.off('SIGINT', h); rl.close(); },
  };
}

// ---------- the flow ----------
const SECRETS = [ // name, prompt, check (returns an error text or null)
  { name: 'APP', q: 'KIS 앱키 (APP)' },
  { name: 'APP_SECRET', q: 'KIS 앱시크릿 (APP_SECRET)' },
  { name: 'CANO', q: 'ISA 종합계좌번호 8자리 (CANO)', check: v => (/^\d{8}$/.test(v) ? null : '숫자 8자리여야 함') },
  { name: 'ACNT_PRDT_CD', q: '계좌상품코드 2자리 (ACNT_PRDT_CD)', check: v => (/^\d{2}$/.test(v) ? null : '숫자 2자리여야 함') },
  { name: 'NOTION_TOKEN', q: 'Notion 토큰 (NOTION_TOKEN)' },
  { name: 'WEBHOOK_SECRET', q: 'WEBHOOK_SECRET: 직접 입력하거나 Enter로 무작위 생성' },
  { name: 'ISA_NAME', q: 'ISA 표시 이름 ISA_NAME (건너뛰려면 Enter, 기본 ISA)', optional: true },
  { name: 'ACCOUNTS', q: '추가 계좌 ACCOUNTS (JSON 한 줄, 건너뛰려면 Enter)', optional: true },
];
const DONE_HELP = 'npm run setup을 다시 실행하면 끝난 단계는 건너뛰고 이어집니다.';

export async function setup({ dir, io, run: runIn = run, fetch: fetchImpl = fetch, applied = [], timeoutMs = 15000, env = process.env }) {
  const { say } = io, P = f => path.join(dir, f);
  const asked = async (q, o) => { const v = await io.ask(q, o); if (v == null) throw new Stop('입력이 끝났습니다 (Ctrl-D 또는 파이프 종료).'); return v.trim(); };
  const yes = async (q, def = false) => { const v = (await asked(`${q} [${def ? 'Y/n' : 'y/N'}] `)).toLowerCase(); return v === '' ? def : /^(y|yes|예|네|ㅇ)$/.test(v); };
  const known = []; // secret values typed or generated this run: scrubbed from anything printed (values under 6 characters like "01" are not secrets and would garble messages)
  const scrub = s => known.filter(v => v.length >= 6).reduce((t, v) => t.split(v).join('***'), String(s));
  const wr = (args, o) => runIn('npx', [...WRANGLER, ...args], { cwd: dir, ...o });
  const fail = (what, r) => { const raw = scrub((r.err || r.out).trim().split('\n').slice(-3).join(' ')); return /more than one account|CLOUDFLARE_ACCOUNT_ID/i.test(raw) ? new Stop(ACCT_MSG) : new Stop(`${what} 실패 (종료 코드 ${r.code}): ${clean(raw, 300) || '출력 없음'}`); }; // scrub first, cut after: a secret must not straddle the cut

  // 1. login
  const who = await wr(['whoami']), whoText = who.out + who.err;
  if (who.code !== 0 || /not authenticated|not logged in|You are not/i.test(whoText)) throw new Stop('wrangler에 로그인되어 있지 않습니다. 해결: `npx wrangler login`을 실행해 로그인한 뒤 `npm run setup`을 다시 실행하세요.');
  if (new Set(whoText.match(/\b[0-9a-f]{32}\b/g) || []).size > 1 && !env.CLOUDFLARE_ACCOUNT_ID) throw new Stop(ACCT_MSG);
  say('1/7 wrangler 로그인 확인');

  // 2. KV: keep the id only if this account owns it
  const tracked = fs.readFileSync(P('wrangler.toml'), 'utf8'), localOld = readOr(P(LOCAL));
  const lst = await wr(['kv', 'namespace', 'list']); if (lst.code !== 0) throw fail('`wrangler kv namespace list`', lst);
  const nss = parseKvList(lst.out);
  const have = [localOld && kvIdOf(localOld, LOCAL), kvIdOf(tracked)].find(id => id && nss.some(n => n.id === id));
  let kv = have; const title = `${workerName(tracked)}-KIS_CACHE`;
  if (kv) say(`2/7 KV: 이 계정의 네임스페이스 사용 (${kv})`);
  else {
    const same = nss.filter(n => n.title === title || n.title === 'KIS_CACHE'); // wrangler names a created namespace <worker>-KIS_CACHE; dashboard-made ones are often just KIS_CACHE
    if (same.length > 1) throw new Stop(`KV: 제목 "${title}" 또는 "KIS_CACHE" 네임스페이스가 ${same.length}개 (${same.map(n => n.id).join(', ')}). 해결: Cloudflare 대시보드에서 쓰지 않는 것을 지우고 다시 실행하세요.`);
    if (same.length && await yes(`이 계정에 KV 네임스페이스 "${clean(same[0].title)}" (${same[0].id})가 있습니다. 이걸 쓸까요?`, true)) { kv = same[0].id; say('2/7 KV: 기존 네임스페이스 재사용'); }
    if (!kv) {
      if (nss.length) { // e.g. a namespace made before setup existed: offer it instead of starting with an empty cache
        say('이 계정의 KV 네임스페이스:'); nss.slice(0, 20).forEach((n, i) => say(`  ${i + 1}) ${clean(n.title)}  ${n.id}`));
        const a = await asked('재사용할 번호 (새로 만들려면 Enter): '), k = nss[Number(a) - 1];
        if (a && !k) throw new Stop(`KV: 번호 "${clean(a)}"가 목록에 없음. 해결: 다시 실행해 1~${Math.min(nss.length, 20)} 중에서 고르세요.`);
        if (k) kv = k.id;
      }
      if (!kv) {
        const r = await wr(['kv', 'namespace', 'create', 'KIS_CACHE']); if (r.code !== 0) throw fail('`wrangler kv namespace create`', r);
        if (readOr(P('wrangler.toml')) !== tracked) writeAtomic(P('wrangler.toml'), tracked); // some wrangler versions offer to edit the config themselves: keep the tracked file as it was
        const m = [...new Set((r.out + r.err).match(/\b[0-9a-f]{32}\b/g) || [])];
        if (m.length !== 1) throw new Stop('KV 네임스페이스는 만들어졌지만 출력에서 id를 하나로 읽지 못함. 해결: `npx wrangler kv namespace list`에서 id를 확인하고 npm run setup을 다시 실행해 번호로 고르세요.');
        kv = m[0]; applied.push(`KV 네임스페이스 생성 (${kv})`);
        say(`2/7 KV: 새 네임스페이스 생성 (${kv})`);
      }
    }
  }
  const local = withKvId(tracked, kv);
  if (local !== localOld) { writeAtomic(P(LOCAL), local); applied.push(`${LOCAL} 작성 (KV id 반영, git 제외 파일)`); }

  // 3. ids.js
  say('\n복제한 Invest 페이지 주소와 Notion 토큰이 필요합니다. 토큰은 화면에 보이지 않고 파일에도 저장되지 않습니다.');
  const pageId = findPageId(await asked('Invest 페이지 URL: '));
  const token = await asked('Notion 토큰: ', { hidden: true }); known.push(token);
  const api = notionApi(token, fetchImpl, timeoutMs);
  const prevUser = idsIn(readOr(P('src/ids.js')) || '').NOTIFY_USER || '', exampleUser = idsIn(fs.readFileSync(P('src/ids.example.js'), 'utf8')).NOTIFY_USER;
  const { ids, cols } = await discoverIds(api, pageId, { knownUser: UUID.test(prevUser) && prevUser !== exampleUser ? prevUser : '', note: say, chooseUser: async list => {
    say('워크스페이스 사용자:'); list.forEach((u, i) => say(`  ${i + 1}) ${u.name}`));
    return list[Number(await asked('알림(멘션) 받을 사용자 번호: ')) - 1]?.id; } });
  const example = fs.readFileSync(P('src/ids.example.js'), 'utf8'), fresh = renderIds(example, ids), idsFile = P('src/ids.js'), oldIds = readOr(idsFile);
  if (oldIds === fresh) say('3/7 ids.js: 이미 최신');
  else {
    const placeholder = oldIds == null || idsDiff(example, oldIds).length === 0 || idsDiff(oldIds, fresh).length === 0; // missing, the example copy, or same values (comments only differ) // missing, or the copy of the example that `npm test` makes
    if (!placeholder) { say('ids.js가 이미 있고 값이 다릅니다:'); idsDiff(oldIds, fresh).forEach(say); }
    if (placeholder || await yes('ids.js를 덮어쓸까요?')) { writeAtomic(idsFile, fresh); applied.push('src/ids.js 작성'); say('3/7 ids.js 작성'); }
    else say('3/7 ids.js: 기존 파일 유지');
  }
  const missingCols = NEW_COLS.filter(([k, c]) => !cols[k].has(c)), manual = [], tbl = k => (k === 'PORT_DS' ? '포트폴리오' : '보유 종목');
  if (missingCols.length) {
    say(`Notion에 없는 칸: ${missingCols.map(([k, c]) => `${tbl(k)} 표 "${c}"`).join(', ')} (텍스트 칸, 없어도 동작하지만 해당 기능은 빠집니다)`);
    if (await yes('이 칸을 Notion에 추가할까요?')) for (const [k, c] of missingCols) { await api('PATCH', `/data_sources/${ids[k]}`, { properties: { [c]: { rich_text: {} } } }); applied.push(`Notion 칸 추가: ${c}`); }
    else manual.push(...missingCols.map(([k, c]) => `Notion ${tbl(k)} 표에 텍스트 칸 "${c}" 만들기`));
  }

  // 4. secrets: ask and check everything first; upload after the deploy (see below)
  const lstS = await wr(['secret', 'list', '--config', LOCAL]);
  let existing = null; try { existing = new Set(JSON.parse(lstS.out.slice(lstS.out.indexOf('['), lstS.out.lastIndexOf(']') + 1)).map(x => x.name)); } catch {}
  if (!existing) { existing = new Set(); say('(기존 시크릿 목록을 읽지 못함: Worker가 아직 없거나 조회 실패로 보고 모두 새로 묻습니다.)'); }
  const todo = {}, kept = new Set(); let generated = null;
  for (const s of SECRETS) {
    if (existing.has(s.name) && await yes(`${s.name}: 이미 등록돼 있습니다. 그대로 둘까요?`, true)) {
      kept.add(s.name);
      if (s.name === 'NOTION_TOKEN') say('  NOTION_TOKEN: Worker는 등록돼 있는 토큰을 그대로 씁니다. 방금 입력한 토큰은 ID 찾기에만 썼습니다.');
      continue;
    }
    if (s.name === 'NOTION_TOKEN') { todo[s.name] = token; continue; }
    if (s.name === 'ACCOUNTS' && (kept.has('CANO') || kept.has('ISA_NAME'))) say('  (CANO 또는 ISA_NAME을 그대로 두어 값을 모릅니다: ACCOUNTS가 ISA와 이름·계좌가 겹치는지는 Worker가 실행할 때만 검사됩니다.)');
    for (;;) {
      const v = await asked(`${s.q}: `, { hidden: true });
      if (!v && s.name === 'WEBHOOK_SECRET') { generated = crypto.randomBytes(24).toString('base64url'); todo[s.name] = generated; known.push(generated); break; }
      if (!v && s.optional) { if (existing.has(s.name)) kept.add(s.name); break; }
      const bad = !v ? '값이 비어 있음' : s.check?.(v) ?? (s.name === 'ACCOUNTS' ? parseAccounts(v, { name: todo.ISA_NAME || 'ISA', cano: todo.CANO, prdt: todo.ACNT_PRDT_CD }).error ?? null : null);
      if (bad) { say(`  거절: ${bad.startsWith(s.name) ? '' : s.name + ' '}${bad}. 다시 입력하세요.`); continue; }
      todo[s.name] = v; known.push(v); break;
    }
  }

  // 5. tests, 6. deploy, then the secrets. Secrets go last on purpose: `wrangler secret put` on a Worker that does not exist yet asks "create it?" and cannot answer without a terminal,
  // while a deploy creates the Worker. It also means a failed test or deploy never leaves a generated WEBHOOK_SECRET uploaded but unseen.
  const t = await runIn('npm', ['test'], { cwd: dir, timeout: 300e3 });
  if (t.code !== 0) throw new Stop(`테스트 실패: 배포하지 않았습니다.\n${scrub((t.out + t.err).trim()).split('\n').slice(-25).join('\n')}\n해결: 위 오류를 고친 뒤 다시 실행하세요.`);
  say('5/7 테스트 통과');
  const d = await wr(['deploy', '--config', LOCAL], { timeout: 300e3 }); if (d.code !== 0) throw fail('`wrangler deploy`', d);
  applied.push('Worker 배포');
  const url = /https:\/\/[a-z0-9.-]+\.workers\.dev/i.exec(d.out + d.err)?.[0];
  say('6/7 배포 완료');
  const sent = [];
  for (const [name, value] of Object.entries(todo)) {
    const r = await wr(['secret', 'put', name, '--config', LOCAL], { input: value });
    if (r.code !== 0) throw fail(`시크릿 ${name} 등록`, r);
    sent.push(name); applied.push(`시크릿 ${name} 등록`);
    if (value === generated) say(`\nWEBHOOK_SECRET 등록 완료. 지금 복사해 두세요 (다시 표시하지 않습니다). Notion 버튼 헤더 X-Webhook-Secret에 넣을 값:\n${generated}\n`);
  }
  say(`6/7 시크릿: ${sent.length ? sent.join(', ') + ' 등록' : '변경 없음'}`);

  // 7. what is left by hand
  say('\n7/7 남은 일 (Notion 버튼은 직접 연결해야 합니다)');
  say(`Worker 주소: ${url ?? '(배포 출력에서 찾지 못함: Cloudflare 대시보드 > Workers에서 확인)'}`);
  say('버튼마다 "웹훅 보내기" (POST), 헤더 X-Webhook-Secret:');
  for (const [label, p] of [['지금 갱신', ROUTES.refresh], ['주문 미리보기', ROUTES.preview], ['리밸런싱 미리보기', ROUTES.rebal], ['계산가 주문', ROUTES.execute], ['시장가 주문', ROUTES.market]]) say(`  ${label.padEnd(10)} ${(url ?? 'https://<Worker 주소>') + p}`);
  say(generated ? 'X-Webhook-Secret 값: 위에 표시한 값입니다.' : 'X-Webhook-Secret 값: 직접 입력했거나 기존 값을 유지했습니다 (표시하지 않음).');
  manual.forEach(m => say(`- ${m}`));
  say('첫 확인: 장중(평일 09:00~15:55 KST) 첫 cron 이후 Overview 콜아웃이 채워지는지 봅니다.');
}

if (path.resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  const dir = path.dirname(fileURLToPath(import.meta.url)), applied = [];
  const report = () => console.log(applied.length ? `\n적용된 것:\n${applied.map(a => '- ' + a).join('\n')}\n${DONE_HELP}` : `\n아직 적용된 것이 없습니다. ${DONE_HELP}`);
  const io = createIo(() => { killAll(); console.log('\n중단됨 (Ctrl-C).'); report(); process.exit(130); });
  try { await setup({ dir, io, applied }); io.close(); }
  catch (e) { io.close(); killAll(); console.log(`\n중단: ${e instanceof Stop ? e.message : 'unexpected: ' + e.message}`); report(); process.exitCode = 1; }
}
