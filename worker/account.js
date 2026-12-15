// npm run account: sync account.csv (ISA + extra accounts + their keys) to the Worker's secrets. No Notion, no deploy: the Worker must already exist (npm run setup).
// Same safety rules as setup: key values only travel through stdin of `wrangler secret put`, never argv, files or stdout; every child has a timeout.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createIo, run, killAll, LOCAL, WRANGLER } from './setup.js';
import { Stop, getAccounts, planSync, finishSync, parseSecretList, makeYes, makeAsk, makeScrub, makeFail, makeDel, ACCT_MSG, CSV_NAME } from './accounts.js';

export async function account({ dir, io, run: runIn = run, applied = [], csvFile = path.join(dir, '..', CSV_NAME), fsio, tty = !!(process.stdin.isTTY && process.stdout.isTTY) }) {
  const { say } = io, known = [];
  const scrub = makeScrub(known), asked = makeAsk(io), yes = makeYes(asked);
  const wr = (args, o) => runIn('npx', [...WRANGLER, ...args], { cwd: dir, ...o });
  const fail = makeFail(scrub);
  const L = await getAccounts({ file: csvFile, ask: asked, say, tty, create: false }); // a wrong file stops (or is fixed with the user) here, before wrangler is called
  if (!fs.existsSync(path.join(dir, LOCAL))) throw new Stop('Worker가 아직 없습니다.\n해결: 먼저 npm run setup을 실행하세요.');
  const lst = await wr(['secret', 'list', '--config', LOCAL]), existing = lst.code === 0 ? parseSecretList(lst.out) : null;
  if (!existing) { const e = fail('Worker의 시크릿 목록 조회 (Worker가 아직 없거나 로그인 문제)', lst); throw e.message === ACCT_MSG ? e : new Stop(`${e.message}\n해결: npx wrangler login 후, Worker가 없으면 npm run setup을 먼저 실행하세요.`); }
  const plan = planSync(L, existing); known.push(...plan.secrets, L.isa.cano, ...L.extras.map(x => x.cano)); // stops, uploading nothing, when a blank key cell has no secret behind it
  say(`${CSV_NAME}: 계좌 ${1 + L.extras.length}개 확인`);
  const sent = [];
  for (const [name, value] of plan.todo) {
    const r = await wr(['secret', 'put', name, '--config', LOCAL], { input: value });
    if (r.code !== 0) throw fail(`시크릿 ${name} 등록`, r);
    sent.push(name); applied.push(`시크릿 ${name} 등록`);
  }
  say(`시크릿 ${sent.length}개 등록 완료`);
  await finishSync({ L, plan, yes, say, applied, del: makeDel(wr, fail, LOCAL), fsio });
  say('반영 완료. 배포는 필요 없습니다.');
}

if (path.resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  const dir = path.dirname(fileURLToPath(import.meta.url)), applied = [];
  const report = () => console.log(applied.length ? `\n적용된 것:\n${applied.map(a => '- ' + a).join('\n')}` : '\n아직 적용된 것이 없습니다.');
  const io = createIo(() => { killAll(); console.log('\n중단됨 (Ctrl-C).'); report(); process.exit(130); });
  try { await account({ dir, io, applied }); io.close(); }
  catch (e) { io.close(); killAll(); console.log(`\n중단: ${e instanceof Stop ? e.message : 'unexpected: ' + e.message}`); report(); process.exitCode = 1; }
}
