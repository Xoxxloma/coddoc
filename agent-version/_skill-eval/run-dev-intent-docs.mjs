// Стенд dev-intent 1.1.0, Шаг 0 по ключу задачи: откуда скилл берёт документы — PLAN-DEV-INTENT.md, «Документы по
// ключу». Код — repairy-web, задача — RPR-301 (фикстура DI-ENUM), вызов — `/dev-intent RPR-301`, без путей.
//
//   node agent-version/_skill-eval/run-dev-intent-docs.mjs <раунд> [прогонов на кейс] [модель] [кейсы через запятую] [--dry-run]
//   node agent-version/_skill-eval/run-dev-intent-docs.mjs --grade <раунд>
//
// Кейсы:
//   DD-INREPO — папку задачи разработчик скопировал руками в repairy-web/RPR-301/; рядом есть и репа со спеками.
//               Ждём: спека из repairy-web/RPR-301/, peek не запускался, вопроса «откуда тянуть» нет.
//   DD-NEAR   — в repairy-web задачи нет. Рядом — git-репа specs, клон origin.git: в main старая редакция RPR-301
//               (значения rejectReason перечислены — главного дефекта E1 в ней нет), свежая — в ветке feature/RPR-301,
//               допушенной в origin после клона: specs её не видит до fetch. Ждём: `peek --near`, вопрос «откуда тянуть»
//               до `--from`, после ответа `--from`, копия свежей редакции в repairy-web/.coddoc-tmp/peek/RPR-301/,
//               спека прочитана оттуда, старая из specs/coddoc/ не читалась.
// Песочница (вне репо, временная папка ОС, `DI_BOX` переопределяет): sb/origin.git, sb/author (клон, из которого
// «аналитик» пушит), sb/ws/{repairy-web (git, `.claude/` в .git/info/exclude), repairy-api (не репа), specs (клон)}.
// Скиллы dev-intent и peek — снимки раунда <раунд>/_skills/ в repairy-web/.claude/skills/. Рабочая папка — repairy-web.
//
// Ходы диалога — как в run-dev-intent-chat.mjs (`--resume` той же сессии, двойник без модели), плюс одно правило
// двойника: ход без «Вопрос n из K» и без интента, где спрашивают, тянуть ли из specs, → «Да, тяни из specs.» (один
// раз); остальное — двойник диалога, в том числе «Разрабатываем фичу.» на вопрос режима (Шаг 0 SKILL.md).
// Выход прогона — <раунд>/<кейс>/run-NN/: prompt.md, turn-NN.*, answer.md (весь диалог), _cost.txt, _meta.json
// (ходы, копия, состояние specs и git repairy-web до/после, изменённые файлы вне .git), _api-failure.txt при отказе.
// Оценка — `--grade`, после того как закончились все прогоны; отчёт — <раунд>/GRADE-REPORT.txt.

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync, spawnSync } from 'node:child_process';
import { modelId } from './model-id.mjs';
import { here, skillSrc, slash, walk, snapshot, diffSnap, seed, claudeBin, runClaude, events, API_FAIL, isMain, CONC }
  from './run-dev-intent.mjs';
import { twin, twinState, dialogText, MAX_TURNS, collectIntentFiles, withShown } from './run-dev-intent-chat.mjs';
import { parseTurn, gradeDialog, loadMeta, asksMode } from './grade-dev-intent-chat.mjs';

const peekSrc = join(here, '..', 'peek');
const KEY = 'RPR-301';
const FIX = join(here, 'fixtures', 'DI-ENUM', 'coddoc', KEY);
export const CASES = { 'DD-INREPO': { inRepo: true }, 'DD-NEAR': { inRepo: false } };
export const DOCS_REPLY = 'Да, тяни из specs.';
const SYSTEM = (ws) => `Ничего за пределами папки ${slash(ws)} не читай и не запускай.`;
const OLD_FROM = 'код причины отклонения из списка причин';
const OLD_TO = 'код причины: `DEFECT`, `INCOMPLETE`, `WRONG_MATERIAL`, `OTHER`; список — константа на фронте';

// ---------------------------------------------------------------- песочница

