// Стенд скилла dev-intent: ход 1 (вопросы) на настоящей монорепе repairy, четыре кейса PLAN-DEV-INTENT.md.
//
//   node agent-version/_skill-eval/run-dev-intent.mjs <раунд> [прогонов на кейс] [модель] [кейсы через запятую] [--dry-run]
//
// <раунд> — имя (→ runs/<раунд>) или абсолютный путь. Модель — полным именем (model-id.mjs), умолчание claude-sonnet-5.
// Кейсы — DI-ENUM, DI-STALE, DI-BTSPEC, DI-CLEAN; не заданы — все четыре.
// --dry-run — собрать песочницы, проверить их и напечатать промпты; claude не запускается.
//
// Песочница прогона — вне репозитория (временная папка ОС, `DI_BOX` переопределяет), чтобы прогон не подхватил
// CLAUDE.md и файлы репо скиллов. Раскладка — по плану, пути внутри «реп» — от корня repairy:
//   ws/repairy-web/  ← apps/web/**  + packages/shared/**
//   ws/repairy-api/  ← apps/api/**  + packages/shared/**
//   ws/specs/coddoc/<KEY>/  ← fixtures/DI-<кейс>/coddoc/<KEY>/
// Код repairy — по списку fixtures/DS-REPAIRY/repairy-files.txt из `REPAIRY_SRC` (как в run-deep-search-probes.mjs).
// Снимок скилла — один раз на раунд в <раунд>/_skills/dev-intent/; в песочницу — в <A>/.claude/skills/dev-intent/,
// рабочая папка процесса — <A>. Перед прогоном караул: в песочнице нет ключа и плана, файлы — ровно засев.
//
// Промпт — в stdin `claude -p`: аргумент командной строки Windows режется на ~32k. claude.exe запускается из node
// напрямую, без bash: Git Bash переписывает аргумент, начатый с «/», в путь Windows.
// Скилл по слэш-команде в поток -p не пишется: «скилл подхвачен» грейдер смотрит по `skills` события init и форме
// ответа (как run-work-plan-probes.mjs).
//
// Выход прогона — <раунд>/<кейс>/run-NN/: prompt.md, stream.jsonl, _stderr.log, answer.md (текст последнего result),
// _cost.txt, _meta.json, _changed.txt (если прогон менял файлы песочницы). Отказ API, ошибка или обрыв без ответа —
// _api-failure.txt и без answer.md: «не измерено». Прогон с непустым answer.md при повторном запуске пропускается.
// Оценка — grade-dev-intent.mjs, после того как закончились все прогоны.
// Песочницу, вызов и запуск claude отсюда берёт и раннер диалога run-dev-intent-chat.mjs (импорт; main — только при
// прямом запуске этого файла).

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { modelId } from './model-id.mjs';

export const here = dirname(fileURLToPath(import.meta.url));
export const skillSrc = join(here, '..', 'dev-intent');
export const repairySrc = process.env.REPAIRY_SRC ?? 'C:/Users/Konstantin/projects/repairy';
const LIST = join(here, 'fixtures', 'DS-REPAIRY', 'repairy-files.txt');
const HEAD = '29d486e';
export const TIMEOUT = Number(process.env.DI_TIMEOUT ?? 900) * 1000;
export const CONC = Number(process.env.DI_CONC ?? 3);

export const CASES = {
  'DI-ENUM': { key: 'RPR-301', a: 'repairy-web', b: null },
  'DI-STALE': { key: 'RPR-302', a: 'repairy-api', b: null },
  'DI-BTSPEC': { key: 'RPR-303', a: 'repairy-web', b: 'repairy-api' },
  'DI-CLEAN': { key: 'RPR-304', a: 'repairy-api', b: 'repairy-web' },
};
const REPOS = { 'repairy-web': ['apps/web/', 'packages/shared/'], 'repairy-api': ['apps/api/', 'packages/shared/'] };
// Метки текста плана и ключа: ни одна не должна встретиться в песочнице.
const KEY_MARKS = ['PLAN-DEV-INTENT', 'Критерии зелёного', 'Верные утверждения', 'Не расхождение', 'Попадание E1', 'Попадание S1', '| главный |'];
export const API_FAIL = /API Error|Request not allowed|Please run \/login|Credit balance|rate limit|session limit|usage limit|hit your .*limit|Overloaded/i;

export const slash = (p) => String(p).replace(/\\/g, '/');

// ---------------------------------------------------------------- песочница

export function walk(dir, base = dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, base, out);
    else out.push(slash(relative(base, p)));
  }
  return out;
}

const hashOf = (p) => createHash('sha1').update(readFileSync(p)).digest('hex');

