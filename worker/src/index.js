import { CODE_RE, matchOrderRows, compute, snapshotMath, indexCum, profitCum, principal, isMonthEnd, parseAccounts, parseAcctKey, acctKeyName, realizedRun, acctState, mapIrp, inclCodes, ORDER_MAX_AGE_MS, annualLine, xirrLine, flowXirr, perfCols, monthlyRows, perfLines, shiftMonth, MAX_LEGS, pickItem, limitPrice, checkPreview, checkFunds, windowOk, marketBuyQty, drifted, sellLimitPrice, capOrders, rebalPlan, fillLines, checkSells, openOrders, sellsFilled, afterCutoff, normOdno, orderTotal, kst, kstDate, hhmm, kstHms, d8 } from './compute.js';
import { SUMMARY_PAGE, DASH_BLOCK, HOLD_DS, PORT_DS, DAILY_DS, CMP_DS, ASSET_DS, MONTH_DS, INVEST_PAGE, NOTIFY_USER } from './ids.js'; // your Notion page/DB/user ids: copy ids.example.js to ids.js
import { ROUTES, ORDER_CARD } from './routes.js';

const KIS = 'https://openapi.koreainvestment.com:9443';
const NOTION = 'https://api.notion.com/v1';
const won = v => '₩' + Math.round(v).toLocaleString('en-US');
const seg = (content, a = {}) => ({ text: { content }, annotations: a });
const line = l => seg('\n' + l);
const errMsg = (e, n) => String(e?.message || e).slice(0, n);

// Korean convention: gain red ▲, loss blue ▼.
const VERDICT_TEXT = { '정상': '정상 · 목표 비중 범위 안', '리밸런싱 필요': '리밸런싱 필요 · 목표 비중 이탈' }; // display only; the stored 판정 value stays
export function dashText({ stockEval, purchase, cash, total, verdict, now, perf, accounts = [], note = null }) { // accounts/note: only with extra accounts configured (or a bad ACCOUNTS secret)
  const al = annualLine(perf), xl = xirrLine(perf), pl = perfLines(perf);
  const pnl = stockEval - purchase, rate = purchase > 0 ? pnl / purchase : 0;
  const color = pnl > 0 ? 'red' : pnl < 0 ? 'blue' : 'default';
  const arrow = pnl > 0 ? '▲' : pnl < 0 ? '▼' : '–';
  const sign = pnl > 0 ? '+' : pnl < 0 ? '-' : '';
  const k = kst(now), ts = `${k.getUTCMonth() + 1}/${k.getUTCDate()} ${hhmm(now)}`;
  return [
    seg('평가금액  ', {}), seg(won(stockEval), { bold: true }),
    seg(`   ${arrow} ${sign}${Math.abs(rate * 100).toFixed(2)}%  (${sign}${won(Math.abs(pnl)).slice(1)}원)`, { bold: true, color }),
    seg(`\n투자금액 ${won(purchase)}  ·  예수금 ${won(cash)}  ·  총자산 ${won(total)}`, {}),
    seg('\n\n포트폴리오 상태  ', {}), seg(VERDICT_TEXT[verdict] ?? verdict, { bold: true, color: verdict === '정상' ? 'green' : 'red' }),
    ...(al || pl.length ? [seg('\n', {})] : []),
    ...(al && xl ? [seg('\n연평균 수익률(XIRR)  ', {}), seg(xl.main, { bold: xl.color !== 'default', color: xl.color })] : []),
    ...(al ? [seg('\n연 운용 수익률(CAGR)  ', {}), seg(al.main, { bold: al.color !== 'default', color: al.color }), ...(al.tail ? [seg(al.tail, {})] : [])] : []),
    ...pl.flatMap(l => [seg('\n' + l.label, {}), seg(l.text, { bold: l.color !== 'default', color: l.color }), ...(l.tail ? [seg(l.tail, {})] : [])]),
    ...(accounts.length || note ? [seg('\n', {})] : []),
    ...accounts.map(a => seg(`\n${a.name}  ${a.none ? (a.nokey ? '앱 키 미등록' : '조회 전') : `총자산 ${won(a.total)} · 예수금 ${won(a.cash)}${a.stale ? ` · 조회 실패 ${hhmm(a.at)} 기준` : ''}`}`, {})),
    ...(note ? [seg('\n' + note, { color: 'red' })] : []),
    seg(`\n\n${ts} 갱신`, { color: 'gray' }),
  ];
}
const MAX_ROWS = 8; // portfolio size limit: measured worst case (1-leg execute + refresh with 5 unheld stocks) = 44 of the 50 subrequests; above it order paths refuse
const MAX_ROWOPS = 3; // hold-row creates/archives + portfolio code write-backs per refresh (subrequest budget); the rest waits for the next refresh
const em = e => errMsg(e, 60); // short reason for warnings

const tfetch = (url, init = {}) => fetch(url, { ...init, signal: AbortSignal.timeout(10000) });
const norm = s => (s || '').replace(/\s+/g, '').toUpperCase();
const txt = a => (a || []).map(t => t.plain_text).join('');
const rt = s => ({ rich_text: s ? [{ text: { content: String(s).slice(0, 1900) } }] : [] });
const num = v => ({ number: v == null || !Number.isFinite(v) ? null : v });

