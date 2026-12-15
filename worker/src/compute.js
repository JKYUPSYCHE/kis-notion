// Pure compute: weights, judgement, buy plan. No I/O.
// rows: [{target, price|null, qty}]  (price null => row skipped)
// cash: deposit (spendable). budget: extra money not yet deposited (won, usually 0).
const MAX_STEPS = 10000; // shortcut: greedy is one share per step; huge budgets stop here (reported as truncated), upgrade to water-filling if needed
// cashExtra = deposits of view-only accounts (counted in total only, never spendable). row.extra = eval held outside the ISA ticker (other accounts / included codes), counted in the row's weight.
export function compute({ rows, cash = 0, budget = 0, keep = 0, tolPp = 5, cashExtra = 0 }) {
  const bad = [['cash', cash], ['budget', budget], ['keep', keep], ['tolPp', tolPp], ['cashExtra', cashExtra]].find(([, v]) => !Number.isFinite(v));
  if (bad) throw new Error(`invalid number: ${bad[0]}`);
  const seen = new Set();
  rows = rows.map(r => { // a repeated code is skipped so the holding is not counted twice
    const dup = r.code != null && r.code !== '' && seen.has(r.code);
    if (r.code) seen.add(r.code);
    return dup ? { ...r, price: null, dup: true, extra: 0 } : r;
  });
  rows.forEach((r, i) => {
    if (!Number.isFinite(r.target) || !Number.isFinite(r.qty) || (r.price != null && !Number.isFinite(r.price)) || (r.extra != null && !Number.isFinite(r.extra))) throw new Error(`invalid number: row ${i}`);
  });
  const rowEval = rows.map(r => (r.price == null ? 0 : r.price * r.qty) + (r.extra ?? 0)); // what is held elsewhere counts even when the ISA ticker has no price (order paths refuse such a row separately)
  const stockEval = rowEval.reduce((a, b) => a + b, 0);
  const total = stockEval + cash + cashExtra;
  const out = rows.map((r, i) => {
    if (r.price == null) return { eval: null, weight: null, diffPp: null, status: null, buyQty: 0, buyAmt: 0 };
    const weight = stockEval > 0 ? rowEval[i] / stockEval : 0; // weights over invested money only (cash excluded)
    const diffPp = (weight - r.target) * 100;
    const status = diffPp > tolPp ? '초과' : diffPp < -tolPp ? '부족' : '정상';
    return { eval: rowEval[i], weight, diffPp, status, buyQty: 0, buyAmt: 0 };
  });
  // Buy plan: greedy, most-underweight (won) first; buy only while a share reduces |gap|.
  // goal = the invested total once the spendable cash (minus keep) and any extra budget are invested
  let left = Math.max(0, cash - Math.max(0, keep)) + Math.max(0, budget); // keep = cash the user holds back
  const base = stockEval + left, goal = base;
  let truncated = true;
  for (let step = 0; step < MAX_STEPS; step++) {
    let best = -1, bestGap = 0;
    rows.forEach((r, i) => {
      if (r.price == null || !(r.price > 0) || r.price > left) return;
      const gap = r.target * goal - (rowEval[i] + out[i].buyAmt);
      if (gap >= r.price / 2 && gap > bestGap) { best = i; bestGap = gap; }
    });
    if (best < 0) { truncated = false; break; }
    out[best].buyQty++; out[best].buyAmt += rows[best].price; left -= rows[best].price;
  }
  const verdict = out.some(o => o.status === '초과' || o.status === '부족') ? '리밸런싱 필요' : '정상';
  if (!Number.isFinite(total) || !Number.isFinite(stockEval)) throw new Error('invalid number: total');
  return { rows: out, truncated, dups: rows.map(r => !!r.dup), stockEval, total, base, verdict, leftover: left };
}

// Daily snapshot math. prev = {total, purchase, cash, cum} of the latest earlier row, or null for the first row.
// flow = delta(purchase + cash) vs prev row - realized P/L since prev row (KIS TTTC8708R tot_rlzt_pfls, net of fees/taxes;
// buy-day fees show up as negative realized P/L, so subtracting it also cancels them).
// shortcut: dividends, distributions and interest still count as flow (KIS has no deposit/withdrawal history for domestic stock).
// realized = null means the fetch failed: fall back to the plain delta estimate and report fallback:true.
// flowAdj: accounts that entered (+ their unrealized P/L) or left (- theirs) since prev: their whole balance is a flow, not a return.
export function snapshotMath({ total, stockEval, purchase, cash, prev, realized = null, flowAdj = 0 }) {
  for (const [k, v] of Object.entries({ total, stockEval, purchase, cash })) if (!Number.isFinite(v)) throw new Error(`invalid number: ${k}`);
  const pnl = stockEval - purchase, pnlRate = purchase > 0 ? pnl / purchase : null;
  if (realized != null && !Number.isFinite(realized)) throw new Error('invalid number: realized');
  if (!Number.isFinite(flowAdj)) throw new Error('invalid number: flowAdj');
  if (!prev) return { flow: 0, daily: 0, cum: 0, pnl, pnlRate, fallback: false };
  for (const [k, v] of Object.entries(prev)) if (!Number.isFinite(v)) throw new Error(`invalid number: prev.${k}`);
  const flow = purchase + cash - (prev.purchase + prev.cash) - (realized ?? 0) + flowAdj;
  // prev total <= 0: return cannot be measured, treat the day as 0 instead of dividing
  const daily = prev.total > 0 ? (total - flow) / prev.total - 1 : 0;
  // daily <= -1 would zero the cumulative chain for good; refuse so the snapshot fails visibly instead
  if (!Number.isFinite(daily) || daily <= -1) throw new Error('invalid daily return');
  return { flow, daily, cum: (1 + prev.cum) * (1 + daily) - 1, pnl, pnlRate, fallback: realized == null };
}

