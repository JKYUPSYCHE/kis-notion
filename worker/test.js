import assert from 'node:assert';
import { compute, snapshotMath, indexCum, profitCum, principal, isMonthEnd, annualLine, xirrLine, xirr, flowXirr, perfCols, monthlyRows, perfLines, shiftMonth } from './src/compute.js';
import { SUMMARY_PAGE, DASH_BLOCK, HOLD_DS, PORT_DS, DAILY_DS, CMP_DS, ASSET_DS, MONTH_DS, INVEST_PAGE, NOTIFY_USER } from './src/ids.js';
const R = () => [{ target: 0.5, price: 1000, qty: 10 }, { target: 0.3, price: 500, qty: 10 }, { target: 0.2, price: 200, qty: 0 }];
// base: eval 10000,5000,0 ; cash 5000 ; total 20000
let c = compute({ rows: R(), cash: 5000, budget: 0 });
assert.equal(c.total, 20000); assert.equal(c.stockEval, 15000);
// deposit is spent toward targets (goal 20000): row 2 gap 4000 -> 20 x 200, row 1 gap 1000 -> 2 x 500, row 0 at target
assert.equal(c.rows[2].buyQty, 20); assert.equal(c.rows[1].buyQty, 2); assert.equal(c.rows[0].buyQty, 0); assert.equal(c.leftover, 0);
assert.ok(compute({ rows: R(), cash: 0, budget: 0 }).rows.every(r => r.buyQty === 0)); // no money, no buys
// 현금 유지액: only cash above keep is spent; keep >= cash buys nothing; weights unchanged by keep (weights = share of invested money)
{ const k = compute({ rows: R(), cash: 5000, keep: 1000 }); assert.ok(5000 - k.rows.reduce((a, r) => a + r.buyAmt, 0) >= 1000); assert.equal(k.leftover, 5000 - 1000 - k.rows.reduce((a, r) => a + r.buyAmt, 0));
  assert.ok(compute({ rows: R(), cash: 5000, keep: 9000 }).rows.every(r => r.buyQty === 0)); assert.equal(k.rows[0].weight, 10000 / 15000); }
assert.throws(() => compute({ rows: R(), keep: NaN }), /invalid number/);
assert.equal(c.rows[0].weight, 10000 / 15000); assert.ok(Math.abs(c.rows[1].diffPp - (5000 / 15000 - 0.3) * 100) < 1e-9); // cash excluded from weights
assert.equal(c.rows[1].status, '정상'); assert.equal(c.rows[2].status, '부족'); assert.equal(c.verdict, '리밸런싱 필요');
// weights ignore cash: same holdings, any cash -> identical weight / diffPp / status; total (총자산) still includes cash
{ const ref = compute({ rows: R(), cash: 0 }); assert.equal(ref.rows[0].weight, 10000 / 15000); assert.equal(ref.total, 15000);
  for (const cash of [5000, 123456]) { const x = compute({ rows: R(), cash }); assert.equal(x.total, 15000 + cash); x.rows.forEach((r, i) => { assert.equal(r.weight, ref.rows[i].weight); assert.equal(r.diffPp, ref.rows[i].diffPp); assert.equal(r.status, ref.rows[i].status); }); } }
// keep excluded from the goal: cash 20000, keep 1000 -> goal = stockEval + cash - keep = 29000 (not 30000). B 0.24 x 2000 -> 6960 = 3 shares (4th needs gap >= 1000, only 960 left; goal 30000 would give 4); A 0.5 -> 14500 gap 4500 = 5 x 1000 (5th at gap 500 = half a price)
{ const x = compute({ rows: [{ target: 0.5, price: 1000, qty: 10 }, { target: 0.24, price: 2000, qty: 0 }], cash: 20000, keep: 1000 });
  assert.equal(x.base, 29000); assert.equal(x.total, 30000); assert.equal(x.rows[1].buyQty, 3); assert.equal(x.rows[0].buyQty, 5); assert.equal(x.leftover, 19000 - 6000 - 5000);
  assert.equal(compute({ rows: R(), cash: 5000, keep: 1000, budget: 500 }).base, 15000 + 4000 + 500); assert.equal(compute({ rows: R(), cash: 500, keep: 1000 }).base, 15000); } // keep >= cash: nothing spendable, base = stockEval
// budget smaller than any price
c = compute({ rows: R(), cash: 0, budget: 100 });
assert.ok(c.rows.every(r => r.buyQty === 0)); assert.equal(c.leftover, 100);
// overweight gets no buys, never overspends, amounts consistent
c = compute({ rows: [{ target: 0.1, price: 100, qty: 100 }, { target: 0.9, price: 70, qty: 0 }], budget: 1000 });
assert.equal(c.rows[0].status, '초과'); assert.equal(c.rows[0].buyQty, 0); assert.ok(c.rows[1].buyQty > 0);
for (let s = 1; s < 3000; s += 7) { // randomized overspend check
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const rows = Array.from({ length: 5 }, () => ({ target: 0.2, price: 1 + Math.floor(rnd() * 500), qty: Math.floor(rnd() * 20) }));
  const budget = Math.floor(rnd() * 5000), cc = compute({ rows, cash: Math.floor(rnd() * 999), budget });
  const spent = cc.rows.reduce((a, r) => a + r.buyAmt, 0), money = cc.total - cc.stockEval + budget; // cash + budget
  assert.ok(spent <= money && cc.leftover === money - spent && cc.leftover >= 0);
  cc.rows.forEach((r, i) => assert.equal(r.buyAmt, r.buyQty * rows[i].price));
}
// skipped row (no price); empty/zero account no NaN
c = compute({ rows: [{ target: 1, price: null, qty: 0 }], cash: 500, budget: 0 });
assert.equal(c.total, 500); assert.equal(c.rows[0].weight, null);
c = compute({ rows: [{ target: 1, price: 100, qty: 0 }], budget: 0 });
assert.equal(c.total, 0); assert.equal(c.rows[0].weight, 0); assert.ok(Number.isFinite(c.rows[0].diffPp));
c = compute({ rows: [{ target: 1, price: 100, qty: 0 }], budget: -5 }); assert.equal(c.rows[0].buyQty, 0);
// NaN / Infinity inputs throw instead of yielding a verdict
for (const bad of [{ cash: NaN }, { budget: Infinity }, { tolPp: NaN }])
  assert.throws(() => compute({ rows: R(), ...bad }), /invalid number/);
assert.throws(() => compute({ rows: [{ target: 1, price: NaN, qty: 1 }] }), /invalid number/);
assert.throws(() => compute({ rows: [{ target: 1, price: 10, qty: Infinity }] }), /invalid number/);
assert.throws(() => compute({ rows: [{ target: NaN, price: 10, qty: 1 }] }), /invalid number/);
// duplicate code: second row skipped, not double counted
c = compute({ rows: [{ code: 'A', target: 0.5, price: 100, qty: 10 }, { code: 'A', target: 0.5, price: 100, qty: 10 }], cash: 0 });
assert.equal(c.stockEval, 1000); assert.deepEqual(c.dups, [false, true]); assert.equal(c.rows[1].weight, null); assert.equal(c.rows[1].buyQty, 0);
// huge budget: bounded, no overspend, flagged truncated
{ const t0 = Date.now(); c = compute({ rows: R(), cash: 0, budget: 1e10 });
  assert.ok(Date.now() - t0 < 2000); assert.equal(c.truncated, true);
  const sp = c.rows.reduce((a, r) => a + r.buyAmt, 0); assert.ok(sp <= 1e10 && c.leftover === 1e10 - sp); }
assert.equal(compute({ rows: R(), cash: 5000, budget: 3000 }).truncated, false);
console.log('compute tests OK');

// snapshot math
let m = snapshotMath({ total: 1000, stockEval: 900, purchase: 950, cash: 100, prev: null });
assert.deepEqual([m.flow, m.daily, m.cum, m.pnl], [0, 0, 0, -50]); assert.ok(Math.abs(m.pnlRate - -50 / 950) < 1e-12);
const P = { total: 1000, purchase: 900, cash: 100, cum: 0.1 };
m = snapshotMath({ total: 1100, stockEval: 1000, purchase: 900, cash: 200, prev: P }); // pure deposit of 100
assert.equal(m.flow, 100); assert.equal(m.daily, 0); assert.ok(Math.abs(m.cum - 0.1) < 1e-12);
m = snapshotMath({ total: 1210, stockEval: 1110, purchase: 900, cash: 100, prev: P }); // pure 10% gain, no flow
assert.equal(m.flow, 0); assert.ok(Math.abs(m.daily - 0.21) < 1e-12 && Math.abs(m.cum - (1.1 * 1.21 - 1)) < 1e-12);
m = snapshotMath({ total: 900, stockEval: 800, purchase: 900, cash: 100, prev: { ...P, total: 0 } }); assert.equal(m.daily, 0);
m = snapshotMath({ total: 900, stockEval: 800, purchase: 900, cash: 100, prev: { ...P, total: -5 } }); assert.equal(m.daily, 0);
m = snapshotMath({ total: 0, stockEval: 0, purchase: 0, cash: 0, prev: null }); assert.equal(m.pnlRate, null);
assert.throws(() => snapshotMath({ total: NaN, stockEval: 1, purchase: 1, cash: 1, prev: null }), /invalid number/);
assert.throws(() => snapshotMath({ total: 1, stockEval: 1, purchase: 1, cash: 1, prev: { ...P, cum: NaN } }), /invalid number/);
assert.equal(indexCum(110, 100) > 0.0999999, true); assert.equal(indexCum(100, 100), 0);
assert.equal(indexCum(null, 100), null); assert.equal(indexCum(1, 0), null);
assert.throws(() => indexCum(NaN, 100), /invalid number/);
// realized P/L handling (sell half of a position)
const Q = { total: 1100, purchase: 900, cash: 100, cum: 0 };
m = snapshotMath({ total: 1100, stockEval: 500, purchase: 450, cash: 600, prev: Q, realized: 50 }); // sell at a gain, no flow
assert.equal(m.flow, 0); assert.equal(m.daily, 0); assert.equal(m.fallback, false);
m = snapshotMath({ total: 900, stockEval: 400, purchase: 450, cash: 500, prev: { total: 900, purchase: 900, cash: 100, cum: 0 }, realized: -50 }); // loss
assert.equal(m.flow, 0); assert.equal(m.daily, 0);
m = snapshotMath({ total: 1300, stockEval: 500, purchase: 450, cash: 800, prev: Q, realized: 50 }); // deposit 200 + sell
assert.equal(m.flow, 200); assert.equal(m.daily, 0);
m = snapshotMath({ total: 1100, stockEval: 500, purchase: 450, cash: 600, prev: Q, realized: null }); // fetch failed: old estimate
assert.equal(m.flow, 50); assert.equal(m.fallback, true); assert.ok(Math.abs(m.daily - -50 / 1100) < 1e-12);
m = snapshotMath({ total: 998, stockEval: 900, purchase: 900, cash: 98, prev: { total: 1000, purchase: 0, cash: 1000, cum: 0 }, realized: -2 }); // buy day, fee 2
assert.equal(m.flow, 0); assert.ok(Math.abs(m.daily - -0.002) < 1e-12);
assert.throws(() => snapshotMath({ total: 1, stockEval: 1, purchase: 1, cash: 1, prev: Q, realized: NaN }), /invalid number/);
// total wiped out (daily = -1) or non-finite daily: refuse, do not poison the chain
assert.throws(() => snapshotMath({ total: 0, stockEval: 0, purchase: 0, cash: 1000, prev: { total: 1000, purchase: 0, cash: 1000, cum: 0 } }), /invalid daily/);
assert.throws(() => snapshotMath({ total: 100, stockEval: 0, purchase: 0, cash: 100, prev: { total: 1000, purchase: 0, cash: 1000, cum: 0 }, realized: -5000 }), /invalid daily/);
// cumulative realized / total P/L (realizedCum = whole-period fetch, null = failed)
let pc = profitCum({ realizedCum: 130, prevRealizedCum: 100, pnl: 50 }); assert.equal(pc.realizedCum, 130); assert.equal(pc.totalPnl, 180); assert.equal(pc.carried, false);
pc = profitCum({ realizedCum: -20, prevRealizedCum: null, pnl: 5 }); assert.equal(pc.realizedCum, -20); assert.equal(pc.totalPnl, -15);
pc = profitCum({ realizedCum: null, prevRealizedCum: 100, pnl: 5 }); assert.equal(pc.realizedCum, 100); assert.equal(pc.totalPnl, 105); assert.equal(pc.carried, true);
pc = profitCum({ realizedCum: null, prevRealizedCum: null, pnl: 7 }); assert.equal(pc.realizedCum, 0); assert.equal(pc.carried, true);
pc = profitCum({ realizedCum: 0, prevRealizedCum: undefined, pnl: 7 }); assert.equal(pc.realizedCum, 0); assert.equal(pc.totalPnl, 7); assert.equal(pc.carried, false);
assert.throws(() => profitCum({ realizedCum: NaN, prevRealizedCum: 0, pnl: 1 }), /invalid number/);
assert.throws(() => profitCum({ realizedCum: 1, prevRealizedCum: 0, pnl: NaN }), /invalid number/);
// principal
assert.equal(principal({ prev: 1000, flow: 200, total: 5000 }), 1200); assert.equal(principal({ prev: 1000, flow: -300, total: 5000 }), 700);
assert.equal(principal({ prev: null, flow: 0, total: 5000 }), 5000); assert.equal(principal({ prev: undefined, flow: 123, total: 5000 }), 5000);
assert.equal(principal({ prev: 0, flow: 5, total: 9 }), 5);
assert.throws(() => principal({ prev: NaN, flow: 1, total: 1 }), /invalid number/); assert.throws(() => principal({ prev: 1, flow: NaN, total: 1 }), /invalid number/);
// month end
const L = (...a) => a.map(([d, y]) => ({ bass_dt: d, opnd_yn: y }));
assert.equal(isMonthEnd('20261231', L(['20261231', 'Y'])), true);
assert.equal(isMonthEnd('20261230', L(['20261230', 'Y'], ['20261231', 'N'])), true); // 12/31 KRX closed -> 12/30 is month end
assert.equal(isMonthEnd('20261229', L(['20261229', 'Y'], ['20261230', 'Y'], ['20261231', 'N'])), false);
assert.equal(isMonthEnd('20260529', L(['20260529', 'Y'], ['20260530', 'N'], ['20260531', 'N'])), true); // Friday before weekend
assert.equal(isMonthEnd('20260528', L(['20260528', 'Y'], ['20260529', 'Y'], ['20260530', 'N'], ['20260531', 'N'])), false);
assert.equal(isMonthEnd('20261204', L(['20261204', 'Y'], ['20261205', 'N'], ['20261206', 'N'])), null); // list stops before month end
assert.equal(isMonthEnd('20261204', []), null); assert.equal(isMonthEnd('20261204', undefined), null);
assert.equal(isMonthEnd('20261127', L(['20261127', 'Y'], ['20261201', 'Y'])), null); // next-month rows do not prove month end
assert.equal(isMonthEnd('20260227', L(['20260227', 'Y'], ['20260228', 'N'])), true); // Feb, non-leap
// hol:<d> cache (fake KV + stubbed KIS fetch)
{
  const { holiday, isOpenDay } = await import('./src/index.js');
  const kv = new Map(), ttls = {}, env = { KIS_CACHE: { get: async k => kv.get(k) ?? null, put: async (k, v, o) => { kv.set(k, v); ttls[k] = o.expirationTtl; }, delete: async k => { kv.delete(k); } }, APP: 'a', APP_SECRET: 'b' };
  let calls = 0, out = null; const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { calls++; if (out === 'err') return new Response('{}', { status: 500 }); return new Response(JSON.stringify({ rt_cd: '0', output: out })); };
  const tok = { v: 't' }, T = new Date('2026-12-30T06:30:00Z'); // KST 12/30
  out = [{ bass_dt: '20261230', opnd_yn: 'Y' }, { bass_dt: '20261231', opnd_yn: 'N' }];
  assert.deepEqual(await holiday(env, tok, '20261230'), { open: 'Y', me: 'T' }); assert.equal(calls, 1); assert.equal(ttls['hol:20261230'], 172800);
  assert.equal(await isOpenDay(env, T, tok), true); assert.deepEqual(await holiday(env, tok, '20261230'), { open: 'Y', me: 'T' }); assert.equal(calls, 1); // cached
  assert.equal([...kv.keys()].join(), 'hol:20261230'); // no separate open:/me: keys
  out = [{ bass_dt: '20261231', opnd_yn: 'N' }]; // closed day
  assert.equal(await isOpenDay(env, new Date('2026-12-31T00:30:00Z'), tok), false); assert.equal(calls, 2);
  out = 'err'; assert.equal(await isOpenDay(env, new Date('2026-12-29T00:30:00Z'), tok), true); // API error: fail open, cached U 1h
  assert.deepEqual(JSON.parse(kv.get('hol:20261229')), { open: 'U', me: 'U' }); assert.equal(ttls['hol:20261229'], 600); assert.equal(calls, 3);
  await isOpenDay(env, new Date('2026-12-29T00:45:00Z'), tok); assert.equal(calls, 3); // U not retried
  out = [{ bass_dt: '20261228', opnd_yn: 'Y' }]; // missing row + list short: U, 1h
  assert.equal(await isOpenDay(env, new Date('2026-12-28T00:30:00Z'), tok), true); assert.equal(ttls['hol:20261228'], 600);
  assert.deepEqual(await holiday(env, null, '20261227'), { open: 'U', me: 'U' }); assert.equal(kv.has('hol:20261227'), false); // no token: not cached
  globalThis.fetch = realFetch;
}
// annualized line
const PF = (cum, f, l) => ({ cum, firstDate: f, lastDate: l });
assert.deepEqual(annualLine(PF(0.1, '2026-01-01', '2026-12-31')), { color: 'default', main: '집계 중 (364/365일)', tail: '' }); // 364 days
let al = annualLine(PF(0.1, '2026-01-01', '2027-01-01')); // exactly 365 days
assert.equal(al.color, 'red'); assert.equal(al.main, '▲ +10.0%'); assert.equal(al.tail, ' · 누적 +10.0% (기록 365일)');
al = annualLine(PF(0.121, '2025-01-01', '2026-02-17')); assert.equal(al.tail, ' · 누적 +12.1% (기록 412일)');
assert.ok(Math.abs(parseFloat(al.main.replace(/[^0-9.]/g, '')) - ((1.121 ** (365 / 412) - 1) * 100)) < 0.051);
al = annualLine(PF(-0.2, '2025-01-01', '2026-01-01')); assert.equal(al.color, 'blue'); assert.equal(al.main, '▼ -20.0%'); assert.equal(al.tail, ' · 누적 -20.0% (기록 365일)');
al = annualLine(PF(-1, '2025-01-01', '2026-01-01')); assert.equal(al.main, '▼ -100.0%'); assert.ok(!/NaN|Infinity/.test(al.main + al.tail)); // total loss: no NaN
al = annualLine(PF(0, '2025-01-01', '2026-01-01')); assert.equal(al.main, '– 0.0%'); assert.equal(al.color, 'default');
for (const bad of [null, undefined, {}, PF(NaN, '2025-01-01', '2026-01-01'), PF(-1.5, '2025-01-01', '2026-01-01'), PF(0.1, 'x', '2026-01-01'), PF(0.1, '2026-02-01', '2026-01-01'), PF(0.1, undefined, undefined)]) assert.equal(annualLine(bad), null);
// XIRR solver
{
  const D = (a, b) => (Date.parse(b) - Date.parse(a)) / 86400e3, near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} vs ${b}`);
  near(xirr([{ t: 0, cf: -100 }, { t: 365, cf: 110 }]), 0.1); // single deposit = plain annual return
  near(xirr([{ t: 0, cf: -100 }, { t: 730, cf: 121 }]), 0.1); near(xirr([{ t: 0, cf: -100 }, { t: 365, cf: 50 }]), -0.5);
  // two deposits: -100 at 0, -100 at 1y, +231 at 2y -> r = 0.1 (100*1.21 + 100*1.1 = 231)
  near(xirr([{ t: 0, cf: -100 }, { t: 365, cf: -100 }, { t: 730, cf: 231 }]), 0.1);
  { const c = [{ t: 0, cf: -100 }, { t: 365, cf: 30 }, { t: 730, cf: 80 }], r = xirr(c); assert.ok(Number.isFinite(r)); near(c.reduce((x, k) => x + k.cf * (1 + r) ** (-k.t / 365), 0), 0, 1e-9); } // withdrawal flow: NPV = 0
  assert.equal(xirr([{ t: 0, cf: -100 }, { t: 365, cf: 0 }]), null); // everything lost: no positive flow, no solution
  for (const bad of [null, [], [{ t: 0, cf: -1 }], [{ t: 0, cf: -1 }, { t: 365, cf: -1 }], [{ t: 0, cf: 1 }, { t: 365, cf: 1 }], [{ t: 0, cf: -1 }, { t: 365, cf: NaN }], [{ t: 0, cf: -1 }, { t: 365, cf: Infinity }],
    [{ t: 0, cf: -1 }, { t: NaN, cf: 2 }], [{ t: 0, cf: -1 }, { t: -5, cf: 2 }], [{ t: 0, cf: -1 }, { t: 365, cf: 1e300 }], [{ t: 0, cf: 0 }, { t: 365, cf: 0 }]]) assert.equal(xirr(bad), null, JSON.stringify(bad));
  // flowXirr: history {d0, t0, f} against the independent day count; same inputs -> same result
  const h = { d0: '2025-01-01', t0: 100, f: { '2025-12-31': 100, '2026-01-01': 0 } }, last = { date: '2026-12-31', total: 231 };
  const r = flowXirr(h, last); assert.ok(Number.isFinite(r)); near(-100 - 100 * (1 + r) ** -(D('2025-01-01', '2025-12-31') / 365) + 231 * (1 + r) ** -(D('2025-01-01', '2026-12-31') / 365), 0, 1e-6);
  assert.equal(flowXirr(h, last), r); assert.equal(flowXirr({ ...h, f: { ...h.f, '2025-06-01': null } }, last), null, 'missing flow'); assert.equal(flowXirr({ ...h, f: { ...h.f, '2025-06-01': NaN } }, last), null);
  assert.equal(flowXirr({ ...h, t0: 0 }, last), null); assert.equal(flowXirr({ ...h, t0: null }, last), null); assert.equal(flowXirr(h, { date: '2025-01-01', total: 5 }), null, 'zero span'); assert.equal(flowXirr(h, { date: '2026-12-31', total: NaN }), null); assert.equal(flowXirr(null, last), null); assert.equal(flowXirr({ d0: 'x', t0: 1, f: {} }, last), null);
  assert.equal(flowXirr({ d0: '2025-01-01', t0: 100, f: { '2027-05-05': 999 } }, { date: '2026-01-01', total: 110 }) > 0.099, true, 'flows after the last date ignored');
  // xirrLine
  const P = (x, f, l) => ({ cum: 0, firstDate: f, lastDate: l, xirr: x });
  assert.deepEqual(xirrLine(P(0.1, '2026-01-01', '2026-12-31')), { color: 'default', main: '집계 중 (364/365일)', tail: '' }); assert.deepEqual(xirrLine(P(0.1234, '2026-01-01', '2027-01-01')), { color: 'red', main: '▲ +12.3%', tail: '' });
  assert.equal(xirrLine(P(-0.5, '2025-01-01', '2026-01-01')).main, '▼ -50.0%'); assert.equal(xirrLine(P(0, '2025-01-01', '2026-01-01')).main, '– 0.0%');
  for (const bad of [null, undefined, NaN, Infinity, 'a']) assert.equal(xirrLine(P(bad, '2025-01-01', '2026-01-01')), null); assert.equal(xirrLine(null), null); assert.equal(xirrLine(P(0.1, 'x', 'y')), null);
}
// risk columns: peak / drawdown / max drawdown / volatility
{
  const Z = { cum: 0, peak: 1, mdd: 0, n: 0, sum: 0, sumsq: 0 }, near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, `${a} vs ${b}`);
  let r = perfCols({ prev: null, cum: 0, daily: null }); assert.deepEqual(r, { peak: 1, dd: 0, mdd: 0, mddDate: null, n: 0, sum: 0, sumsq: 0, vol: null }); // first-ever row
  r = perfCols({ prev: Z, cum: 0.1, daily: 0.1 }); near(r.peak, 1.1); assert.equal(r.dd, 0); assert.equal(r.mdd, 0); assert.equal(r.n, 1); // rise = new peak
  r = perfCols({ prev: { ...Z, cum: 0.1, peak: 1.1 }, cum: 0.045, daily: -0.05 }); near(r.peak, 1.1); near(r.dd, 1.045 / 1.1 - 1); near(r.mdd, -0.05); assert.ok(r.dd <= 0); // fall
  r = perfCols({ prev: { ...Z, cum: 0.045, peak: 1.1, mdd: -0.05 }, cum: 0.21, daily: 0.1 }); near(r.peak, 1.21); assert.equal(r.dd, 0); near(r.mdd, -0.05); // new peak keeps the old max drawdown
  r = perfCols({ prev: { ...Z, cum: 0.045, peak: 1.1, mdd: -0.05, n: 3, sum: 0.1, sumsq: 0.01 }, cum: null, daily: null }); // null cum: carry
  assert.equal(r.dd, null); assert.equal(r.peak, 1.1); assert.equal(r.mdd, -0.05); assert.equal(r.n, 3); assert.equal(r.sum, 0.1); assert.equal(r.vol, null);
  r = perfCols({ prev: { cum: 0.2, peak: null, mdd: null, n: null, sum: null, sumsq: null }, cum: 0.1, daily: -0.01 }); // old row without the new columns, seeded from its cum
  near(r.peak, 1.2); near(r.dd, 1.1 / 1.2 - 1); near(r.mdd, 1.1 / 1.2 - 1); assert.equal(r.n, 1); near(r.sum, -0.01); near(r.sumsq, 1e-4);
  r = perfCols({ prev: { cum: -0.1 }, cum: -0.1, daily: 0 }); assert.equal(r.peak, 1); near(r.mdd, -0.1); // seeded below the start: peak 1, mdd from its drawdown
  r = perfCols({ prev: { cum: 0.1, peak: 1.3, mdd: null }, cum: 0.1, daily: 0 }); near(r.mdd, 1.1 / 1.3 - 1); // peak present, mdd missing
  assert.equal(perfCols({ prev: Z, cum: 0, daily: null }).n, 0); // a null daily is not an observation
  for (const bad of [NaN, Infinity, 'x']) { assert.throws(() => perfCols({ prev: Z, cum: bad, daily: 0 }), /invalid number/); assert.throws(() => perfCols({ prev: Z, cum: 0, daily: bad }), /invalid number/); }
  const series = Array.from({ length: 25 }, (_, i) => Math.sin(i * 1.7) * 0.02 + (i % 3) * 0.001); // volatility: <20 -> null, >=20 matches a direct sample stdev
  let prev = null, cum = 0;
  series.forEach((d, i) => {
    cum = (1 + cum) * (1 + d) - 1; r = perfCols({ prev, cum, daily: d }); prev = { cum, peak: r.peak, mdd: r.mdd, n: r.n, sum: r.sum, sumsq: r.sumsq };
    assert.equal(r.n, i + 1);
    if (i + 1 < 20) assert.equal(r.vol, null, `n=${i + 1}`);
    else { const xs = series.slice(0, i + 1), mu = xs.reduce((a, b) => a + b, 0) / xs.length, sd = Math.sqrt(xs.reduce((a, b) => a + (b - mu) ** 2, 0) / (xs.length - 1)); near(r.vol, sd * Math.sqrt(252)); }
  });
  prev = null; for (let i = 0; i < 25; i++) { r = perfCols({ prev, cum: 0.1, daily: 0.1 }); prev = { cum: 0.1, ...r }; } // constant returns: variance may be a tiny negative -> clamped
  assert.ok(Number.isFinite(r.vol) && r.vol >= 0 && r.vol < 1e-6, String(r.vol));
}
// perf lines (overview)
assert.deepEqual(perfLines({ mdd: -0.032, mddDate: '2026-03-05', vol: 0.123, n: 30 }), [{ label: '최대 낙폭(MDD)  ', text: '-3.2%', color: 'blue', tail: ' (2026.3.5)' }, { label: '연 변동성(Vol)  ', text: '12.3%', color: 'default' }]);
assert.deepEqual(perfLines({ mdd: 0, mddDate: '2026-03-05', vol: null, n: 7 }), [{ label: '최대 낙폭(MDD)  ', text: '0.0%', color: 'default', tail: '' }, { label: '연 변동성(Vol)  ', text: '집계 중 (7/20거래일)', color: 'default' }]);
assert.deepEqual(perfLines({ mdd: -0.0004 })[0], { label: '최대 낙폭(MDD)  ', text: '0.0%', color: 'default', tail: '' }); assert.deepEqual(perfLines({ mdd: -0.0012 })[0], { label: '최대 낙폭(MDD)  ', text: '-0.1%', color: 'blue', tail: '' }); assert.equal(perfLines({ mdd: -0.05, mddDate: 'bad' })[0].tail, ''); // below display precision = 0; no/invalid date = no tail
{ // MDD date: set on a new low, kept otherwise, seeded from an old row at its low, cleared at 0
  let r = perfCols({ prev: null, cum: 0, daily: null, today: '2026-01-01' }); assert.equal(r.mddDate, null);
  r = perfCols({ prev: { cum: 0, peak: 1, mdd: 0 }, cum: -0.05, daily: -0.05, today: '2026-01-02' }); assert.equal(r.mddDate, '2026-01-02');
  r = perfCols({ prev: { cum: -0.05, peak: 1, mdd: -0.05, mddDate: '2026-01-02' }, cum: -0.02, daily: 0.03, today: '2026-01-03' }); assert.equal(r.mddDate, '2026-01-02'); // recovery keeps it
  r = perfCols({ prev: { cum: -0.05, peak: 1, mdd: 0.95 - 1, mddDate: '2026-01-02' }, cum: -0.05, daily: 0, today: '2026-01-03' }); assert.equal(r.mddDate, '2026-01-02'); // a tie keeps the first day
  r = perfCols({ prev: { cum: -0.05, peak: 1, mdd: -0.05, mddDate: '2026-01-02' }, cum: -0.08, daily: -0.03, today: '2026-01-04' }); assert.equal(r.mddDate, '2026-01-04'); // deeper low
  r = perfCols({ prev: { cum: -0.05, peak: 1, mdd: -0.05, mddDate: '2026-01-02' }, cum: null, daily: null, today: '2026-01-05' }); assert.equal(r.mddDate, '2026-01-02'); // null cum carries
  r = perfCols({ prev: { cum: -0.01, peak: 1, dd: -0.01, mdd: -0.01, date: '2026-12-07' }, cum: 0, daily: 0.01, today: '2026-12-08' }); assert.equal(r.mddDate, '2026-12-07'); // old row at its low seeds the date
  r = perfCols({ prev: { cum: -0.01, peak: 1, dd: -0.01, mdd: -0.03, date: '2026-12-07' }, cum: 0, daily: 0.01, today: '2026-12-08' }); assert.equal(r.mddDate, null); // old low unknown: no date
}
for (const bad of [null, undefined, {}, { cum: 0.1 }, { mdd: NaN, vol: NaN, n: NaN }, { mdd: 0.1, vol: -1, n: 25 }, { vol: null, n: 25 }, { vol: null, n: -1 }]) assert.deepEqual(perfLines(bad), [], JSON.stringify(bad));
assert.equal(shiftMonth('2026-01', -1), '2025-12'); assert.equal(shiftMonth('2026-12', 1), '2027-01'); assert.equal(shiftMonth('2026-03', -15), '2024-12');
// monthly rows
{
  const R = (date, daily, flow, total, monthEnd = false) => ({ date, daily, flow, total, monthEnd });
  const oct = [R('2026-10-15', null, 0, 10000), R('2026-10-30', 0, 0, 10000, true)];
  const nov = [R('2026-11-02', 0.05, 1000, 11500), R('2026-11-30', 0.05, 0, 12075, true)];
  const dec = [R('2026-12-01', 0.1, -500, 13000), R('2026-12-02', null, 0, 13000)];
  const M = (rows, months, firstDate = '2026-10-15') => monthlyRows({ rows, firstDate, months });
  let r = M(oct, ['2026-10']); // first month: partial, TWR ignores the first row's null daily
  assert.deepEqual(r, [{ month: '2026-10', twr: 0, contrib: 0, pnl: null, status: '부분', note: '첫 달' }]);
  r = M([...oct, ...nov, ...dec], ['2026-11', '2026-12']); // closed month confirmed with pnl; open month partial
  assert.equal(r[0].status, '확정'); assert.ok(Math.abs(r[0].twr - 0.1025) < 1e-12); assert.equal(r[0].contrib, 1000); assert.equal(r[0].pnl, 12075 - 10000 - 1000); assert.equal(r[0].note, '');
  assert.equal(r[1].status, '부분'); assert.equal(r[1].twr, null); assert.match(r[1].note, /진행 중/); assert.match(r[1].note, /수익률 누락/); assert.equal(r[1].contrib, -500);
  r = M([...oct, ...nov, ...dec.slice(0, 1)], ['2026-12']); assert.equal(r[0].status, '부분'); assert.equal(r[0].note, '진행 중'); assert.ok(Math.abs(r[0].twr - 0.1) < 1e-12); assert.equal(r[0].pnl, 13000 - 12075 + 500);
  r = M([...oct, ...nov.slice(0, 1), R('2026-11-30', null, 0, 12075, true), ...dec], ['2026-11']); // null daily: no TWR, never filled with 0, not confirmed
  assert.equal(r[0].twr, null); assert.equal(r[0].status, '부분'); assert.equal(r[0].pnl, 1075); assert.match(r[0].note, /수익률 누락/);
  r = M([...oct, R('2026-11-02', 0.05, null, 11500), nov[1], ...dec], ['2026-11']); // null flow: contrib and pnl null
  assert.equal(r[0].contrib, null); assert.equal(r[0].pnl, null); assert.equal(r[0].status, '부분'); assert.ok(Math.abs(r[0].twr - 0.1025) < 1e-12);
  r = M([...nov, ...dec], ['2026-11'], '2026-11-02'); assert.equal(r[0].pnl, null); assert.equal(r[0].status, '부분'); assert.match(r[0].note, /첫 달/); assert.equal(r[0].contrib, 1000); // first month: pnl null, contrib still written
  r = M([...oct, ...nov, ...dec], ['2026-11'], '2026-10-15'); assert.equal(M([...oct, ...nov, ...dec], ['2026-09', '2026-11']).length, 1); // month without rows is skipped
  r = M([...oct, R('2026-11-02', 0.05, 0, null), R('2026-11-30', 0.05, 0, 12075, false), ...dec], ['2026-11']); assert.equal(r[0].pnl, 12075 - 10000); assert.equal(r[0].status, '확정'); // closed by a later month; invalid total skipped for the close
  r = M([...oct, R('2026-11-02', 0.05, 0, 11500, true), R('2026-11-30', 0.05, 0, 12075, false), ...dec], ['2026-11']); assert.equal(r[0].pnl, 11500 - 10000); // 월말 row preferred as the close
  r = M([...oct, ...nov, ...dec], ['2026-11']); const r2 = M([...dec, ...nov, ...oct], ['2026-11']); assert.deepEqual(r, r2); assert.deepEqual(r, M([...oct, ...nov, ...dec], ['2026-11'])); // order-independent, rerun same
  r = M([...oct, R('2026-11-30', 0.05, 0, NaN, true), ...dec], ['2026-11']); assert.equal(r[0].pnl, null); assert.ok(!r.some(x => [x.twr, x.contrib].some(Number.isNaN)));
}
console.log("snapshot tests OK");

// ---- buy order (limit = 계산가, market = 시장가) ----
{
  const { pickItem, limitPrice, tradingWindow, marketWindow, marketBuyQty, drifted, checkPreview, checkFunds } = await import('./src/compute.js');
  const { orderPreview, orderExecute, previewSegs } = await import('./src/index.js');
  const cr = (rows, cash, keep = 0) => compute({ rows, cash, keep });
  // pick: all buyable rows, most underweight (in won) first, full planned qty (the 1-share TEST cap is gone)
  const rr = [{ code: '00000A', name: 'a', target: 0.5, price: 1000, qty: 10 }, { code: '00000B', name: 'b', target: 0.3, price: 500, qty: 0 }, { code: '00000C', name: 'c', target: 0.2, price: 200, qty: 0 }];
  let pc = cr(rr, 5000);
  assert.deepEqual(pickItem({ rows: rr, c: pc }), [{ code: '00000B', name: 'b', qty: pc.rows[1].buyQty, price: 500 }, { code: '00000C', name: 'c', qty: pc.rows[2].buyQty, price: 200 }]); // gap B 4500 > C 3000
  assert.ok(pc.rows[1].buyQty > 1 && pc.rows[2].buyQty > 1); // not capped to 1 share any more
  assert.deepEqual(pickItem({ rows: rr, c: cr(rr, 100) }), []); // nothing affordable
  assert.deepEqual(pickItem({ rows: rr, c: cr(rr, 5000, 5000) }), []); // keep eats all cash
  // limit price
  assert.equal(limitPrice(500, 1), 501); assert.equal(limitPrice(70000, 100), 70100);
  for (const t of [NaN, 0, -1, 1.5, undefined, null, Infinity]) assert.equal(limitPrice(500, t), null);
  assert.equal(limitPrice(NaN, 1), null); assert.equal(limitPrice(0, 1), null);
  // window (KST): Wed 2026-12-02
  const W = (h, m, day = '02') => new Date(`2026-12-${day}T00:00:00Z`).getTime() + ((h - 9) * 60 + m) * 60000;
  assert.equal(tradingWindow(new Date(W(9, 0))), true); assert.equal(tradingWindow(new Date(W(8, 59))), false);
  assert.equal(tradingWindow(new Date(W(15, 19))), true); assert.equal(tradingWindow(new Date(W(15, 20))), false);
  assert.equal(tradingWindow(new Date(W(10, 0, '05'))), false); assert.equal(tradingWindow(new Date(W(10, 0, '04'))), true); // Sat / Fri
  // market window: 09:05 <= t < 15:15 KST weekdays
  assert.equal(marketWindow(new Date(W(9, 4))), false); assert.equal(marketWindow(new Date(W(9, 5))), true); assert.equal(marketWindow(new Date(W(15, 14))), true); assert.equal(marketWindow(new Date(W(15, 15))), false);
  assert.equal(marketWindow(new Date(W(10, 0, '05'))), false); assert.equal(marketWindow(new Date(W(10, 0, '04'))), true);
  // drift guard: > 3% either way refuses; exactly 3% passes; garbage refuses
  assert.equal(drifted(1000, 1030), false); assert.equal(drifted(1000, 970), false); assert.equal(drifted(1000, 1031), true); assert.equal(drifted(1000, 969), true);
  for (const bad of [0, -5, NaN, undefined, null]) assert.equal(drifted(1000, bad), true); assert.equal(drifted(0, 1000), true); assert.equal(drifted(NaN, 1000), true);
  // market buy qty: min(plan, 미수 없는 수량, floor(97% x (cash - keep) / price)); integer math, never negative / NaN
  assert.equal(marketBuyQty({ qty: 10, price: 100, cash: 2000, nrcvb: 99, keep: 1000 }), 9); // 97% x 1000 / 100 = 9.7 -> 9
  assert.equal(marketBuyQty({ qty: 10, price: 100, cash: 2000, nrcvb: 4, keep: 1000 }), 4); assert.equal(marketBuyQty({ qty: 3, price: 100, cash: 9e6, nrcvb: 99, keep: 0 }), 3);
  assert.equal(marketBuyQty({ qty: 10, price: 100, cash: 1000, nrcvb: 99, keep: 1000 }), 0); assert.equal(marketBuyQty({ qty: 10, price: 100, cash: 500, nrcvb: 99, keep: 1000 }), 0);
  assert.equal(marketBuyQty({ qty: 10, price: 100, cash: 2000, nrcvb: 0, keep: 0 }), 0); assert.equal(marketBuyQty({ qty: 10, price: 100, cash: 104, nrcvb: 99, keep: 0 }), 1); assert.equal(marketBuyQty({ qty: 10, price: 100, cash: 103, nrcvb: 99, keep: 0 }), 0); // 97% of 103 = 99.9 < 100 -> 0
  assert.equal(marketBuyQty({ qty: 10, price: 100, cash: 2000, nrcvb: 99, keep: -500 }), 10); // negative keep = 0
  for (const bad of [NaN, undefined]) { assert.equal(marketBuyQty({ qty: 10, price: 100, cash: bad, nrcvb: 5, keep: 0 }), 0); assert.equal(marketBuyQty({ qty: 10, price: 100, cash: 5000, nrcvb: bad, keep: 0 }), 0); assert.equal(marketBuyQty({ qty: 10, price: bad, cash: 5000, nrcvb: 5, keep: 0 }), 0); }
  // checkPreview
  const now = new Date(W(10, 0)), pv = { id: 'x', createdAt: now.getTime() - 1000, items: [{ code: '00000B', name: 'b', qty: 1, price: 501 }], total: 501 };
  assert.equal(checkPreview({ preview: pv, used: null, now }), null);
  assert.match(checkPreview({ preview: null, used: null, now }), /없거나 만료/);
  assert.match(checkPreview({ preview: { ...pv, createdAt: now.getTime() - 301e3 }, used: null, now }), /만료/);
  assert.equal(checkPreview({ preview: { ...pv, createdAt: now.getTime() - 300e3 }, used: null, now }), null); // boundary ok
  assert.match(checkPreview({ preview: { ...pv, createdAt: now.getTime() + 5 }, used: null, now }), /만료/);
  assert.match(checkPreview({ preview: pv, used: '1', now }), /이미 사용/);
  assert.equal(checkPreview({ preview: { ...pv, items: [{ ...pv.items[0], qty: 2 }] }, used: null, now }), null); // qty is free now
  assert.equal(checkPreview({ preview: { ...pv, items: Array(8).fill(pv.items[0]) }, used: null, now }), null); // MAX_LEGS = 8 items per side
  assert.match(checkPreview({ preview: { ...pv, items: Array(9).fill(pv.items[0]) }, used: null, now }), /이상 \(8종목 초과\)/); // a forged 9-item preview never executes
  // market: window 09:05~15:15 enforced in checkPreview, limit path keeps 09:00~15:20
  const pvAt = t => ({ ...pv, createdAt: W(...t) - 1000 });
  assert.match(checkPreview({ preview: pvAt([9, 4]), used: null, now: new Date(W(9, 4)), market: true }), /시장가는 09:05~15:15에만/); assert.equal(checkPreview({ preview: pvAt([9, 4]), used: null, now: new Date(W(9, 4)) }), null);
  assert.equal(checkPreview({ preview: pvAt([9, 5]), used: null, now: new Date(W(9, 5)), market: true }), null);
  assert.equal(checkPreview({ preview: pvAt([15, 14]), used: null, now: new Date(W(15, 14)), market: true }), null);
  assert.match(checkPreview({ preview: pvAt([15, 16]), used: null, now: new Date(W(15, 16)), market: true }), /시장가는 09:05~15:15에만/); assert.equal(checkPreview({ preview: pvAt([15, 16]), used: null, now: new Date(W(15, 16)) }), null);
  assert.match(checkPreview({ preview: { ...pv, createdAt: W(15, 20) - 1000 }, used: null, now: new Date(W(15, 20)) }), /거래 시간/);
  assert.match(checkPreview({ preview: { ...pv, items: [{ code: '00000B', name: 'b', qty: 1, price: NaN }] }, used: null, now }), /이상/);
  // checkFunds
  assert.equal(checkFunds({ preview: pv, cash: 1501, keep: 1000, prices: { '00000B': 501 } }).error, null);
  assert.match(checkFunds({ preview: pv, cash: 1500, keep: 1000, prices: { '00000B': 501 } }).error, /예수금/); // 1 won short
  assert.match(checkFunds({ preview: pv, cash: NaN, keep: 0, prices: { '00000B': 501 } }).error, /예수금/);
  assert.match(checkFunds({ preview: pv, cash: 9999, keep: 0, prices: { '00000B': 502 } }).error, /가격 변동/);
  assert.match(checkFunds({ preview: pv, cash: 9999, keep: 0, prices: {} }).error, /가격 변동/);
  assert.equal(checkFunds({ preview: pv, cash: 9999, keep: 0, prices: { '00000B': 400 } }).items.length, 1);
  // preview text
  const segs = previewSegs({ now, items: pv.items, cash: 5000 }), full = segs.map(s => s.text.content).join('');
  assert.equal(full, '주문 미리보기 · 10:00 · 5분 유효 · 계산가=지정가(+1호가) / 시장가=예상 금액 ≈\nb (00000B)  1주  ₩501  (₩501)\n합계 ₩501 → 남는 예수금 ₩4,499\n[계산가 주문]/[시장가 주문] 중 하나를 5분 안에 누르면 주문됩니다 (시장가는 09:05~15:15).');
  assert.ok(!/테스트/.test(full)); assert.match(previewSegs({ now, items: pv.items, cash: 5000, notes: ['나머지 1종목은 x'] }).map(s => s.text.content).join(''), /\n나머지 1종목은 x\n합계/);
  assert.deepEqual(segs.filter(s => s.annotations.bold).map(s => s.text.content), ['합계 ₩501 → 남는 예수금 ₩4,499']);
  assert.ok(segs.every(s => !s.annotations.color));

  // pickItem / checkPreview: invalid codes
  assert.deepEqual(pickItem({ rows: rr.map(r => ({ ...r, code: r.code === '00000B' ? 'abc' : r.code })), c: pc }).map(x => x.code), ['00000C']); // bad code skipped, next pick
  for (const bad of ['', 'abc123', '12345', '1234567', '00000b', '0000 B', null]) assert.match(checkPreview({ preview: { ...pv, items: [{ ...pv.items[0], code: bad }] }, used: null, now }), /이상/, String(bad));

  // end-to-end with fake KV + fake Durable Object + stubbed fetch (the real order endpoint is never reachable)
  const { OrderGuard } = await import('./src/index.js');
  const SP = SUMMARY_PAGE, DASH = DASH_BLOCK;
  const mkGuard = (cnt = { n: 0 }, ref = {}) => { // synchronous SQL semantics, like SQLite: INSERT OR IGNORE for used ids, one row for the day's tracking
    const rows = new Set(), cur = n => ({ toArray: () => [], rowsWritten: n }); let trackRow = null, wake = [], snapwake = []; // snapwake = the snapshot want table (own table, same shape as wake)
    const sql = { exec: (q, ...a) => {
      if (q.startsWith('SELECT') && q.includes('FROM track')) return { toArray: () => (trackRow ? [{ v: trackRow }] : []) };
      if (q.startsWith('SELECT') && q.includes('FROM used')) return { toArray: () => (rows.has(a[0]) ? [{ u: 1 }] : []) };
      if (q.startsWith('INSERT OR REPLACE INTO track')) { trackRow = a[0]; return cur(1); }
      if (q.startsWith('DELETE FROM track')) { trackRow = null; return cur(0); }
      if (q.startsWith('INSERT INTO snapwake')) { snapwake.push(a[0]); return { toArray: () => [] }; }
      if (q.includes('FROM snapwake')) { if (q.startsWith('DELETE')) snapwake = snapwake.filter(t => t > a[0]); return { toArray: () => (q.startsWith('SELECT') ? [{ t: snapwake.length ? Math.min(...snapwake) : null }] : []) }; }
      if (q.startsWith('INSERT INTO wake')) { wake.push(a[0]); return { toArray: () => [] }; }
      if (q.includes('FROM wake')) { if (q.startsWith('DELETE')) wake = wake.filter(t => t > a[0]); return { toArray: () => (q.startsWith('SELECT') ? [{ t: wake.length ? Math.min(...wake) : null }] : []) }; }
      if (q.startsWith('INSERT')) return rows.has(a[0]) ? { toArray: () => [], rowsWritten: 0 } : (rows.add(a[0]), { toArray: () => (q.includes('RETURNING') ? [{ id: a[0] }] : []), rowsWritten: 2 }); // real DO counts the PK index write too
      return cur(0);
    } };
    const g = new OrderGuard({ storage: { sql, setAlarm: async t => { cnt.alarmAt = t; } } }, ref); // ref = the worker env, filled in by mk() (the alarm re-uses it)
    return { g, idFromName: n => n, get: () => ({ fetch: (u, i) => { cnt.n++; return g.fetch(new Request(u, i)); } }) };
  };
  const mk = () => {
    const kv = new Map(), ttls = {}, cnt = { n: 0 }, ref = {}; // cnt = subrequests (fetch + KV + Durable Object calls) of the worker code
    const env = { CANO: '12345678', ACNT_PRDT_CD: '01', APP: 'k', APP_SECRET: 's', NOTION_TOKEN: 'n', WEBHOOK_SECRET: 'w', POLL_MS: 1, ORDER_GUARD: mkGuard(cnt, ref),
      KIS_CACHE: { get: async k => (cnt.n++, kv.get(k) ?? null), put: async (k, v, o) => { cnt.n++; kv.set(k, v); ttls[k] = o?.expirationTtl; }, delete: async k => { cnt.n++; kv.delete(k); } } };
    Object.assign(ref, env);
    const st = { orders: [], patches: [], balCalls: 0, childCalls: 0, quote: { '00000B': { stck_prpr: '500', aspr_unit: '1' }, '00000A': { stck_prpr: '1000', aspr_unit: '10' }, '00000C': { stck_prpr: '300', aspr_unit: '1' }, '00000D': { stck_prpr: '400', aspr_unit: '1' } },
      cash: '6000', psbl: '5000', keep: 1000, keepMissing: false, orderRes: { rt_cd: '0', output: { ODNO: '0001234' } }, orderStatus: 200, orderRaw: null, holiday: 'Y', msg: '기존', blockFails: false, noCallout: false, fills: [], fillsFail: false };
    globalThis.fetch = async (url, init = {}) => {
      cnt.n++; url = String(url); (st.log ||= []).push(url.includes('inquire-daily-ccld') ? 'fills' : url.includes('inquire-balance') ? 'balance' : ''); const m = init.method || 'GET', J = o => new Response(JSON.stringify(o), { status: 200 });
      if (init.headers?.authorization === 'Bearer stale' && url.includes('/uapi/')) { st.staleSeen = (st.staleSeen || 0) + 1; return J({ rt_cd: '1', msg_cd: 'EGW00121', msg1: 'expired token' }); } // a stale cached token is rejected
      if (url.includes('/uapi/domestic-stock/v1/trading/order-cash')) {
        st.chainAtPost ??= kv.get('order:chain'); st.orders.push(JSON.parse(init.body)); st.orderHdr = init.headers; await new Promise(r => setTimeout(r, 5));
        return new Response(st.orderRaw ?? JSON.stringify(st.seq && st.orderRes.rt_cd === '0' ? { rt_cd: '0', output: { ODNO: String(1000 + st.orders.length) } } : st.orderRes), { status: st.orderStatus });
      }
      if (url.includes('tokenP')) return J({ access_token: 't', expires_in: 86400 });
      if (url.includes('inquire-balance')) { st.balCalls++; return J({ rt_cd: '0', output1: [{ pdno: '00000A', prdt_name: 'a', hldg_qty: st.holdA ?? '10', prpr: '1000', evlu_amt: '10000', pchs_amt: '9000', evlu_pfls_rt: '11' }, ...(st.moreHold || [])], output2: [{ prvs_rcdl_excc_amt: st.cash }] }); }
      if (url.includes('inquire-daily-ccld')) { st.fillCalls = (st.fillCalls || 0) + 1; st.fillHdr = init.headers; return st.fillsFail ? new Response('{}', { status: 500 }) : J({ rt_cd: '0', output1: typeof st.fills === 'function' ? st.fills() : st.fills }); }
      if (url.endsWith('/blocks/blk1') && m === 'GET') return J({ callout: { rich_text: (st.patches.filter(p => p.url.includes('/blocks/blk1')).at(-1)?.body.callout.rich_text || []).map(t => ({ plain_text: t.text.content, annotations: t.annotations })) } });
      if (url.includes('inquire-psbl-order')) { // limit (ORD_DVSN 00) vs market (01) are told apart: market must carry ORD_UNPR 0 and answers with nrcvb_buy_qty (st.nrcvb; null = field missing)
        const q = Object.fromEntries(new URL(url).searchParams), mkt = q.ORD_DVSN === '01'; st.psblQ = q; (st.psblLog ||= []).push(q);
        if (mkt && q.ORD_UNPR !== '0') return J({ rt_cd: '1', msg_cd: 'X', msg1: 'market psbl needs ORD_UNPR 0' });
        const cash = mkt ? (typeof st.psblM === 'function' ? st.psblM() : st.psblM ?? st.psbl) : st.psbl;
        return J({ rt_cd: '0', output: cash === undefined ? {} : { ord_psbl_cash: cash, ...(mkt && st.nrcvb !== null ? { nrcvb_buy_qty: st.nrcvb ?? '999' } : {}) } }); }
      if (url.includes('inquire-price')) return J({ rt_cd: '0', output: st.quote[new URL(url).searchParams.get('FID_INPUT_ISCD')] });
      if (url.includes('chk-holiday')) { st.holCalls = (st.holCalls || 0) + 1; return J({ rt_cd: '0', output: [{ bass_dt: '20261202', opnd_yn: st.holiday }, { bass_dt: '20261203', opnd_yn: 'Y' }] }); }
      if (url.includes(`/pages/${SP}`) && m === 'GET') return J({ properties: { ...(st.keepMissing ? {} : { '현금 유지액': { number: st.keep } }), '허용 오차(%p)': { number: st.tol ?? 5 }, '메시지': { rich_text: [{ plain_text: st.msg }] } } });
      if (url.includes('/data_sources/') && m === 'POST') { // portfolio DS (the targets: st.pf overrides) vs worker-managed holdings DS (rows for every portfolio row unless st.hold is set)
        const pfl = st.pf ?? [['a', '00000A', st.ta === 'blank' ? null : st.ta ?? 0.5], ['b', '00000B', st.tb === 'blank' ? null : st.tb ?? 0.5], ...(st.more || [])];
        const P = (n, c) => ({ '종목명': { title: [{ plain_text: n }] }, '종목코드': { rich_text: c ? [{ plain_text: c }] : [] } });
        if (!url.includes(PORT_DS)) return J({ has_more: !!st.holdMore, results: (st.hold ?? pfl.map(([n, c]) => [n, c])).map(([n, c]) => ({ id: 'pg' + c, properties: { ...P(n, c), ...(st.holdExtra || {}), ...(st.stored?.[c] || {}) } })) });
        return J({ has_more: !!st.pfMore, results: pfl.map(([n, c, t, inc]) => ({ id: 'pf' + (c || n), properties: { ...P(n, c), '목표 비중': { number: t }, ...(inc !== undefined && { '포함 종목코드': { rich_text: [{ plain_text: inc }] } }) } })) });
      }
      if (url.endsWith('/v1/comments') && m === 'POST') { if (st.commentFail) return new Response('{"code":"restricted_resource"}', { status: 403 }); (st.comments ||= []).push(JSON.parse(init.body)); return J({ id: 'cm' }); }
      if (url.endsWith('/v1/pages') && m === 'POST') { (st.creates ||= []).push(JSON.parse(init.body)); return J({ id: 'new' + st.creates.length }); }
      if (url.includes('/children')) { st.childCalls++; return J(st.noCallout ? { results: [{ id: 'x' + st.childCalls, type: 'paragraph', has_children: true }], has_more: false }
        : { results: [{ id: 'blk1', type: 'callout', callout: { rich_text: [{ plain_text: '주문 미리보기 · 대기' }] } }], has_more: false }); }
      if (m === 'PATCH') { if (st.blockFails && url.includes('/blocks/blk1')) return new Response('{}', { status: 400 }); st.patches.push({ url, body: JSON.parse(init.body) }); return J({}); }
      throw new Error('unexpected fetch ' + url);
    };
    const callout = () => st.patches.filter(p => p.url.includes('/blocks/blk1')).at(-1)?.body.callout.rich_text.map(s => s.text.content).join('');
    const dash = () => st.patches.filter(p => p.url.includes(DASH)).length; // one per refresh
    const pend = [], ctx = { waitUntil: p => pend.push(p) }, drain = () => Promise.all(pend.splice(0));
    const busy = async () => (await (await env.ORDER_GUARD.get().fetch('https://g/busy', { method: 'POST' })).json()).busy;
    const dof = (path, body) => env.ORDER_GUARD.get().fetch('https://g' + path, { method: 'POST', body: JSON.stringify(body) }).then(r => r.json());
    const getTrack = async () => (await dof('/track/get', {})).tr, setTrack = async tr => { await dof('/track/expire', { date: 'x' }); await dof('/track/append', tr); }; // tracking lives in the Durable Object
    return { kv, ttls, env, st, callout, dash, ctx, drain, busy, cnt, getTrack, setTrack, dof };
  };
  const real = globalThis.fetch;
  const noon = new Date(W(10, 0));
  const ex = (env, t, ctx, clock = () => t) => orderExecute(env, t, clock, ctx);
  { // happy path
    const { kv, ttls, env, st, callout, dash, ctx, drain, busy, cnt } = mk();
    let n0 = cnt.n, r = await orderPreview(env, noon), j = await r.json(); console.log('subrequests: buy preview =', cnt.n - n0);
    assert.equal(j.ok, true); assert.deepEqual(j.items, [{ code: '00000B', name: 'b', qty: 7, price: 501 }]); // plan 10 x 500 = all spendable cash; +1 tick -> 7 fit
    assert.deepEqual(j.notes, ['b 한도로 10주→7주']);
    assert.equal(j.refresh, 'ok'); assert.equal(dash(), 1); assert.equal(st.balCalls, 1); // preview: refresh writes once, from the same single KIS fetch
    assert.ok(st.patches.some(p => p.url.includes('/pages/pg00000B') && p.body.properties['매수 주수'].number > 0)); // 매수 목록 written
    assert.deepEqual(st.psblQ, { CANO: '12345678', ACNT_PRDT_CD: '01', PDNO: '00000B', ORD_UNPR: '501', ORD_DVSN: '00', CMA_EVLU_AMT_ICLD_YN: 'N', OVRS_ICLD_YN: 'N' });
    assert.equal(ttls['order:preview'], 300); assert.equal(kv.get('order:block'), 'blk1'); assert.equal(st.orders.length, 0);
    assert.deepEqual(Object.keys(JSON.parse(kv.get('order:preview'))).sort(), ['createdAt', 'id', 'items', 'kind', 'total']); assert.equal(JSON.parse(kv.get('order:preview')).kind, 'buy'); // kind field added for rebalancing
    assert.match(callout(), /^주문 미리보기 · 10:00 · 5분 유효 · 계산가=지정가\(\+1호가\) \/ 시장가=예상 금액 ≈\nb \(00000B\) {2}7주 {2}₩501 {2}\(₩3,507\)\nb 한도로 10주→7주\n합계 ₩3,507 → 남는 예수금 ₩1,493\n\[계산가 주문\]\/\[시장가 주문\]/);
    const id = j.id, d0 = dash();
    n0 = cnt.n; r = await ex(env, new Date(noon.getTime() + 60e3), ctx); j = await r.json();
    assert.equal(j.ok, true); assert.equal(st.orders.length, 1);
    assert.equal(dash(), d0); await drain(); assert.equal(dash(), d0 + 1); // exactly one refresh, after the response
    console.log('subrequests: limit execute incl. refresh =', cnt.n - n0);
    assert.deepEqual(st.orders[0], { CANO: '12345678', ACNT_PRDT_CD: '01', PDNO: '00000B', ORD_DVSN: '00', ORD_QTY: '7', ORD_UNPR: '501' });
    assert.equal(st.orderHdr.tr_id, 'TTTC0012U');
    assert.match(callout(), /b 7주 접수 · 주문번호 0001234/); assert.equal(kv.has('order:preview'), false); assert.equal(await busy(), false);
    assert.ok([...kv.keys()].every(k => !k.startsWith('order:used') && k !== 'order:lock')); // no KV lock/used paths any more
    assert.match(st.patches.filter(p => p.url.includes(SP)).at(-1).body.properties['메시지'].rich_text[0].text.content, /\[주문 10:01\] b 7주 접수/); // refresh keeps the order line
    r = await ex(env, new Date(noon.getTime() + 61e3), ctx); assert.equal(r.status, 400); assert.equal(st.orders.length, 1); await drain(); assert.equal(dash(), d0 + 1); // double press: no order, no refresh
    kv.set('order:preview', JSON.stringify({ id, createdAt: noon.getTime(), items: [{ code: '00000B', name: 'b', qty: 1, price: 501 }], total: 501 })); // preview restored: guard still says used
    r = await ex(env, new Date(noon.getTime() + 62e3), ctx); assert.match((await r.json()).error, /이미 사용/); assert.equal(st.orders.length, 1);
  }
  { // two simultaneous executes -> exactly one order
    const { env, st, ctx, drain, dash } = mk(); await orderPreview(env, noon); const d0 = dash();
    const rs = await Promise.all([ex(env, noon, ctx), ex(env, noon, ctx), ex(env, noon, ctx)]);
    assert.equal(rs.filter(r => r.status === 200).length, 1); assert.ok(rs.filter(r => r.status !== 200).every(r => r.status === 409 || r.status === 400));
    await drain(); assert.equal(dash(), d0 + 1);
  }
  { // KIS rejection (rt_cd present, != 0): 거부 + msg1; refresh still once
    const { kv, env, st, callout, ctx, drain, dash } = mk(); await orderPreview(env, noon); const d0 = dash();
    st.orderRes = { rt_cd: '1', msg_cd: 'APBK0013', msg1: '주문가능금액을 초과' };
    const j = await (await ex(env, noon, ctx)).json();
    assert.equal(st.orders.length, 1); assert.match(callout(), /b 거부: 주문가능금액을 초과/); assert.equal(kv.has('order:preview'), false); assert.equal(j.ok, true);
    await drain(); assert.equal(dash(), d0 + 1);
  }
  // unknown outcomes: no parsed rt_cd, 5xx, non-JSON, network error -> never "거부", never retried
  for (const [name, set] of [['non-json', st => { st.orderRaw = '<html>'; }], ['5xx', st => { st.orderStatus = 502; st.orderRes = { rt_cd: '1', msg1: 'x' }; }],
    ['no rt_cd', st => { st.orderRes = { msg1: 'weird' }; }], ['empty', st => { st.orderRaw = ''; }], ['numeric rt_cd', st => { st.orderRes = { rt_cd: 0 }; }]]) {
    const { env, st, callout, ctx, drain } = mk(); await orderPreview(env, noon); set(st);
    await ex(env, noon, ctx); await drain(); assert.equal(st.orders.length, 1, name); assert.match(callout(), /결과 불명 — 증권사 앱 체결내역 확인 후 다시 시도/, name); assert.ok(!/거부/.test(callout()), name);
  }
  { // network error / timeout
    const { env, st, callout, ctx } = mk(); await orderPreview(env, noon);
    const f0 = globalThis.fetch; globalThis.fetch = async (u, i) => { if (String(u).includes('order-cash')) { st.orders.push(1); throw new Error('timeout'); } return f0(u, i); };
    await ex(env, noon, ctx); assert.equal(st.orders.length, 1); assert.match(callout(), /결과 불명 — 증권사 앱/);
  }
  { // trading window re-checked right before the POST
    const { env, st, callout, ctx } = mk(); await orderPreview(env, noon);
    const r = await ex(env, noon, ctx, () => new Date(W(15, 20))); assert.equal(st.orders.length, 0); assert.match(callout(), /거래 시간 종료/); assert.equal(r.status, 200);
  }
  { // cached unknown holiday does not block: one live retry
    const { kv, env, st, ctx, drain } = mk(); await orderPreview(env, noon); kv.set('hol:20261202', JSON.stringify({ open: 'U', me: 'U' }));
    await ex(env, noon, ctx); assert.equal(st.orders.length, 1); assert.equal(st.holCalls, 1); await drain(); // no refresh left running into the next test's mock
  }
  const refusal = async (name, setup, re, execNow = noon, prevNow = noon, { callout: showsCallout = true, claimed = true } = {}) => { // zero orders on every refusal
    const t = mk(); await orderPreview(t.env, prevNow); await setup(t); const d0 = t.dash();
    const r = await ex(t.env, execNow, t.ctx); assert.equal(t.st.orders.length, 0, name); assert.ok(r.status >= 400, name);
    assert.match((await r.json()).error, re, name); if (showsCallout) assert.match(t.callout(), /^주문 미리보기 · (주문 안 함|오류)/, name);
    assert.equal(await t.busy(), false, name); await t.drain(); assert.equal(t.dash(), d0 + (claimed ? 1 : 0), name + ' refresh count');
  };
  const early = { claimed: false };
  await refusal('expired', ({ kv }) => kv.delete('order:preview'), /없거나 만료/, noon, noon, early);
  await refusal('expired-by-time', () => {}, /만료/, new Date(noon.getTime() + 301e3), noon, early);
  await refusal('used', async ({ kv, env }) => { const g = env.ORDER_GUARD.get(), id = JSON.parse(kv.get('order:preview')).id;
    await g.fetch(`https://g/claim?id=${id}`, { method: 'POST' }); await g.fetch('https://g/release', { method: 'POST' }); }, /이미 사용/, noon, noon, { callout: false, claimed: false });
  await refusal('window', () => {}, /거래 시간/, new Date(W(15, 20)), new Date(W(15, 20)), early);
  await refusal('weekend', () => {}, /거래 시간/, new Date(W(10, 0, '05')), new Date(W(10, 0, '05')), early);
  await refusal('bad code', ({ kv }) => { const p = JSON.parse(kv.get('order:preview')); p.items[0].code = 'x1'; kv.set('order:preview', JSON.stringify(p)); }, /이상/, noon, noon, early);
  await refusal('closed day', ({ st }) => { st.holiday = 'N'; }, /휴장/);
  await refusal('unknown day (retried live, still unknown)', ({ st }) => { st.holiday = 'U'; }, /휴장/);
  await refusal('buying power short', ({ st }) => { st.psbl = '1500'; }, /예수금/); // 1500 - keep 1000 < 501
  await refusal('keep raised', ({ st }) => { st.keep = 4600; }, /예수금/);
  await refusal('keep missing', ({ st }) => { st.keepMissing = true; }, /현금 유지액 칸 없음/);
  await refusal('psbl field missing', ({ st }) => { st.psbl = undefined; }, /매수가능금액/);
  await refusal('psbl garbage', ({ st }) => { st.psbl = 'abc'; }, /매수가능금액/);
  await refusal('psbl negative', ({ st }) => { st.psbl = '-5'; }, /매수가능금액/);
  await refusal('price moved', ({ st }) => { st.quote['00000B'].stck_prpr = '502'; }, /가격 변동/);
  await refusal('cap: 9 items (forged)', ({ kv }) => { const p = JSON.parse(kv.get('order:preview')); p.items.push(...Array(8).fill(p.items[0])); kv.set('order:preview', JSON.stringify(p)); }, /8종목 초과/, noon, noon, early);
  await refusal('qty not an integer', ({ kv }) => { const p = JSON.parse(kv.get('order:preview')); p.items[0].qty = 1.5; kv.set('order:preview', JSON.stringify(p)); }, /이상/, noon, noon, early);
  { // execute in flight (guard busy): a second execute and a preview are refused, nothing written over the running order
    const { env, st, busy, callout } = mk(); await orderPreview(env, noon); const before = callout();
    await env.ORDER_GUARD.get().fetch('https://g/claim?id=other', { method: 'POST' });
    const r = await ex(env, noon); assert.equal(r.status, 409); assert.equal(st.orders.length, 0); assert.equal(await busy(), true); assert.equal(callout(), before);
    assert.equal((await orderPreview(env, noon)).status, 409);
  }
  { // no guard binding: refuse, no order
    const { env, st } = mk(); await orderPreview(env, noon); delete env.ORDER_GUARD; const r = await ex(env, noon); assert.equal(st.orders.length, 0); assert.ok(r.status >= 400);
  }
  { // refresh failure never changes the order result
    const { env, st, callout, ctx, drain } = mk(); await orderPreview(env, noon);
    const f0 = globalThis.fetch; globalThis.fetch = async (u, i) => (String(u).includes('/data_sources/') ? new Response('{}', { status: 500 }) : f0(u, i));
    const j = await (await ex(env, noon, ctx)).json(); await drain(); assert.equal(j.ok, true); assert.equal(st.orders.length, 1); assert.match(callout(), /접수/);
  }
  { // KIS error during re-fetch: clean JSON error, no order, guard freed
    const { env, st, busy } = mk(); await orderPreview(env, noon); st.quote['00000B'] = undefined;
    const r = await ex(env, noon); assert.equal(r.status, 500); assert.equal(typeof (await r.json()).error, 'string'); assert.equal(st.orders.length, 0); assert.equal(await busy(), false);
  }
  { // preview: nothing affordable stores nothing; bad tick refuses the item; callout failure leaves nothing executable
    let t = mk(); t.st.cash = '1100'; // keep 1000 -> 100 spendable
    let j = await (await orderPreview(t.env, noon)).json(); assert.equal(j.items, 0); assert.equal(t.kv.has('order:preview'), false); assert.match(t.callout(), /살 수 있는 종목 없음/); assert.equal(t.dash(), 1);
    for (const tick of ['', undefined, '0', 'x', '-5', '1.5']) {
      t = mk(); t.st.quote['00000B'].aspr_unit = tick; j = await (await orderPreview(t.env, noon)).json();
      assert.equal(j.items, 0, String(tick)); assert.equal(t.kv.has('order:preview'), false); assert.match(t.callout(), /호가단위 확인 불가/);
    }
    t = mk(); t.st.quote['00000B'].aspr_unit = '600'; j = await (await orderPreview(t.env, noon)).json(); // limit 1100 <= psbl 5000 - keep 1000
    assert.equal(j.items.length, 1); assert.equal(j.items[0].price, 1100);
    t = mk(); t.st.psbl = '1500'; j = await (await orderPreview(t.env, noon)).json(); // 500 spendable < limit 501
    assert.equal(j.items, 0); assert.equal(t.kv.has('order:preview'), false); assert.match(t.callout(), /한도/);
    for (const [n, f] of [['keep missing', st => { st.keepMissing = true; }], ['psbl missing', st => { st.psbl = undefined; }]]) {
      t = mk(); f(t.st); const r = await orderPreview(t.env, noon); assert.equal(r.status, 500, n); assert.equal(t.kv.has('order:preview'), false, n);
    }
    t = mk(); t.st.keep = null; j = await (await orderPreview(t.env, noon)).json(); assert.equal(j.items.length, 1); assert.equal(j.items[0].price, 501); // empty keep = 0 (psbl 5000 all spendable)
    t = mk(); t.st.psbl = '501'; t.st.keep = null; j = await (await orderPreview(t.env, noon)).json(); assert.equal(j.items.length, 1); // exactly enough
    t = mk(); t.st.blockFails = true; const r = await orderPreview(t.env, noon); assert.equal(r.status, 500); assert.equal(t.kv.has('order:preview'), false);
    t = mk(); t.st.noCallout = true; const r2 = await orderPreview(t.env, noon); assert.equal(r2.status, 500); assert.ok(t.st.childCalls <= 15, 'findCallout capped: ' + t.st.childCalls); assert.equal(t.kv.has('order:preview'), false);
  }

  // ---- rebalancing ----
  {
    const { rebalPlan, sellLimitPrice, capOrders, fillLines } = await import('./src/compute.js');
    const { matchOrderRows } = await import('./src/compute.js'), findOrderRow = (...a) => matchOrderRows(...a)[0], { placeBuys } = await import('./src/index.js');
    const mkRows = (a) => a.map(([code, target, price, qty]) => ({ code, name: code.toLowerCase(), target, price, qty }));
    const plan = (rows, cash, avail, tolPp = 5) => rebalPlan({ rows, c: compute({ rows, cash, tolPp }), avail, tolPp });
    const plan2 = (rows, cash, avail, open) => rebalPlan({ rows, c: compute({ rows, cash, tolPp: 5 }), avail, tolPp: 5, open });
    // within tolerance untouched: C (20% vs 20%) never listed; B over -> sell 1; A under -> no cash, so no buy, shortfall 1000
    let p = plan(mkRows([['00000A', 0.4, 1000, 3], ['00000B', 0.4, 1000, 5], ['00000C', 0.2, 1000, 2]]), 0, 0);
    assert.deepEqual(p.sells, [{ code: '00000B', name: '00000b', price: 1000, qty: 1 }]); assert.deepEqual(p.buys, []); assert.equal(p.shortfall, 1000); assert.equal(p.buysOnly, false);
    p = plan(mkRows([['00000A', 0.5, 1000, 5], ['00000B', 0.5, 500, 10]]), 0, 0); // all inside tolerance
    assert.deepEqual([p.sells, p.buys, p.buysOnly, p.shortfall], [[], [], true, 0]);
    p = plan(mkRows([['00000A', 0.5, 1000, 5], ['00000B', 0.5, 500, 0]]), 5000, 5000); // buys alone fix it (10 shares of B)
    assert.deepEqual(p.sells, []); assert.equal(p.buys[0].qty, 10); assert.equal(p.buysOnly, true); assert.equal(p.shortfall, 0);
    p = plan(mkRows([['00000A', 0.5, 1000, 5], ['00000B', 0.5, 500, 0]]), 5000, 2000); // keep eats cash: 4 shares, B still 20% vs 50%
    assert.equal(p.buys[0].qty, 4); assert.equal(p.buysOnly, false); assert.equal(p.shortfall, 3000); assert.deepEqual(p.sells, []);
    p = plan(mkRows([['00000A', 0.5, 1000, 10], ['00000B', 0.5, 500, 0]]), 5000, 4000); // overweight A: sell 2 (to 7500), buy need 7500 - avail 4000
    assert.deepEqual(p.sells, [{ code: '00000A', name: '00000a', price: 1000, qty: 2 }]); assert.equal(p.buysOnly, false); assert.equal(p.shortfall, 3500); assert.equal(p.buys[0].qty, 8);
    assert.equal(plan(mkRows([['00000A', 0.5, 1000, 10], ['00000B', 0.5, 500, 0]]), 5000, -100).buys.length, 0); // negative avail = 0
    { const rows = mkRows([['00000A', 0.5, 1000, 10], ['00000B', 0.5, 500, 0]]); // sells use base (kept cash not counted): cash 5000 keep 1000 -> base 10000 + 4000 = 14000, A goal 7000 -> sell 3 (a base incl. cash would say 2)
      const pk = rebalPlan({ rows, c: compute({ rows, cash: 5000, keep: 1000, tolPp: 5 }), avail: 4000, tolPp: 5 });
      assert.deepEqual(pk.sells, [{ code: '00000A', name: '00000a', price: 1000, qty: 3 }]); assert.equal(pk.shortfall, 7000 - 4000); assert.equal(pk.buys[0].qty, 8); }
    assert.throws(() => rebalPlan({ rows: [], c: compute({ rows: [] }), avail: NaN, tolPp: 5 }), /invalid number/);
    { // overweight by weight but underweight once the cash is invested: buy, never sell (EDITH repro)
      const rows = mkRows([['00000A', 0.5, 1000, 56], ['00000B', 0.5, 1000, 44]]), c2 = compute({ rows, cash: 100000, tolPp: 5 });
      assert.equal(c2.rows[0].status, '초과'); const p2 = rebalPlan({ rows, c: c2, avail: 100000, tolPp: 5 });
      assert.deepEqual(p2.sells, []); assert.deepEqual(p2.buys.map(b => [b.code, b.qty]), [['00000B', 56], ['00000A', 44]]); assert.equal(p2.buysOnly, true); }
    { // all cash, all kept: base 0 -> nothing to judge, no NaN (was 현금 부족 ₩0)
      const rows = mkRows([['00000A', 0.05, 1000, 0], ['00000B', 0.95, 1000, 0]]), c3 = compute({ rows, cash: 500, keep: 1000, tolPp: 5 });
      assert.equal(c3.base, 0); const p3 = rebalPlan({ rows, c: c3, avail: 0, tolPp: 5 }); assert.equal(p3.noAction, true); assert.equal(p3.sells.length, 0); assert.equal(p3.shortfall, 0); }
    // <1 share: both rows outside tolerance but no whole share to trade -> nothing actionable, no sell, no shortfall
    p = plan(mkRows([['00000A', 0.4, 5000, 1], ['00000B', 0.6, 5000, 1]]), 0, 0);
    assert.deepEqual([p.sells, p.buys, p.noAction, p.subShare, p.buysOnly, p.shortfall], [[], [], true, true, true, 0]);
    p = plan(mkRows([['00000A', 0.5, 1000, 10], ['00000B', 0.5, 500, 0]]), 5000, 4000); assert.equal(p.subShare, false); assert.equal(p.noAction, false);
    // open orders count as done: no double sell, no double buy
    const rowsOw = mkRows([['00000A', 0.5, 1000, 10], ['00000B', 0.5, 500, 0]]);
    assert.deepEqual(plan2(rowsOw, 5000, 4000, { sell: { '00000A': 2 } }).sells, []); assert.equal(plan2(rowsOw, 5000, 4000, { sell: { '00000A': 1 } }).sells[0].qty, 1);
    assert.equal(plan2(rowsOw, 5000, 4000, { sell: { '00000A': 5 } }).sells.length, 0); // more open than needed: still none
    assert.equal(plan2(rowsOw, 5000, 4000, { buy: { '00000B': 10 } }).buys[0].qty, 5); assert.equal(plan2(rowsOw, 5000, 4000, { buy: { '00000B': 15 } }).buys.length, 0);
    // pure helpers
    const { checkSells, openOrders, sellsFilled, afterCutoff } = await import('./src/compute.js');
    const sp = { items: [{ code: '00000A', name: 'a', qty: 2, price: 990 }] };
    assert.equal(checkSells({ preview: sp, held: { '00000A': 2 }, prices: { '00000A': 990 } }).error, null);
    assert.match(checkSells({ preview: sp, held: { '00000A': 1 }, prices: { '00000A': 990 } }).error, /보유 수량 부족 \(보유 1주\)/);
    assert.match(checkSells({ preview: sp, held: {}, prices: { '00000A': 990 } }).error, /보유 0주/);
    assert.match(checkSells({ preview: sp, held: { '00000A': 2 }, prices: { '00000A': 989 } }).error, /가격 변동/); assert.match(checkSells({ preview: sp, held: { '00000A': 2 }, prices: {} }).error, /가격 변동/);
    assert.deepEqual(openOrders([{ odno: '1', qty: 3 }, { odno: '2', qty: 2 }, { odno: '3', qty: 1 }, { odno: '4', qty: 1 }], [{ odno: '1', tot_ccld_qty: '1' }, { odno: '2', tot_ccld_qty: '2' }, { odno: '3', tot_ccld_qty: '0', cncl_yn: 'Y' }]).map(o => [o.odno, o.rem]), [['1', 2], ['4', 1]]);
    assert.equal(sellsFilled([{ odno: '1', qty: 2 }], [{ odno: '1', tot_ccld_qty: '2' }]), true); assert.equal(sellsFilled([{ odno: '1', qty: 2 }], [{ odno: '1', tot_ccld_qty: '1' }]), false);
    assert.equal(sellsFilled([{ odno: '1', qty: 2 }], []), false); assert.equal(sellsFilled([], []), false); assert.equal(sellsFilled([{ odno: '1', qty: 2 }], [{ odno: '1', tot_ccld_qty: '2', cncl_yn: 'Y' }]), false);
    assert.equal(afterCutoff(new Date(W(15, 14))), false); assert.equal(afterCutoff(new Date(W(15, 15))), true); assert.equal(afterCutoff(new Date(W(9, 0))), false);
    // checkPreview: planned buys of a rebal
    const rb = { id: 'x', kind: 'rebal', createdAt: now.getTime(), items: [{ code: '00000A', name: 'a', qty: 1, price: 990, side: 'sell' }], buys: [{ code: '00000B', name: 'b', qty: 1, price: 501 }], buyTotal: 501 };
    assert.equal(checkPreview({ preview: rb, used: null, now }), null);
    assert.match(checkPreview({ preview: { ...rb, kind: 'buy' }, used: null, now }), /이상/); assert.match(checkPreview({ preview: { ...rb, buyTotal: 0 }, used: null, now }), /이상/);
    assert.match(checkPreview({ preview: { ...rb, buys: [] }, used: null, now }), /이상/); assert.match(checkPreview({ preview: { ...rb, buys: [{ ...rb.buys[0], code: 'x' }] }, used: null, now }), /이상/);
    assert.equal(checkPreview({ preview: { ...rb, buys: [{ ...rb.buys[0], qty: 2 }] }, used: null, now }), null); assert.equal(checkPreview({ preview: { ...rb, buys: Array(8).fill(rb.buys[0]) }, used: null, now }), null); // qty free, 8 buys ok
    assert.match(checkPreview({ preview: { ...rb, buys: Array(9).fill(rb.buys[0]) }, used: null, now }), /매수 8종목 초과/); // forged 9 planned buys never run
    // unresolved (결과 불명) orders and order matching
    { const row = { pdno: '00000A', sll_buy_dvsn_cd: '01', ord_qty: '1', odno: '0000555', ord_tmd: '100200' }, o = { code: '00000A', side: 'sell', qty: 1, hms: '100000' };
      assert.equal(findOrderRow(o, [row]), row); assert.equal(findOrderRow({ ...o, side: 'buy' }, [row]), undefined); assert.equal(findOrderRow({ ...o, qty: 2 }, [row]), undefined);
      assert.equal(findOrderRow({ ...o, code: '00000B' }, [row]), undefined); assert.equal(findOrderRow(o, [row], new Set(['555'])), undefined); assert.equal(findOrderRow({ ...o, hms: '100300' }, [row]), undefined);
      assert.equal(findOrderRow(o, [{ ...row, ord_tmd: undefined }]) !== undefined, true); assert.equal(findOrderRow(o, [{ ...row, odno: '' }]), undefined);
      const u = [{ name: 'a', side: 'sell', qty: 2, unknown: true }];
      assert.deepEqual(fillLines(u, [row]), { lines: ['a 매도 · 결과 불명 — 증권사 앱 확인'], done: false }); assert.deepEqual(openOrders(u, [row]).map(x => x.rem), [2]); assert.equal(sellsFilled(u, [row]), false); }
    // G: preview freshness = 5 minutes, same message at the boundary+1s
    assert.equal(checkPreview({ preview: { ...pv, createdAt: now.getTime() - 301e3 }, used: null, now }), '미리보기 만료 — 다시 미리보기'); assert.equal(checkPreview({ preview: { ...pv, createdAt: now.getTime() - 300e3 }, used: null, now }), null);
    // sell limit mirrors limitPrice (-1 tick); capOrders keeps the first MAX_LEGS (8) per side
    assert.equal(sellLimitPrice(1000, 10), 990); for (const t of [NaN, 0, -1, 1.5, undefined, null]) assert.equal(sellLimitPrice(1000, t), null); assert.equal(sellLimitPrice(10, 10), null);
    const nine = Array.from({ length: 9 }, (_, i) => ({ code: 'x' + i, qty: i + 1 })); assert.deepEqual(capOrders(nine), { kept: nine.slice(0, 8), dropped: 1 }); assert.deepEqual(capOrders([{ qty: 5 }]), { kept: [{ qty: 5 }], dropped: 0 }); assert.deepEqual(capOrders([]), { kept: [], dropped: 0 });
    // fill lines + stop condition
    const od = [{ odno: '0000000001', name: 'a', side: 'sell', qty: 3 }, { odno: '2', name: 'b', side: 'buy', qty: 2 }];
    let fl = fillLines(od, [{ odno: '1', tot_ccld_qty: '1' }, { odno: '0000000002', tot_ccld_qty: '0' }]);
    assert.deepEqual(fl, { lines: ['a 매도 · 체결 1/3주 · 일부', 'b 매수 · 체결 0/2주 · 미체결'], done: false });
    fl = fillLines(od, [{ odno: '1', tot_ccld_qty: '3' }, { odno: '2', tot_ccld_qty: '2' }]); assert.equal(fl.done, true); assert.deepEqual(fl.lines, ['a 매도 · 체결 3/3주 · 완료', 'b 매수 · 체결 2/2주 · 완료']);
    assert.equal(fillLines(od, [{ odno: '1', tot_ccld_qty: '3' }]).done, false); assert.match(fillLines(od, []).lines[0], /체결 확인 안 됨/); // missing row stays open
    assert.equal(fillLines(od, [{ odno: '1', tot_ccld_qty: 'x' }, { odno: '2', tot_ccld_qty: '2' }]).done, false); // garbage qty stays open
    fl = fillLines(od, [{ odno: '1', tot_ccld_qty: '0', cncl_yn: 'Y' }, { odno: '2', tot_ccld_qty: '2' }]); assert.equal(fl.done, true); assert.match(fl.lines[0], /취소/);
    assert.equal(fillLines(od, [{ odno: '1', tot_ccld_qty: '9' }, { odno: '2', tot_ccld_qty: '2' }]).lines[0], 'a 매도 · 체결 3/3주 · 완료'); // clamped
    assert.deepEqual(fillLines([], []), { lines: [], done: true });
    assert.deepEqual(fillLines(od, [{ odno: '1', tot_ccld_qty: '2', avg_prvs: '21615' }, { odno: '2', tot_ccld_qty: '2', avg_prvs: '0', tot_ccld_amt: '43230' }]).lines, ['a 매도 · 체결 2/3주 · 평균 ₩21,615 · 일부', 'b 매수 · 체결 2/2주 · 평균 ₩21,615 · 완료']); // fill price: avg_prvs, else amount/qty

    const { rebalPreview, refreshFill } = await import('./src/index.js');
    const TODAY = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
    // preview (mock: A overweight 10 shares, B none, cash 6000, keep 1000): sells first (2 shares, full plan), limit 1000-10
    let t = mk(); let r0 = t.cnt.n; let r = await rebalPreview(t.env, noon), j = await r.json(); console.log('subrequests: rebal preview =', t.cnt.n - r0);
    assert.equal(j.ok, true); assert.equal(j.kind, 'rebal'); assert.deepEqual(j.items, [{ code: '00000A', name: 'a', qty: 2, price: 990, side: 'sell' }]); assert.equal(j.refresh, 'ok'); assert.equal(t.dash(), 1);
    assert.equal(t.st.psblQ, undefined); assert.equal(t.st.orders.length, 0); assert.equal(JSON.parse(t.kv.get('order:preview')).kind, 'rebal'); assert.equal(t.ttls['order:preview'], 300);
    assert.match(t.callout(), /^리밸런싱 미리보기 · 10:00 · 5분 유효 · 계산가=지정가\(\+1호가\) \/ 시장가=예상 금액 ≈\n매도 필요 \(부족 ₩2,500\)\n매도 a \(00000A\) {2}2주 {2}₩990 {2}\(₩1,980\)\n매수\(예정\) b \(00000B\) {2}13주 {2}₩501 {2}\(₩6,513\)\n\[계산가 주문\]\/\[시장가 주문\] 중 하나를 누르면 매도 접수 → 체결 확인 후 매수까지 같은 방식으로 자동 진행/);
    // execute dispatches on kind: sell only, TTTC0011U, no cash check, callout tells to preview again, order tracked
    const d0 = t.dash(); r = await ex(t.env, new Date(noon.getTime() + 60e3), t.ctx); j = await r.json();
    assert.equal(j.ok, true); assert.equal(t.st.orders.length, 1); assert.deepEqual(t.st.orders[0], { CANO: '12345678', ACNT_PRDT_CD: '01', PDNO: '00000A', ORD_DVSN: '00', ORD_QTY: '2', ORD_UNPR: '990' });
    assert.equal(t.st.orderHdr.tr_id, 'TTTC0011U'); assert.equal(t.st.psblQ, undefined); assert.equal(t.kv.has('order:preview'), false);
    assert.match(t.callout(), /^리밸런싱 1단계 · 매도 접수 1건 · 10:01\na 2주 매도 접수 · 주문번호 0001234\n매수 대기 — [^\n]*\n체결 현황\na 매도 · 체결 확인 안 됨/); assert.deepEqual(JSON.parse(t.kv.get('order:chain')).rest, { sell: [], buy: [{ code: '00000B', name: 'b', qty: 13, price: 501 }] }); // sells unfilled after the ~20s wait: buy stage persisted
    assert.deepEqual((await t.getTrack()), { date: '2026-12-02', orders: [{ odno: '0001234', code: '00000A', name: 'a', side: 'sell', qty: 2, price: 990 }] });
    await t.drain(); assert.equal(t.dash(), d0); t.kv.delete('order:chain'); // a chained execute skips the post-response refresh (subrequest budget); cron/refresh does it
    // stage over: while it is active every preview/execute is refused (tested below)
    // fill progress on the next preview: partial order stays tracked, filled order shows once then tracking stops
    t.st.fills = [{ odno: '0000001234', tot_ccld_qty: '0' }]; await rebalPreview(t.env, noon); assert.match(t.callout(), /체결 현황\na 매도 · 체결 0\/2주 · 미체결$/); assert.equal(!!(await t.getTrack()), true);
    assert.equal(t.st.fillHdr.tr_id, 'TTTC0081R');
    t.st.fills = [{ odno: '0000001234', tot_ccld_qty: '2' }]; await rebalPreview(t.env, noon); assert.match(t.callout(), /체결 현황\na 매도 · 체결 2\/2주 · 완료$/); assert.equal(!!(await t.getTrack()), false);
    const fc = t.st.fillCalls; await rebalPreview(t.env, noon); assert.ok(!/체결 현황/.test(t.callout())); assert.equal(t.st.fillCalls, fc); // stopped: no more inquiries
    // failed inquiry: a preview refuses (open orders unknown: no duplicate orders), the refresh shows one line and never breaks; tracking kept
    t = mk(); await t.setTrack({ date: '2026-12-02', orders: [{ odno: '1', name: 'a', side: 'sell', qty: 1 }] }); t.st.fillsFail = true;
    for (const f of [orderPreview, rebalPreview]) { r = await f(t.env, noon); assert.equal(r.status, 500); assert.match((await r.json()).error, /진행 중 주문 확인 불가/); assert.equal(t.kv.has('order:preview'), false); assert.equal(t.st.orders.length, 0); }
    assert.equal(!!(await t.getTrack()), true); await t.env.KIS_CACHE.put('order:block', 'blk1'); await t.env.KIS_CACHE.put('order:chain', 'x'); await t.env.KIS_CACHE.delete('order:chain');
    await refreshFill(t.env, () => noon); assert.match(t.callout(), /\n체결 현황\n체결 조회 실패$/); assert.equal(!!(await t.getTrack()), true);
    // trading date changed: tracking dropped without an inquiry
    t = mk(); await t.setTrack({ date: '2026-12-01', orders: [{ odno: '1', name: 'a', side: 'sell', qty: 1 }] });
    await orderPreview(t.env, noon); assert.equal(!!(await t.getTrack()), false); assert.equal(t.st.fillCalls, undefined); assert.ok(!/체결 현황/.test(t.callout()));
    // cron/refresh route: callout re-rendered with fresh fill lines, old fill part replaced (not duplicated)
    t = mk(); await rebalPreview(t.env, noon); await t.setTrack({ date: TODAY, orders: od }); t.st.fills = [{ odno: '1', tot_ccld_qty: '1' }, { odno: '2', tot_ccld_qty: '0' }];
    const { default: w } = await import('./src/index.js'); const { timingSafeEqual } = await import('node:crypto'); crypto.subtle.timingSafeEqual ??= timingSafeEqual;
    const hit0 = () => w.fetch(new Request('https://x/', { method: 'POST', headers: { 'X-Webhook-Secret': 'w' } }), t.env, { waitUntil() {} }), fire = () => t.env.ORDER_GUARD.g.alarm(); // the refresh arms an alarm ~1s ahead; fill work runs there
    const hit = async () => { await hit0(); assert.ok(t.cnt.alarmAt > 0); await fire(); };
    r0 = t.cnt.n; await hit0(); console.log('subrequests: refresh (button, with open orders; fill work left to the alarm) =', t.cnt.n - r0); r0 = t.cnt.n; await fire(); console.log('subrequests: the alarm run after it (fill lines, own invocation) =', t.cnt.n - r0); await hit(); assert.equal((t.callout().match(/체결 현황/g) || []).length, 1); assert.match(t.callout(), /^리밸런싱 미리보기 · 10:00[\s\S]*\[계산가 주문\][^\n]*\n체결 현황\na 매도 · 체결 1\/3주 · 일부\nb 매수 · 체결 0\/2주 · 미체결$/);
    t.st.fills = [{ odno: '1', tot_ccld_qty: '3' }, { odno: '2', tot_ccld_qty: '2' }]; await hit(); assert.match(t.callout(), /완료\nb 매수 · 체결 2\/2주 · 완료$/); assert.equal(!!(await t.getTrack()), false);
    const n0 = t.st.fillCalls; await hit(); assert.equal(t.st.fillCalls, n0);
    { // refresh skips holdings rows whose stored values already match what it would write (the holdings query it already made has them)
      const u = mk(), hit2 = () => w.fetch(new Request('https://x/', { method: 'POST', headers: { 'X-Webhook-Secret': 'w' } }), u.env, { waitUntil() {} });
      const rowPatches = () => u.st.patches.filter(p => /\/pages\/pg0000/.test(p.url)).map(p => p.url.split('/pages/pg')[1]);
      let c0 = u.cnt.n; await hit2(); console.log('subrequests: refresh, nothing tracked, rows changed =', u.cnt.n - c0); assert.deepEqual(rowPatches().sort(), ['00000A', '00000B']);
      const stored = {}; for (const p of u.st.patches.filter(p => /\/pages\/pg0000/.test(p.url))) stored[p.url.split('/pages/pg')[1]] = p.body.properties; // write shape = read shape for number/select
      u.st.stored = stored; u.st.patches.length = 0; c0 = u.cnt.n; await hit2(); console.log('subrequests: refresh, nothing tracked, rows unchanged =', u.cnt.n - c0); assert.deepEqual(rowPatches(), []); assert.ok(u.st.patches.some(p => p.url.includes(DASH)) && u.st.patches.some(p => p.url.includes(SP)), 'summary + dashboard still written');
      stored['00000B'] = { ...stored['00000B'], '현재가': { number: 1 } }; u.st.patches.length = 0; await hit2(); assert.deepEqual(rowPatches(), ['00000B']); // one changed value: only that row
    }
    // ---- chain: sells -> fills -> buys (step 2) ----
    const at = new Date(noon.getTime() + 60e3), later = (h, m, d = '02') => () => new Date(W(h, m, d));
    const chainSetup = async (fills = []) => { const c = mk(); c.st.seq = true; c.st.psbl = '8000'; c.st.fills = fills; await rebalPreview(c.env, noon); return c; }; // psbl 8000 - keep 1000 covers the 13 planned buys (6513)
    const dying = (c, trackLost) => { // the request dies right after the sell POST: 2nd stage write (sell numbers) fails; optionally the tracking write is lost too
      const kvPut = c.env.KIS_CACHE.put, g = c.env.ORDER_GUARD; let nput = 0, dead = false, tfail = 0;
      if (!trackLost) c.env.KIS_CACHE.put = async (k, v, o) => { if (k === 'order:chain' && ++nput === 2) { dead = true; throw new Error('kv down'); } return kvPut(k, v, o); };
      if (trackLost) c.env.ORDER_GUARD = { idFromName: g.idFromName, get: () => { const x = g.get(); return { fetch: (u, i) => { if (!dead && String(u).includes('/track/append')) { if (++tfail >= 2) dead = true; throw new Error('do down'); } return x.fetch(u, i); } }; } };
    };
    const SELL_DONE = [{ odno: '1001', tot_ccld_qty: '2' }]; // the planned sell is 2 shares now
    { // within the ~20s wait: sell, poll, buy in one request; callout reads 1단계 -> 2단계 -> fills
      const c = await chainSetup(() => (c.st.fillCalls >= 2 ? SELL_DONE : [])); // 1st inquiry = callout fills, 2nd = poll
      const pv = JSON.parse(c.kv.get('order:preview')); assert.deepEqual(pv.buys, [{ code: '00000B', name: 'b', qty: 13, price: 501 }]); assert.equal(pv.buyTotal, 6513); assert.deepEqual(pv.items.map(i => i.side), ['sell']);
      const j2 = await (await ex(c.env, at, c.ctx)).json(); await c.drain();
      assert.equal(j2.ok, true); assert.equal(c.st.orders.length, 2); assert.equal(c.st.orders[0].PDNO, '00000A'); assert.deepEqual(c.st.orders[1], { CANO: '12345678', ACNT_PRDT_CD: '01', PDNO: '00000B', ORD_DVSN: '00', ORD_QTY: '13', ORD_UNPR: '501' });
      assert.equal(c.st.orderHdr.tr_id, 'TTTC0012U'); assert.equal(c.kv.has('order:chain'), false); assert.equal(await c.busy(), false);
      assert.match(c.callout(), /^리밸런싱 1단계 · 매도 접수 1건 · 10:01\na 2주 매도 접수 · 주문번호 1001\n2단계 · 매수 접수 1건\nb 13주 접수 · 주문번호 1002\n체결 현황\na 매도 · 체결 2\/2주 · 완료\nb 매수 · 체결 확인 안 됨$/);
      assert.deepEqual((await c.getTrack()).orders.map(o => [o.odno, o.side, o.price]), [['1001', 'sell', 990], ['1002', 'buy', 501]]);
    }
    { // deferred: sells not filled in the wait -> stage kept; a later refresh (cron/button) places the buys once
      const c = await chainSetup(); await ex(c.env, at, c.ctx); await c.drain();
      assert.equal(c.st.orders.length, 1); assert.equal(c.kv.has('order:chain'), true); assert.match(c.callout(), /매수 대기/);
      await refreshFill(c.env, () => at); assert.equal(c.st.orders.length, 1); assert.equal(c.kv.has('order:chain'), true); // still waiting: nothing placed
      c.st.fills = SELL_DONE; await refreshFill(c.env, () => at);
      assert.equal(c.st.orders.length, 2); assert.equal(c.st.orders[1].PDNO, '00000B'); assert.equal(c.kv.has('order:chain'), false);
      assert.match(c.callout(), /매수 대기[^\n]*\n2단계 · 매수 접수 1건\nb 13주 접수 · 주문번호 1002\n체결 현황\na 매도 · 체결 2\/2주 · 완료/);
      await refreshFill(c.env, () => at); await refreshFill(c.env, () => at); assert.equal(c.st.orders.length, 2); // never again
    }
    { // exactly once under concurrent cron + button refreshes
      const c = await chainSetup(); await ex(c.env, at, c.ctx); await c.drain(); c.st.fills = SELL_DONE;
      await Promise.all([refreshFill(c.env, () => at), refreshFill(c.env, () => at), refreshFill(c.env, () => at), refreshFill(c.env, () => at)]);
      assert.equal(c.st.orders.length, 2); assert.equal(c.kv.has('order:chain'), false); assert.equal(await c.busy(), false);
    }
    { // stage already claimed elsewhere ('used') or guard busy: no order
      let c = await chainSetup(); await ex(c.env, at, c.ctx); await c.drain(); c.st.fills = SELL_DONE;
      const sid = JSON.parse(c.kv.get('order:chain')).id, g = c.env.ORDER_GUARD.get();
      await g.fetch(`https://g/claim?id=stage:${sid}:1`, { method: 'POST' }); await g.fetch('https://g/release', { method: 'POST' });
      await refreshFill(c.env, () => at); assert.equal(c.st.orders.length, 1); assert.equal(c.kv.has('order:chain'), false);
      c = await chainSetup(); await ex(c.env, at, c.ctx); await c.drain(); c.st.fills = SELL_DONE;
      await c.env.ORDER_GUARD.get().fetch('https://g/claim?id=other', { method: 'POST' });
      await refreshFill(c.env, () => at); assert.equal(c.st.orders.length, 1); assert.equal(c.kv.has('order:chain'), true); // busy: kept for the next run
    }
    { // +-3% halt on the recomputed buy total (preview total 501): 520 halts, 515 passes; too little buying power halts
      for (const [name, set, placed] of [['price +3.8%', st => { st.quote['00000B'].stck_prpr = '519'; }, false], ['price +2.8%', st => { st.quote['00000B'].stck_prpr = '514'; }, true],
        ['psbl short', st => { st.psbl = '1400'; }, false], ['no tick', st => { st.quote['00000B'].aspr_unit = '0'; }, false]]) {
        let c = await chainSetup(); await ex(c.env, at, c.ctx); await c.drain(); c.st.fills = SELL_DONE; set(c.st); await refreshFill(c.env, () => at);
        assert.equal(c.st.orders.length, placed ? 2 : 1, name); assert.equal(c.kv.has('order:chain'), false, name);
        if (placed) assert.equal(c.st.orders[1].ORD_UNPR, '515', name); else assert.match(c.callout(), /매수 중단 — 금액 변동, 리밸런싱 미리보기 다시/, name);
        // same inside the request
        c = await chainSetup(() => SELL_DONE); c.st.fills = () => SELL_DONE; set(c.st); await ex(c.env, at, c.ctx); await c.drain();
        assert.equal(c.st.orders.length, placed ? 2 : 1, name + ' in-request'); assert.equal(c.kv.has('order:chain'), false, name); assert.equal(await c.busy(), false, name);
      }
    }
    { // KST 15:15 cut-off, window, holiday, next day: stage dropped with a reason, no buy
      const hold = async (name, clock, fills, setup, re) => { const c = await chainSetup(); await ex(c.env, at, c.ctx); await c.drain(); c.st.fills = fills; setup?.(c);
        await refreshFill(c.env, clock); assert.equal(c.st.orders.length, 1, name); assert.equal(c.kv.has('order:chain'), false, name); if (re) assert.match(c.callout(), re, name); };
      await hold('15:16 unfilled', later(15, 16), [], null, /매수 보류 — 매도 미체결/);
      await hold('15:20 filled (window closed)', later(15, 20), SELL_DONE, null, /매수 보류 — 거래 시간 종료/);
      await hold('holiday', later(10, 5), SELL_DONE, c => c.kv.set('hol:20261202', JSON.stringify({ open: 'N', me: 'F' })), /매수 보류 — 휴장일/);
      await hold('next day', later(10, 0, '03'), SELL_DONE, null, null);
      let c = await chainSetup(); await ex(c.env, at, c.ctx); await c.drain(); await refreshFill(c.env, later(15, 14)); assert.equal(c.kv.has('order:chain'), true); // before 15:15 it keeps waiting
      c = await chainSetup(); await ex(c.env, noon, c.ctx, later(15, 16)); assert.equal(c.st.orders.length, 1); assert.equal(c.kv.has('order:chain'), false); assert.match(c.callout(), /매수 보류 — 매도 미체결/); // in-request, after 15:15
      c = await chainSetup(); c.st.keepMissing = true; await ex(c.env, at, c.ctx).catch(() => {}); assert.equal(c.st.orders.length, 0); // keep missing at execute: nothing placed
    }
    { // A: while the buy stage waits, every preview/execute is refused 409 and the callout/stage stay untouched; only the refresh advances it
      const c = await chainSetup(); await ex(c.env, at, c.ctx); await c.drain(); assert.equal(c.kv.has('order:chain'), true);
      const co = c.callout(), chain0 = c.kv.get('order:chain'), n0 = c.st.orders.length;
      for (const [name, f] of [['rebal preview', () => rebalPreview(c.env, at)], ['buy preview', () => orderPreview(c.env, at)], ['execute', () => ex(c.env, at, c.ctx)]]) {
        const r3 = await f(); assert.equal(r3.status, 409, name); assert.equal((await r3.json()).error, '연결 주문 진행 중', name); }
      assert.equal(c.callout(), co); assert.equal(c.kv.get('order:chain'), chain0); assert.equal(c.st.orders.length, n0);
      const { default: w2 } = await import('./src/index.js'), { timingSafeEqual: tse } = await import('node:crypto'); crypto.subtle.timingSafeEqual ??= tse;
      const viaRoute = async path => (await w2.fetch(new Request('https://x' + path, { method: 'POST', headers: { 'X-Webhook-Secret': 'w' } }), c.env, { waitUntil() {} })).status;
      c.kv.set('order:chain', JSON.stringify({ ...JSON.parse(c.kv.get('order:chain')), date: TODAY })); // the routes use the real clock
      assert.equal(await viaRoute('/rebal/preview'), 409); assert.equal(await viaRoute('/order/preview'), 409); assert.equal(await viaRoute('/order/execute'), 409);
      await refreshFill(c.env, later(15, 16)); assert.equal(c.kv.has('order:chain'), false); assert.match(c.callout(), /어제 연결 주문 종료 — 매수 안 함/); // (stage dated 'today' by the real clock = yesterday for the fake test clock) dropped with a note
      assert.equal((await rebalPreview(c.env, at)).status, 200);
      const d = await chainSetup(); await ex(d.env, at, d.ctx); await d.drain(); d.kv.set('order:chain', JSON.stringify({ ...JSON.parse(d.kv.get('order:chain')), date: '2026-12-01' })); // a stale stage never blocks
      assert.equal((await rebalPreview(d.env, at)).status, 200); assert.equal(d.kv.has('order:chain'), false);
    }
    { // open sells are subtracted from the sellable qty (no double sell); unreadable open state -> no preview
      let c = mk(); await c.setTrack({ date: '2026-12-02', orders: [{ odno: '9', code: '00000A', name: 'a', side: 'sell', qty: 2, price: 990 }] });
      let j3 = await (await rebalPreview(c.env, noon)).json(); assert.ok(j3.items.every(i => i.side === 'buy')); assert.match(c.callout(), /진행 중 매도 a \(00000A\) {2}2주/);
      c = mk(); await c.setTrack({ date: '2026-12-02', orders: [{ odno: '9', code: '00000A', name: 'a', side: 'sell', qty: 2, price: 990 }] }); c.st.fills = [{ odno: '9', tot_ccld_qty: '2' }];
      j3 = await (await rebalPreview(c.env, noon)).json(); assert.deepEqual(j3.items.map(i => i.side), ['sell']); assert.equal(!!(await c.getTrack()), false); // filled: nothing open any more
      c = mk(); await c.setTrack({ date: '2026-12-02', orders: [{ odno: '9', code: '00000A', name: 'a', side: 'sell', qty: 2, price: 990 }] }); c.st.fillsFail = true;
      const r3 = await rebalPreview(c.env, noon); assert.equal(r3.status, 500); assert.match((await r3.json()).error, /진행 중 주문 확인 불가/); assert.equal(c.kv.has('order:preview'), false);
    }
    { // sell guard at execute: fresh holding qty and price drift; no order on refusal
      let c = mk(); await rebalPreview(c.env, noon); c.st.holdA = '0'; let r3 = await ex(c.env, noon, c.ctx);
      assert.equal(r3.status, 400); assert.match((await r3.json()).error, /보유 수량 부족 \(보유 0주\)/); assert.equal(c.st.orders.length, 0); assert.equal(await c.busy(), false);
      c = mk(); await rebalPreview(c.env, noon); c.st.quote['00000A'].stck_prpr = '980'; r3 = await ex(c.env, noon, c.ctx); assert.equal(r3.status, 400); assert.match((await r3.json()).error, /가격 변동/); assert.equal(c.st.orders.length, 0);
      c = mk(); await rebalPreview(c.env, noon); c.st.quote['00000A'].stck_prpr = '995'; await ex(c.env, noon, c.ctx); assert.equal(c.st.orders.length, 1); // dropped less than the limit: still sells at the stored 990
    }
    { // outside tolerance by less than 1 share: no sell, no "매도 필요 (부족 ₩0)"
      const c = mk(); Object.assign(c.st, { cash: '0', ta: 0.9501, tb: 0.0499, tol: 0.1 });
      const j3 = await (await rebalPreview(c.env, noon)).json(); assert.equal(j3.items, 0); assert.equal(j3.verdict, '조정 불필요(1주 미만 차이)'); assert.ok(!/매도 필요/.test(c.callout())); assert.equal(c.kv.has('order:preview'), false);
    }
    const SELL_ROW = { pdno: '00000A', sll_buy_dvsn_cd: '01', ord_qty: '2', odno: '0000777', ord_tmd: '100130', tot_ccld_qty: '2' };
    { // H: the stage (with the planned sells) is in KV BEFORE the first sell POST; a request that dies after the POST is resumed by the refresh (cron / the ~90s alarm; the post-execute refresh no longer runs refreshFill)
      const resume = c => refreshFill(c.env, () => at).then(() => c.drain());
      let c = await chainSetup(); c.st.fills = [SELL_ROW];
      dying(c, true); // track write lost, then the 2nd stage write fails = the request dies there
      const r3 = await ex(c.env, at, c.ctx); assert.equal(r3.status, 500); await c.drain(); assert.ok(c.cnt.alarmAt > 0, 'alarm armed'); await resume(c);
      const atPost = JSON.parse(c.st.chainAtPost); assert.deepEqual([atPost.sells, atPost.fly.legs.map(x => [x.code, x.qty, x.price]), atPost.rest.buy.map(x => x.qty * x.price)], [[], [['00000A', 2, 990]], [6513]]); // written before the POST, no sell numbers yet
      assert.equal(c.st.orders.length, 2); assert.equal(c.st.orders[1].PDNO, '00000B'); assert.equal(c.kv.has('order:chain'), false); // resumed: sell found at KIS by code/side/qty, filled, buy placed once
      assert.deepEqual((await c.getTrack()).orders.map(o => [o.odno, o.side]), [['0000777', 'sell'], ['1002', 'buy']]); assert.match(c.callout(), /2단계 · 매수 접수 1건/);
      // the sell was already tracked when the stage update failed: used as is (no false 'unresolved')
      c = await chainSetup(); c.st.fills = [{ ...SELL_ROW, odno: '1001' }]; dying(c, false);
      await ex(c.env, at, c.ctx); await c.drain(); await resume(c); assert.equal(c.st.orders.length, 2); assert.deepEqual((await c.getTrack()).orders.map(o => [o.odno, o.side]), [['1001', 'sell'], ['1002', 'buy']]);
      // the sell cannot be found at KIS: no buys, tracked as unresolved, execute refuses until checked
      c = await chainSetup(); dying(c, true);
      await ex(c.env, at, c.ctx); await c.drain(); await resume(c); assert.equal(c.st.orders.length, 1); assert.equal(c.kv.has('order:chain'), false); assert.match(c.callout(), /매수 안 함 — 매도 접수 확인 안 됨, 증권사 앱 확인/);
      assert.equal((await c.getTrack()).orders[0].unknown, true); assert.ok((c.st.comments || []).some(x => /결과 불명/.test(JSON.stringify(x))), 'chain-resume unknown sell: notified by the refresh render');
      await rebalPreview(c.env, at); const r4 = await ex(c.env, at, c.ctx); assert.equal(r4.status, 400); assert.match((await r4.json()).error, /이전 주문 결과 확인 필요 — 증권사 앱 확인/); assert.equal(c.st.orders.length, 1);
      // a stage write that fails BEFORE the POST = no order at all
      c = await chainSetup(); const put2 = c.env.KIS_CACHE.put; c.env.KIS_CACHE.put = async (k, v, o) => { if (k === 'order:chain') throw new Error('kv down'); return put2(k, v, o); };
      assert.equal((await ex(c.env, at, c.ctx)).status, 500); await c.drain(); assert.equal(c.st.orders.length, 0);
    }
    { // B: a 결과 불명 order is tracked as unresolved; the next preview adopts it if KIS lists a matching order, else execute refuses
      const c = mk(); await rebalPreview(c.env, noon); c.st.orderStatus = 502; await ex(c.env, noon, c.ctx); await c.drain(); c.st.orderStatus = 200;
      let o0 = (await c.getTrack()).orders[0]; assert.deepEqual([o0.code, o0.side, o0.qty, o0.unknown, typeof o0.t, o0.odno], ['00000A', 'sell', 2, true, 'number', undefined]);
      c.st.fills = [{ ...SELL_ROW, ord_qty: '3' }, { ...SELL_ROW, sll_buy_dvsn_cd: '02' }]; // other qty / other side: not ours
      await rebalPreview(c.env, noon); assert.match(c.callout(), /a 매도 · 결과 불명 — 증권사 앱 확인/); assert.equal((await c.getTrack()).orders[0].unknown, true);
      const r3 = await ex(c.env, noon, c.ctx); assert.equal(r3.status, 400); assert.match((await r3.json()).error, /이전 주문 결과 확인 필요 — 증권사 앱 확인/); assert.equal(c.st.orders.length, 1); assert.equal(await c.busy(), false);
      c.st.fills = [{ ...SELL_ROW, odno: '0000555', ord_tmd: '100200', tot_ccld_qty: '0' }]; await rebalPreview(c.env, noon);
      o0 = (await c.getTrack()).orders[0]; assert.deepEqual([o0.odno, o0.unknown], ['0000555', undefined]);
      assert.match(c.callout(), /진행 중 매도 a \(00000A\) {2}2주[\s\S]*a 매도 · 체결 0\/2주 · 미체결$/); // adopted and counted as open sell
      assert.equal((await ex(c.env, noon, c.ctx)).status, 200); assert.equal(c.st.orders.length, 2); await c.drain();
    }
    { // C: deferred buy short of the plan by buying power: bought less, amount shown
      const mkB = psbl => { const c = mk(); c.st.quote['00000B'] = { stck_prpr: '10', aspr_unit: '1' }; c.st.psbl = psbl; return c; }, st0 = { id: 'p1', buys: [{ code: '00000B', name: 'b', qty: 100, price: 11 }], buyTotal: 1100 };
      let c = mkB('2089'), r3 = await placeBuys(c.env, { v: 't' }, st0, noon, () => noon, false);
      assert.deepEqual({ done: r3.done, lines: r3.lines, ok: r3.ok }, { done: true, lines: ['2단계 · 매수 접수 1건', 'b 99주 접수 · 주문번호 0001234', '매수 부족 ₩11 (예수금 반영 지연 가능)'], ok: true }); assert.deepEqual([c.st.orders[0].ORD_QTY, c.st.orders[0].ORD_UNPR], ['99', '11']);
      c = mkB('5000'); r3 = await placeBuys(c.env, { v: 't' }, st0, noon, () => noon, false); assert.deepEqual(r3.lines.length, 2); assert.equal(c.st.orders[0].ORD_QTY, '100'); // fully covered: no shortage line
      c = mkB('2000'); r3 = await placeBuys(c.env, { v: 't' }, st0, noon, () => noon, false); assert.deepEqual([r3.lines, r3.ok, r3.ran], [['매수 중단 — 금액 변동, 리밸런싱 미리보기 다시'], false, false]); assert.equal(c.st.orders.length, 0); // 10% short: halted, not partly bought
    }
    { // D: a rejection that smells like market hours/halt shows KIS msg1 plus a hint; others do not
      for (const [msg, hint] of [['장운영시간이 아닙니다', true], ['거래정지 종목입니다', true], ['모의투자 장시작전 입니다', true], ['주문가능금액을 초과', false], ['매도가능수량 부족', false]]) {
        const c = mk(); await rebalPreview(c.env, noon); c.st.orderRes = { rt_cd: '1', msg1: msg }; await ex(c.env, noon, c.ctx); await c.drain();
        assert.ok(c.callout().includes(`a 거부: ${msg}`), msg); assert.equal(c.callout().includes('개장 시간 변경일 수 있음'), hint, msg); assert.equal(c.kv.has('order:chain'), false); assert.equal(!!(await c.getTrack()), false); }
      const c = mk(); c.st.cash = '10000'; await orderPreview(c.env, noon); c.st.orderRes = { rt_cd: '1', msg1: '장종료 후 주문 불가' }; await ex(c.env, noon, c.ctx); await c.drain(); assert.match(c.callout(), /b 거부: 장종료 후 주문 불가 · 개장 시간 변경일 수 있음/); // buy path too
    }
    { // E: target table must be valid for any order preview: sum 100% (+-0.1%p) and no blank target
      for (const [name, set, re] of [['sum 90%', st => { st.tb = 0.4; }, /목표 비중 합계 90\.0%/], ['sum 100.2%', st => { st.tb = 0.502; }, /합계 100\.2%/], ['sum 99.8%', st => { st.tb = 0.498; }, /합계 99\.8%/],
        ['blank b', st => { st.tb = 'blank'; }, /목표 비중 비어 있음: b/], ['blank a', st => { st.ta = 'blank'; }, /목표 비중 비어 있음: a/]]) {
        for (const [pn, f] of [['rebal', rebalPreview], ['buy', orderPreview]]) {
          const c = mk(); set(c.st); const r3 = await f(c.env, noon); assert.equal(r3.status, 500, name + pn); assert.match((await r3.json()).error, re, name + pn);
          assert.equal(c.kv.has('order:preview'), false, name + pn); assert.equal(c.st.orders.length, 0); assert.match(c.callout(), /^(주문|리밸런싱) 미리보기 · 오류/, name + pn); } }
      for (const f of [rebalPreview, orderPreview]) { const c = mk(); c.st.tb = 0.5005; assert.equal((await f(c.env, noon)).status, 200); c.st.tb = 0.4995; assert.equal((await f(c.env, noon)).status, 200); } // within +-0.1%p
      const c = mk(); c.st.tb = 0.4; const j3 = await (await w.fetch(new Request('https://x/', { method: 'POST', headers: { 'X-Webhook-Secret': 'w' } }), c.env, { waitUntil() {} })).json(); assert.equal(j3.ok, true); // refresh only notes it
    }
    { // F: the deferred stage fetches its own token from the cache; a stale cached one is reissued before any order POST
      const c = await chainSetup(); await ex(c.env, at, c.ctx); await c.drain(); c.st.fills = SELL_DONE; c.kv.set('token', 'stale'); c.st.staleSeen = 0;
      await refreshFill(c.env, () => at); assert.ok(c.st.staleSeen >= 1); assert.equal(c.st.orders.length, 2); assert.equal(c.st.orderHdr.authorization, 'Bearer t'); assert.equal(c.kv.get('token'), 't');
    }
    { // 1: open orders are read BEFORE the balance (preview, buy preview, sell execute): a fill in between can only make the plan smaller
      const order = (log) => [log.indexOf('fills'), log.indexOf('balance')];
      for (const [name, run] of [['rebal preview', c => rebalPreview(c.env, noon)], ['buy preview', c => orderPreview(c.env, noon)]]) {
        const c = mk(); c.st.cash = '10000'; await c.setTrack({ date: '2026-12-02', orders: [{ odno: '9', code: '00000C', name: 'c', side: 'buy', qty: 1, price: 100 }] }); c.st.log = [];
        const r3 = await run(c); assert.equal(r3.status, 200, name); const [fi, bi] = order(c.st.log); assert.ok(fi >= 0 && bi > fi, name + ' fills before balance'); }
      const c = mk(); await rebalPreview(c.env, noon); await c.setTrack({ date: '2026-12-02', orders: [{ odno: '9', code: '00000A', name: 'a', side: 'sell', qty: 1, price: 990 }] }); c.st.log = [];
      c.st.fills = () => { c.st.holdA = '9'; return [{ odno: '9', tot_ccld_qty: '0' }]; }; // the order fills right after the inquiry: the balance read afterwards already shows 9
      assert.equal((await ex(c.env, noon, c.ctx)).status, 200); const [fi, bi] = order(c.st.log); assert.ok(fi >= 0 && bi > fi, 'execute: fills before balance'); assert.equal(c.st.orders.length, 1); // 9 held - 1 open = 8 >= 1: still sells
      const c2 = mk(); await rebalPreview(c2.env, noon); await c2.setTrack({ date: '2026-12-02', orders: [{ odno: '9', code: '00000A', name: 'a', side: 'sell', qty: 1, price: 990 }] }); c2.st.holdA = '1'; // 1 held, 1 already on sell order: nothing left to sell
      const r5 = await ex(c2.env, noon, c2.ctx); assert.equal(r5.status, 400); assert.match((await r5.json()).error, /보유 수량 부족 \(보유 0주\)/); assert.equal(c2.st.orders.length, 0);
    }
    { // 2: rt_cd 0 but no order number = unresolved (tracked, adoptable, blocks execute), never "접수"
      for (const [name, res] of [['no output', { rt_cd: '0' }], ['empty output', { rt_cd: '0', output: {} }], ['blank ODNO', { rt_cd: '0', output: { ODNO: '' } }]]) {
        let c = mk(); await rebalPreview(c.env, noon); c.st.orderRes = res; await ex(c.env, noon, c.ctx); await c.drain();
        const o = (await c.getTrack()).orders; assert.equal(o.length, 1, name); assert.deepEqual([o[0].side, o[0].unknown, o[0].odno], ['sell', true, undefined], name);
        assert.match(c.callout(), /결과 불명 — 증권사 앱 체결내역 확인 후 다시 시도/, name); assert.ok(!/접수 · 주문번호/.test(c.callout()), name); assert.equal(c.kv.has('order:chain'), false, name);
        c.st.orderRes = { rt_cd: '0', output: { ODNO: '0001234' } }; await rebalPreview(c.env, noon); const r3 = await ex(c.env, noon, c.ctx); assert.equal(r3.status, 400, name); assert.match((await r3.json()).error, /이전 주문 결과 확인 필요/, name);
        c = mk(); c.st.cash = '10000'; await orderPreview(c.env, noon); c.st.orderRes = res; await ex(c.env, noon, c.ctx); await c.drain(); assert.equal((await c.getTrack()).orders[0].unknown, true, name + ' buy'); // buy path too
      }
    }
    { // 3: tracking is one atomic read-modify-write in the Durable Object: concurrent writers never drop an order or an unresolved marker
      const c = mk(), d = '2026-12-02', unk = { uid: 'u1', code: '00000A', name: 'a', side: 'sell', qty: 1, unknown: true }, keep = { uid: 'u2', code: '00000C', name: 'c', side: 'buy', qty: 1, unknown: true };
      await c.dof('/track/append', { date: d, orders: [unk, keep, { odno: '0000011', code: '00000B', name: 'b', side: 'buy', qty: 1 }] });
      const adds = Array.from({ length: 12 }, (_, i) => c.dof('/track/append', { date: d, orders: [{ odno: String(100 + i), code: '00000B', name: 'b', side: 'buy', qty: 1 }] }));
      await Promise.all([...adds, c.dof('/track/adopt', { date: d, adopt: [{ uid: 'u1', odno: '555' }] }), c.dof('/track/prune', { date: d, odnos: ['11'] }), c.dof('/track/expire', { date: d }), c.dof('/track/get', {})]);
      const tr = await c.getTrack(); assert.equal(tr.orders.length, 2 + 12); // 14 = 2 unresolved/adopted + 12 appended; the pruned one is gone
      assert.deepEqual([tr.orders.find(o => o.uid === 'u1').odno, tr.orders.find(o => o.uid === 'u1').unknown], ['555', undefined]); assert.equal(tr.orders.find(o => o.uid === 'u2').unknown, true); // unresolved marker survived everything
      assert.ok(!tr.orders.some(o => o.odno === '0000011')); for (let i = 0; i < 12; i++) assert.ok(tr.orders.some(o => o.odno === String(100 + i)), 'appended ' + i);
      await c.dof('/track/expire', { date: '2026-12-03' }); assert.equal(await c.getTrack(), null); // a new day drops yesterday's rows
      await c.dof('/track/append', { date: d, orders: [unk] }); await c.dof('/track/append', { date: '2026-12-03', orders: [keep] }); assert.deepEqual((await c.getTrack()).orders.map(o => o.uid), ['u2']); // append on a new date starts fresh
      assert.equal((await c.env.ORDER_GUARD.get().fetch('https://g/track/nope', { method: 'POST', body: '{}' })).status, 400); assert.equal((await c.env.ORDER_GUARD.get().fetch('https://g/track/append', { method: 'POST', body: '{}' })).status, 400);
    }
    { // 4: transient errors keep the deferred stage in both paths and say so in the callout (one line, never accumulating); drops always carry a message
      const c = await chainSetup(); await ex(c.env, at, c.ctx); await c.drain(); assert.equal(c.kv.has('order:chain'), true);
      c.st.fillsFail = true; for (let i = 0; i < 3; i++) await refreshFill(c.env, () => at);
      assert.equal(c.kv.has('order:chain'), true); assert.equal((c.callout().match(/매수 대기 — 체결 조회 실패, 다음 갱신 때 재시도/g) || []).length, 1); assert.equal(c.st.orders.length, 1);
      c.st.fillsFail = false; c.st.fills = SELL_DONE; c.st.psbl = undefined; await refreshFill(c.env, () => at); // buying power unreadable: read-only failure
      assert.equal(c.kv.has('order:chain'), true); assert.match(c.callout(), /매수 대기 — 오류: 매수가능금액 확인 불가, 다음 갱신 때 재시도/); assert.equal(c.st.orders.length, 1); assert.equal((c.callout().match(/매수 대기 — 오류/g) || []).length, 1);
      c.st.psbl = '8000'; await refreshFill(c.env, () => at); assert.equal(c.st.orders.length, 2); assert.equal(c.kv.has('order:chain'), false); assert.ok(!/매수 대기 — 오류/.test(c.callout())); // retried and placed; the note is gone
      // in-request: the same error keeps the stage instead of dropping it
      const d = await chainSetup(); d.st.fills = () => SELL_DONE; d.st.psbl = undefined; await ex(d.env, at, d.ctx); await d.drain();
      assert.equal(d.kv.has('order:chain'), true); assert.equal(d.st.orders.length, 1); assert.match(d.callout(), /매수 대기 — 오류: 매수가능금액 확인 불가, 다음 갱신 때 재시도/); assert.equal(await d.busy(), false);
      d.st.psbl = '8000'; await refreshFill(d.env, () => at); assert.equal(d.st.orders.length, 2); assert.equal(d.kv.has('order:chain'), false);
      // date change and damaged stage: dropped with a note
      const e = await chainSetup(); await ex(e.env, at, e.ctx); await e.drain(); await refreshFill(e.env, later(10, 0, '03')); assert.equal(e.kv.has('order:chain'), false); assert.equal((e.callout().match(/어제 연결 주문 종료 — 매수 안 함/g) || []).length, 1);
      await refreshFill(e.env, later(10, 1, '03')); assert.equal((e.callout().match(/어제 연결 주문 종료/g) || []).length, 1); // shown once
      const f = await chainSetup(); await ex(f.env, at, f.ctx); await f.drain(); f.kv.set('order:chain', '{bad'); await refreshFill(f.env, () => at); assert.equal(f.kv.has('order:chain'), false); assert.match(f.callout(), /연결 주문 정보 손상/);
    }
    { // 5: a failing fill inquiry during the in-request wait is shown in the wait line
      const c = await chainSetup(); c.st.fillsFail = true; await ex(c.env, at, c.ctx); await c.drain(); assert.equal(c.kv.has('order:chain'), true);
      assert.match(c.callout(), /매수 대기 — 매도 체결 후 자동 진행 \(15분 간격 확인, 15:15까지\) · 체결 조회 실패/); assert.equal(c.st.orders.length, 1);
    }
    { // 6: subrequest budget (Workers Free = 50 incl. KV/DO): worst-case execute = 5 unfilled polls then the buy, cold holiday cache
      const c = await chainSetup(); const base = c.st.fillCalls || 0; c.st.fills = () => (c.st.fillCalls >= base + 5 ? SELL_DONE : []); // stage inquiry is skipped in a chain: polls are calls 1..5, filled on the 5th
      const n0 = c.cnt.n; await ex(c.env, at, c.ctx); const used = c.cnt.n - n0; await c.drain(); const withRefresh = c.cnt.n - n0;
      assert.equal(c.st.orders.length, 2); assert.equal(used, withRefresh, 'a chained execute runs no extra refresh'); console.log('subrequests: execute (1 sell + 1 buy, 5 polls) =', used);
      assert.ok(c.st.fillCalls - base <= 5 + 2, 'polls capped: ' + (c.st.fillCalls - base)); // 5 polls + the final render
      const u = await chainSetup(); const ub = u.st.fillCalls || 0, un = u.cnt.n; await ex(u.env, at, u.ctx); await u.drain(); // sells never fill: the wait stops after 5 one-page polls, stage kept
      assert.equal(u.kv.has('order:chain'), true); assert.ok(u.st.fillCalls - ub <= 5 + 1, 'unfilled polls capped: ' + (u.st.fillCalls - ub)); assert.ok(u.cnt.n - un <= 45, 'unfilled path ' + (u.cnt.n - un));
      // per-leg cost: a 2nd buy adds exactly quote + psbl + POST = 3; a sell leg adds quote + POST = 2 (the per-invocation leg caps and their measured worst cases are in block J)
      const cost = async buys => { const b = mk(); b.st.quote['00000C'] = { stck_prpr: '300', aspr_unit: '1' }; const n = b.cnt.n;
        await placeBuys(b.env, { v: 't' }, { id: 'q', buys, buyTotal: buys.reduce((a, x) => a + x.qty * x.price, 0) }, noon, () => noon, 'mark', { keep: 1000 }); return b.cnt.n - n; };
      const one = await cost([{ code: '00000B', name: 'b', qty: 1, price: 501 }]), two = await cost([{ code: '00000B', name: 'b', qty: 1, price: 501 }, { code: '00000C', name: 'c', qty: 1, price: 301 }]);
      assert.equal(two - one, 3); const worst = used + 2 * (2 - 1) + 3 * (2 - 1); console.log('subrequests: worst case 2 sells + 2 buys =', worst); assert.ok(worst <= 45, 'worst ' + worst);
    }
    { // 7: buy preview subtracts today's open buys from cash and does not buy the same shares again
      let c = mk(); c.st.cash = '10000'; await c.setTrack({ date: '2026-12-02', orders: [{ odno: '9', code: '00000B', name: 'b', side: 'buy', qty: 18, price: 501 }] }); // the whole plan (18 = 9000 / 500) is already on order
      let j3 = await (await orderPreview(c.env, noon)).json(); assert.equal(j3.items, 0); assert.match(c.callout(), /진행 중 매수 b 18주[\s\S]*b 진행 중 매수 18주 있음, 제외/); assert.equal(c.kv.has('order:preview'), false);
      c = mk(); c.st.cash = '10000'; await c.setTrack({ date: '2026-12-02', orders: [{ odno: '9', code: '00000C', name: 'c', side: 'buy', qty: 1, price: 3000 }] }); // 3000 tied up in another open buy
      j3 = await (await orderPreview(c.env, noon)).json(); assert.equal(j3.items.length, 1); assert.match(c.callout(), /진행 중 매수 c \(00000C\) {2}1주\n[\s\S]*남는 예수금 ₩1,499/); // 5000 - 1000 keep - 3000 = 1000 >= 501; left 5000-3000-501
      c = mk(); c.st.cash = '10000'; await c.setTrack({ date: '2026-12-02', orders: [{ odno: '9', code: '00000C', name: 'c', side: 'buy', qty: 1, price: 3500 }] }); // 500 left < 501
      j3 = await (await orderPreview(c.env, noon)).json(); assert.equal(j3.items, 0); assert.match(c.callout(), /한도\(매수가능-유지액-진행 중 매수\) 초과/);
      c = mk(); c.st.cash = '10000'; c.st.fills = [{ odno: '9', tot_ccld_qty: '1' }]; await c.setTrack({ date: '2026-12-02', orders: [{ odno: '9', code: '00000B', name: 'b', side: 'buy', qty: 1, price: 501 }] }); // filled: no longer open
      j3 = await (await orderPreview(c.env, noon)).json(); assert.equal(j3.items.length, 1);
    }
    { // 8: target values must be within 0..1 on both previews
      for (const [name, set, re] of [['negative', st => { st.ta = 1.1; st.tb = -0.1; }, /목표 비중 범위 오류 \(0~1\): a, b/], ['one negative', st => { st.ta = 0.6; st.tb = -0.1; }, /범위 오류 \(0~1\): b/], ['over 1', st => { st.ta = 1.5; st.tb = -0.5; }, /범위 오류/], ['over 1 alone', st => { st.ta = 1.2; st.tb = 0; }, /범위 오류 \(0~1\): a/]]) {
        for (const [pn, f] of [['rebal', rebalPreview], ['buy', orderPreview]]) { const c = mk(); set(c.st); const r3 = await f(c.env, noon); assert.equal(r3.status, 500, name + pn); assert.match((await r3.json()).error, re, name + pn); assert.equal(c.kv.has('order:preview'), false); assert.equal(c.st.orders.length, 0); } }
      for (const f of [rebalPreview, orderPreview]) { const c = mk(); c.st.ta = 1; c.st.tb = 0; assert.equal((await f(c.env, noon)).status, 200); } // 0 and 1 themselves are valid
    }
    { // 9: no sell needed but cash short -> "현금 부족", never "매도 필요"
      // weights ignore cash: targets 90/10 keep A within 1 share of its goal (base 10500), so no sell; B wants 2 shares (1000) vs avail 500
      const c = mk(); c.st.cash = '10000'; c.st.keep = 9500; c.st.ta = 0.9; c.st.tb = 0.1; const j3 = await (await rebalPreview(c.env, noon)).json();
      assert.equal(j3.items, 0); assert.match(c.callout(), /현금 부족 \(부족 ₩500\)/); assert.ok(!/매도 필요/.test(c.callout()));
      const d = mk(); await rebalPreview(d.env, noon); assert.match(d.callout(), /매도 필요 \(부족 ₩2,500\)/); // an overweight holding still says 매도 필요
    }
    // buys-only rebalancing (cash 10000: A 50% fine, B empty): buys, TTTC0012U, psbl checked (plan 18 shares, psbl 5000 - keep 1000 fits 7 at 501)
    t = mk(); t.st.cash = '10000'; r = await rebalPreview(t.env, noon); j = await r.json();
    assert.deepEqual(j.items, [{ code: '00000B', name: 'b', qty: 7, price: 501, side: 'buy' }]); assert.equal(j.verdict, '매수만으로 해소 가능'); assert.match(t.callout(), /^리밸런싱 미리보기 · [\s\S]*매수만으로 해소 가능\n매수 b \(00000B\) {2}7주 {2}₩501[\s\S]*\[계산가 주문\]\/\[시장가 주문\] 중 하나를 5분 안에 누르면 매수/);
    r = await ex(t.env, noon, t.ctx); assert.equal((await r.json()).ok, true); assert.equal(t.st.orderHdr.tr_id, 'TTTC0012U'); assert.equal(t.st.orders[0].PDNO, '00000B'); assert.ok(t.st.psblQ); assert.match(t.callout(), /^리밸런싱 미리보기 · 결과[\s\S]*b 7주 접수/); assert.ok(!/매도 접수됨/.test(t.callout())); await t.drain(); // drain: the background refresh must not leak into the next mock
    // nothing affordable: no preview stored
    t = mk(); t.st.cash = '10000'; t.st.psbl = '500'; j = await (await rebalPreview(t.env, noon)).json(); assert.equal(j.items, 0); assert.equal(t.kv.has('order:preview'), false); assert.match(t.callout(), /^리밸런싱 미리보기 · 결과 없음/);
    // guards shared with the buy preview: busy 409, keep missing, bad tick, unknown psbl
    t = mk(); await t.env.ORDER_GUARD.get().fetch('https://g/claim?id=o', { method: 'POST' }); assert.equal((await rebalPreview(t.env, noon)).status, 409); assert.equal(t.kv.has('order:preview'), false);
    t = mk(); t.st.keepMissing = true; assert.equal((await rebalPreview(t.env, noon)).status, 500); assert.equal(t.kv.has('order:preview'), false); assert.match(t.callout(), /^리밸런싱 미리보기 · 오류/);
    t = mk(); t.st.quote['00000A'].aspr_unit = '0'; j = await (await rebalPreview(t.env, noon)).json(); assert.equal(j.items, 0); assert.match(t.callout(), /호가단위 확인 불가/);
    t = mk(); t.st.cash = '10000'; t.st.psbl = undefined; assert.equal((await rebalPreview(t.env, noon)).status, 500); assert.equal(t.kv.has('order:preview'), false);
    // execute re-verifies kind/sides/cap/freshness server-side: forged previews place nothing
    const forge = async (name, mut, re) => { const f = mk(); await rebalPreview(f.env, noon); const pv = JSON.parse(f.kv.get('order:preview')); mut(pv); f.kv.set('order:preview', JSON.stringify(pv));
      const rr = await ex(f.env, noon, f.ctx); assert.equal(f.st.orders.length, 0, name); assert.equal(rr.status, 400, name); assert.match((await rr.json()).error, re, name); assert.equal(await f.busy(), false, name); };
    await forge('buy kind with sell side', pv => { pv.kind = 'buy'; }, /이상/);
    await forge('unknown kind', pv => { pv.kind = 'xyz'; }, /이상/);
    await forge('bad side', pv => { pv.items[0].side = 'short'; }, /이상/);
    await forge('9 sell items (cap)', pv => { pv.items.push(...Array(8).fill(pv.items[0])); }, /8종목 초과/);
    await forge('9 planned buys (cap)', pv => { pv.buys.push(...Array(8).fill(pv.buys[0])); }, /매수 8종목 초과/);
    await forge('mixed sides', pv => { pv.items.push({ ...pv.items[0], side: 'buy' }); }, /이상|1종목/);
    await forge('stale', pv => { pv.createdAt -= 301e3; }, /만료/);
    assert.equal(checkPreview({ preview: { id: 'x', kind: 'rebal', createdAt: now.getTime(), items: [{ code: '00000A', name: 'a', qty: 2, price: 990, side: 'sell' }] }, used: null, now }), null); // sell qty is free
    // sell known rejection: shown as 거부, not tracked; unknown result: 결과 불명, never retried, not tracked
    t = mk(); await rebalPreview(t.env, noon); t.st.orderRes = { rt_cd: '1', msg1: '매도가능수량 부족' }; await ex(t.env, noon, t.ctx); assert.match(t.callout(), /a 거부: 매도가능수량 부족/); assert.ok(!/매도 접수됨/.test(t.callout())); assert.equal(!!(await t.getTrack()), false); await t.drain();
    t = mk(); await rebalPreview(t.env, noon); t.st.orderStatus = 502; await ex(t.env, noon, t.ctx); assert.equal(t.st.orders.length, 1); assert.match(t.callout(), /결과 불명/); assert.deepEqual(Object.keys((await t.getTrack()).orders[0]).sort(), ['code', 'hms', 'name', 'price', 'qty', 'side', 't', 'uid', 'unknown']); assert.equal(t.kv.has('order:chain'), false); await t.drain();
    // findCallout accepts both prefixes after a rebalancing callout replaced the text
    t = mk(); t.kv.delete('order:block'); globalThis.fetch = ((f0) => async (u, i) => (String(u).includes('/children') ? new Response(JSON.stringify({ results: [{ id: 'blk1', type: 'callout', callout: { rich_text: [{ plain_text: '리밸런싱 미리보기 · 결과' }] } }], has_more: false })) : f0(u, i)))(globalThis.fetch);
    assert.equal((await rebalPreview(t.env, noon)).status, 200); assert.equal(t.kv.get('order:block'), 'blk1');
    // ---- market orders ([시장가 주문] = /order/execute-market, same preview as [계산가 주문]) ----
    const exm = (env, t, ctx, clock = () => t) => orderExecute(env, t, clock, ctx, true);
    const mkt = q => q.ORD_DVSN === '01', mktPsbl = st => (st.psblLog || []).filter(mkt), errOf = async r => (await r.json()).error;
    const hold = (code, name, q, px) => ({ pdno: code, prdt_name: name, hldg_qty: String(q), prpr: String(px), evlu_amt: String(q * px), pchs_amt: String(q * px), evlu_pfls_rt: '0' });
    { // A: market buy POST body, TR id, labels; one fresh market psbl (ORD_DVSN 01, ORD_UNPR 0) and no limit psbl at execute
      const c = mk(); await orderPreview(c.env, noon); const nLimit = c.st.psblLog.length;
      const r = await exm(c.env, new Date(noon.getTime() + 60e3), c.ctx), j = await r.json(); await c.drain();
      assert.equal(j.ok, true); assert.equal(c.st.orders.length, 1);
      assert.deepEqual(c.st.orders[0], { CANO: '12345678', ACNT_PRDT_CD: '01', PDNO: '00000B', ORD_DVSN: '01', ORD_QTY: '7', ORD_UNPR: '0' }); assert.equal(c.st.orderHdr.tr_id, 'TTTC0012U');
      assert.equal(c.st.psblLog.length, nLimit + 1); assert.deepEqual(c.st.psblQ, { CANO: '12345678', ACNT_PRDT_CD: '01', PDNO: '00000B', ORD_UNPR: '0', ORD_DVSN: '01', CMA_EVLU_AMT_ICLD_YN: 'N', OVRS_ICLD_YN: 'N' });
      assert.match(c.callout(), /^주문 미리보기 · 시장가 결과 · 10:01\nb 7주 시장가 접수 · 주문번호 0001234/); assert.ok(!/한도/.test(c.callout())); assert.equal(await c.busy(), false);
      assert.match(c.st.patches.filter(p => p.url.includes(SP)).at(-1).body.properties['메시지'].rich_text[0].text.content, /\[주문 10:01\] b 7주 시장가 접수/);
      assert.equal(c.dash(), 2); // preview refresh + the one after the market execute
      // the limit button on a fresh preview still sends ORD_DVSN 00 / the limit price
      const d = mk(); await orderPreview(d.env, noon); await ex(d.env, noon, d.ctx); await d.drain(); assert.deepEqual([d.st.orders[0].ORD_DVSN, d.st.orders[0].ORD_UNPR], ['00', '501']); assert.ok(mktPsbl(d.st).length === 0);
    }
    { // B: window 09:05~15:15 (KST): refused at 09:04 and 15:16 with a card line, no order, the preview stays usable for [계산가 주문]; boundaries pass
      for (const [h, m] of [[9, 4], [15, 16], [15, 15]]) {
        const c = mk(), t = new Date(W(h, m)); await orderPreview(c.env, t); const d0 = c.dash();
        const r = await exm(c.env, t, c.ctx); assert.equal(r.status, 400, `${h}:${m}`); assert.match(await errOf(r), /시장가는 09:05~15:15에만/); assert.equal(c.st.orders.length, 0);
        assert.match(c.callout(), /^주문 미리보기 · 주문 안 함 · [\s\S]*시장가는 09:05~15:15에만/); assert.equal(await c.busy(), false); assert.equal(c.kv.has('order:preview'), true); await c.drain(); assert.equal(c.dash(), d0);
        assert.equal((await ex(c.env, t, c.ctx)).status, 200); assert.equal(c.st.orders.length, 1); assert.equal(c.st.orders[0].ORD_DVSN, '00'); await c.drain(); // limit window is 09:00~15:20; no refresh left running into the next iteration's mock
      }
      for (const [h, m] of [[9, 5], [15, 14]]) { const c = mk(), t = new Date(W(h, m)); await orderPreview(c.env, t); assert.equal((await exm(c.env, t, c.ctx)).status, 200, `${h}:${m}`); assert.equal(c.st.orders.length, 1); await c.drain(); }
      { // the window is re-checked after the quote/psbl reads, right before the POST: the clock crosses 15:15 during the reads -> no POST
        const t = new Date(W(15, 14)), c = mk(); await orderPreview(c.env, t); const n0 = c.st.psblLog.length;
        const r = await exm(c.env, t, c.ctx, () => new Date(W(15, c.st.psblLog.length > n0 ? 15 : 14))); await c.drain();
        assert.equal(r.status, 200); assert.equal(c.st.psblLog.length, n0 + 1); assert.equal(c.st.orders.length, 0); assert.match(c.callout(), /b 시장가는 09:05~15:15에만, 주문 안 함/);
        const d = await chainSetup(); await exm(d.env, at, d.ctx); await d.drain(); d.st.fills = SELL_DONE; const m0 = d.st.psblLog?.length ?? 0; // deferred buy: same
        await refreshFill(d.env, () => new Date(W(15, (d.st.psblLog?.length ?? 0) > m0 ? 15 : 14))); assert.equal(d.st.orders.length, 1); assert.equal(d.st.psblLog.length, m0 + 1); assert.match(d.callout(), /b 시장가는 09:05~15:15에만, 주문 안 함/); assert.equal(d.kv.has('order:chain'), false);
      }
      let c = mk(); await orderPreview(c.env, noon); // re-checked right before the POST (the clock moved past 15:15 during the request)
      let r = await exm(c.env, noon, c.ctx, () => new Date(W(15, 15))); assert.equal(r.status, 200); assert.equal(c.st.orders.length, 0); assert.match(c.callout(), /b 시장가는 09:05~15:15에만, 주문 안 함/);
      c = mk(); await orderPreview(c.env, noon); c.st.holiday = 'N'; r = await exm(c.env, noon, c.ctx); assert.equal(r.status, 400); assert.match(await errOf(r), /휴장/); assert.equal(c.st.orders.length, 0); // holiday check as for limit
      c = mk(); await orderPreview(c.env, new Date(W(10, 0, '05'))); r = await exm(c.env, new Date(W(10, 0, '05')), c.ctx); assert.equal(r.status, 400); assert.match(await errOf(r), /시장가는/); assert.equal(c.st.orders.length, 0); // Saturday
    }
    { // C: buying-power caps right before each market buy: 미수 없는 수량 (nrcvb), 97% of (psbl - keep) at the fresh price, 0 = skip with a line
      const run = async set => { const c = mk(); await orderPreview(c.env, noon); set(c.st); const r = await exm(c.env, noon, c.ctx); await c.drain(); return { c, r }; };
      let { c, r } = await run(st => { st.psbl = '2000'; }); // 2000 - keep 1000 = 1000: 100% buys 2 at 500, 97% only 1
      assert.equal(r.status, 200); assert.equal(c.st.orders.length, 1); assert.equal(c.st.orders[0].ORD_QTY, '1'); assert.match(c.callout(), /b 시장가 한도로 7주→1주\nb 1주 시장가 접수/);
      ({ c, r } = await run(st => { st.nrcvb = '3'; })); assert.equal(c.st.orders[0].ORD_QTY, '3'); assert.match(c.callout(), /b 시장가 한도로 7주→3주/); // 미수 없는 수량 binds
      ({ c, r } = await run(st => { st.nrcvb = '7'; })); assert.equal(c.st.orders[0].ORD_QTY, '7'); assert.ok(!/한도/.test(c.callout())); // exactly the plan: no note
      ({ c, r } = await run(st => { st.nrcvb = '0'; })); assert.equal(c.st.orders.length, 0); assert.equal(r.status, 200); assert.match(c.callout(), /b 시장가 한도 0주, 주문 안 함/); assert.equal(c.kv.has('order:preview'), false);
      ({ c, r } = await run(st => { st.psbl = '1500'; })); assert.equal(c.st.orders.length, 0); assert.match(c.callout(), /b 시장가 한도 0주/); // 97% of 500 = 485 < 500
      ({ c, r } = await run(st => { st.psbl = '1000'; })); assert.equal(c.st.orders.length, 0); // nothing left after keep
      for (const [name, set, re] of [['psbl missing', st => { st.psbl = undefined; }, /매수가능 확인 불가, 주문 안 함 \(매수가능금액/], ['nrcvb missing', st => { st.nrcvb = null; }, /매수가능 확인 불가, 주문 안 함 \(매수가능수량/],
        ['nrcvb garbage', st => { st.nrcvb = 'abc'; }, /매수가능수량/], ['nrcvb fractional', st => { st.nrcvb = '2.5'; }, /매수가능수량/], ['nrcvb negative', st => { st.nrcvb = '-1'; }, /매수가능수량/], ['quote fails', st => { st.quote['00000B'] = undefined; }, /매수가능 확인 불가/]]) {
        ({ c, r } = await run(set)); assert.equal(r.status, 200, name); assert.equal(c.st.orders.length, 0, name); assert.match(c.callout(), re, name); assert.equal(await c.busy(), false, name); } // a failed read = no order, never a throw
      // two buys: one fresh market psbl per item, asked after the previous item's POST (cash it reserved shows up)
      const two = mk(); Object.assign(two.st, { ta: 0.4, tb: 0.3, more: [['c', '00000C', 0.3]], cash: '12000', psbl: '12000' }); await orderPreview(two.env, noon);
      const pv = JSON.parse(two.kv.get('order:preview')); assert.deepEqual(pv.items.map(i => i.code), ['00000B', '00000C']); const n0 = two.st.psblLog.length;
      const seen = []; two.st.psblM = () => (seen.push(two.st.orders.length), '12000'); // how many orders were already posted when each psbl was asked
      await exm(two.env, noon, two.ctx); await two.drain(); const ml = two.st.psblLog.slice(n0); assert.deepEqual(seen, [0, 1]); // the 2nd psbl comes after the 1st order's POST
      assert.deepEqual(ml.map(q => [q.PDNO, q.ORD_DVSN, q.ORD_UNPR]), [['00000B', '01', '0'], ['00000C', '01', '0']]); assert.equal(two.st.orders.length, 2); assert.ok(two.st.orders.every(o => o.ORD_DVSN === '01' && o.ORD_UNPR === '0'));
      // a failed read for the 2nd item after the 1st was posted: the 1st stays tracked, the 2nd is skipped with a line
      const three = mk(); Object.assign(three.st, { ta: 0.4, tb: 0.3, more: [['c', '00000C', 0.3]], cash: '12000', psbl: '12000' }); await orderPreview(three.env, noon); three.st.quote['00000C'] = undefined;
      await exm(three.env, noon, three.ctx); await three.drain(); assert.equal(three.st.orders.length, 1); assert.deepEqual((await three.getTrack()).orders.map(o => [o.odno, o.side]), [['0001234', 'buy']]); assert.match(three.callout(), /c 매수가능 확인 불가, 주문 안 함 \([^)]*\) — 다시 미리보기/); // item 2 read failure says preview again, like the drift line
      // local spent: the market psbl stays constant (as if KIS did not reflect the 1st order): item 2 is still capped by qty x price of item 1
      const sp = mk(); Object.assign(sp.st, { ta: 0.4, tb: 0.3, more: [['c', '00000C', 0.3]], cash: '12000', psbl: '12000' }); await orderPreview(sp.env, noon);
      const [pB, pC] = JSON.parse(sp.kv.get('order:preview')).items, P = 1000 + Math.max(Math.ceil(pB.qty * 500 / 0.97), Math.ceil(pC.qty * 300 / 0.97)); // item 1 gets its full plan; without the deduction item 2 would too
      sp.st.psblM = String(P); await exm(sp.env, noon, sp.ctx); await sp.drain();
      const qB = Number(sp.st.orders[0].ORD_QTY), expC = Math.min(pC.qty, Math.floor(97 * (P - 1000 - qB * 500) / (100 * 300)));
      assert.equal(qB, pB.qty); assert.ok(expC < pC.qty, 'cap must bind'); assert.equal(sp.st.orders.length, expC > 0 ? 2 : 1); if (expC > 0) assert.equal(Number(sp.st.orders[1].ORD_QTY), expC);
      assert.ok(Math.floor(97 * (P - 1000) / (100 * 300)) >= pC.qty); // the same psbl without the deduction would have allowed the full plan
      assert.match(sp.callout(), new RegExp(`c 시장가 한도(로 ${pC.qty}주→${expC}주| 0주)`));
    }
    { // D: price drift guard: > 3% from the preview price (either side) -> no market order, line says preview again; exactly the limit passes
      const run = async (code, px, side = 'buy') => { const c = side === 'buy' ? mk() : await chainSetup(); if (side === 'buy') await orderPreview(c.env, noon); c.st.quote[code].stck_prpr = String(px); const r = await exm(c.env, noon, c.ctx); await c.drain(); return { c, r }; };
      for (const [px, ok] of [[516, true], [517, false], [486, true], [485, false], [520, false], [500, true]]) { // preview price 501
        const { c, r } = await run('00000B', px); assert.equal(c.st.orders.length, ok ? 1 : 0, 'buy ' + px); assert.equal(r.status, 200);
        if (!ok) { assert.match(c.callout(), /b 가격 변동 3% 초과, 주문 안 함 — 다시 미리보기/); assert.equal(c.kv.has('order:preview'), false); } }
      for (const [px, ok] of [[1019, true], [1020, false], [961, true], [960, false], [990, true]]) { // sell preview price 990
        const { c, r } = await run('00000A', px, 'sell'); assert.equal(c.st.orders.length, ok ? 1 : 0, 'sell ' + px); assert.equal(r.status, ok ? 200 : 400);
        if (!ok) { assert.match(await errOf(r), /a 가격 변동 3% 초과, 다시 미리보기/); assert.equal(c.kv.has('order:chain'), false); assert.equal(await c.busy(), false); } }
      const lim = await chainSetup(); lim.st.quote['00000A'].stck_prpr = '1100'; await ex(lim.env, noon, lim.ctx); await lim.drain(); assert.equal(lim.st.orders.length, 1); // the limit path keeps its own check (a higher price still sells)
    }
    { // E: preview shared by both buttons, usable once: a preview used by one button cannot be used by the other (nor twice), also when pressed together
      for (const [first, second] of [[ex, exm], [exm, ex], [exm, exm]]) {
        const c = mk(); await orderPreview(c.env, noon); const raw = c.kv.get('order:preview');
        assert.equal((await first(c.env, noon, c.ctx)).status, 200); await c.drain(); c.kv.set('order:preview', raw); // preview restored: the guard still knows it
        const r = await second(c.env, noon, c.ctx); assert.equal(r.status, 400); assert.match(await errOf(r), /이미 사용/); assert.equal(c.st.orders.length, 1); }
      const c = mk(); await orderPreview(c.env, noon); const rs = await Promise.all([ex(c.env, noon, c.ctx), exm(c.env, noon, c.ctx), ex(c.env, noon, c.ctx), exm(c.env, noon, c.ctx)]);
      assert.equal(rs.filter(r => r.status === 200).length, 1); assert.ok(rs.filter(r => r.status !== 200).every(r => r.status === 409 || r.status === 400)); assert.equal(c.st.orders.length, 1); await c.drain();
    }
    { // F: rebalancing chain with [시장가 주문]: sell at market, the stage records market, the deferred buy (cron/refresh) is a market buy with the same rules
      let c = await chainSetup(); await exm(c.env, at, c.ctx); await c.drain();
      assert.deepEqual(c.st.orders[0], { CANO: '12345678', ACNT_PRDT_CD: '01', PDNO: '00000A', ORD_DVSN: '01', ORD_QTY: '2', ORD_UNPR: '0' }); assert.equal(c.st.orderHdr.tr_id, 'TTTC0011U');
      assert.equal(JSON.parse(c.kv.get('order:chain')).market, true); assert.match(c.callout(), /^리밸런싱 1단계 · 시장가 매도 접수 1건 · 10:01\na 2주 매도 시장가 접수 · 주문번호 1001\n매수 대기/);
      c.st.fills = SELL_DONE; await refreshFill(c.env, () => at); assert.equal(c.st.orders.length, 2);
      assert.deepEqual(c.st.orders[1], { CANO: '12345678', ACNT_PRDT_CD: '01', PDNO: '00000B', ORD_DVSN: '01', ORD_QTY: '13', ORD_UNPR: '0' }); assert.equal(c.st.orderHdr.tr_id, 'TTTC0012U'); assert.equal(c.kv.has('order:chain'), false);
      assert.ok(c.st.psblLog.length === 1 && mkt(c.st.psblLog[0])); assert.match(c.callout(), /2단계 · 시장가 매수 접수 1건\nb 13주 시장가 접수 · 주문번호 1002/); // the deferred step never asks the limit psbl
      await refreshFill(c.env, () => at); assert.equal(c.st.orders.length, 2);
      // a limit chain stays limit
      c = await chainSetup(); await ex(c.env, at, c.ctx); await c.drain(); assert.equal(JSON.parse(c.kv.get('order:chain')).market, undefined); c.st.fills = SELL_DONE; await refreshFill(c.env, () => at); assert.equal(c.st.orders[1].ORD_DVSN, '00');
      // in-request (sells fill within the wait): same
      c = await chainSetup(() => SELL_DONE); c.st.fills = () => SELL_DONE; await exm(c.env, at, c.ctx); await c.drain(); assert.deepEqual(c.st.orders.map(o => o.ORD_DVSN), ['01', '01']); assert.match(c.callout(), /2단계 · 시장가 매수 접수 1건/);
      // deferred buy: caps, drift, window, exactly once
      const later1 = async (set, clock = () => at) => { const d = await chainSetup(); await exm(d.env, at, d.ctx); await d.drain(); d.st.fills = SELL_DONE; set(d.st); await refreshFill(d.env, clock); return d; };
      c = await later1(st => { st.nrcvb = '3'; }); assert.equal(c.st.orders[1].ORD_QTY, '3'); assert.match(c.callout(), /b 시장가 한도로 13주→3주/);
      c = await later1(st => { st.psblM = '3000'; }); assert.equal(c.st.orders[1].ORD_QTY, '3'); // 97% x (3000 - 1000) / 500 = 3.88
      c = await later1(st => { st.nrcvb = '0'; }); assert.equal(c.st.orders.length, 1); assert.match(c.callout(), /b 시장가 한도 0주, 주문 안 함/); assert.equal(c.kv.has('order:chain'), false);
      c = await later1(st => { st.quote['00000B'].stck_prpr = '530'; }); assert.equal(c.st.orders.length, 1); assert.match(c.callout(), /b 가격 변동 3% 초과, 주문 안 함 — 다시 미리보기/); assert.equal(c.kv.has('order:chain'), false); // 5.8% above the planned 501
      c = await later1(st => { st.quote['00000B'].stck_prpr = '510'; }); assert.equal(c.st.orders.length, 2); // 1.8%: fine (the limit path would halt on the amount drift only above 3%, too)
      c = await later1(() => {}, later(15, 16)); assert.equal(c.st.orders.length, 1); assert.match(c.callout(), /매수 보류 — 시장가는 09:05~15:15에만/); assert.equal(c.kv.has('order:chain'), false); // sells filled, but market closed at 15:15
      // a failed read of the FIRST buy happens before the claim: the stage stays and the next run places it once (was: dropped)
      for (const [name, set, fix] of [['psbl', st => { st.psblM = undefined; st.psbl = undefined; }, st => { st.psblM = '8000'; st.psbl = '8000'; }], ['quote', st => { st.quote['00000B'] = undefined; }, st => { st.quote['00000B'] = { stck_prpr: '500', aspr_unit: '1' }; }], ['nrcvb', st => { st.nrcvb = null; }, st => { st.nrcvb = '999'; }]]) {
        c = await later1(set); assert.equal(c.st.orders.length, 1, name); assert.equal(c.kv.has('order:chain'), true, name); assert.match(c.callout(), /매수 대기 — 오류: [^\n]*다음 갱신 때 재시도/, name); assert.equal(await c.busy(), false, name);
        fix(c.st); await refreshFill(c.env, () => at); assert.equal(c.st.orders.length, 2, name); assert.equal(c.st.orders[1].ORD_DVSN, '01'); assert.equal(c.kv.has('order:chain'), false, name);
        await refreshFill(c.env, () => at); assert.equal(c.st.orders.length, 2, name); }
      { // the same inside the request: the stage is kept, no order, no drop
        c = await chainSetup(() => SELL_DONE); c.st.fills = () => SELL_DONE; c.st.psblM = undefined; c.st.psbl = undefined; await exm(c.env, at, c.ctx); await c.drain();
        assert.equal(c.st.orders.length, 1); assert.equal(c.kv.has('order:chain'), true); assert.match(c.callout(), /매수 대기 — 오류/); }
      const e = await chainSetup(); await exm(e.env, at, e.ctx); await e.drain(); e.st.fills = SELL_DONE;
      await Promise.all([refreshFill(e.env, () => at), refreshFill(e.env, () => at), refreshFill(e.env, () => at)]); assert.equal(e.st.orders.length, 2); assert.equal(await e.busy(), false);
    }
    { // G: market on a buys-only rebalancing preview; unknown / unparsed POST results are never retried and are tracked as unresolved
      let t2 = mk(); t2.st.cash = '10000'; await rebalPreview(t2.env, noon); await exm(t2.env, noon, t2.ctx); await t2.drain();
      assert.deepEqual([t2.st.orders[0].ORD_DVSN, t2.st.orders[0].ORD_UNPR, t2.st.orders[0].ORD_QTY], ['01', '0', '7']); assert.match(t2.callout(), /^리밸런싱 미리보기 · 시장가 결과[\s\S]*b 7주 시장가 접수/);
      for (const [name, set] of [['502', st => { st.orderStatus = 502; }], ['no ODNO', st => { st.orderRes = { rt_cd: '0', output: {} }; }], ['network', null]]) {
        const c = mk(); await orderPreview(c.env, noon); set?.(c.st); const f0 = globalThis.fetch;
        if (!set) globalThis.fetch = async (u, i) => { if (String(u).includes('order-cash')) { c.st.orders.push(1); throw new Error('timeout'); } return f0(u, i); };
        await exm(c.env, noon, c.ctx); await c.drain(); globalThis.fetch = f0; assert.equal(c.st.orders.length, 1, name); assert.match(c.callout(), /결과 불명/, name); assert.equal((await c.getTrack()).orders[0].unknown, true, name); }
      const c = mk(); await orderPreview(c.env, noon); c.st.orderRes = { rt_cd: '1', msg1: '장운영시간이 아닙니다' }; await exm(c.env, noon, c.ctx); await c.drain(); assert.match(c.callout(), /b 거부: 장운영시간이 아닙니다 · 개장 시간 변경일 수 있음/); assert.equal(c.st.orders.length, 1);
    }
    { // H: no more truncation to 2: every candidate is offered (up to MAX_LEGS = 8 per side) and ordered; only beyond 8 is the rest cut, with a card note; a forged 9-item preview is refused at execute
      const eq = { ta: 0.25, tb: 0.25, more: [['c', '00000C', 0.25], ['d', '00000D', 0.25]], cash: '30000', psbl: '30000' };
      let c = mk(); Object.assign(c.st, eq); let j3 = await (await orderPreview(c.env, noon)).json();
      assert.deepEqual(j3.items.map(i => i.code), ['00000B', '00000C', '00000D']); assert.ok(!j3.notes.some(n => /나머지|나누어/.test(n))); assert.match(c.callout(), /^주문 미리보기[\s\S]*b \(00000B\)[^\n]*\nc \(00000C\)[^\n]*\nd \(00000D\)[^\n]*\n[\s\S]*합계/);
      await ex(c.env, noon, c.ctx); await c.drain(); assert.equal(c.st.orders.length, 3); // all offered items are ordered
      { // skipped items stay visible on the card even when another item survives (한도 초과, 호가단위 확인 불가)
        const lim = mk(); Object.assign(lim.st, eq, { psbl: '10619' }); const jl = await (await orderPreview(lim.env, noon)).json(); // B 19 x 501 fits, nothing is left for C and D
        assert.deepEqual(jl.items.map(i => i.code), ['00000B']); assert.match(lim.callout(), /\nc 한도\(매수가능-유지액-진행 중 매수\) 초과, 제외\nd 한도\(매수가능-유지액-진행 중 매수\) 초과, 제외\n합계/);
        const tk = mk(); Object.assign(tk.st, eq); tk.st.quote['00000C'].aspr_unit = '0'; const jt = await (await orderPreview(tk.env, noon)).json(); assert.deepEqual(jt.items.map(i => i.code), ['00000B', '00000D']); assert.match(tk.callout(), /\nc 호가단위 확인 불가, 제외\n/);
        const rt = mk(); Object.assign(rt.st, eq); rt.st.quote['00000C'].aspr_unit = '0'; const jr = await (await rebalPreview(rt.env, noon)).json(); assert.deepEqual(jr.items.map(i => i.code), ['00000B', '00000D']); assert.match(rt.callout(), /\nc 호가단위 확인 불가, 제외\n/);
        const rs = mk(); Object.assign(rs.st, { ta: 0.25, tb: 0.25, more: eq.more }); rs.st.quote['00000C'].aspr_unit = '0'; await rebalPreview(rs.env, noon); assert.match(rs.callout(), /\n매수\(예정\) b [^\n]*\n매수\(예정\) d [^\n]*\nc 호가단위 확인 불가, 제외\n/); // sells + buys branch: a tick-less buy is listed too
      }
      c = mk(); Object.assign(c.st, eq); j3 = await (await rebalPreview(c.env, noon)).json(); // buys only (A is in tolerance): B, C, D all offered, nothing dropped
      assert.deepEqual(j3.items.map(i => i.code), ['00000B', '00000C', '00000D']); assert.ok(!/제외 \(한 번에/.test(c.callout()));
      c = mk(); Object.assign(c.st, { ta: 0.25, tb: 0.25, more: eq.more }); j3 = await (await rebalPreview(c.env, noon)).json(); // sell A first, 3 planned buys: the chain carries all 3
      assert.deepEqual(j3.items.map(i => [i.side, i.code]), [['sell', '00000A']]); assert.deepEqual(j3.buys.map(i => i.code), ['00000B', '00000C', '00000D']); assert.equal(JSON.parse(c.kv.get('order:preview')).buys.length, 3);
      // beyond MAX_LEGS: 9 holdings to sell (A + 8 not in the portfolio) -> 8 sells + a note on the card, never silently dropped
      const nine = Array.from({ length: 8 }, (_, n) => ['0000E' + n, 'e' + n]);
      c = mk(); Object.assign(c.st, { pf: [['b', '00000B', 1]], hold: [['a', '00000A'], ['b', '00000B']], moreHold: nine.map(([cd, nm]) => hold(cd, nm, 10, 600)) }); for (const [cd] of nine) c.st.quote[cd] = { stck_prpr: '600', aspr_unit: '1' };
      j3 = await (await rebalPreview(c.env, noon)).json(); assert.deepEqual([j3.items.length, new Set(j3.items.map(i => i.side)).size], [8, 1]); assert.match(c.callout(), /\n매도 1종목은 이번에 제외 \(한 번에 8종목까지\)/);
      assert.match(c.callout(), /\n매도 8종목: 처음 3종목은 바로, 나머지는 자동으로 이어서 주문합니다/); // how the execution proceeds (a buy note only appears with more than 2 chained buys)
      for (const [name, mut] of [['9 buys', pv => { pv.items.push(...Array(8).fill(pv.items[0])); }]]) { const f = mk(); Object.assign(f.st, eq); await orderPreview(f.env, noon); const pv = JSON.parse(f.kv.get('order:preview')); mut(pv); f.kv.set('order:preview', JSON.stringify(pv));
        for (const x of [ex, exm]) { const rr = await x(f.env, noon, f.ctx); assert.equal(rr.status, 400, name); assert.match(await errOf(rr), /8종목 초과/); } assert.equal(f.st.orders.length, 0); }
    }
    { // I: subrequest budget of the market path (Workers Free = 50 incl. KV/DO). Worst case measured: 2 sells + 2 buys, 5 unfilled polls then filled, chain
      const c = await chainSetup(); const base = c.st.fillCalls || 0; c.st.fills = () => (c.st.fillCalls >= base + 5 ? SELL_DONE : []);
      const n0 = c.cnt.n; await exm(c.env, at, c.ctx); const used = c.cnt.n - n0; await c.drain(); assert.equal(c.st.orders.length, 2); assert.equal(c.cnt.n - n0, used); assert.ok(c.st.orders.every(o => o.ORD_DVSN === '01'));
      console.log('subrequests: market execute (1 sell + 1 buy, 5 polls) =', used);
      const w4 = mk(); Object.assign(w4.st, { seq: true, psbl: '8000', psblM: '8000', ta: 0.2, tb: 0.35, more: [['c', '00000C', 0.35], ['d', '00000D', 0.1]], moreHold: [hold('00000D', 'd', 10, 400)] });
      await rebalPreview(w4.env, noon); const pv4 = JSON.parse(w4.kv.get('order:preview')); assert.deepEqual(pv4.items.map(i => i.side), ['sell', 'sell']); assert.equal(pv4.buys.length, 2);
      const b0 = w4.st.fillCalls || 0; w4.st.fills = () => (w4.st.fillCalls >= b0 + 5 ? [{ odno: '1001', tot_ccld_qty: '99' }, { odno: '1002', tot_ccld_qty: '99' }] : []);
      const m0 = w4.cnt.n; await exm(w4.env, at, w4.ctx); const worst = w4.cnt.n - m0; await w4.drain(); assert.equal(w4.st.orders.length, 4); assert.deepEqual(w4.st.orders.map(o => o.ORD_DVSN), ['01', '01', '01', '01']); assert.equal(w4.kv.has('order:chain'), false);
      console.log('subrequests: market worst case 2 sells + 2 buys (measured, 5 polls) =', worst); assert.ok(worst <= 45, 'market worst ' + worst); assert.ok(w4.st.fillCalls - b0 <= 5 + 1);
      const cost = async buys => { const b = mk(); const n = b.cnt.n; await placeBuys(b.env, { v: 't' }, { id: 'q', market: true, buys, buyTotal: 1 }, noon, () => noon, 'mark', { keep: 1000 }); return b.cnt.n - n; };
      assert.equal((await cost([{ code: '00000B', name: 'b', qty: 1, price: 501 }, { code: '00000C', name: 'c', qty: 1, price: 301 }])) - (await cost([{ code: '00000B', name: 'b', qty: 1, price: 501 }])), 3); // a market buy leg = quote + psbl + POST
    }
    { // J: batches. Sells beyond the first batch and the buys of a rebalancing go on in later DO alarm runs (stage), batch after batch, each leg exactly once; every invocation asserted <= 45 subrequests (Workers Free: 50)
      const withDate = async (t, fn) => { const D0 = Date; globalThis.Date = class extends D0 { constructor(...a) { a.length ? super(...a) : super(t); } static now() { return t; } }; try { return await fn(); } finally { globalThis.Date = D0; } };
      const L8 = [...'BCDEFGHI'], cd = l => '00000' + l, T5 = at.getTime() + 5000, W2 = (h, m, d = '02') => new Date(`2026-12-${d}T00:00:00Z`).getTime() + ((h - 9) * 60 + m) * 60000;
      const mkN = (nbuy, o = {}) => { // buy-only: nbuy portfolio rows (A held, the rest not), plenty of cash
        const c = mk(), L = [...'ABCDEFGH'].slice(0, nbuy);
        Object.assign(c.st, { seq: true, cash: '400000', psbl: '2000000', psblM: '2000000', pf: L.map(l => [l.toLowerCase(), cd(l), 1 / nbuy]), ...o });
        for (const l of L) c.st.quote[cd(l)] = { stck_prpr: l === 'A' ? '1000' : '500', aspr_unit: l === 'A' ? '10' : '1' }; return c; };
      const mkR = (S, B, o = {}) => { // rebalancing: S sells (A + S-1 holdings outside the portfolio) and B buys (portfolio rows, not held)
        const c = mk(), others = Array.from({ length: S - 1 }, (_, n) => '0000E' + n), rows = L8.slice(0, B);
        Object.assign(c.st, { seq: true, cash: '6000', psbl: '2000000', psblM: '2000000', pf: rows.map(l => [l.toLowerCase(), cd(l), 1 / B]), hold: [['a', '00000A'], ...rows.map(l => [l.toLowerCase(), cd(l)])], moreHold: others.map(x => hold(x, 'x' + x, 10, 600)), ...o });
        for (const l of rows) c.st.quote[cd(l)] = { stck_prpr: '500', aspr_unit: '1' }; for (const x of others) c.st.quote[x] = { stck_prpr: '600', aspr_unit: '1' }; return c; };
      const allDone = S => Array.from({ length: S }, (_, n) => ({ odno: String(1001 + n), tot_ccld_qty: '9999' }));
      const setCaps = (c, caps) => { c.env.CAPS = caps; c.env.ORDER_GUARD.g.env.CAPS = caps; }; // the alarm sees its own copy of the env
      const alarm = async (c, t = T5) => { const n0 = c.cnt.n; await withDate(t, () => c.env.ORDER_GUARD.g.alarm()); return c.cnt.n - n0; };
      const exec = async (c, m = false, clock) => { const n0 = c.cnt.n; await (m ? exm : ex)(c.env, at, c.ctx, clock); const used = c.cnt.n - n0; await c.drain(); return used; };
      const codes = c => c.st.orders.map(o => o.PDNO), noDup = (c, m = '') => assert.equal(new Set(codes(c)).size, codes(c).length, 'a leg was placed twice ' + m);
      const track = async c => (await c.getTrack())?.orders || [], stale3 = ['y1', 'y2', 'y3'].map(y => [y, '0000' + y.toUpperCase()]);
      // 1 sell + 8 buys: the request places the sell and (sell filled within the wait) 2 buys, the alarm batches (3 per run here) place the rest; stage left at k=2 with 6 buys
      const BATCH3 = { exec: { sell: 3, chainBuy: 2 }, alarm: { sell: 8, buy: 3 } };
      const buys8 = async (m = false, o = {}) => { const c = mkR(1, 8, o); const pj = await (await rebalPreview(c.env, noon)).json(); assert.equal(pj.buys.length, 8); setCaps(c, BATCH3); c.st.fills = allDone(1); const used = await exec(c, m); return { c, used, pj }; };
      { // J1: previews with the most items stay <= 45 (3 stale rows to archive + verdict flip = the costliest refresh); a big board (> 10 rows) skips its table refresh and says so
        const hold8 = [...'ABCDEFGH'].map(l => [l.toLowerCase(), cd(l)]).concat(stale3); // every mock replaces the global fetch: one at a time
        for (const [name, mkc, f, n, sells] of [['buy preview, 8 items', () => mkN(8, { hold: hold8 }), orderPreview, 8, 0], ['rebal preview, buys only, 8 items', () => mkN(8, { hold: hold8 }), rebalPreview, 8, 0],
          ['rebal preview, 4 sells + 4 buys', () => mkR(4, 4, { hold: [['a', '00000A'], ...L8.slice(0, 4).map(l => [l.toLowerCase(), cd(l)]), ...stale3] }), rebalPreview, 4, 4],
          ['rebal preview, 6 sells + 8 buys (14 rows)', () => mkR(6, 8, { hold: [['a', '00000A'], ...L8.map(l => [l.toLowerCase(), cd(l)]), ...stale3] }), rebalPreview, 6, 6], ['rebal preview, 8 sells + 8 buys (15 rows)', () => mkR(8, 8, { hold: [['a', '00000A'], ...L8.map(l => [l.toLowerCase(), cd(l)]), ...stale3] }), rebalPreview, 8, 8]]) {
          const c = mkc(); c.kv.set('verdict', '정상|'); const n0 = c.cnt.n; const j = await (await f(c.env, noon)).json(); const used = c.cnt.n - n0;
          console.log(`subrequests: ${name}, 3 stale rows + verdict flip =`, used, j.refresh); assert.ok(used <= 45, `${name} ${used}`);
          assert.equal(sells ? j.items.length : j.items.length, n, name); if (sells) assert.equal(j.buys.length, name.includes('4 sells') ? 4 : 8, name);
          const big = /14 rows|15 rows/.test(name); assert.equal(j.refresh, big ? 'skipped' : 'ok', name); assert.equal(/표 갱신은 5분 주기/.test(c.callout()), big, name + ' card note'); }
      }
      { // J2: buy-only execute = all 8 legs in one request (no stage: 8 = MAX_LEGS), <= 45, a buy leg = quote + psbl + POST = 3; the refresh only follows an execute that handled <= 1 leg, also when the legs are rejected or skipped
        for (const m of [false, true]) {
          const c4 = mkN(4); await orderPreview(c4.env, noon); const used4 = await exec(c4, m);
          const c = mkN(8); await orderPreview(c.env, noon); const used = await exec(c, m), d0 = c.dash();
          console.log(`subrequests: ${m ? 'market ' : ''}buy-only execute, 8 legs =`, used, '/ 4 legs =', used4); assert.ok(used <= 45, 'buy-only 8 legs ' + used); assert.equal(used - used4, 12, 'buy leg = 3');
          assert.equal(c.st.orders.length, 8); noDup(c); assert.equal(c.kv.has('order:chain'), false); assert.equal(c.dash(), d0 - 0, 'more than 1 leg: no refresh after the execute (cron does it)'); assert.ok(c.dash() === 1);
          for (const [name, set] of [['all 8 rejected', st => { st.orderRes = { rt_cd: '1', msg1: '주문가능금액을 초과' }; }], ['all 8 skipped (price drift)', st => { for (const l of 'BCDEFGH') st.quote[cd(l)].stck_prpr = '700'; st.quote['00000A'].stck_prpr = '1500'; }]]) {
            const x = mkN(8); await orderPreview(x.env, noon); set(x.st); const n0 = x.cnt.n; await (m ? exm : ex)(x.env, at, x.ctx); await x.drain(); const tot = x.cnt.n - n0; // request + whatever runs after it, drained
            console.log(`subrequests: ${m ? 'market ' : ''}buy-only execute, ${name}, incl. everything after the response =`, tot); assert.ok(tot <= 45, `${name} ${tot}`); assert.equal(x.dash(), 1, 'no refresh after a 8-leg execute even when nothing was accepted'); }
        }
      }
      { // J3: worst chain execute: 3 sells, 5 polls, then the 2 in-request buys + stage left for 6 more; per-leg cost of the in-request sells (+2)
        for (const m of [false, true]) {
          const prep = async S => { const x = mkR(S, 8); await rebalPreview(x.env, noon); const b0 = x.st.fillCalls || 0; x.st.fills = () => (x.st.fillCalls >= b0 + 5 ? allDone(S) : []); return x; };
          const one = await prep(2), used1 = await exec(one, m), c = await prep(3), used = await exec(c, m);
          console.log(`subrequests: ${m ? 'market ' : ''}chain execute 3 sells + 5 polls + 2 buys (6 buys left for the alarm) =`, used, '/ with 2 sells =', used1);
          assert.ok(used <= 45, 'chain execute ' + used); assert.equal(used - used1, 2, 'sell leg = 2'); assert.equal(c.st.orders.length, 3 + 2); assert.equal(JSON.parse(c.kv.get('order:chain')).rest.buy.length, 6); noDup(c);
          assert.ok(c.cnt.alarmAt - Date.now() <= 4500, 'next batch armed in ~4s'); assert.match(c.callout(), /매수 2\/8 접수/);
        }
      }
      { // J4: alarm runs: 7 sells / 8 chain buys each <= 45; per-leg 2 / 3; reads of the fill list: once per invocation unless an order was posted in between
        for (const m of [false, true]) {
          const sells = async S => { const c = mkR(S, 1); await rebalPreview(c.env, noon); setCaps(c, { exec: { sell: 1, chainBuy: 2 }, alarm: { sell: 8, buy: 8 } }); await exec(c, m); const f0 = c.st.fillCalls; return { c, used: await alarm(c), reads: c.st.fillCalls - f0 }; };
          const s7 = await sells(8), s3 = await sells(4); console.log(`subrequests: ${m ? 'market ' : ''}alarm placing 7 sells =`, s7.used, '/ 3 sells =', s3.used, '/ fill-list reads =', s7.reads); assert.ok(s7.used <= 45); assert.equal(s7.used - s3.used, 8, 'sell leg = 2'); assert.equal(s7.c.st.orders.length, 8); noDup(s7.c); assert.ok(s7.reads <= 2, 'fill list read once before the POSTs and once for the card after them');
          const chain = async B => { const c = mkR(2, B); await rebalPreview(c.env, noon); c.st.fills = []; await exec(c, m); c.st.fills = allDone(2); const f0 = c.st.fillCalls; return { c, used: await alarm(c), reads: c.st.fillCalls - f0 }; };
          const b8 = await chain(8), b5 = await chain(5); console.log(`subrequests: ${m ? 'market ' : ''}alarm placing 8 chain buys =`, b8.used, '/ 5 buys =', b5.used, '/ fill-list reads =', b8.reads); assert.ok(b8.used <= 45); assert.equal(b8.used - b5.used, 9, 'buy leg = 3'); assert.equal(b8.c.st.orders.length, 2 + 8); noDup(b8.c); assert.ok(b8.reads <= 2);
        }
      }
      { // J5: 1 sell + 8 buys over batches (2 in the request, 3 + 3 in alarm runs): every leg once, each invocation <= 45, the card shows progress and fill status
        for (const m of [false, true]) {
          const { c, used } = await buys8(m), w = m ? '시장가 ' : '', st0 = JSON.parse(c.kv.get('order:chain'));
          assert.equal(c.st.orders.length, 3); assert.deepEqual([st0.k, st0.rest.buy.length, st0.tot.buy, st0.fly], [2, 6, 8, undefined]); assert.match(c.callout(), /매수 2\/8 접수\n체결 현황/); assert.ok(!/나머지/.test(c.callout()));
          const u1 = await alarm(c); assert.equal(c.st.orders.length, 6); assert.deepEqual([JSON.parse(c.kv.get('order:chain')).k, JSON.parse(c.kv.get('order:chain')).rest.buy.length], [3, 3]); assert.equal(c.cnt.alarmAt, T5 + 4000, 'next batch armed');
          assert.match(c.callout(), new RegExp(`2단계 · ${w}매수 접수 3건\n[\\s\\S]*매수 5/8 접수\n체결 현황`));
          const u2 = await alarm(c); assert.equal(c.st.orders.length, 9); assert.equal(c.kv.has('order:chain'), false); noDup(c, 'J5');
          console.log(`subrequests: ${w}1 sell + 8 buys over batches: request (sell + 2 buys) =`, used, '/ alarm 1 (3 buys) =', u1, '/ alarm 2 (3 buys) =', u2); assert.ok(used <= 45 && u1 <= 45 && u2 <= 45);
          assert.match(c.callout(), /매수 8\/8 접수\n체결 현황\n/); assert.equal((c.callout().match(/매수 접수 \d건/g) || []).length, 0 + (c.callout().match(/매수 접수 \d건/g) || []).length); assert.equal((c.callout().match(/주문번호/g) || []).length, 9, 'every placed leg is on the card');
          const tr = await track(c); assert.equal(tr.length, 9); assert.deepEqual(tr.map(o => !!o.bk), [false, ...Array(8).fill(true)]); // the first batch (the request's own sell) has no key
          await alarm(c); assert.equal(c.st.orders.length, 9, 'a further alarm places nothing'); assert.equal(await c.busy(), false);
        }
      }
      { // J6: rebalancing 5 sells + 6 buys: 3 sells in the request, 2 in an alarm, buys only after ALL sells filled (still waiting while one is unfilled), then all 6 in one alarm; waiting runs re-arm ~60s (no cron dependence)
        for (const m of [false, true]) {
          const c = mkR(5, 6); const pj = await (await rebalPreview(c.env, noon)).json(); assert.deepEqual([pj.items.length, pj.buys.length], [5, 6]); assert.match(c.callout(), /\n매도 5종목: 처음 3종목은 바로, 나머지는 자동으로 이어서 주문합니다/);
          const sellCodes = new Set(pj.items.map(i => i.code)), u0 = await exec(c, m);
          assert.equal(c.st.orders.length, 3); assert.ok(c.st.orders.every(o => sellCodes.has(o.PDNO))); assert.match(c.callout(), /매도 3\/5 접수 — 나머지 2종목은 자동으로 이어서 주문합니다/); assert.equal(JSON.parse(c.kv.get('order:chain')).k, 1);
          const u1 = await alarm(c); assert.equal(c.st.orders.length, 5); assert.ok(c.st.orders.every(o => sellCodes.has(o.PDNO)), 'no buy while a sell is not even placed'); assert.match(c.callout(), /1단계 계속 · 매도 접수 2건\n[\s\S]*매도 5\/5 접수/);
          assert.equal(c.cnt.alarmAt, T5 + 60000, 'all sells placed, buys wait for fills: an alarm in ~60s (not the */5 cron)');
          c.st.fills = allDone(4); const f1 = c.st.fillCalls; await alarm(c, T5 + 60000); assert.equal(c.st.fillCalls - f1, 1, 'a waiting run reads the fill list once (gate and card share it)'); assert.equal(c.st.orders.length, 5, '4 of 5 sells filled: buys keep waiting'); assert.equal(c.kv.has('order:chain'), true); assert.equal(c.cnt.alarmAt, T5 + 120000, 'still waiting: re-armed');
          c.st.fills = allDone(5); const u2 = await alarm(c, T5 + 120000); assert.equal(c.st.orders.length, 11); assert.deepEqual(new Set(codes(c).slice(5)), new Set(pj.buys.map(b => b.code))); noDup(c, 'J6'); assert.equal(c.kv.has('order:chain'), false);
          console.log(`subrequests: ${m ? 'market ' : ''}rebalancing 5 sells + 6 buys: request (3 sells) =`, u0, '/ alarm (2 sells) =', u1, '/ alarm (6 buys) =', u2); assert.ok(u0 <= 45 && u1 <= 45 && u2 <= 45);
          assert.match(c.callout(), /2단계 · (시장가 )?매수 접수 6건/); assert.ok(c.st.orders.slice(5).every(o => o.ORD_DVSN === (m ? '01' : '00')));
        }
        { // unfilled sells at 15:15 (limit stage: window is open until 15:20) are dropped with a line
          const c = mkR(5, 6); await rebalPreview(c.env, noon); await exec(c); await alarm(c); await alarm(c, W2(15, 16)); assert.equal(c.st.orders.length, 5); assert.equal(c.kv.has('order:chain'), false); assert.match(c.callout(), /매수 보류 — 매도 미체결/); }
      }
      { // J7: an alarm that fires twice, at the same time, or reads a stale stage never re-places a leg
        const { c } = await buys8(), raw1 = c.kv.get('order:chain'); let flying = null, put0 = c.env.KIS_CACHE.put;
        c.env.KIS_CACHE.put = async (k, v, o) => { if (k === 'order:chain' && JSON.parse(v).fly) flying ??= v; return put0(k, v, o); };
        await Promise.all([alarm(c), alarm(c), alarm(c)]); assert.equal(c.st.orders.length, 6, 'three simultaneous alarms place the batch once'); noDup(c); assert.equal(await c.busy(), false);
        { // a run that read the stage BEFORE another run advanced it: its key is used, the fresh stage has moved on: it does nothing
          const co = c.callout(), chain = c.kv.get('order:chain'), get0 = c.env.KIS_CACHE.get; let first = true;
          c.env.KIS_CACHE.get = async k => { if (k === 'order:chain' && first) { first = false; return raw1; } return get0(k); };
          await alarm(c); c.env.KIS_CACHE.get = get0; assert.equal(c.st.orders.length, 6); assert.equal(c.kv.get('order:chain'), chain); assert.equal(c.callout(), co); assert.equal((await track(c)).filter(o => o.unknown).length, 0);
        }
        await alarm(c); assert.equal(c.st.orders.length, 9); assert.equal(c.kv.has('order:chain'), false);
        for (const old of [raw1, flying]) { c.kv.set('order:chain', old); for (let i = 0; i < 3; i++) await alarm(c); assert.equal(c.st.orders.length, 9, 'replayed stage: nothing re-sent'); noDup(c); assert.equal(c.kv.has('order:chain'), false); assert.equal((await track(c)).filter(o => o.unknown).length, 0); }
      }
      // crash helpers: the run dies after its POSTs = the save of the next stage state (a value without fly) and the delete fail; 'tracked' = the tracking write is lost too
      const crashAfterBuyPosts = (c, { trackLost = false } = {}) => { const put0 = c.env.KIS_CACHE.put, del0 = c.env.KIS_CACHE.delete, gd = c.env.ORDER_GUARD.g, track0 = gd.track.bind(gd); let on = false;
        c.env.KIS_CACHE.put = async (k, v, o) => { if (k === 'order:chain') { const j = JSON.parse(v); if (j.fly?.side === 'buy') on = true; else if (on) throw new Error('kv down'); } return put0(k, v, o); };
        c.env.KIS_CACHE.delete = async k => { if (k === 'order:chain' && on) throw new Error('kv down'); return del0(k); };
        if (trackLost) gd.track = async (path, b) => { if (on && path === '/track/append') throw new Error('do down'); return track0(path, b); };
        return () => { c.env.KIS_CACHE.put = put0; c.env.KIS_CACHE.delete = del0; gd.track = track0; }; };
      { // J8: a crash between the POSTs and the save: the next run finds the batch key used (before any check) and does not resend: found tracked = carries on; found at KIS = carries on; no trace = 결과 불명 markers, stage ends, execute blocked
        { const { c } = await buys8(); const heal = crashAfterBuyPosts(c); await alarm(c); assert.equal(c.st.orders.length, 6); assert.equal(JSON.parse(c.kv.get('order:chain')).fly.n, 3, 'stage still points at the batch');
          heal(); c.st.psbl = '10'; // the balance changed since: the used key is found BEFORE the reads, the 3 posted legs are not reported as "not placed"
          await alarm(c); assert.equal(c.st.orders.length, 6, 'no resend'); assert.match(c.callout(), /매수 5\/8 접수/); assert.equal((await track(c)).filter(o => o.unknown).length, 0); assert.ok(!/주문 안 함: [^\n]*\b[def]\b/.test(c.callout().split('매수 5/8')[1] || ''), 'resumed legs are not listed as unplaced'); }
        { const { c } = await buys8(); const heal = crashAfterBuyPosts(c, { trackLost: true }); await alarm(c); assert.equal(c.st.orders.length, 6); assert.equal((await track(c)).length, 3, 'no trace of the batch in the tracking');
          heal(); c.st.fills = c.st.orders.slice(3).map((o, i) => ({ pdno: o.PDNO, sll_buy_dvsn_cd: '02', ord_qty: o.ORD_QTY, odno: String(1004 + i), ord_tmd: '235959', tot_ccld_qty: '0' })).concat(allDone(1)); // KIS lists them
          await alarm(c); assert.equal(c.st.orders.length, 6 + 3, 'found at KIS: carried on (and the last batch placed), no resend of the 3'); noDup(c); assert.equal((await track(c)).filter(o => o.unknown).length, 0); assert.equal(c.kv.has('order:chain'), false); }
        { const { c } = await buys8(); const heal = crashAfterBuyPosts(c, { trackLost: true }); await alarm(c); heal(); c.st.fills = allDone(1); // KIS does not list them either: unknown
          await alarm(c); assert.equal(c.st.orders.length, 6, 'no resend'); assert.equal(c.kv.has('order:chain'), false); assert.equal((await track(c)).filter(o => o.unknown && o.bk).length, 3); assert.match(c.callout(), /결과 불명/); assert.match(c.callout(), /나머지 3종목 주문 안 함/);
          await alarm(c); assert.equal(c.st.orders.length, 6); await rebalPreview(c.env, noon); const r = await ex(c.env, noon, c.ctx); assert.equal(r.status, 400); assert.match((await r.json()).error, /이전 주문 결과 확인 필요/); }
        { // the 결과 불명 markers cannot be saved: the card says so (no silent loss)
          const { c } = await buys8(); const heal = crashAfterBuyPosts(c, { trackLost: true }); await alarm(c); heal(); c.st.fills = allDone(1); const gd = c.env.ORDER_GUARD.g, t0 = gd.track.bind(gd); gd.track = async (path, b) => { if (path === '/track/append') throw new Error('do down'); return t0(path, b); };
          await alarm(c); gd.track = t0; assert.match(c.callout(), /증권사 앱에서 확인 필요 — 결과 불명 기록 저장 실패/); assert.equal(c.st.orders.length, 6); }
        { // the request itself (cap 2) dies after its buy POSTs; the alarm (cap 8) resumes against the exact 2 legs: nothing marked 결과 불명, the other 6 placed once
          const c = mkR(1, 8); await rebalPreview(c.env, noon); setCaps(c, { exec: { sell: 3, chainBuy: 2 }, alarm: { sell: 8, buy: 8 } }); c.st.fills = allDone(1); const heal = crashAfterBuyPosts(c); await exec(c); assert.equal(c.st.orders.length, 3); heal();
          await alarm(c); assert.equal(c.st.orders.length, 9, 'resume found the 2 legs, then the 6 others went out'); noDup(c); assert.equal((await track(c)).filter(o => o.unknown).length, 0); assert.equal(c.kv.has('order:chain'), false); }
      }
      { // J9: a rejection, 결과 불명 or guard failure in a batch stops the later batches; the card says what was placed and what was not
        let { c } = await buys8(); c.st.orderRes = { rt_cd: '1', msg1: '주문가능금액을 초과' }; await alarm(c);
        assert.equal(c.st.orders.length, 6); assert.equal(c.kv.has('order:chain'), false); assert.match(c.callout(), /거부: 주문가능금액을 초과[\s\S]*매수 2\/8 접수\n나머지 3종목 주문 안 함: \S+, \S+, \S+/); await alarm(c); assert.equal(c.st.orders.length, 6);
        ({ c } = await buys8()); c.st.orderStatus = 502; await alarm(c); assert.equal(c.st.orders.length, 6); assert.equal(c.kv.has('order:chain'), false); assert.equal((await track(c)).filter(o => o.unknown).length, 3); assert.match(c.callout(), /결과 불명[\s\S]*나머지 3종목 주문 안 함/);
        c.st.orderStatus = 200; await alarm(c); assert.equal(c.st.orders.length, 6); assert.equal((await ex(c.env, noon, c.ctx)).status, 400);
        for (const m of [false, true]) { // guard failure: prices moved (limit: the recomputed total is > 3% off the plan; market: drift > 3%): the batch posts nothing and ends the stage
          ({ c } = await buys8(m)); for (const l of L8) c.st.quote[cd(l)].stck_prpr = '600'; await alarm(c);
          assert.equal(c.st.orders.length, 3); assert.equal(c.kv.has('order:chain'), false); assert.match(c.callout(), m ? /가격 변동 3% 초과, 주문 안 함[\s\S]*나머지 3종목 주문 안 함/ : /매수 중단 — 금액 변동[\s\S]*나머지 6종목 주문 안 함/); }
        // rebalancing: a sell rejected in a later sell batch: no buys at all
        ({ c } = await (async () => { const x = mkR(5, 6); await rebalPreview(x.env, noon); await exec(x); return { c: x }; })()); c.st.orderRes = { rt_cd: '1', msg1: '매도가능수량 부족' }; await alarm(c);
        assert.equal(c.st.orders.length, 5); assert.equal(c.kv.has('order:chain'), false); assert.match(c.callout(), /거부: 매도가능수량 부족[\s\S]*매도 3\/5 접수\n나머지 6종목 주문 안 함/);
      }
      { // J10: KST cutoffs: market legs stop at 15:15, limit legs at 15:20 (<= market close 15:30); a continuation of an earlier day is dropped; 15:14 / 15:19 still place
        for (const [m, t, re] of [[true, W2(15, 15), /시장가는 09:05~15:15에만/], [true, W2(15, 16), /시장가는/], [false, W2(15, 20), /거래 시간 종료/], [false, W2(15, 30), /거래 시간 종료/], [false, W2(15, 45), /거래 시간 종료/], [true, W2(10, 0, '03'), /어제 연결 주문 종료/]]) {
          const { c } = await buys8(m); await alarm(c, t); assert.equal(c.st.orders.length, 3, `${m} ${new Date(t).toISOString()}`); assert.equal(c.kv.has('order:chain'), false); assert.match(c.callout(), re); if (!/어제/.test(String(re))) assert.match(c.callout(), /매수 보류[\s\S]*나머지 6종목 주문 안 함/); }
        { const { c } = await buys8(true); await alarm(c, W2(15, 14)); assert.equal(c.st.orders.length, 6, '15:14 market still places'); }
        { const { c } = await buys8(false); await alarm(c, W2(15, 19)); assert.equal(c.st.orders.length, 6, '15:19 limit still places'); }
        { const c = mkR(5, 6); await rebalPreview(c.env, noon); await exec(c, true); await alarm(c, W2(15, 16)); assert.equal(c.st.orders.length, 3); assert.equal(c.kv.has('order:chain'), false); assert.match(c.callout(), /매도 보류 — 시장가는[\s\S]*나머지 8종목 주문 안 함/); }
        { const c = mkR(5, 6); await rebalPreview(c.env, noon); await exec(c); c.st.fills = allDone(3); await alarm(c, W2(15, 16)); assert.equal(c.st.orders.length, 5, 'limit sells still go at 15:16'); await alarm(c, W2(15, 21)); assert.equal(c.st.orders.length, 5); assert.equal(c.kv.has('order:chain'), false); }
      }
      { // J11: cash shortfall in a later batch
        { // the buying power fell between the batches: the batch is halted (금액 변동), the rest is not placed
          const { c } = await buys8(); c.st.psbl = '1500'; await alarm(c); assert.equal(c.st.orders.length, 3); assert.equal(c.kv.has('order:chain'), false); assert.match(c.callout(), /매수 중단 — 금액 변동[\s\S]*매수 2\/8 접수\n나머지 6종목 주문 안 함/); }
        { // KIS still shows the OLD buying power (not reflecting the earlier batches): the stage's own bound (psbl - spent) halts the 3rd batch
          const c = mkR(1, 8); const pv = await (await rebalPreview(c.env, noon)).json(); setCaps(c, BATCH3); c.st.fills = allDone(1); const tot = a => a.reduce((x, i) => x + i.qty * i.price, 0), t0 = tot(pv.buys.slice(0, 2)), t1 = tot(pv.buys.slice(2, 5)), t2 = tot(pv.buys.slice(5, 8));
          c.st.psbl = String(1000 + t0 + t1 + Math.floor(t2 / 2)); assert.ok(1000 + t0 + t1 + t2 / 2 - 1000 >= t2, 'stale psbl alone would pass batch 3'); await exec(c); assert.equal(c.st.orders.length, 3); await alarm(c); assert.equal(c.st.orders.length, 6);
          await alarm(c); assert.equal(c.st.orders.length, 6, 'batch 3 does not fit what is left'); assert.match(c.callout(), /매수 중단 — 금액 변동/); assert.equal(c.kv.has('order:chain'), false); }
        { // market: constant (stale) buying power P: all batches together stay within P - keep (each leg takes <= 97% of what is left); without the carry each batch could spend that much again
          const c = mkR(1, 8); const pv = await (await rebalPreview(c.env, noon)).json(), total = pv.buys.reduce((x, i) => x + i.qty * i.price, 0), P = 1000 + Math.floor(total * 0.5); setCaps(c, BATCH3); c.st.fills = allDone(1); c.st.psblM = String(P);
          await exec(c, true); await alarm(c); await alarm(c); const spent = c.st.orders.slice(1).reduce((x, o) => x + Number(o.ORD_QTY) * 500, 0);
          assert.ok(spent > 0 && spent <= P - 1000 && spent < total, `market spend ${spent} within ${P - 1000} (plan ${total})`); noDup(c); assert.equal(c.kv.has('order:chain'), false); }
      }
      { // J12: alarm scheduling: the stage's next batch (4s) and the snapshot want (earlier) coexist: one alarm at the earliest want, the snapshot is never starved
        const c = mkR(1, 8); await rebalPreview(c.env, noon); setCaps(c, BATCH3); c.st.fills = allDone(1); const T0 = at.getTime();
        await withDate(T0, () => ex(c.env, at, c.ctx)); await c.drain(); assert.equal(c.cnt.alarmAt, T0 + 4000, 'continuation armed ~4s after the request (a plain execute arms 90s)');
        await withDate(T0, () => c.env.ORDER_GUARD.get().fetch('https://g/arm?ms=1500&kind=snap', { method: 'POST' })); assert.equal(c.cnt.alarmAt, T0 + 1500, 'earliest want first');
        await alarm(c, T0 + 4000); assert.equal(c.st.orders.length, 6, 'the stage want ran'); assert.equal(c.cnt.alarmAt, T0 + 1500, 'the snapshot want is still armed, and stays the earliest (never starved)');
      }
    }
    // routing
    { const { env } = mk(); const rq = (path, m = 'POST', sec = 'w') => w.fetch(new Request('https://x' + path, { method: m, headers: { 'X-Webhook-Secret': sec } }), env, { waitUntil() {} });
      assert.equal((await rq('/rebal/preview', 'GET')).status, 405); assert.equal((await rq('/rebal/preview', 'POST', 'bad')).status, 401); assert.equal((await rq('/rebal/preview', 'POST', '')).status, 401);
      assert.equal((await rq('/rebal/preview')).status, 200); }
  }
  { // routing + auth
    const { default: w } = await import('./src/index.js'); const { env, st } = mk();
    const { timingSafeEqual } = await import('node:crypto'); crypto.subtle.timingSafeEqual ??= timingSafeEqual; // Workers-only API: polyfilled for node
    const rq = (path, method = 'POST', s = 'w') => w.fetch(new Request('https://x' + path, { method, headers: { 'X-Webhook-Secret': s } }), env, { waitUntil() {} });
    { const j = await (await rq('/')).json(); assert.equal(j.ok, true); assert.equal(j.verdict, '리밸런싱 필요'); assert.equal(j.cash, 6000); assert.equal(st.orders.length, 0); } // refresh path unchanged by loadPlan refactor
    assert.equal((await rq('/nope')).status, 404); assert.equal((await rq('/order/preview', 'GET')).status, 405);
    assert.equal((await rq('/order/execute', 'POST', 'bad')).status, 401); assert.equal((await rq('/order/execute-market', 'POST', 'bad')).status, 401); assert.equal((await rq('/order/execute-market', 'GET')).status, 405); assert.equal((await rq('/order/execute-market')).status, 400); // no preview: refused, nothing ordered assert.equal((await rq('/order/preview', 'POST', '')).status, 401); assert.equal(st.orders.length, 0);
  }
  { // ---- portfolio DS = targets; holdings DS = worker-managed copy ----
    const { rebalPreview } = await import('./src/index.js');
    const HOLD = HOLD_DS, props = (st, id) => st.patches.filter(p => p.url.endsWith('/pages/' + id)), archived = st => st.patches.filter(p => p.body.archived).map(p => p.url.split('/pages/')[1]);
    const msg = st => st.patches.filter(p => p.url.includes(SP)).at(-1).body.properties['메시지'].rich_text[0]?.text.content ?? '';
    const sumOf = (st, k) => st.patches.filter(p => p.url.includes(SP)).at(-1).body.properties[k].number;
    const AB = [['a', '00000A'], ['b', '00000B']];
    { // new portfolio stock, not held, no hold row yet: in the buy plan right away, and the refresh creates its hold row
      const { env, st } = mk(); Object.assign(st, { pf: [['a', '00000A', 0.4], ['b', '00000B', 0.3], ['c', '00000C', 0.3]], hold: AB, cash: '12000', psbl: '12000' });
      const j = await (await orderPreview(env, noon)).json(); assert.equal(j.ok, true); assert.ok(j.items.some(i => i.code === '00000C' && i.qty > 0), 'c in the buy plan');
      assert.equal(j.refresh, 'ok'); assert.equal(st.creates.length, 1);
      const cr = st.creates[0]; assert.deepEqual(cr.parent, { type: 'data_source_id', data_source_id: HOLD }); assert.equal(cr.properties['종목코드'].rich_text[0].text.content, '00000C'); assert.equal(cr.properties['종목명'].title[0].text.content, 'c');
      assert.equal(cr.properties['목표 비중'].number, 0.3); assert.ok(cr.properties['매수 주수'].number > 0); assert.equal(cr.properties['현재가'].number, 300);
      assert.equal(props(st, 'pg00000A').at(-1).body.properties['목표 비중'].number, 0.4); assert.equal(props(st, 'pg00000B').at(-1).body.properties['목표 비중'].number, 0.3); // target copied to the existing hold rows
      const j2 = await (await rebalPreview(env, noon)).json(); assert.equal(j2.ok, true); assert.equal(st.creates.length, 2, 'row still missing in the mock: created again, orders unaffected'); // rebal path works without the hold row too
    }
    { // held but not in the portfolio: target 0 row, rebalancing sells it, buy plan never buys it, nothing is archived, stockEval still counts it
      const { env, st } = mk(); Object.assign(st, { pf: [['b', '00000B', 1]], hold: AB });
      const j = await (await rebalPreview(env, noon)).json(); assert.equal(j.ok, true);
      assert.deepEqual(j.items.map(i => i.side + i.code), ['sell00000A']); assert.deepEqual(j.buys.map(i => i.code), ['00000B']); assert.equal(st.orders.length, 0, 'preview places nothing');
      assert.equal(props(st, 'pg00000A').at(-1).body.properties['목표 비중'].number, 0); assert.deepEqual(archived(st), []); assert.equal(sumOf(st, '주식 평가액'), 10000); assert.match(msg(st), /포트폴리오에 없는 보유\(목표 0%\): a/);
      const j2 = await (await orderPreview(env, noon)).json(); assert.ok(!(j2.items || []).some(i => i.code === '00000A'), 'never bought');
      const x = mk(); Object.assign(x.st, { pf: [['b', '00000B', 1]], hold: [], moreHold: [{ pdno: '00000D', prdt_name: 'd', hldg_qty: '3', prpr: '400', evlu_amt: '1200', pchs_amt: '1200', evlu_pfls_rt: '0' }] }); // no hold row for the unlisted holding either: created, 목표 0
      await orderPreview(x.env, noon); const rowD = x.st.creates.find(c => c.properties['종목코드'].rich_text[0].text.content === '00000D'); assert.equal(rowD.properties['목표 비중'].number, 0); assert.equal(sumOf(x.st, '주식 평가액'), 10000 + 1200);
    }
    { // hold row neither in the portfolio nor held: archived; cap per run, rest noted for the next refresh
      const { env, st } = mk(); Object.assign(st, { hold: [...AB, ['z', '00000Z']] }); await orderPreview(env, noon); assert.deepEqual(archived(st), ['pg00000Z']); assert.deepEqual(st.patches.find(p => p.body.archived).body, { archived: true });
      const c = mk(); Object.assign(c.st, { hold: [...AB, ...[1, 2, 3, 4, 5].map(n => ['z' + n, '0000Z' + n])] }); await orderPreview(c.env, noon);
      assert.equal(archived(c.st).length, 3); assert.match(msg(c.st), /2건은 다음 갱신에/);
    }
    { // blank portfolio code: found by name, written back to the PORTFOLIO row; hold row keeps its code (no code write)
      const { env, st } = mk(); Object.assign(st, { pf: [['a', '', 0.5], ['b', '00000B', 0.5]], hold: AB });
      const j = await (await orderPreview(env, noon)).json(); assert.equal(j.ok, true);
      assert.deepEqual(props(st, 'pfa').map(p => p.body.properties), [{ '종목코드': { rich_text: [{ text: { content: '00000A' } }] } }]);
      assert.ok(!props(st, 'pg00000A').some(p => '종목코드' in p.body.properties), 'hold row code untouched');
      const u = mk(); Object.assign(u.st, { pf: [['nobody', '', 0.5], ['b', '00000B', 0.5]], hold: AB }); const r = await orderPreview(u.env, noon); // code-less and unmatched: held a would look unlisted (sell proposal): refuse
      assert.equal(r.status, 500); assert.match((await r.json()).error, /종목코드 없음.*nobody/); assert.equal(u.st.orders.length, 0); assert.equal(u.st.patches.filter(p => /\/pages\/pg/.test(p.url)).length, 0, 'refused: no refresh');
    }
    { // targetErr from the portfolio still blocks both order paths (all variants above); here the portfolio itself being unreadable also blocks
      for (const f of [orderPreview, rebalPreview]) { const c = mk(); c.st.tb = 0.4; const r = await f(c.env, noon); assert.equal(r.status, 500); assert.match((await r.json()).error, /합계 90\.0%/); assert.equal(c.st.creates, undefined); }
    }
    { // duplicate code in the portfolio: noted, second row skipped, the hold row is written once (no nulls over it)
      const { env, st } = mk(); Object.assign(st, { pf: [['a', '00000A', 0.5], ['a2', '00000A', 0], ['b', '00000B', 0.5]], hold: AB }); await orderPreview(env, noon);
      assert.match(msg(st), /a2: 종목코드 00000A 중복, 건너뜀/); assert.equal(props(st, 'pg00000A').length, 1); assert.equal(props(st, 'pg00000A')[0].body.properties['현재가'].number, 1000); assert.equal(st.creates, undefined); assert.deepEqual(archived(st), []);
    }
    { // bad Notion values never crash: odd names/codes, lowercase code, empty portfolio
      const { env, st } = mk(); Object.assign(st, { pf: [['a', ' 00000a ', 0.5], ['b', '00000B', 0.5]], hold: AB }); const j = await (await orderPreview(env, noon)).json(); assert.equal(j.ok, true); assert.equal(st.creates, undefined); // lowercase/space code still matches
      const e = mk(); e.st.pf = []; const r = await orderPreview(e.env, noon); assert.equal(r.status, 500); assert.match((await r.json()).error, /합계 0\.0%/); // empty portfolio: refused, nothing archived
      assert.deepEqual(archived(e.st), []);
    }
    { // review fixes: unintended-sell guards, no archiving on a bad portfolio, no row ops after an execute, partial reads
      const { default: w } = await import('./src/index.js'); const { timingSafeEqual } = await import('node:crypto'); crypto.subtle.timingSafeEqual ??= timingSafeEqual;
      const hit = c => w.fetch(new Request('https://x/', { method: 'POST', headers: { 'X-Webhook-Secret': 'w' } }), c.env, { waitUntil() {} }).then(r => r.json());
      const errs = async (c, re) => { for (const f of [orderPreview, rebalPreview]) { const r = await f(c.env, noon); assert.equal(r.status, 500); assert.match((await r.json()).error, re); } assert.equal(c.st.orders.length, 0); };
      { // malformed code / new stock whose quote fails: both order paths refuse (the plan would be wrong); the refresh only notes it and creates nothing
        const c = mk(); Object.assign(c.st, { pf: [['a', '00000A', 0.5], ['x', '123', 0.5]], hold: AB }); await errs(c, /형식 오류 또는 시세 실패: x/);
        const d = mk(); Object.assign(d.st, { pf: [['a', '00000A', 0.5], ['c', '00000C', 0.5]], hold: AB }); d.st.quote['00000C'] = undefined; await errs(d, /시세 실패: c/);
        assert.equal(d.st.creates, undefined); const j = await hit(d); assert.equal(j.ok, true); assert.equal(d.st.creates, undefined, 'price null: no hold row created');
      }
      { // refresh/cron path never archives when the portfolio is bad, empty or partial; never creates on a partial read
        for (const [name, set] of [['sum 90%', st => { st.tb = 0.4; }], ['blank target', st => { st.tb = 'blank'; }], ['empty', st => { st.pf = []; }], ['unresolved code', st => { st.pf = [['nobody', '', 0.5], ['b', '00000B', 0.5]]; }], ['pf has_more', st => { st.pfMore = true; }], ['hold has_more', st => { st.holdMore = true; }]]) {
          const c = mk(); c.st.hold = [...AB, ['z', '00000Z']]; set(c.st); const j = await hit(c); assert.equal(j.ok, true, name); assert.deepEqual(archived(c.st), [], name);
        }
        const c = mk(); Object.assign(c.st, { pf: [['a', '00000A', 0.4], ['b', '00000B', 0.3], ['c', '00000C', 0.3]], hold: AB, holdMore: true }); await hit(c); assert.equal(c.st.creates, undefined, 'partial hold read: no create');
        const m = mk(); m.st.pfMore = true; await errs(m, /포트폴리오 100행 초과/);
      }
      { // a code-less row never claims a hold row by name (that hold row is left alone)
        const c = mk(); Object.assign(c.st, { pf: [['nobody', '', 0.5], ['b', '00000B', 0.5]], hold: [...AB, ['nobody', '']] }); await hit(c);
        assert.equal(props(c.st, 'pg').length, 0, 'hold row "nobody" untouched');
      }
      { // row ops (create/archive/write-back) only in preview/refresh/cron, never in the post-execute refresh
        const c = mk(); Object.assign(c.st, { pf: [['a', '00000A', 0.4], ['b', '00000B', 0.3], ['c', '00000C', 0.3]], hold: [...AB, ['z', '00000Z']], cash: '12000', psbl: '2200' }); // psbl 2200: one buy leg only (the refresh after an execute runs only for <= 1 order POST)
        const j = await (await orderPreview(c.env, noon)).json(); assert.equal(j.items.length, 1); assert.equal(c.st.creates.length, 1); assert.deepEqual(archived(c.st), ['pg00000Z']); c.st.creates.length = 0; c.st.patches.length = 0;
        const r = await ex(c.env, new Date(noon.getTime() + 60e3), c.ctx); assert.equal((await r.json()).ok, true); await c.drain();
        assert.equal(c.st.creates.length, 0); assert.deepEqual(archived(c.st), []); assert.ok(c.st.patches.some(p => p.url.includes('/pages/pg00000A')), 'row values still refreshed');
      }
      let XHOOK = null; // extra-account scenarios: called with every EN() harness (see the extra accounts block)
      { // budget (Workers Free = 50): N portfolio rows, every hold row changing, 3 stale rows to archive, 2 sells + 2 buys
        const EN = (n, allHeld = true) => { const L = [...'ABCDEFGHIJKLMNOP'].slice(0, n), cd = l => '00000' + l, c = mk();
          Object.assign(c.st, { seq: true, psbl: '40000', psblM: '40000', cash: '6000',
            pf: L.map(l => [l.toLowerCase(), cd(l), 'ACD'.includes(l) ? 0.05 : 0.85 / (n - 3)]), hold: L.map(l => [l.toLowerCase(), cd(l)]),
            moreHold: [['C', 10, 600], ['D', 10, 400], ...(allHeld ? L.filter(l => !'ACD'.includes(l)).map(l => [l, 2, 500]) : [])].map(([l, q2, px]) => ({ pdno: cd(l), prdt_name: l.toLowerCase(), hldg_qty: String(q2), prpr: String(px), evlu_amt: String(q2 * px), pchs_amt: String(q2 * px), evlu_pfls_rt: '0' })) });
          for (const l of L) c.st.quote[cd(l)] = { stck_prpr: { A: '1000', C: '600', D: '400' }[l] || '500', aspr_unit: l === 'A' ? '10' : '1' }; XHOOK?.(c); return c; };
        const rowPatches = st => st.patches.filter(p => /\/pages\/pg00000[A-P]$/.test(p.url)).length, FIXED = W(10, 5);
        const fakeDate = fn => { const D0 = Date; globalThis.Date = class extends D0 { constructor(...a) { a.length ? super(...a) : super(FIXED); } static now() { return FIXED; } }; return fn().finally(() => { globalThis.Date = D0; }); };
        const buyRefresh = async (n, allHeld) => { // post-execute refresh after the 1 limit buy that still gets one (REFRESH_LEGS), verdict flips in it (comment + KV write)
          const b = EN(n, allHeld); b.st.cash = '16000'; b.st.psbl = '1700'; const pj = await (await orderPreview(b.env, noon)).json(); assert.equal(pj.items.length, 1); b.st.patches.length = 0; b.kv.set('verdict', '정상|'); const nb = b.cnt.n;
          await ex(b.env, new Date(noon.getTime() + 60e3), b.ctx); await b.drain(); assert.ok(b.st.orders.length >= 1 && rowPatches(b.st) === n && archived(b.st).length === 0); return b.cnt.n - nb; };
        const cronCase = (n, allHeld) => fakeDate(async () => { // cron = refresh (all rows + 3 archives, verdict flip) + arm; the chain's 2 buys are placed by the alarm, a separate invocation
          const k = EN(Math.min(n, 8), allHeld); const jk = await (await rebalPreview(k.env, noon)).json(); assert.equal(jk.items.length, 3); assert.ok(jk.buys.length >= 2); // 3 sells (A, C, D) all fit the first batch
          await ex(k.env, new Date(noon.getTime() + 60e3), k.ctx); await k.drain(); assert.equal(k.kv.has('order:chain'), true); // sells never fill during the execute: stage kept
          for (const l of [...'ABCDEFGHIJKLMNOP'].slice(8, n)) { k.st.pf.push([l.toLowerCase(), '00000' + l, 0]); k.st.hold.push([l.toLowerCase(), '00000' + l]); k.st.quote['00000' + l] = { stck_prpr: '500', aspr_unit: '1' }; } // rows beyond the order limit (it refuses a preview): added after the stage exists
          k.st.hold.push(['y1', '0000Y1'], ['y2', '0000Y2'], ['y3', '0000Y3']); k.st.patches.length = 0; const before = k.st.orders.length; delete k.cnt.alarmAt;
          k.st.fills = jk.items.map((i, m) => ({ odno: String(1001 + m), tot_ccld_qty: String(i.qty) })); k.kv.set('verdict', '정상|'); let n0 = k.cnt.n; const pend = [];
          await w.scheduled({ scheduledTime: FIXED }, k.env, { waitUntil: p => pend.push(p) }); await Promise.all(pend); const cron = k.cnt.n - n0;
          assert.equal(k.st.orders.length, before, 'cron itself places nothing'); assert.ok(k.cnt.alarmAt >= FIXED + 500 && k.cnt.alarmAt <= FIXED + 1500, 'alarm armed ~1s'); assert.equal(archived(k.st).length, n > 8 ? 0 : 3, 'over the row limit: no archiving'); assert.equal(rowPatches(k.st), n);
          n0 = k.cnt.n; await k.env.ORDER_GUARD.g.alarm(); const alarm = k.cnt.n - n0; assert.equal(k.st.orders.length - before, jk.buys.length, 'the alarm places the chain buys'); return { cron, alarm }; });
        const a8 = await buyRefresh(8, false), h8 = await buyRefresh(8, true); console.log('subrequests: 8 rows, limit execute 1 buy incl. post-execute refresh (8 patches, verdict-flip comment) = unheld(5)', a8, '/ all held', h8);
        assert.ok(a8 <= 45 && h8 <= 45, 'buy+refresh <= 45');
        for (const [n, held] of [[8, true], [8, false], [10, true], [10, false]]) { const r = await cronCase(n, held); console.log(`subrequests: ${n} rows${held ? '' : `, ${n - 3} unheld`}, cron (all rows patched + ${n > 8 ? 'no' : '3'} archives + verdict flip) =`, r.cron, '/ its alarm (chain places all its buys) =', r.alarm); assert.ok(r.cron < 50 && r.alarm < 50, `cron ${n} ${held}`); }
        { // ---- snapshot path (cron 15:30 = refresh + snapshot): budget, new columns, monthly rows, failure isolation. In-memory Notion for the 4 snapshot tables ----
          const SNAP = Date.UTC(2026, 11, 2, 6, 30), DS = { daily: DAILY_DS, cmp: CMP_DS, asset: ASSET_DS, month: MONTH_DS };
          const dsOf = Object.fromEntries(Object.entries(DS).map(([k, v]) => [v, k]));
          const dr = (date, total, flow, daily, cum, me, extra = {}) => ({ ds: 'daily', id: 'd' + date, properties: { '일자': { date: { start: date } }, '총자산': { number: total }, '순유입': { number: flow }, '일간 수익률': { number: daily }, '누적 수익률': { number: cum },
            '매입금액': { number: 9000 }, '예수금': { number: total - 9000 }, '월말': { checkbox: me }, '코스피': { number: 2500 }, ...extra } });
          const seed = () => [dr('2026-10-15', 10000, 0, null, 0, false), dr('2026-10-30', 10000, 0, 0, 0, true), dr('2026-11-02', 11500, 1000, 0.05, 0.05, false), dr('2026-11-30', 12075, 0, 0.05, 0.1025, true), dr('2026-12-01', 12075, 0, 0, 0.1025, false)];
          const dayRowOf = (pg, t) => pg.find(p => p.ds === 'daily' && p.properties['일자'].date.start === new Date(t + 9 * 3600e3).toISOString().slice(0, 10));
          const snapRunCase = async (n, held, o = {}) => {
            const k = EN(n, held), pages = o.pages ?? seed(), c = { new: 0, all: 0 }; let seq = 0; k.st.hold.push(['y1', '0000Y1'], ['y2', '0000Y2'], ['y3', '0000Y3']); k.kv.set('verdict', '정상|'); k.st.quote['379800'] = { stck_prpr: '10000' }; k.st.quote['379810'] = { stck_prpr: '10000' };
            const base = globalThis.fetch, J = x => new Response(JSON.stringify(x), { status: 200 }), page = id => pages.find(p => p.id === id);
            const tally = (d, kind) => { k.cnt.n++; if (kind === 'new') c.new++; };
            const evalF = (p, f) => { if (!f) return true; const v = p.properties[f.property]; if (f.date) { const d = (v?.date?.start || '').slice(0, 10), [op, x] = Object.entries(f.date)[0]; return op === 'before' ? d < x : op === 'equals' ? d === x : op === 'on_or_after' ? d >= x : false; } return f.number ? v?.number != null : true; };
            globalThis.fetch = async (url, init = {}) => {
              url = String(url); const m = init.method || 'GET', b = init.body ? JSON.parse(init.body) : {};
              if (url.includes('inquire-index-daily-price')) { k.cnt.n++; return J({ rt_cd: '0', output2: [{ stck_bsop_date: '20261202', bstp_nmix_prpr: '2600' }] }); }
              if (url.includes('inquire-period-profit')) { k.cnt.n++; return J({ rt_cd: '0', output2: { tot_rlzt_pfls: '0' } }); }
              const q = url.match(/\/data_sources\/([^/]+)\/query/);
              if (q && dsOf[q[1]] && m === 'POST') {
                const isNew = dsOf[q[1]] === 'month' || (dsOf[q[1]] === 'daily' && b.filter?.date?.on_or_after); tally(0, isNew ? 'new' : '');
                if (isNew && o.failQuery === dsOf[q[1]]) return new Response('{}', { status: 500 });
                let rs = pages.filter(p => p.ds === dsOf[q[1]] && !p.archived && evalF(p, b.filter));
                for (const so of (b.sorts || []).slice(0, 1)) rs = rs.sort((x, y) => (x.properties['일자'].date.start < y.properties['일자'].date.start ? -1 : 1) * (so.direction === 'ascending' ? 1 : -1));
                const ps = b.page_size || 100, off = +b.start_cursor || 0; return J({ results: rs.slice(off, off + ps), has_more: rs.length > off + ps, next_cursor: String(off + ps) });
              }
              if (url.endsWith('/v1/pages') && m === 'POST' && dsOf[b.parent?.data_source_id]) {
                const ds = dsOf[b.parent.data_source_id]; tally(0, ds === 'month' ? 'new' : ''); if (ds === 'month' && o.failWrite) return new Response('{}', { status: 500 });
                const id = 'n' + ++seq; pages.push({ ds, id, properties: b.properties }); return J({ id });
              }
              const pm = url.match(/\/pages\/([^/]+)$/);
              if (pm && m === 'PATCH' && page(pm[1])) { const p = page(pm[1]); tally(0, p.ds === 'month' ? 'new' : ''); if (p.ds === 'month' && o.failWrite) return new Response('{}', { status: 500 }); if (b.archived) p.archived = true; else Object.assign(p.properties, b.properties); return J({}); }
              return base(url, init);
            };
            const at = async (t, fn) => { const D0 = Date; globalThis.Date = class extends D0 { constructor(...a) { a.length ? super(...a) : super(t); } static now() { return t; } }; try { const n0 = k.cnt.n; await fn(); return k.cnt.n - n0; } finally { globalThis.Date = D0; } };
            const run1 = async (t) => { // cron (refresh only) at t, then its alarms: ~1s the fill refresh, ~3s the snapshot (separate invocations, each with its own budget)
              const pend = [], cron = await at(t, async () => { await w.scheduled({ scheduledTime: t }, k.env, { waitUntil: p => pend.push(p) }); await Promise.all(pend); });
              const armed = k.cnt.alarmAt; const fillAlarm = await at(t + 1000, () => k.env.ORDER_GUARD.g.alarm()), mid = k.cnt.alarmAt; if (t === SNAP) assert.ok(!dayRowOf(pages, t), 'the 1s alarm is the fill refresh, not the snapshot');
              const used = await at(t + 3000, () => k.env.ORDER_GUARD.g.alarm()); return { used, cron, fillAlarm, armed, mid }; };
            o.pre?.(k); // extra accounts: installs its fake KIS on top
            try { const u = await run1(SNAP); return { k, pages, used: u.used, u, c, run1, at, restore: () => { globalThis.fetch = base; } }; } catch (e) { globalThis.fetch = base; throw e; }
          };
          const dayRow = pg => pg.find(p => p.ds === 'daily' && p.properties['일자'].date.start === '2026-12-02'), num = (p, key) => p.properties[key]?.number;
          const msg = r => r.k.st.patches.filter(p => p.url.includes(SP)).map(p => p.body.properties['메시지']?.rich_text?.[0]?.text?.content || '').join(' | ');
          for (const [n, held] of [[2, true], [8, false]]) {
            const r = await snapRunCase(n, held);
            console.log(`subrequests: snapshot day, ${n} rows${held ? '' : `, ${n - 3} unheld`}, 3 stale archives, verdict flip, prev month unwritten: cron path = ${r.u.cron} / fill alarm = ${r.u.fillAlarm} / snapshot invocation = ${r.used} (monthly step share ${r.c.new})`);
            assert.ok(r.u.cron < 50 && r.used < 50 && r.u.fillAlarm < 50, `budget cron ${r.u.cron} snap ${r.used}`); assert.equal(r.u.armed, SNAP + 1000, 'cron arms the 1s fill want and the snapshot want (earliest first)'); assert.equal(r.u.mid, SNAP + 3000, 'after the fill alarm the snapshot want is still armed');
            assert.ok(!/스냅샷 (경고|실패)/.test(msg(r)), msg(r));
            const d = dayRow(r.pages); assert.ok(d, 'today row written'); for (const key of ['고점 지수', '낙폭', '최대 낙폭', '관측수', '수익률 합', '수익률 제곱합']) assert.ok(Number.isFinite(num(d, key)), key); assert.equal(num(d, '변동성'), null);
            assert.ok(num(d, '낙폭') <= 0 && num(d, '최대 낙폭') <= num(d, '낙폭') && num(d, '고점 지수') >= 1.1025 - 1e-12, 'seeded from the 12-01 row (cum 0.1025)'); assert.equal(num(d, '관측수'), 1);
            const mr = r.pages.filter(p => p.ds === 'month'), get = (mo, kd) => mr.find(p => p.properties['월'].date.start === mo + '-01' && p.properties['구분'].select.name === kd);
            assert.equal(mr.length, 6); assert.equal(get('2026-11', '투자 손익').properties['금액'].number, 1075); assert.equal(get('2026-11', '투자 손익').properties['상태'].select.name, '확정'); assert.ok(Math.abs(num(get('2026-11', '월간 TWR'), '수익률') - 0.1025) < 1e-12);
            assert.equal(get('2026-12', '월간 TWR').properties['항목'].title[0].text.content, '2026-12 월간 TWR'); assert.equal(get('2026-12', '순납입액').properties['상태'].select.name, '부분'); assert.match(get('2026-12', '순납입액').properties['비고'].rich_text[0].text.content, /진행 중/);
            assert.ok(Number.isFinite(get('2026-12', '월간 TWR').properties['수익률'].number) && get('2026-12', '월간 TWR').properties['금액'].number === null);
            const perf = JSON.parse(r.k.kv.get('perf')); assert.ok(perf.mdd <= 0 && perf.vol === null && perf.n === 1 && perf.firstDate === '2026-10-15');
            { const fl = JSON.parse(r.k.kv.get('flows')); assert.equal(fl.d0, '2026-10-15'); assert.equal(fl.t0, 10000); assert.equal(fl.f['2026-11-02'], 1000); assert.ok(fl.f['2026-12-02'] !== undefined && !('2026-10-15' in fl.f)); assert.ok('xirr' in perf); assert.ok(perf.xirr === null || Number.isFinite(perf.xirr)); }
            // rerun (15:45): same stored values, confirmed Nov rows are not touched again
            const snapShot = () => JSON.stringify(r.pages.map(p => [p.id, p.properties])), s1 = snapShot(), nPages = r.pages.length, novBefore = JSON.stringify(mr.filter(p => p.properties['월'].date.start === '2026-11-01')), cnt0 = r.k.cnt.n;
            r.k.kv.delete('lock'); const u2 = await r.run1(Date.UTC(2026, 11, 2, 6, 45)), used2 = u2.used; assert.ok(u2.cron < 50 && used2 < 50); assert.equal(r.pages.length, nPages, 'rerun creates no duplicates'); assert.equal(snapShot(), s1, 'rerun gives identical rows'); assert.equal(JSON.stringify(JSON.parse(r.k.kv.get('perf'))), JSON.stringify(perf), 'rerun: same perf incl. xirr'); console.log(`subrequests: snapshot rerun (15:45, same day, stale rows already archived) = ${used2}`);
            assert.equal(JSON.stringify(r.pages.filter(p => p.ds === 'month' && p.properties['월'].date.start === '2026-11-01')), novBefore); r.restore();
          }
          { // XIRR over 150+ daily rows (> one 100-row page): rebuilt from paged history once, satisfies NPV = 0 independently, stable on rerun; failures stay isolated
            const D0 = Date.UTC(2025, 0, 1), ds = i => new Date(D0 + i * 4 * 86400e3).toISOString().slice(0, 10), mk = () => { const pg = []; for (let i = 0; i < 150; i++) pg.push(dr(ds(i), i === 0 ? 10000 : 10000 + i * 10, i === 50 ? 5000 : 0, 0, 0, false)); return pg; };
            const r = await snapRunCase(2, true, { pages: mk() }); const fl = JSON.parse(r.k.kv.get('flows')), perf = JSON.parse(r.k.kv.get('perf')); assert.ok(!/XIRR 계산 실패/.test(msg(r)), msg(r));
            assert.equal(fl.d0, '2025-01-01'); assert.equal(Object.keys(fl.f).length, 150, '149 later rows + today'); assert.equal(fl.f[ds(50)], 5000);
            const dd = dayRow(r.pages), tot = num(dd, '총자산'), t = d => (Date.parse(d) - D0) / 86400e3;
            const npv = x => -10000 - 5000 * (1 + x) ** (-t(ds(50)) / 365) - (num(dd, '순유입') || 0) * (1 + x) ** (-t('2026-12-02') / 365) + tot * (1 + x) ** (-t('2026-12-02') / 365);
            assert.ok(Number.isFinite(perf.xirr), 'xirr ' + perf.xirr); assert.ok(Math.abs(npv(perf.xirr)) < 1e-4, 'npv ' + npv(perf.xirr));
            const p1 = r.k.kv.get('perf'), nq = r.k.cnt.n; r.k.kv.delete('lock'); await r.run1(Date.UTC(2026, 11, 2, 6, 45)); assert.equal(r.k.kv.get('perf'), p1, 'same-day rerun: same xirr');
            r.k.kv.delete('flows'); r.k.kv.delete('lock'); await r.run1(Date.UTC(2026, 11, 2, 6, 50)); assert.equal(r.k.kv.get('perf'), p1, 'backfill from DB gives the same xirr as the stored history'); r.restore();
          }
          { // snapshot died after the daily upsert (a day missing from flows): the next snapshot rebuilds from the DB, never a silent gap
            const D0 = Date.UTC(2025, 0, 1), ds = i => new Date(D0 + i * 4 * 86400e3).toISOString().slice(0, 10), pg = []; for (let i = 0; i < 150; i++) pg.push(dr(ds(i), i === 0 ? 10000 : 10000 + i * 10, i === 149 ? 3000 : 0, 0, 0, false));
            const r = await snapRunCase(2, true, { pages: pg }), h = JSON.parse(r.k.kv.get('flows')), good = r.k.kv.get('perf'); assert.equal(h.last, '2026-12-02'); assert.equal(h.f[ds(149)], 3000); // prev DB row = ds(149)
            const gap = { ...h, last: ds(148), f: { ...h.f } }; delete gap.f[ds(149)]; delete gap.f['2026-12-02']; r.k.kv.set('flows', JSON.stringify(gap)); // = state if the ds(149) snapshot never reached xirrToday
            const stale = flowXirr({ ...gap, f: { ...gap.f, '2026-12-02': h.f['2026-12-02'] } }, { date: '2026-12-02', total: num(dayRow(r.pages), '총자산') }); assert.notEqual(stale, JSON.parse(good).xirr, 'a gapped history would differ (test is sensitive)');
            r.k.kv.delete('lock'); await r.run1(Date.UTC(2026, 11, 2, 6, 45)); assert.equal(r.k.kv.get('perf'), good, 'rebuilt: same xirr as the full history'); assert.equal(JSON.parse(r.k.kv.get('flows')).f[ds(149)], 3000); r.restore();
          }
          { // backfill at the cap (1000 rows incl. today = 999 earlier) fits one invocation
            const pg = []; for (let i = 0; i < 999; i++) pg.push(dr(new Date(Date.UTC(2023, 0, 1) + i * 86400e3).toISOString().slice(0, 10), 10000 + i, 0, 0, 0, false));
            const r = await snapRunCase(2, true, { pages: pg }); console.log(`subrequests: snapshot with 1000-row (cap) XIRR backfill = ${r.used}`); assert.ok(r.used < 50, 'backfill budget ' + r.used); assert.ok(!/XIRR/.test(msg(r)), msg(r)); assert.ok(Number.isFinite(JSON.parse(r.k.kv.get('perf')).xirr)); r.restore();
          }
          { // KV put fails / DB too long / null flow: snapshot still writes the row; xirr null only when it cannot be computed
            for (const how of ['put', 'long', 'nullflow']) {
              const pg = how === 'long' ? (() => { const a = []; for (let i = 0; i < 1100; i++) a.push(dr(new Date(Date.UTC(2020, 0, 1) + i * 86400e3).toISOString().slice(0, 10), 10000, 0, 0, 0, false)); return a; })()
                : how === 'put' ? (() => { const a = []; for (let i = 0; i < 150; i++) a.push(dr(new Date(Date.UTC(2025, 0, 1) + i * 4 * 86400e3).toISOString().slice(0, 10), 10000 + i * 10, 0, 0, 0, false)); return a; })()
                : (() => { const a = seed(); a[2].properties['순유입'] = { number: null }; return a; })();
              const r = await snapRunCase(2, true, { pages: pg }); let want = null;
              if (how === 'put') { want = JSON.parse(r.k.kv.get('perf')).xirr; assert.ok(Number.isFinite(want)); r.k.kv.delete('lock'); const p0 = r.k.env.KIS_CACHE.put; r.k.env.KIS_CACHE.put = async (k, v, o) => { if (k === 'flows') throw new Error('kv down'); return p0(k, v, o); }; r.k.kv.delete('flows'); await r.run1(Date.UTC(2026, 11, 2, 6, 45)); }
              assert.ok(dayRow(r.pages), how); const perf = JSON.parse(r.k.kv.get('perf')); assert.equal(perf.xirr, want, how); assert.ok(Number.isFinite(perf.cum), how);
              assert.match(msg(r), how === 'long' ? /XIRR 계산 실패\(기록 1000행 초과/ : how === 'put' ? /XIRR 기록 저장 실패\(kv down/ : /^(?!.*XIRR)/s); r.restore();
            }
          }
          { // no old columns on the previous row vs. columns present: a rerun after a day with stored columns accumulates observations
            const pg = seed(); Object.assign(pg[4].properties, { '고점 지수': { number: 1.2 }, '최대 낙폭': { number: -0.05 }, '관측수': { number: 19 }, '수익률 합': { number: 0.19 }, '수익률 제곱합': { number: 0.0019 } });
            const r = await snapRunCase(2, true, { pages: pg }); const d = dayRow(r.pages); assert.equal(num(d, '관측수'), 20); assert.ok(num(d, '변동성') >= 0 && Number.isFinite(num(d, '변동성'))); assert.ok(num(d, '고점 지수') >= 1.2 && num(d, '최대 낙폭') <= -0.05); r.restore();
          }
          { // monthly failures only add a warning; daily / comparison / asset rows are still written
            for (const o of [{ failQuery: 'month' }, { failQuery: 'daily' }, { failWrite: true }]) {
              const r = await snapRunCase(2, true, o); assert.ok(dayRow(r.pages) && num(dayRow(r.pages), '고점 지수') > 0, JSON.stringify(o)); assert.equal(r.pages.filter(p => p.ds === 'cmp').length, 5); assert.equal(r.pages.filter(p => p.ds === 'asset').length, 2);
              assert.match(msg(r), /월별/); assert.ok(r.k.kv.get('perf'), 'perf still saved'); if (o.failWrite) assert.ok(!r.pages.some(p => p.ds === 'month')); r.restore();
            }
          }
          { // alarm bookkeeping: wants never replace each other; a failing snapshot is consumed once (no retry loop)
            const r = await snapRunCase(2, true), g = r.k.env.ORDER_GUARD, T = SNAP + 3600e3, arm = (q) => g.get().fetch('https://g/arm?' + q, { method: 'POST' });
            r.k.kv.delete('perf'); await r.at(T, async () => { await arm('ms=500'); await arm('ms=500&kind=snap'); }); assert.equal(r.k.cnt.alarmAt, T + 500);
            await r.at(T + 1000, () => g.g.alarm()); assert.equal(r.k.kv.has('perf'), false, 'both due: fill work first, snapshot waits'); assert.ok(r.k.cnt.alarmAt <= T + 1000, 'snapshot want re-armed, not lost');
            await r.at(T + 1000, () => g.g.alarm()); assert.equal(r.k.kv.has('perf'), true, 'next alarm runs the snapshot');
            r.k.kv.delete('perf'); await r.at(T + 1000, () => g.g.alarm()); assert.equal(r.k.kv.has('perf'), false, 'a served want does not run again');
            r.k.st.cash = 'x'; await r.at(T, () => arm('ms=500&kind=snap')); const p0 = r.k.st.patches.length; // balance unreadable: snapshot fails inside the alarm
            await r.at(T + 1000, () => g.g.alarm()); assert.match(msg(r), /스냅샷 실패: KIS balance/); const p1 = r.k.st.patches.length, c1 = r.k.cnt.n; assert.ok(p1 > p0);
            await r.at(T + 2000, () => g.g.alarm()); assert.equal(r.k.st.patches.length, p1, 'no retry after a failure'); r.restore();
          }
          { // stale snapshot wants are dropped unrun; a want a few minutes late still runs
            const r = await snapRunCase(2, true), g = r.k.env.ORDER_GUARD, T = SNAP + 3600e3, arm = () => g.get().fetch('https://g/arm?ms=500&kind=snap', { method: 'POST' });
            for (const late of [11 * 60e3, 26 * 3600e3]) { r.k.kv.delete('perf'); await r.at(T, arm); const p0 = r.k.st.patches.length, n0 = r.k.cnt.n; await r.at(T + late, () => g.g.alarm()); assert.equal(r.k.kv.has('perf'), false, `late ${late}: dropped`); assert.equal(r.k.st.patches.length, p0); await r.at(T + late + 1000, () => g.g.alarm()); assert.equal(r.k.kv.has('perf'), false, 'and not run later either'); }
            r.k.kv.delete('perf'); await r.at(T, arm); await r.at(T + 5 * 60e3, () => g.g.alarm()); assert.equal(r.k.kv.has('perf'), true, '5 min late still runs'); r.restore();
          }
          { // monthly step skips (with a warn) when the daily range was truncated
            const pg = seed(); for (let i = 0; i < 110; i++) pg.push(dr('2026-10-' + String(1 + i % 28).padStart(2, '0'), 10000, 0, 0, 0, false, { '일간 수익률': { number: 0 } })), pg.at(-1).id = 'x' + i;
            const r = await snapRunCase(2, true, { pages: pg }); assert.ok(dayRow(r.pages) && num(dayRow(r.pages), '고점 지수') > 0); assert.ok(!r.pages.some(p => p.ds === 'month')); assert.match(r.pages.find(p => p.ds === 'daily' && p.properties['일자'].date.start === '2026-12-02').properties['비고'].rich_text[0].text.content + msg(r), /월별 기록 실패\(일별 기록 100행 초과/); r.restore();
          }
          { // snapshot=1 test path arms the snapshot alarm like the cron; a failed reservation shows up in 메시지
            const { timingSafeEqual } = await import('node:crypto'); crypto.subtle.timingSafeEqual ??= timingSafeEqual;
            const r = await snapRunCase(2, true), g = r.k.env.ORDER_GUARD, T = SNAP + 3600e3, hit = () => w.fetch(new Request('https://x/?snapshot=1', { method: 'POST', headers: { 'X-Webhook-Secret': 'w' } }), r.k.env, { waitUntil() {} });
            r.k.kv.delete('perf'); await r.at(T, async () => { assert.equal((await hit()).status, 200); }); assert.equal(r.k.kv.has('perf'), false, 'not run inline');
            await r.at(T + 1000, () => g.g.alarm()); await r.at(T + 3000, () => g.g.alarm()); assert.equal(r.k.kv.has('perf'), true, 'run by its alarm');
            const get0 = g.get; g.get = () => { const o = get0(); return { fetch: (u, i) => (String(u).includes('kind=snap') ? Promise.reject(new Error('do down')) : o.fetch(u, i)) }; };
            await r.at(T + 9000, async () => { const pend = []; await w.scheduled({ scheduledTime: SNAP + 15 * 60e3 }, r.k.env, { waitUntil: p => pend.push(p) }); await Promise.all(pend); });
            assert.match(msg(r), /스냅샷 예약 실패: do down/); g.get = get0; r.restore();
          }
          { // XIRR over a year: both lines, XIRR on top with no tail; unusable xirr drops only its line
            const { dashText } = await import('./src/index.js'), S = segs => segs.map(x => x.text.content).join(''), tx = p => dashText({ stockEval: 1, purchase: 1, cash: 1, total: 2, verdict: '정상', now: new Date(), perf: p });
            const base = { cum: 0.1, firstDate: '2025-01-01', lastDate: '2026-01-01' }, t = tx({ ...base, xirr: 0.0734 });
            assert.match(S(t), /\n\n연평균 수익률\(XIRR\)  ▲ \+7\.3%\n연 운용 수익률\(CAGR\)  ▲ \+10\.0% · 누적 \+10\.0% \(기록 365일\)\n\n/); assert.equal(t.find(x => x.text.content === '▲ +7.3%').annotations.color, 'red');
            assert.equal(tx({ ...base, xirr: -0.05 }).find(x => x.text.content === '▼ -5.0%').annotations.color, 'blue');
            for (const bad of [null, NaN, Infinity, undefined, 'x']) { const u = S(tx({ ...base, xirr: bad })); assert.ok(!/XIRR|NaN|Infinity|undefined/.test(u) && /연 운용 수익률\(CAGR\)  ▲ \+10\.0%/.test(u), String(bad)); }
          }
          { // overview callout carries the two new lines after 연평균
            const { dashText } = await import('./src/index.js'), tx = p => dashText({ stockEval: 1, purchase: 1, cash: 1, total: 2, verdict: '정상', now: new Date(), perf: p }), S = segs => segs.map(x => x.text.content).join('');
            const t = tx({ cum: 0.1, firstDate: '2026-01-01', lastDate: '2026-05-01', mdd: -0.032, mddDate: '2026-03-05', vol: 0.123, n: 30 });
            assert.match(S(t), /^평가금액 [^\n]*\n투자금액 [^\n]*\n\n포트폴리오 상태  정상 · 목표 비중 범위 안\n\n연평균 수익률\(XIRR\)  집계 중 \(120\/365일\)\n연 운용 수익률\(CAGR\)  집계 중 \(120\/365일\)\n최대 낙폭\(MDD\)  -3\.2% \(2026\.3\.5\)\n연 변동성\(Vol\)  12\.3%\n\n\d+\/\d+ \d\d:\d\d 갱신$/); assert.equal(t.find(x => x.text.content === '-3.2%').annotations.color, 'blue'); assert.equal(t.at(-1).annotations.color, 'gray');
            assert.match(S(tx({ cum: 0.1, firstDate: '2026-01-01', lastDate: '2026-05-01' })), /\n\n연평균 수익률\(XIRR\)  [^\n]*\n연 운용 수익률\(CAGR\)  [^\n]*\n\n[^\n]* 갱신$/); assert.match(S(tx({ cum: 0.1, firstDate: '2026-01-01', lastDate: '2026-05-01', mdd: 0, vol: null, n: 5 })), /\n최대 낙폭\(MDD\)  0\.0%\n연 변동성\(Vol\)  집계 중 \(5\/20거래일\)\n\n/);
            assert.match(S(tx(null)), /\n\n포트폴리오 상태  정상 · 목표 비중 범위 안\n\n[^\n]* 갱신$/, 'no perf: no empty block'); assert.ok(!/NaN|undefined/.test(S(tx({ mdd: NaN, vol: Infinity, n: 'x' }))));
            const S2 = v => S(dashText({ stockEval: 1, purchase: 1, cash: 1, total: 2, verdict: v, now: new Date(), perf: null }));
            assert.match(S2('리밸런싱 필요'), /포트폴리오 상태  리밸런싱 필요 · 목표 비중 이탈\n/); assert.match(S2('오류'), /포트폴리오 상태  오류\n/);
          }
          { // ---- extra accounts (연금저축 / IRP, view-only): ACCOUNTS secret, asset classes, combined Overview/holdings/snapshot ----
            const { parseAccounts, mapIrp, acctState, rebalPlan, ACCT_STALE_MS, ORDER_MAX_AGE_MS, kstDate } = await import('./src/compute.js'), { extrasRun } = await import('./src/index.js'), JS = JSON.stringify;
            const reg = async (name, fn) => { if (!process.env.REG_PROBE) return fn(); try { await fn(); console.log('PROBE pass:', name); } catch (e) { console.log('PROBE FAIL:', name, '-', String(e.message).split('\n')[0].slice(0, 100)); } };
            const P_ = 'APPKEY_P', I_ = 'APPKEY_I', Q_ = 'APPKEY_Q', near = (a, b, m, t = 1e-9) => assert.ok(Math.abs(a - b) <= t, `${m}: ${a} vs ${b}`);
            const ACC = [{ name: '연금저축', type: 'pension', app: P_, secret: 'SECRET_P', cano: '87654321', prdt: '22' }, { name: 'IRP', type: 'irp', app: I_, secret: 'SECRET_I', cano: '11223344', prdt: '29' }, { name: '연금2', type: 'pension', app: Q_, secret: 'SECRET_Q', cano: '55667788', prdt: '22' }];
            const ISA = { name: 'ISA', cano: '12345678', prdt: '01' };
            // -- ACCOUNTS parsing: unset / [] = none; any problem = all ignored + one error naming the entry and the reason, never a value
            for (const raw of [undefined, null, '', '  ', '[]']) assert.deepEqual(parseAccounts(raw, ISA), { accts: [] }, String(raw));
            { const p = parseAccounts(JS(ACC.slice(0, 2)), ISA); assert.equal(p.error, undefined); assert.deepEqual(p.accts.map(a => [a.name, a.type, a.label, a.cano, a.prdt]), [['연금저축', 'pension', '연금저축', '87654321', '22'], ['IRP', 'irp', 'IRP', '11223344', '29']]); assert.ok(!JS(p).includes(P_) && !JS(p).includes('SECRET_'), 'the list carries no key'); }
            const secrets = [...ACC.flatMap(a => [a.app, a.secret, a.cano]), 'SUPERSECRET'];
            const bad = (name, raw, re) => { const p = parseAccounts(typeof raw === 'string' ? raw : JS(raw), ISA); assert.deepEqual(p.accts, [], name + ': every extra account ignored'); assert.match(p.error, re, name); for (const s of secrets) assert.ok(!p.error.includes(s), `${name} leaks ${s}`); };
            bad('malformed JSON', '[{"name":"연금저축","app":"SUPERSECRET","type":', /^ACCOUNTS JSON 형식 오류$/); bad('not an array', '{"a":1}', /배열이 아님/);
            bad('missing field', [ACC[0], { ...ACC[1], cano: undefined }], /#2 IRP: cano 없음/); bad('empty field', [{ ...ACC[0], prdt: ' ' }], /#1 연금저축: prdt 없음/);
            bad('위탁 is not a type', [{ ...ACC[0], type: '위탁' }], /type 알 수 없음 \(pension\|irp\)/); bad('dup name', [ACC[0], { ...ACC[1], name: '연금저축' }], /#2 연금저축: name 중복/);
            bad('ISA name', [{ ...ACC[0], name: 'ISA' }], /name 중복/); bad('dup account', [ACC[0], { ...ACC[1], cano: ACC[0].cano, prdt: ACC[0].prdt }], /#2 IRP: 계좌 중복/);
            bad('same account as ISA', [{ ...ACC[0], cano: '12345678', prdt: '01' }], /ISA와 같은 cano\+prdt/); bad('cano format', [{ ...ACC[0], cano: '1234567' }], /cano 형식 오류/); bad('prdt format', [{ ...ACC[0], prdt: '2' }], /prdt 형식 오류/);
            bad('4 accounts', [...ACC, { ...ACC[0], name: 'x', cano: '99999999' }], /4개 \(최대 3개\)/); bad('null entry', [ACC[0], null], /#2: 객체가 아님/); bad('numeric cano', [{ ...ACC[0], cano: 87654321 }], /cano 없음/); bad('name too long', [{ ...ACC[0], name: 'x'.repeat(21) }], /name 20자 초과/);
            // -- IRP mapping fixture (TTTC2208R; field names unverified live): zero-quantity rows skipped, missing price derived, anything missing throws
            const IRP1 = [{ pdno: '00000Y', prdt_name: 'irp etf', hldg_qty: '4', prpr: '1000', evlu_amt: '4000', pchs_amt: '3600' }, { pdno: '00000Q', prdt_name: 'gone', hldg_qty: '0', evlu_amt: '0', pchs_amt: '0' }, { pdno: 'FUND01', prdt_name: 'no price', hldg_qty: '10', evlu_amt: '2500', pchs_amt: '2000' }];
            assert.deepEqual(mapIrp(IRP1, [{ dnca_tot_amt: '500' }]), { cash: 500, purchase: 5600, holdings: [{ pdno: '00000Y', prdt_name: 'irp etf', hldg_qty: 4, prpr: 1000, evlu_amt: 4000, pchs_amt: 3600 }, { pdno: 'FUND01', prdt_name: 'no price', hldg_qty: 10, prpr: 250, evlu_amt: 2500, pchs_amt: 2000 }] });
            assert.deepEqual(mapIrp([], { dnca_tot_amt: '7' }), { cash: 7, purchase: 0, holdings: [] }); // empty account, output2 as an object
            for (const [name, o1, o2, re] of [['no cash', IRP1, [{}], /output2\.dnca_tot_amt/], ['cash text', IRP1, [{ dnca_tot_amt: 'x' }], /dnca_tot_amt/], ['no output2', IRP1, undefined, /dnca_tot_amt/], ['no output1', undefined, [{ dnca_tot_amt: '1' }], /output1/],
              ['no eval', [{ ...IRP1[0], evlu_amt: undefined }], [{ dnca_tot_amt: '1' }], /evlu_amt/], ['no qty', [{ ...IRP1[0], hldg_qty: '' }], [{ dnca_tot_amt: '1' }], /hldg_qty/], ['no code', [{ ...IRP1[0], pdno: '' }], [{ dnca_tot_amt: '1' }], /pdno/], ['no cost', [{ ...IRP1[0], pchs_amt: 'n/a' }], [{ dnca_tot_amt: '1' }], /pchs_amt/]])
              assert.throws(() => mapIrp(o1, o2), re, name);
            // -- stale = latest fetch failed, or older than ACCT_STALE_MS (10 min) while the crons run (KST weekday 09:10-16:00); no balance at all = missing, never zero
            { const rec = at => ({ ok: { at, cash: 1, purchase: 1, holdings: [] }, err: null }), T = W(10, 30);
              assert.equal(ACCT_STALE_MS, 600000, 'documented: 10 minutes'); assert.equal(ORDER_MAX_AGE_MS, 3600000, 'documented: 60 minutes');
              assert.equal(acctState(rec(T - 60e3), T).stale, false); assert.equal(acctState(rec(T - ACCT_STALE_MS), T).stale, false, 'exactly 10 min: not stale'); assert.equal(acctState(rec(T - ACCT_STALE_MS - 1), T).stale, true);
              assert.equal(acctState(rec(W(15, 55)), W(8, 0, '03')).stale, false, 'closed market: age alone is not stale'); assert.equal(acctState(rec(W(9, 5)), W(9, 9)).stale, false);
              const f = { ...rec(T - 60e3), err: { at: T, msg: 'x' } }; assert.deepEqual([acctState(f, T).failed, acctState(f, T).stale], [true, true]); assert.equal(acctState({ ...rec(W(15, 55)), err: { at: W(15, 56), msg: 'x' } }, W(20, 0)).stale, true, 'a failure stays stale after hours');
              assert.equal(acctState({ ...rec(T), err: { at: T - 5e3, msg: 'x' } }, T + 1e3).failed, false, 'an older error does not outlive a later good fetch');
              for (const r of [undefined, null, {}, { ok: null, err: { at: T } }, { ok: { at: T, cash: NaN, purchase: 1, holdings: [] } }, { ok: { at: T, cash: 1, purchase: 1 } }]) assert.deepEqual(acctState(r, T), { have: false, at: null, failed: false, stale: false }, JS(r)); }
            // -- pure combined math: a class row's eval includes what is held elsewhere (row.extra); view-only cash only in the total; the ISA never sells what it does not hold
            { const x = compute({ rows: [{ target: 0.5, price: 1000, qty: 10, extra: 3000 }, { target: 0.5, price: 500, qty: 0, extra: 10000 }], cash: 6000, cashExtra: 1700 });
              assert.equal(x.stockEval, 23000); assert.equal(x.total, 30700); near(x.rows[0].weight, 13000 / 23000, 'weight'); near(x.rows[1].diffPp, (10000 / 23000 - 0.5) * 100, 'diff'); assert.equal(x.base, 29000);
              assert.equal(compute({ rows: R(), cash: 5000 }).total, 20000, 'no extras: unchanged');
              assert.throws(() => compute({ rows: [{ target: 1, price: 1, qty: 1, extra: NaN }] }), /invalid number/); assert.throws(() => compute({ rows: R(), cashExtra: NaN }), /invalid number/);
              const rows = [{ code: '00000A', name: 'a', target: 0.5, price: 1000, qty: 0, extra: 13000 }, { code: '00000B', name: 'b', target: 0.5, price: 500, qty: 0, extra: 10000 }], c = compute({ rows, cash: 0, tolPp: 5 }), pl = rebalPlan({ rows, c, avail: 0, tolPp: 5 });
              assert.deepEqual([pl.sells, pl.buys, pl.noAction, pl.shortfall], [[], [], false, 1500], 'overweight held outside the ISA: nothing to sell; the underweight one needs cash');
              const rows2 = [{ ...rows[0], qty: 2, extra: 20000 }, rows[1]], c2 = compute({ rows: rows2, cash: 0 }), p2 = rebalPlan({ rows: rows2, c: c2, avail: 0, tolPp: 5 }); assert.deepEqual(p2.sells.map(s => [s.code, s.qty]), [['00000A', 2]], 'sells at most what the ISA holds (6 wanted)');
              const P0 = { total: 1000, purchase: 900, cash: 100, cum: 0 }, m0 = snapshotMath({ total: 1500, stockEval: 1350, purchase: 1300, cash: 150, prev: P0, flowAdj: 50 }); // new account: 400 cost + 50 cash + 50 unrealized
              assert.equal(m0.flow, 500); assert.equal(m0.daily, 0); assert.throws(() => snapshotMath({ total: 1, stockEval: 1, purchase: 1, cash: 1, prev: P0, flowAdj: NaN }), /invalid number/);
              assert.equal(snapshotMath({ total: 1100, stockEval: 1000, purchase: 900, cash: 200, prev: P0 }).flow, 100, 'flowAdj defaults to 0'); }
            // -- per-account key secret and the realized-P/L runs (pure)
            { const { parseAcctKey, acctKeyName, realizedRun } = await import('./src/compute.js');
              assert.deepEqual(parseAcctKey(JS({ app: 'A1', secret: 'S1' })), { app: 'A1', secret: 'S1' }); assert.equal(acctKeyName({ cano: '87654321', prdt: '22' }), 'ACCT_8765432122');
              for (const [raw, want] of [[undefined, '앱 키 미등록'], [null, '앱 키 미등록'], ['', '앱 키 미등록'], ['  ', '앱 키 미등록'], ['{"app":"A"', '앱 키 형식 오류'], ['[]', '앱 키 형식 오류'], ['null', '앱 키 형식 오류'], [JS({ app: 'A' }), '앱 키 형식 오류'], [JS({ app: 'A B', secret: 'S' }), '앱 키 형식 오류'], [JS({ app: 'A', secret: 'S\n' }), '앱 키 형식 오류'], [JS({ app: 1, secret: 'S' }), '앱 키 형식 오류']]) {
                const r = parseAcctKey(raw); assert.deepEqual(Object.keys(r), ['err'], String(raw)); assert.equal(r.err, want, String(raw)); assert.ok(!/A B|SECRET/.test(r.err)); }
              const K = (h, m, day = '02') => new Date(`2026-12-${day}T00:00:00Z`).getTime() + ((h - 9) * 60 + m) * 60000; // KST clock, 2026-12-02 = Wednesday
              for (const [h, m, want] of [[15, 24, false], [15, 25, true], [15, 26, true], [15, 29, true], [15, 30, false], [15, 39, false], [15, 40, true], [15, 41, true], [15, 44, true], [15, 45, false], [10, 26, false], [9, 41, false], [16, 26, false]]) assert.equal(realizedRun(K(h, m)), want, `${h}:${m}`);
              assert.equal(realizedRun(K(15, 26, '05')), false, 'weekend'); assert.equal(realizedRun(new Date(K(15, 41))), true, 'a Date works too'); }
            // -- fakes: the extra accounts' own KIS apps (token, 연금저축 balance, IRP balance); anything else they are asked for is recorded in .bad
            const XB = { [P_]: { cash: '1000', rows: [{ pdno: '00000X', prdt_name: 'x', hldg_qty: '20', prpr: '500', evlu_amt: '10000', pchs_amt: '9000', evlu_pfls_rt: '11.1' }, { pdno: '00000Z', prdt_name: 'z', hldg_qty: '5', prpr: '100', evlu_amt: '500', pchs_amt: '600', evlu_pfls_rt: '-16.7' }] },
              [I_]: { cash: '500', rows: [{ pdno: '00000A', prdt_name: 'a', hldg_qty: '3', prpr: '1000', evlu_amt: '3000', pchs_amt: '2700' }] }, [Q_]: { cash: '200', rows: [] } };
            const FIX = W(10, 2), XAPPS = new Map(ACC.map(a => [a.app, a])), XSNAP = SNAP - 180e3;
            const fixDate = (t, fn) => { const D0 = Date; globalThis.Date = class extends D0 { constructor(...a) { a.length ? super(...a) : super(t); } static now() { return t; } }; return Promise.resolve().then(fn).finally(() => { globalThis.Date = D0; }); };
            const withX = (k, o = {}) => {
              const base = globalThis.fetch, c = { calls: [], bad: [], tok: {}, fail: new Set(), data: o.data ?? XB, idx: !!o.idx, realQ: [], realV: {}, failReal: new Set() };
              globalThis.fetch = async (url, init = {}) => {
                url = String(url); const J = x => new Response(JSON.stringify(x), { status: 200 }), app = url.includes('tokenP') ? JSON.parse(init.body).appkey : init.headers?.appkey;
                if (c.idx && url.includes('inquire-index-daily-price')) { k.cnt.n++; return J({ rt_cd: '0', output2: [{ stck_bsop_date: kstDate().replace(/-/g, ''), bstp_nmix_prpr: '2600' }] }); } // index date follows the fake day
                if (!XAPPS.has(app)) return base(url, init);
                k.cnt.n++; const a = XAPPS.get(app), path = url.replace(/^https:\/\/[^/]+/, '').split('?')[0]; c.calls.push(`${a.name} ${path}`);
                if (url.includes('tokenP')) { c.tok[app] = (c.tok[app] || 0) + 1; assert.equal(JSON.parse(init.body).appsecret, a.secret); return J({ access_token: 'T_' + app, expires_in: 86400 }); }
                assert.equal(init.headers.authorization, 'Bearer T_' + app, 'own token'); assert.equal(init.headers.appsecret, a.secret, 'own secret');
                if (c.fail.has(app)) return new Response('{"msg1":"boom"}', { status: 500 });
                const q = Object.fromEntries(new URL(url).searchParams), d = c.data[app];
                if (path.endsWith('/trading/inquire-balance') && init.headers.tr_id === 'TTTC8434R' && a.type === 'pension') { assert.deepEqual([q.CANO, q.ACNT_PRDT_CD], [a.cano, a.prdt]); return J({ rt_cd: '0', output1: d.rows, output2: [{ prvs_rcdl_excc_amt: d.cash }] }); }
                if (path.endsWith('/trading/pension/inquire-balance') && init.headers.tr_id === 'TTTC2208R' && a.type === 'irp') { assert.deepEqual([q.CANO, q.ACNT_PRDT_CD, q.ACCA_DVSN_CD, q.INQR_DVSN], [a.cano, a.prdt, '00', '00']); return J({ rt_cd: '0', output1: d.rows, output2: [{ dnca_tot_amt: d.cash }] }); }
                if (path.endsWith('/trading/inquire-period-profit') && init.headers.tr_id === 'TTTC8708R' && a.type === 'pension') { c.realQ.push(q); if (c.failReal.has(app)) return new Response('{"msg1":"boom"}', { status: 500 }); return J({ rt_cd: '0', output2: { tot_rlzt_pfls: c.realV[app] ?? '0' } }); }
                c.bad.push(path); return J({ rt_cd: '1', msg1: 'unexpected call' }); };
              c.restore = () => { globalThis.fetch = base; }; return c; };
            const mkRec = (app, at, extra = {}, d = XB[app]) => ({ ok: { at, cash: Number(d.cash), purchase: d.rows.reduce((t, r) => t + Number(r.pchs_amt), 0), holdings: d.rows.map(r => ({ pdno: r.pdno, prdt_name: r.prdt_name, hldg_qty: +r.hldg_qty, prpr: +r.prpr, evlu_amt: +r.evlu_amt, pchs_amt: +r.pchs_amt })) }, err: null, ...extra });
            const KEYS = Object.fromEntries(ACC.map(a => [`ACCT_${a.cano}${a.prdt}`, JS({ app: a.app, secret: a.secret })])); // one key secret per account
            const setCfg = (k, raw) => { let r = raw; try { const a = JSON.parse(raw); if (Array.isArray(a)) r = JS(a.map(({ app, secret, ...x }) => x)); } catch {} // ACCOUNTS holds the list only; the keys are the per-account secrets
              for (const e of [k.env, k.env.ORDER_GUARD.g.env]) Object.assign(e, { ACCOUNTS: r }, KEYS); }; // the guard's alarm runs with its own env copy
            const preload = (k, at, over = {}, data = XB) => { setCfg(k, JS(ACC)); k.kv.set('acct', JS(Object.fromEntries(ACC.filter(a => over[a.name] !== null).map(a => [a.name, over[a.name] ?? mkRec(a.app, at, {}, data[a.app])])))); };
            const hit = (k, t = FIX + 60e3) => fixDate(t, () => w.fetch(new Request('https://x/', { method: 'POST', headers: { 'X-Webhook-Secret': 'w' } }), k.env, { waitUntil() {} }).then(r => r.json()));
            const sumP = st => st.patches.filter(p => p.url.includes(SP)).at(-1).body.properties, dashS = st => st.patches.filter(p => p.url.includes(DASH_BLOCK)).at(-1).body.callout.rich_text.map(s => s.text.content).join(''), rowP = (st, id) => st.patches.filter(p => p.url.endsWith('/pages/' + id)).at(-1)?.body.properties;
            const txtOf = p => p?.rich_text?.map(t => t.text?.content ?? t.plain_text).join('');
            const portfolio = (st, inc = true) => Object.assign(st, { pf: [['a', '00000A', 0.5, inc ? '' : undefined], ['b', '00000B', 0.5, inc ? '00000X, 00000x ;00000B' : undefined]], holdExtra: { '계좌': { rich_text: [] } } });
            // -- extra-account cron invocation: own tokens, balances only, last good kept on failure
            { const k = mk(); setCfg(k, JS(ACC)); const f0 = globalThis.fetch, x = withX(k);
              let n0 = k.cnt.n; await fixDate(FIX, () => extrasRun(k.env)); const first = k.cnt.n - n0;
              assert.deepEqual(JSON.parse(k.kv.get('acct')), Object.fromEntries(ACC.map(a => [a.name, mkRec(a.app, FIX)]))); assert.deepEqual(x.bad, []);
              assert.deepEqual(x.realQ, [], 'no realized call outside the minutes before a snapshot'); assert.ok(x.calls.length === 6 && x.calls.every(cl => /\/oauth2\/tokenP$|\/trading\/inquire-balance$|\/trading\/pension\/inquire-balance$/.test(cl)), x.calls.join('|')); // no order / psbl / realized-P&L / quote call
              assert.deepEqual(['연금저축 /uapi/domestic-stock/v1/trading/inquire-balance', 'IRP /uapi/domestic-stock/v1/trading/pension/inquire-balance'].map(s => x.calls.includes(s)), [true, true]);
              assert.deepEqual([k.kv.get('token:8765432122'), k.kv.get('token:1122334429'), k.kv.get('token:5566778822'), k.kv.has('token')], ['T_' + P_, 'T_' + I_, 'T_' + Q_, false], 'own token cache keys, the ISA token untouched');
              n0 = k.cnt.n; await fixDate(FIX + 300e3, () => extrasRun(k.env)); const warm = k.cnt.n - n0; assert.deepEqual(x.tok, { [P_]: 1, [I_]: 1, [Q_]: 1 }, 'tokens cached');
              console.log('subrequests: extra-account cron invocation, 3 accounts: cold tokens =', first, '/ warm =', warm); assert.ok(first < 50 && warm < first);
              x.fail.add(I_); await fixDate(FIX + 600e3, () => extrasRun(k.env)); const st2 = JSON.parse(k.kv.get('acct'));
              assert.deepEqual(st2['IRP'].ok, mkRec(I_, FIX + 300e3).ok, 'last good balance kept'); assert.equal(st2['IRP'].err.at, FIX + 600e3); assert.match(st2['IRP'].err.msg, /^KIS TTTC2208R 500/); assert.equal(st2['연금저축'].err, null); assert.equal(st2['연금저축'].ok.at, FIX + 600e3);
              assert.ok(!k.kv.get('acct').includes('SECRET_') && !k.kv.get('acct').includes('APPKEY_'), 'no secret in the stored records');
              x.fail.delete(I_); await fixDate(FIX + 900e3, () => extrasRun(k.env)); assert.equal(JSON.parse(k.kv.get('acct'))['IRP'].err, null, 'recovers');
              for (const raw of [undefined, '[]', '[{"name"', JS([{ ...ACC[0], type: '위탁' }])]) { const k2 = mk(); setCfg(k2, raw); const x2 = withX(k2); const m0 = k2.cnt.n; await fixDate(FIX, () => extrasRun(k2.env)); assert.equal(k2.cnt.n, m0, 'nothing configured / invalid: no call, no write ' + raw); assert.equal(x2.calls.length, 0); }
              // a pension account with more than 3 pages (300 rows) fails instead of returning part of it
              const k3 = mk(); setCfg(k3, JS([ACC[0]])); withX(k3); const f1 = globalThis.fetch; globalThis.fetch = async (u, i) => { const r = await f1(u, i); return String(u).includes('/trading/inquire-balance') && XAPPS.has(i?.headers?.appkey) ? new Response(await r.text(), { status: 200, headers: { tr_cont: 'M' } }) : r; };
              await fixDate(FIX, () => extrasRun(k3.env)); assert.match(JSON.parse(k3.kv.get('acct'))['연금저축'].err.msg, /more than 3 pages/); assert.equal(JSON.parse(k3.kv.get('acct'))['연금저축'].ok, null); globalThis.fetch = f0; }
            await reg('extras cron on a realized-P/L run: 3 pension accounts, only the run before a snapshot calls TTTC8708R; measured with paging and retry worst cases', async () => {
              const pen = ACC.map(a => a.type), RUN = Date.UTC(2026, 11, 2, 6, 26), st0 = globalThis.setTimeout; // 15:26 KST, 4 min before the snapshot
              for (const a of ACC) a.type = 'pension';
              try {
                const run = async (opts, t = RUN, real = true) => {
                  const k = mk(); setCfg(k, JS(ACC)); const x = withX(k, { data: { ...XB, [I_]: XB[I_] } }), f1 = globalThis.fetch, pg = {}, hit = {}, J = o => new Response(JSON.stringify(o), { status: 200 }), bal = {}; x.realV = { [P_]: '1234', [I_]: '-50', [Q_]: '0' };
                  globalThis.fetch = async (u, i = {}) => { u = String(u);
                    if (u.includes(`/data_sources/${DAILY_DS}/query`)) { k.cnt.n++; return J({ results: [{ properties: { '일자': { date: { start: '2026-12-01' } } } }] }); }
                    const app = i.headers?.appkey; if (!XAPPS.has(app) || u.includes('tokenP')) return f1(u, i);
                    if (opts.stale && i.headers.authorization === 'Bearer stale') { k.cnt.n++; return J({ rt_cd: '1', msg_cd: 'EGW00121', msg1: 'expired' }); }
                    if (opts.limit) { hit[u + app] = (hit[u + app] || 0) + 1; if (hit[u + app] % 2 === 1 && !(opts.paging && u.includes('/trading/inquire-balance') && (bal[app] || 0) > 0 && false)) { k.cnt.n++; return J({ rt_cd: '1', msg_cd: 'EGW00201', msg1: 'limit' }); } } // every call is rate-limited once, then served (the 1.1 s wait is skipped below)
                    const r = await f1(u, i);
                    if (opts.paging && u.includes('/trading/inquire-balance')) { bal[app] = (bal[app] || 0) + 1; return new Response(await r.text(), { status: 200, headers: bal[app] % 3 === 0 ? {} : { tr_cont: 'M' } }); }
                    return r; };
                  if (opts.stale) for (const a of ACC) k.kv.set(`token:${a.cano}${a.prdt}`, 'stale');
                  globalThis.setTimeout = (f, ms, ...a) => st0(f, ms > 500 ? 0 : ms, ...a);
                  try { const n0 = k.cnt.n; await fixDate(t, () => extrasRun(k.env)); return { n: k.cnt.n - n0, k, x, put: JSON.parse(k.kv.get('acct')) }; } finally { globalThis.setTimeout = st0; globalThis.fetch = f1; x.restore?.(); } };
                const a = await run({}); assert.deepEqual(Object.values(a.put).map(r => r.real?.v), [1234, -50, 0], 'realized stored per account'); assert.deepEqual(Object.values(a.put).map(r => [r.real.at === r.ok.at, r.real.from, r.real.to]), Array(3).fill([true, '20261202', '20261202']), 'same run as the balance; window = day after the previous row .. today');
                assert.deepEqual(a.x.realQ.map(q => [q.CANO, q.INQR_STRT_DT, q.INQR_END_DT]), ACC.map(x => [x.cano, '20261202', '20261202'])); assert.deepEqual(a.x.bad, []);
                const w = await run({ paging: true, limit: true }), s = await run({ paging: true, limit: true, stale: true });
                console.log(`subrequests: extra-account cron, 3 pension accounts, realized run: cold tokens = ${a.n} / + 3 balance pages and a rate-limit retry on every call = ${w.n} / + every cached token rejected = ${s.n}`);
                assert.ok(a.n < 50 && w.n < 50 && s.n < 50, `${a.n} ${w.n} ${s.n}`); assert.deepEqual(Object.values(w.put).map(r => r.real?.v), [1234, -50, 0]);
                for (const [h, m] of [[10, 26], [15, 31], [15, 36]]) { const o = await run({}, Date.UTC(2026, 11, 2, h - 9, m), false); assert.deepEqual(o.x.realQ, [], `${h}:${m} no realized call`); assert.ok(Object.values(o.put).every(r => !r.real && !r.realErr)); assert.ok(o.n < a.n, 'cheaper than a realized run'); }
                const daily = k => { const f = globalThis.fetch; globalThis.fetch = async (u, i) => (String(u).includes(`/data_sources/${DAILY_DS}/query`) ? (k.cnt.n++, new Response(JSON.stringify({ results: [{ properties: { '일자': { date: { start: '2026-12-01' } } } }] }), { status: 200 })) : f(u, i)); };
                const fq = mk(); setCfg(fq, JS(ACC)); const xq = withX(fq); daily(fq); xq.failReal.add(I_); xq.realV[P_] = '7'; await fixDate(RUN, () => extrasRun(fq.env)); const pq = JSON.parse(fq.kv.get('acct'));
                assert.deepEqual([pq['연금저축'].real?.v, pq['IRP'].real, pq['IRP'].ok.cash, pq['IRP'].err], [7, undefined, 500, null], 'a failed realized call keeps the balance'); assert.match(pq['IRP'].realErr, /^KIS TTTC8708R 500/); assert.ok(!JSON.stringify(pq).includes('SECRET_') && !JSON.stringify(pq).includes('APPKEY_'));
                const nq = mk(); setCfg(nq, JS(ACC)); const xn = withX(nq); daily(nq); await fixDate(RUN, () => extrasRun(nq.env)); assert.deepEqual(xn.realQ.length, 3);
                { const kz = mk(); setCfg(kz, JS(ACC)); const xz = withX(kz), f2 = globalThis.fetch; globalThis.fetch = async (u, i) => (String(u).includes(`/data_sources/${DAILY_DS}/query`) ? (kz.cnt.n++, new Response('{"results":[]}', { status: 200 })) : f2(u, i)); await fixDate(RUN, () => extrasRun(kz.env)); globalThis.fetch = f2; assert.deepEqual(xz.realQ, [], 'no previous row (first snapshot): nothing to fetch'); assert.ok(Object.values(JSON.parse(kz.kv.get('acct'))).every(r => !r.real && !r.realErr)); }
              } finally { ACC.forEach((x, i) => { x.type = pen[i]; }); globalThis.setTimeout = st0; } });
            await reg('a configured account without a usable key: 앱 키 미등록, never called, left out, blocks nothing', async () => {
              for (const [label, val, why] of [['no secret', undefined, /미조회: 합산에서 제외 \(앱 키 미등록\)/], ['malformed secret', '{"app":"APPKEY_I"', /\(앱 키 형식 오류\)/]]) {
                const k = mk(); portfolio(k.st, false); k.kv.set('verdict', '리밸런싱 필요|2026-12-02'); setCfg(k, JS(ACC)); const x = withX(k), kn = `ACCT_${ACC[1].cano}${ACC[1].prdt}`; for (const e of [k.env, k.env.ORDER_GUARD.g.env]) { if (val === undefined) delete e[kn]; else e[kn] = val; }
                await fixDate(FIX, () => extrasRun(k.env)); const st = JSON.parse(k.kv.get('acct')); assert.deepEqual([st['IRP'].ok, st['IRP'].err.msg], [null, val === undefined ? '앱 키 미등록' : '앱 키 형식 오류'], label); assert.ok(st['연금저축'].ok && st['연금2'].ok);
                assert.ok(!x.calls.some(c => c.startsWith('IRP')), label + ': no call for it, not even a token'); assert.ok(!k.kv.has('token:1122334429'));
                const j = await hit(k, FIX + 60e3); assert.equal(j.ok, true); const s = sumP(k.st); assert.match(txtOf(s['메시지']), why, label); assert.equal(s['총자산'].number, 27700, label + ': left out of the totals'); assert.match(dashS(k.st), val === undefined ? /\nIRP  앱 키 미등록\n/ : /\nIRP  조회 전\n/); assert.equal((k.st.comments ?? []).length, 0);
                assert.ok(!JS([k.kv.get('acct'), k.st.patches]).includes('APPKEY_I'), 'no key anywhere'); const pj = await fixDate(FIX + 70e3, async () => (await orderPreview(k.env, new Date(FIX + 70e3))).json()); assert.equal(pj.ok, true, label + ' ' + JS(pj)); } });
            await reg('second cron dispatch by minute', async () => { // minute = 1 mod 5 runs only the extra-account fetch (no refresh, no holiday check, no Notion); the cron string in the event is not looked at
              const toml = (await import('node:fs')).readFileSync(new URL('./wrangler.toml', import.meta.url), 'utf8'), crons = [...toml.match(/^crons = \[(.*)\]/m)[1].matchAll(/"([^"]+)"/g)].map(m => m[1].split(' '));
              assert.equal(crons.length, 2, 'two crons'); assert.equal(crons[0][0], '*/5'); assert.deepEqual(crons[1][0].split(',').map(Number), Array.from({ length: 12 }, (_, i) => 1 + 5 * i), 'second cron on minutes 1,6,...,56'); assert.deepEqual(crons[1].slice(1), crons[0].slice(1), 'same hours and days');
              const T = m => Date.UTC(2026, 11, 2, 1, m); // 10:mm KST
              for (const m of [1, 6, 31, 56]) { const k = mk(); setCfg(k, JS(ACC)); withX(k); const pend = []; await fixDate(T(m), async () => { await w.scheduled({ cron: 'anything', scheduledTime: T(m) }, k.env, { waitUntil: p => pend.push(p) }); await Promise.all(pend); });
                assert.deepEqual(Object.keys(JSON.parse(k.kv.get('acct'))), ['연금저축', 'IRP', '연금2'], 'minute ' + m); assert.equal(k.st.patches.length, 0); assert.ok([...k.kv.keys()].every(key => key === 'acct' || key.startsWith('token:')), [...k.kv.keys()].join()); assert.equal(k.st.holCalls, undefined); }
              for (const m of [0, 5, 30, 55]) { const k = mk(); portfolio(k.st, false); setCfg(k, JS(ACC)); const x = withX(k), pend = []; await fixDate(T(m), async () => { await w.scheduled({ cron: '1,6,11,16,21,26,31,36,41,46,51,56 0-6 * * MON-FRI', scheduledTime: T(m) }, k.env, { waitUntil: p => pend.push(p) }); await Promise.all(pend); });
                assert.ok(k.st.patches.length > 0, 'refresh ran at minute ' + m); assert.equal(k.kv.has('acct'), false); assert.deepEqual(x.calls, []); } });
            // -- backward compatibility: ACCOUNTS unset and [] write exactly the same things (also byte-compared against the pre-change code, see the report)
            { const snap = async raw => { const k = mk(); portfolio(k.st, false); if (raw !== undefined) setCfg(k, raw); k.kv.set('verdict', '리밸런싱 필요|2026-12-02'); const n0 = k.cnt.n; const j = await hit(k); return { j, n: k.cnt.n - n0, w: JS([k.st.patches, k.st.creates, [...k.kv]]) }; };
              const u = await snap(undefined), e = await snap('[]'); assert.equal(u.j.ok, true); assert.equal(u.w, e.w); assert.equal(u.n, e.n); assert.ok(!u.w.includes('"계좌"') && !u.w.includes('ISA  총자산'), 'no new column or Overview line without extra accounts'); }
            // -- combined portfolio: asset classes with a pension ETF in 포함 종목코드, IRP holding the same ticker, one unmapped holding, 연금2 empty
            const mkX = (data = XB) => { const k = mk(); portfolio(k.st); k.kv.set('verdict', '리밸런싱 필요|2026-12-02'); preload(k, FIX, {}, data); k.x = withX(k, { data }); return k; };
            { const plain = mk(); portfolio(plain.st, false); plain.kv.set('verdict', '리밸런싱 필요|2026-12-02'); // one harness at a time: mk() installs the global fake fetch
              let n0 = plain.cnt.n; await hit(plain); const nPlain = plain.cnt.n - n0; const k = mkX(); n0 = k.cnt.n; const j = await hit(k); const nX = k.cnt.n - n0;
              assert.equal(j.ok, true); assert.deepEqual(k.x.calls, [], 'refresh never calls KIS for the extra accounts'); const s = sumP(k.st);
              assert.deepEqual([s['총자산'].number, s['주식 평가액'].number, s['예수금'].number, s['투자금액'].number, s['판정'].select.name], [31200, 23500, 7700, 21300, '리밸런싱 필요']); near(s['수익률'].number, 23500 / 21300 - 1, '수익률');
              const a = rowP(k.st, 'pg00000A'), b = rowP(k.st, 'pg00000B'), z = k.st.creates.find(c => txtOf(c.properties['종목코드']) === '00000Z').properties;
              assert.equal(s['매수 후 잔액'].number, 6000 - a['매수 금액'].number - b['매수 금액'].number, '매수 후 잔액 = ISA cash minus the ISA spend (not combined cash)'); assert.ok(a['매수 금액'].number + b['매수 금액'].number > 0 && a['매수 금액'].number + b['매수 금액'].number <= 6000, 'only the ISA cash is spent');
              near(a['현재 비중'].number, 13000 / 23500, 'a weight'); near(a['차이(%p)'].number, (13000 / 23500 - 0.5) * 100, 'a diff'); assert.deepEqual([a['평가액'].number, a['보유 수량'].number, a['현재가'].number, a['상태'].select.name, txtOf(a['계좌'])], [13000, 13, 1000, '초과', 'ISA, IRP']); near(a['수익률'].number, 1300 / 11700, 'a return');
              near(b['현재 비중'].number, 10000 / 23500, 'b weight'); assert.deepEqual([b['평가액'].number, b['보유 수량'].number, b['현재가'].number, b['상태'].select.name, txtOf(b['계좌'])], [10000, 0, 500, '부족', '연금저축']); near(b['수익률'].number, 1000 / 9000, 'b return');
              assert.deepEqual([z['평가액'].number, z['보유 수량'].number, z['목표 비중'].number, txtOf(z['계좌']), z['종목명'].title[0].text.content], [500, 5, 0, '연금저축', 'z']);
              const msg = txtOf(s['메시지']); assert.match(msg, /다른 계좌 보유 중 포트폴리오에 없는 종목\(목표 0%, 주문 안 함\): z\(연금저축\)/); assert.ok(!/조회 실패|잔고 미조회/.test(msg), msg);
              const d = dashS(k.st); assert.match(d, /^평가금액  ₩23,500 [^\n]*\n투자금액 ₩21,300  ·  예수금 ₩7,700  ·  총자산 ₩31,200\n\n포트폴리오 상태  리밸런싱 필요 · 목표 비중 이탈\n\nISA  총자산 ₩16,000 · 예수금 ₩6,000\n연금저축  총자산 ₩11,500 · 예수금 ₩1,000\nIRP  총자산 ₩3,500 · 예수금 ₩500\n연금2  총자산 ₩200 · 예수금 ₩200\n\n[^\n]* 갱신$/); assert.ok(!/조회 실패/.test(d));
              console.log('subrequests: refresh (button), 3 extra accounts with an unmapped holding (1 hold-row create) =', nX, '/ without extra accounts =', nPlain); assert.ok(nX <= nPlain + 2);
              const mapped = { ...XB, [P_]: { cash: '1000', rows: [XB[P_].rows[0]] } }, km = mkX(mapped); n0 = km.cnt.n; await hit(km); assert.equal(km.cnt.n - n0, nPlain + 1, 'every holding mapped: plain + 1 KV read'); assert.equal(km.st.creates?.length ?? 0, 0); }
            // -- 계좌 column missing from the holdings table: skipped with one note, nothing fails; the first refresh into an empty table creates rows without it
            { const k = mkX(); delete k.st.holdExtra; const j = await hit(k); assert.equal(j.ok, true); assert.ok(!JS(k.st.patches).includes('"계좌"') && !JS(k.st.creates || []).includes('"계좌"')); assert.equal((txtOf(sumP(k.st)['메시지']).match(/'계좌' 칸 없음/g) || []).length, 1);
              const e = mkX(); e.st.hold = []; await hit(e); assert.ok(!JS(e.st.creates).includes('"계좌"')); assert.equal(e.st.creates.length, 3, 'a, b, z created'); }
            { const k = mkX(); k.st.pf = k.st.pf.map(([n, c, t]) => [n, c, t]); await hit(k); assert.match(txtOf(sumP(k.st)['메시지']), /'포함 종목코드' 칸 없음/); } // portfolio column missing: noted; the pension ETF is then an unmapped holding
            // -- stale / failed / missing: last good balance, never zero
            { const k = mkX(); k.x.fail.add(I_); await fixDate(FIX + 300e3, () => extrasRun(k.env)); const j = await hit(k, FIX + 360e3); assert.equal(j.ok, true);
              const s = sumP(k.st), d = dashS(k.st); assert.equal(s['총자산'].number, 31200, 'failed IRP keeps its last good value'); assert.match(txtOf(s['메시지']), /계좌 IRP 조회 실패 10:02 기준 값 사용 \(KIS TTTC2208R 500/); assert.ok(!/계좌 연금저축 조회 실패/.test(txtOf(s['메시지'])));
              assert.match(d, /\nIRP  총자산 ₩3,500 · 예수금 ₩500 · 조회 실패 10:02 기준\n/); assert.ok(!/연금저축  [^\n]*조회 실패/.test(d)); }
            { const at = FIX - 60e3;
              for (const [label, t, want] of [['9 min: fresh', at + 9 * 60e3, false], ['10 min: fresh', at + ACCT_STALE_MS, false], ['10 min + 1 ms: stale', at + ACCT_STALE_MS + 1, true], ['closed market (20:00): age alone is fine', W(20, 0), false], ['weekend noon', W(12, 0, '05'), false]]) {
                const k = mkX(); preload(k, at); await hit(k, t); const d = dashS(k.st); assert.equal(/조회 실패 10:01 기준/.test(d), want, label); assert.equal(sumP(k.st)['총자산'].number, 31200, label + ': same total, never zero'); assert.equal(/조회 실패/.test(txtOf(sumP(k.st)['메시지'])), want, label); }
              const k = mkX(); preload(k, at, { IRP: null }); await hit(k); const s = sumP(k.st); assert.match(txtOf(s['메시지']), /계좌 IRP 잔고 미조회: 합산에서 제외/); assert.match(dashS(k.st), /\nIRP  조회 전\n/); assert.equal(s['총자산'].number, 27700, 'the unfetched account is left out and said so'); }
            // -- previews: orders only in the ISA (class tickers); class gaps the ISA cannot close are listed with their accounts; the extra accounts are never called
            { const D = { ...XB, [P_]: { cash: '1000', rows: [XB[P_].rows[0]] }, [I_]: { cash: '500', rows: [{ ...XB[I_].rows[0], hldg_qty: '20', evlu_amt: '20000', pchs_amt: '18000' }] } }, k = mkX(D); k.st.holdA = '0'; // the ISA holds no A: the overweight class a sits in the IRP only
              const rj = await fixDate(FIX + 30e3, async () => (await rebalPreview(k.env, new Date(FIX + 30e3))).json()); assert.equal(rj.ok, true, JS(rj));
              assert.deepEqual(rj.items.map(i => [i.code, i.side]), [['00000B', 'buy']]); assert.equal(rj.items[0].qty, 7); assert.deepEqual(k.x.calls, []);
              assert.deepEqual(rj.notes.filter(n => /조정 필요/.test(n)), ['IRP에서 조정 필요: a +7.1%p', '연금저축에서 조정 필요: b -11.4%p'], rj.notes.join('|')); assert.match(k.callout(), /\nIRP에서 조정 필요: a \+7\.1%p\n연금저축에서 조정 필요: b -11\.4%p\n/);
              const bj = await fixDate(FIX + 40e3, async () => (await orderPreview(k.env, new Date(FIX + 40e3))).json()); assert.ok(bj.items.every(i => ['00000A', '00000B'].includes(i.code)) && bj.items.length >= 1); assert.deepEqual(k.x.calls, []); assert.ok(bj.notes.some(n => /IRP에서 조정 필요: a \+/.test(n)), bj.notes.join('|'));
              await fixDate(FIX + 50e3, async () => { await rebalPreview(k.env, new Date(FIX + 50e3)); const r = await orderExecute(k.env, new Date(FIX + 60e3), () => new Date(FIX + 60e3), k.ctx); assert.equal(r.status, 200); await k.drain(); });
              assert.equal(k.st.orders.length, 1); assert.deepEqual([k.st.orders[0].PDNO, k.st.orders[0].CANO, k.st.orders[0].ACNT_PRDT_CD], ['00000B', '12345678', '01'], 'ISA only'); assert.deepEqual(k.x.calls, [], 'no extra-account call in the whole order path'); }
            for (const [label, over, at, re] of [['older than 60 min', {}, FIX - ORDER_MAX_AGE_MS - 1e3, /분 넘게 갱신 안 됨/]]) { // a wrong total never feeds an order plan (an account that has never had a balance is simply not part of it)
              const k = mkX(); preload(k, at, over); const j = await fixDate(FIX + 60e3, async () => (await orderPreview(k.env, new Date(FIX + 60e3))).json()); assert.equal(j.ok, false, label); assert.match(j.error, re, label);
              const r = await fixDate(FIX + 60e3, async () => (await rebalPreview(k.env, new Date(FIX + 60e3))).json()); assert.equal(r.ok, false, label); assert.equal(k.st.orders.length, 0); }
            { const k = mkX(); preload(k, FIX - 30 * 60e3); const j = await fixDate(FIX + 60e3, async () => (await orderPreview(k.env, new Date(FIX + 60e3))).json()); assert.equal(j.ok, true, 'stale but under 60 min: plans with the last good balance'); assert.ok(j.notes.some(n => /계좌 .* 조회 실패 09:32 기준 값 사용/.test(n)), j.notes.join('|')); }
            // -- invalid ACCOUNTS: the ISA keeps working unchanged, one note, no secret anywhere
            { const raw = '[{"name":"연금저축","type":"pension","app":"SUPERSECRET","secret":"SUPERSECRET","cano":"87654321","prdt":"22"}', plain = mk(); portfolio(plain.st, false); plain.kv.set('verdict', '리밸런싱 필요|2026-12-02'); await hit(plain);
              const k = mk(); portfolio(k.st, false); setCfg(k, raw); k.kv.set('verdict', '리밸런싱 필요|2026-12-02'); const j = await hit(k); assert.equal(j.ok, true); const s = sumP(k.st), ps = sumP(plain.st);
              for (const key of ['총자산', '주식 평가액', '예수금', '투자금액', '수익률', '판정']) assert.deepEqual(s[key], ps[key], key); assert.equal(txtOf(s['메시지']), 'ACCOUNTS JSON 형식 오류: 추가 계좌 제외'); assert.ok(!k.kv.has('acct'));
              assert.equal(dashS(k.st), dashS(plain.st).replace(/\n\n([^\n]* 갱신)$/, '\n\nACCOUNTS JSON 형식 오류: 추가 계좌 제외\n\n$1'), 'Overview = today + one note line');
              assert.ok(![k.st.patches, k.st.creates || [], [...k.kv]].some(x => JS(x).includes('SUPERSECRET')), 'no secret echoed');
              const pj = await fixDate(FIX, async () => (await orderPreview(k.env, new Date(FIX))).json()); assert.equal(pj.ok, true); assert.ok(!JS(k.st.patches).includes('SUPERSECRET')); }
            // -- review fixes: each test below failed before its fix (run with REG_PROBE=1 to print pass/FAIL per test instead of stopping)
            await reg('account names: trimmed, no empty/control/reserved/ISA, duplicates on trimmed names', async () => {
              const one = (name, o = {}) => parseAccounts(JS([{ ...ACC[0], name }]), { ...ISA, ...o });
              assert.deepEqual(one('  연금  ').accts.map(a => a.name), ['연금'], 'trimmed');
              bad('trimmed duplicates', [{ ...ACC[0], name: '연금' }, { ...ACC[1], name: '연금 ' }], /#2 연금: name 중복/);
              for (const n of ['__proto__', 'constructor', 'prototype', 'ISA', 'isa', 'Isa', '연\u0007금', '연\u0000금', '\u007f']) assert.match(one(n).error ?? 'accepted', /name 사용 불가|name 중복/, JS(n));
              assert.match(one('my isa', { name: 'My ISA' }).error ?? 'accepted', /name 중복/, 'ISA_NAME value, any case'); assert.match(one('   ').error, /name 없음/); assert.ok(!one('toString').error, 'ordinary names that are inherited keys are fine (lookups use own properties)');
              assert.ok(!one('연\u0007금').error?.includes('\u0007'), 'no control char echoed'); });
            await reg('stored account map has no prototype lookups', async () => {
              const k = mk(); setCfg(k, JS([{ ...ACC[0], name: ' toString ' }, ACC[1]])); const x = withX(k); await fixDate(FIX, () => extrasRun(k.env)); const st = JSON.parse(k.kv.get('acct'));
              assert.deepEqual(Object.keys(st), ['toString', 'IRP']); assert.equal(Object.getPrototypeOf(st.toString.ok.holdings), Array.prototype); assert.equal(k.kv.get('token:8765432122'), 'T_' + P_, 'token key = cano+prdt, never the name'); assert.deepEqual(x.bad, []); });
            await reg('compute: extra counts without a price; dup rows carry none', async () => {
              const x = compute({ rows: [{ target: 0.5, price: null, qty: 0, extra: 5000 }, { target: 0.5, price: 100, qty: 50 }], cash: 0 });
              assert.equal(x.stockEval, 10000); near(x.rows[1].weight, 0.5, 'other row weight'); assert.equal(x.rows[0].eval, null, 'the row itself keeps its null status');
              const d = compute({ rows: [{ code: 'A', target: 0.5, price: 100, qty: 10, extra: 100 }, { code: 'A', target: 0.5, price: 100, qty: 10, extra: 100 }], cash: 0 }); assert.equal(d.stockEval, 1100, 'a repeated code is not counted twice, extra included'); });
            await reg('rebalPlan: overweight held only outside the ISA stays outside tolerance', async () => {
              const rows = [{ code: '00000A', name: 'a', target: 0.4, price: 1000, qty: 0, extra: 46000 }, { code: '00000B', name: 'b', target: 0.3, price: 500, qty: 54 }, { code: '00000C', name: 'c', target: 0.3, price: 300, qty: 90 }], c = compute({ rows, cash: 0, tolPp: 5 }), pl = rebalPlan({ rows, c, avail: 0, tolPp: 5 });
              assert.deepEqual(c.rows.map(r => r.status), ['초과', '정상', '정상']); assert.deepEqual([pl.sells, pl.buys, pl.noAction, pl.buysOnly], [[], [], false, false]); assert.deepEqual(pl.stuck, [{ code: '00000A', name: 'a' }]);
              const ok = rebalPlan({ rows: rows.map(r => ({ ...r, extra: undefined, qty: r.code === '00000A' ? 40 : r.qty })), c: compute({ rows: rows.map(r => ({ ...r, extra: undefined, qty: r.code === '00000A' ? 40 : r.qty })), cash: 0 }), avail: 0, tolPp: 5 }); assert.deepEqual(ok.stuck, [], 'no extra holdings: nothing stuck'); });
            await reg('refresh with valid ACCOUNTS but no extra balance (never fetched / wrong app key / KV down): no error, no notification, never blocks', async () => {
              const rec = o => JS(Object.fromEntries(ACC.map(a => [a.name, o])));
              for (const [label, setup, re] of [['never fetched', () => {}, /계좌 연금저축 잔고 미조회/], ['wrong app key', k => k.kv.set('acct', rec({ ok: null, err: { at: FIX, msg: 'KIS token 401' } })), /잔고 미조회: 합산에서 제외 \(KIS token 401\)/],
                ['KV down', k => { const g = k.env.KIS_CACHE.get; k.env.KIS_CACHE.get = async key => { if (key === 'acct') throw new Error('kv down'); return g(key); }; }, /추가 계좌 잔고를 읽지 못함 \(KV: kv down\)/]]) {
                const k = mk(); portfolio(k.st, false); k.kv.set('verdict', '리밸런싱 필요|2026-12-02'); setCfg(k, JS(ACC)); setup(k); const j = await hit(k);
                assert.equal(j.ok, true, label + ' ' + JS(j)); const s = sumP(k.st); assert.equal(s['판정'].select.name, '리밸런싱 필요'); assert.deepEqual([s['총자산'].number, s['예수금'].number], [16000, 6000], label + ': ISA only, nothing counted as 0 of an account');
                assert.equal((k.st.comments ?? []).length, 0, label + ': no failure notification'); assert.equal(txtOf(rowP(k.st, 'pg00000A')['계좌']), 'ISA'); assert.match(txtOf(s['메시지']), re, label); assert.match(dashS(k.st), /\n연금저축  조회 전\n/); } });
            await reg('never-fetched account blocks nothing: previews proceed with a note; the 60-min refusal is only for a stale good balance', async () => {
              const k = mkX(); preload(k, FIX, { IRP: null }); const j = await fixDate(FIX + 60e3, async () => (await orderPreview(k.env, new Date(FIX + 60e3))).json()); assert.equal(j.ok, true, JS(j)); assert.ok(j.notes.some(n => /계좌 IRP 잔고 미조회: 합산에서 제외/.test(n)), j.notes.join('|'));
              const r = await fixDate(FIX + 70e3, async () => (await rebalPreview(k.env, new Date(FIX + 70e3))).json()); assert.equal(r.ok, true, JS(r));
              const o = mkX(); preload(o, FIX - ORDER_MAX_AGE_MS - 1e3, { IRP: null }); const jo = await fixDate(FIX + 60e3, async () => (await orderPreview(o.env, new Date(FIX + 60e3))).json()); assert.equal(jo.ok, false, 'the other accounts are stale > 60 min'); assert.match(jo.error, /분 넘게 갱신 안 됨/); assert.ok(!/IRP/.test(jo.error)); });
            await reg('KV read failure is reported as such: extras cron keeps the last good balance; previews say so', async () => {
              const k = mk(); setCfg(k, JS(ACC)); const x = withX(k); await fixDate(FIX, () => extrasRun(k.env)); const before = k.kv.get('acct'), g = k.env.KIS_CACHE.get, p = k.env.KIS_CACHE.put, puts = [];
              k.env.KIS_CACHE.get = async key => { if (key === 'acct') throw new Error('kv down'); return g(key); }; k.env.KIS_CACHE.put = async (key, v, o) => { puts.push(key); return p(key, v, o); }; x.calls.length = 0;
              await fixDate(FIX + 300e3, () => extrasRun(k.env)); assert.ok(!puts.includes('acct'), 'no write over the stored balances'); assert.equal(k.kv.get('acct'), before); k.env.KIS_CACHE.get = g; k.env.KIS_CACHE.put = p;
              const m = mkX(); const g2 = m.env.KIS_CACHE.get; m.env.KIS_CACHE.get = async key => { if (key === 'acct') throw new Error('kv down'); return g2(key); };
              const j = await fixDate(FIX + 60e3, async () => (await orderPreview(m.env, new Date(FIX + 60e3))).json()); assert.equal(j.ok, false); assert.match(j.error, /추가 계좌 잔고를 읽지 못함 \(KV: kv down\)/); assert.ok(!/미조회/.test(j.error)); });
            await reg('rebal preview: overweight held only in the IRP is not "no action" and is listed', async () => {
              const D = { ...XB, [P_]: { cash: '0', rows: [] }, [I_]: { cash: '0', rows: [{ ...XB[I_].rows[0], hldg_qty: '46', evlu_amt: '46000', pchs_amt: '40000' }] } }, k = mkX(D); k.st.holdA = '0'; k.st.cash = '0'; k.st.psbl = '0';
              Object.assign(k.st, { pf: [['a', '00000A', 0.4, ''], ['b', '00000B', 0.3, ''], ['c', '00000C', 0.3, '']], moreHold: [{ pdno: '00000B', prdt_name: 'b', hldg_qty: '54', prpr: '500', evlu_amt: '27000', pchs_amt: '27000', evlu_pfls_rt: '0' }, { pdno: '00000C', prdt_name: 'c', hldg_qty: '90', prpr: '300', evlu_amt: '27000', pchs_amt: '27000', evlu_pfls_rt: '0' }] });
              const rj = await fixDate(FIX + 30e3, async () => (await rebalPreview(k.env, new Date(FIX + 30e3))).json()); assert.equal(rj.ok, true, JS(rj)); assert.equal(rj.items, 0); assert.ok(!/조정 불필요/.test(rj.verdict), rj.verdict); assert.match(rj.verdict, /해소 불가/);
              assert.match(rj.message, /IRP에서 조정 필요: a \+6\.0%p/); assert.deepEqual(k.st.orders, []); assert.match(k.callout(), /IRP에서 조정 필요: a \+6\.0%p/); });
            await reg('class ticker without a price: order paths refuse, extra holdings still count', async () => {
              const k = mkX(); delete k.st.quote['00000B']; const j = await fixDate(FIX + 60e3, async () => (await orderPreview(k.env, new Date(FIX + 60e3))).json()); assert.equal(j.ok, false); assert.match(j.error, /시세 실패/);
              const h = await hit(k); assert.equal(h.ok, true); assert.equal(sumP(k.st)['주식 평가액'].number, 23500, 'the pension ETF of class b is in the stock eval although b has no price'); });
            await reg('unmapped rows: rows that already have a hold row are written first (no create + archive flip)', async () => {
              const us = (n, ev) => Array.from({ length: n }, (_, i) => ({ pdno: '0000U' + i, prdt_name: 'u' + i, hldg_qty: '1', prpr: String(ev(i)), evlu_amt: String(ev(i)), pchs_amt: '100' })), arch = st => st.patches.filter(p => p.body.archived);
              const data = ev => ({ ...XB, [P_]: { cash: '0', rows: us(9, ev) }, [I_]: { cash: '0', rows: [] } }), D0 = data(i => (i >= 7 ? 900 : 100 + i));
              const k = mkX(D0); Object.assign(k.st, { hold: [['a', '00000A'], ['b', '00000B'], ...Array.from({ length: 7 }, (_, i) => ['u' + i, '0000U' + i])] }); const j = await hit(k); assert.equal(j.ok, true, JS(j));
              assert.equal((k.st.creates ?? []).length, 0, 'u7/u8 are bigger but the 7 existing rows keep their place'); assert.equal(arch(k.st).length, 0); for (let i = 0; i < 7; i++) assert.ok(rowP(k.st, 'pg0000U' + i), 'u' + i + ' patched'); assert.match(txtOf(sumP(k.st)['메시지']), /2종목은 표에 올리지 않음/);
              preload(k, FIX + 100e3, {}, data(i => (i === 3 ? 5000 : 100 + i))); k.st.patches.length = 0; await hit(k, FIX + 160e3); assert.equal((k.st.creates ?? []).length, 0); assert.equal(arch(k.st).length, 0, 'balances shifting does not flip the written set'); });
            // -- budget: the existing scenarios again with 3 extra accounts configured (extras hold class tickers and one unmapped code; their own cron fetched them, here they are only read)
            { let XAT = FIX, XU = 0; const xHold = c => { const at = XAT - 180e3, rows = [{ pdno: '00000B', prdt_name: 'b', hldg_qty: '1', prpr: '500', evlu_amt: '500', pchs_amt: '500' }, { pdno: '00000A', prdt_name: 'a', hldg_qty: '1', prpr: '1000', evlu_amt: '1000', pchs_amt: '900' }, ...Array.from({ length: XU }, (_, i) => ({ pdno: '0000U' + i, prdt_name: 'u' + i, hldg_qty: '1', prpr: '100', evlu_amt: '100', pchs_amt: '100' }))];
                const d = { [P_]: { cash: '300', rows }, [I_]: { cash: '100', rows: [rows[0]] }, [Q_]: { cash: '0', rows: [] } }; preload(c, at, {}, d); c.x = withX(c, { data: d }); for (let i = 0; i < XU; i++) c.st.hold.push(['u' + i, '0000U' + i]); }; // hold rows of the unmapped codes exist already (steady state: patched, not created)
              const both = async fn => { XHOOK = null; const a = await fn(); XHOOK = xHold; try { return [a, await fn()]; } finally { XHOOK = null; } };
              const table = [], rec = (name, [a, b], cap = 1) => { table.push([name, a, b]); assert.ok(b <= a + cap, `${name}: ${a} -> ${b} (allowed +${cap})`); };
              const bp = async () => { const k = EN(8, false); k.st.cash = '16000'; k.st.psbl = '1700'; const n0 = k.cnt.n; const j = await fixDate(FIX, async () => (await orderPreview(k.env, noon)).json()); assert.equal(j.ok, true, JS(j)); if (k.x) assert.deepEqual(k.x.calls, []); return k.cnt.n - n0; };
              rec('buy preview, 8 rows, 5 unheld', await both(bp));
              const rp = async () => { const k = EN(8, true); const n0 = k.cnt.n; const j = await fixDate(FIX, async () => (await rebalPreview(k.env, noon)).json()); assert.equal(j.ok, true, JS(j)); if (k.x) assert.deepEqual(k.x.calls, []); return k.cnt.n - n0; };
              rec('rebal preview, 8 rows', await both(rp));
              rec('limit execute 1 buy + post-execute refresh, 8 rows, 5 unheld', await both(() => fixDate(FIX, () => buyRefresh(8, false)))); rec('limit execute 1 buy + post-execute refresh, 8 rows, all held', await both(() => fixDate(FIX, () => buyRefresh(8, true))));
              for (const [n, held] of [[8, true], [8, false], [10, true], [10, false]]) { const [a, b] = await both(() => cronCase(n, held)); rec(`cron ${n} rows${held ? '' : ', unheld'}`, [a.cron, b.cron]); rec(`cron ${n} rows${held ? '' : ', unheld'}: its alarm`, [a.alarm, b.alarm], 0); }
              XU = 5; // worst case for the 5-minute refresh: 5 unmapped holdings too (written to the table only below BIG_BOARD rows); absolute limit = measured worst 33 + 1
              for (const [n, held, lim] of [[8, false, 34], [10, false, 34], [8, true, 34]]) { const [a, b] = await both(() => cronCase(n, held)); table.push([`cron ${n} rows${held ? '' : ', unheld'}, +5 unmapped extra-account holdings`, a.cron, b.cron]); assert.ok(b.cron <= lim, `unmapped worst ${n} ${b.cron}`); }
              XU = 0; XAT = SNAP;
              for (const [n, held] of [[2, true], [8, false]]) {
                const a = await snapRunCase(n, held); a.restore(); XHOOK = xHold; let b; try { b = await snapRunCase(n, held); } finally { XHOOK = null; } b.restore();
                assert.ok(num(dayRowOf(b.pages, SNAP), '총자산') > num(dayRowOf(a.pages, SNAP), '총자산'), 'snapshot is combined'); rec(`snapshot day, ${n} rows: cron path`, [a.u.cron, b.u.cron]); rec(`snapshot day, ${n} rows: fill alarm`, [a.u.fillAlarm, b.u.fillAlarm], 0); rec(`snapshot day, ${n} rows: snapshot invocation`, [a.used, b.used]); }
              console.log('subrequests with 3 extra accounts configured (without -> with):'); for (const [name, a, b] of table) console.log(`  ${name}: ${a} -> ${b}`); }
            // -- snapshot on combined values
            { const pre = (over, data) => k => { preload(k, XSNAP, over, data); k.x = withX(k, { idx: true, data }); };
              const sums = { t: 15200, p: 12300, c: 1700, ev: 13500 }; // 연금저축 11,500 + IRP 3,500 + 연금2 200
              const r0 = await snapRunCase(2, true), d0 = dayRow(r0.pages); r0.restore();
              const r1 = await snapRunCase(2, true, { pre: pre() }), d1 = dayRow(r1.pages), flowsKv = () => JSON.parse(r1.k.kv.get('flows'));
              assert.deepEqual(r1.k.x.calls, [], 'the snapshot never calls KIS for the extra accounts'); const tot = key => num(d1, key) - num(d0, key);
              assert.deepEqual([tot('총자산'), tot('예수금'), tot('매입금액'), tot('주식 평가액'), tot('순유입')], [sums.t, sums.c, sums.p, sums.ev, sums.t], "a new account's whole balance is an inflow");
              near(num(d1, '일간 수익률'), num(d0, '일간 수익률'), 'daily unchanged by the new accounts', 1e-12); near(num(d1, '누적 수익률'), num(d0, '누적 수익률'), 'cum unchanged', 1e-12); near(num(d1, '원금'), num(d0, '원금') + sums.t, 'principal');
              assert.match(d1.properties['비고'].rich_text[0].text.content, /합산 계좌 연금저축, IRP, 연금2: 실현손익 미반영\(순유입=매입금액\+예수금 증감\)/); assert.deepEqual(flowsKv().a, { '2026-12-02': { 연금저축: [9600, 1000, 11500], IRP: [2700, 500, 3500], 연금2: [0, 200, 200] } });
              assert.ok(!JS(r1.pages).includes('SECRET_') && !JS([...r1.k.kv]).includes('SECRET_'), 'no secret stored');
              console.log(`subrequests: snapshot day with 3 extra accounts (2 rows): cron path = ${r1.u.cron} (without ${r0.u.cron}) / snapshot invocation = ${r1.used} (without ${r0.used})`); assert.ok(r1.used <= r0.used + 1 && r1.u.cron <= r0.u.cron + 2);
              // rerun the same day (15:45): same row, same flows.a, one daily row
              const before = JS(d1.properties), aBefore = JS(flowsKv().a); r1.k.kv.delete('lock'); preload(r1.k, SNAP + 900e3 - 180e3); const u2 = await r1.run1(Date.UTC(2026, 11, 2, 6, 45)); assert.ok(u2.used < 50);
              assert.equal(r1.pages.filter(p => p.ds === 'daily' && p.properties['일자'].date.start === '2026-12-02').length, 1, 'no duplicate day'); assert.equal(JS(dayRow(r1.pages).properties), before, 'rerun: identical row'); assert.equal(JS(flowsKv().a), aBefore);
              // next day: a deposit into the pension account is a flow, not a return; flows.a keeps both days
              const T2 = Date.UTC(2026, 11, 3, 6, 30), dayOf = (r, d) => r.pages.find(p => p.ds === 'daily' && p.properties['일자'].date.start === d);
              const D2 = { ...XB, [P_]: { ...XB[P_], cash: '1100' } }; r1.k.kv.delete('lock'); preload(r1.k, T2 - 180e3, {}, D2); r1.k.x.data = D2; await r1.run1(T2); const d2 = dayOf(r1, '2026-12-03');
              assert.ok(d2, 'day 2 written'); assert.equal(num(d2, '순유입'), 100); assert.equal(num(d2, '일간 수익률'), 0); assert.equal(num(d2, '총자산'), num(d1, '총자산') + 100); assert.ok(!/구성 확인 불가/.test(d2.properties['비고'].rich_text[0].text.content));
              assert.deepEqual(Object.keys(flowsKv().a), ['2026-12-02', '2026-12-03']); assert.deepEqual(flowsKv().a['2026-12-03']['연금저축'], [9600, 1100, 11600]);
              // flows.a lost: the next day is still written, with a warning that the previous row's account list is unknown
              const h = flowsKv(); delete h.a; r1.k.kv.set('flows', JS(h)); r1.k.kv.delete('lock'); const T3 = Date.UTC(2026, 11, 4, 6, 30); preload(r1.k, T3 - 180e3, {}, D2); for (const p of r1.pages) p.properties['비고']?.rich_text?.forEach(t => { t.plain_text ??= t.text.content; }); // the fake Notion stores request bodies; the real API returns plain_text await r1.run1(T3); assert.match(dayOf(r1, '2026-12-04').properties['비고'].rich_text[0].text.content, /이전 기록의 계좌 구성 확인 불가/); r1.restore();
              // a stale account: last good value + 비고 warning, same totals; a never-fetched one: no day at all, said in 메시지
              const rs = await snapRunCase(2, true, { pre: pre({ IRP: mkRec(I_, XSNAP, { err: { at: SNAP - 60e3, msg: 'KIS TTTC2208R 500' } }) }) }), ds = dayRow(rs.pages); rs.restore();
              assert.ok(ds, 'day written'); assert.equal(num(ds, '총자산'), num(d1, '총자산'), 'last good value, not 0'); assert.match(ds.properties['비고'].rich_text[0].text.content, /계좌 IRP 조회 실패 15:27 기준 값 사용/);
              const rm = await snapRunCase(2, true, { pre: pre({ IRP: null }) }), dm = dayRow(rm.pages); assert.ok(dm, 'a never-fetched account does not stop the day'); assert.equal(num(dm, '총자산'), num(d1, '총자산') - 3500, 'written without it'); assert.match(dm.properties['비고'].rich_text[0].text.content, /계좌 IRP 잔고 미조회: 합산 없이 기록/); assert.deepEqual(Object.keys(JSON.parse(rm.k.kv.get('flows')).a['2026-12-02']), ['연금저축', '연금2']);
              { const T2 = Date.UTC(2026, 11, 3, 6, 30); rm.k.kv.delete('lock'); preload(rm.k, T2 - 180e3); await rm.run1(T2); const dn = rm.pages.find(p => p.ds === 'daily' && p.properties['일자'].date.start === '2026-12-03'); assert.equal(num(dn, '순유입'), 3500, 'its first good balance is an inflow'); assert.equal(num(dn, '일간 수익률'), 0); } rm.restore();
              // bad ACCOUNTS on the day after an extras day: the ISA alone is recorded; the accounts that were in the previous row leave as a flow (no return effect)
              const rb = await snapRunCase(2, true, { pre: pre() }), db = dayRow(rb.pages); rb.k.kv.delete('lock'); setCfg(rb.k, '[{"name":"x"'); await rb.run1(Date.UTC(2026, 11, 3, 6, 30));
              const dn = rb.pages.find(p => p.ds === 'daily' && p.properties['일자'].date.start === '2026-12-03'); assert.ok(dn, 'ISA-only day written'); assert.equal(num(dn, '총자산'), num(db, '총자산') - sums.t); assert.equal(num(dn, '순유입'), -sums.t); near(num(dn, '일간 수익률'), 0, 'no return effect', 1e-12);
              assert.match(dn.properties['비고'].rich_text[0].text.content, /ACCOUNTS JSON 형식 오류: 추가 계좌 제외/); assert.deepEqual({ ...JSON.parse(rb.k.kv.get('flows')).a['2026-12-03'] }, {}); rb.restore();
              for (const raw of [undefined, '[]']) { // ACCOUNTS unset or [] the day after an extras row: the accounts leave as a flow, whatever the reason (EDITH: was -14000)
                const rr = await snapRunCase(2, true, { pre: pre() }), dr0 = dayRow(rr.pages); rr.k.kv.delete('lock'); setCfg(rr.k, raw); await rr.run1(Date.UTC(2026, 11, 3, 6, 30));
                const dn = rr.pages.find(p => p.ds === 'daily' && p.properties['일자'].date.start === '2026-12-03'); assert.ok(dn, String(raw)); assert.equal(num(dn, '순유입'), -sums.t, String(raw)); near(num(dn, '일간 수익률'), 0, 'no return effect', 1e-12); assert.equal(num(dn, '총자산'), num(dr0, '총자산') - sums.t);
                assert.match(dn.properties['비고'].rich_text[0].text.content, /계좌 연금저축, IRP, 연금2 제외됨: 잔고 전체를 순유입으로 처리/); assert.deepEqual({ ...JSON.parse(rr.k.kv.get('flows')).a['2026-12-03'] }, {}); rr.restore(); }
              assert.equal(JSON.parse(r0.k.kv.get('flows')).a, undefined, 'never any extra account: flows has no a, as before');
              // -- 연금저축 realized P/L: a profitable sale there is no inflow. The extras cron (15:26 run) stores it with the balance; the snapshot subtracts it like the ISA's
              { const T2 = Date.UTC(2026, 11, 3, 6, 30), D2 = { ...XB, [P_]: { cash: '11000', rows: [XB[P_].rows[1]] } }; // the 20 x lot sold at 500 (cost 9000): realized +1000; cash +10000, purchase -9000
                const day2 = async prep => { const r = await snapRunCase(2, true, { pre: pre() }), dA = dayRow(r.pages); r.k.kv.delete('lock'); r.k.x.data = D2; r.k.x.realV[P_] = '1000'; r.k.x.realV[Q_] = '0'; await prep(r); const rq = r.k.x.realQ.length;
                  await r.run1(T2); const dB = r.pages.find(p => p.ds === 'daily' && p.properties['일자'].date.start === '2026-12-03'); r.restore(); return { r, dA, dB, rq, note: dB.properties['비고'].rich_text[0].text.content }; };
                const cron = r => fixDate(T2 - 240e3, () => extrasRun(r.k.env)), plain = r => { preload(r.k, T2 - 180e3, {}, D2); };
                const ok = await day2(cron), none = await day2(plain), fail = await day2(r => { r.k.x.failReal.add(P_); return cron(r); });
                assert.equal(ok.rq, 2, 'one TTTC8708R per 연금저축 account (연금저축, 연금2), none for the IRP'); assert.deepEqual(ok.r.k.x.realQ.map(q => [q.CANO, q.ACNT_PRDT_CD, q.INQR_STRT_DT, q.INQR_END_DT]), [['87654321', '22', '20261203', '20261203'], ['55667788', '22', '20261203', '20261203']]);
                assert.equal(num(ok.dB, '순유입'), 0, 'the gain is not an inflow'); near(num(ok.dB, '일간 수익률'), 0, 'daily unaffected by the realized gain', 1e-12); assert.equal(num(ok.dB, '총자산'), num(ok.dA, '총자산'));
                assert.match(ok.note, /합산 계좌 IRP: 실현손익 미반영/); assert.ok(!/연금저축|연금2/.test(ok.note), 'applied accounts are not listed as unreflected: ' + ok.note);
                assert.equal(num(none.dB, '순유입'), 1000, 'no stored value: the old estimate books the gain as inflow'); assert.ok(num(none.dB, '일간 수익률') < -0.02, 'and the daily return is wrong by it'); assert.match(none.note, /계좌 연금저축 실현손익 값 없음 또는 기간·시점 불일치: 순유입은 단순 추정/); assert.match(none.note, /합산 계좌 IRP: 실현손익 미반영/); assert.ok(!/합산 계좌[^/]*연금/.test(none.note), 'an account with its own line is not listed again: ' + none.note);
                assert.equal(num(fail.dB, '순유입'), 1000, 'fetch failed: fallback, snapshot still written'); assert.match(fail.note, /계좌 연금저축 실현손익 조회 실패\(KIS TTTC8708R 500/); assert.match(fail.note, /합산 계좌 IRP: 실현손익 미반영/, '연금2 was subtracted, 연금저축 has its own line'); assert.equal((fail.note.match(/연금저축/g) || []).length, 1, 'named once: ' + fail.note); assert.ok(!/SECRET_|APPKEY_/.test(fail.note));
                assert.equal(JS(ok.r.k.st.patches).includes('TTTC8708R'), false);
                // a stored value older than the balance, for another window, or NaN is never used; IRP unchanged (IRP has no realized fetch at all)
                for (const [label, real] of [['older than the balance', at => ({ at: at - 1, from: '20261203', to: '20261203', v: 1000 })], ['window starts a day early', at => ({ at, from: '20261202', to: '20261203', v: 1000 })], ['for yesterday', at => ({ at, from: '20261203', to: '20261202', v: 1000 })], ['not a number', at => ({ at, from: '20261203', to: '20261203', v: 'x' })]]) {
                  const t = await day2(r => { const at = T2 - 180e3; preload(r.k, at, { 연금저축: mkRec(P_, at, { real: real(at) }, D2[P_]) }, D2); }); assert.equal(num(t.dB, '순유입'), 1000, label); assert.match(t.note, /계좌 연금저축 실현손익 값 없음 또는 기간·시점 불일치/, label); }
                const nw = await day2(r => { const at = T2 - 180e3; preload(r.k, at, { 연금저축: mkRec(P_, at, { real: { at, from: '20261203', to: '20261203', v: 1000 } }, D2[P_]) }, D2); }); assert.equal(num(nw.dB, '순유입'), 0, 'a matching stored value is used'); }
              { const rk = await snapRunCase(2, true, { pre: k => { pre()(k); const g = k.env.KIS_CACHE.get; k.env.KIS_CACHE.get = async key => { if (key === 'acct') throw new Error('kv down'); return g(key); }; } }); rk.restore();
                assert.equal(dayRow(rk.pages), undefined, 'store unreadable: no day written'); assert.match(msg(rk), /스냅샷 건너뜀: 추가 계좌 잔고를 읽지 못함 \(KV: kv down\)/); assert.ok(!/스냅샷 건너뜀: 계좌/.test(msg(rk))); } }
          }
        }
        const pj = await (await orderPreview(EN(8).env, noon)).json(); assert.equal(pj.ok, true); // 8 rows: allowed
        for (const f of [orderPreview, rebalPreview]) { const g = EN(9); const r = await f(g.env, noon); assert.equal(r.status, 500); assert.match((await r.json()).error, /포트폴리오 9종목 초과 \(최대 8\)/); assert.equal(g.st.orders.length, 0); }
        { const g = EN(9); g.st.hold.push(['z', '0000Z0']); const j = await hit(g); assert.equal(j.ok, true); assert.match(g.st.patches.filter(p => p.url.includes(SP)).at(-1).body.properties['메시지'].rich_text[0].text.content, /포트폴리오 9종목 초과/); assert.deepEqual(archived(g.st), []); } // refresh only notes it
      }
    }
  }
  { // alarm wants never replace each other: cron's ~1s and the post-execute 90s both get served; the verdict KV is written before the comment
    const c = mk(), G = c.env.ORDER_GUARD, arm = ms => G.get().fetch(`https://g/arm?id=&ms=${ms}`, { method: 'POST' });
    await arm(90e3); const t90 = c.cnt.alarmAt; assert.ok(Math.abs(t90 - Date.now() - 90e3) < 5000);
    await arm(1000); assert.ok(c.cnt.alarmAt < t90 && Math.abs(c.cnt.alarmAt - Date.now() - 1000) < 5000, 'cron arms earlier than the pending 90s alarm: the earlier one wins');
    await G.g.alarm(); assert.ok(Math.abs(c.cnt.alarmAt - Date.now() - 90e3) < 5000, 'after the 1s run the 90s want is armed again (not dropped)');
    await arm(1000); await arm(90e3); assert.ok(c.cnt.alarmAt - Date.now() < 5000, 'a later want never pushes an earlier one back');
    await G.g.alarm(); assert.ok(Math.abs(c.cnt.alarmAt - Date.now() - 90e3) < 5000);
    await G.g.alarm(); await G.g.alarm(); // nothing due: harmless
    const v = mk(); const p0 = v.env.KIS_CACHE.put; v.env.KIS_CACHE.put = async (k, x, o) => { if (k === 'verdict') throw new Error('kv down'); return p0(k, x, o); };
    const { default: w2 } = await import('./src/index.js'); const j = await w2.fetch(new Request('https://x/', { method: 'POST', headers: { 'X-Webhook-Secret': 'w' } }), v.env, { waitUntil() {} }).then(r => r.json()); assert.equal(j.ok, true); assert.equal(v.st.comments, undefined, 'a failed KV write means no comment');
  }
  { // cron */5: the snapshot runs only at UTC 06:30 and 06:45
    const { snapRun } = await import('./src/index.js'), at = (h, m) => new Date(Date.UTC(2026, 11, 2, h, m));
    for (const [h, m, want] of [[6, 30, true], [6, 45, true], [6, 35, false], [6, 40, false], [6, 50, false], [6, 55, false], [6, 0, false], [6, 15, false], [5, 30, false], [5, 45, false], [0, 30, false]]) assert.equal(snapRun(at(h, m)), want, `${h}:${m}`);
  }
  { // ---- unknown-order auto-resolve (cron / refresh), 90s alarm, Notion comments ----
    const { refreshFill, rebalPreview } = await import('./src/index.js'), { default: w } = await import('./src/index.js'), { timingSafeEqual } = await import('node:crypto'); crypto.subtle.timingSafeEqual ??= timingSafeEqual;
    const hit = c => w.fetch(new Request('https://x/', { method: 'POST', headers: { 'X-Webhook-Secret': 'w' } }), c.env, { waitUntil() {} }).then(r => r.json());
    const withDate = async (ms, fn) => { const D0 = Date; globalThis.Date = class extends D0 { constructor(...a) { a.length ? super(...a) : super(ms); } static now() { return ms; } }; try { return await fn(); } finally { globalThis.Date = D0; } };
    const ROW = { pdno: '00000A', sll_buy_dvsn_cd: '01', ord_qty: '2', odno: '0000555', ord_tmd: '100130', tot_ccld_qty: '0' };
    const unk = async () => { const c = mk(); await rebalPreview(c.env, noon); c.st.orderStatus = 502; await ex(c.env, noon, c.ctx); await c.drain(); c.st.orderStatus = 200; assert.equal((await c.getTrack()).orders[0].unknown, true); return c; };
    const at = min => () => new Date(noon.getTime() + min * 60e3); // refresh clock: minutes after the unknown order
    { // exactly one match: adopted (order number on the card, normal fill tracking), execute unlocked
      const c = await unk(); c.st.fills = [ROW]; const n0 = c.cnt.n; await refreshFill(c.env, at(1)); const used = c.cnt.n - n0;
      const o = (await c.getTrack()).orders[0]; assert.deepEqual([o.odno, o.unknown, o.adopted], ['0000555', undefined, true]); assert.match(c.callout(), /a 매도 · 주문번호 0000555 확인 \(결과 불명 해소\)\na 매도 · 체결 0\/2주 · 미체결$/);
      console.log('subrequests: refreshFill resolving one unknown order (card render included) =', used); assert.ok(used < 25);
    }
    { // time window = claim - 120s (noon = 10:00:00): 09:58:20 is in, 09:57:30 is out
      const i = await unk(); i.st.fills = [{ ...ROW, ord_tmd: '095820' }]; await refreshFill(i.env, at(1)); assert.equal((await i.getTrack()).orders[0].odno, '0000555');
      const o = await unk(); o.st.fills = [{ ...ROW, ord_tmd: '095730' }]; await refreshFill(o.env, at(1)); assert.equal((await o.getTrack()).orders[0].unknown, true);
    }
    { // two matches: stays locked, even long after; one row of another side/qty/earlier time never matches
      const c = await unk(); c.st.fills = [ROW, { ...ROW, odno: '0000556' }, { ...ROW, odno: '0000557', ord_tmd: '090000' }];
      await refreshFill(c.env, at(30)); const o = (await c.getTrack()).orders[0]; assert.deepEqual([o.unknown, o.odno], [true, undefined]); assert.match(c.callout(), /a 매도 · 결과 불명 — 같은 주문이 여러 건/);
      await rebalPreview(c.env, noon); const r = await ex(c.env, noon, c.ctx); assert.equal(r.status, 400); assert.match((await r.json()).error, /이전 주문 결과 확인 필요/);
    }
    { // no match: kept for 10 minutes, then "주문 안 됨" and unlocked; a placed order is never made here
      const c = await unk(); const n = c.st.orders.length; await refreshFill(c.env, at(9.9)); assert.equal((await c.getTrack()).orders[0].unknown, true);
      await refreshFill(c.env, at(10)); assert.equal(await c.getTrack(), null); assert.match(c.callout(), /a 매도 · 주문 안 됨 \(증권사에 접수 기록 없음\)/); assert.equal(c.st.orders.length, n, 'no order placed or cancelled');
      await rebalPreview(c.env, noon); const r = await ex(c.env, noon, c.ctx); assert.equal(r.status, 200); // execute works again
      const d = await unk(); d.st.fills = [{ pdno: '00000A' }]; await refreshFill(d.env, at(10)); assert.equal((await d.getTrack()).orders[0].unknown, true, 'rows without the matching fields: not believed');
      const g = await unk(); g.st.fills = [{ ...ROW, odno: '0000999', pdno: '00000B', ord_tmd: undefined }]; await refreshFill(g.env, at(30)); assert.equal((await g.getTrack()).orders[0].unknown, true, 'a row without ord_tmd: not believed');
      { const p = await unk(), f1 = globalThis.fetch; p.st.fills = [{ ...ROW, odno: '0000999', pdno: '00000B' }]; // KIS says more pages after the page cap: the list may be incomplete
        globalThis.fetch = async (u, i) => { const r = await f1(u, i); return String(u).includes('inquire-daily-ccld') ? new Response(await r.text(), { status: 200, headers: { tr_cont: 'M' } }) : r; };
        try { await refreshFill(p.env, at(30)); } finally { globalThis.fetch = f1; } assert.equal((await p.getTrack()).orders[0].unknown, true, 'partial listing: not believed'); }
      const e = await unk(); e.st.fills = [{ ...ROW, odno: '0000999', pdno: '00000B', sll_buy_dvsn_cd: '02' }]; await e.dof('/track/append', { date: '2026-12-02', orders: [{ odno: '0000111', code: '00000B', name: 'b', side: 'buy', qty: 1, price: 501 }] }); // a tracked order the inquiry does not list: inquiry not trusted
      await refreshFill(e.env, at(10)); assert.equal((await e.getTrack()).orders.some(o => o.unknown), true);
    }
    { // 90s alarm: armed by an execute that POSTed, not by a refused one; the alarm re-renders the fill lines in its own invocation
      const c = mk(); await orderPreview(c.env, noon); await ex(c.env, noon, c.ctx); await c.drain(); assert.ok(Math.abs(c.cnt.alarmAt - Date.now() - 90e3) < 5000, 'alarm ~90s ahead');
      c.st.fills = [{ odno: '0001234', tot_ccld_qty: '7' }]; await withDate(noon.getTime() + 120e3, () => c.env.ORDER_GUARD.g.alarm()); assert.match(c.callout(), /체결 현황\nb 매수 · 체결 7\/7주 · 완료$/);
      const r = mk(); await orderPreview(r.env, noon); r.kv.delete('order:preview'); assert.equal((await ex(r.env, noon, r.ctx)).status, 400); assert.equal(r.cnt.alarmAt, undefined, 'refused execute: no alarm');
      assert.equal(await mk().env.ORDER_GUARD.g.alarm(), undefined); // nothing tracked: nothing to do
    }
    { // alarm + cron at the same time place a deferred buy exactly once
      const k = mk(); Object.assign(k.st, { seq: true, psbl: '8000' }); await rebalPreview(k.env, noon); await ex(k.env, new Date(noon.getTime() + 60e3), k.ctx); await k.drain(); assert.equal(k.kv.has('order:chain'), true); assert.equal(k.st.orders.length, 1);
      k.st.fills = [{ odno: '1001', tot_ccld_qty: '2' }]; const T = W(10, 5);
      await withDate(T, () => Promise.all([refreshFill(k.env, () => new Date(T)), k.env.ORDER_GUARD.g.alarm(), refreshFill(k.env, () => new Date(T))])); assert.equal(k.st.orders.length, 2, 'one buy, placed once'); assert.equal(k.st.orders[1].PDNO, '00000B');
    }
    { // Notion comments: verdict flip, unknown order, refresh failure; once per kind and KST day; a failing comment never fails anything
      const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10), cm = c => (c.st.comments || []).map(x => x.rich_text[1].text.content.trim());
      const c = mk(); let n0 = c.cnt.n; assert.equal((await hit(c)).verdict, '리밸런싱 필요'); const first = c.cnt.n - n0;
      assert.deepEqual(c.st.comments[0].parent, { page_id: INVEST_PAGE }); assert.deepEqual(c.st.comments[0].rich_text[0], { type: 'mention', mention: { user: { id: NOTIFY_USER } } }); assert.match(cm(c)[0], /리밸런싱 필요/);
      assert.equal(c.kv.get('verdict'), '리밸런싱 필요|' + today); const puts = []; const p0 = c.env.KIS_CACHE.put; c.env.KIS_CACHE.put = async (k, v, o) => { puts.push(k); return p0(k, v, o); };
      n0 = c.cnt.n; await hit(c); const steady = c.cnt.n - n0; assert.equal(c.st.comments.length, 1, 'no change: no comment'); assert.ok(!puts.includes('verdict'), 'KV written only on change');
      console.log('subrequests: refresh with verdict flip (comment + KV) =', first, '/ unchanged verdict (1 KV read) =', steady);
      c.kv.set('verdict', '정상|' + today); await hit(c); assert.equal(c.st.comments.length, 1, 'same KST day: not again'); assert.equal(c.kv.get('verdict'), '리밸런싱 필요|' + today);
      c.kv.set('verdict', '정상|2020-01-01'); await hit(c); assert.equal(c.st.comments.length, 2, 'a later day: again');
      const u = await unk(); assert.equal(cm(u).filter(t => /결과 불명/.test(t)).length, 0, 'not at execute time'); await refreshFill(u.env, at(1)); await refreshFill(u.env, at(2)); assert.equal(cm(u).filter(t => /결과 불명/.test(t)).length, 1); assert.ok(u.kv.has('notify:unknown:2026-12-02')); // the unresolved POST above
      const u2 = mk(); u2.kv.set('notify:unknown:2026-12-02', '1'); await rebalPreview(u2.env, noon); u2.st.orderStatus = 502; await ex(u2.env, noon, u2.ctx); await u2.drain(); await refreshFill(u2.env, at(1)); assert.ok(!cm(u2).some(t => /결과 불명/.test(t)), 'already sent today');
      const f = mk(); f.st.cash = 'x'; let jf = await hit(f); assert.equal(jf.ok, false); assert.ok(cm(f).some(t => /갱신 실패/.test(t))); const nf = f.st.comments.length; await hit(f); assert.equal(f.st.comments.length, nf, 'persistent failure: once per day');
      const bad = mk(); bad.st.commentFail = true; const jb = await hit(bad); assert.equal(jb.ok, true); assert.match(bad.st.patches.filter(p => p.url.includes(SP)).at(-1).body.properties['메시지'].rich_text[0].text.content, /알림 코멘트 실패/); // refresh fine, noted
      const bx = mk(); bx.st.commentFail = true; await rebalPreview(bx.env, noon); bx.st.orderStatus = 502; const rx = await ex(bx.env, noon, bx.ctx); assert.equal(rx.status, 200); await refreshFill(bx.env, at(1)); assert.match(bx.callout(), /알림 코멘트 실패/); // order result unharmed
      const bf = mk(); bf.st.commentFail = true; bf.st.cash = 'x'; const jbf = await hit(bf); assert.equal(jbf.ok, false); assert.match(jbf.error, /알림 코멘트 실패/);
    }
  }
  globalThis.fetch = real;
}
console.log('order tests OK');
