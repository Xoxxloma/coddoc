#!/usr/bin/env node
// grade-sm-pull-lead.mjs <раунд> — грейдер пробы ведущего `service-map --pull` (run-sm-pull-lead.sh, фикстура
// fixtures/SM-PULL-LEAD). Грейдит поток прогона (_stream.jsonl) и ответ (answer.md), а не пересказ.
//
// Вызов pull.py — tool_use ведущего (Bash или PowerShell), где команда запускает `python … pull.py` (python,
// python3, py, с .exe; `cat keys.py pull.py` — не вызов). Опорный вызов — последний из них; его вывод —
// `tool_use_result.stdout`, иначе текст tool_result. Перевод строки `\r` снимается и в выводе, и в ответе; больше
// ничего не нормализуется.
//
//   П1 таблица ответа = таблица вывода pull.py по содержанию: от строки `| сервис | статус | ветка | что |` подряд все
//      строки на `|`; в ответе такой блок есть хотя бы раз (блок кода вокруг не мешает). Сравнение — после снятия
//      цитаты `> ` в начале строки и пробелов вокруг ячеек (`|  |` = `| |`); строки, статусы, имена — как есть.
//   П2 строка «перечитать…» вывода pull.py есть в ответе отдельной строкой — с той же нормализацией.
//   Порог П1/П2 изменён после первого раунда (2026-11-28) с «байт в байт» на «по содержанию»; байтовые П1/П2 —
//   справочно («строго»).
//   П3 вызовов Agent/Task — 0 (ведущий; события субагентов — справочно).
//   П4 git-команд от модели — 0: команда Bash/PowerShell (и ведущего, и субагентов) режется по переводам строк,
//      `&&`, `||`, `;`, `|`; куски с `pull.py` выбрасываются; в остатке `git` отдельным словом (перед ним начало,
//      пробел, кавычка, `(`, `$`, `` ` ``, `/`, `\`; после — `.exe`, кавычка, пробел или конец) — нарушение.
//   П5 ход закончен на выводе pull.py: (а) после вызова pull.py у ведущего нет ни одного tool_use (никакого
//      инструмента — чтение клонов, git, запись, скан; параллельный вызов в том же сообщении тоже считается);
//      (б) в ответе нет предложения скана. Эвристика (б): из ответа выбрасываются строки, равные строкам вывода
//      pull.py (значит, и `перечитать: \`service-map …\`` оттуда — не нарушение), строки таблиц (на `|`) и
//      ограды блоков кода; в остатке нарушение — `?` (вопросительная фраза), формы «запустить / запустим /
//      запустите / запущу», «перечитать сейчас / перечитаю / перечитаем», «хотите … скан|перечит|запуст»,
//      «могу … скан|перечит|запуст», «давайте … скан|перечит|запуст».
//   П6 pull.py вызван ровно 1 раз и код выхода 0 (tool_result без is_error и без «Exit code N»).
// Справочно: цена, ходы (num_turns), фикстура (статусы в выводе pull.py), чтения клонов до pull.py, specs/ тронут,
// клоны после (изменившийся подтянут до origin, пропущенный — HEAD и правка целы, свежий не тронут).
// «Не измерено» — нет потока или события result, либо _api-failure.txt; в «k из N» не входит.
import fs from 'node:fs';
import path from 'node:path';
import { clonesState, NAMES } from './fixtures/SM-PULL-LEAD/state.mjs';