// Index cumulative return vs the first recorded level; null if either level is missing or first <= 0.
export function indexCum(level, first) {
  if (level == null || first == null) return null;
  if (!Number.isFinite(level) || !Number.isFinite(first)) throw new Error('invalid number: index level');
  return first > 0 ? level / first - 1 : null;
}

// Cumulative realized P/L: realizedCum is the whole-period figure from KIS (0 on the first row); null (fetch failed) carries
// the previous row's value (null -> 0). 누적 손익 = unrealized pnl + cumulative realized.
export function profitCum({ realizedCum, prevRealizedCum, pnl }) {
  for (const [k, v] of Object.entries({ pnl, realizedCum: realizedCum ?? 0, prevRealizedCum: prevRealizedCum ?? 0 })) if (!Number.isFinite(v)) throw new Error(`invalid number: ${k}`);
  const cum = realizedCum ?? prevRealizedCum ?? 0;
  return { realizedCum: cum, totalPnl: pnl + cum, carried: realizedCum == null };
}

// 원금 = prev row's 원금 + today's net inflow; no usable prev (first row, or column still empty) -> today's total assets.
export function principal({ prev, flow, total }) {
  for (const [k, v] of Object.entries({ flow, total, prev: prev ?? 0 })) if (!Number.isFinite(v)) throw new Error(`invalid number: ${k}`);
  return prev == null ? total : prev + flow;
}

// Last KRX trading day of the month? today 'YYYYMMDD'; rows = chk-holiday output [{bass_dt, opnd_yn}].
// true/false, or null when the list does not reach the calendar month end (cannot tell).
export function isMonthEnd(today, rows) {
  const ym = today.slice(0, 6), y = +today.slice(0, 4), mo = +today.slice(4, 6);
  const last = ym + String(new Date(Date.UTC(y, mo, 0)).getUTCDate()).padStart(2, '0');
  const inMonth = (rows || []).filter(r => String(r.bass_dt).startsWith(ym));
  if (inMonth.some(r => r.bass_dt > today && r.opnd_yn === 'Y')) return false;
  return inMonth.some(r => r.bass_dt >= last) ? true : null;
}

// Annualized return lines for the dashboard. perf = {cum, firstDate, lastDate, xirr?} (YYYY-MM-DD, cum = TWR cumulative, xirr = annual money-weighted rate).
// null = omit the line (missing/invalid perf). <365 days: no number. CAGR = (1+cum)^(365/days) - 1, first row day = day 0.
const perfDays = perf => {
  const t0 = Date.parse(perf?.firstDate), t1 = Date.parse(perf?.lastDate);
  return Number.isFinite(t0) && Number.isFinite(t1) && t1 >= t0 ? Math.round((t1 - t0) / 86400e3) : null;
};
const pctOf = x => Math.round(x * 1000) / 10, sgn = v => (v > 0 ? '+' : v < 0 ? '-' : ''); // 1 decimal, in %
const rateMain = a => ({ color: a > 0 ? 'red' : a < 0 ? 'blue' : 'default', main: `${a > 0 ? '▲' : a < 0 ? '▼' : '–'} ${sgn(a)}${Math.abs(a).toFixed(1)}%` });
export function annualLine(perf) {
  if (!perf || !Number.isFinite(perf.cum) || perf.cum < -1) return null;
  const days = perfDays(perf);
  if (days == null) return null;
  if (days < 365) return { color: 'default', main: `집계 중 (${days}/365일)`, tail: '' };
  const a = pctOf((1 + perf.cum) ** (365 / days) - 1), c = pctOf(perf.cum);
  if (!Number.isFinite(a) || !Number.isFinite(c)) return null;
  return { ...rateMain(a), tail: ` · 누적 ${sgn(c)}${Math.abs(c).toFixed(1)}% (기록 ${days}일)` };
}
// Money-weighted line from perf.xirr (a rate, e.g. 0.12). Missing/non-finite xirr = null (line omitted), never NaN.
export function xirrLine(perf) {
  const days = perfDays(perf);
  if (days == null) return null;
  if (days < 365) return { color: 'default', main: `집계 중 (${days}/365일)`, tail: '' };
  const a = typeof perf.xirr === 'number' ? pctOf(perf.xirr) : NaN; // null would pass as 0
  return Number.isFinite(a) ? { ...rateMain(a), tail: '' } : null;
}

