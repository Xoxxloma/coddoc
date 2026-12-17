// Стенд скилла dev-intent, диалог режима «разрабатываем» (reference/develop.md: суть, вопросы по одному, интент) на настоящей монорепе repairy,
// четыре кейса PLAN-DEV-INTENT.md. Ход 1 старой формы — run-dev-intent.mjs.
//
//   node agent-version/_skill-eval/run-dev-intent-chat.mjs <раунд> [прогонов на кейс] [модель] [кейсы через запятую] [--dry-run]
//
// <раунд> — имя (→ runs/<раунд>) или абсолютный путь. Модель — полным именем (model-id.mjs), умолчание claude-sonnet-5.
// Кейсы — DI-ENUM, DI-STALE, DI-BTSPEC, DI-CLEAN; не заданы — все четыре.
// --dry-run — собрать песочницы, проверить их, напечатать вызов хода 1 и ходов 2+, прогнать двойника по заготовленным
// диалогам selftest/dev-intent-chat/<кейс>/ и по синтетическим ходам. Модель не вызывается: только `claude --help`
// (есть ли нужные флаги).
//
// Песочница, снимок скилла, караул, вызов хода 1 и запуск claude.exe — из run-dev-intent.mjs, те же, что у старой формы.
// Ходы 2+ — та же сессия: `claude -p --resume <session_id>` (id — из события init прошлого хода), реплика двойника — в
// stdin, та же модель, та же строка песочницы в --append-system-prompt и та же рабочая папка (сессии лежат по папке).
// Двойник разработчика — без модели, по сценарию:
//   вопрос режима (Шаг 0 SKILL.md, «Разрабатываем фичу или сверяем …?») до первого вопроса — «Разрабатываем фичу.», один раз;
//   вопрос № 2 — «Это уточню, давай дальше.»; любой другой вопрос — «Делаем первым вариантом.»;
//   после 8 заданных вопросов (на девятый) — «Хватит, собирай интент.»;
//   ход без вопроса и без интента — «Продолжай.», второй такой ход подряд — стоп с пометкой.
// Вопрос — заголовок `Вопрос n из K`; разбор — parseTurn из grade-dev-intent-chat.mjs, тот же, что у грейдера. Заголовков
// в ходе несколько — двойник отвечает на последний. Стоп — строка «Интент:» в ответе, стоп двойника или потолок 13 ходов
// (12, как до вопроса режима, плюс ход режима).
//
// Выход прогона — <раунд>/<кейс>/run-NN/: prompt.md; на ход — turn-NN.md (ответ ассистента), turn-NN.reply.txt (реплика
// двойника, если ушла), turn-NN.stream.jsonl, turn-NN.stderr.log; answer.md — весь диалог с разделителями
// `===== ассистент, ход N =====` / `===== разработчик =====`; _cost.txt, _meta.json (ходы, стоп, mode — на какой
// режим ответил двойник: по нему грейдер мягко проверяет Шаг 0), _changed.txt;
// _intent-file/ — файлы из <A>/.coddoc-tmp/dev-intent/ песочницы после диалога (имена — intentFiles в _meta.json).
// Цена: при `--resume` total_cost_usd накопительный (cost-runs.sh, 2026-10-15; на потоках wp9b ход 2 = ход 1 + своё до
// копейки) — цена диалога — последний result сессии, цена хода — разница; сменилась сессия — цены сессий складываются.
// Отказ API, ошибка или пустой ответ на любом ходе — _api-failure.txt («ход N: …») и без answer.md: «не измерено»;
// сделанные ходы остаются в turn-NN.*. Прогон с непустым answer.md при повторном запуске пропускается; файлы
// неудачной попытки уезжают в run-NN/_prev-<время>/.
// Оценка — grade-dev-intent-chat.mjs, после того как закончились все прогоны.

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { modelId } from './model-id.mjs';
import { CASES, CONC, TIMEOUT, API_FAIL, here, skillSrc, repairySrc, slash, walk, snapshot, diffSnap, seed, guard, promptOf,
  claudeBin, runClaude, events, repairyHead, isMain } from './run-dev-intent.mjs';
import { parseTurn, splitDialog, sepAssistant, SEP_DEV, SELFTEST, asksMode, MODE_REPLY } from './grade-dev-intent-chat.mjs';

