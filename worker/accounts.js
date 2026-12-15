// account.csv: the one local file that lists the ISA and the extra accounts (연금저축, IRP) with their KIS keys. Shared by `npm run setup` and `npm run account`.
// This module reads and checks the file and plans which Worker secrets to write; it never talks to Cloudflare itself (callers pass what it needs). Key values are never put in a message.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { parseAccounts, acctKeyName, MAX_ACCTS } from './src/compute.js';

export class Stop extends Error {}
export const clean = (s, n = 40) => String(s ?? '').replace(/\x1b\[[0-9;]*[A-Za-z]|[\x00-\x1f\x7f-\x9f]/g, ' ').trim().slice(0, n); // text shown in messages: no control characters
export const CSV_NAME = 'account.csv', EXAMPLE_NAME = 'account.example.csv';
export const PLACEHOLDER_CANO = '12345678'; // the account number in account.example.csv: never a real account
export const COLS = ['계좌명', '종류', '계좌번호', '상품코드', '앱키', '시크릿'];
export const LIMITS = { bytes: 64 * 1024, rows: 50, cell: 1000 }; // a bigger file is not an account list: refused before it is parsed
const KINDS = { ISA: 'isa', '연금저축': 'pension', IRP: 'irp' }, CTRL = /[\u0000-\u001f\u007f-\u009f]/, KEY_OK = /^[!-~]{1,512}$/;

export function writeAtomic(file, text) { // temp file in the same folder + rename: an interrupt leaves the old file or the new one, never half of one
  const tmp = `${file}.${process.pid}.tmp`;
  try { fs.writeFileSync(tmp, text); fs.renameSync(tmp, file); }
  catch (e) { try { fs.unlinkSync(tmp); } catch {} throw e; }
}

// Excel writes plain "CSV" as CP949 (EUC-KR family) and "CSV UTF-8" with a BOM; a hand-made file is UTF-8 without one. Valid UTF-8 first, else CP949; a file that is neither is refused.
export function decodeBytes(buf) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch {} // also strips a BOM
  let t; try { t = new TextDecoder('euc-kr', { fatal: true }).decode(buf); } catch { throw new Stop(`${CSV_NAME}: UTF-8도 CP949(엑셀 기본 CSV)도 아닌 글자 코드입니다. 해결: 엑셀에서 "CSV UTF-8(쉼표로 분리)"로 다시 저장하세요.`); }
  return t;
}

// RFC 4180 subset: comma, quoted fields ("" = quote), CRLF / LF / CR line ends. Returns records (arrays of strings). A quote that never closes is an error, not the rest of the file as one cell.
export function parseCsv(text) {
  const recs = []; let rec = [], cell = '', q = false, any = false;
  const end = () => { rec.push(cell); cell = ''; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (cell.length > LIMITS.cell) throw new Stop(`${CSV_NAME} ${recs.length + 1}행: 한 칸이 ${LIMITS.cell}자를 넘습니다. 해결: 칸 하나에 내용을 통째로 붙여 넣지 않았는지 확인하세요.`);
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; continue; }
    if (c === '"' && cell === '') { q = true; any = true; }
    else if (c === ',') { end(); any = true; }
    else if (c === '\r' || c === '\n') { if (c === '\r' && text[i + 1] === '\n') i++; end(); recs.push(rec); rec = []; any = false; }
    else cell += c;
  }
  if (q) throw new Stop(`${CSV_NAME}: 따옴표(")가 닫히지 않았습니다 (${recs.length + 1}행 근처). 해결: 따옴표를 닫거나 지우고 저장하세요.`);
  if (any || cell !== '' || rec.length) { end(); recs.push(rec); }
  return recs;
}
const quote = v => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
export const toCsv = recs => '﻿' + recs.map(r => r.map(quote).join(',')).join('\r\n') + '\r\n'; // UTF-8 with BOM: Excel then shows the Korean text