// XIRR: annual rate r with sum cf_i / (1+r)^(t_i/365) = 0. cfs = [{t: days from day 0, cf}]. null when there is no sign change,
// a value is not finite, or no root lies in (-99.99%, +100000%). Bisection (many roots are possible with withdrawals: returns one in the bracket).
export function xirr(cfs) {
  if (!Array.isArray(cfs) || cfs.length < 2 || !cfs.every(c => c && Number.isFinite(c.t) && c.t >= 0 && Number.isFinite(c.cf))) return null;
  const g = r => cfs.reduce((a, c) => a + c.cf * (1 + r) ** (-c.t / 365), 0);
  let lo = -0.9999, hi = 1000, glo = g(lo), ghi = g(hi);
  if (!cfs.some(c => c.cf < 0) || !cfs.some(c => c.cf > 0) || !Number.isFinite(glo) || !Number.isFinite(ghi) || (glo > 0) === (ghi > 0)) return null;
  for (let i = 0; i < 300 && hi - lo > 1e-12; i++) { // 300 = safety cap
    const mid = (lo + hi) / 2, gm = g(mid);
    if (!Number.isFinite(gm)) return null;
    if ((gm > 0) === (glo > 0)) lo = mid; else hi = mid;
  }
  const r = (lo + hi) / 2;
  return Number.isFinite(r) ? r : null;
}
// h = {d0, t0, f: {date: flow|null}} (day-0 date, its 총자산, net inflow per later day); last = {date, total}. Any missing flow -> null.
export function flowXirr(h, last) {
  const t = d => (Date.parse(d) - Date.parse(h?.d0)) / 86400e3;
  if (!h || !fin(h.t0) || !(h.t0 > 0) || !fin(last?.total) || !h.f || !(t(last.date) > 0)) return null;
  const cfs = [{ t: 0, cf: -h.t0 }];
  for (const [d, v] of Object.entries(h.f)) { if (d <= h.d0 || d > last.date) continue; if (!fin(v)) return null; if (v) cfs.push({ t: t(d), cf: -v }); }
  cfs.push({ t: t(last.date), cf: last.total });
  return xirr(cfs);
}

const fin = v => typeof v === 'number' && Number.isFinite(v); // a real finite number (null/undefined/NaN/strings are not)
// Daily risk columns, derived only from the previous row + today (a rerun gives the same result).
// prev = {cum, peak, mdd, n, sum, sumsq} of the latest earlier row (nulls allowed), or null for the first row. cum/daily may be null.
// Old rows without the new columns are seeded from their 누적 수익률. 변동성 = sample stdev of daily returns x sqrt(252), only from 20 observations.
// mddDate = day the current MDD was first reached (null while MDD is 0 or unknown); prev.date/dd/mddDate seed it for rows written before the column.
export function perfCols({ prev, cum, daily, today }) {
  for (const [k, v] of Object.entries({ cum, daily })) if (v != null && !fin(v)) throw new Error(`invalid number: ${k}`);
  const pc = prev && fin(prev.cum) ? prev.cum : 0, seed = prev ? Math.max(1, 1 + pc) : 1;
  const peak0 = prev && fin(prev.peak) ? prev.peak : seed;
  const mdd0 = prev && fin(prev.mdd) ? prev.mdd : prev ? Math.min(0, (1 + pc) / peak0 - 1) : 0;
  let mddDate = prev?.mddDate ?? (prev && fin(prev.mdd) && prev.mdd < 0 && prev.dd === prev.mdd ? prev.date ?? null : null);
  let peak = peak0, dd = null, mdd = mdd0;
  if (cum != null) { peak = Math.max(peak0, 1 + cum); dd = (1 + cum) / peak - 1; if (dd < mdd0) { mdd = dd; mddDate = today ?? null; } }
  if (!(mdd < 0)) mddDate = null;
  const has = daily != null, v = k => (prev && fin(prev[k]) ? prev[k] : 0);
  const n = v('n') + (has ? 1 : 0), sum = v('sum') + (has ? daily : 0), sumsq = v('sumsq') + (has ? daily * daily : 0);
  const vol = n >= 20 ? Math.sqrt(Math.max(0, (sumsq - sum * sum / n) / (n - 1)) * 252) : null; // max(0): float error can make the variance a tiny negative
  return { peak, dd, mdd, mddDate, n, sum, sumsq, vol };
}