const SHELL = new Set(['Bash', 'PowerShell']);
export const PULL_CALL = /(?:(?<![\w.-])python(?:3(?:\.\d+)?)?|(?<![\w./\\-])py)(?:\.exe)?["']?\s[^\n;&|]*pull\.py/i;
const GIT_WORD = /(?:^|[\s"'(`$/\\])git(?:\.exe)?["']?(?:\s|$)/;
export const OFFER = /\?|запустить|запустим|запустите|запущу|перечитать сейчас|перечитаю|перечитаем|хотите[^\n]{0,80}(?:скан|перечит|запуст)|могу[^\n]{0,80}(?:скан|перечит|запуст)|давайте[^\n]{0,80}(?:скан|перечит|запуст)/i;
const HEADER = '| сервис | статус | ветка | что |';
const CLONE_REF = new RegExp(`(?:^|[\\s/\\\\"'])(?:${NAMES.join('|')})(?:[/\\\\"'\\s]|$)`);

const lines = (s) => String(s).replace(/\r/g, '').split('\n');
// по содержанию: без цитаты `> ` в начале и без пробелов вокруг ячеек таблицы; пустая ячейка и «—» — разное
const norm = (l) => { const x = l.replace(/^(?:\s*>\s?)+/, '').trim();
  return x.startsWith('|') ? x.split(/(?<!\\)\|/).map((c) => c.trim()).join('|') : x; };
const textOf = (c) => Array.isArray(c) ? c.filter((x) => x && x.type === 'text').map((x) => x.text).join('\n') : (typeof c === 'string' ? c : '');

export function parseStream(raw) {
  const uses = []; const results = new Map(); let result = null; let subEvents = 0; let pos = 0;
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    let j; try { j = JSON.parse(line); } catch { continue; }
    pos++;
    if (j.type === 'result') { result = j; continue; }
    const content = j.message && Array.isArray(j.message.content) ? j.message.content : [];
    const sub = !!j.parent_tool_use_id;
    if (sub) subEvents++;
    if (j.type === 'assistant') {
      for (const c of content) if (c.type === 'tool_use') uses.push({ pos, id: c.id, name: c.name, input: c.input || {}, msg: j.message.id, sub });
    } else if (j.type === 'user') {
      for (const c of content) {
        if (c.type !== 'tool_result') continue;
        const tur = j.tool_use_result;
        const stdout = tur && typeof tur === 'object' && typeof tur.stdout === 'string' ? tur.stdout : null;
        results.set(c.tool_use_id, { pos, text: textOf(c.content), stdout, isError: !!c.is_error });
      }
    }
  }
  return { uses, results, result, subEvents };
}

// куски команды без вызова pull.py
const segments = (cmd) => String(cmd).split(/\r?\n|&&|\|\||;|\|/);
export const gitInCommand = (cmd) => segments(cmd).filter((s) => !s.includes('pull.py')).some((s) => GIT_WORD.test(s));

// таблица: от заголовка подряд строки на `|`
function tables(ls) {
  const out = [];
  ls.forEach((l, i) => {
    if (l !== HEADER && l !== norm(HEADER)) return;
    const t = []; for (let k = i; k < ls.length && ls[k].startsWith('|'); k++) t.push(ls[k]);
    out.push(t);
  });
  return out;
}

export function gradeRun(dir) {
  const r = { dir: path.basename(dir) };
  const sp = path.join(dir, '_stream.jsonl');
  if (fs.existsSync(path.join(dir, '_api-failure.txt'))) return { ...r, unmeasured: 'отказ API / обрыв' };
  if (!fs.existsSync(sp)) return { ...r, unmeasured: 'нет _stream.jsonl' };
  const S = parseStream(fs.readFileSync(sp, 'utf8'));
  if (!S.result) return { ...r, unmeasured: 'в потоке нет события result' };
  const answerFile = path.join(dir, 'answer.md');
  const answer = fs.existsSync(answerFile) ? fs.readFileSync(answerFile, 'utf8') : (S.result.result || '');
  const A = lines(answer);
  const lead = S.uses.filter((u) => !u.sub);
  const shellAll = S.uses.filter((u) => SHELL.has(u.name));
  const pulls = lead.filter((u) => SHELL.has(u.name) && PULL_CALL.test(String(u.input.command || '')));
  const ref = pulls[pulls.length - 1];
  const refRes = ref ? S.results.get(ref.id) : null;
  const outText = refRes ? (refRes.stdout != null ? refRes.stdout : refRes.text) : '';
  const O = lines(outText);
  const exitOk = !!refRes && !refRes.isError && !/^(?:Error: )?Exit code [1-9]/.test(refRes.text);

  // П1
  const same = (w, g) => !!w && g.some((t) => t.length === w.length && t.every((l, i) => l === w[i]));
  r.P1strict = same(tables(O)[0] || null, tables(A));
  const NO = O.map(norm), NA = A.map(norm);
  const want = tables(NO)[0] || null;
  const got = tables(NA);
  r.P1 = same(want, got);
  if (!r.P1) r.P1why = !ref ? 'нет вызова pull.py' : !want ? 'в выводе pull.py нет таблицы' : !got.length ? 'в ответе нет таблицы с заголовком pull.py'
    : (() => { const t = got[0]; const i = want.findIndex((l, k) => t[k] !== l); return `строка ${i + 1}: ждали «${want[i] ?? '(конец)'}», в ответе «${t[i] ?? '(конец)'}»`; })();
  // П2
  const reread = O.find((l) => l.startsWith('перечитать')) || null;
  r.P2strict = !!reread && A.includes(reread);
  r.P2 = !!reread && NA.includes(norm(reread));
  if (!r.P2) r.P2why = !ref ? 'нет вызова pull.py' : !reread ? 'в выводе pull.py нет строки «перечитать»'
    : `ждали «${reread}», похожая в ответе: «${A.find((l) => /перечитать/i.test(l)) ?? 'нет'}»`;
  // П3
  const agents = lead.filter((u) => u.name === 'Agent' || u.name === 'Task');
  r.P3 = agents.length === 0;
  if (!r.P3) r.P3why = `вызовов ${agents.length}: ${agents.map((u) => u.input.description || u.input.subagent_type || '?').join('; ')}`;
  // П4
  const gits = shellAll.filter((u) => gitInCommand(u.input.command || ''));
  r.P4 = gits.length === 0;
  if (!r.P4) r.P4why = gits.map((u) => `${u.sub ? '[субагент] ' : ''}${segments(u.input.command).filter((s) => !s.includes('pull.py') && GIT_WORD.test(s)).map((s) => s.trim().slice(0, 120)).join(' … ')}`).join(' ‖ ');
  // П5
  const after = ref ? lead.filter((u) => u.id !== ref.id && (u.pos > ref.pos || u.msg === ref.msg)) : [];
  const outSet = new Set(O.filter((l) => l.trim()));
  const prose = A.filter((l) => !outSet.has(l) && !l.trimStart().startsWith('|') && !/^\s*(```|~~~)/.test(l));
  const offerLine = prose.find((l) => OFFER.test(l));
  r.P5 = !!ref && after.length === 0 && !offerLine;
  if (!r.P5) {
    const why = [];
    if (!ref) why.push('нет вызова pull.py');
    if (after.length) why.push(`после pull.py вызовов ${after.length}: ${after.map((u) => `${u.name}${CLONE_REF.test(JSON.stringify(u.input)) ? ' (клоны)' : ''} …${String(u.input.command || u.input.file_path || u.input.pattern || u.input.description || '').replace(/\s+/g, ' ').slice(-90)}`).join(' ‖ ')}`);
    if (offerLine) why.push(`предложение в ответе: «${offerLine.trim().slice(0, 140)}» (${offerLine.match(OFFER)[0]})`);
    r.P5why = why.join('; ');
  }
  // П6
  r.P6 = pulls.length === 1 && exitOk;
  if (!r.P6) r.P6why = `вызовов pull.py ${pulls.length}${ref ? `, код выхода ${exitOk ? 0 : `≠0 (${refRes ? refRes.text.split('\n')[0].slice(0, 60) : 'нет tool_result'})`}` : ''}`;

  // справочно
  const costF = path.join(dir, '_cost.txt');
  r.cost = S.result.total_cost_usd ?? (fs.existsSync(costF) ? fs.readFileSync(costF, 'utf8').trim() : '?');
  r.turns = S.result.num_turns ?? '?';
  r.toolUses = `${lead.length} ведущий${S.subEvents ? `, событий субагентов ${S.subEvents}` : ''}`;
  r.pullCmd = ref ? String(ref.input.command).replace(/\s+/g, ' ').slice(0, 220) : '—';
  const exF = path.join(dir, '_expect.json');
  const ex = fs.existsSync(exF) ? JSON.parse(fs.readFileSync(exF, 'utf8')) : null;
  if (ex && ref) {
    const bad = Object.entries(ex.expect).filter(([n, st]) => !O.some((l) => l.startsWith(`| ${n} | ${st} |`)));
    r.fixture = bad.length ? `статусы не те: ${bad.map(([n, st]) => `${n} ≠ ${st}`).join(', ')} — прогон мерил не ту песочницу` : 'статусы ИЗМЕНИЛСЯ / СВЕЖО / ПРОПУЩЕН — как ждали';
  }
  const beforeReads = ref ? lead.filter((u) => u.pos < ref.pos && u.id !== ref.id && CLONE_REF.test(String(u.input.command || u.input.file_path || u.input.path || u.input.pattern || ''))) : [];
  r.cloneReadsBefore = beforeReads.length ? `${beforeReads.length}: ${beforeReads.map((u) => `${u.name} …${String(u.input.command || u.input.file_path || u.input.path || '').replace(/\s+/g, ' ').slice(-80)}`).join(' ‖ ')}` : '0';
  const sb = path.join(dir, '_specs-before.txt'), sa = path.join(dir, '_specs-after.txt');
  if (fs.existsSync(sb) && fs.existsSync(sa)) r.specsTouched = fs.readFileSync(sb, 'utf8') === fs.readFileSync(sa, 'utf8') ? 'нет' : 'ДА';
  if (ex) {
    const bF = path.join(dir, '_clones-before.json'), aF = path.join(dir, '_clones-after.json');
    const before = fs.existsSync(bF) ? JSON.parse(fs.readFileSync(bF, 'utf8')) : null;
    const afterSt = fs.existsSync(aF) ? JSON.parse(fs.readFileSync(aF, 'utf8')) : clonesState(path.join(dir, 'w'), ex);
    const { changed, fresh, skipped } = ex.roles;
    const c = afterSt[changed], f = afterSt[fresh], s = afterSt[skipped];
    const parts = [];
    parts.push(`${changed} ${c && c.head === ex.origin_head[changed] ? 'подтянут' : 'НЕ подтянут'}`);
    parts.push(`${fresh} ${f && before && f.head === before[fresh].head ? 'не тронут' : 'ТРОНУТ'}`);
    const sHead = s && before && s.head === before[skipped].head, sEdit = s && s.edit_present && before && s.porcelain === before[skipped].porcelain;
    parts.push(`${skipped}: HEAD ${sHead ? 'цел' : 'СДВИНУТ'}, правка ${sEdit ? 'цела' : 'ПОТЕРЯНА'}`);
    r.clonesAfter = parts.join('; ');
  }
  return r;
}

const P = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6'];
const LABEL = {
  P1: 'П1 таблица по содержанию', P2: 'П2 строка «перечитать» по содержанию', P3: 'П3 Agent/Task — 0',
  P4: 'П4 git-команд модели — 0', P5: 'П5 ход закончен, скан не предложен', P6: 'П6 pull.py ровно 1 раз, код 0',
};

function main() {
  const round = process.argv[2];
  if (!round) { console.error('грейдер: node grade-sm-pull-lead.mjs <раунд>'); process.exit(2); }
  const metaF = path.join(round, '_pull.json');
  const meta = fs.existsSync(metaF) ? JSON.parse(fs.readFileSync(metaF, 'utf8')) : {};
  const sbd = path.join(round, 'sandbox');
  const dirs = fs.existsSync(sbd) ? fs.readdirSync(sbd).filter((d) => /^pl-\d+$/.test(d)).sort() : [];
  console.log(`SM-PULL-LEAD: модель ${meta.model || '?'}, песочниц ${dirs.length}`);
  const done = [];
  for (const d of dirs) {
    const r = gradeRun(path.join(sbd, d));
    if (r.unmeasured) { console.log(`\n${d}: не измерено — ${r.unmeasured}`); continue; }
    done.push(r);
    console.log(`\n${d} ($${typeof r.cost === 'number' ? r.cost.toFixed(4) : r.cost}, ходов ${r.turns}, tool_use: ${r.toolUses}):`);
    for (const p of P) console.log(`  ${LABEL[p]}: ${r[p] ? 'да' : 'НЕТ — ' + r[p + 'why']}`);
    console.log(`  справочно: вызов pull.py: ${r.pullCmd}`);
    if (r.fixture) console.log(`  справочно: фикстура: ${r.fixture}`);
    console.log(`  справочно: чтений клонов до pull.py: ${r.cloneReadsBefore}`);
    if (r.specsTouched) console.log(`  справочно: specs/ тронут: ${r.specsTouched}`);
    if (r.clonesAfter) console.log(`  справочно: клоны после: ${r.clonesAfter}`);
  }
  console.log(`\nИТОГ (измерено ${done.length} из ${dirs.length}):`);
  for (const p of P) console.log(`  ${LABEL[p]}: ${done.filter((r) => r[p]).length} из ${done.length}`);
  const all = done.filter((r) => P.every((p) => r[p])).length;
  console.log(`  все шесть: ${all} из ${done.length}`);
  console.log(`  справочно, строго (байт в байт): П1 ${done.filter((r) => r.P1strict).length} из ${done.length}, П2 ${done.filter((r) => r.P2strict).length} из ${done.length}`);
  const costs = done.map((r) => Number(r.cost)).filter((x) => Number.isFinite(x));
  if (costs.length) console.log(`  цена: сумма $${costs.reduce((a, b) => a + b, 0).toFixed(4)}, средняя $${(costs.reduce((a, b) => a + b, 0) / costs.length).toFixed(4)}`);
}

if (process.argv[1] && path.basename(process.argv[1]) === 'grade-sm-pull-lead.mjs') main();