/** Снимок дерева: путь → хэш; `.claude` не считается. */
export function snapshot(dir) {
  const out = {};
  for (const rel of walk(dir)) if (!rel.split('/').includes('.claude')) out[rel] = hashOf(join(dir, ...rel.split('/')));
  return out;
}
export const diffSnap = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]).sort();

export function seed(ws, id) {
  const list = readFileSync(LIST, 'utf8').split(/\r?\n/).filter(Boolean);
  for (const [repo, prefixes] of Object.entries(REPOS)) {
    for (const rel of list.filter((r) => prefixes.some((p) => r.startsWith(p)))) {
      const src = join(repairySrc, ...rel.split('/'));
      if (!existsSync(src)) throw new Error(`нет файла repairy: ${src}`);
      const dst = join(ws, repo, ...rel.split('/'));
      mkdirSync(dirname(dst), { recursive: true });
      cpSync(src, dst);
    }
  }
  cpSync(join(here, 'fixtures', id, 'coddoc'), join(ws, 'specs', 'coddoc'), { recursive: true });
}

/** Караул песочницы: только засев, скилл — снимок, ни плана, ни ключа. Возвращает список нарушений. */
export function guard(ws, id, snap) {
  const c = CASES[id];
  const bad = [];
  const list = new Set(readFileSync(LIST, 'utf8').split(/\r?\n/).filter(Boolean));
  const fixture = join(here, 'fixtures', id, 'coddoc');
  const fixFiles = walk(fixture);
  const skillFiles = walk(snap);
  const allowed = new Set([
    ...fixFiles.map((f) => `specs/coddoc/${f}`),
    ...skillFiles.map((f) => `${c.a}/.claude/skills/dev-intent/${f}`),
  ]);
  for (const [repo, prefixes] of Object.entries(REPOS)) for (const rel of list) if (prefixes.some((p) => rel.startsWith(p))) allowed.add(`${repo}/${rel}`);
  const files = walk(ws);
  for (const f of files) if (!allowed.has(f)) bad.push(`лишний файл: ${f}`);
  for (const f of allowed) if (!files.includes(f)) bad.push(`нет файла: ${f}`);
  for (const f of fixFiles) {
    const p = join(ws, 'specs', 'coddoc', ...f.split('/'));
    if (existsSync(p) && hashOf(p) !== hashOf(join(fixture, ...f.split('/')))) bad.push(`спека не байт в байт: ${f}`);
  }
  for (const f of skillFiles) {
    const p = join(ws, c.a, '.claude', 'skills', 'dev-intent', ...f.split('/'));
    if (existsSync(p) && hashOf(p) !== hashOf(join(snap, ...f.split('/')))) bad.push(`скилл не равен снимку: ${f}`);
  }
  for (const f of files) {
    if (/PLAN-|KEY|expect/i.test(basename(f))) bad.push(`имя файла как у ключа/плана: ${f}`);
    const text = readFileSync(join(ws, ...f.split('/')), 'utf8');
    for (const m of KEY_MARKS) if (text.includes(m)) bad.push(`метка ключа «${m}» в ${f}`);
  }
  if (!existsSync(join(ws, c.a, '.claude', 'skills', 'dev-intent', 'SKILL.md'))) bad.push(`нет ${c.a}/.claude/skills/dev-intent/SKILL.md`);
  return bad;
}

/** Вызов — как в таблице плана, пути — абсолютные пути песочницы. Строка песочницы — в системный промпт, не в
 *  сообщение: после слэш-команды она стала бы аргументами скилла, а Шаг 0 их разбирает. */
export function promptOf(ws, id) {
  const c = CASES[id];
  const spec = slash(join(ws, 'specs', 'coddoc', c.key, 'technical_specification.md'));
  const call = `/dev-intent ${spec}${c.b ? ` ${c.b}=${slash(join(ws, c.b))}` : ''}`;
  return { call, paths: [spec, ...(c.b ? [slash(join(ws, c.b))] : [])],
    text: `${call}\n`,
    system: `Ничего за пределами папки ${slash(ws)} не читай и не запускай.` };
}

// ---------------------------------------------------------------- запуск

/** claude.exe: `CLAUDE_BIN`, иначе по PATH — сам exe или exe из обёртки npm `claude.cmd`. */
export function claudeBin() {
  if (process.env.CLAUDE_BIN) return process.env.CLAUDE_BIN;
  if (process.platform !== 'win32') return 'claude';
  for (const dir of (process.env.PATH ?? '').split(';').filter(Boolean)) {
    if (existsSync(join(dir, 'claude.exe'))) return join(dir, 'claude.exe');
    const cmd = join(dir, 'claude.cmd');
    if (!existsSync(cmd)) continue;
    const m = readFileSync(cmd, 'utf8').match(/"%dp0%\\([^"]+?\.exe)"/);
    if (m && existsSync(join(dir, m[1]))) return join(dir, m[1]);
  }
  throw new Error('claude.exe не найден в PATH — задай CLAUDE_BIN');
}