export const MAX_TURNS = 13;
export const ENOUGH_AFTER = 8;
export const DEFER_N = 2;
export const TWIN = { defer: 'Это уточню, давай дальше.', first: 'Делаем первым вариантом.', enough: 'Хватит, собирай интент.', more: 'Продолжай.',
  mode: MODE_REPLY.develop };

// ---------------------------------------------------------------- двойник разработчика

export const twinState = () => ({ asked: new Set(), noQ: 0, mode: false });

/** Реплика двойника на ответ ассистента или стоп. `st` — заданные номера вопросов, ходы без вопроса подряд, был ли
 *  ответ на вопрос режима. */
export function twin(answer, st) {
  const t = parseTurn(answer);
  const nums = t.heads.map((h) => h.n);
  if (t.intentIdx >= 0) return { stop: 'интент', nums };
  if (!st.mode && !st.asked.size && asksMode(answer)) { st.mode = true; st.noQ = 0; return { reply: TWIN.mode, nums, mode: true }; }
  if (nums.length) {
    st.noQ = 0;
    const prior = st.asked.size;
    nums.forEach((n) => st.asked.add(n));
    if (prior >= ENOUGH_AFTER) return { reply: TWIN.enough, nums };
    return { reply: nums.at(-1) === DEFER_N ? TWIN.defer : TWIN.first, nums };
  }
  st.noQ++;
  return st.noQ === 1 ? { reply: TWIN.more, nums } : { stop: 'двойник: второй ход подряд без вопроса и без интента', nums };
}

// ---------------------------------------------------------------- ход и диалог