// Monthly rows from daily rows [{date 'YYYY-MM-DD', daily, flow, total, monthEnd}] (any order, today's values already merged in).
// Returns one entry per month in months ('YYYY-MM') that has rows: {month, twr, contrib, pnl, status, note}. Null stays null, never 0.
// The first record row (firstDate) has no daily return: its null is ignored. 투자 손익 = close - previous month close - contrib.
export function monthlyRows({ rows, firstDate, months }) {
  const rs = [...rows].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const inM = m => rs.filter(r => r.date.startsWith(m));
  const close = rr => { const ok = rr.filter(r => fin(r.total)); return (ok.filter(r => r.monthEnd).at(-1) ?? ok.at(-1))?.total ?? null; };
  return months.filter(m => inM(m).length).map(month => {
    const mr = inM(month), first = firstDate.slice(0, 7) === month;
    const twr = mr.every(r => r.date === firstDate || fin(r.daily)) ? mr.reduce((a, r) => a * (r.date === firstDate && !fin(r.daily) ? 1 : 1 + r.daily), 1) - 1 : null;
    const contrib = mr.every(r => fin(r.flow)) ? mr.reduce((a, r) => a + r.flow, 0) : null;
    const c1 = close(mr), c0 = first ? null : close(inM(shiftMonth(month, -1)));
    const pnl = contrib != null && c1 != null && c0 != null ? c1 - c0 - contrib : null;
    const closed = mr.some(r => r.monthEnd) || rs.some(r => r.date.slice(0, 7) > month);
    const note = [first && '첫 달', !closed && '진행 중', twr == null && '수익률 누락', contrib == null && '순납입액 누락', !first && contrib != null && pnl == null && '전월 말 자산 없음'].filter(Boolean).join(', ');
    return { month, twr, contrib, pnl, status: closed && !first && twr != null && contrib != null && pnl != null ? '확정' : '부분', note };
  });
}
// 'YYYY-MM' shifted by k months
export const shiftMonth = (m, k) => { const t = +m.slice(0, 4) * 12 + (+m.slice(5, 7) - 1) + k; return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, '0')}`; };

// Overview lines after 연평균: [{label, text, color}]; a missing/invalid value omits its line. Loss (negative) is blue.
export function perfLines(perf) {
  const out = [];
  if (!perf) return out;
  if (fin(perf.mdd) && perf.mdd <= 0) { // below display precision = 0, default color, no date
    const t = (perf.mdd * 100).toFixed(1), z = Number(t) === 0, d = /^\d{4}-\d\d-\d\d$/.test(perf.mddDate ?? '') ? perf.mddDate.split('-').map(Number).join('.') : null;
    out.push({ label: '최대 낙폭(MDD)  ', text: z ? '0.0%' : `${t}%`, color: z ? 'default' : 'blue', tail: !z && d ? ` (${d})` : '' });
  }
  if (fin(perf.vol) && perf.vol >= 0) out.push({ label: '연 변동성(Vol)  ', text: `${(perf.vol * 100).toFixed(1)}%`, color: 'default' });
  else if (perf.vol == null && Number.isInteger(perf.n) && perf.n >= 0 && perf.n < 20) out.push({ label: '연 변동성(Vol)  ', text: `집계 중 (${perf.n}/20거래일)`, color: 'default' });
  return out;
}

// ---- buy-order helpers (pure) ----
export const MAX_LEGS = 8; // orders per side per preview (= MAX_ROWS); larger previews run in batches (stage in index.js), each invocation tested <= 45 subrequests
export const PREVIEW_TTL_MS = 300e3;
export const CODE_RE = /^[0-9A-Z]{6}$/;
export const normOdno = s => String(s ?? '').replace(/^0+/, ''); // KIS order numbers differ by leading zeros between endpoints

// Items to order from a compute() result. Priority = most underweight in won (greedy's first pick).
// All buyable rows, full planned qty (the caller caps at MAX_LEGS). price = current price (limit price is added later from the tick).
export function pickItem({ rows, c }) {
  const cand = rows.map((r, i) => ({ r, o: c.rows[i], dup: c.dups[i] }))
    .filter(x => x.o.buyQty > 0 && !x.dup && CODE_RE.test(x.r.code) && x.r.price > 0)
    .sort((a, b) => (b.r.target * c.base - b.o.eval) - (a.r.target * c.base - a.o.eval));
  return cand.map(x => ({ code: x.r.code, name: x.r.name, qty: x.o.buyQty, price: x.r.price }));
}

// limit price = current + 1 tick; tick must be a positive integer (KIS aspr_unit) else null (no guessing)
export function limitPrice(price, tick) {
  return Number.isInteger(tick) && tick > 0 && Number.isFinite(price) && price > 0 ? price + tick : null;
}

// KST helpers: kst(t) = a Date whose UTC fields read as Korean time (t = Date or ms). kstDate 'YYYY-MM-DD', hhmm 'HH:MM', kstHms 'HHMMSS', d8 strips dashes.
export const kst = t => new Date(+t + 9 * 3600e3);
export const kstDate = (now = new Date()) => kst(now).toISOString().slice(0, 10);
export const hhmm = now => kst(now).toISOString().slice(11, 16);
export const kstHms = t => kst(t).toISOString().slice(11, 19).replace(/:/g, '');
export const d8 = s => s.replace(/-/g, '');
const kstMin = now => { const k = kst(now); return k.getUTCHours() * 60 + k.getUTCMinutes(); };
const weekdayWin = (now, from, to) => { const d = kst(now).getUTCDay(), m = kstMin(now); return d >= 1 && d <= 5 && m >= from && m < to; };

// KST weekday 09:00 <= t < 15:20
export const tradingWindow = now => weekdayWin(now, 540, 920);
// Market orders only 09:05 <= t < 15:15 KST weekdays: keeps clear of the opening and closing auctions
export const marketWindow = now => weekdayWin(now, 545, 915);
export const windowOk = (market, now) => (market ? marketWindow(now) : tradingWindow(now));
export const MARKET_DRIFT = 0.03;
// fresh quote p vs the preview price ref: true = moved more than 3% (or unusable): a market order must not go out
export const drifted = (ref, p) => !(p > 0) || !(ref > 0) || Math.abs(p - ref) / ref > MARKET_DRIFT;
// Market buy qty: planned qty capped by KIS 미수 없는 매수수량 (nrcvb) and by 97% of (deposit-buying-power - keep) at the fresh price. Integer math: no float edge.
export function marketBuyQty({ qty, price, cash, nrcvb, keep }) {
  const byCash = Math.floor(97 * (cash - Math.max(0, keep)) / (100 * price)), n = Math.min(qty, nrcvb, byCash);
  return Number.isInteger(n) && n > 0 ? n : 0;
}

// Checks that need no network. Returns a refusal reason or null.
export function checkPreview({ preview, used, now, market = false }) {
  if (!preview || !Array.isArray(preview.items) || !preview.id) return '미리보기가 없거나 만료됨 (이미 처리됐을 수 있음)';
  const kind = preview.kind ?? 'buy', sides = new Set(preview.items.map(i => i.side ?? 'buy')); // old previews have no kind/side = buy
  if (!['buy', 'rebal'].includes(kind) || sides.size > 1 || [...sides].some(x => x !== 'buy' && x !== 'sell') || (kind === 'buy' && sides.has('sell'))) return '미리보기 내용 이상';
  if (!(now.getTime() - preview.createdAt <= PREVIEW_TTL_MS) || now.getTime() < preview.createdAt) return '미리보기 만료 — 다시 미리보기';
  if (used) return '이미 사용된 미리보기';
  if (preview.items.length > MAX_LEGS) return `미리보기 내용 이상 (${MAX_LEGS}종목 초과)`;
  if (!preview.items.length || !preview.items.every(i => CODE_RE.test(i.code) && i.qty > 0 && i.price > 0 && Number.isInteger(i.qty))) return '미리보기 내용 이상';
  if (preview.buys !== undefined) { // rebal chain: planned buys placed after the sells fill
    const b = preview.buys;
    if (kind !== 'rebal' || !sides.has('sell') || !Array.isArray(b) || !b.length || !(preview.buyTotal > 0) || !b.every(i => CODE_RE.test(i.code) && i.qty > 0 && i.price > 0 && Number.isInteger(i.qty))) return '미리보기 내용 이상';
    if (b.length > MAX_LEGS) return `미리보기 내용 이상 (매수 ${MAX_LEGS}종목 초과)`;
  }
  if (!windowOk(market, now)) return market ? '시장가는 09:05~15:15에만' : '거래 시간 아님 (평일 09:00~15:20)';
  return null;
}

// Cash and price checks after re-fetch. prices: {code: current}. Returns {items, skipped, error}.
export function checkFunds({ preview, cash, keep, prices }) {
  const total = orderTotal(preview.items);
  if (!Number.isFinite(cash) || !Number.isFinite(keep) || !(total <= cash - Math.max(0, keep))) return { items: [], skipped: [], error: '예수금 부족 (현금 유지액 제외)' };
  const items = [], skipped = [];
  for (const i of preview.items) {
    const p = prices[i.code];
    if (!(p > 0) || p > i.price) skipped.push(`${i.name} 가격 변동, 다시 미리보기`); else items.push(i);
  }
  return { items, skipped, error: items.length ? null : skipped.join(' / ') };
}

// ---- rebalancing (pure) ----
// Sell limit = current - 1 tick (mirror of limitPrice); must stay > 0.
export function sellLimitPrice(price, tick) {
  return Number.isInteger(tick) && tick > 0 && Number.isFinite(price) && price - tick > 0 ? price - tick : null;
}
// At most MAX_LEGS orders per side: lists arrive sorted by priority; dropped = how many were cut (the caller shows a note, never silently).
export const capOrders = items => ({ kept: items.slice(0, MAX_LEGS), dropped: Math.max(0, items.length - MAX_LEGS) });
export const orderTotal = items => items.reduce((a, i) => a + i.qty * i.price, 0);

// Method A: only holdings outside tolerance (c.rows[i].status 초과/부족) move back to target, whole shares.
// avail = deposit - keep. Buys are funded from avail only (most underweight first); sells are the overweight excess.
// open = {sell:{code:qty}, buy:{code:qty}}: remaining qty of today's still-open orders; they count as already done (no double sell/buy).
// A row outside tolerance by less than one share cannot be acted on: it is ignored (subShare) and does not block buysOnly/noAction.
// buysOnly = no sells needed and every row within tolerance after the cash-funded buys. shortfall = full buy cost to target - avail (>= 0).
export function rebalPlan({ rows, c, avail, tolPp, open = {} }) {
  if (![avail, tolPp].every(Number.isFinite)) throw new Error('invalid number: rebal');
  const os = open.sell || {}, ob = open.buy || {};
  const sells = [], want = [], stuck = [], adj = new Map(), skip = new Set(); let subShare = false;
  rows.forEach((r, i) => {
    const o = c.rows[i];
    if (!o || c.dups[i] || !CODE_RE.test(r.code) || !(r.price > 0)) return;
    adj.set(i, ((ob[r.code] || 0) - (os[r.code] || 0)) * r.price);
    if (o.status === '정상') return;
    const gap = r.target * c.base - o.eval; // won; > 0 underweight (base = invested total after spending avail)
    const q = Math.floor(Math.abs(gap) / r.price), base = { i, code: r.code, name: r.name, price: r.price };
    if (q === 0) { subShare = true; skip.add(i); return; }
    if (gap < 0 && !(r.qty > 0)) { stuck.push({ code: r.code, name: r.name }); return; } // overweight held outside the ISA only: nothing to sell here. Stays outside tolerance (not noAction / buysOnly); the preview lists it as a remaining gap. Impossible without extra holdings
    // direction from the gap vs base, not from status: a row over target by weight can still be under target once the spendable cash is invested
    if (gap < 0) { const n = Math.min(q, r.qty) - (os[r.code] || 0); if (n > 0) sells.push({ ...base, qty: n, gap }); }
    else { const n = q - (ob[r.code] || 0); if (n > 0) want.push({ ...base, qty: n, gap }); }
  });
  sells.sort((a, b) => a.gap - b.gap); want.sort((a, b) => b.gap - a.gap);
  let left = Math.max(0, avail); const buys = [];
  for (const w of want) { const n = Math.min(w.qty, Math.floor(left / w.price)); if (n > 0) { buys.push({ ...w, qty: n }); left -= n * w.price; } }
  const fullCost = want.reduce((a, w) => a + w.qty * w.price, 0), got = new Map(buys.map(b => [b.i, b.qty * b.price]));
  const within = rows.every((r, i) => { const o = c.rows[i]; if (!o || o.eval == null || c.dups[i] || skip.has(i)) return true;
    return !(c.base > 0) || Math.abs((o.eval + (adj.get(i) || 0) + (got.get(i) || 0)) / c.base - r.target) * 100 <= tolPp + 1e-9; }); // base 0: nothing invested, nothing to judge
  const strip = ({ i, gap, ...x }) => x;
  return { sells: sells.map(strip), buys: buys.map(strip), buysOnly: !sells.length && within, shortfall: Math.max(0, fullCost - Math.max(0, avail)),
    noAction: !sells.length && !buys.length && within, subShare, stuck };
}

// Sell-side re-check at execute time. held {code: qty} from a fresh balance, prices {code: current}. Skips on short holding or a price
// that fell below the stored limit (mirror of the buy drift check); market: moved more than 3% either way. Returns {items, skipped, error}.
export function checkSells({ preview, held, prices, market = false }) {
  const items = [], skipped = [];
  for (const i of preview.items) {
    const h = held[i.code], p = prices[i.code];
    if (!(h >= i.qty)) skipped.push(`${i.name} 보유 수량 부족 (보유 ${Number.isFinite(h) ? h : 0}주), 주문 안 함`);
    else if (market ? drifted(i.price, p) : !(p > 0) || p < i.price) skipped.push(`${i.name} 가격 변동${market ? ' 3% 초과' : ''}, 다시 미리보기`);
    else items.push(i);
  }
  return { items, skipped, error: items.length ? null : skipped.join(' / ') };
}

// Remaining qty of tracked orders that may still be open (unfilled, uncancelled). A missing/unreadable row counts as fully open (conservative).
export function openOrders(orders, rows) {
  const out = [];
  for (const o of orders) {
    const r = o.odno ? rows.find(x => normOdno(x.odno) === normOdno(o.odno)) : undefined, f = Number(r?.tot_ccld_qty);
    if (r?.cncl_yn === 'Y') continue;
    const rem = r && Number.isFinite(f) && f >= 0 ? o.qty - Math.min(f, o.qty) : o.qty;
    if (rem > 0) out.push({ ...o, rem });
  }
  return out;
}
// every order fully filled (a cancelled or unseen order is not "filled")
export function sellsFilled(orders, rows) {
  return orders.length > 0 && orders.every(o => { const r = o.odno ? rows.find(x => normOdno(x.odno) === normOdno(o.odno)) : undefined; return r && r.cncl_yn !== 'Y' && Number(r.tot_ccld_qty) >= o.qty; });
}
// KST >= 15:15: no new deferred stage any more
export const afterCutoff = now => kstMin(now) >= 915;

// Fill-progress lines for tracked orders. orders [{odno,name,side,qty}], rows = KIS daily fills [{odno,tot_ccld_qty,cncl_yn,avg_prvs,tot_ccld_amt}].
// done = every order filled or cancelled (stop tracking). A tracked order missing from rows stays open.
export function fillLines(orders, rows) {
  let done = true;
  const lines = orders.map(o => {
    const side = o.side === 'sell' ? '매도' : '매수', r = o.odno ? rows.find(x => normOdno(x.odno) === normOdno(o.odno)) : undefined, f = Number(r?.tot_ccld_qty);
    if (o.unknown) { done = false; return `${o.name} ${side} · 결과 불명 — 증권사 앱 확인`; }
    if (!r || !Number.isFinite(f) || f < 0) { done = false; return `${o.name} ${side} · 체결 확인 안 됨`; }
    const avg = f > 0 ? Number(r.avg_prvs) || Number(r.tot_ccld_amt) / f : 0, px = avg > 0 ? ` · 평균 ₩${Math.round(avg).toLocaleString('en-US')}` : ''; // avg_prvs = 체결평균가
    if (r.cncl_yn === 'Y') return `${o.name} ${side} · 체결 ${Math.min(f, o.qty)}/${o.qty}주${px} · 취소`;
    const st = f >= o.qty ? '완료' : f > 0 ? '일부' : '미체결'; if (st !== '완료') done = false;
    return `${o.name} ${side} · 체결 ${Math.min(f, o.qty)}/${o.qty}주${px} · ${st}`;
  });
  return { lines, done };
}

// Find the KIS daily-fill rows of an order whose number we do not have: same code, side, qty, not already tracked, ordered after o.hms (KST HHMMSS, optional).
// Fields (unverified live): pdno, sll_buy_dvsn_cd ('01' sell / '02' buy), ord_qty, ord_tmd, odno.
// all matching rows (exactly one = unambiguous)
export function matchOrderRows(o, rows, taken = new Set()) {
  const side = o.side === 'sell' ? '01' : '02';
  return rows.filter(r => r.pdno === o.code && r.sll_buy_dvsn_cd === side && Number(r.ord_qty) === o.qty && r.odno && !taken.has(normOdno(r.odno))
    && (!o.hms || !r.ord_tmd || String(r.ord_tmd) >= o.hms));
}

// ---- extra view-only accounts (ACCOUNTS secret = the list, one ACCT_<cano><prdt> secret per account = its keys) ----
export const ACCT_TYPES = { pension: '연금저축', irp: 'IRP' }; // balance API per type: pension = TTTC8434R (same as the ISA), irp = TTTC2208R (mapIrp)
export const MAX_ACCTS = 3;
export const ACCT_STALE_MS = 10 * 60e3; // a last-good balance older than this (inside the cron window) counts as stale
export const ORDER_MAX_AGE_MS = 60 * 60e3; // previews refuse when an extra account's last-good balance is older than this
// KST weekday 09:10-16:00: while the 5-minute crons run (09:00-15:55). Outside it age alone is not "stale" (nothing refreshes then); a failed fetch always is.
export const cronWindow = now => weekdayWin(now, 550, 960);
// ACCOUNTS secret (JSON array of {name, type, cano, prdt}; each account's app key and secret live in its own secret ACCT_<cano><prdt>, see parseAcctKey) -> {accts, error?}. Any problem = every extra account ignored + ONE error line that names the entry and the reason, never a value.
// isa = {name, cano, prdt}: the ISA's own identity (names and account numbers must not repeat). Account identity = cano + prdt (one customer's accounts share the 8-digit cano).
const CTRL = /[\u0000-\u001f\u007f-\u009f]/, RESERVED = new Set(['__proto__', 'constructor', 'prototype']);
export function parseAccounts(raw, isa = {}) {
  const none = { accts: [] }, fail = error => ({ accts: [], error: 'ACCOUNTS ' + error });
  if (raw == null || String(raw).trim() === '') return none;
  let a; try { a = JSON.parse(raw); } catch { return fail('JSON 형식 오류'); } // the parser's own message quotes the text: not shown
  if (!Array.isArray(a)) return fail('배열이 아님');
  if (!a.length) return none;
  if (a.length > MAX_ACCTS) return fail(`${a.length}개 (최대 ${MAX_ACCTS}개)`);
  const low = s => String(s).toLowerCase(), names = new Set(['isa', low(isa.name ?? '')]), ids = new Map(isa.cano ? [[`${isa.cano}-${isa.prdt}`, 'ISA']] : []), accts = [];
  for (const [i, e] of a.entries()) {
    const nm = typeof e?.name === 'string' ? e.name.trim() : '', tag = `#${i + 1}${nm && nm.length <= 20 && !CTRL.test(nm) ? ` ${nm}` : ''}`; // names are trimmed; shown in errors only when plain
    if (!e || typeof e !== 'object' || Array.isArray(e)) return fail(`${tag}: 객체가 아님`);
    for (const f of ['name', 'type', 'cano', 'prdt']) if (typeof e[f] !== 'string' || !e[f].trim()) return fail(`${tag}: ${f} 없음 (문자열)`);
    if (!ACCT_TYPES[e.type]) return fail(`${tag}: type 알 수 없음 (${Object.keys(ACCT_TYPES).join('|')})`);
    if (nm.length > 20) return fail(`${tag}: name 20자 초과`);
    if (CTRL.test(nm) || RESERVED.has(nm)) return fail(`${tag}: name 사용 불가 (제어문자 또는 예약어)`);
    if (!/^\d{8}$/.test(e.cano)) return fail(`${tag}: cano 형식 오류 (숫자 8자리)`);
    if (!/^\d{2}$/.test(e.prdt)) return fail(`${tag}: prdt 형식 오류 (숫자 2자리)`);
    if (names.has(low(nm))) return fail(`${tag}: name 중복 (ISA와 다른 계좌 이름도 겹치면 안 됨)`);
    const id = `${e.cano}-${e.prdt}`;
    if (ids.has(id)) return fail(`${tag}: 계좌 중복 (${ids.get(id)}와 같은 cano+prdt)`);
    names.add(low(nm)); ids.set(id, nm);
    accts.push({ name: nm, type: e.type, label: ACCT_TYPES[e.type], cano: e.cano, prdt: e.prdt });
  }
  return { accts };
}
export const acctKeyName = a => `ACCT_${a.cano}${a.prdt}`; // the Worker secret holding {"app","secret"} of one account
// Worker secret ACCT_<cano><prdt> (JSON {"app","secret"}) -> {app, secret} or {err}. The error never quotes the value.
export function parseAcctKey(raw) {
  if (raw == null || String(raw).trim() === '') return { err: '앱 키 미등록' };
  let k; try { k = JSON.parse(raw); } catch { return { err: '앱 키 형식 오류' }; }
  const ok = v => typeof v === 'string' && /^[!-~]+$/.test(v);
  return k && ok(k.app) && ok(k.secret) ? { app: k.app, secret: k.secret } : { err: '앱 키 형식 오류' };
}
// KST weekday minutes right before a snapshot (15:30 / 15:45, see snapRun): the only extras-cron runs that fetch the pension accounts' realized P/L (the snapshot uses the one fetched with the balance it reads)
export const realizedRun = now => weekdayWin(now, 925, 930) || weekdayWin(now, 940, 945);
// Stored record of one account {ok: {at, cash, purchase, holdings}|null, err: {at, msg}|null} -> {have, at, failed, stale}.
// failed = the latest attempt failed (the balance is then the last good one); stale = failed, or old while the crons should be refreshing it.
export function acctState(rec, now) {
  const ok = rec?.ok, have = !!ok && Number.isFinite(ok.at) && Number.isFinite(ok.cash) && Number.isFinite(ok.purchase) && Array.isArray(ok.holdings);
  const failed = have && !!rec.err && !(rec.err.at < ok.at), old = have && cronWindow(now) && now - ok.at > ACCT_STALE_MS;
  return { have, at: have ? ok.at : null, failed, stale: failed || old };
}
// IRP balance (KIS 퇴직연금 잔고조회 TTTC2208R) -> {holdings, cash, purchase} in the same shape the pension accounts use.
// shortcut: unverified live. The field names below (output1 pdno/prdt_name/hldg_qty/evlu_amt/pchs_amt/prpr, output2 dnca_tot_amt) are from the KIS API docs, never checked against a real IRP account.
// Anything missing or non-numeric throws (the account then keeps its last good balance and the message says which field), never a guessed value. Upgrade: run once against the real account and fix the names here only.
export function mapIrp(output1, output2) {
  const o2 = Array.isArray(output2) ? output2[0] : output2, num = (v, f) => { const n = Number(v); if (v == null || v === '' || !Number.isFinite(n)) throw new Error(`IRP 응답 필드 확인 필요: ${f}`); return n; };
  if (!Array.isArray(output1)) throw new Error('IRP 응답 필드 확인 필요: output1');
  const cash = num(o2?.dnca_tot_amt, 'output2.dnca_tot_amt'), holdings = [];
  for (const h of output1) {
    const qty = num(h?.hldg_qty, 'hldg_qty'); if (qty === 0) continue;
    if (typeof h.pdno !== 'string' || !h.pdno) throw new Error('IRP 응답 필드 확인 필요: pdno');
    const evlu = num(h.evlu_amt, 'evlu_amt'), pchs = num(h.pchs_amt, 'pchs_amt'), p = Number(h.prpr);
    holdings.push({ pdno: h.pdno, prdt_name: String(h.prdt_name || h.pdno), hldg_qty: qty, prpr: p > 0 ? p : qty > 0 ? evlu / qty : NaN, evlu_amt: evlu, pchs_amt: pchs });
  }
  if (holdings.some(h => !(h.prpr > 0))) throw new Error('IRP 응답 필드 확인 필요: prpr');
  return { holdings, cash, purchase: holdings.reduce((a, h) => a + h.pchs_amt, 0) };
}
// 'A, b;c' -> ['A','B','C'] (포함 종목코드 cell)
export const inclCodes = s => [...new Set(String(s || '').toUpperCase().split(/[\s,;]+/).filter(Boolean))];
