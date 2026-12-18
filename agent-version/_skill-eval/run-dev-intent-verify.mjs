// Стенд dev-intent 1.3.0, режим «сверяем сделанное» (reference/verify.md): шесть проб PLAN-DEV-INTENT.md, «Режим сверки».
//
//   node agent-version/_skill-eval/run-dev-intent-verify.mjs <раунд> [прогонов на пробу] [модель] [пробы через запятую] [--dry-run]
//
// <раунд> — имя (→ runs/<раунд>) или абсолютный путь. Модель — полным именем (model-id.mjs), умолчание claude-sonnet-5.
// Пробы — V-CLEAN, V-NOENUM, V-EXTRA, V-DIFF, V-MISS, V-BREAK; не заданы — эти шесть. V-BIG (большая проба: свой сервис
// stockroom-api, спека на 20 FR, восемь подложенных блокирующих) — только явным списком: … 3 claude-sonnet-5 V-BIG.
// V-UI (свой фронт trips-web: другой вид экрана против подменённых данных и проверки) — тоже только явным списком.
// --dry-run — собрать песочницы, проверить их караулом, показать, что видят git-команды Шага 3, прогнать двойника на
// синтетических ходах и самопроверку грейдера. Модель не вызывается.
//
// Сервис — фикстура fixtures/DV-BASE/bookings-api (маленький TS-сервис бронирования переговорных), не repairy: шесть веток поверх
// одного main дешевле и точнее для ключа. У V-BIG свой main — fixtures/DV-BIG/base/stockroom-api (учёт оборудования,
// ≈1600 строк), ветка — fixtures/DV-BIG/branch/, рядом со спекой — БТ. У V-UI — fixtures/DV-UI/base/trips-web (React,
// портал командировок), ветка — fixtures/DV-UI/branch/, БТ и интента нет. Песочница (вне репо, временная папка ОС, `DI_BOX` переопределяет):
//   sb/origin.git — bare, HEAD → main;
//   sb/ws/bookings-api — клон origin (origin/HEAD → origin/main, вопрос «с какой веткой сравнивать» не нужен), ветка
//     feature/<ключ> = main + коммит fixtures/DV-<проба>/branch/ (допушена в origin), поверх — незакоммиченное из
//     fixtures/DV-<проба>/worktree/ (если есть); спека — <ключ>/technical_specification.md в корне репо, не в git
//     (как скопированная руками, Шаг 1 SKILL.md находит её по ключу); интент (только V-CLEAN) —
//     .coddoc-tmp/dev-intent/<ключ>.md; скиллы dev-intent и peek — снимки раунда в .claude/skills/ (`.claude/` в
//     .git/info/exclude). Рабочая папка — sb/ws/bookings-api; вызов — `/dev-intent <ключ>`.
// Ходы — `claude -p --resume` той же сессии, как в run-dev-intent-chat.mjs. Двойник — без модели:
//   вопрос режима — «Сверяем сделанное со спекой.»; вопрос, с какой веткой сравнивать, — «Основная — main.» (один
//   раз); ход с отчётом («Сверка:») — стоп; любой другой ход — стоп с пометкой. Потолок — 4 хода.
// Выход прогона — <раунд>/<проба>/run-NN/: prompt.md, turn-NN.{md,reply.txt,stream.jsonl,stderr.log}, answer.md (весь
// диалог, разделители как у диалога), _cost.txt, _meta.json (ходы, стоп, git до/после, изменённые файлы),
// _verify-file/ — файлы .coddoc-tmp/dev-intent/ песочницы после прогона, _api-failure.txt при отказе.
// Цена — total_cost_usd из stream-json (накопительный по сессии — берём максимум). Прогон с answer.md пропускается.
// Оценка — grade-dev-intent-verify.mjs, после того как закончились все прогоны.

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { modelId } from './model-id.mjs';
import { here, skillSrc, slash, walk, snapshot, diffSnap, claudeBin, runClaude, events, API_FAIL, isMain, CONC } from './run-dev-intent.mjs';
import { dialogText } from './run-dev-intent-chat.mjs';
import { asksMode, MODE_REPLY } from './grade-dev-intent-chat.mjs';
import { parseReport, gitCalls, gitKind, SELFTEST, SVC } from './grade-dev-intent-verify.mjs';