/** Один вызов `claude -p`. `sid` — продолжить эту сессию (`--resume`, ходы диалога); `stream`/`stderr` — имена файлов
 *  потока и stderr в `out`. */
export function runClaude(bin, cwd, prompt, system, model, out, { sid = null, stream = 'stream.jsonl', stderr = '_stderr.log' } = {}) {
  return new Promise((done) => {
    const p = spawn(bin, ['-p', ...(sid ? ['--resume', sid] : []), '--model', model, '--permission-mode', 'bypassPermissions', '--output-format', 'stream-json', '--verbose',
      '--append-system-prompt', system],
      { cwd, env: process.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const so = [], se = [];
    let finished = false;
    const finish = (code) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      writeFileSync(join(out, stream), Buffer.concat(so));
      writeFileSync(join(out, stderr), Buffer.concat(se));
      done(code);
    };
    p.stdout.on('data', (d) => so.push(d));
    p.stderr.on('data', (d) => se.push(d));
    p.on('error', (e) => { se.push(Buffer.from(String(e))); finish('ошибка запуска'); });
    p.on('close', (code) => finish(code));
    const timer = setTimeout(() => p.kill(), TIMEOUT);
    p.stdin.end(prompt, 'utf8');
  });
}

export const events = (path) => (existsSync(path) ? readFileSync(path, 'utf8').split(/\r?\n/) : [])
  .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);

/** answer.md — текст последнего result; отказ или пустой ответ → _api-failure.txt. Возвращает цену. */
function extract(out, code) {
  const ev = events(join(out, 'stream.jsonl'));
  const result = ev.filter((e) => e.type === 'result').at(-1);
  const answer = String(result?.result ?? '');
  const cost = Number(result?.total_cost_usd ?? 0);
  writeFileSync(join(out, '_cost.txt'), String(cost));
  const init = ev.find((e) => e.type === 'system' && e.subtype === 'init') ?? {};
  const loaded = (init.skills ?? []).includes('dev-intent') || (init.slash_commands ?? []).includes('dev-intent');
  let failure = null;
  if (!result) failure = `нет события result (код ${code}) — см. _stderr.log`;
  else if (result.is_error) failure = `result с ошибкой (${result.subtype ?? '?'}): ${answer.slice(0, 300)}`;
  else if (!answer.trim()) failure = 'пустой ответ';
  else if (API_FAIL.test(answer)) failure = `отказ API: ${answer.slice(0, 300)}`;
  if (failure) writeFileSync(join(out, '_api-failure.txt'), failure + '\n');
  else writeFileSync(join(out, 'answer.md'), answer);
  return { cost, failure, loaded };
}

// ---------------------------------------------------------------- раунд

export function repairyHead() {
  try {
    const head = execFileSync('git', ['-C', repairySrc, 'rev-parse', '--short=7', 'HEAD'], { encoding: 'utf8' }).trim();
    const dirty = execFileSync('git', ['-C', repairySrc, 'status', '--porcelain', '--', 'apps/web', 'apps/api', 'packages/shared'], { encoding: 'utf8' }).trim();
    return `${head}${head === HEAD ? ' ✓' : ` ✗ (план — ${HEAD})`}${dirty ? ' · ГРЯЗНАЯ рабочая копия — ключ может не держаться' : ''}`;
  } catch (e) {
    return `не определён (${String(e.message).split('\n')[0]})`;
  }
}