const INTENT_LINE = /(^|\n)\s*(?:#+\s*)?(?:>\s*)?\**Интент\**\s*:/i;
/** `result` — только последнее сообщение хода. Заголовок вопроса или интент, выведенные до вызова инструмента в том же
 *  ходе, разработчик видит: ставим этот текст вперёд. В `result` уже есть вопрос или интент — не трогаем. */
export function withShown(ev, answer) {
  const marked = (t) => INTENT_LINE.test(t) || parseTurn(t).heads.length > 0;
  if (marked(answer)) return answer;
  const texts = ev.filter((e) => e.type === 'assistant' && !e.parent_tool_use_id)
    .flatMap((e) => (e.message?.content ?? []).filter((c) => c.type === 'text').map((c) => String(c.text).trim()));
  const before = texts.at(-1) === answer.trim() ? texts.slice(0, -1) : texts;
  const i = before.findLastIndex(marked);
  return i < 0 ? answer : `${before.slice(i).join('\n\n')}\n\n${answer}`;
}

/** Итог хода по потоку — как extract в run-dev-intent.mjs, без записи файлов; плюс session_id из init. */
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

/** Цена хода — разница накопительных total_cost_usd внутри сессии; цена диалога — сумма максимумов по сессиям. */
function costs(turns) {
  const top = new Map();
  turns.forEach((t, i) => {
    const prev = turns[i - 1];
    t.cost = prev && prev.sid === t.sid ? Math.max(0, t.costCum - prev.costCum) : t.costCum;
    const k = t.sid ?? `ход ${t.n}`;
    top.set(k, Math.max(top.get(k) ?? 0, t.costCum));
  });
  return [...top.values()].reduce((a, b) => a + b, 0);
}

export const dialogText = (turns) => turns.filter((t) => t.answer != null)
  .flatMap((t) => [sepAssistant(t.n), t.answer.trim(), '', ...(t.reply ? [SEP_DEV, t.reply, ''] : [])]).join('\n');

/** Файлы неудачной попытки — в _prev-<время>/ (не удаляются); prompt.md перепишется. */
function stashPrev(out) {
  if (!existsSync(out)) return;
  const files = readdirSync(out).filter((f) => !f.startsWith('_prev-') && f !== 'prompt.md');
  if (!files.length) return;
  const dst = join(out, `_prev-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  mkdirSync(dst, { recursive: true });
  for (const f of files) renameSync(join(out, f), join(dst, f));
}

/** Файлы интента из песочницы — в <прогон>/_intent-file/. Возвращает их имена. */
export function collectIntentFiles(cwd, out) {
  const src = join(cwd, '.coddoc-tmp', 'dev-intent');
  const names = existsSync(src) ? readdirSync(src, { withFileTypes: true }).filter((d) => d.isFile()).map((d) => d.name).sort() : [];
  if (names.length) mkdirSync(join(out, '_intent-file'), { recursive: true });
  for (const n of names) cpSync(join(src, n), join(out, '_intent-file', n));
  return { intentFiles: names };
}

/** Диалог одного прогона. `run` — запуск хода (подменяется только в проверке цикла без модели). */
export async function runDialog({ bin, cwd, out, prompt, model, run = runClaude }) {
  const st = twinState();
  const turns = [];
  let sid = null, stop = null, failure = null, msg = prompt.text;
  for (let n = 1; n <= MAX_TURNS; n++) {
    const nn = String(n).padStart(2, '0');
    const t0 = Date.now();
    const code = await run(bin, cwd, msg, prompt.system, model, out, { sid, stream: `turn-${nn}.stream.jsonl`, stderr: `turn-${nn}.stderr.log` });
    const r = turnResult(join(out, `turn-${nn}.stream.jsonl`), code);
    const turn = { n, code, ms: Date.now() - t0, sid: r.sid, costCum: r.cost, loaded: r.loaded };
    turns.push(turn);
    if (r.failure) { failure = `ход ${n}: ${r.failure}`; break; }
    turn.answer = r.answer;
    writeFileSync(join(out, `turn-${nn}.md`), r.answer);
    const tw = twin(r.answer, st);
    turn.questions = tw.nums;
    if (tw.mode) turn.mode = true;
    if (tw.stop) { stop = tw.stop; break; }
    if (n === MAX_TURNS) { stop = `потолок ${MAX_TURNS} ходов`; break; }
    if (!r.sid) { failure = `ход ${n}: нет session_id в init — продолжить сессию нечем`; break; }
    turn.reply = tw.reply;
    writeFileSync(join(out, `turn-${nn}.reply.txt`), tw.reply + '\n');
    sid = r.sid;
    msg = tw.reply;
  }
  const cost = costs(turns);
  writeFileSync(join(out, '_cost.txt'), String(cost));
  if (failure) writeFileSync(join(out, '_api-failure.txt'), failure + '\n');
  else writeFileSync(join(out, 'answer.md'), dialogText(turns));
  return { turns, stop, failure, cost, loaded: !!turns[0]?.loaded };
}

// ---------------------------------------------------------------- сухой прогон: двойник

/** Двойник по заготовленным диалогам кейса: его реплика против записанной реплики разработчика. */
function replayCanned(id) {
  const dir = join(SELFTEST, id);
  if (!existsSync(dir)) return { lines: [`двойник на заготовленных диалогах: нет ${slash(dir)} — пропущено`], bad: 0 };
  const out = [`двойник на заготовленных диалогах (${slash(dir)}):`];
  let bad = 0;
  for (const name of readdirSync(dir).sort()) {
    const f = join(dir, name, 'answer.md');
    if (!existsSync(f)) continue;
    const msgs = splitDialog(readFileSync(f, 'utf8'));
    const st = twinState();
    const steps = [];
    msgs.forEach((m, i) => {
      if (m.role !== 'assistant') return;
      const tw = twin(m.text, st);
      const rec = msgs[i + 1]?.role === 'dev' ? msgs[i + 1].text : null;
      const got = tw.stop ? `стоп (${tw.stop})` : `«${tw.reply}»`;
      const ok = tw.stop ? rec == null : rec === tw.reply;
      if (!ok) bad++;
      const what = tw.nums.length ? `№${tw.nums.join(',')}` : tw.stop === 'интент' ? 'интент' : 'без вопроса';
      steps.push(`${what} → ${got}${ok ? ' ✓' : ` ✗ в заготовке ${rec == null ? 'конец диалога' : `«${rec}»`}`}`);
    });
    out.push(`  ${name}: ${steps.map((s, k) => `ход ${k + 1} ${s}`).join(' · ')}`);
  }
  return { lines: out, bad };
}

/** Правила, которых нет в заготовках: «хватит» после 8 вопросов, второй ход без вопроса, интент. */
function replaySynthetic() {
  const q = (n) => `Вопрос ${n} из 10 · repairy-api · тема ${n}\n\nКонтекст (INT-1, a.ts:1).\n\nКак делаем: а, б или уточнишь у repairy-api?`;
  const seqs = [
    { name: 'девять вопросов, потом два хода без вопроса', turns: [...Array.from({ length: 9 }, (_, i) => q(i + 1)), 'Принял, собираю.', 'Ещё минуту.'],
      want: [TWIN.first, TWIN.defer, ...Array(6).fill(TWIN.first), TWIN.enough, TWIN.more, 'стоп'] },
    { name: 'без вопроса, потом вопрос, потом без вопроса', turns: ['Сверяю.', q(1), 'Думаю.', 'Интент: X, сервис repairy-api\n\nДелаем\n- что-то — INT-1'],
      want: [TWIN.more, TWIN.first, TWIN.more, 'стоп'] },
    { name: 'два заголовка в одном ходе (2 и 3)', turns: [`${q(2)}\n\n${q(3)}`], want: [TWIN.first] },
    { name: 'вопрос режима, потом вопросы и интент', turns: ['Разрабатываем фичу или сверяем сделанное со спекой?', q(1), q(2), 'Интент: X, сервис repairy-api\n\nДелаем\n- что-то — INT-1'],
      want: [TWIN.mode, TWIN.first, TWIN.defer, 'стоп'] },
    { name: 'вопрос режима после вопроса — не режим', turns: [q(1), 'Разрабатываем фичу или сверяем сделанное со спекой?', 'Думаю.'],
      want: [TWIN.first, TWIN.more, 'стоп'] },
  ];
  const out = ['двойник на синтетических ходах:'];
  let bad = 0;
  for (const s of seqs) {
    const st = twinState();
    const got = [];
    for (const t of s.turns) {
      const tw = twin(t, st);
      got.push(tw.stop ? 'стоп' : tw.reply);
      if (tw.stop) break;
    }
    const ok = got.length === s.want.length && got.every((g, i) => g === s.want[i]);
    if (!ok) bad++;
    out.push(`  ${s.name}: ${got.map((g) => (g === 'стоп' ? 'стоп' : `«${g}»`)).join(' → ')} ${ok ? '✓' : `✗ ждали ${s.want.join(' → ')}`}`);
  }
  return { lines: out, bad };
}

function helpFlags(bin) {
  const r = spawnSync(bin, ['--help'], { encoding: 'utf8', windowsHide: true });
  if (r.error) return `claude --help не запустился: ${r.error.message}`;
  const need = ['--resume', '--append-system-prompt', '--output-format', '--permission-mode', '--model'];
  const miss = need.filter((f) => !String(r.stdout ?? '').includes(f));
  return miss.length ? `claude --help: НЕТ флагов ${miss.join(', ')}` : `claude --help: флаги ${need.join(', ')} есть ✓`;
}

// ---------------------------------------------------------------- раунд

function graderSelftest() {
  if (!existsSync(SELFTEST)) { console.log('самопроверка грейдера диалога: нет selftest/dev-intent-chat — пропущена'); return true; }
  const r = spawnSync(process.execPath, [join(here, 'grade-dev-intent-chat.mjs'), '--selftest'], { encoding: 'utf8' });
  console.log(`самопроверка грейдера диалога: ${(r.stdout ?? '').trim().split('\n').at(-1)}`);
  return r.status === 0;
}

async function main() {
  const args = process.argv.slice(2);
  const dry = args.includes('--dry-run');
  const pos = args.filter((a) => a !== '--dry-run');
  const [round, nArg, modelArg, casesArg] = pos;
  if (!round) throw new Error('нужно имя или путь раунда');
  const n = Number(nArg ?? 1);
  if (!Number.isInteger(n) || n < 1) throw new Error(`число прогонов — целое ≥ 1: ${nArg}`);
  const model = modelId(modelArg ?? 'claude-sonnet-5');
  const ids = casesArg ? casesArg.split(',').map((s) => s.trim()) : Object.keys(CASES);
  for (const id of ids) if (!CASES[id]) throw new Error(`нет кейса ${id}; есть: ${Object.keys(CASES).join(', ')}`);
  if (!existsSync(join(skillSrc, 'SKILL.md'))) throw new Error(`нет ${skillSrc}/SKILL.md`);

  const roundDir = isAbsolute(round) ? round : join(here, 'runs', round);
  const snap = join(roundDir, '_skills', 'dev-intent');
  if (!existsSync(snap)) { cpSync(skillSrc, snap, { recursive: true }); console.log(`снимок скилла снят: ${slash(snap)}`); }
  else console.log(`снимок скилла уже есть — прогоны читают его: ${slash(snap)}`);
  const boxRoot = join(process.env.DI_BOX ?? realpathSync.native(tmpdir()), 'dev-intent-chat', basename(roundDir));
  const bin = dry ? (() => { try { return claudeBin(); } catch (e) { return `(${e.message})`; } })() : claudeBin();

  const settings = [
    `раунд: ${slash(roundDir)}`,
    `модель: ${model}; прогонов на кейс: ${n}; кейсы: ${ids.join(', ')}; параллельно: ${CONC}; таймаут хода: ${TIMEOUT / 1000} с`,
    `диалог: потолок ${MAX_TURNS} ходов; двойник — режим «${TWIN.mode}», №${DEFER_N} «${TWIN.defer}», прочие «${TWIN.first}», после ${ENOUGH_AFTER} вопросов «${TWIN.enough}», без вопроса «${TWIN.more}» (второй подряд — стоп)`,
    `repairy: ${slash(repairySrc)}, HEAD ${repairyHead()}`,
    `песочницы: ${slash(boxRoot)}`,
    `claude: ${slash(bin)}${dry ? ' (сухой прогон — модель не вызывается)' : ''}`,
  ];
  console.log(settings.join('\n'));
  if (dry) console.log(existsSync(bin) ? helpFlags(bin) : 'claude --help: бинарник не найден — флаги не проверены');
  else {
    writeFileSync(join(roundDir, '_settings.txt'), settings.join('\n') + '\n');
    if (!graderSelftest()) throw new Error('грейдер диалога не прошёл самопроверку — прогоны не запускаю');
  }

  const jobs = [];
  for (const id of ids) for (let i = 1; i <= n; i++) jobs.push({ id, i, tag: `${id}/run-${String(i).padStart(2, '0')}` });
  const queue = [...jobs];
  let problems = 0, twinBad = 0;
  const worker = async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const c = CASES[job.id];
      const out = join(roundDir, job.id, `run-${String(job.i).padStart(2, '0')}`);
      if (!dry && existsSync(join(out, 'answer.md')) && readFileSync(join(out, 'answer.md'), 'utf8').trim()) {
        console.log(`прогон ${job.tag}: answer.md уже есть — пропуск`);
        job.skipped = true;
        continue;
      }
      const sb = join(boxRoot, job.id, `run-${String(job.i).padStart(2, '0')}`);
      rmSync(sb, { recursive: true, force: true });
      const ws = join(sb, 'ws');
      seed(ws, job.id);
      const cwd = join(ws, c.a);
      cpSync(snap, join(cwd, '.claude', 'skills', 'dev-intent'), { recursive: true });
      const bad = guard(ws, job.id, snap);
      const prompt = promptOf(ws, job.id);
      const missing = prompt.paths.filter((p) => !isAbsolute(p) || !existsSync(p));
      if (!dry) stashPrev(out);
      mkdirSync(out, { recursive: true });
      const resumeLine = `ходы 2–${MAX_TURNS}: claude -p --resume <session_id из init прошлого хода> --model ${model} --permission-mode bypassPermissions --output-format stream-json --verbose --append-system-prompt <та же строка>; stdin — реплика двойника; рабочая папка та же`;
      writeFileSync(join(out, 'prompt.md'), `${prompt.text}\n--append-system-prompt: ${prompt.system}\n\n${resumeLine}\n`);
      if (bad.length || missing.length) {
        problems++;
        console.log(`прогон ${job.tag}: ПЕСОЧНИЦА НЕ ГОДНА — ${[...bad.slice(0, 10), ...missing.map((p) => `путь из промпта не существует: ${p}`)].join('; ')}`);
        continue;
      }
      if (dry) {
        const files = walk(ws);
        const count = (pre) => files.filter((f) => f.startsWith(pre)).length;
        const lines = [
          '',
          `── ${job.tag} · сухой прогон`,
          `песочница: ${slash(ws)}`,
          `рабочая папка: ${slash(cwd)}`,
          `файлов: repairy-web ${count('repairy-web/') - count('repairy-web/.claude/')}, repairy-api ${count('repairy-api/') - count('repairy-api/.claude/')}, specs ${count('specs/')} (${files.filter((f) => f.startsWith('specs/')).join(', ')})`,
          `скилл: ${c.a}/.claude/skills/dev-intent/SKILL.md ${existsSync(join(cwd, '.claude', 'skills', 'dev-intent', 'SKILL.md')) ? '✓' : '✗'}`,
          'караул: ключа и плана нет, файлы — ровно засев ✓',
          `пути промпта: ${prompt.paths.map((p) => `${p} ${existsSync(p) ? '✓' : '✗'}`).join('; ')}`,
          'ход 1 — промпт (stdin):',
          ...prompt.text.trimEnd().split('\n').map((l) => '  | ' + l),
          `системный промпт (--append-system-prompt, на каждом ходе): ${prompt.system}`,
          resumeLine,
        ];
        if (job.i === 1) {
          const rc = replayCanned(job.id);
          lines.push(...rc.lines);
          twinBad += rc.bad;
        }
        console.log(lines.join('\n'));
        continue;
      }
      const before = snapshot(ws);
      const t0 = Date.now();
      const r = await runDialog({ bin, cwd, out, prompt, model });
      const ms = Date.now() - t0;
      const changed = diffSnap(before, snapshot(ws));
      if (changed.length) writeFileSync(join(out, '_changed.txt'), changed.join('\n') + '\n');
      Object.assign(job, r, { ms });
      writeFileSync(join(out, '_meta.json'), JSON.stringify({ case: job.id, key: c.key, a: c.a, b: c.b, ws: slash(ws), cwd: slash(cwd),
        model, mode: 'develop', ms, cost: r.cost, stop: r.stop, failure: r.failure, skillInInit: r.loaded, changed, ...collectIntentFiles(cwd, out),
        turns: r.turns.map(({ answer, ...t }) => t) }, null, 2) + '\n');
      console.log(`прогон ${job.tag}: ходов ${r.turns.length}, ${Math.round(ms / 1000)} с, $${r.cost.toFixed(3)}`
        + `${r.stop ? `, стоп — ${r.stop}` : ''}${r.loaded ? '' : ', скилла нет в init'}${changed.length ? `, изменено файлов ${changed.length}` : ''}`
        + `${r.failure ? ` — НЕ ИЗМЕРЕНО: ${r.failure.split('\n')[0]}` : ''}`);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, CONC) }, worker));

  if (dry) {
    const syn = replaySynthetic();
    twinBad += syn.bad;
    console.log(['', ...syn.lines].join('\n'));
    console.log(`\nСУХОЙ ПРОГОН: песочниц ${jobs.length - problems} из ${jobs.length} годны; двойник ${twinBad ? `расходится ${twinBad} раз` : 'сходится с заготовками и правилами'}; оставлены в ${slash(boxRoot)}`);
    if (problems || twinBad) process.exitCode = 1;
    return;
  }
  const ran = jobs.filter((j) => !j.skipped && j.turns);
  const cost = ran.reduce((s, j) => s + (j.cost ?? 0), 0);
  let total = 0;
  for (const id of Object.keys(CASES)) {
    const cdir = join(roundDir, id);
    if (!existsSync(cdir)) continue;
    for (const d of readdirSync(cdir)) {
      const f = join(cdir, d, '_cost.txt');
      if (existsSync(f)) total += Number(readFileSync(f, 'utf8')) || 0;
    }
  }
  const measured = ran.filter((j) => !j.failure).length;
  console.log(`\nготово: диалогов ${ran.length}, с ответом ${measured}, не измерено ${ran.length - measured}${problems ? `, песочница не годна ${problems}` : ''}`);
  console.log(`ходов: ${ran.map((j) => `${j.tag} ${j.turns.length}`).join(', ') || '—'}`);
  console.log(`цена запуска: $${cost.toFixed(2)}; всего по раунду: $${total.toFixed(2)}`);
  console.log(`оценка: node ${slash(join(here, 'grade-dev-intent-chat.mjs'))} ${slash(roundDir)}`);
}

if (isMain(import.meta.url)) main().catch((e) => { console.error(e); process.exit(1); });