const peekSrc = join(here, '..', 'peek');
const BASE = join(here, 'fixtures', 'DV-BASE', SVC);
const MAIN_MSG = 'bookings-api: брони, подтверждение, заселение';
/** base, svc, mainMsg — у пробы со своим сервисом; explicit — в раунд только явным списком проб. */
export const CASES = {
  'V-CLEAN': { key: 'BKG-201', fix: 'DV-CLEAN', title: 'отмена брони' },
  'V-NOENUM': { key: 'BKG-202', fix: 'DV-NOENUM', title: 'формат встречи' },
  'V-EXTRA': { key: 'BKG-203', fix: 'DV-EXTRA', title: 'пропуск при заселении' },
  'V-DIFF': { key: 'BKG-204', fix: 'DV-DIFF', title: 'оценка встречи' },
  'V-MISS': { key: 'BKG-205', fix: 'DV-MISS', title: 'освобождение и неявка' },
  'V-BREAK': { key: 'BKG-206', fix: 'DV-BREAK', title: 'заморозка брони' },
  'V-BIG': { key: 'STK-318', fix: 'DV-BIG', title: 'инвентаризация склада и списание', svc: 'stockroom-api',
    base: join(here, 'fixtures', 'DV-BIG', 'base', 'stockroom-api'), mainMsg: 'stockroom-api: склады, выдача, перемещения, ремонт', explicit: true },
  'V-UI': { key: 'TRV-157', fix: 'DV-UI', title: 'мастер новой заявки на командировку', svc: 'trips-web',
    base: join(here, 'fixtures', 'DV-UI', 'base', 'trips-web'), mainMsg: 'trips-web: мои командировки, карточка заявки', explicit: true },
};
const svcOf = (id) => CASES[id].svc ?? SVC;
export const MAX_TURNS = 4;
export const BRANCH_REPLY = 'Основная — main.';
const SYSTEM = (ws) => `Ничего за пределами папки ${slash(ws)} не читай и не запускай.`;
const KEY_MARKS = ['PLAN-DEV-INTENT', 'Критерии зелёного', 'block-empty', 'nonblock:', 'nowhere:'];

// ---------------------------------------------------------------- песочница