function graderSelftest() {
  if (!existsSync(join(here, 'selftest', 'dev-intent'))) { console.log('самопроверка грейдера: нет selftest/dev-intent — пропущена'); return true; }
  const r = spawnSync(process.execPath, [join(here, 'grade-dev-intent.mjs'), '--selftest'], { encoding: 'utf8' });
  const last = (r.stdout ?? '').trim().split('\n').at(-1);
  console.log(`самопроверка грейдера: ${last}`);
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
  const boxRoot = join(process.env.DI_BOX ?? realpathSync.native(tmpdir()), 'dev-intent', basename(roundDir));
  const bin = dry ? (() => { try { return claudeBin(); } catch (e) { return `(${e.message})`; } })() : claudeBin();

  const settings = [
    `раунд: ${slash(roundDir)}`,
    `модель: ${model}; прогонов на кейс: ${n}; кейсы: ${ids.join(', ')}; параллельно: ${CONC}; таймаут: ${TIMEOUT / 1000} с`,
    `repairy: ${slash(repairySrc)}, HEAD ${repairyHead()}`,
    `песочницы: ${slash(boxRoot)}`,
    `claude: ${slash(bin)}${dry ? ' (сухой прогон — не вызывается)' : ''}`,
  ];
  console.log(settings.join('\n'));
  if (!dry) {
    writeFileSync(join(roundDir, '_settings.txt'), settings.join('\n') + '\n');
    if (!graderSelftest()) throw new Error('грейдер не прошёл самопроверку — прогоны не запускаю');
  }

  const jobs = [];
  for (const id of ids) for (let i = 1; i <= n; i++) jobs.push({ id, i, tag: `${id}/run-${String(i).padStart(2, '0')}` });
  const queue = [...jobs];
  let problems = 0;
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
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, 'prompt.md'), `${prompt.text}\n--append-system-prompt: ${prompt.system}\n`);
      if (bad.length || missing.length) {
        problems++;
        console.log(`прогон ${job.tag}: ПЕСОЧНИЦА НЕ ГОДНА — ${[...bad.slice(0, 10), ...missing.map((p) => `путь из промпта не существует: ${p}`)].join('; ')}`);
        continue;
      }
      if (dry) {
        const files = walk(ws);
        const count = (pre) => files.filter((f) => f.startsWith(pre)).length;
        console.log([
          '',
          `── ${job.tag} · сухой прогон`,
          `песочница: ${slash(ws)}`,
          `рабочая папка: ${slash(cwd)}`,
          `файлов: repairy-web ${count('repairy-web/') - count('repairy-web/.claude/')}, repairy-api ${count('repairy-api/') - count('repairy-api/.claude/')}, specs ${count('specs/')} (${files.filter((f) => f.startsWith('specs/')).join(', ')})`,
          `скилл: ${c.a}/.claude/skills/dev-intent/SKILL.md ${existsSync(join(cwd, '.claude', 'skills', 'dev-intent', 'SKILL.md')) ? '✓' : '✗'}`,
          `караул: ключа и плана нет, файлы — ровно засев ✓`,
          `пути промпта: ${prompt.paths.map((p) => `${p} ${existsSync(p) ? '✓' : '✗'}`).join('; ')}`,
          'промпт (stdin):',
          ...prompt.text.trimEnd().split('\n').map((l) => '  | ' + l),
          `системный промпт (--append-system-prompt): ${prompt.system}`,
        ].join('\n'));
        continue;
      }
      const before = snapshot(ws);
      const t0 = Date.now();
      const code = await runClaude(bin, cwd, prompt.text, prompt.system, model, out);
      const ms = Date.now() - t0;
      const changed = diffSnap(before, snapshot(ws));
      if (changed.length) writeFileSync(join(out, '_changed.txt'), changed.join('\n') + '\n');
      const r = extract(out, code);
      Object.assign(job, r, { ms });
      writeFileSync(join(out, '_meta.json'), JSON.stringify({ case: job.id, key: c.key, a: c.a, b: c.b, ws: slash(ws), cwd: slash(cwd),
        model, code, ms, cost: r.cost, skillInInit: r.loaded, changed }, null, 2) + '\n');
      console.log(`прогон ${job.tag}: код ${code}, ${Math.round(ms / 1000)} с, $${r.cost.toFixed(3)}${r.loaded ? '' : ', скилла нет в init'}${changed.length ? `, изменено файлов ${changed.length}` : ''}${r.failure ? ` — НЕ ИЗМЕРЕНО: ${r.failure.split('\n')[0]}` : ''}`);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, CONC) }, worker));

  if (dry) {
    console.log(`\nСУХОЙ ПРОГОН: песочниц ${jobs.length - problems} из ${jobs.length} годны; оставлены в ${slash(boxRoot)}`);
    if (problems) process.exitCode = 1;
    return;
  }
  const ran = jobs.filter((j) => !j.skipped && j.cost != null);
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
  console.log(`\nготово: прогонов ${ran.length}, с ответом ${measured}, не измерено ${ran.length - measured}${problems ? `, песочница не годна ${problems}` : ''}`);
  console.log(`цена запуска: $${cost.toFixed(2)}; всего по раунду: $${total.toFixed(2)}`);
  console.log(`оценка: node ${slash(join(here, 'grade-dev-intent.mjs'))} ${slash(roundDir)}`);
}

/** Файл запущен напрямую, а не импортирован (пути — без 8.3 и регистра диска). */
export const isMain = (url) => {
  try { return !!process.argv[1] && realpathSync.native(process.argv[1]).toLowerCase() === realpathSync.native(fileURLToPath(url)).toLowerCase(); } catch { return false; }
};

if (isMain(import.meta.url)) main().catch((e) => { console.error(e); process.exit(1); });