async function notion(env, method, path, body) {
  const r = await tfetch(NOTION + path, {
    method,
    headers: { Authorization: `Bearer ${env.NOTION_TOKEN}`, 'Notion-Version': '2025-09-03', 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Notion ${r.status} ${r.status === 404 || r.status === 401 ? '(integration not connected to the page?)' : (j.code || '')}`);
  return j;
}

async function kisToken(env, fresh = false) {
  const cached = fresh ? null : await env.KIS_CACHE.get('token');
  if (cached) return cached;
  const r = await tfetch(KIS + '/oauth2/tokenP', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ grant_type: 'client_credentials', appkey: env.APP, appsecret: env.APP_SECRET }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(`KIS token ${r.status} ${j.error_code || ''}`);
  await env.KIS_CACHE.put('token', j.access_token, { expirationTtl: Math.max(60, (j.expires_in || 86400) - 600) });
  return j.access_token;
}

// token is a holder {v}: on KIS token rejection (EGW00121/EGW00123) drop the cached one and reissue once.
async function kisGet(env, token, path, trId, params, extra = {}, retry = true) {
  const get = () => tfetch(`${KIS}${path}?${new URLSearchParams(params)}`, {
    headers: { authorization: `Bearer ${token.v}`, appkey: env.APP, appsecret: env.APP_SECRET, tr_id: trId, custtype: "P", ...extra },
  });
  let r = await get(), j = await r.json().catch(() => ({}));
  if (/^EGW002(01|15)$/.test(j.msg_cd || "")) { // per-second limit (read-only GET, so one retry is safe; order POSTs never retry)
    await new Promise(ok => setTimeout(ok, 1100)); r = await get(); j = await r.json().catch(() => ({}));
  }
  if (retry && /^EGW0012[13]$/.test(j.msg_cd || "")) {
    await env.KIS_CACHE.delete("token"); token.v = await kisToken(env, true); // fresh token kept in memory: KV reads may be stale
    return kisGet(env, token, path, trId, params, extra, false);
  }
  if (!r.ok || j.rt_cd !== "0") throw new Error(`KIS ${trId} ${r.status} ${j.msg_cd || ""} ${String(j.msg1 || "").slice(0, 80)}`);
  return { j, cont: r.headers.get("tr_cont") };
}

async function kisBalance(env, token, pages = 10) {
  const holdings = []; let summary, fk = '', nk = '', tr = '';
  for (let i = 0; i < pages; i++) {
    const { j, cont } = await kisGet(env, token, '/uapi/domestic-stock/v1/trading/inquire-balance', 'TTTC8434R', {
      CANO: env.CANO, ACNT_PRDT_CD: env.ACNT_PRDT_CD, AFHR_FLPR_YN: 'N', OFL_YN: '', INQR_DVSN: '02', UNPR_DVSN: '01',
      FUND_STTL_ICLD_YN: 'N', FNCG_AMT_AUTO_RDPT_YN: 'N', PRCS_DVSN: '00', CTX_AREA_FK100: fk, CTX_AREA_NK100: nk,
    }, { tr_cont: tr });
    holdings.push(...j.output1); summary = j.output2?.[0];
    if (cont !== 'F' && cont !== 'M') break;
    if (i === pages - 1) throw new Error(`KIS balance: more than ${pages} pages`);
    fk = j.ctx_area_fk100; nk = j.ctx_area_nk100; tr = 'N';
  }
  // cash = prvs_rcdl_excc_amt (D+2 settled deposit): consistent with holdings already containing just-bought shares.
  const cash = Number(summary?.prvs_rcdl_excc_amt);
  if (!Number.isFinite(cash)) throw new Error('KIS balance: cash field invalid');
  const held = holdings.filter(h => Number(h.hldg_qty) !== 0); // NaN !== 0, so bad rows are kept and rejected below
  for (const h of held) if (![h.hldg_qty, h.prpr, h.evlu_amt].every(v => Number.isFinite(Number(v)) && v !== '' && v != null)) throw new Error(`KIS balance: invalid number for ${h.pdno}`);
  const live = held.filter(h => Number(h.hldg_qty) > 0);
  const purchase = live.reduce((a, h) => a + Number(h.pchs_amt), 0); // equals output2.pchs_amt_smtl_amt (checked live)
  if (!Number.isFinite(purchase)) throw new Error('KIS balance: invalid purchase amount');
  return { holdings: live, cash, purchase };
}

// price + tick (aspr_unit = 호가단위; NaN/0 if missing, validated by limitPrice)
async function kisQuote(env, token, code) {
  const { j } = await kisGet(env, token, '/uapi/domestic-stock/v1/quotations/inquire-price', 'FHKST01010100',
    { FID_COND_MRKT_DIV_CODE: 'J', FID_INPUT_ISCD: code });
  const p = Number(j.output?.stck_prpr);
  if (!(p > 0)) throw new Error(`KIS price ${code} invalid`);
  return { price: p, tick: Number(j.output?.aspr_unit) };
}
// 매수가능조회: cash buying power for this code at this limit price (throws when missing/invalid).
// market: ORD_DVSN '01' + ORD_UNPR '0' (unverified live: KIS may want it blank); returns {cash, nrcvb} (nrcvb_buy_qty = 미수 없는 매수수량, integer >= 0; null for limit orders, not read).
async function kisPsbl(env, token, code, price, market = false) {
  const { j } = await kisGet(env, token, '/uapi/domestic-stock/v1/trading/inquire-psbl-order', 'TTTC8908R', {
    CANO: env.CANO, ACNT_PRDT_CD: env.ACNT_PRDT_CD, PDNO: code, ORD_UNPR: market ? '0' : String(price), ORD_DVSN: market ? '01' : '00', CMA_EVLU_AMT_ICLD_YN: 'N', OVRS_ICLD_YN: 'N' });
  const v = j.output?.ord_psbl_cash;
  if (v == null || v === '' || !Number.isFinite(Number(v)) || Number(v) < 0) throw new Error('매수가능금액 확인 불가');
  if (!market) return { cash: Number(v), nrcvb: null };
  const q = j.output?.nrcvb_buy_qty;
  if (q == null || q === '' || !Number.isInteger(Number(q)) || Number(q) < 0) throw new Error('매수가능수량 확인 불가');
  return { cash: Number(v), nrcvb: Number(q) };
}

// Order POST: no token retry and no throw on rejection (a retry could double-order). Network errors throw.
async function kisPost(env, token, path, trId, body) {
  const r = await tfetch(KIS + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8', authorization: `Bearer ${token.v}`, appkey: env.APP, appsecret: env.APP_SECRET, tr_id: trId, custtype: 'P' },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  const known = r.status < 500 && typeof j.rt_cd === 'string'; // else the order may or may not have gone through
  return { ok: known && r.ok && j.rt_cd === '0', known, j };
}

// ---- extra view-only accounts: ACCOUNTS secret. Balance calls only (never orders, buying power or realized P/L). They run in their own cron invocation (extrasRun)
// and reach the 5-minute refresh / previews / snapshot through KV 'acct' (one read there), so no extra account costs those invocations a KIS call. ----
const isaName = env => env.ISA_NAME || 'ISA';
const acctCfg = env => parseAccounts(env.ACCOUNTS, { name: isaName(env), cano: env.CANO, prdt: env.ACNT_PRDT_CD });
// The second cron in wrangler.toml fires at minutes 1,6,11,...,56 (1 minute after each refresh slot of the first); scheduled() tells the two apart by the minute, not by the cron string.
const isExtrasSlot = t => new Date(t).getUTCMinutes() % 5 === 1;
const dict = entries => Object.assign(Object.create(null), Object.fromEntries(entries)); // per-account maps: no prototype, so no account name can hit an inherited key
const recOf = (rec, name) => (rec && Object.hasOwn(rec, name) ? rec[name] : undefined);
// KV 'acct' -> {rec} (the stored map; {} when never written) or {fail} (the read failed or the value is corrupt: reported as that, never as 'not fetched')
const readAcct = async env => { try { return { rec: JSON.parse((await env.KIS_CACHE.get('acct')) ?? '{}') ?? {} }; } catch (e) { return { fail: e instanceof SyntaxError ? 'acct 값 손상' : errMsg(e, 60) }; } };
// An extra account's own env: its keys (k = parseAcctKey of its ACCT_<cano><prdt> secret) and account number, and its own token cache key ('token:<cano><prdt>'; the ISA's 'token' is never touched).
const acctEnv = (env, a, k) => { const key = x => (x === 'token' ? `token:${a.cano}${a.prdt}` : x);
  return { ...env, APP: k.app, APP_SECRET: k.secret, CANO: a.cano, ACNT_PRDT_CD: a.prdt, KIS_CACHE: { get: x => env.KIS_CACHE.get(key(x)), put: (x, v, o) => env.KIS_CACHE.put(key(x), v, o), delete: x => env.KIS_CACHE.delete(key(x)) } }; };
// 퇴직연금 잔고조회 (IRP). shortcut: unverified live (request params and field names; mapIrp holds the response mapping): fix there once checked against the real account.
async function kisIrp(env, token) {
  const o1 = []; let o2, fk = '', nk = '', tr = '';
  for (let i = 0; i < 3; i++) {
    const { j, cont } = await kisGet(env, token, '/uapi/domestic-stock/v1/trading/pension/inquire-balance', 'TTTC2208R', {
      CANO: env.CANO, ACNT_PRDT_CD: env.ACNT_PRDT_CD, ACCA_DVSN_CD: '00', INQR_DVSN: '00', CTX_AREA_FK100: fk, CTX_AREA_NK100: nk }, { tr_cont: tr });
    o1.push(...(j.output1 || [])); o2 = j.output2;
    if (cont !== 'F' && cont !== 'M') return mapIrp(o1, o2);
    if (i === 2) throw new Error('IRP balance: more than 3 pages');
    fk = j.ctx_area_fk100; nk = j.ctx_area_nk100; tr = 'N';
  }
}
async function acctBalance(e, a, token) { // e = acctEnv(); -> {cash, purchase, holdings:[{pdno, prdt_name, hldg_qty, prpr, evlu_amt, pchs_amt}]}
  if (a.type === 'irp') return kisIrp(e, token);
  const b = await kisBalance(e, token, 3), n = Number; // 연금저축: same TTTC8434R as the ISA (unverified live for this account type). More than 3 pages (300 rows) = failure, never a partial balance
  return { cash: b.cash, purchase: b.purchase, holdings: b.holdings.map(h => ({ pdno: h.pdno, prdt_name: h.prdt_name, hldg_qty: n(h.hldg_qty), prpr: n(h.prpr), evlu_amt: n(h.evlu_amt), pchs_amt: n(h.pchs_amt) })) };
}
const dayAfter = d => d8(new Date(Date.parse(d) + 86400e3).toISOString().slice(0, 10)); // 'YYYY-MM-DD' -> 'YYYYMMDD' of the next day
// First day of the realized window = the day after the latest daily row before today (the row the snapshot reads as its prev); null = there is none (first snapshot: nothing to subtract). +1 Notion query, cron only.
async function realFrom(env, today) {
  const q = await notion(env, 'POST', `/data_sources/${DAILY_DS}/query`, { page_size: 1, filter: { property: '일자', date: { before: today } }, sorts: [{ property: '일자', direction: 'descending' }] });
  const d = (q.results[0]?.properties['일자']?.date?.start || '').slice(0, 10);
  return d ? dayAfter(d) : null;
}
// Cron invocation of the extra accounts (own subrequest budget): fetches each, keeps the last good balance when a fetch fails. KV 'acct' = {name: {ok: {at, cash, purchase, holdings}|null, err: {at, msg}|null, real?: {at, from, to, v}, realErr?}}. Never throws.
// Realized P/L (연금저축 only) is fetched only in the runs right before a snapshot (realizedRun: 15:26 and 15:41 KST) and stored with the balance of the SAME run (real.at = ok.at): the snapshot at 15:30 / 15:45 uses that run,
// so the value covers the window (day after the previous daily row .. today) and is never older than the balance it is read with. Any other run makes no realized call (nothing is subtracted outside a snapshot).
// shortcut: a failed realized call at 15:41 makes the 15:45 snapshot overwrite the right 15:30 flow with the fallback (same trade-off as the ISA's); upgrade: keep the 15:26 value for a same-day rerun.
// shortcut: worst case (3 pension accounts, every call retried, every cached token rejected, plus the window query) is about 51 subrequests; measured 42 with those retries (test.js). Upgrade: count calls and skip the rest of the accounts near 45.
export async function extrasRun(env) {
  try {
    const { accts } = acctCfg(env); if (!accts.length) return;
    const r0 = await readAcct(env); if (r0.fail && r0.fail !== 'acct 값 손상') { console.log('extrasRun skipped: acct unreadable', r0.fail); return; } // an unreadable store is not 'empty': writing now could replace the last good balances with nothing
    const cur = r0.rec ?? {}, next = dict([]), at = Date.now();
    const today = kstDate(at), to = d8(today), wantReal = realizedRun(at); let fromP; // fromP: the realized window start, looked up once (a failure is shared by every account)
    for (const a of accts) {
      const k = parseAcctKey(env[acctKeyName(a)]), prev = recOf(cur, a.name);
      if (k.err) { next[a.name] = { ok: null, err: { at, msg: k.err } }; continue; } // no usable key: treated like a never-fetched account
      const e = acctEnv(env, a, k);
      try {
        const token = { v: await kisToken(e) }, rec = next[a.name] = { ok: { at, ...await acctBalance(e, a, token) }, err: null };
        if (wantReal && a.type === 'pension') try { // shortcut: unverified live (TTTC8708R on a 연금저축 account); a failure only means this account's realized P/L is not subtracted today
          const from = await (fromP ??= realFrom(env, today));
          if (from) rec.real = { at, from, to, v: await realizedSince(e, token, from, to) };
        } catch (e2) { rec.realErr = errMsg(e2, 80); }
      } catch (e2) { next[a.name] = { ok: prev?.ok ?? null, err: { at, msg: errMsg(e2, 80) }, ...(prev?.ok && prev.real && { real: prev.real }) }; }
    }
    await env.KIS_CACHE.put('acct', JSON.stringify(next));
  } catch (e) { console.log('extrasRun failed', errMsg(e, 80)); }
}
// The stored records as seen by the refresh / previews / snapshot. read = readAcct() result. X = accounts with a balance (last good, maybe stale), notes = lines for 메시지 / the card,
// missing = accounts never fetched or without a key (left out as if not added yet: they block nothing; nokey = the ones without a key), old = accounts whose last good balance is too old for an order plan, fail = the store could not be read.
function extrasView(cfg, read, now) {
  const X = [], notes = [], missing = [], nokey = new Set(), old = [], fail = read?.fail ?? null;
  if (fail) notes.push(`추가 계좌 잔고를 읽지 못함 (KV: ${fail}): 합산에서 제외`);
  for (const a of fail ? [] : cfg.accts) {
    const r = recOf(read?.rec, a.name), s = acctState(r, now);
    if (!s.have) { missing.push(a.name); if (r?.err?.msg === '앱 키 미등록') nokey.add(a.name); notes.push(`계좌 ${a.name} 잔고 미조회: 합산에서 제외${r?.err ? ` (${r.err.msg})` : ''}`); continue; }
    if (now - s.at > ORDER_MAX_AGE_MS) old.push(a.name);
    if (s.stale) notes.push(`계좌 ${a.name} 조회 실패 ${hhmm(s.at)} 기준 값 사용${r.err ? ` (${r.err.msg})` : ''}`);
    const ev = r.ok.holdings.reduce((t, h) => t + Number(h.evlu_amt), 0);
    X.push({ ...a, bal: r.ok, at: s.at, stale: s.stale, total: ev + r.ok.cash, real: r.real, realErr: r.realErr });
  }
  return { X, notes, missing, nokey, old, fail, cash: X.reduce((t, x) => t + x.bal.cash, 0), purchase: X.reduce((t, x) => t + x.bal.purchase, 0),
    err: fail ? `추가 계좌 잔고를 읽지 못함 (KV: ${fail}): 주문 계획 중단` : old.length ? `계좌 ${old.join(', ')} 잔고가 ${ORDER_MAX_AGE_MS / 60e3}분 넘게 갱신 안 됨: 주문 계획 중단` : null };
}

const notionReads = (env, sum) => Promise.all([
  sum ?? notion(env, 'GET', `/pages/${SUMMARY_PAGE}`),
  notion(env, 'POST', `/data_sources/${HOLD_DS}/query`, { page_size: 100 }),
  notion(env, 'POST', `/data_sources/${PORT_DS}/query`, { page_size: 100 }),
]);
// Fresh KIS balance + prices + compute(): shared by the refresh (run) and the order preview. pre = notionReads promise started earlier (previews);
// sum = summary page the caller read seconds ago (execute), so the refresh does not fetch it again.
// The Notion reads run alongside the KIS token + balance (one KIS call at a time). L.quote(code) = quote already fetched here, else a live one.
async function loadPlan(env, tok, pre, sum) {
  const cfg = acctCfg(env), now = Date.now();
  const [[sumPage, ds, pf], { token, bal: { holdings, cash, purchase } }, xrec] = await Promise.all([pre ?? notionReads(env, sum), (async () => {
    const token = tok || { v: await kisToken(env) };
    return { token, bal: await kisBalance(env, token) };
  })(), cfg.accts.length ? readAcct(env) : null]); // extra accounts: their last stored balances (1 KV read)
  const xv = extrasView(cfg, xrec, now), isa = isaName(env);
  const budget = 0; // buy plan spends the deposit (예수금) minus 현금 유지액
  const keepMissing = !('현금 유지액' in sumPage.properties); // order paths refuse; refresh keeps its old default
  const keep = sumPage.properties['현금 유지액']?.number ?? 0;
  const tolPp = sumPage.properties['허용 오차(%p)']?.number ?? 5;
  const notes = [];
  const pages = pf.results.map(p => ({
    pf: p.id, name: txt(p.properties['종목명']?.title), code: txt(p.properties['종목코드']?.rich_text).trim().toUpperCase(),
    target: p.properties['목표 비중']?.number ?? 0, blank: p.properties['목표 비중']?.number == null, incl: inclCodes(txt(p.properties['포함 종목코드']?.rich_text)), // incl: other codes that count toward this asset class
  }));
  notes.push(...xv.notes); if (cfg.error) notes.push(cfg.error + ': 추가 계좌 제외');
  if (cfg.accts.length && pf.results.length && !pf.results.some(p => '포함 종목코드' in p.properties)) notes.push("포트폴리오에 '포함 종목코드' 칸 없음: 다른 종목코드는 합산하지 않음");

  const tsum = pages.reduce((a, p) => a + p.target, 0);
  if (tsum < 0.99 || tsum > 1.01 || pages.some(p => p.target > 1)) notes.push(`목표 비중 합계 ${(tsum * 100).toFixed(1)}% 또는 1 초과 값 확인 필요`);
  const blanks = pages.filter(p => p.blank).map(p => p.name || p.code || '?'); // order paths refuse on a bad target table (refresh only notes it)
  const badRange = pages.filter(p => !p.blank && !(p.target >= 0 && p.target <= 1)).map(p => p.name || p.code || '?');
  const quotes = new Map();
  const byCode = new Map(holdings.map(h => [h.pdno, h]));
  const byName = new Map(holdings.map(h => [norm(h.prdt_name), h]));
  // hold rows (worker-managed table): matched by code, else by name; each claimed once. Unclaimed ones are archived by the refresh.
  const holds = ds.results.map(p => ({ id: p.id, name: txt(p.properties['종목명']?.title), code: txt(p.properties['종목코드']?.rich_text).trim().toUpperCase(), cur: p.properties }));
  const holdBy = new Map(), holdByName = new Map(), claimed = new Set();
  for (const h of holds) { if (h.code && !holdBy.has(h.code)) holdBy.set(h.code, h); if (norm(h.name) && !holdByName.has(norm(h.name))) holdByName.set(norm(h.name), h); }
  const claim = (code, name) => { const h = code && (holdBy.get(code) || holdByName.get(norm(name))); if (!h || claimed.has(h.id)) return null; claimed.add(h.id); return h; };
  const rows = [], unresolved = [];
  for (const p of pages) {
    let code = p.code, filled = false;
    if (!code) {
      const h = byName.get(norm(p.name));
      if (h) { code = h.pdno; filled = true; } else { notes.push(`${p.name}: 종목코드 없음, 건너뜀`); unresolved.push(p.name || '?'); }
    }
    const h = code && byCode.get(code);
    let price = null, qty = 0, pnl = null;
    if (h) { price = Number(h.prpr); qty = Number(h.hldg_qty); pnl = Number(h.evlu_pfls_rt) / 100; }
    else if (code) {
      try { const q = await kisQuote(env, token, code); quotes.set(code, q); price = q.price; } catch (e) { notes.push(`${p.name}: 시세 실패 (${String(e.message).slice(0, 100)}), 건너뜀`); }
    }
    rows.push({ ...p, code, filled, price, qty, pnl, hold: claim(code, p.name) });
  }
  // asset classes: a portfolio row = one class; its 종목코드 is what the ISA trades, 포함 종목코드 and every extra account's holdings of those codes count toward its weight (row.extra)
  const fold = cfg.accts.length > 0 || pages.some(p => p.incl.length), codeCls = new Map(), dupCls = new Set();
  if (fold) rows.forEach((r, i) => { for (const cd of [r.code, ...r.incl]) if (cd) { if (codeCls.has(cd) && codeCls.get(cd) !== i) dupCls.add(cd); else codeCls.set(cd, i); } });
  const used = new Set([...rows.map(r => r.code), ...codeCls.keys()].filter(Boolean));
  const addTo = (r, h, who) => { r.extra = (r.extra ?? 0) + Number(h.evlu_amt); r.xPchs = (r.xPchs ?? 0) + Number(h.pchs_amt); r.accts.add(who); if (h.pdno === r.code) r.qtyAll += Number(h.hldg_qty); };
  const xo = new Map(); // extra-account holdings mapped to no class, by code
  if (fold) {
    for (const r of rows) { r.accts = new Set(r.qty > 0 ? [isa] : []); r.qtyAll = r.qty; }
    for (const h of holdings) { const i = codeCls.get(h.pdno); if (i != null && rows[i].code !== h.pdno) addTo(rows[i], h, isa); }
    for (const a of xv.X) for (const h of a.bal.holdings) {
      const i = codeCls.get(h.pdno);
      if (i != null) addTo(rows[i], h, a.name);
      else { const x = xo.get(h.pdno) ?? { name: h.prdt_name, code: h.pdno, price: h.prpr, qty: 0, extra: 0, xPchs: 0, accts: new Set() }; x.qty += Number(h.hldg_qty); x.extra += Number(h.evlu_amt); x.xPchs += Number(h.pchs_amt); x.accts.add(a.name); xo.set(h.pdno, x); }
    }
  }
  const others = holdings.filter(h => !used.has(h.pdno)); // held but not in the portfolio: target 0 (rebalancing proposes selling it; nothing sells without the button)
  for (const h of others) {
    const r = { name: h.prdt_name, code: h.pdno, target: 0, blank: false, filled: false, price: Number(h.prpr), qty: Number(h.hldg_qty), pnl: Number(h.evlu_pfls_rt) / 100, hold: claim(h.pdno, h.prdt_name) };
    const x = xo.get(h.pdno); // the same code also held in an extra account: one row
    if (fold) Object.assign(r, { accts: new Set([isa, ...(x?.accts ?? [])]), qtyAll: r.qty + (x?.qty ?? 0), ...(x && { extra: x.extra, xPchs: x.xPchs }) });
    xo.delete(h.pdno); rows.push(r);
  }
  if (others.length) notes.push(`포트폴리오에 없는 보유(목표 0%): ${others.map(h => h.prdt_name).join(', ')}`);
  // held only in extra accounts and in no class: target 0, shown, never ordered (the ISA does not hold it). Written to the holdings table only while the table stays below BIG_BOARD rows (subrequest budget), the rest only counts in the totals
  const known = x => holdBy.has(x.code) || holdByName.has(norm(x.name)); // rows that already have a hold row are written first, so the written set does not flip (create + archive churn) as balances shift
  const xrows = [...xo.values()].sort((a, b) => (known(b) - known(a)) || b.extra - a.extra), room = Math.max(0, BIG_BOARD - 1 - rows.length); // BIG_BOARD - 1: keeps the 5-minute refresh within 1 subrequest of its measured worst (34 vs 33) even with the KV read
  for (const [i, x] of xrows.entries()) { const write = i < room; rows.push({ name: x.name, code: x.code, target: 0, blank: false, filled: false, price: x.price, qty: 0, qtyAll: x.qty, extra: x.extra, xPchs: x.xPchs, accts: x.accts, xonly: true, noWrite: !write, hold: write ? claim(x.code, x.name) : null }); }
  if (xrows.length) notes.push(`다른 계좌 보유 중 포트폴리오에 없는 종목(목표 0%, 주문 안 함): ${xrows.map(x => `${x.name}(${[...x.accts].join('·')})`).join(', ')}${xrows.length > room ? ` / ${xrows.length - room}종목은 표에 올리지 않음` : ''}`);
  for (const r of rows) if (r.extra != null) { // combined return of everything counted in the row: (eval - cost) / cost
    const h = byCode.get(r.code), eval0 = h ? Number(h.evlu_amt) : 0, cost = (h ? Number(h.pchs_amt) : 0) + r.xPchs;
    r.pnl = cost > 0 ? (eval0 + r.extra - cost) / cost : null;
  }
  // a code-less portfolio row that matches no holding would leave its holding looking like "not in the portfolio" (target 0 -> sell proposal): order paths refuse
  const bad = rows.filter(r => r.pf && r.code && (!CODE_RE.test(r.code) || r.price == null)).map(r => r.name || r.code); // not held and no quote / malformed code: the plan would be wrong
  const targetErr = pf.has_more ? '포트폴리오 100행 초과' : pages.length > MAX_ROWS ? `포트폴리오 ${pages.length}종목 초과 (최대 ${MAX_ROWS})` : blanks.length ? `목표 비중 비어 있음: ${blanks.join(', ')}` : badRange.length ? `목표 비중 범위 오류 (0~1): ${badRange.join(', ')}` : Math.abs(tsum - 1) > 0.001 ? `목표 비중 합계 ${(tsum * 100).toFixed(1)}% (100% 아님)`
    : unresolved.length ? `종목코드 없음 (보유 종목명과 불일치): ${unresolved.join(', ')}` : bad.length ? `종목코드 형식 오류 또는 시세 실패: ${bad.join(', ')}` : dupCls.size ? `종목코드가 여러 자산군에 들어 있음: ${[...dupCls].join(', ')}` : xv.err;
  if (pages.length > MAX_ROWS) notes.push(`포트폴리오 ${pages.length}종목 초과 (최대 ${MAX_ROWS}): 주문 불가`);
  const partial = !!(pf.has_more || ds.has_more); // more than 100 rows: never create/archive on a partial view
  if (partial) notes.push('Notion 100행 초과: 보유 종목 행 생성/정리(보관) 건너뜀');
  const stale = partial || targetErr ? [] : holds.filter(h => !claimed.has(h.id)); // a bad portfolio never archives anything

  const c = compute({ rows, cash, budget, keep, tolPp, cashExtra: xv.cash });
  rows.forEach((r, i) => { if (c.dups[i]) notes.push(`${r.name}: 종목코드 ${r.code} 중복, 건너뜀`); });
  if (c.truncated) notes.push('매수 계산이 반복 한도에서 중단됨 (예산이 매우 큼)');
  // extra accounts: cash/purchase here stay the ISA's (orders spend only that); cashAll/purchaseAll are the combined figures shown on the summary and Overview
  const accts = cfg.accts.length ? [{ name: isa, total: holdings.reduce((t, h) => t + Number(h.prpr) * Number(h.hldg_qty), 0) + cash, cash }, ...cfg.accts.map(a => { const x = xv.X.find(y => y.name === a.name); return x ? { name: a.name, total: x.total, cash: x.bal.cash, at: x.at, stale: x.stale } : { name: a.name, none: true, nokey: xv.nokey.has(a.name) }; })] : [];
  const acctCol = cfg.accts.length > 0 && ds.results.some(p => '계좌' in p.properties); // the 계좌 column of the holdings table exists (seen on an existing row)
  if (cfg.accts.length && ds.results.length && !acctCol) notes.push("보유 종목 표에 '계좌' 칸 없음: 계좌 표시 생략");
  return { quote: code => quotes.get(code) ?? kisQuote(env, token, code), notes, token, cash, purchase, cashAll: cash + xv.cash, purchaseAll: purchase + xv.purchase, rows, c, budget, keep, keepMissing, tolPp, targetErr, stale, partial, accts, acctCol, cfgNote: cfg.error ? cfg.error + ': 추가 계좌 제외' : null, xv };
}

const run = async (env, tok, extra, sum, noRowOps) => writePlan(env, await loadPlan(env, tok, undefined, sum), extra, noRowOps, noRowOps);

const unchanged = (cur, props) => Object.entries(props).every(([k, v]) => 'rich_text' in v ? txt(cur?.[k]?.rich_text) === (v.rich_text[0]?.text.content ?? '') : ('number' in v ? cur?.[k]?.number ?? null : cur?.[k]?.select?.name ?? null) === ('number' in v ? v.number : v.select?.name ?? null));
// Writes a loadPlan() result to Notion (holdings table, summary, dashboard; the daily snapshot is its own alarm run). extra = notes appended to 메시지.
// noRowOps: the post-execute refresh does no creates/archives/write-backs (subrequest budget); cron, [지금 갱신] and the preview refreshes do.
// noX: rows held only in extra accounts are not written (post-execute refresh and previews: budget; the next cron does it).
async function writePlan(env, L, extra = [], noRowOps = false, noX = false) {
  const { cash, purchase, rows, c, budget } = L, notes = [...L.notes, ...extra], cashA = L.cashAll, purchaseA = L.purchaseAll;
  const spent = c.rows.reduce((a, r) => a + r.buyAmt, 0), perfP = env.KIS_CACHE.get('perf').catch(() => null); // read alongside the row writes

  let ops = 0, deferred = 0; // creates/archives/portfolio write-backs are capped per run (MAX_ROWOPS); hold PATCHes are not
  const can = () => noRowOps ? false : ops < MAX_ROWOPS ? (ops++, true) : (deferred++, false);
  for (let i = 0; i < rows.length; i++) {
    if (c.dups[i]) continue; // a repeated code shares the first row's hold row: never write its nulls over it
    if (rows[i].noWrite || (rows[i].xonly && noX)) continue;
    const r = rows[i], o = c.rows[i], h = r.hold, props = {
      '현재 비중': num(o.weight), '차이(%p)': num(o.diffPp), '현재가': num(r.price), '보유 수량': num(r.price == null ? null : r.qtyAll ?? r.qty),
      '평가액': num(o.eval), '수익률': num(r.pnl), '매수 주수': num(o.buyQty), '매수 금액': num(o.buyAmt),
      '상태': { select: o.status ? { name: o.status } : null }, '목표 비중': num(r.blank ? null : r.target),
      ...(L.acctCol && { '계좌': rt([...r.accts].join(', ')) }),
    }, ident = { '종목명': { title: r.name ? [{ text: { content: r.name.slice(0, 1900) } }] : [] }, '종목코드': rt(r.code) };
    if (r.filled && r.pf && can()) await notion(env, 'PATCH', `/pages/${r.pf}`, { properties: { '종목코드': ident['종목코드'] } }); // code found by name goes back to the portfolio row
    if (!h) { if (r.code && r.price != null && !L.partial && can()) await upsert(env, HOLD_DS, [], { ...props, ...ident }); continue; }
    const dirty = h.name !== r.name || h.code !== r.code; // upsert() with no existing row = create
    if (!dirty && unchanged(h.cur, props)) continue; // the holdings query in loadPlan already holds the stored values
    await notion(env, 'PATCH', `/pages/${h.id}`, { properties: dirty ? { ...props, ...ident } : props });
  }
  for (const h of L.stale) if (can()) await notion(env, 'PATCH', `/pages/${h.id}`, { archived: true }); // removed from the portfolio and sold out (recoverable in Notion)
  if (deferred) notes.push(`행 생성/정리 ${deferred}건은 다음 갱신에 (한 번에 ${MAX_ROWOPS}건까지)`);
  try { // verdict changed to 리밸런싱 필요 -> comment (KV 'verdict' = "<verdict>|<last notified KST day>"; written only on change)
    const [last, nd] = String(await env.KIS_CACHE.get('verdict') ?? '').split('|');
    if (last !== c.verdict) {
      const today = kstDate(), fire = c.verdict === '리밸런싱 필요' && nd !== today;
      await env.KIS_CACHE.put('verdict', `${c.verdict}|${fire ? today : nd || ''}`); // BEFORE the comment: a failed write means no comment, never one every 5 min
      const n = fire ? await postComment(env, '리밸런싱 필요 — 목표 비중에서 벗어났어요') : null; if (n) notes.push(n);
    }
  } catch {}
  // 매수 후 잔액 = the ISA's cash after its own spend (only the ISA buys); 예수금 and 투자금액 are combined
  await notion(env, 'PATCH', `/pages/${SUMMARY_PAGE}`, { properties: {
    '총자산': num(c.total), '주식 평가액': num(c.stockEval), '예수금': num(cashA), '판정': { select: { name: c.verdict } },
    '투자금액': num(purchaseA), '수익률': num(purchaseA > 0 ? c.stockEval / purchaseA - 1 : null),
    '매수 후 잔액': num(cash + budget - spent), '갱신 시각': { date: { start: new Date().toISOString() } }, '메시지': rt(notes.join(' / ')),
  } });
  let perf = null; // written by the last snapshot; no extra Notion queries per refresh
  try { perf = JSON.parse(await perfP); } catch {}
  try { // cosmetic: a failure here must not fail the refresh
    await notion(env, 'PATCH', `/blocks/${DASH_BLOCK}`, { callout: { rich_text:
      dashText({ stockEval: c.stockEval, purchase: purchaseA, cash: cashA, total: c.total, verdict: c.verdict, now: new Date(), perf, accounts: L.accts, note: L.cfgNote }) } });
  } catch (e) { notes.push(`대시보드 갱신 실패: ${String(e.message).slice(0, 80)}`); }
  return { verdict: c.verdict, total: c.total, stockEval: c.stockEval, cash, budget, spent, notes: notes.length };
}

const getNum = (pg, k) => { const v = pg?.properties[k]?.number; return v == null ? null : v; };

// KIS index TRs (verified live): FHPUP02120000 domestic daily index (market U; 0001 KOSPI, 1001 KOSDAQ),
// FHKST03030100 overseas daily index chart (market N; SPX, COMP). Both newest-first in output2.
async function indexLevel(env, token, kind, code, today) {
  const ymd = d8(today);
  const from = d8(new Date(Date.parse(today) - 14 * 86400e3).toISOString().slice(0, 10));
  const { j } = kind === 'kr'
    ? await kisGet(env, token, '/uapi/domestic-stock/v1/quotations/inquire-index-daily-price', 'FHPUP02120000',
      { FID_PERIOD_DIV_CODE: 'D', FID_COND_MRKT_DIV_CODE: 'U', FID_INPUT_ISCD: code, FID_INPUT_DATE_1: ymd })
    : await kisGet(env, token, '/uapi/overseas-price/v1/quotations/inquire-daily-chartprice', 'FHKST03030100',
      { FID_COND_MRKT_DIV_CODE: 'N', FID_INPUT_ISCD: code, FID_INPUT_DATE_1: from, FID_INPUT_DATE_2: ymd, FID_PERIOD_DIV_CODE: 'D' });
  const row = j.output2?.[0], level = Number(row?.[kind === 'kr' ? 'bstp_nmix_prpr' : 'ovrs_nmix_prpr']);
  if (!(level > 0)) throw new Error(`index ${code} invalid`);
  return { date: row.stck_bsop_date, level };
}

// Realized P/L (net of fees/taxes) from the day after the previous row through today: TTTC8708R (verified live on this account).
async function realizedSince(env, token, fromYmd, toYmd) {
  const { j, cont } = await kisGet(env, token, '/uapi/domestic-stock/v1/trading/inquire-period-profit', 'TTTC8708R', {
    CANO: env.CANO, ACNT_PRDT_CD: env.ACNT_PRDT_CD, INQR_STRT_DT: fromYmd, INQR_END_DT: toYmd, SORT_DVSN: '00', INQR_DVSN: '00',
    CBLC_DVSN: '00', PDNO: '', CTX_AREA_FK100: '', CTX_AREA_NK100: '' });
  if (cont === 'F' || cont === 'M') throw new Error('more pages'); // shortcut: >1 page would need paging; falls back to the old estimate
  const v = Number(j.output2?.tot_rlzt_pfls);
  if (j.output2?.tot_rlzt_pfls == null || !Number.isFinite(v)) throw new Error('invalid realized');
  return v;
}

// existing = all rows already matching this key: update the first, archive duplicates
async function upsert(env, ds, existing, props) {
  for (const x of existing.slice(1)) await notion(env, 'PATCH', `/pages/${x.id}`, { archived: true });
  if (existing[0]) return notion(env, 'PATCH', `/pages/${existing[0].id}`, { properties: props });
  return notion(env, 'POST', '/pages', { parent: { type: 'data_source_id', data_source_id: ds }, properties: props });
}

// Alarm invocation of the daily snapshot: refetches the balance itself (same stockEval/total formula as compute()), then snapshot(). Never throws;
// warnings / failure are appended to the summary page's 메시지 (where the cron-time snapshot used to put them).
async function snapshotRun(env) {
  let extra = '';
  try {
    const token = { v: await kisToken(env) }, bal = await kisBalance(env, token);
    const stockEval = bal.holdings.reduce((a, h) => a + Number(h.prpr) * Number(h.hldg_qty), 0), cfg = acctCfg(env);
    const ext = cfg.accts.length || cfg.error ? await snapExtras(env, cfg) : null; // extra accounts: one KV read
    if (ext?.skip) extra = ext.skip;
    else {
      const S = ext ? { stockEval: stockEval + ext.stockEval, purchase: bal.purchase + ext.purchase, cash: bal.cash + ext.cash } : { stockEval, purchase: bal.purchase, cash: bal.cash };
      const r = await snapshot(env, token, { total: S.stockEval + S.cash, ...S }, ext);
      if (r.warns.length) extra = '스냅샷 경고: ' + r.warns.join(', ');
    }
  } catch (e) { extra = '스냅샷 실패: ' + errMsg(e, 150); }
  if (extra) await appendMsg(env, extra);
}
// Extra accounts for the snapshot: their last stored balances (stale ones are used with a warning, never as zero). skip = no day is written (the store could not be read: the account list would be wrong).
// An account never fetched is left out (비고 note) and counts as inflow once it has a balance. A bad ACCOUNTS secret = no extras (+ note): accounts the previous day included then leave as a flow (see snapshot()).
async function snapExtras(env, cfg) {
  const out = { items: [], warns: [], notes: [], stockEval: 0, purchase: 0, cash: 0 }; // warns go to 비고 and 메시지; notes to 비고 only (a 메시지 append costs 2 subrequests, so no every-day messages)
  if (!cfg.accts.length) { out.notes.push(cfg.error + ': 추가 계좌 제외'); return out; }
  const v = extrasView(cfg, await readAcct(env), Date.now());
  if (v.fail) return { skip: `스냅샷 건너뜀: 추가 계좌 잔고를 읽지 못함 (KV: ${v.fail})` };
  if (v.missing.length) out.notes.push(`계좌 ${v.missing.join(', ')} 잔고 미조회: 합산 없이 기록 (첫 잔고는 순유입으로 처리)`);
  for (const x of v.X) {
    const ev = x.total - x.bal.cash;
    out.items.push({ name: x.name, p: x.bal.purchase, c: x.bal.cash, t: x.total, type: x.type, at: x.at, real: x.real, realErr: x.realErr }); out.stockEval += ev; out.purchase += x.bal.purchase; out.cash += x.bal.cash;
    if (x.stale) out.warns.push(`계좌 ${x.name} 조회 실패 ${hhmm(x.at)} 기준 값 사용`);
  }
  return out;
}
// Appends one line to the summary page's 메시지 (best effort, never throws).
async function appendMsg(env, extra) {
  try {
    const cur = txt((await notion(env, 'GET', `/pages/${SUMMARY_PAGE}`)).properties['메시지']?.rich_text);
    await notion(env, 'PATCH', `/pages/${SUMMARY_PAGE}`, { properties: { '메시지': rt([cur, extra].filter(Boolean).join(' / ')) } });
  } catch {}
}
// Asks the guard for a snapshot alarm in ~3s (its own invocation / subrequest budget). A failed reservation shows up in 메시지.
const armSnap = env => guardCall(env, '/arm', '', '&ms=3000&kind=snap').catch(e => appendMsg(env, `스냅샷 예약 실패: ${errMsg(e, 60)}`));

async function snapshot(env, token, { total, stockEval, purchase, cash }, ext = null) {
  const today = kstDate(), warns = [];
  const bikoOnly = ext ? [...ext.notes] : [];
  if (ext) warns.push(...ext.warns);
  const kospi = await indexLevel(env, token, 'kr', '0001', today);
  if (kospi.date !== d8(today)) return { skipped: 'holiday', warns }; // KOSPI did not trade today
  const lv = { '코스피': kospi.level };
  try { lv['코스닥'] = (await indexLevel(env, token, 'kr', '1001', today)).level; } catch (e) { lv['코스닥'] = null; warns.push(`코스닥 지수 실패(${em(e)})`); }
  // KRW ETFs replace the USD index levels (stored in 'S&P500 ETF' / '나스닥 ETF')
  for (const [name, code] of [['S&P500', '379800'], ['나스닥', '379810']]) {
    try { lv[name] = (await kisQuote(env, token, code)).price; } catch (e) { lv[name] = null; warns.push(`${name} ETF 시세 실패(${em(e)})`); }
  }
  const ETF_COL = { 'S&P500': 'S&P500 ETF', '나스닥': '나스닥 ETF' };
  const q = (body, n = 1) => notion(env, 'POST', `/data_sources/${DAILY_DS}/query`, { page_size: n, ...body });
  const etfFirst = (col) => q({ filter: { property: col, number: { is_not_empty: true } }, sorts: [{ property: '일자', direction: 'ascending' }] })
    .catch(e => { warns.push(`${col} 기준일 조회 실패(${em(e)}), 오늘을 기준으로`); return { results: [] }; });
  const pm = shiftMonth(today.slice(0, 7), -1), soft = (p, what) => p.catch(e => { warns.push(`${what} 조회 실패(${em(e)})`); return null; }); // monthly inputs: a failure only skips the monthly rows
  const [prevQ, firstQ, todayQ, spQ, ndQ, rangeQ, monthQ] = await Promise.all([
    q({ filter: { property: '일자', date: { before: today } }, sorts: [{ property: '일자', direction: 'descending' }] }),
    q({ sorts: [{ property: '일자', direction: 'ascending' }] }),
    q({ filter: { property: '일자', date: { equals: today } } }, 10),
    etfFirst(ETF_COL['S&P500']), etfFirst(ETF_COL['나스닥']),
    // daily rows from the 1st of two months back: the previous month's 투자 손익 needs the close before it
    soft(q({ filter: { property: '일자', date: { on_or_after: shiftMonth(pm, -1) + '-01' } }, sorts: [{ property: '일자', direction: 'ascending' }] }, 100), '월별용 일별 기록'),
    soft(notion(env, 'POST', `/data_sources/${MONTH_DS}/query`, { page_size: 20, filter: { property: '월', date: { on_or_after: pm + '-01' } } }), '월별 기록'),
  ]);
  const pv = prevQ.results[0], first = firstQ.results[0];
  const ymd = d8(today), ymdOf = (pg) => d8((pg.properties['일자'].date?.start || '').slice(0, 10));
  let realized = null; // window since prev row: only for the flow estimate
  if (pv) {
    try { realized = await realizedSince(env, token, dayAfter((pv.properties['일자'].date?.start || '').slice(0, 10)), ymd); }
    catch (e) { warns.push(`실현손익 조회 실패(${em(e)}), 순유입은 단순 추정`); }
  }
  let pcum = { realizedCum: null, totalPnl: null };
  try { // new columns: a failure here must not fail the snapshot. Cumulative = whole period from the first row in one call (no drift)
    let whole = 0;
    if (pv) try { whole = await realizedSince(env, token, ymdOf(first), ymd); } catch (e) { whole = null; warns.push(`실현손익 누계 조회 실패(${em(e)}), 이전 값 유지`); }
    pcum = profitCum({ realizedCum: whole, prevRealizedCum: pv ? getNum(pv, '실현손익 누계') : null, pnl: stockEval - purchase });
  } catch (e) { warns.push(`누적 손익 계산 실패(${em(e)})`); }
  let monthEnd = false;
  try {
    const me = (await holiday(env, token, ymd)).me;
    monthEnd = me === 'T'; if (me === 'U') warns.push('월말 여부 확인 불가, 아님으로 기록');
  } catch (e) { warns.push(`월말 확인 실패(${em(e)}), 아님으로 기록`); }
  // extra accounts: KV flows.a = {day: {name: [purchase, cash, total]}} (the last few snapshot days) tells which accounts the previous row included. An account new since then (or gone since then)
  // is a flow of its whole balance, not a return: flowAdj adds its unrealized P/L on top of the purchase+cash change already in the combined figures.
  let flowAdj = 0;
  // The same read serves the XIRR step below (xirrToday gets it as h). With extra accounts configured an unreadable store means no snapshot (a wrong account list would distort the return); without them it is treated as empty, as before.
  let h0 = null; try { h0 = JSON.parse(await env.KIS_CACHE.get('flows')); } catch (e) { if (ext && !(e instanceof SyntaxError)) throw e; }
  const pvDay = pv ? (pv.properties['일자'].date?.start || '').slice(0, 10) : null, was = pvDay && h0?.a && Object.hasOwn(h0.a, pvDay) ? h0.a[pvDay] : null, aToday = dict((ext?.items ?? []).map(i => [i.name, [i.p, i.c, i.t]])), gone = [];
  if (pv && !was && /합산 계좌/.test(txt(pv.properties['비고']?.rich_text))) warns.push('이전 기록의 계좌 구성 확인 불가(KV flows.a 없음): 순유입이 부정확할 수 있음');
  for (const [n, [p0, c0, t0]] of Object.entries(aToday)) if (!was || !Object.hasOwn(was, n)) flowAdj += t0 - p0 - c0; // new account
  for (const [n, [p0, c0, t0]] of Object.entries(was || {})) if (!Object.hasOwn(aToday, n)) { flowAdj -= t0 - p0 - c0; gone.push(n); } // removed account: unset / [] / invalid ACCOUNTS all end here
  if (gone.length) bikoOnly.push(`계좌 ${gone.join(', ')} 제외됨: 잔고 전체를 순유입으로 처리`);
  // 연금저축 realized P/L (fetched by the extras cron with the balance read here): subtracted for accounts the previous row already included, only when it is the same run as the balance (real.at = at) and covers
  // exactly the window day-after-prev .. today. Anything else (IRP, no value, failed fetch, mismatch, ISA realized unavailable) = today's estimate for that account, said in 비고 (a 메시지 line would cost 2 subrequests).
  const applied = new Set(), noted = new Set(); let xReal = 0; // noted: accounts that already have their own 'realized P/L failed' line
  if (pv && realized != null) for (const i of ext?.items ?? []) {
    if (i.type !== 'pension' || !was || !Object.hasOwn(was, i.name)) continue;
    const r = i.real;
    if (r && r.at === i.at && r.from === dayAfter(pvDay) && r.to === ymd && Number.isFinite(r.v)) { xReal += r.v; applied.add(i.name); }
    else { noted.add(i.name); bikoOnly.push(`계좌 ${i.name} 실현손익 ${i.realErr ? `조회 실패(${i.realErr})` : '값 없음 또는 기간·시점 불일치'}: 순유입은 단순 추정`); }
  }
  const unapplied = (ext?.items ?? []).filter(i => !applied.has(i.name) && !noted.has(i.name));
  if (unapplied.length) bikoOnly.push(`합산 계좌 ${unapplied.map(i => i.name).join(', ')}: 실현손익 미반영(순유입=매입금액+예수금 증감)`);
  const aStore = ext || h0?.a ? aToday : undefined; // flows.a is written only once extra accounts were ever involved: without them flows stays as it was
  const m = snapshotMath({ total, stockEval, purchase, cash, realized: realized == null ? null : realized + xReal, flowAdj, prev: pv && {
    total: getNum(pv, '총자산'), purchase: getNum(pv, '매입금액'), cash: getNum(pv, '예수금'), cum: getNum(pv, '누적 수익률') } });
  // index baseline = first recorded row's level; if today's row is itself the first, baseline is today (cum 0)
  const exToday = todayQ.results[0]; // rerun: a failed fetch keeps the value already stored today
  for (const [name, col] of [['코스닥', '코스닥'], ['S&P500', 'S&P500 ETF'], ['나스닥', '나스닥 ETF']]) if (lv[name] == null) lv[name] = getNum(exToday, col);
  const base = first && !todayQ.results.some(r => r.id === first.id) ? first : null;
  const etfBase = { 'S&P500': spQ.results[0], '나스닥': ndQ.results[0] }; // earliest row where that ETF column is filled
  const cumOf = (name) => {
    const col = ETF_COL[name];
    if (!col) return indexCum(lv[name], base ? getNum(base, name) : lv[name]);
    const b = etfBase[name] && !todayQ.results.some(r => r.id === etfBase[name].id) ? etfBase[name] : null;
    return indexCum(lv[name], b ? getNum(b, col) : lv[name]);
  };
  let prin = null;
  try { prin = principal({ prev: pv ? getNum(pv, '원금') : null, flow: m.flow, total }); } catch (e) { warns.push(`원금 계산 실패(${em(e)})`); }
  let pf = null; // risk columns: a failure here only leaves them out of the row
  try {
    pf = perfCols({ prev: pv && { cum: getNum(pv, '누적 수익률'), peak: getNum(pv, '고점 지수'), mdd: getNum(pv, '최대 낙폭'), n: getNum(pv, '관측수'), sum: getNum(pv, '수익률 합'), sumsq: getNum(pv, '수익률 제곱합'),
      dd: getNum(pv, '낙폭'), date: (pv.properties['일자'].date?.start || '').slice(0, 10) || null, mddDate: pv.properties['최대 낙폭일']?.date?.start?.slice(0, 10) ?? null },
      cum: m.cum, daily: pv ? m.daily : null, today });
  } catch (e) { warns.push(`낙폭/변동성 계산 실패(${em(e)})`); }
  const props = {
    ...(pf && { '고점 지수': num(pf.peak), '낙폭': num(pf.dd), '최대 낙폭': num(pf.mdd), '최대 낙폭일': { date: pf.mddDate ? { start: pf.mddDate } : null }, '변동성': num(pf.vol), '관측수': num(pf.n), '수익률 합': num(pf.sum), '수익률 제곱합': num(pf.sumsq) }),
    '기록': { title: [{ text: { content: today } }] }, '일자': { date: { start: today } },
    '총자산': num(total), '주식 평가액': num(stockEval), '매입금액': num(purchase), '예수금': num(cash),
    '평가손익': num(m.pnl), '손익률': num(m.pnlRate), '순유입': num(m.flow), '일간 수익률': num(m.daily), '누적 수익률': num(m.cum),
    '코스피': num(lv['코스피']), '코스닥': num(lv['코스닥']), 'S&P500 ETF': num(lv['S&P500']), '나스닥 ETF': num(lv['나스닥']),
    '실현손익 누계': num(pcum.realizedCum), '누적 손익': num(pcum.totalPnl), '월말': { checkbox: monthEnd }, '원금': num(prin),
    '비고': rt([!pv ? '첫 기록' : m.fallback ? '순유입=매입금액+예수금 증감(실현손익 미반영)' : '순유입=매입금액+예수금 증감-실현손익', ...warns, ...bikoOnly].join(' / ')),
  };
  await upsert(env, DAILY_DS, todayQ.results, props);
  const cmpQ = await notion(env, 'POST', `/data_sources/${CMP_DS}/query`, { page_size: 20, filter: { property: '일자', date: { equals: today } } });
  const cmp = [['내 포트폴리오', m.cum], ['코스피', cumOf('코스피')], ['코스닥', cumOf('코스닥')], ['S&P500', cumOf('S&P500')], ['나스닥', cumOf('나스닥')]];
  for (const [who, cum] of cmp) {
    const ex = cmpQ.results.filter(p => p.properties['대상']?.select?.name === who);
    await upsert(env, CMP_DS, ex, { '항목': { title: [{ text: { content: `${today} ${who}` } }] }, '일자': { date: { start: today } },
      '대상': { select: { name: who } }, '누적 수익률': num(cum), '월말': { checkbox: monthEnd } });
  }
  try { // asset-vs-principal chart source: 2 rows per day
    const astQ = await notion(env, 'POST', `/data_sources/${ASSET_DS}/query`, { page_size: 20, filter: { property: '일자', date: { equals: today } } });
    for (const [kind, amt] of [['총자산', total], ['원금', prin]]) {
      await upsert(env, ASSET_DS, astQ.results.filter(p => p.properties['구분']?.select?.name === kind), { '항목': { title: [{ text: { content: `${today} ${kind}` } }] },
        '일자': { date: { start: today } }, '구분': { select: { name: kind } }, '금액': num(amt), '월말': { checkbox: monthEnd } });
    }
  } catch (e) { warns.push(`자산 기록 실패(${em(e)})`); }
  const firstDate = first ? (first.properties['일자'].date?.start || today).slice(0, 10) : today;
  let xr = null; // money-weighted annual rate; any failure leaves it null (line omitted)
  try { xr = await xirrToday(env, { first, firstDate, today, total, flow: pv ? m.flow : null, q, prevDate: pv ? (pv.properties['일자'].date?.start || '').slice(0, 10) : null, warns, h: h0, ...(aStore && { a: aStore }) }); }
  catch (e) {
    warns.push(`XIRR 계산 실패(${em(e)})`);
    if (aStore) try { await env.KIS_CACHE.put('flows', JSON.stringify({ ...h0, a: keepDays({ ...h0?.a, [today]: aStore }) })); } catch {} // the account list of this day must survive a failed XIRR step
  }
  try { await env.KIS_CACHE.put('perf', JSON.stringify({ cum: m.cum, firstDate, lastDate: today, xirr: xr, ...(pf && { mdd: pf.mdd, mddDate: pf.mddDate, vol: pf.vol, n: pf.n }) })); }
  catch (e) { warns.push(`연평균 저장 실패(${em(e)})`); }
  try { // monthly rows: current month always, previous month only while its stored rows are missing or not 확정
    if (!rangeQ || !monthQ) throw new Error('입력 조회 실패');
    if (rangeQ.has_more) throw new Error('일별 기록 100행 초과, 월별 건너뜀'); // truncated rows would give wrong monthly values
    const rows = rangeQ.results.map(p => ({ date: (p.properties['일자'].date?.start || '').slice(0, 10), daily: getNum(p, '일간 수익률'), flow: getNum(p, '순유입'), total: getNum(p, '총자산'), monthEnd: p.properties['월말']?.checkbox === true }))
      .filter(r => r.date && r.date !== today);
    rows.push({ date: today, daily: m.daily, flow: m.flow, total, monthEnd });
    const kinds = ['월간 TWR', '순납입액', '투자 손익'], cur = today.slice(0, 7);
    const stored = (mo, k) => monthQ.results.filter(p => (p.properties['월'].date?.start || '').slice(0, 7) === mo && p.properties['구분']?.select?.name === k);
    for (const r of monthlyRows({ rows, firstDate, months: [pm, cur] })) {
      if (r.month !== cur && kinds.every(k => stored(r.month, k).length && stored(r.month, k).every(p => p.properties['상태']?.select?.name === '확정'))) continue;
      const val = { '월간 TWR': r.twr, '순납입액': r.contrib, '투자 손익': r.pnl };
      for (const k of kinds) await upsert(env, MONTH_DS, stored(r.month, k), { '항목': { title: [{ text: { content: `${r.month} ${k}` } }] }, '월': { date: { start: r.month + '-01' } },
        '구분': { select: { name: k } }, '수익률': num(k === '월간 TWR' ? val[k] : null), '금액': num(k === '월간 TWR' ? null : val[k]), '상태': { select: { name: r.status } }, '비고': rt(r.note) });
    }
  } catch (e) { warns.push(`월별 기록 실패(${em(e)})`); }
  return { warns };
}

// XIRR cash-flow history lives in KV 'flows' = {d0, t0, f: {date: net inflow}} (one get + one put per snapshot, nothing on refresh;
// the result goes into KV 'perf'). Missing/stale (d0 != first row date) -> rebuilt once from the daily DB, up to FLOW_PAGES x 100 rows.
const FLOW_PAGES = 10;
const keepDays = a => Object.fromEntries(Object.entries(a).sort(([x], [y]) => (x < y ? -1 : 1)).slice(-5)); // flows.a: the last 5 snapshot days
async function xirrToday(env, { first, firstDate, today, total, flow, q, prevDate, warns, h: h0, a }) { // h0/a: extra accounts: the flows state already read, and today's account list to store in it
  let h = h0 ?? null;
  if (h0 === undefined) try { h = JSON.parse(await env.KIS_CACHE.get('flows')); } catch {}
  const prevA = h?.a;
  // h.last = latest day written: a day whose snapshot died before this step leaves h.last behind the previous DB row -> rebuild
  if (!h || h.d0 !== firstDate || !h.f || typeof h.f !== 'object' || (h.last !== today && h.last !== prevDate)) {
    h = { d0: firstDate, t0: first ? getNum(first, '총자산') : total, f: {} };
    if (first) for (let cur, i = 0; ; i++) { // today's own row (rerun) is overwritten below
      if (i >= FLOW_PAGES) throw new Error(`기록 ${FLOW_PAGES * 100}행 초과`);
      const r = await q({ sorts: [{ property: '일자', direction: 'ascending' }], ...(cur && { start_cursor: cur }) }, 100);
      for (const p of r.results) { const d = (p.properties['일자'].date?.start || '').slice(0, 10); if (d > firstDate) h.f[d] = getNum(p, '순유입'); }
      if (!r.has_more) break;
      if (!(cur = r.next_cursor)) throw new Error('다음 페이지 없음');
    }
  }
  if (today > firstDate) h.f[today] = flow;
  h.last = today;
  if (a) h.a = keepDays({ ...prevA, [today]: a });
  const x = flowXirr(h, { date: today, total });
  try { await env.KIS_CACHE.put('flows', JSON.stringify(h)); } catch (e) { warns.push(`XIRR 기록 저장 실패(${em(e)})`); }
  return x;
}

// ---- buy order (two buttons share one preview: 계산가 = limit, 시장가 = market). Callout = the on-screen preview/result box. ----

const PRICE_HDR = '계산가=지정가(+1호가) / 시장가=예상 금액 ≈', BTN = '[계산가 주문]/[시장가 주문]';
export function previewSegs({ now, items, cash, open = [], notes = [] }) {
  const total = orderTotal(items);
  return [
    seg(`주문 미리보기 · ${hhmm(now)} · 5분 유효 · ${PRICE_HDR}`),
    ...open.map(o => seg(`\n진행 중 매수 ${o.name} (${o.code})  ${o.rem}주`)),
    ...items.map(i => seg(`\n${i.name} (${i.code})  ${i.qty}주  ${won(i.price)}  (${won(i.qty * i.price)})`)),
    ...notes.map(line),
    seg('\n'), seg(`합계 ${won(total)} → 남는 예수금 ${won(cash - total)}`, { bold: true }),
    seg(`\n${BTN} 중 하나를 5분 안에 누르면 주문됩니다 (시장가는 09:05~15:15).`),
  ];
}
const noteSegs = (now, tag, lines, pre = '주문 미리보기') => [seg(`${pre} · ${tag} · ${hhmm(now)}`), ...lines.map(line)]; // keeps the findable prefix

// Durable Object (SQLite): the only place that decides "this preview id may place an order". One instance, single-threaded;
// claim is one synchronous INSERT OR IGNORE, so two simultaneous executes can never both win.
export class OrderGuard {
  constructor(state, env) {
    this.sql = state.storage.sql; this.store = state.storage; this.env = env; this.busy = 0;
    this.sql.exec('CREATE TABLE IF NOT EXISTS used (id TEXT PRIMARY KEY, t INTEGER)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS track (id INTEGER PRIMARY KEY, v TEXT)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS snapwake (t INTEGER)'); // same for the daily snapshot: its own invocation, never merged into (or replacing) a fill-refresh want
    this.sql.exec('CREATE TABLE IF NOT EXISTS wake (t INTEGER)'); // wanted alarm times: the alarm always goes to the earliest, and re-arms for the rest after it ran
  }
  // Tracked orders of the day {date, orders[]}: every change is one synchronous read-modify-write inside this single-threaded object,
  // so concurrent execute/refresh calls can never lose an appended order or an unresolved marker.
  async track(path, b) {
    const row = this.sql.exec('SELECT v FROM track WHERE id = 1').toArray()[0];
    let tr = null; try { tr = row ? JSON.parse(row.v) : null; } catch {}
    const save = t => { if (t && t.orders.length) { this.sql.exec('INSERT OR REPLACE INTO track (id, v) VALUES (1, ?)', JSON.stringify(t)).toArray(); return t; } this.sql.exec('DELETE FROM track WHERE id = 1').toArray(); return null; };
    if (path === '/track/get') return Response.json({ tr });
    if (path === '/track/append' && Array.isArray(b.orders) && b.date) return Response.json({ tr: save({ date: b.date, orders: [...(tr?.date === b.date ? tr.orders : []), ...b.orders] }) });
    if (path === '/track/adopt' && Array.isArray(b.adopt)) { // unresolved (결과 불명) order found at KIS: give it its number
      if (tr?.date === b.date) { for (const a of b.adopt) { const o = tr.orders.find(x => x.uid === a.uid && x.unknown); if (o) { o.odno = String(a.odno); delete o.unknown; o.adopted = true; } } tr = save(tr); }
      return Response.json({ tr });
    }
    if (path === '/track/drop' && Array.isArray(b.uids)) { // unresolved orders confirmed NOT placed at KIS: drop the marker (unlocks execute)
      if (tr?.date === b.date) tr = save({ date: tr.date, orders: tr.orders.filter(o => !(o.unknown && b.uids.includes(o.uid))) });
      return Response.json({ tr });
    }
    if (path === '/track/prune' && Array.isArray(b.odnos)) { // drop finished orders only; orders appended meanwhile stay
      if (tr?.date === b.date) { const gone = new Set(b.odnos.map(normOdno)); tr = save({ date: tr.date, orders: tr.orders.filter(o => !(o.odno && gone.has(normOdno(o.odno)))) }); }
      return Response.json({ tr });
    }
    if (path === '/track/expire' && b.date) { if (tr && tr.date !== b.date) tr = save({ orders: [] }); return Response.json({ tr }); } // yesterday's tracking
    return new Response('bad request', { status: 400 });
  }
  async arm(ms, snap = false) { // wants an alarm in ms (cron ~1s, after an execute ~90s); several wants never replace each other: one run covers every due one
    if (snap) this.sql.exec('INSERT INTO snapwake (t) VALUES (?)', Date.now() + ms).toArray(); else this.sql.exec('INSERT INTO wake (t) VALUES (?)', Date.now() + ms).toArray();
    await this.rearm();
  }
  async rearm() {
    const ts = [this.sql.exec('SELECT MIN(t) AS t FROM wake').toArray()[0]?.t, this.sql.exec('SELECT MIN(t) AS t FROM snapwake').toArray()[0]?.t].filter(t => t != null);
    if (ts.length) try { await this.store.setAlarm(Math.min(...ts)); } catch {}
  }
  // alarm = its own invocation (own subrequest budget): refreshFill (fill lines, deferred buy stage). The env's guard is this object itself (no self-call through a stub);
  // a deferred buy stage is still placed exactly once through the usual busy/claim guard, even if a button refresh runs at the same time.
  async alarm() {
    if (!this.env) return;
    const now = Date.now(), due = now + 1000;
    // a snapshot want more than 10 min overdue or from an earlier KST day is dropped unrun (a late snapshot would record the wrong day's state)
    this.sql.exec('DELETE FROM snapwake WHERE t <= ?', Math.max(now - 600e3, Date.parse(kstDate(new Date(now)) + 'T00:00:00+09:00'))).toArray();
    const fill = this.sql.exec('SELECT MIN(t) AS t FROM wake').toArray()[0]?.t, snap = this.sql.exec('SELECT MIN(t) AS t FROM snapwake').toArray()[0]?.t;
    if (snap != null && snap <= due && !(fill != null && fill <= due)) { // snapshot want due and no fill want due: the snapshot gets this invocation to itself (own budget)
      this.sql.exec('DELETE FROM snapwake WHERE t <= ?', due).toArray(); // deleted BEFORE it runs: at most once per want; snapshotRun never throws, so no alarm retry loop
      try { await snapshotRun(this.env); } finally { await this.rearm(); }
      return;
    } // both due: the fill work runs first; the snapshot want stays and re-arms below
    this.sql.exec('DELETE FROM wake WHERE t <= ?', due).toArray(); // due wants are served by this run
    const self = { idFromName: () => 'order', get: () => ({ fetch: (u, i) => this.fetch(new Request(u, i)) }) };
    try { await refreshFill({ ...this.env, ORDER_GUARD: self }); } finally { await this.rearm(); } // later wants (e.g. the 90s one) still fire
  }
  // true only if this call inserted the id. Not rowsWritten: on the real DO it also counts index writes (2 per insert), so === 1 refused every claim.
  insertUsed(id, now) { return this.sql.exec('INSERT OR IGNORE INTO used (id, t) VALUES (?, ?) RETURNING id', id, now).toArray().length === 1; }
  async fetch(req) {
    const u = new URL(req.url), now = Date.now(), id = u.searchParams.get('id') || '', inflight = now - this.busy < 60e3;
    if (u.pathname.startsWith('/track/')) return this.track(u.pathname, await req.json().catch(() => ({})));
    if (u.pathname === '/busy') return Response.json({ busy: inflight });
    if (u.pathname === '/release') {
      this.busy = 0;
      const a = Number(u.searchParams.get('alarm')); if (a > 0) await this.arm(Math.min(Math.max(a, 500), 120e3)); // alarm=<ms>: after an execute, the fill re-check (~90s) or the next stage batch (~4s)
      return Response.json({ ok: true });
    }
    if (u.pathname === '/arm') { await this.arm(Math.min(Math.max(Number(u.searchParams.get('ms')) || 1000, 500), 120e3), u.searchParams.get('kind') === 'snap'); return Response.json({ ok: true }); }
    if (u.pathname === '/isused' && id) return Response.json({ used: this.sql.exec('SELECT 1 AS u FROM used WHERE id = ?', id).toArray().length > 0 }); // read only: has this key been taken
    if (u.pathname === '/mark' && id) { // exactly-once marker only (no busy lock): used by the in-request buy step, which already runs under the preview's claim
      return Response.json({ r: this.insertUsed(id, now) ? 'ok' : 'used' });
    }
    if (u.pathname === '/claim' && id) {
      if (inflight) return Response.json({ r: 'busy' });
      this.sql.exec('DELETE FROM used WHERE t < ?', now - 2 * 86400e3).toArray();
      if (!this.insertUsed(id, now)) return Response.json({ r: 'used' });
      this.busy = now; return Response.json({ r: 'ok' }); // in flight for up to 60s or until /release
    }
    return new Response('not found', { status: 404 });
  }
}
const guardStub = env => env.ORDER_GUARD.get(env.ORDER_GUARD.idFromName('order')); // throws if the binding is missing: no order
const guardPost = async (env, path, body) => (await guardStub(env).fetch(`https://guard${path}`, { method: 'POST', body: JSON.stringify(body) })).json();
const readTrack = async env => (await guardPost(env, '/track/get', {})).tr ?? null;
const guardCall = async (env, path, id = '', q = '') => (await guardStub(env).fetch(`https://guard${path}?id=${encodeURIComponent(id)}${q}`, { method: 'POST' })).json();

// Notion calls capped (each children page counts); gives up cleanly
async function findCallout(env) {
  const q = [{ id: INVEST_PAGE, d: 1 }];
  for (let calls = 0; q.length;) {
    const { id, d } = q.shift();
    let cur = '';
    for (;;) {
      if (calls++ >= 15) throw new Error('주문 미리보기 콜아웃을 찾지 못함 (조회 한도)');
      const j = await notion(env, 'GET', `/blocks/${id}/children?page_size=100${cur ? '&start_cursor=' + cur : ''}`);
      for (const b of j.results || []) {
        if (b.type === 'callout' && ORDER_CARD.test(txt(b.callout?.rich_text))) return b.id;
        if (b.has_children && d < 3) q.push({ id: b.id, d: d + 1 });
      }
      if (!j.has_more) break;
      cur = j.next_cursor;
    }
  }
  throw new Error('주문 미리보기 콜아웃을 찾지 못함');
}
async function setCallout(env, segs) {
  let id = await env.KIS_CACHE.get('order:block'), fresh = !id;
  for (;;) {
    if (!id) { id = await findCallout(env); await env.KIS_CACHE.put('order:block', id); fresh = true; }
    try { return await notion(env, 'PATCH', `/blocks/${id}`, { callout: { rich_text: segs } }); }
    catch (e) { if (fresh) throw e; await env.KIS_CACHE.delete('order:block'); id = null; } // cached id gone: re-find once
  }
}
const quietCallout = (env, segs) => setCallout(env, segs).catch(() => {});
const orderErr = (e, status = 500) => Response.json({ ok: false, error: errMsg(e, 200) }, { status });
const KEEP_MISSING = '현금 유지액 칸 없음';
const WIN_END = market => (market ? '시장가는 09:05~15:15에만' : '거래 시간 종료');
// Open-day check (cached unknown retried once live, fails closed) + 현금 유지액 presence, shared by execute and the deferred buy stage.
// Returns {why} to refuse, or {sum, keep}. The Notion read runs alongside the holiday check.
async function preflight(env, token, now) {
  const sp = notion(env, 'GET', `/pages/${SUMMARY_PAGE}`); sp.catch(() => {});
  const kd = d8(kstDate(now));
  let h = await holiday(env, token, kd);
  if (h.open === 'U') { await env.KIS_CACHE.delete(`hol:${kd}`); h = await holiday(env, token, kd); }
  if (h.open !== 'Y') return { why: '휴장일이거나 개장 여부 확인 불가' };
  const sum = await sp;
  if (!('현금 유지액' in sum.properties)) return { why: KEEP_MISSING };
  return { sum, keep: sum.properties['현금 유지액']?.number ?? 0 };
}
// Page comment on the Invest page that mentions the user (Notion notification). Needs the integration's comment capability (unverified live).
// At most one attempt per kind per KST day (KV key, set BEFORE the POST so a failing comment is not retried every 5 min). Never throws: returns a note on failure, else null.
async function postComment(env, text) {
  try { await notion(env, 'POST', '/comments', { parent: { page_id: INVEST_PAGE }, rich_text: [...(NOTIFY_USER ? [{ type: 'mention', mention: { user: { id: NOTIFY_USER } } }] : []), { type: 'text', text: { content: (NOTIFY_USER ? ' ' : '') + text } }] }); return null; } // NOTIFY_USER '' = no mention (setup without the user-read capability)
  catch (e) { return `알림 코멘트 실패 (${errMsg(e, 60)})`; }
}
async function notify(env, kind, now, text) {
  try {
    const key = `notify:${kind}:${kstDate(now)}`;
    if (await env.KIS_CACHE.get(key)) return null;
    await env.KIS_CACHE.put(key, '1', { expirationTtl: 172800 });
    return await postComment(env, text);
  } catch (e) { return `알림 실패 (${errMsg(e, 60)})`; }
}
const UNKNOWN = '결과 불명 — 증권사 앱 체결내역 확인 후 다시 시도';

// ---- fill progress: submitted orders tracked in KV for the day; lines appended to the preview callout ----
const FILL_MARK = '\n체결 현황', CHAIN = 'order:chain'; // CHAIN = the stage: legs of one execute that did not fit its invocation (sells first, then buys; a rebalancing's buys wait for the sells to fill), continued by alarm runs
// KIS 주식일별주문체결조회 (TTTC0081R, within 3 months): output1 rows with odno, tot_ccld_qty, cncl_yn. Paged up to 5 times.
async function kisFills(env, token, ymd, pages = 5) {
  if (pages === 5 && token.fills?.ymd === ymd) return token.fills.rows; // read once per invocation until an order is posted (postLegs clears it)
  const rows = []; let fk = '', nk = '', tr = '';
  for (let i = 0; i < pages; i++) {
    const { j, cont } = await kisGet(env, token, '/uapi/domestic-stock/v1/trading/inquire-daily-ccld', 'TTTC0081R', {
      CANO: env.CANO, ACNT_PRDT_CD: env.ACNT_PRDT_CD, INQR_STRT_DT: ymd, INQR_END_DT: ymd, SLL_BUY_DVSN_CD: '00', INQR_DVSN: '00', PDNO: '',
      CCLD_DVSN: '00', ORD_GNO_BRNO: '', ODNO: '', INQR_DVSN_3: '00', INQR_DVSN_1: '', CTX_AREA_FK100: fk, CTX_AREA_NK100: nk }, { tr_cont: tr });
    rows.push(...(j.output1 || []));
    if (cont !== 'F' && cont !== 'M') { if (pages === 5) token.fills = { ymd, rows }; return rows; }
    fk = j.ctx_area_fk100; nk = j.ctx_area_nk100; tr = 'N';
  }
  rows.partial = true; // stopped at the page cap with more pages left: the list may be incomplete (never conclude "not placed" from it)
  return rows; // shortcut: >500 rows in a day is not expected for a personal account
}
// Append to today's tracking (atomic in the DO). Retried once; throws if it still fails (a lost unresolved marker must not go unnoticed).
// Returns the tracking after the append (undefined when there was nothing to append), so the caller can skip a re-read.
async function trackOrders(env, now, orders) {
  if (!orders.length) return;
  const date = kstDate(now); let last;
  for (let i = 0; i < 2; i++) { try { return (await guardPost(env, '/track/append', { date, orders })).tr; } catch (e) { last = e; } }
  throw last;
}
// Tracked orders + their fill state, or null (nothing tracked / date changed: tracking dropped). Inquiry failure -> {failed:true}.
async function fillInfo(env, token, now, tr0, quiet) { // quiet: no Notion comment (the execute's own card render: budget) // tr0: tracking the caller just read (saves one DO call)
  let tr = tr0 === undefined ? await readTrack(env) : tr0;
  if (!tr || !Array.isArray(tr.orders) || !tr.orders.length) return null;
  const today = kstDate(now);
  if (tr.date !== today) { await guardPost(env, '/track/expire', { date: today }); return null; }
  try {
    const rows = await kisFills(env, token || { v: await kisToken(env) }, d8(tr.date));
    const taken = new Set(tr.orders.filter(o => o.odno).map(o => normOdno(o.odno))), adopt = [], drop = [], amb = new Set();
    // "not placed" is only believed when the inquiry looks sane: every row has the fields we match on and every order we hold a number for is listed
    const sane = !rows.partial && rows.every(r => r.pdno && r.odno && r.sll_buy_dvsn_cd && r.ord_qty != null && r.ord_tmd) && tr.orders.every(o => !o.odno || rows.some(r => normOdno(r.odno) === normOdno(o.odno)));
    for (const o of tr.orders) if (o.unknown && o.uid) { // an earlier 결과 불명 order (code + side + qty, at/after its time): exactly one KIS row = placed, none after 10 min = not placed, several = unclear
      const m = matchOrderRows(o, rows, taken);
      if (m.length === 1) { adopt.push({ uid: o.uid, odno: String(m[0].odno) }); taken.add(normOdno(m[0].odno)); }
      else if (m.length > 1) amb.add(o.uid);
      else if (sane && now - o.t >= 600e3) drop.push(o.uid); // 10 min: a slow listing must not unlock a double order
    }
    const gone = tr.orders.filter(o => drop.includes(o.uid)), sd = o => (o.side === 'sell' ? '매도' : '매수');
    if (adopt.length) tr = (await guardPost(env, '/track/adopt', { date: tr.date, adopt })).tr || tr;
    if (drop.length) tr = (await guardPost(env, '/track/drop', { date: tr.date, uids: drop })).tr;
    const orders = tr?.orders || [], fl = fillLines(orders, rows);
    const nn = !quiet && orders.some(o => o.unknown) ? await notify(env, 'unknown', now, '주문 결과 불명 — 증권사 앱에서 체결내역을 확인해 주세요') : null; // still unresolved after matching: tell the user (once per day)
    return { tr: tr || { date: today, orders }, rows, done: fl.done, lines: [
      ...gone.map(o => `${o.name} ${sd(o)} · 주문 안 됨 (증권사에 접수 기록 없음) — 다시 주문할 수 있습니다`),
      ...orders.filter(o => o.adopted).map(o => `${o.name} ${sd(o)} · 주문번호 ${o.odno} 확인 (결과 불명 해소)`),
      ...fl.lines.map((l, k) => (amb.has(orders[k].uid) ? `${orders[k].name} ${sd(orders[k])} · 결과 불명 — 같은 주문이 여러 건 있어 확인 불가, 증권사 앱 확인` : l)),
      ...(nn ? [nn] : []),
    ] };
  }
  catch { return { tr, rows: null, lines: ['체결 조회 실패'], done: false, failed: true }; }
}
// Lines for the tracked orders ([] when none). Deletes the tracking when all done (kept while a buy stage is pending) or the date changed.
// A failed inquiry shows one line and never throws. info: pre-fetched fillInfo (undefined = fetch here, from tr0 if the caller holds the tracking).
async function fillSegs(env, token, now = new Date(), info, tr0, quiet) {
  try {
    if (info === undefined) info = await fillInfo(env, token, now, tr0, quiet);
    if (!info) return [];
    if (info.done && info.tr.orders.length && !(await env.KIS_CACHE.get(CHAIN))) await guardPost(env, '/track/prune', { date: info.tr.date, odnos: info.tr.orders.map(o => o.odno).filter(Boolean) });
    return [seg(FILL_MARK, { bold: true }), ...info.lines.map(line)];
  } catch { return []; }
}
// Re-render the order callout: keep everything before the fill part (cut by text offset: Notion merges equal-format segments), add `add`, fresh fill lines.
// tr0: tracking the caller just read and did not change. base: the segs the caller just wrote to the callout (saves reading them back).
async function renderCallout(env, token, now, add = [], transient = [], tr0, base) {
  let fs = await fillSegs(env, token, now, undefined, tr0); // transient status lines (e.g. a retry note) sit in the part that is cut and rewritten on every render
  if (transient.length) fs = [...(fs.length ? fs : [seg(FILL_MARK, { bold: true })]), ...transient.map(line)];
  if (!add.length && !fs.length) return;
  let id = await env.KIS_CACHE.get('order:block');
  if (!id) { id = await findCallout(env); await env.KIS_CACHE.put('order:block', id); }
  const rt0 = base ? base.map(b => ({ plain_text: b.text.content, annotations: b.annotations })) : (await notion(env, 'GET', `/blocks/${id}`)).callout?.rich_text || [], at = txt(rt0).indexOf(FILL_MARK);
  const keep = []; let left = at < 0 ? Infinity : at;
  for (const t of rt0) { if (left <= 0) break; keep.push(seg(t.plain_text.slice(0, left), t.annotations)); left -= t.plain_text.length; }
  await notion(env, 'PATCH', `/blocks/${id}`, { callout: { rich_text: [...keep, ...add, ...fs] } });
}
// cron / refresh: place a pending buy stage if its sells filled, then re-render fill lines. Never throws.
// Gets its own token from the cache (kisGet reissues on rejection, in place): a deferred stage never reuses an older run's token.
export async function refreshFill(env, clock = () => new Date()) {
  try {
    const [tr, raw] = await Promise.all([readTrack(env), env.KIS_CACHE.get(CHAIN)]);
    if (!tr && !raw) return;
    const now = clock(), token = { v: await kisToken(env) }, r = await runChain(env, token, now, clock, raw);
    await renderCallout(env, token, now, r.segs, r.transient, raw ? undefined : tr); // no stage: runChain left the tracking untouched
  } catch {}
}

const TIME_MSG = /시간|개장|휴장|장 ?(종료|마감|시작|운영)|정지/; // a rejection that smells like market hours / halt
const chainActive = async (env, now) => { // a stage from an earlier day is stale: dropped here, never blocks
  const raw = await env.KIS_CACHE.get(CHAIN); if (!raw) return false;
  let st = null; try { st = JSON.parse(raw); } catch {}
  if (st?.date === kstDate(now)) return true;
  await env.KIS_CACHE.delete(CHAIN); return false;
};
const POLLS = 5; // in-request wait for sell fills: <= 5 one-page polls
// Legs per invocation. Workers Free = 50 subrequests per invocation (KIS + Notion + KV + DO calls); every DO alarm run is its own invocation. Per leg: buy = quote + psbl + POST (3), sell = quote + POST (2).
// exec = the execute request (chainBuy: buys placed in that same request after the sells filled, i.e. after up to POLLS polls); alarm = one run of a stage. Worst cases are measured in test.js (<= 45); env.CAPS overrides it (tests).
const CAPS = { exec: { sell: 3, chainBuy: 2 }, alarm: { sell: 8, buy: 8 } }; // buy-only execute: all legs (<= MAX_LEGS = 8, measured 40) in one request, nothing to continue
const capOf = (env, where, side) => (env.CAPS ?? CAPS)[where][side];
const REFRESH_LEGS = 1; // the refresh after an execute costs up to 44 subrequests at 8 rows: only an execute that handled <= 1 leg runs it (cron refreshes otherwise)
const leftLine = legs => `나머지 ${legs.length}종목 주문 안 함: ${legs.map(l => l.name).join(', ')}`;
const stageSave = (env, st) => env.KIS_CACHE.put(CHAIN, JSON.stringify(st), { expirationTtl: 86400 });
const armIn = (env, ms) => guardCall(env, '/arm', '', `&ms=${ms}`).catch(() => {}); // a stage's next run: its own alarm invocation (4s = next batch ready, 60s = waiting for sell fills)
const FILLS_FAIL = '진행 중 주문 확인 불가 — 잠시 후 다시';
const claimStage = async (env, claim, id) => { // claim: true = DO claim (busy lock + once), 'mark' = DO marker only (already under the preview's claim)
  const g = (await guardCall(env, claim === 'mark' ? '/mark' : '/claim', id)).r;
  if (g !== 'ok' && g !== 'busy' && g !== 'used') throw new Error('주문 보호 장치 응답 이상');
  return g;
};
const openMaps = open => { const os = {}, ob = {}; let obAmt = 0; // remaining qty of open sells / buys by code, and cash tied up by open buys
  for (const o of open) if (o.side === 'sell') os[o.code] = (os[o.code] || 0) + o.rem; else { ob[o.code] = (ob[o.code] || 0) + o.rem; obAmt += o.rem * (o.price || 0); }
  return { os, ob, obAmt }; };
// one order POST, never retried. odno = order number if accepted; unknown = result unknowable (no parsed answer / network error)
const postLine = async (env, token, i, sell, market = false) => {
  try { // market: ORD_DVSN '01', ORD_UNPR '0'; same TR ids
    const { ok, known, j } = await kisPost(env, token, '/uapi/domestic-stock/v1/trading/order-cash', sell ? 'TTTC0011U' : 'TTTC0012U',
      { CANO: String(env.CANO), ACNT_PRDT_CD: String(env.ACNT_PRDT_CD), PDNO: String(i.code), ORD_DVSN: market ? '01' : '00', ORD_QTY: String(i.qty), ORD_UNPR: market ? '0' : String(i.price) });
    const msg = String(j.msg1 || j.msg_cd || '응답 오류').slice(0, 80);
    if (ok && !j.output?.ODNO) return { odno: null, unknown: true, line: `${i.name} ${UNKNOWN}` }; // accepted but no order number: cannot be tracked, treat as unresolved
    return { odno: ok ? String(j.output.ODNO) : null, unknown: !ok && !known, line: ok ? `${i.name} ${i.qty}주 ${sell ? '매도 ' : ''}${market ? '시장가 ' : ''}접수 · 주문번호 ${j.output.ODNO}`
      : known ? `${i.name} 거부: ${msg}${TIME_MSG.test(msg) ? ' · 개장 시간 변경일 수 있음' : ''}` : `${i.name} ${UNKNOWN}` };
  } catch { return { odno: null, unknown: true, line: `${i.name} ${UNKNOWN}` }; }
};
const unknownEntry = (i, side, t) => ({ uid: crypto.randomUUID(), code: i.code, name: i.name, side, qty: i.qty, price: i.price, t, hms: kstHms(t - 120e3), unknown: true });

// Market buy of one planned item, read right before its POST: fresh quote (3% drift guard against the preview price) and, if not drifted, fresh
// buying power. Throws on a failed read. left = cash upper bound still open (earlier legs, also of earlier batches, already deducted): the usable cash is min(psbl, left).
const marketRead = async (env, token, i) => {
  const p = (await kisQuote(env, token, i.code)).price;
  return drifted(i.price, p) ? { p } : { p, ...(await kisPsbl(env, token, i.code, p, true)) };
};
// {item, line, cash}: item = what to post (qty may shrink), null = skip; cash = the usable cash this leg was sized with. pre = values read earlier (placeBuys prefetches the first item before its claim).
// Never throws: a failed read skips the item (nothing was posted for it).
async function marketBuyItem(env, token, i, keep, left = Infinity, pre = null) {
  try {
    const r = pre ?? await marketRead(env, token, i);
    if (drifted(i.price, r.p)) return { item: null, line: `${i.name} 가격 변동 3% 초과, 주문 안 함 — 다시 미리보기` };
    const cash = Math.min(r.cash, left), n = marketBuyQty({ qty: i.qty, price: r.p, cash, nrcvb: r.nrcvb, keep });
    if (n === 0) return { item: null, line: `${i.name} 시장가 한도 0주, 주문 안 함` };
    return { item: { ...i, qty: n, price: r.p }, line: n < i.qty ? `${i.name} 시장가 한도로 ${i.qty}주→${n}주` : null, cash };
  } catch (e) { return { item: null, line: `${i.name} 매수가능 확인 불가, 주문 안 함 (${em(e)}) — 다시 미리보기` }; }
}
// Reads before any order (no side effects): {items, skipped, error[, cash]}. Sells: open orders FIRST, balance after (a fill in between can only make us sell less); fresh holding qty
// (minus shares already on sell order) must cover each leg and the price must not have moved against the stored limit. trk = tracking the caller just read (saves a DO call).
async function sellChecks(env, token, items, now, trk, market) {
  const info = await fillInfo(env, token, now, trk);
  if (info?.failed) return { items: [], skipped: [], error: FILLS_FAIL };
  const { os } = openMaps(info ? openOrders(info.tr.orders, info.rows) : []);
  const { holdings } = await kisBalance(env, token), prices = {};
  for (const i of items) prices[i.code] = (await kisQuote(env, token, i.code)).price;
  return checkSells({ preview: { items }, held: Object.fromEntries(holdings.map(h => [h.pdno, Number(h.hldg_qty) - (os[h.pdno] || 0)])), prices, market });
}
// Limit buys of a buy preview: fresh price per leg (not above the stored limit) and the legs together within min(buying power, left) minus 현금 유지액. cash = that min (the cap for the POST loop).
async function buyChecks(env, token, items, keep, left) {
  const prices = {}; let cash = left ?? Infinity;
  for (const i of items) { prices[i.code] = (await kisQuote(env, token, i.code)).price; cash = Math.min(cash, (await kisPsbl(env, token, i.code, i.price)).cash); }
  return { ...checkFunds({ preview: { items }, cash, keep, prices }), cash };
}
// market buys are checked per leg right before its POST (marketBuyItem)
const checkLegs = (env, token, items, { sell, market, keep, now, trk, left }) => sell ? sellChecks(env, token, items, now, trk, market) : market ? { items, skipped: [], error: null } : buyChecks(env, token, items, keep, left);
// POSTs one batch of legs in order, never retried. left = cash cap for buys (shrinks with every accepted/unknown buy). bad = legs not accepted (skipped, rejected or unknown).
// bk = batch key tag put on the tracked orders of stage batches (resume after a crash finds them by it).
async function postLegs(env, token, items, { sell, market, keep, clock, left = Infinity, pre0 = null, bk }) {
  const lines = [], submitted = [], unknown = [], side = sell ? 'sell' : 'buy'; let armed = false, bad = 0;
  for (const [n, i0] of items.entries()) {
    let i = i0, cash = left;
    if (market && !sell) { const m = await marketBuyItem(env, token, i, keep, left, n === 0 ? pre0 : null); if (m.line) lines.push(m.line); if (!m.item) { bad++; continue; } i = m.item; cash = m.cash; }
    if (!windowOk(market, clock())) { lines.push(`${i.name} ${WIN_END(market)}, 주문 안 함`); bad++; continue; } // re-check right before the POST (after the reads)
    armed = true; token.fills = null; // an order POST was attempted: fill rows read before it are out of date
    const r = await postLine(env, token, i, sell, market); lines.push(r.line);
    if (r.odno) submitted.push({ odno: r.odno, code: i.code, name: i.name, side, qty: i.qty, price: i.price, ...bk });
    else { bad++; if (r.unknown) unknown.push({ ...unknownEntry(i, side, clock().getTime()), ...bk }); } // tracked as unresolved: the next preview tries to adopt it
    if (!sell && (r.odno || r.unknown)) left = cash - i.qty * i.price; // accepted or unknown: the cash may be tied up (counted even if KIS psbl reflects it: min() above does not count it twice)
  }
  return { lines, submitted, unknown, bad, armed, left };
}
// Rebalancing step 2 = one batch of planned buys. st = {id, k?, market?, left?, buys:[{code,name,qty,price}]} (buys = this batch only). Returns {done, lines, ok, ran, left, n, submitted}; done:false = try again later (guard busy);
// used:true = the batch key was already taken. ok = every leg placed; ran:false = stopped before any POST.
// Everything before the claim is read-only (a throw there = retry later; market: that includes the quote + buying power of the FIRST buy). claim: true = DO claim 'stage:<id>:<k>' (deferred: cron + button place the buys
// exactly once), 'mark' = DO marker only (in-request, already under the preview's claim), false = none (tests).
// known = {keep}: the caller verified holiday and 현금 유지액 seconds ago (saves 2 subrequests); otherwise both are re-read here.
// st.market: market buys (09:05~15:15 only). Quote and buying power are read per item right before its POST: drift > 3% from the planned price skips
// it, qty is capped by KIS 미수 없는 수량 and 97% of spendable cash minus what this loop already spent. Item 1 is read before the claim (a failed read
// keeps the stage); items 2+ after the previous POST, where a failed read skips just that item. The window is re-checked after the reads, right before the POST.
// Limit: fresh quote + buying power per item, qty = min(planned, affordable); the batch total must stay within 3% of the plan.
export async function placeBuys(env, token, st, now, clock, claim = false, known = null) {
  const market = !!st.market, inWin = () => windowOk(market, clock()), halt = lines => ({ done: true, lines, ok: false, ran: false });
  if (!inWin()) return halt([`매수 보류 — ${WIN_END(market)}`]);
  let keep = known?.keep;
  if (!known) {
    const pf = await preflight(env, token, now);
    if (pf.why) return halt([`매수 보류 — ${pf.why}`]);
    keep = Math.max(0, pf.keep);
  }
  let buys = st.buys, short = 0, left = st.left ?? Infinity;
  if (!market) {
    const qs = [];
    let avail = left - keep;
    for (const b of st.buys) { // fresh quote and buying power; qty = min(planned, affordable)
      const q = await kisQuote(env, token, b.code), lp = limitPrice(q.price, q.tick);
      if (lp == null) continue;
      const c = (await kisPsbl(env, token, b.code, lp)).cash;
      left = Math.min(left, c); avail = Math.min(avail, c - keep); qs.push({ b, lp });
    }
    let rem = Math.max(0, avail); const got = [];
    for (const { b, lp } of qs) { const n = Math.min(b.qty, Math.floor(rem / lp)); short += (b.qty - n) * lp; if (n > 0) { got.push({ code: b.code, name: b.name, qty: n, price: lp }); rem -= n * lp; } }
    buys = got; const plan = orderTotal(st.buys), total = orderTotal(buys);
    if (!(plan > 0) || !(Math.abs(total - plan) / plan <= 0.03)) return halt(['매수 중단 — 금액 변동, 리밸런싱 미리보기 다시']);
  }
  const pre0 = market && buys.length ? await marketRead(env, token, buys[0]) : null; // read-only: a throw keeps the stage for the next run
  await st.beforePost?.(buys); // the stage records the exact legs of this batch BEFORE the claim and the POSTs (resume looks for them)
  if (claim) {
    const g = await claimStage(env, claim, `stage:${st.id}:${st.k ?? 0}`);
    if (g === 'busy') return { done: false, lines: [] };
    if (g === 'used') return { done: true, lines: [], ok: false, ran: false, used: true }; // a run that took this batch died (or could not save) after the POSTs: the caller resolves it
  }
  try {
    const P = await postLegs(env, token, buys, { sell: false, market, keep, clock, left, pre0, bk: st.k ? { bk: `${st.id}:${st.k}` } : undefined });
    const lines = P.lines; let ok = buys.length === st.buys.length && !P.bad;
    try { await trackOrders(env, now, [...P.submitted, ...P.unknown]); } catch { lines.push('체결 추적 저장 실패 — 증권사 앱 확인'); ok = false; }
    if (short > 0) lines.push(`매수 부족 ₩${Math.round(short).toLocaleString('en-US')} (예수금 반영 지연 가능)`);
    return { done: true, lines: [`2단계 · ${market ? '시장가 ' : ''}매수 접수 ${P.submitted.length}건`, ...lines], ok, ran: true, left: P.left, n: P.submitted.length, submitted: P.submitted };
  } finally { if (claim === true) await guardCall(env, '/release').catch(() => {}); }
}
// One batch of a rebalancing stage st = {id, k, market?, sells[], left?, rest:{sell,buy}, tot, fly?}. Sells first (rest.sell), then the buys once ALL sells filled (checked here for alarm runs; the execute's own
// wait does it for known runs). Run by the alarm (claim: true) or by the execute request that wrote the stage (claim: 'mark', known = {keep}). k = index of the next batch; batch 0 is the execute's own
// (under the preview's claim); batch k >= 1 takes DO key stage:<id>:<k> BEFORE its first POST. Before the claim the exact legs of the batch are saved in st.fly, so a run that dies after posting
// is resumed against those legs (never resent): the next run finds the key used (checked BEFORE any read or guard, so a changed balance cannot disguise it), resolves each leg (tracked, or found at KIS) and
// carries on, or marks legs it cannot find as 결과 불명 and ends the stage. A rejection, 결과 불명 or failed guard ends the stage (the card lines say what was placed and what was not).
// Returns {lines, wake?, again?} (wake = ms until the next run is due, again = a resume advanced the stage: run once more) or {wait: true, wake?, soft?}: nothing done (guard busy / stage moved on / sells unfilled).
// A failed read throws before anything was posted: the stage stays.
async function stageBatch(env, token, st, now, clock, claim, known) {
  const market = !!st.market, key = `${st.id}:${st.k}`, fills = () => kisFills(env, token, d8(st.date));
  const resuming = !known && (st.k === 0 || (await guardCall(env, '/isused', `stage:${key}`)).used);
  const side = (resuming && st.fly?.side) || (st.rest.sell.length ? 'sell' : 'buy'), sell = side === 'sell', word = sell ? '매도' : '매수';
  const n = resuming ? st.fly?.n ?? 0 : known ? capOf(env, 'exec', 'chainBuy') : capOf(env, 'alarm', side);
  const batch = st.rest[side].slice(0, n), more = { ...st.rest, [side]: st.rest[side].slice(n) };
  const finish = async r => { // r = {lines, ok, ran?, n?, left?, submitted?}; ran:false = nothing of this batch was posted
    const lines = [...r.lines], rest = [...more.sell, ...more.buy];
    if (batch.length < st.tot[side]) lines.push(`${word} ${st.tot[side] - st.rest[side].length + (r.n || 0)}/${st.tot[side]} 접수`);
    if (r.ok && rest.length) {
      Object.assign(st, { k: st.k + 1, rest: more, left: r.left, sells: sell ? [...st.sells, ...r.submitted] : st.sells }); delete st.fly;
      for (let i = 0; i < 2; i++) try { await stageSave(env, st); return { lines, wake: more[side].length ? 4000 : 60000, again: resuming }; } catch {} // 4s: the next batch is ready; 60s: the buys wait for the sells' fills
      lines.push('이어서 주문 저장 실패 — 나머지 주문 안 함');
    }
    const unplaced = r.ran === false ? [...st.rest.sell, ...st.rest.buy] : rest;
    if (unplaced.length) lines.push(leftLine(unplaced)); else if (sell && r.ok) lines.push('매도 접수됨 — 체결 후 리밸런싱 미리보기를 다시 누르세요');
    await env.KIS_CACHE.delete(CHAIN).catch(() => {}); // the DO keys keep a failed delete from causing a second order
    return { lines };
  };
  const stop = line => finish({ lines: [line], ok: false, ran: false });
  const resume = async () => {
    let cur = null; try { cur = JSON.parse(await env.KIS_CACHE.get(CHAIN)); } catch {}
    if (!cur || cur.k !== st.k) return { wait: true }; // a stale read: another run already moved the stage on
    const fly = st.fly, legs = fly?.legs;
    if (!legs) return finish({ lines: ['연결 주문 정보 손상 — 증권사 앱 확인'], ok: false, n: 0 });
    const orders = (await readTrack(env))?.orders || [], rows = await fills(), taken = new Set(orders.filter(o => o.odno).map(o => normOdno(o.odno)));
    const own = l => o => o.code === l.code && o.side === side && (o.bk === key || (st.k === 0 && o.odno && o.qty === l.qty)); // batch 0 orders carry no key
    const found = [], newly = [], miss = [], lines = [];
    for (const l of legs) {
      const t0 = orders.find(own(l));
      if (t0) { found.push(t0); lines.push(t0.odno ? `${l.name} ${t0.qty}주 접수 · 주문번호 ${t0.odno}` : `${l.name} ${UNKNOWN}`); continue; }
      const r = matchOrderRows({ ...l, side, hms: fly.hms }, rows, taken)[0]; // tracking lost: the order itself may be listed at KIS
      if (r) { taken.add(normOdno(r.odno)); const o = { odno: String(r.odno), code: l.code, name: l.name, side, qty: l.qty, price: l.price, ...(st.k ? { bk: key } : {}) }; found.push(o); newly.push(o); lines.push(`${l.name} ${l.qty}주 접수 · 주문번호 ${o.odno} (증권사에서 확인)`); }
      else { miss.push({ ...unknownEntry(l, side, fly.t), ...(st.k ? { bk: key } : {}) }); lines.push(sell ? '매수 안 함 — 매도 접수 확인 안 됨, 증권사 앱 확인' : `${l.name} ${UNKNOWN}`); }
    }
    try { await trackOrders(env, now, [...newly, ...miss]); } catch { lines.push('증권사 앱에서 확인 필요 — 결과 불명 기록 저장 실패'); }
    const placed = found.filter(o => o.odno);
    return finish({ lines, ok: !miss.length && placed.length === legs.length, n: placed.length, submitted: placed, left: (st.left ?? Infinity) - (sell ? 0 : orderTotal(placed)), ran: true });
  };
  if (!known && !sell && !st.rest.sell.length && st.sells.length && !resuming) { // all sells placed: the buys wait for them to fill
    let rows; try { rows = await fills(); } catch { return { wait: true, wake: 60000, soft: '매수 대기 — 체결 조회 실패, 다음 갱신 때 재시도' }; }
    if (!sellsFilled(st.sells, rows)) return afterCutoff(now) ? stop('매수 보류 — 매도 미체결') : { wait: true, wake: 60000 };
  }
  if (resuming) return resume();
  if (!windowOk(market, clock())) return stop(`${word} 보류 — ${WIN_END(market)}`);
  let keep = known?.keep;
  if (!known) { // deferred run: re-check open day and 현금 유지액 like the first batch did
    const pf = await preflight(env, token, now);
    if (pf.why) return stop(`${word} 보류 — ${pf.why}`);
    keep = Math.max(0, pf.keep);
  }
  const fly = legs => { st.fly = { k: st.k, side, n: batch.length, legs: legs.map(({ code, name, qty, price }) => ({ code, name, qty, price })), t: clock().getTime() }; st.fly.hms = kstHms(st.fly.t - 120e3); return stageSave(env, st); };
  if (!sell) { // rebalancing buys: re-priced from fresh quotes, qty shrunk to buying power (placeBuys)
    const r = await placeBuys(env, token, { ...st, buys: batch, beforePost: fly }, now, clock, claim, { keep });
    return !r.done ? { wait: true } : r.used ? resume() : finish(r);
  }
  const f = await checkLegs(env, token, batch, { sell, market, keep, now });
  if (f.error === FILLS_FAIL) throw new Error(f.error); // transient: retry
  if (f.error) return stop(f.error);
  await fly(f.items);
  const g = await claimStage(env, claim, `stage:${key}`);
  if (g === 'busy') return { wait: true };
  if (g === 'used') return resume(); // taken between the check above and now: resolved like a crash
  try {
    const P = await postLegs(env, token, f.items, { sell, market, keep, clock, bk: { bk: key } });
    const lines = [`1단계 계속 · 매도 접수 ${P.submitted.length}건`, ...f.skipped, ...P.lines]; let ok = f.items.length === batch.length && !P.bad;
    try { await trackOrders(env, now, [...P.submitted, ...P.unknown]); } catch { lines.push('체결 추적 저장 실패 — 증권사 앱 확인'); ok = false; }
    return await finish({ lines, ok, n: P.submitted.length, submitted: P.submitted });
  } finally { if (claim === true) await guardCall(env, '/release').catch(() => {}); }
}
// Deferred stage (cron/buttons): places the rest of the sells and then, once all sells filled, the buys (in batches), at KST 15:15 drops a stage still waiting for fills.
// Returns {segs: permanent lines, transient: retry notes}. Transient errors keep the stage (retried next run); the stage is dropped only on halt/hold/date change, always with a message.
async function runChain(env, token, now, clock, raw) { // raw = the CHAIN value the caller just read
  const none = { segs: [], transient: [] }, perm = r => ({ segs: r.map(line), transient: [] }), soft = l => ({ segs: [], transient: [l] });
  try {
    if (!raw) return none;
    let st = null; try { st = JSON.parse(raw); } catch {}
    if (!st || !Array.isArray(st.sells) || !Array.isArray(st.rest?.sell) || !Array.isArray(st.rest?.buy) || !st.tot) { await env.KIS_CACHE.delete(CHAIN); return perm(['연결 주문 정보 손상 — 매수 안 함, 증권사 앱 확인']); }
    if (st.date !== kstDate(now)) { await env.KIS_CACHE.delete(CHAIN); return perm(['어제 연결 주문 종료 — 매수 안 함']); }
    if ((await guardCall(env, '/busy')).busy) return none; // the execute that wrote the stage may still be running
    const lines = [];
    for (let pass = 0; pass < 2; pass++) { // pass 2 only after a resume advanced the stage
      if (!st.rest.sell.length && !st.rest.buy.length) { await env.KIS_CACHE.delete(CHAIN); break; }
      const r = await stageBatch(env, token, st, now, clock, true); // a read-only failure throws: stage kept
      if (r.soft) return soft(r.soft);
      if (r.wake) await armIn(env, r.wake);
      if (r.wait) break;
      lines.push(...r.lines);
      if (!r.again) break;
    }
    return lines.length ? perm(lines) : none;
  } catch (e) { return soft(`매수 대기 — 오류: ${errMsg(e, 80)}, 다음 갱신 때 재시도`); }
}
// In-request wait for the sells (<= POLLS one-page polls, ~20s), then the first batch of buys, or leave the stage (already in KV) for the alarm/cron. Runs under the preview's guard claim.
// Sells beyond the first batch are placed by the alarm, so there is nothing to wait for yet. Returns {lines, wake?}.
async function chainStep(env, token, st, now, clock, keep0, base) {
  let out, wake;
  try {
    if (st.rest.sell.length) { out = [`매도 ${st.sells.length}/${st.tot.sell} 접수 — 나머지 ${st.rest.sell.length}종목은 자동으로 이어서 주문합니다`]; wake = 4000; }
    else {
      const ms = env.POLL_MS ?? 4000; let filled = false, err = null;
      for (let i = 0; i < POLLS && !filled && !afterCutoff(clock()); i++) {
        await new Promise(r => setTimeout(r, ms));
        try { filled = sellsFilled(st.sells, await kisFills(env, token, d8(st.date), 1)); err = null; } catch (e) { err = e; }
      }
      if (filled) { const r = await stageBatch(env, token, st, now, clock, 'mark', { keep: Math.max(0, keep0 ?? 0) }); out = r.wait ? ['매수 대기 — 다른 처리 진행 중, 다음 갱신 때 재시도'] : r.lines; wake = r.wake; }
      else if (afterCutoff(clock())) { await env.KIS_CACHE.delete(CHAIN).catch(() => {}); out = ['매수 보류 — 매도 미체결']; } // the DO marker keeps a failed delete from causing a second buy
      else out = [`매수 대기 — 매도 체결 후 자동 진행 (15분 간격 확인, 15:15까지)${err ? ' · 체결 조회 실패' : ''}`];
    }
  } catch (e) { out = [`매수 대기 — 오류: ${errMsg(e, 80)}, 다음 갱신 때 재시도`]; } // nothing was posted before the throw: stage kept
  await renderCallout(env, token, now, out.map(line), [], undefined, base).catch(() => {});
  return { lines: out, wake };
}

// Shared start of both previews: refuse while an order/stage is running (a waiting rebalancing is advanced only by the refresh path),
// then today's open orders FIRST and the balance after (a fill in between can only make the plan trade less). The Notion reads start early
// and run alongside. Returns {stop: Response} or {info, L}.
async function previewBase(env, now) {
  const [busy, chain] = await Promise.all([guardCall(env, '/busy'), chainActive(env, now)]);
  if (busy.busy) return { stop: orderErr('주문 처리 중', 409) };
  if (chain) return { stop: orderErr('연결 주문 진행 중', 409) };
  const pre = notionReads(env); pre.catch(() => {}); // awaited inside loadPlan; this keeps a failure from going unhandled meanwhile
  const token = { v: await kisToken(env) };
  const info = await fillInfo(env, token, now);
  if (info?.failed) throw new Error('진행 중 주문 확인 불가 — 잠시 후 다시');
  const L = await loadPlan(env, token, pre);
  if (L.keepMissing) throw new Error(KEEP_MISSING);
  if (L.targetErr) throw new Error(L.targetErr);
  return { info, L };
}
const BIG_BOARD = 10; // rows (portfolio + other holdings) above which a preview skips its table refresh: 15 rows measured 47-49 subrequests, the 5-minute cron refreshes anyway
const nRows = L => L.rows.filter(r => !r.xonly).length; // rows held only in extra accounts are not written by a preview refresh
const rowsNote = L => (nRows(L) > BIG_BOARD ? `종목이 ${nRows(L)}개라 표 갱신은 5분 주기 갱신에서 반영합니다` : null); // shown on the card, never silently
const refreshOf = (env, L) => (nRows(L) > BIG_BOARD ? Promise.resolve('skipped') : writePlan(env, L, [], false, true).then(() => 'ok', () => 'failed')); // same plan as the preview: one KIS fetch
// With extra accounts: after the planned ISA trades, every row still outside tolerance is listed with the account(s) holding it (the ISA cannot trade those: view-only accounts or not enough cash). trades = [{code, qty, price, side}].
const gapNotes = (L, trades) => {
  if (!L.accts.length || !(L.c.base > 0)) return [];
  const adj = new Map(); for (const t of trades) adj.set(t.code, (adj.get(t.code) || 0) + (t.side === 'sell' ? -1 : 1) * t.qty * t.price);
  return L.rows.flatMap((r, i) => {
    const o = L.c.rows[i]; if (o.eval == null || L.c.dups[i]) return [];
    const gap = ((o.eval + (adj.get(r.code) || 0)) / L.c.base - r.target) * 100;
    return Math.abs(gap) > L.tolPp + 1e-9 ? [`${(r.accts.size ? [...r.accts] : [L.accts[0].name]).join('·')}에서 조정 필요: ${r.name} ${gap > 0 ? '+' : '-'}${Math.abs(gap).toFixed(1)}%p`] : [];
  });
};

export async function orderPreview(env, now = new Date()) {
  try {
    const B = await previewBase(env, now); if (B.stop) return B.stop;
    const { info, L } = B, open = info ? openOrders(info.tr.orders, info.rows).filter(o => o.side === 'buy') : [], { ob, obAmt } = openMaps(open);
    const keep = Math.max(0, L.keep), skipped = [], items = [], notes = [], { kept: picks, dropped } = capOrders(pickItem({ rows: L.rows, c: L.c }));
    if (dropped) notes.push(`나머지 ${dropped}종목은 이번 주문 후 미리보기를 다시 (한 번에 ${MAX_LEGS}종목까지)`); // shown on the card, never silently dropped
    notes.push(...L.xv.notes);
    let cash = null; // buying power (매수가능조회), read once at the first limit price: it is the account's cash, the same for every code (one read per item would not fit 8 items in the budget)
    for (const p0 of picks) {
      const p = { ...p0, qty: p0.qty - (ob[p0.code] || 0) }; // shares already on order (open buys) are not bought again
      if (p.qty <= 0) { skipped.push(`${p.name} 진행 중 매수 ${ob[p.code]}주 있음, 제외`); continue; }
      const q = await L.quote(p.code), lp = limitPrice(q.price, q.tick);
      if (lp == null) { skipped.push(`${p.name} 호가단위 확인 불가, 제외`); continue; }
      cash ??= (await kisPsbl(env, L.token, p.code, lp)).cash;
      const n = Math.min(p.qty, Math.floor((cash - keep - obAmt - orderTotal(items)) / lp)); // plan spends all cash at the current price: +1 tick shrinks qty instead of dropping the item
      if (n <= 0) skipped.push(`${p.name} 한도(매수가능-유지액-진행 중 매수) 초과, 제외`);
      else { if (n < p.qty) notes.push(`${p.name} 한도로 ${p.qty}주→${n}주`); items.push({ code: p.code, name: p.name, qty: n, price: lp }); }
    }
    notes.push(...gapNotes(L, items.map(i => ({ ...i, side: 'buy' }))));
    if (!items.length) {
      await env.KIS_CACHE.delete('order:preview'); // nothing to confirm: drop any older preview
      const why = [...(skipped.length ? skipped : ['살 수 있는 종목 없음']), ...notes]; 
      await setCallout(env, [...noteSegs(now, '결과 없음', [...open.map(o => `진행 중 매수 ${o.name} ${o.rem}주`), ...why]), ...await fillSegs(env, L.token, now, info)]);
      return Response.json({ ok: true, items: 0, message: why.join(' / '), refresh: await refreshOf(env, L) });
    }
    const rn = rowsNote(L); if (rn) notes.push(rn);
    const preview = { kind: 'buy', id: crypto.randomUUID(), createdAt: now.getTime(), items, total: orderTotal(items) };
    await env.KIS_CACHE.put('order:preview', JSON.stringify(preview), { expirationTtl: 300 });
    try { await setCallout(env, [...previewSegs({ now, items, cash: cash - obAmt, open, notes: [...skipped, ...notes] }), ...await fillSegs(env, L.token, now, info)]); }
    catch (e) { await env.KIS_CACHE.delete('order:preview').catch(() => {}); throw e; } // not shown = not executable
    return Response.json({ ok: true, id: preview.id, items, total: preview.total, skipped, notes, refresh: await refreshOf(env, L) });
  } catch (e) {
    await quietCallout(env, noteSegs(now, '오류', [errMsg(e, 150)]));
    return orderErr(e);
  }
}

const rebalSegs = ({ now, verdict, sells, buys, deferred, open = [], notes = [] }) => [
  seg(`리밸런싱 미리보기 · ${hhmm(now)} · 5분 유효 · ${PRICE_HDR}`),
  seg('\n'), seg(verdict, { bold: true }),
  ...open.map(o => seg(`\n진행 중 ${o.side === 'sell' ? '매도' : '매수'} ${o.name} (${o.code})  ${o.rem}주`)),
  ...sells.map(i => seg(`\n매도 ${i.name} (${i.code})  ${i.qty}주  ${won(i.price)}  (${won(i.qty * i.price)})`)),
  ...buys.map(i => seg(`\n${deferred ? '매수(예정) ' : '매수 '}${i.name} (${i.code})  ${i.qty}주  ${won(i.price)}  (${won(i.qty * i.price)})`)),
  ...notes.map(line),
  seg(sells.length ? (buys.length ? `\n${BTN} 중 하나를 누르면 매도 접수 → 체결 확인 후 매수까지 같은 방식으로 자동 진행합니다.` : `\n${BTN}는 매도만 접수합니다. 체결 후 리밸런싱 미리보기를 다시 누르세요.`)
    : buys.length ? `\n${BTN} 중 하나를 5분 안에 누르면 매수 주문됩니다.` : ''),
];

// Rebalancing preview (same callout, same KV key): adjusts only holdings outside tolerance. Sells first, then (auto-chained at execute) the planned buys.
// Today's still-open orders (tracked in KV) count as done: no double sell, buy cash reduced. If they cannot be read, no preview.
export async function rebalPreview(env, now = new Date()) {
  const PRE = '리밸런싱 미리보기';
  try {
    const B = await previewBase(env, now); if (B.stop) return B.stop;
    const { info, L } = B, open = info ? openOrders(info.tr.orders, info.rows) : [], { os, ob, obAmt } = openMaps(open);
    const keep = Math.max(0, L.keep), skipped = [], items = [], buys = [], notes = [];
    const cap = (list, what) => { const { kept, dropped } = capOrders(list); if (dropped) notes.push(`${what} ${dropped}종목은 이번에 제외 (한 번에 ${MAX_LEGS}종목까지) — 체결 후 미리보기를 다시`); return kept; }; // shown on the card, never silently dropped
    const avail = L.cash - keep - obAmt, args = { rows: L.rows, c: L.c, tolPp: L.tolPp, open: { sell: os, buy: ob } };
    const plan = rebalPlan({ ...args, avail });
    const verdict = plan.noAction ? (open.length ? '조정 불필요(진행 중 주문 반영)' : plan.subShare ? '조정 불필요(1주 미만 차이)' : '조정 불필요(허용 오차 이내)')
      : plan.buysOnly ? '매수만으로 해소 가능' : plan.sells.length ? `매도 필요 (부족 ${won(plan.shortfall)})` : plan.stuck.length && !(plan.shortfall > 0) ? 'ISA 주문으로 해소 불가한 차이 있음 (다른 계좌 조정 필요)' : `현금 부족 (부족 ${won(plan.shortfall)})`;
    const buyItems = async list => { // limit price (+1 tick) per planned buy; with psbl check when buying now
      const out = [];
      for (const p of list) { const q = await L.quote(p.code), lp = limitPrice(q.price, q.tick);
        if (lp == null) skipped.push(`${p.name} 호가단위 확인 불가, 제외`); else out.push({ code: p.code, name: p.name, qty: p.qty, price: lp }); }
      return out;
    };
    if (plan.sells.length) {
      for (const p of cap(plan.sells, '매도')) {
        const q = await L.quote(p.code), lp = sellLimitPrice(q.price, q.tick);
        if (lp == null) skipped.push(`${p.name} 호가단위 확인 불가, 제외`); else items.push({ code: p.code, name: p.name, qty: p.qty, price: lp, side: 'sell' });
      }
      if (items.length) { // buys planned with the estimated sell proceeds added to the cash
        const proceeds = orderTotal(items);
        const planB = cap(rebalPlan({ ...args, avail: avail + proceeds }).buys, '매수');
        buys.push(...await buyItems(planB));
      }
    } else {
      let psbl = null; // read once (see orderPreview)
      for (const i of await buyItems(cap(plan.buys, '매수'))) {
        psbl ??= (await kisPsbl(env, L.token, i.code, i.price)).cash;
        const n = Math.min(i.qty, Math.floor((psbl - keep - orderTotal(items)) / i.price)); // +1 tick shrinks qty instead of dropping the item
        if (n <= 0) skipped.push(`${i.name} 한도(매수가능-유지액) 초과, 제외`); else { if (n < i.qty) notes.push(`${i.name} 한도로 ${i.qty}주→${n}주`); items.push({ ...i, qty: n, side: 'buy' }); }
      }
    }
    const openLines = open.map(o => `진행 중 ${o.side === 'sell' ? '매도' : '매수'} ${o.name} ${o.rem}주`);
    notes.push(...L.xv.notes, ...gapNotes(L, [...items, ...buys]));
    if (!items.length) {
      await env.KIS_CACHE.delete('order:preview');
      const why = [...(skipped.length ? skipped : [plan.noAction ? '조정할 종목 없음' : '조정할 수 있는 종목 없음']), ...notes];
      await setCallout(env, [...noteSegs(now, '결과 없음', [verdict, ...openLines, ...why], PRE), ...await fillSegs(env, L.token, now, info)]);
      return Response.json({ ok: true, items: 0, verdict, message: why.join(' / '), refresh: await refreshOf(env, L) });
    }
    const sells = items.filter(i => i.side === 'sell');
    const cs = capOf(env, 'exec', 'sell'), rn = rowsNote(L); // how execution proceeds, on the card
    if (sells.length > cs) notes.push(`매도 ${sells.length}종목: 처음 ${cs}종목은 바로, 나머지는 자동으로 이어서 주문합니다 (장 마감 전까지)`);
    if (sells.length && buys.length > capOf(env, 'exec', 'chainBuy')) notes.push(`매수 ${buys.length}종목: 매도 체결 후 여러 번에 나누어 자동으로 주문될 수 있습니다 (장 마감 전까지)`);
    if (rn) notes.push(rn);
    const preview = { kind: 'rebal', id: crypto.randomUUID(), createdAt: now.getTime(), items, total: orderTotal(items),
      ...(sells.length && buys.length ? { buys, buyTotal: orderTotal(buys) } : {}) };
    await env.KIS_CACHE.put('order:preview', JSON.stringify(preview), { expirationTtl: 300 });
    try { await setCallout(env, [...rebalSegs({ now, verdict, sells, buys: sells.length ? buys : items, deferred: !!sells.length, open, notes: [...skipped, ...notes] }), ...await fillSegs(env, L.token, now, info)]); }
    catch (e) { await env.KIS_CACHE.delete('order:preview').catch(() => {}); throw e; }
    return Response.json({ ok: true, id: preview.id, kind: 'rebal', verdict, items, buys, total: preview.total, skipped, notes, refresh: await refreshOf(env, L) });
  } catch (e) {
    await quietCallout(env, noteSegs(now, '오류', [errMsg(e, 150)], PRE));
    return orderErr(e);
  }
}

// clock: re-read right before each POST. ctx: Workers ExecutionContext (refresh runs after the response).
// market: [시장가 주문] = same preview, same flow, market orders (09:05~15:15, 3% drift guard, buy qty from fresh buying power); false = [계산가 주문] limit orders.
export async function orderExecute(env, now = new Date(), clock = () => new Date(), ctx, market = false) {
  let pre = '주문 미리보기'; // callout prefix; switches to the rebalancing one once the stored kind is known
  const refuse = async (reason, show = true) => { if (show) await quietCallout(env, noteSegs(now, '주문 안 함', [reason], pre)); return orderErr(reason, 400); };
  let claimed = false, extra = null, token = null, sumPage = null, res, noRefresh = false, armed = false, wake = 0;
  try {
    const [active, raw] = await Promise.all([chainActive(env, now), env.KIS_CACHE.get('order:preview').catch(() => null)]);
    if (active) return orderErr('연결 주문 진행 중', 409); // no callout: would overwrite the running flow's text
    let preview = null;
    try { preview = JSON.parse(raw); } catch {}
    const bad = checkPreview({ preview, used: null, now, market });
    if (bad) return await refuse(bad);
    const trk = await readTrack(env); // unreadable = no order (throws)
    if (trk?.date === kstDate(now) && (trk.orders || []).some(o => o.unknown)) return await refuse('이전 주문 결과 확인 필요 — 증권사 앱 확인'); // an earlier 결과 불명 order is still unresolved
    const isSell = preview.items[0].side === 'sell', side = isSell ? 'sell' : 'buy'; // checkPreview guarantees one side, and that a 'buy' kind has no sells
    if (preview.kind === 'rebal') pre = '리밸런싱 미리보기';
    const g = (await guardCall(env, '/claim', preview.id)).r; // atomic check + mark used + in-flight lock, BEFORE any further network call
    if (g === 'busy') return orderErr('주문 처리 중', 409); // no callout: would overwrite the running order's text
    if (g === 'used') return orderErr('이미 사용된 미리보기', 400);
    if (g !== 'ok') throw new Error('주문 보호 장치 응답 이상');
    claimed = true;
    res = await (async () => { // everything after the claim returns a Response here, so the refresh below always runs
    token = { v: await kisToken(env) };
    const pf = await preflight(env, token, now);
    if (pf.why) return await refuse(pf.why);
    const { sum, keep } = pf; sumPage = sum;
    const batch = isSell ? preview.items.slice(0, capOf(env, 'exec', 'sell')) : preview.items, rest = preview.items.slice(batch.length); // sells beyond the first batch continue in the alarm (stage); buys: <= MAX_LEGS, all of them
    noRefresh = batch.length > REFRESH_LEGS; // legs handled (rejected or skipped ones and refusals cost reads too), not only the accepted ones
    const f = await checkLegs(env, token, batch, { sell: isSell, market, keep, now, trk }); // read-only: open orders, balance, quotes, buying power
    if (f.error) return await refuse(f.error);
    const all = f.items.length === batch.length, rebal = isSell && preview.kind === 'rebal', buys = rebal ? preview.buys || [] : [], word = isSell ? '매도' : '매수';
    // stage (rebalancing): written BEFORE the first sell POST, with the exact legs in flight, so a request that dies after a sell is resumed (and resolved) by the refresh; a failed write = no order
    const t = clock().getTime(), stage = rebal && all && (buys.length || rest.length) ? { id: preview.id, date: kstDate(now), ...(market ? { market: true } : {}), k: 0, sells: [], tot: { sell: preview.items.length, buy: buys.length }, rest: { sell: preview.items, buy: buys },
      fly: { k: 0, side: 'sell', n: batch.length, legs: f.items.map(({ code, name, qty, price }) => ({ code, name, qty, price })), t, hms: kstHms(t - 120e3) } } : null;
    if (stage) await stageSave(env, stage);
    const P = await postLegs(env, token, f.items, { sell: isSell, market, keep, clock, left: f.cash });
    armed = P.armed;
    const { submitted, unknown } = P, lines = [...f.skipped, ...P.lines], ok = all && !P.bad;
    const [, tracked] = await Promise.all([env.KIS_CACHE.delete('order:preview').catch(() => {}), trackOrders(env, now, [...submitted, ...unknown])]);
    const rebalSells = isSell && submitted.length > 0;
    let chain = false, resumes = false; // chain: the stage goes on (every leg of this batch accepted); resumes: its save failed but the k=0 stage written before the POSTs is still in KV and the refresh resumes it
    if (stage && ok) {
      Object.assign(stage, { k: 1, sells: submitted, rest: { sell: rest, buy: buys } }); delete stage.fly;
      try { await stageSave(env, stage); chain = true; } catch { resumes = true; lines.push('이어서 주문 저장 실패 — 다음 갱신 때 이어서 주문'); }
    }
    if (rest.length) lines.push(`${word} ${submitted.length}/${preview.items.length} 접수`);
    if (!chain && !resumes) {
      if (stage) await env.KIS_CACHE.delete(CHAIN);
      if (buys.length) lines.push('매수 안 함 — 매도 접수 미완료');
      if (rest.length) lines.push(leftLine(rest));
    }
    const shown = rebalSells && !chain && !resumes ? [...lines, '매도 접수됨 — 체결 후 리밸런싱 미리보기를 다시 누르세요'] : lines;
    const shownSegs = [...(rebalSells ? [seg(`리밸런싱 1단계 · ${market ? '시장가 ' : ''}매도 접수 ${submitted.length}건 · ${hhmm(now)}`), ...shown.map(line)] : noteSegs(now, market ? '시장가 결과' : '결과', shown, pre)), ...(chain ? [] : await fillSegs(env, token, now, undefined, tracked === undefined ? trk : tracked, true))]; // chain: the in-request wait + buy step (chainStep) renders the fill lines itself; tracking already in hand: no re-read.
    await quietCallout(env, shownSegs);
    if (chain) { const cs = await chainStep(env, token, stage, now, clock, keep, shownSegs); lines.push(...cs.lines); wake = cs.wake; } // wake: the next batch is due in seconds
    noRefresh ||= chain;
    extra = `[주문 ${hhmm(now)}] ${lines.join(' / ')}`;
    await notion(env, 'PATCH', `/pages/${SUMMARY_PAGE}`, { properties: { '메시지': rt([txt(sum.properties['메시지']?.rich_text), extra].filter(Boolean).join(' / ')) } }).catch(() => {});
    return Response.json({ ok: true, results: lines });
    })();
  } catch (e) {
    await quietCallout(env, noteSegs(now, '오류', ['주문 안 함 또는 결과 불명: ' + errMsg(e, 120)], pre));
    res = orderErr(e);
  } finally {
    if (claimed) await guardCall(env, '/release', '', armed ? `&alarm=${wake || 90000}` : '').catch(() => {}); // free the guard BEFORE the slow refresh (a lost release expires after 60s); the alarm = next stage batch (wake) or the fill re-check
  }
  if (claimed && !noRefresh) { // (a chained or multi-order execute skips it: its subrequest budget is spent, the next cron/refresh does it) refresh cash/holdings; its failure never touches the order result shown
    const p = guarded(env, token || undefined, extra ? [extra] : undefined, extra ? sumPage : undefined, true).catch(() => {});
    if (ctx?.waitUntil) ctx.waitUntil(p); else await p;
  }
  return res;
}

async function authorized(req, env) {
  const a = new TextEncoder().encode(req.headers.get('X-Webhook-Secret') || ''), b = new TextEncoder().encode(env.WEBHOOK_SECRET || '');
  return b.length > 0 && a.length === b.length && crypto.subtle.timingSafeEqual(a, b);
}

export default {
  async fetch(req, env, ctx) {
    if (req.method !== 'POST') return new Response('method not allowed', { status: 405 });
    if (!(await authorized(req, env))) return new Response('unauthorized', { status: 401 });
    const u = new URL(req.url);
    if (u.pathname === ROUTES.preview) return orderPreview(env);
    if (u.pathname === ROUTES.rebal) return rebalPreview(env);
    if (u.pathname === ROUTES.execute) return orderExecute(env, new Date(), () => new Date(), ctx);
    if (u.pathname === ROUTES.market) return orderExecute(env, new Date(), () => new Date(), ctx, true);
    if (u.pathname !== ROUTES.refresh) return new Response('not found', { status: 404 });
    const res = await guarded(env);
    if (u.searchParams.get('snapshot') === '1') await armSnap(env); // test path, behind the secret: same as the cron (snapshot in its own alarm)
    return res;
  },
  // cron (wrangler.toml): weekdays every 5 min over KST market hours
  // second cron (minutes = 1 mod 5): the extra accounts' balances, an invocation of its own (no holiday check: a skipped run would make the balances look stale)
  async scheduled(event, env, ctx) {
    if (isExtrasSlot(event.scheduledTime)) { ctx.waitUntil(extrasRun(env)); return; }
    const t = new Date(event.scheduledTime); // UTC 06:30 and 06:45 (KST 15:30/15:45) also snapshot; the later run overwrites (idempotent)
    ctx.waitUntil((async () => {
      const token = await kisToken(env).then(v => ({ v }), () => null); // one lookup shared by the open-day check and the run (null: run reports the failure)
      if (!(await isOpenDay(env, t, token))) return;
      await guarded(env, token || undefined);
      if (snapRun(t)) await armSnap(env); // the snapshot runs in its own alarm invocation (Workers Free: 50 subrequests each); the fill want armed by guarded() is separate
    })());
  },
};

// KRX trading day / month end. KIS asks for at most ~1 chk-holiday call/day: one KV key hol:<d> = {open:'Y'|'N'|'U', me:'T'|'F'|'U'}.
// Good answers live 48h; errors/unknown are cached 10 min as U so a 5-minute cron does not retry on every run. Never throws.
export async function holiday(env, token, d) {
  const hit = await env.KIS_CACHE.get(`hol:${d}`);
  if (hit) try { return JSON.parse(hit); } catch {}
  if (!token) return { open: 'U', me: 'U' }; // no token: not cached, a later run retries
  let v = { open: 'U', me: 'U' }, ttl = 600;
  try {
    const { j } = await kisGet(env, token, '/uapi/domestic-stock/v1/quotations/chk-holiday', 'CTCA0903R', { BASS_DT: d, CTX_AREA_NK: '', CTX_AREA_FK: '' });
    const rows = j.output || [], row = rows.find(o => o.bass_dt === d), m = isMonthEnd(d, rows);
    v = { open: row?.opnd_yn === 'Y' || row?.opnd_yn === 'N' ? row.opnd_yn : 'U', me: m == null ? 'U' : m ? 'T' : 'F' };
    if (v.open !== 'U' && v.me !== 'U') ttl = 172800;
  } catch (e) { console.log('holiday check failed', em(e)); }
  await env.KIS_CACHE.put(`hol:${d}`, JSON.stringify(v), { expirationTtl: ttl }).catch(() => {});
  return v;
}

// Fails open (U counts as open): a missed refresh is worse than one flat chart point on a holiday.
export async function isOpenDay(env, t, token) {
  return (await holiday(env, token, d8(kstDate(t)))).open !== 'N';
}

// snapshot only at UTC 06:30 and 06:45 (KST 15:30/15:45) of the */5 cron; the later run overwrites (idempotent)
export const snapRun = t => t.getUTCHours() === 6 && (t.getUTCMinutes() === 30 || t.getUTCMinutes() === 45);

async function guarded(env, token, extra, sum, afterExecute) { // afterExecute: no row ops (the execute rendered the card; an alarm re-checks fills ~90s later). Otherwise the fill/chain work (refreshFill) runs in an alarm ~1s later: its own subrequest budget
    // shortcut: KV get-then-put is not atomic, so two near-simultaneous calls can both pass; fine for a single-user button
    if (await env.KIS_CACHE.get('lock')) {
      return Response.json({ ok: false, error: '이미 갱신 중' }, { status: 409 });
    }
    await env.KIS_CACHE.put('lock', '1', { expirationTtl: 60 });
    try {
      const out = await run(env, token, extra, sum, afterExecute);
      if (!afterExecute) await guardCall(env, '/arm', '', '&ms=1000').catch(() => {});
      return Response.json({ ok: true, ...out });
    } catch (e) {
      let msg = errMsg(e, 200);
      const nn = await notify(env, 'fail', new Date(), `갱신 실패: ${msg.slice(0, 100)}`); if (nn) msg = `${msg} / ${nn}`.slice(0, 300);
      try {
        await notion(env, 'PATCH', `/pages/${SUMMARY_PAGE}`, { properties: {
          '판정': { select: { name: '오류' } }, '메시지': rt(msg), '갱신 시각': { date: { start: new Date().toISOString() } } } });
      } catch {}
      return Response.json({ ok: false, error: msg }, { status: 500 });
    } finally {
      await env.KIS_CACHE.delete('lock').catch(() => {});
    }
}