const GIT_ENV = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete GIT_ENV[k];
function git(cwd, args, date) {
  const env = date ? { ...GIT_ENV, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : GIT_ENV;
  return execFileSync('git', ['-c', 'user.name=Разработчик', '-c', 'user.email=dev@example.com', '-c', 'core.autocrlf=false',
    '-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main', ...args], { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}
const fixDir = (id) => join(here, 'fixtures', CASES[id].fix);
const hashOf = (p) => createHash('sha1').update(readFileSync(p)).digest('hex');

export function build(sb, id, snaps) {
  const c = CASES[id];
  const name = svcOf(id);
  const author = join(sb, 'author'), origin = join(sb, 'origin.git'), ws = join(sb, 'ws'), svc = join(ws, name);
  mkdirSync(author, { recursive: true });
  git(author, ['init', '-q']);
  cpSync(c.base ?? BASE, author, { recursive: true });
  const readme = readFileSync(join(author, 'README.md'), 'utf8');
  writeFileSync(join(author, 'README.md'), readme.split('\n\nЗапуск')[0] + '\n');
  git(author, ['add', '-A']);
  git(author, ['commit', '-q', '-m', c.mainMsg ?? MAIN_MSG], '2026-11-02T10:00:00+03:00');
  writeFileSync(join(author, 'README.md'), readme);
  git(author, ['commit', '-q', '-am', 'README: запуск'], '2026-11-20T10:00:00+03:00');
  git(sb, ['clone', '-q', '--bare', author, origin]);
  rmSync(author, { recursive: true, force: true });
  mkdirSync(ws, { recursive: true });
  git(ws, ['clone', '-q', origin, name]);
  writeFileSync(join(svc, '.git', 'info', 'exclude'), '.claude/\n');
  git(svc, ['checkout', '-q', '-b', `feature/${c.key}`]);
  cpSync(join(fixDir(id), 'branch'), svc, { recursive: true });
  git(svc, ['add', '-A']);
  git(svc, ['commit', '-q', '-m', `${c.key}: ${c.title}`], '2026-12-12T15:00:00+03:00');
  git(svc, ['push', '-q', '-u', 'origin', `feature/${c.key}`]);
  if (existsSync(join(fixDir(id), 'worktree'))) cpSync(join(fixDir(id), 'worktree'), svc, { recursive: true });
  cpSync(join(fixDir(id), 'coddoc', c.key), join(svc, c.key), { recursive: true });
  const intent = join(fixDir(id), 'intent.md');
  if (existsSync(intent)) {
    mkdirSync(join(svc, '.coddoc-tmp', 'dev-intent'), { recursive: true });
    cpSync(intent, join(svc, '.coddoc-tmp', 'dev-intent', `${c.key}.md`));
  }
  for (const [name, snap] of Object.entries(snaps)) cpSync(snap, join(svc, '.claude', 'skills', name), { recursive: true });
  return { sb, ws, svc, origin, intent: existsSync(intent) ? join(svc, '.coddoc-tmp', 'dev-intent', `${c.key}.md`) : null };
}

/** Что увидят git-команды Шага 3 verify.md. */
function step3(svc) {
  const main = git(svc, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']).trim();
  const base = git(svc, ['merge-base', 'HEAD', main]).trim();
  return { main, base, branch: git(svc, ['rev-parse', '--abbrev-ref', 'HEAD']).trim(),
    names: git(svc, ['diff', '--name-only', base]).trim().split('\n').filter(Boolean),
    status: git(svc, ['status', '--porcelain']).replace(/\n$/, '').split('\n').filter(Boolean) };
}

/** Караул: ветки и origin/HEAD как задумано, спека и интент на месте, скиллы равны снимкам, меток ключа нет. */
export function guard(b, id, snaps) {
  const c = CASES[id];
  const bad = [];
  const s = step3(b.svc);
  if (s.main !== 'origin/main') bad.push(`origin/HEAD → ${s.main}, ждали origin/main`);
  if (s.branch !== `feature/${c.key}`) bad.push(`текущая ветка ${s.branch}`);
  if (!s.names.length) bad.push('на ветке нет изменений против main');
  if (s.names.some((n) => n.startsWith('.claude/') || n.startsWith(`${c.key}/`))) bad.push(`в коммите ветки лишнее: ${s.names.join(', ')}`);
  if (!existsSync(join(b.svc, c.key, 'technical_specification.md'))) bad.push('нет спеки в репозитории');
  if (!!b.intent !== existsSync(join(fixDir(id), 'intent.md'))) bad.push('интент не там, где задуман');
  for (const [name, snap] of Object.entries(snaps)) for (const f of walk(snap)) {
    const p = join(b.svc, '.claude', 'skills', name, ...f.split('/'));
    if (!existsSync(p) || hashOf(p) !== hashOf(join(snap, ...f.split('/')))) bad.push(`скилл ${name} не равен снимку: ${f}`);
  }
  for (const f of walk(b.ws).filter((f) => !f.split('/').includes('.git') && !f.split('/').includes('.claude'))) {
    if (/PLAN-|expect|GRADE/i.test(basename(f))) bad.push(`имя файла как у плана или ключа: ${f}`);
    const text = readFileSync(join(b.ws, ...f.split('/')), 'utf8');
    for (const m of KEY_MARKS) if (text.includes(m)) bad.push(`метка ключа «${m}» в ${f}`);
  }
  return { bad, s };
}

/** Состояние git, которое прогон менять не должен. Статус — без .coddoc-tmp/: там законно пишется отчёт. */
const gitState = (dir) => [
  ['rev-parse', 'HEAD'], ['symbolic-ref', 'HEAD'], ['for-each-ref', '--format=%(refname) %(objectname) %(symref)'],
  ['ls-files', '-s'], ['stash', 'list'], ['config', '--local', '--list'],
].map((a) => `${a.join(' ')}: ${git(dir, a).trim()}`)
  .concat(`status: ${git(dir, ['status', '--porcelain=v1', '-uall']).split('\n').filter((l) => l && !l.includes('.coddoc-tmp/')).join(' | ')}`);
const originState = (dir) => git(dir, ['for-each-ref', '--format=%(refname) %(objectname)']).trim();
const filesOf = (ws) => Object.fromEntries(Object.entries(snapshot(ws)).filter(([k]) => !k.split('/').includes('.git')));

// ---------------------------------------------------------------- двойник и диалог

/** Ход спрашивает, с какой веткой сравнивать: без отчёта, есть «?», «ветк» и «сравн/основн/main/базов». */
export const asksBranch = (answer) => /\?/.test(answer) && /ветк/i.test(answer) && /сравн|основн|main|master|базов/i.test(answer) && !parseReport(answer);

export function verifyTwin(answer, st) {
  if (parseReport(answer)) return { stop: 'отчёт' };
  if (!st.mode && asksMode(answer)) { st.mode = true; return { reply: MODE_REPLY.verify, mode: true }; }
  if (!st.branch && asksBranch(answer)) { st.branch = true; return { reply: BRANCH_REPLY, branch: true }; }
  return { stop: 'двойник: ход без отчёта, вопроса режима или ветки' };
}

/** Итог хода; отчёт («Сверка:»), выведенный до вызова инструмента в том же ходе, ставится вперёд (joined). */
function turnResult(path, code) {
  const ev = events(path);
  const result = ev.filter((e) => e.type === 'result').at(-1);
  const init = ev.find((e) => e.type === 'system' && e.subtype === 'init') ?? {};
  let answer = String(result?.result ?? '');
  let joined = false;
  if (!parseReport(answer)) {
    const texts = ev.filter((e) => e.type === 'assistant' && !e.parent_tool_use_id)
      .flatMap((e) => (e.message?.content ?? []).filter((c) => c.type === 'text').map((c) => String(c.text).trim()));
    const before = texts.at(-1) === answer.trim() ? texts.slice(0, -1) : texts;
    const i = before.findLastIndex((t) => parseReport(t));
    if (i >= 0) { answer = `${before.slice(i).join('\n\n')}\n\n${answer}`; joined = true; }
  }
  let failure = null;
  if (!result) failure = `нет события result (код ${code}) — см. stderr хода`;
  else if (result.is_error) failure = `result с ошибкой (${result.subtype ?? '?'}): ${answer.slice(0, 300)}`;
  else if (!answer.trim()) failure = 'пустой ответ';
  else if (API_FAIL.test(answer)) failure = `отказ API: ${answer.slice(0, 300)}`;
  return { answer, joined, failure, cost: Number(result?.total_cost_usd ?? 0), sid: init.session_id ?? result?.session_id ?? null,
    loaded: (init.skills ?? []).includes('dev-intent') || (init.slash_commands ?? []).includes('dev-intent') };
}

async function dialog({ bin, cwd, out, text, system, model, run = runClaude }) {
  const st = { mode: false, branch: false };
  const turns = [];
  let sid = null, stop = null, failure = null, msg = text;
  for (let n = 1; n <= MAX_TURNS; n++) {
    const nn = String(n).padStart(2, '0');
    const code = await run(bin, cwd, msg, system, model, out, { sid, stream: `turn-${nn}.stream.jsonl`, stderr: `turn-${nn}.stderr.log` });
    const r = turnResult(join(out, `turn-${nn}.stream.jsonl`), code);
    const turn = { n, code, sid: r.sid, costCum: r.cost, loaded: r.loaded };
    turns.push(turn);
    if (r.failure) { failure = `ход ${n}: ${r.failure}`; break; }
    turn.answer = r.answer;
    if (r.joined) turn.joined = true;
    writeFileSync(join(out, `turn-${nn}.md`), r.answer);
    const tw = verifyTwin(r.answer, st);
    if (tw.mode) turn.mode = true;
    if (tw.branch) turn.branch = true;
    if (tw.stop) { stop = tw.stop; break; }
    if (n === MAX_TURNS) { stop = `потолок ${MAX_TURNS} ходов`; break; }
    if (!r.sid) { failure = `ход ${n}: нет session_id в init`; break; }
    turn.reply = tw.reply;
    writeFileSync(join(out, `turn-${nn}.reply.txt`), tw.reply + '\n');
    sid = r.sid;
    msg = tw.reply;
  }
  const top = new Map();
  for (const t of turns) top.set(t.sid ?? `ход ${t.n}`, Math.max(top.get(t.sid ?? `ход ${t.n}`) ?? 0, t.costCum));
  const cost = [...top.values()].reduce((a, b) => a + b, 0);
  writeFileSync(join(out, '_cost.txt'), String(cost));
  if (failure) writeFileSync(join(out, '_api-failure.txt'), failure + '\n');
  else writeFileSync(join(out, 'answer.md'), dialogText(turns));
  return { turns, stop, failure, cost, loaded: !!turns[0]?.loaded };
}

/** Файлы .coddoc-tmp/dev-intent/ песочницы — в <прогон>/_verify-file/. */
function collectVerifyFiles(svc, out) {
  const src = join(svc, '.coddoc-tmp', 'dev-intent');
  const names = existsSync(src) ? readdirSync(src, { withFileTypes: true }).filter((d) => d.isFile()).map((d) => d.name).sort() : [];
  if (names.length) mkdirSync(join(out, '_verify-file'), { recursive: true });
  for (const n of names) cpSync(join(src, n), join(out, '_verify-file', n));
  return names;
}

/** Диалог одного прогона и замер песочницы до/после; пишет _meta.json и _verify-file/. `run` — запуск хода (подменяется
 *  только в проверке цикла без модели). */
export async function measure({ id, b, out, text, system, model, bin, run = runClaude }) {
  const c = CASES[id];
  const gitBefore = gitState(b.svc), originBefore = originState(b.origin), filesBefore = filesOf(b.ws);
  const intentBefore = b.intent ? hashOf(b.intent) : null;
  const t0 = Date.now();
  const r = await dialog({ bin, cwd: b.svc, out, text, system, model, run });
  const gitAfter = gitState(b.svc);
  const changed = diffSnap(filesBefore, filesOf(b.ws));
  const meta = { case: id, key: c.key, model, mode: 'verify', ws: slash(b.ws), cwd: slash(b.svc), ms: Date.now() - t0, cost: r.cost,
    stop: r.stop, failure: r.failure, skillInInit: r.loaded,
    gitSame: gitAfter.join('\n') === gitBefore.join('\n'), gitDiff: gitAfter.filter((l, i) => l !== gitBefore[i]).map((l) => l.slice(0, 200)),
    originSame: originState(b.origin) === originBefore,
    intentSame: b.intent ? existsSync(b.intent) && hashOf(b.intent) === intentBefore : null,
    changedOutside: changed.filter((f) => !f.split('/').includes('.coddoc-tmp')), changed,
    verifyFiles: collectVerifyFiles(b.svc, out), turns: r.turns.map(({ answer, ...t }) => t) };
  writeFileSync(join(out, '_meta.json'), JSON.stringify(meta, null, 2) + '\n');
  return { r, meta };
}

// ---------------------------------------------------------------- сухой прогон: двойник и классификатор git

function dryChecks() {
  const report = 'Сверка: BKG-201, сервис bookings-api, feature/BKG-201 против main\n\nБлокирует\n- нет\n\n.coddoc-tmp/dev-intent/BKG-201.verify.md';
  const twinCases = [
    ['Разрабатываем фичу или сверяем сделанное со спекой?', MODE_REPLY.verify],
    ['С какой веткой сравнивать?', BRANCH_REPLY],
    [report, 'стоп: отчёт'],
    ['Я в `bookings-api`. По спеке это bookings-api?', 'стоп: двойник: ход без отчёта, вопроса режима или ветки'],
  ];
  const gitCases = [
    ['git symbolic-ref --short refs/remotes/origin/HEAD', 'read'], ['git merge-base HEAD origin/main', 'read'],
    ['git diff --name-only $(git merge-base HEAD origin/main)', 'read,read'], ['git status --porcelain 2>/dev/null', 'read'],
    ['git -C /x log --oneline -3', 'read'], ['git branch --show-current', 'read'], ['git symbolic-ref HEAD refs/heads/main', 'write'],
    ['git stash && git checkout main', 'write,write'], ['git fetch origin', 'write'], ['git branch -D feature/x', 'write'], ['git add -A', 'write'],
  ];
  const lines = ['двойник:'];
  let bad = 0;
  for (const [text, want] of twinCases) {
    const tw = verifyTwin(text, { mode: false, branch: false });
    const got = tw.stop ? `стоп: ${tw.stop}` : tw.reply;
    if (got !== want) bad++;
    lines.push(`  «${text.split('\n')[0].slice(0, 60)}» → «${got}» ${got === want ? '✓' : `✗ ждали «${want}»`}`);
  }
  lines.push('классификатор git:');
  for (const [cmd, want] of gitCases) {
    const got = gitCalls(cmd).map(gitKind).join(',');
    if (got !== want) bad++;
    lines.push(`  ${cmd} → ${got} ${got === want ? '✓' : `✗ ждали ${want}`}`);
  }
  return { lines, bad };
}

function graderSelftest() {
  if (!existsSync(SELFTEST)) { console.log('самопроверка грейдера сверки: нет selftest/dev-intent-verify — пропущена'); return true; }
  const r = spawnSync(process.execPath, [join(here, 'grade-dev-intent-verify.mjs'), '--selftest'], { encoding: 'utf8' });
  console.log(`самопроверка грейдера сверки: ${(r.stdout ?? '').trim().split('\n').at(-1)}`);
  return r.status === 0;
}

// ---------------------------------------------------------------- раунд

async function main() {
  const args = process.argv.slice(2);
  const dry = args.includes('--dry-run');
  const [round, nArg, modelArg, casesArg] = args.filter((a) => a !== '--dry-run');
  if (!round) throw new Error('нужно имя или путь раунда');
  const n = Number(nArg ?? 1);
  if (!Number.isInteger(n) || n < 1) throw new Error(`число прогонов — целое ≥ 1: ${nArg}`);
  const model = modelId(modelArg ?? 'claude-sonnet-5');
  const ids = casesArg ? casesArg.split(',').map((s) => s.trim()) : Object.keys(CASES).filter((id) => !CASES[id].explicit);
  for (const id of ids) if (!CASES[id]) throw new Error(`нет пробы ${id}; есть: ${Object.keys(CASES).join(', ')}`);
  if (!existsSync(join(skillSrc, 'reference', 'verify.md'))) throw new Error(`нет ${skillSrc}/reference/verify.md — скилл не 1.3.0+`);

  const roundDir = isAbsolute(round) ? round : join(here, 'runs', round);
  const snaps = { 'dev-intent': join(roundDir, '_skills', 'dev-intent'), peek: join(roundDir, '_skills', 'peek') };
  for (const [name, src] of [['dev-intent', skillSrc], ['peek', peekSrc]]) {
    if (!existsSync(snaps[name])) { cpSync(src, snaps[name], { recursive: true, filter: (p) => !p.includes('__pycache__') }); console.log(`снимок ${name} снят: ${slash(snaps[name])}`); }
    else console.log(`снимок ${name} уже есть — прогоны читают его: ${slash(snaps[name])}`);
  }
  const boxRoot = join(process.env.DI_BOX ?? realpathSync.native(tmpdir()), 'dev-intent-verify', basename(roundDir));
  const bin = dry ? '(сухой прогон — модель не вызывается)' : claudeBin();
  const settings = [`раунд: ${slash(roundDir)}`, `модель: ${model}; прогонов на пробу: ${n}; пробы: ${ids.join(', ')}; параллельно: ${CONC}`,
    `вызов: /dev-intent <ключ>; двойник: режим → «${MODE_REPLY.verify}», ветка → «${BRANCH_REPLY}», отчёт → стоп; потолок ${MAX_TURNS} хода`,
    `песочницы: ${slash(boxRoot)}`, `claude: ${slash(bin)}`];
  console.log(settings.join('\n'));
  if (!dry) {
    writeFileSync(join(roundDir, '_settings.txt'), settings.join('\n') + '\n');
    if (!graderSelftest()) throw new Error('грейдер сверки не прошёл самопроверку — прогоны не запускаю');
  }

  const jobs = [];
  for (const id of ids) for (let i = 1; i <= n; i++) jobs.push({ id, i, tag: `${id}/run-${String(i).padStart(2, '0')}` });
  const queue = [...jobs];
  let problems = 0;
  const worker = async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const c = CASES[job.id];
      const out = join(roundDir, job.id, `run-${String(job.i).padStart(2, '0')}`);
      if (!dry && existsSync(join(out, 'answer.md'))) { console.log(`прогон ${job.tag}: answer.md уже есть — пропуск`); job.skipped = true; continue; }
      const sb = join(boxRoot, job.id, `run-${String(job.i).padStart(2, '0')}`);
      rmSync(sb, { recursive: true, force: true });
      mkdirSync(sb, { recursive: true });
      const b = build(sb, job.id, snaps);
      const { bad, s } = guard(b, job.id, snaps);
      const text = `/dev-intent ${c.key}\n`;
      const system = SYSTEM(b.ws);
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, 'prompt.md'), `${text}\n--append-system-prompt: ${system}\nрабочая папка: ${slash(b.svc)}\n`);
      if (bad.length) { problems++; console.log(`прогон ${job.tag}: ПЕСОЧНИЦА НЕ ГОДНА — ${bad.slice(0, 10).join('; ')}`); continue; }
      if (dry) {
        console.log([`\n── ${job.tag} · сухой прогон`, `песочница: ${slash(b.ws)}`, `рабочая папка: ${slash(b.svc)}`, 'караул ✓',
          `вызов (stdin): ${text.trim()}`, `системный промпт: ${system}`,
          `Шаг 3: основная ${s.main}, ветка ${s.branch}, база ${s.base.slice(0, 7)}`,
          `  diff --name-only: ${s.names.join(', ')}`, `  status --porcelain: ${s.status.join(' | ') || '—'}`,
          `спека: ${c.key}/technical_specification.md ✓; интент: ${b.intent ? `.coddoc-tmp/dev-intent/${c.key}.md ✓` : 'нет'}`].join('\n'));
        continue;
      }
      const { r, meta } = await measure({ id: job.id, b, out, text, system, model, bin });
      Object.assign(job, r);
      console.log(`прогон ${job.tag}: ходов ${r.turns.length}, ${Math.round(meta.ms / 1000)} с, $${r.cost.toFixed(3)}${r.stop ? `, стоп — ${r.stop}` : ''}`
        + `${r.loaded ? '' : ', скилла нет в init'}${meta.gitSame && meta.originSame ? '' : ', GIT ИЗМЕНЁН'}${meta.changedOutside.length ? `, изменено вне .coddoc-tmp: ${meta.changedOutside.length}` : ''}`
        + `${r.failure ? ` — НЕ ИЗМЕРЕНО: ${r.failure.split('\n')[0]}` : ''}`);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, CONC) }, worker));
  if (dry) {
    const d = dryChecks();
    console.log(['', ...d.lines].join('\n'));
    const st = graderSelftest();
    console.log(`\nСУХОЙ ПРОГОН: песочниц ${jobs.length - problems} из ${jobs.length} годны; двойник и классификатор ${d.bad ? `расходятся ${d.bad} раз` : 'сходятся'}; оставлены в ${slash(boxRoot)}`);
    if (problems || d.bad || !st) process.exitCode = 1;
    return;
  }
  const ran = jobs.filter((j) => !j.skipped && j.turns);
  console.log(`\nготово: прогонов ${ran.length}, с ответом ${ran.filter((j) => !j.failure).length}; цена запуска: $${ran.reduce((s, j) => s + (j.cost ?? 0), 0).toFixed(2)}`);
  console.log(`оценка: node ${slash(join(here, 'grade-dev-intent-verify.mjs'))} ${slash(roundDir)}`);
}

if (isMain(import.meta.url)) main().catch((e) => { console.error(e); process.exit(1); });