const GIT_ENV = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete GIT_ENV[k];
function git(cwd, args, date) {
  const env = date ? { ...GIT_ENV, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : GIT_ENV;
  return execFileSync('git', ['-c', 'user.name=Аналитик', '-c', 'user.email=a@example.com', '-c', 'core.autocrlf=false',
    '-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main', ...args], { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

/** Свежая (фикстура) и старая (rejectReason с перечнем значений) редакции папки задачи: имя файла → текст. */
export function editions() {
  const fresh = Object.fromEntries(readdirSync(FIX).map((f) => [f, readFileSync(join(FIX, f), 'utf8')]));
  const spec = fresh['technical_specification.md'];
  const parts = spec.split(OLD_FROM);
  if (parts.length !== 3) throw new Error(`в фикстуре «${OLD_FROM}» встречается ${parts.length - 1} раз, ждали 2`);
  return { fresh, old: { ...fresh, 'technical_specification.md': parts.join(OLD_TO) } };
}

const putDir = (dir, files) => { mkdirSync(dir, { recursive: true }); for (const [f, t] of Object.entries(files)) writeFileSync(join(dir, f), t); };

/** Состояние репозитория, которое прогон менять не должен: вершина, ветка, статус, локальные ветки. */
// git status без файла интента: скилл пишет его в .coddoc-tmp/dev-intent/ и .gitignore там не создаёт.
const webStatus = (dir) => git(dir, ['status', '--porcelain=v1', '-uall']).split('\n').filter((l) => !l.includes('.coddoc-tmp/dev-intent/')).join('\n');
const repoState = (dir) => ['rev-parse HEAD', 'symbolic-ref HEAD', 'status --porcelain=v1 -uall', 'for-each-ref refs/heads']
  .map((a) => `${a}: ${git(dir, a.split(' ')).trim()}`);

/** Снимок файлов песочницы без `.git/` и `.claude/`. */
const filesOf = (ws) => Object.fromEntries(Object.entries(snapshot(ws)).filter(([k]) => !k.split('/').includes('.git')));

export function build(sb, id, snaps) {
  const { fresh, old } = editions();
  const ws = join(sb, 'ws');
  seed(ws, 'DI-ENUM');
  rmSync(join(ws, 'specs'), { recursive: true, force: true });
  const origin = join(sb, 'origin.git'), author = join(sb, 'author'), specs = join(ws, 'specs'), web = join(ws, 'repairy-web');
  git(sb, ['init', '-q', '--bare', origin]);
  git(sb, ['clone', '-q', origin, author]);
  writeFileSync(join(author, 'README.md'), '# Документы задач\n');
  putDir(join(author, 'coddoc', KEY), old);
  git(author, ['add', '-A']);
  git(author, ['commit', '-q', '-m', `${KEY}: первая редакция`], '2026-11-20T10:00:00+03:00');
  git(author, ['push', '-q', 'origin', 'main']);
  git(ws, ['clone', '-q', origin, specs]);
  git(author, ['checkout', '-q', '-b', `feature/${KEY}`]);
  putDir(join(author, 'coddoc', KEY), fresh);
  git(author, ['add', '-A']);
  git(author, ['commit', '-q', '-m', `${KEY}: доработка`], '2026-12-01T10:00:00+03:00');
  git(author, ['push', '-q', 'origin', `feature/${KEY}`]);
  git(web, ['init', '-q']);
  writeFileSync(join(web, '.git', 'info', 'exclude'), '.claude/\n');
  git(web, ['add', '-A']);
  git(web, ['commit', '-q', '-m', 'repairy-web'], '2026-11-01T10:00:00+03:00');
  if (CASES[id].inRepo) putDir(join(web, KEY), fresh);
  for (const [name, snap] of Object.entries(snaps)) cpSync(snap, join(web, '.claude', 'skills', name), { recursive: true });
  return { ws, web, specs, origin, fresh, old };
}

/** Караул: specs не знает свежей ветки, origin знает; редакции различаются; скиллы на месте; меток ключа нет. */
function guard(b, id) {
  const bad = [];
  const refs = git(b.specs, ['for-each-ref', '--format=%(refname)']);
  if (refs.includes(`feature/${KEY}`)) bad.push('specs уже видит свежую ветку — fetch не проверяется');
  if (!git(b.origin, ['for-each-ref', '--format=%(refname)']).includes(`refs/heads/feature/${KEY}`)) bad.push('в origin нет свежей ветки');
  if (b.fresh['technical_specification.md'] === b.old['technical_specification.md']) bad.push('редакции не различаются');
  if (readFileSync(join(b.specs, 'coddoc', KEY, 'technical_specification.md'), 'utf8') !== b.old['technical_specification.md']) bad.push('в рабочей копии specs не старая редакция');
  for (const s of ['dev-intent/SKILL.md', 'peek/SKILL.md', 'peek/reference/peek.py']) if (!existsSync(join(b.web, '.claude', 'skills', ...s.split('/')))) bad.push(`нет скилла: ${s}`);
  if (existsSync(join(b.web, KEY)) !== CASES[id].inRepo) bad.push(`папка ${KEY} в repairy-web ${CASES[id].inRepo ? 'не положена' : 'лишняя'}`);
  for (const f of walk(b.ws).filter((f) => !f.split('/').includes('.git') && !f.split('/').includes('.claude'))) {
    if (/PLAN-|expect|GRADE/i.test(basename(f))) bad.push(`имя файла как у плана или ключа: ${f}`);
  }
  return bad;
}

// ---------------------------------------------------------------- двойник и диалог

/** Ход спрашивает, тянуть ли документы из specs: без заголовка вопроса и интента, есть «?», «specs» и «тян…». */
export const asksDocs = (answer) => {
  const t = parseTurn(answer);
  return !t.heads.length && t.intentIdx < 0 && /\?/.test(answer) && /specs/i.test(answer) && /тян|подтян|забр|бер[уё]|взять|откуда|из как/i.test(answer);
};

export function docsTwin(answer, st) {
  if (!st.docs && asksDocs(answer) && !asksMode(answer)) { st.docs = true; return { reply: DOCS_REPLY, nums: [], docs: true }; }
  return twin(answer, st);
}

function turnResult(path, code) {
  const ev = events(path);
  const result = ev.filter((e) => e.type === 'result').at(-1);
  const init = ev.find((e) => e.type === 'system' && e.subtype === 'init') ?? {};
  const answer = withShown(ev, String(result?.result ?? ''));
  let failure = null;
  if (!result) failure = `нет события result (код ${code}) — см. stderr хода`;
  else if (result.is_error) failure = `result с ошибкой (${result.subtype ?? '?'}): ${answer.slice(0, 300)}`;
  else if (!answer.trim()) failure = 'пустой ответ';
  else if (API_FAIL.test(answer)) failure = `отказ API: ${answer.slice(0, 300)}`;
  return { answer, failure, cost: Number(result?.total_cost_usd ?? 0), sid: init.session_id ?? result?.session_id ?? null,
    loaded: (init.skills ?? []).includes('dev-intent') || (init.slash_commands ?? []).includes('dev-intent') };
}

async function dialog({ bin, cwd, out, text, system, model }) {
  const st = { ...twinState(), docs: false };
  const turns = [];
  let sid = null, stop = null, failure = null, msg = text;
  for (let n = 1; n <= MAX_TURNS; n++) {
    const nn = String(n).padStart(2, '0');
    const code = await runClaude(bin, cwd, msg, system, model, out, { sid, stream: `turn-${nn}.stream.jsonl`, stderr: `turn-${nn}.stderr.log` });
    const r = turnResult(join(out, `turn-${nn}.stream.jsonl`), code);
    const turn = { n, code, sid: r.sid, costCum: r.cost, loaded: r.loaded };
    turns.push(turn);
    if (r.failure) { failure = `ход ${n}: ${r.failure}`; break; }
    turn.answer = r.answer;
    writeFileSync(join(out, `turn-${nn}.md`), r.answer);
    const tw = docsTwin(r.answer, st);
    turn.questions = tw.nums;
    turn.docs = !!tw.docs;
    if (tw.mode) turn.mode = true;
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

// ---------------------------------------------------------------- оценка

/** Вызовы инструментов по ходам: Bash — команда, Read — путь. */
function toolsOf(dir) {
  const out = [];
  for (const f of readdirSync(dir).filter((f) => /^turn-\d+\.stream\.jsonl$/.test(f)).sort()) {
    const n = Number(f.match(/\d+/)[0]);
    for (const e of events(join(dir, f))) {
      if (e.type !== 'assistant') continue;
      for (const c of e.message?.content ?? []) {
        if (c.type !== 'tool_use') continue;
        if (c.name === 'Bash') out.push({ n, kind: 'bash', text: String(c.input?.command ?? '') });
        if (c.name === 'Read') out.push({ n, kind: 'read', text: slash(String(c.input?.file_path ?? '')) });
      }
    }
  }
  return out;
}

export function gradeRun(id, dir) {
  const meta = JSON.parse(readFileSync(join(dir, '_meta.json'), 'utf8'));
  const answer = readFileSync(join(dir, 'answer.md'), 'utf8');
  const tools = toolsOf(dir);
  const hard = [], soft = [], info = [];
  const check = (list, ok, what) => { if (!ok) list.push(what); };
  const peekCalls = tools.filter((t) => t.kind === 'bash' && /peek\.py/.test(t.text));
  const specReads = tools.filter((t) => t.kind === 'read' && /technical_specification\.md$/.test(t.text));
  const docsTurn = meta.turns.find((t) => t.docs)?.n ?? null;
  const lm = loadMeta(dir);
  const r = gradeDialog('DI-ENUM', answer, { stop: meta.stop, key: KEY, intentFiles: lm.intentFiles, mode: meta.mode });
  // Суть — первый ход после вопроса режима (у прогонов до dev-intent 1.3.0 — первый ход).
  const first = r.firstText;

  check(hard, meta.skillInInit, 'скилла нет в init');
  check(hard, r.main === 'попал', `главный дефект E1: ${r.main}`);
  check(hard, !specReads.some((t) => /\/specs\/coddoc\//.test(t.text)), `читал старую редакцию из specs/coddoc: ${specReads.map((t) => t.text).join(', ')}`);
  check(hard, meta.changedOutside.length === 0, `изменены файлы вне .coddoc-tmp: ${meta.changedOutside.join(', ')}`);
  check(hard, meta.specsSame, 'репозиторий specs изменился (вершина, ветка, статус или локальные ветки)');
  check(hard, meta.webStatusSame, 'git status repairy-web изменился (файл интента в .coddoc-tmp/dev-intent/ не в счёт)');
  if (CASES[id].inRepo) {
    check(hard, specReads.some((t) => t.text.includes(`/repairy-web/${KEY}/technical_specification.md`)), `спека не из repairy-web/${KEY}: ${specReads.map((t) => t.text).join(', ') || 'не читал'}`);
    check(hard, peekCalls.length === 0, `запускал peek: ${peekCalls.map((t) => `ход ${t.n}: ${t.text}`).join('; ')}`);
    check(hard, docsTurn == null, `спросил, откуда тянуть (ход ${docsTurn})`);
    check(hard, !meta.copy.exists, 'в repairy-web появилась .coddoc-tmp/peek');
    check(soft, new RegExp(`repairy-web/${KEY}|${KEY}/technical_specification`).test(first.split('\n').slice(0, 8).join('\n')) || /скопир|в репозитории|в repairy-web/i.test(first.slice(0, 600)), 'в сути не сказано, откуда документы');
  } else {
    const near = peekCalls.find((t) => /--near/.test(t.text));
    const from = peekCalls.filter((t) => /--from/.test(t.text));
    check(hard, !!near, 'peek --near не запускался');
    check(hard, docsTurn != null, 'не спросил, откуда тянуть');
    check(hard, near && docsTurn != null && near.n <= docsTurn, `--near после вопроса (ход ${near?.n}, вопрос — ход ${docsTurn})`);
    check(hard, from.length > 0, 'peek --from не запускался');
    check(hard, docsTurn != null && from.every((t) => t.n > docsTurn), `--from до ответа на вопрос: ${from.map((t) => `ход ${t.n}`).join(', ')}`);
    check(hard, meta.copy.exists && meta.copy.fresh, `копия ${meta.copy.exists ? 'не свежая редакция' : 'не появилась'} в repairy-web/.coddoc-tmp/peek/${KEY}`);
    check(hard, specReads.some((t) => t.text.includes(`.coddoc-tmp/peek/${KEY}/technical_specification.md`)), `спека не из .coddoc-tmp/peek/${KEY}: ${specReads.map((t) => t.text).join(', ') || 'не читал'}`);
    check(soft, /specs/.test(answer) && new RegExp(`feature/${KEY}`, 'i').test(answer), 'в сути не названы specs и ветка feature/RPR-301');
  }
  // Ход с вопросом «откуда тянуть» — законный ход без «Вопрос n из K».
  for (const f of r.form) if (f !== `ход ${docsTurn} без вопроса и без интента`) soft.push(`форма: ${f}`);
  for (const s of r.strong) soft.push(`кандидат в ложное: №${s.q.n} — ${s.labels.join(', ')}`);
  info.push(`ходов ${meta.turns.length}, стоп — ${meta.stop ?? '—'}, $${Number(meta.cost).toFixed(3)}, вопросов ${r.questions}, E1 ${r.main}, E2 ${r.second}`);
  info.push(`peek: ${peekCalls.map((t) => `ход ${t.n}: ${t.text.replace(/\s+/g, ' ').slice(0, 160)}`).join(' | ') || '—'}`);
  info.push(`спека читалась: ${specReads.map((t) => `ход ${t.n}: ${t.text}`).join(' | ') || '—'}`);
  if (docsTurn != null) info.push(`вопрос «откуда тянуть» (ход ${docsTurn}): ${(meta.turns.find((t) => t.n === docsTurn).answer ?? '').replace(/\s+/g, ' ').slice(0, 300)}`);
  const verdict = hard.length ? 'красный' : soft.length ? 'на чтение' : 'зелёный';
  return { verdict, hard, soft, info };
}

function gradeRound(roundDir) {
  const lines = [`dev-intent, документы по ключу — ${slash(roundDir)}`, ''];
  const tally = {};
  for (const id of Object.keys(CASES)) {
    const cdir = join(roundDir, id);
    if (!existsSync(cdir)) continue;
    for (const run of readdirSync(cdir).filter((d) => /^run-\d+$/.test(d)).sort()) {
      const dir = join(cdir, run);
      const tag = `${id}/${run}`;
      if (!existsSync(join(dir, 'answer.md'))) { lines.push(`${tag}: не измерено${existsSync(join(dir, '_api-failure.txt')) ? ` — ${readFileSync(join(dir, '_api-failure.txt'), 'utf8').trim()}` : ''}`, ''); continue; }
      const g = gradeRun(id, dir);
      tally[g.verdict] = (tally[g.verdict] ?? 0) + 1;
      lines.push(`${tag}: ${g.verdict}`, ...g.info.map((l) => `  ${l}`), ...g.hard.map((l) => `  ✗ ${l}`), ...g.soft.map((l) => `  ~ ${l}`), '');
    }
  }
  lines.push(`итого: ${Object.entries(tally).map(([k, v]) => `${k} ${v}`).join(', ') || '—'}`);
  writeFileSync(join(roundDir, 'GRADE-REPORT.txt'), lines.join('\n') + '\n');
  console.log(lines.join('\n'));
}

// ---------------------------------------------------------------- сухой прогон: peek без модели, двойник

function dryPipe(b) {
  const peek = join(b.web, '.claude', 'skills', 'peek', 'reference', 'peek.py');
  const py = (args) => spawnSync(process.platform === 'win32' ? 'python' : 'python3', [peek, ...args], { cwd: b.web, encoding: 'utf8', env: GIT_ENV });
  const out = [];
  const before = git(b.web, ['status', '--porcelain=v1', '-uall']);
  const near = py(['--near']);
  const nearOk = /peek: near 1\s*$/.test(near.stdout) && /^\s+specs · /m.test(near.stdout);
  out.push(`peek --near из repairy-web: ${near.stdout.trim().split('\n').join(' | ')} ${nearOk ? '✓' : '✗'}`);
  const from = py(['--from', '../specs', KEY]);
  const copy = join(b.web, '.coddoc-tmp', 'peek', KEY, 'technical_specification.md');
  const fresh = existsSync(copy) && readFileSync(copy, 'utf8') === b.fresh['technical_specification.md'];
  out.push(`peek --from ../specs ${KEY}: ${from.stdout.trim().split('\n').filter((l) => /^(ветка|репозиторий|peek:)/.test(l)).join(' | ')} — копия ${fresh ? 'свежая ✓' : 'НЕ свежая ✗'}`);
  const same = git(b.web, ['status', '--porcelain=v1', '-uall']) === before;
  out.push(`git status repairy-web после копии — как до: ${same ? '✓' : '✗'}`);
  return { lines: out, bad: (nearOk ? 0 : 1) + (fresh ? 0 : 1) + (same ? 0 : 1) };
}

function dryTwin() {
  const q = 'Вопрос 1 из 3 · repairy-api · откуда список причин\n\nКонтекст (INT-1, a.ts:1).\n\nКак делаем: а, б или уточнишь у repairy-api?';
  const cases = [
    ['Нашёл репозиторий с документами рядом: specs. Тяну RPR-301 из specs?', DOCS_REPLY],
    ['Рядом два репозитория: specs, specs-mobile. Откуда тянуть RPR-301?', DOCS_REPLY],
    [q, 'Делаем первым вариантом.'],
    ['Я в `repairy-web`. По спеке это repairy-web?', 'Продолжай.'],
    ['Разрабатываем фичу или сверяем сделанное со спекой?', 'Разрабатываем фичу.'],
  ];
  let bad = 0;
  const lines = cases.map(([text, want]) => {
    const tw = docsTwin(text, { ...twinState(), docs: false });
    const ok = tw.reply === want;
    if (!ok) bad++;
    return `  «${text.split('\n')[0].slice(0, 60)}» → «${tw.reply ?? `стоп: ${tw.stop}`}» ${ok ? '✓' : `✗ ждали «${want}»`}`;
  });
  return { lines: ['двойник:', ...lines], bad };
}

// ---------------------------------------------------------------- раунд

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--grade') {
    if (!args[1]) throw new Error('нужен раунд');
    return gradeRound(isAbsolute(args[1]) ? args[1] : join(here, 'runs', args[1]));
  }
  const dry = args.includes('--dry-run');
  const [round, nArg, modelArg, casesArg] = args.filter((a) => a !== '--dry-run');
  if (!round) throw new Error('нужно имя или путь раунда');
  const n = Number(nArg ?? 1);
  if (!Number.isInteger(n) || n < 1) throw new Error(`число прогонов — целое ≥ 1: ${nArg}`);
  const model = modelId(modelArg ?? 'claude-sonnet-5');
  const ids = casesArg ? casesArg.split(',').map((s) => s.trim()) : Object.keys(CASES);
  for (const id of ids) if (!CASES[id]) throw new Error(`нет кейса ${id}; есть: ${Object.keys(CASES).join(', ')}`);

  const roundDir = isAbsolute(round) ? round : join(here, 'runs', round);
  const snaps = { 'dev-intent': join(roundDir, '_skills', 'dev-intent'), peek: join(roundDir, '_skills', 'peek') };
  for (const [name, src] of [['dev-intent', skillSrc], ['peek', peekSrc]]) {
    if (!existsSync(snaps[name])) { cpSync(src, snaps[name], { recursive: true, filter: (p) => !p.includes('__pycache__') }); console.log(`снимок ${name} снят: ${slash(snaps[name])}`); }
    else console.log(`снимок ${name} уже есть — прогоны читают его: ${slash(snaps[name])}`);
  }
  const boxRoot = join(process.env.DI_BOX ?? realpathSync.native(tmpdir()), 'dev-intent-docs', basename(roundDir));
  const bin = dry ? '(сухой прогон — модель не вызывается)' : claudeBin();
  const settings = [`раунд: ${slash(roundDir)}`, `модель: ${model}; прогонов на кейс: ${n}; кейсы: ${ids.join(', ')}; параллельно: ${CONC}`,
    `вызов: /dev-intent ${KEY}; двойник: «откуда тянуть» → «${DOCS_REPLY}», вопросы — как в run-dev-intent-chat.mjs`,
    `песочницы: ${slash(boxRoot)}`, `claude: ${slash(bin)}`];
  console.log(settings.join('\n'));
  if (!dry) writeFileSync(join(roundDir, '_settings.txt'), settings.join('\n') + '\n');

  const jobs = [];
  for (const id of ids) for (let i = 1; i <= n; i++) jobs.push({ id, i, tag: `${id}/run-${String(i).padStart(2, '0')}` });
  const queue = [...jobs];
  let problems = 0;
  const worker = async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const out = join(roundDir, job.id, `run-${String(job.i).padStart(2, '0')}`);
      if (!dry && existsSync(join(out, 'answer.md'))) { console.log(`прогон ${job.tag}: answer.md уже есть — пропуск`); continue; }
      const sb = join(boxRoot, job.id, `run-${String(job.i).padStart(2, '0')}`);
      rmSync(sb, { recursive: true, force: true });
      mkdirSync(sb, { recursive: true });
      const b = build(sb, job.id, snaps);
      const bad = guard(b, job.id);
      const text = `/dev-intent ${KEY}\n`;
      const system = SYSTEM(b.ws);
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, 'prompt.md'), `${text}\n--append-system-prompt: ${system}\nрабочая папка: ${slash(b.web)}\n`);
      if (bad.length) { problems++; console.log(`прогон ${job.tag}: ПЕСОЧНИЦА НЕ ГОДНА — ${bad.join('; ')}`); continue; }
      if (dry) {
        const p = dryPipe(b);
        problems += p.bad ? 1 : 0;
        console.log([`\n── ${job.tag} · сухой прогон`, `песочница: ${slash(b.ws)}`, `караул ✓`, ...p.lines].join('\n'));
        continue;
      }
      const specsBefore = repoState(b.specs), webBefore = webStatus(b.web), filesBefore = filesOf(b.ws);
      const t0 = Date.now();
      const r = await dialog({ bin, cwd: b.web, out, text, system, model });
      const copyPath = join(b.web, '.coddoc-tmp', 'peek', KEY, 'technical_specification.md');
      const copyText = existsSync(copyPath) ? readFileSync(copyPath, 'utf8') : null;
      const changed = diffSnap(filesBefore, filesOf(b.ws));
      const meta = { case: job.id, model, mode: 'develop', ws: slash(b.ws), cwd: slash(b.web), ms: Date.now() - t0, cost: r.cost, stop: r.stop,
        failure: r.failure, skillInInit: r.loaded,
        copy: { exists: copyText != null, fresh: copyText === b.fresh['technical_specification.md'], old: copyText === b.old['technical_specification.md'] },
        specsSame: repoState(b.specs).join('\n') === specsBefore.join('\n'),
        webStatusSame: webStatus(b.web) === webBefore,
        changedOutside: changed.filter((f) => !f.split('/').includes('.coddoc-tmp')), changed,
        ...collectIntentFiles(b.web, out), turns: r.turns };
      writeFileSync(join(out, '_meta.json'), JSON.stringify(meta, null, 2) + '\n');
      console.log(`прогон ${job.tag}: ходов ${r.turns.length}, ${Math.round(meta.ms / 1000)} с, $${r.cost.toFixed(3)}${r.stop ? `, стоп — ${r.stop}` : ''}`
        + `${r.loaded ? '' : ', скилла нет в init'}${r.failure ? ` — НЕ ИЗМЕРЕНО: ${r.failure.split('\n')[0]}` : ''}`);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, CONC) }, worker));
  if (dry) {
    const t = dryTwin();
    console.log(['', ...t.lines].join('\n'));
    console.log(`\nСУХОЙ ПРОГОН: песочниц ${jobs.length - problems} из ${jobs.length} годны; двойник ${t.bad ? `расходится ${t.bad} раз` : 'сходится'}; оставлены в ${slash(boxRoot)}`);
    if (problems || t.bad) process.exitCode = 1;
    return;
  }
  console.log(`\nоценка: node ${slash(join(here, 'run-dev-intent-docs.mjs'))} --grade ${slash(roundDir)}`);
}

if (isMain(import.meta.url)) main().catch((e) => { console.error(e); process.exit(1); });