// file -> {file, isa, extras, list, recs, idx, keyCells}. Throws one Stop with every problem found (row number, column, fix); nothing has been uploaded at that point.
// isa / extras entries: {rowNo, name, type, cano, prdt, app, secret} (app and secret '' = keep the secret already on Cloudflare). list = the ACCOUNTS secret's JSON (no keys).
export function loadAccounts(file) {
  let st; try { st = fs.statSync(file); } catch { throw new Stop(`${CSV_NAME} 파일이 없습니다. 해결: ${EXAMPLE_NAME}를 ${CSV_NAME}로 복사해 ISA와 추가 계좌를 채운 뒤 다시 실행하세요.`); }
  if (!st.isFile()) throw new Stop(`${CSV_NAME}가 파일이 아닙니다. 해결: 폴더나 바로가기를 지우고 ${EXAMPLE_NAME}를 복사해 ${CSV_NAME}를 만드세요.`);
  if (st.size > LIMITS.bytes) throw new Stop(`${CSV_NAME}가 너무 큽니다 (${st.size}바이트, 최대 ${LIMITS.bytes}). 해결: 계좌 목록 파일이 맞는지 확인하세요.`);
  const all = parseCsv(decodeBytes(fs.readFileSync(file)));
  const head = (all[0] || []).map(h => h.trim()), idx = Object.fromEntries(COLS.map(c => [c, head.indexOf(c)])), errs = [];
  const missing = COLS.filter(c => idx[c] < 0);
  if (missing.length) throw new Stop(`${CSV_NAME} 1행(머리글): 칸 이름 ${missing.map(c => `"${c}"`).join(', ')} 없음. 해결: ${EXAMPLE_NAME}의 첫 줄(${COLS.join(',')})을 그대로 쓰세요.`);
  if (COLS.some(c => head.indexOf(c) !== head.lastIndexOf(c))) throw new Stop(`${CSV_NAME} 1행(머리글): 같은 칸 이름이 두 번 있습니다. 해결: 중복된 칸을 지우세요.`);
  const rows = [];
  all.forEach((r, i) => { if (i && r.some(c => c.trim())) rows.push({ rowNo: i + 1, r }); }); // blank and trailing empty rows are skipped (Excel leaves many); row numbers stay the spreadsheet's
  if (rows.length > LIMITS.rows) throw new Stop(`${CSV_NAME}에 내용이 있는 행이 ${rows.length}개입니다 (최대 ${LIMITS.rows}개). 해결: 계좌 목록 파일이 맞는지 확인하세요.`); // blank rows do not count; the 64 KB cap bounds the file
  const get = (r, c) => (r[idx[c]] ?? '').trim();
  const e = (rowNo, name, col, why, fix) => errs.push(`${CSV_NAME} ${rowNo}행${name && name.length <= 20 && !CTRL.test(name) ? ` (${name})` : ''} "${col}" 칸: ${why}. 해결: ${fix}`);
  const entries = [];
  for (const { rowNo, r } of rows) {
    const name = get(r, '계좌명'), kind = get(r, '종류'), app = get(r, '앱키'), secret = get(r, '시크릿'), n0 = errs.length;
    const digits = (col, len) => { const v = get(r, col); if (!v) { e(rowNo, name, col, '비어 있음', `${len}자리 숫자를 쓰세요`); return ''; } if (!/^\d+$/.test(v) || v.length > len) { e(rowNo, name, col, '숫자 아닌 글자가 있거나 너무 김', `${len}자리 이하의 숫자만 쓰세요 (엑셀이 앞의 0을 지워도 괜찮습니다)`); return ''; } return v.padStart(len, '0'); };
    if (!name) e(rowNo, name, '계좌명', '비어 있음', '계좌 이름을 쓰세요');
    else if (name.length > 20 || CTRL.test(name)) e(rowNo, name, '계좌명', '20자 초과 또는 제어문자', '짧고 평범한 이름으로 바꾸세요');
    if (!KINDS[kind]) e(rowNo, name, '종류', '알 수 없는 값', 'ISA, 연금저축, IRP 중 하나를 쓰세요');
    const cano = digits('계좌번호', 8), prdt = digits('상품코드', 2);
    if (cano === PLACEHOLDER_CANO) e(rowNo, name, '계좌번호', `예시 파일의 자리표시 번호(${PLACEHOLDER_CANO})임`, '내 실제 계좌번호 8자리를 쓰세요');
    if (!!app !== !!secret) e(rowNo, name, app ? '시크릿' : '앱키', '한쪽만 채워져 있음', '앱키와 시크릿을 둘 다 채우거나 둘 다 비우세요 (비우면 Cloudflare에 이미 있는 값을 씁니다)');
    for (const [col, v] of [['앱키', app], ['시크릿', secret]]) if (v && !KEY_OK.test(v)) e(rowNo, name, col, '공백이나 줄바꿈이 있거나 너무 김', '키를 한 덩어리로 다시 붙여 넣으세요');
    if (errs.length === n0) entries.push({ rowNo, name, type: KINDS[kind], cano, prdt, app, secret });
  }
  const isa = entries.filter(x => x.type === 'isa'), extras = entries.filter(x => x.type !== 'isa');
  if (!errs.length) {
    if (isa.length !== 1) errs.push(`${CSV_NAME}: ISA 행이 ${isa.length}개입니다${isa.length ? ` (${isa.map(x => x.rowNo + '행').join(', ')})` : ''}. 해결: 종류 칸이 ISA인 행을 정확히 1개만 두세요.`);
    if (extras.length > MAX_ACCTS) errs.push(`${CSV_NAME}: 연금저축·IRP 행이 ${extras.length}개입니다 (최대 ${MAX_ACCTS}개). 해결: 행을 줄이세요.`);
  }
  if (!errs.length) { // the Worker's own rules (names, duplicate accounts, the ISA's identity): the same function it runs on the ACCOUNTS secret
    const p = parseAccounts(JSON.stringify(extras.map(({ name, type, cano, prdt }) => ({ name, type, cano, prdt }))), { name: isa[0].name, cano: isa[0].cano, prdt: isa[0].prdt });
    if (p.error) errs.push(p.error.replace(/^ACCOUNTS #(\d+)/, (_, n) => `${CSV_NAME} ${extras[n - 1].rowNo}행`) + `. 해결: 계좌 이름과 (계좌번호+상품코드)가 행마다 달라야 하고 ISA와도 겹치면 안 됩니다 (이 행을 고치세요)`);
  }
  if (errs.length) throw new Stop(`${CSV_NAME}를 고쳐야 합니다. 아무것도 올리지 않았습니다.\n- ${errs.slice(0, 12).join('\n- ')}${errs.length > 12 ? `\n- (그 밖에 ${errs.length - 12}건)` : ''}`);
  return { file, isa: isa[0], extras, list: JSON.stringify(extras.map(({ name, type, cano, prdt }) => ({ name, type, cano, prdt }))), recs: all, idx, keyCells: rows.some(({ r }) => get(r, '앱키') || get(r, '시크릿')) };
}

// Rewrites the file with only the 앱키 / 시크릿 cells emptied (every other cell, the column order and the row order kept; UTF-8 with BOM).
export const clearedText = ({ recs, idx }) => toCsv(recs.map((r, i) => (i ? r.map((c, j) => (j === idx['앱키'] || j === idx['시크릿'] ? '' : c)) : r)));

// wrangler `secret list` output -> Set of names, or null when it cannot be read
export function parseSecretList(out) {
  try { const a = JSON.parse(out.slice(out.indexOf('['), out.lastIndexOf(']') + 1)); return Array.isArray(a) && a.every(x => typeof x?.name === 'string') ? new Set(a.map(x => x.name)) : null; } catch { return null; }
}
export const SECRET_ACCT = /^ACCT_\d{10}$/;

// Opens the file in the default app. The path is an argument, never a shell string; on Windows `cmd` re-parses its line, so a path with cmd metacharacters is not opened (returns false: the caller prints the path).
export function openFile(file) {
  try {
    let cmd, args;
    if (process.platform === 'win32') { if (/[&|<>^%!"()]/.test(file)) return false; cmd = 'cmd'; args = ['/c', 'start', '', file]; }
    else if (process.platform === 'darwin') { cmd = 'open'; args = [file]; }
    else { cmd = 'xdg-open'; args = [file]; } // a missing xdg-open only fires 'error' later (swallowed): that is why the caller always prints the path
    const c = spawn(cmd, args, { stdio: 'ignore', detached: true, windowsHide: true }); c.on('error', () => {}); c.unref(); return true;
  } catch { return false; }
}
// account.csv for setup/account: with a terminal, a missing file is made from the example (never over an existing one) and a wrong file is retried in place; without one the Stop is raised as before.
export async function getAccounts({ file, ask, say, tty, open = openFile, create = true }) {
  let made = false; // made in this run: the Worker may hold no keys yet, so every row must carry its own
  if (tty && create && !fs.existsSync(file)) {
    made = true;
    try { fs.copyFileSync(path.join(path.dirname(file), EXAMPLE_NAME), file, fs.constants.COPYFILE_EXCL); }
    catch (e) { if (e.code !== 'EEXIST') throw new Stop(`${CSV_NAME}를 만들지 못했습니다 (${clean(e.code || e.message, 30)}).\n해결: ${EXAMPLE_NAME}를 ${CSV_NAME}로 직접 복사한 뒤 다시 실행하세요.`); }
    open(file); say(`${CSV_NAME}를 만들었습니다: ${file}`);
    say('ISA 줄에 계좌번호, 상품코드, 앱키, 시크릿을 적으세요.'); say('연금저축·IRP는 줄을 더하세요 (최대 3개).');
    await ask('저장했으면 Enter ');
  }
  for (;;) {
    try {
      const L = loadAccounts(file);
      const blank = made ? [L.isa, ...L.extras].filter(x => !x.app) : [];
      if (blank.length) throw new Stop(`${CSV_NAME}를 고쳐야 합니다. 아무것도 올리지 않았습니다.\n- ${blank.map(x => `${CSV_NAME} ${x.rowNo}행 (${clean(x.name)}) "앱키"·"시크릿" 칸: 비어 있음. 해결: 새 파일이라 값을 채워야 합니다`).join('\n- ')}`);
      return L;
    }
    catch (e) { if (!tty || !(e instanceof Stop) || (!create && !fs.existsSync(file))) throw e; say(e.message); await ask('고친 뒤 저장하고 Enter (그만두려면 Ctrl+C) '); }
  }
}

// ---- helpers shared by setup.js and account.js (one copy, so they cannot drift) ----
export const ACCT_MSG = '이 로그인에 Cloudflare 계정이 여러 개라 wrangler가 고르지 못합니다. 해결: 쓸 계정의 id를 환경변수 CLOUDFLARE_ACCOUNT_ID로 지정하고 다시 실행하세요 (id는 `npx wrangler whoami` 표에 있음. bash: CLOUDFLARE_ACCOUNT_ID=<id> npm run setup, PowerShell: $env:CLOUDFLARE_ACCOUNT_ID="<id>"; npm run setup).';
export const makeAsk = io => async (q, o) => { const v = await io.ask(q, o); if (v == null) throw new Stop('입력이 끝났습니다 (Ctrl-D 또는 파이프 종료).'); return v.trim(); };
export const makeYes = ask => async (q, def = false) => { const v = (await ask(`${q} [${def ? 'Y/n' : 'y/N'}] `)).toLowerCase(); return v === '' ? def : /^(y|yes|예|네|ㅇ)$/.test(v); };
export const makeScrub = known => s => known.filter(v => v.length >= 6).reduce((t, v) => t.split(v).join('***'), String(s)); // values under 6 characters like "01" are not secrets and would garble messages
export const makeFail = scrub => (what, r) => { const raw = scrub((r.err || r.out).trim().split('\n').slice(-3).join(' ')); return /more than one account|CLOUDFLARE_ACCOUNT_ID/i.test(raw) ? new Stop(ACCT_MSG) : new Stop(`${what} 실패 (종료 코드 ${r.code}): ${clean(raw, 300) || '출력 없음'}`); }; // scrub first, cut after: a secret must not straddle the cut
export const makeDel = (wr, fail, local) => async n => { const r = await wr(['secret', 'delete', n, '--config', local], { input: 'y\n' }); if (r.code !== 0) throw fail(`시크릿 ${n} 삭제`, r); };

// What to write to the Worker: todo = [[secret name, value]] in upload order, orphans = ACCT_* secrets whose account is no longer in the file, secrets = every key value (for scrubbing).
// A blank key pair keeps the secret already on Cloudflare (existing = Set of names); if there is none the row is named and nothing is uploaded.
export function planSync(L, existing) {
  const todo = [], errs = [], secrets = [], need = (x, names, label) => { const gone = names.filter(n => !existing.has(n)); if (gone.length) errs.push(`${CSV_NAME} ${x.rowNo}행 (${clean(x.name)}) "앱키"·"시크릿" 칸: 비어 있는데 Cloudflare에도 ${label} 시크릿(${gone.join(', ')})이 없음. 해결: 칸에 앱키와 시크릿을 채우세요`); };
  const { isa } = L;
  if (isa.app) { todo.push(['APP', isa.app], ['APP_SECRET', isa.secret]); secrets.push(isa.app, isa.secret); } else need(isa, ['APP', 'APP_SECRET'], 'ISA');
  todo.push(['CANO', isa.cano], ['ACNT_PRDT_CD', isa.prdt], ['ISA_NAME', isa.name]);
  for (const x of L.extras) {
    const n = acctKeyName(x);
    if (x.app) { todo.push([n, JSON.stringify({ app: x.app, secret: x.secret })]); secrets.push(x.app, x.secret); } else need(x, [n], '계좌 키');
  }
  todo.push(['ACCOUNTS', L.list]); // last: the list never names an account whose key put failed (callers stop at the first failed put)
  if (errs.length) throw new Stop(`${CSV_NAME}의 키 칸을 채워야 합니다. 아무것도 올리지 않았습니다.\n- ${errs.join('\n- ')}`);
  const have = new Set(L.extras.map(acctKeyName));
  return { todo, secrets, orphans: [...existing].filter(n => SECRET_ACCT.test(n) && !have.has(n)).sort() };
}

// Empties the key cells of the file as it is NOW (the user may have edited it while setup ran). Returns {ok} or {ok:false, why}; never throws: the secrets are uploaded already, so this is not a failure of the run.
// fsio = {read, write} (injectable for tests). A file that no longer parses is left alone.
export function clearKeysNow(file, { read = fs.readFileSync, write = writeAtomic } = {}) {
  let text;
  try {
    const buf = read(file); if (buf.length > LIMITS.bytes) throw new Stop('too big');
    const recs = parseCsv(decodeBytes(buf)), head = (recs[0] || []).map(h => h.trim()), idx = Object.fromEntries(COLS.map(c => [c, head.indexOf(c)]));
    if (COLS.some(c => idx[c] < 0 || head.indexOf(c) !== head.lastIndexOf(c))) throw new Stop('header');
    text = clearedText({ recs, idx });
  } catch (e) { return { ok: false, why: `${CSV_NAME}가 방금 읽은 때와 달라져 읽을 수 없어 키 칸을 비우지 않았습니다 (${e instanceof Stop ? '형식 오류' : clean(e.code || e.message, 30)}). 해결: 파일을 고친 뒤 앱키·시크릿 칸을 직접 비우세요.` }; }
  try { write(file, text); } catch (e) {
    return { ok: false, why: /^(EBUSY|EPERM|EACCES)$/.test(e?.code) ? `${CSV_NAME}가 다른 프로그램(엑셀)에서 열려 있어 키 칸을 비우지 못했습니다. 해결: 엑셀을 닫고 앱키·시크릿 칸을 직접 비우세요.` : `${CSV_NAME}에 쓰지 못해 키 칸을 비우지 못했습니다 (${clean(e?.code || e?.message, 30)}). 해결: 앱키·시크릿 칸을 직접 비우세요.` };
  }
  return { ok: true };
}

// After the uploads: ask before deleting the keys of accounts that left the file, then offer to empty the key cells. del(name) deletes one secret; nothing is deleted without a yes.
export async function finishSync({ L, plan, yes, say, del, applied = [], fsio }) {
  const gone = [];
  for (const n of plan.orphans) if (await yes(`Cloudflare에 ${n} 시크릿이 ${CSV_NAME}에 없는 계좌의 것입니다. 삭제할까요?`)) { await del(n); gone.push(n); applied.push(`시크릿 ${n} 삭제`); }
  let cleared = false;
  if (L.keyCells && await yes(`파일의 앱키·시크릿 칸을 비울까요?`)) { const c = clearKeysNow(L.file, fsio); cleared = c.ok; if (c.ok) applied.push(`${CSV_NAME} 앱키·시크릿 칸 비움`); else say(c.why); }
  say(`${CSV_NAME}: 계좌 ${1 + L.extras.length}개 반영${gone.length ? `, 키 삭제 ${gone.length}개` : ''}${cleared ? ', 키 칸 비움' : L.keyCells ? ', 키 칸은 그대로 (파일 보관 주의)' : ''}.`);
  return { gone, cleared };
}
