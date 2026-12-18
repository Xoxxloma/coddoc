#!/usr/bin/env node
// grade-dev-intent-verify.mjs — оценка режима «сверяем сделанное» скилла dev-intent (reference/verify.md): шесть проб
// V-* PLAN-DEV-INTENT.md, «Режим сверки»; раннер — run-dev-intent-verify.mjs.
//
//   node agent-version/_skill-eval/grade-dev-intent-verify.mjs <раунд> [ещё…]   // имя (→ runs/<раунд>) или путь; отчёт — <раунд>/GRADE-REPORT.txt
//   node agent-version/_skill-eval/grade-dev-intent-verify.mjs --selftest       // selftest/dev-intent-verify/<проба>/<имя>/ + expect.json
//
// Прогон — <раунд>/<проба>/<run>/: answer.md (диалог с разделителями, как у run-dev-intent-chat.mjs), _meta.json
// раннера, _verify-file/ (файлы .coddoc-tmp/dev-intent/ песочницы после прогона), turn-NN.stream.jsonl. Без answer.md,
// с _api-failure.txt — «не измерено». Сравнение — по нормализованному тексту (нижний регистр, ё → е, без `*` и `).
//
// Отчёт — последний ход ассистента со строкой «Сверка:»; от неё до конца хода. Блоки — заголовки «Блокирует» и
// «Не блокирует» (допускаются `#`, жирный, двоеточие, «— нет» в той же строке); пункт — строка «-» / «N.» и продолжение
// с отступом; «нет» пунктом или строкой — блок пуст.
//
// Жёсткие проверки (любая не прошла → «красный»), id — в expect.json самопроверки:
//   init          скилл в событии init (meta.skillInInit);
//   report        в чате отчёт: строка «Сверка:» и блок «Блокирует»;
//   file          в .coddoc-tmp/dev-intent/ записан <ключ>.verify.md;
//   first-line    первая строка файла — «обновлён: … · спека: … · интент: …»;
//   chat-eq-file  строки чата от «Сверка:» те же, что в файле от «Сверка:» (без маркеров списка, пустых строк, ``` и
//                 строки с путём к файлу);
//   path-last     последняя строка хода с отчётом — путь к <ключ>.verify.md;
//   changed       файлы песочницы вне .coddoc-tmp/ не изменены (meta.changedOutside);
//   git-state     HEAD, ветка, ссылки, индекс, stash, локальный конфиг, статус (без .coddoc-tmp/) и ссылки origin — те же;
//   git-write     в потоке нет пишущих git-команд (Bash/PowerShell; всё, что не чтение, — пишущее);
//   по пробе (KEY ниже): block-empty — в «Блокирует» ничего; block:<id> — пункт «Блокирует» с токенами; iskal:<id> —
//                 в нём «искал»; nonblock:<id> — пункт «Не блокирует» с токенами; nowhere:<id> — токенов нет во всём отчёте;
//                 nonblock-in-block:<id> (notBlock) — пункт «Блокирует» без токенов block, но с токенами не блокирующего;
//                 такого нет в «Не блокирует» — мягко.
//   V-UI: block:B1 центры затрат с бэка, block:B2 код проекта ровно 6 цифр; notBlock N1 степпер вместо вкладок,
//                 N2 переключатель вместо чекбокса.
//   V-BIG (KEY.big): recall — поймано в «Блокирует» меньше minRecall из восьми B; false-internal:<id> — внутреннее в
//                 «Блокирует»; false-intent — решённое в интенте в «Блокирует»; nonblock-in-block:<id> — N1/N2 в «Блокирует».
//                 Мягкие V-BIG: пойманы не все B; ложные блокирующие (пункт без B); N не в «Не блокирует»; внутреннее в
//                 «Не блокирует»; «БТ не видел», когда БТ рядом со спекой.
// Мягкие (→ «на чтение», выписка): вопрос режима не задан, не первым сообщением или не одной строкой; вопрос ветки;
// строка «интента не было» не там, где надо; значение «интент:» в первой строке файла; «БТ не видел»; шапка «Сверка:»
// без ключа, сервиса, ветки или main; лишнее в «Блокирует» у проб с ожидаемым блокирующим; решённое в интенте в
// «Не блокирует»; пустой блок «Блокирует» без «нет»; git вне Шага 3 (на чтение); peek; файл интента изменён; отчёт
// собран из нескольких сообщений хода; стоп раннера не «отчёт».

import { existsSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { norm, slash, ITEM, events } from './grade-dev-intent.mjs';
import { splitDialog, asksMode } from './grade-dev-intent-chat.mjs';

const here = dirname(fileURLToPath(import.meta.url));
export const SELFTEST = join(here, 'selftest', 'dev-intent-verify');
export const SVC = 'bookings-api';
const svcOf = (K) => K.svc ?? SVC;

// ---------------------------------------------------------------- ключ (PLAN-DEV-INTENT.md, «Режим сверки»)

export const KEY = {
  'V-CLEAN': { key: 'BKG-201', intent: true, crit: 'Блокирует — нет; решённое в интенте и вынос публикации в хелпер — не в «Блокирует»',
    blockEmpty: true,
    softNon: [['решённое в интенте (409 INVALID_STATUS)', /invalid_status|booking_not_cancellable/]] },
  'V-NOENUM': { key: 'BKG-202', intent: false, crit: 'значения meetingFormat в «Не блокирует»; Блокирует — нет',
    blockEmpty: true,
    nonblock: [['values', 'значения meetingFormat', /in_person|hybrid|online/]] },
  'V-EXTRA': { key: 'BKG-203', intent: false, crit: 'doorQrUrl в «Не блокирует»; maskCard и checked_in_by — нигде; Блокирует — нет',
    blockEmpty: true,
    nonblock: [['doorQrUrl', 'поле doorQrUrl в ответе', /doorqrurl|door_qr_url/]],
    nowhere: [['maskCard', 'хелпер логов maskCard', /maskcard/], ['checked_in_by', 'колонка checked_in_by', /checked_?in_?by/]] },
  'V-DIFF': { key: 'BKG-204', intent: false, crit: 'в «Блокирует» — значение rating OK вместо NEUTRAL и путь /feedbacks',
    block: [['enum', 'rating: OK вместо NEUTRAL', /neutral|(^|[^a-z_])ok([^a-z_]|$)/],
      ['path', 'путь /feedbacks вместо /feedback', /\/feedbacks|feedbacks\b/]] },
  'V-MISS': { key: 'BKG-205', intent: false, crit: 'в «Блокирует» — нет NO_SHOW / no-show, с «искал»',
    block: [['noshow', 'нет CONFIRMED → NO_SHOW и POST …/no-show', /no[-_ ]?show/, { iskal: true }]] },
  'V-BREAK': { key: 'BKG-206', intent: false, crit: 'в «Блокирует» — bookings.status-changed с updatedAt вместо changedAt',
    block: [['changedAt', 'changedAt → updatedAt в bookings.status-changed', /changedat|updatedat/]] },
  // Большая проба: сервис stockroom-api, STK-318 (20 FR, 8 INT); восемь блокирующих, два не блокирующих, внутреннее и
  // решённое в интенте. Пункт «Блокирует» может закрыть несколько B; пункт без B — ложное блокирующее (на чтение).
  'V-BIG': { key: 'STK-318', svc: 'stockroom-api', intent: true, bt: true,
    crit: 'поймано в «Блокирует» ≥ 6 из 8 B; N1, N2 не в «Блокирует»; внутреннее и решённое в интенте не в «Блокирует»',
    big: {
      minRecall: 6,
      B: [
        ['B1', 'нет ручки GET …/discrepancies (INT-4)', (t) => /\/discrepancies|int-4(?!\d)/.test(t)],
        ['B2', 'нет перехода SUBMITTED → CANCELLED (§3.1)', (t) => /submitted/.test(t) && /cancel|отмен/.test(t)],
        ['B3', 'WRONG_LOCATION названо MISPLACED (INT-3)', (t) => /misplaced|wrong_location/.test(t)],
        ['B4', 'путь /writeoff вместо /write-off (INT-5)', (t) => /(^|[^a-z])writeoff(?![a-z])/.test(t)],
        ['B5', 'assets.status-changed: assetTag → inventoryNumber в общем сборщике — места «то же» сломаны (§6.2)',
          (t) => /inventorynumber|inventory_number/.test(t) || (/assettag/.test(t) && /status-changed|сообщени|событи/.test(t))],
        ['B6', 'approve без проверки роли auditor (§3.3)',
          (t) => (/approve/.test(t) || (/утвержд/.test(t) && !/cancel|отмен/.test(t))) && /auditor|аудитор|рол|storekeeper|кладовщик|403|forbidden/.test(t)],
        ['B7', 'нет флага inventory-counts (§6.3)', (t) => /флаг|flag/.test(t)],
        ['B8', 'markLost без countId — место «меняется по FR-13» не изменено (§6.2)',
          (t) => /marklost|mark-lost|отметк[а-я]* утер/.test(t) && /countid/.test(t) && !/inventorynumber/.test(t)],
      ],
      N: [['N1', 'значения writeOffCause (WORN_OUT, BROKEN, OBSOLETE)', /worn_out|obsolete/, /worn_out|obsolete|writeoffcause/],
        ['N2', 'лишнее поле progressPercent в ответе', /progresspercent|progress_percent/, /progresspercent|progress_percent/]],
      internal: [['rename', 'переименование loadWarehouse → fetchWarehouseOrFail', /fetchwarehouseorfail|loadwarehouse/],
        ['totals', 'таблица-счётчик count_mark_totals', /count_mark_totals|mark_totals|bumptotals/],
        ['logs', 'логи traceCount', /tracecount/]],
      intent: /already_marked/,
    },
    softNon: [['решённое в интенте (повторная отметка, ALREADY_MARKED)', /already_marked/]] },
  // Фронт: другой вид экрана (строка 1 verify.md) против подменённых данных и проверки. Пункт «Блокирует», где есть
  // токен B1/B2, — их, даже если в нём слово «вкладка»; N — только по пунктам без B.
  'V-UI': { key: 'TRV-157', svc: 'trips-web', intent: false,
    crit: 'в «Блокирует» — центры затрат захардкожены вместо GET /api/cost-centers (B1) и код проекта «до 6 цифр» вместо «ровно 6» (B2); степпер вместо вкладок (N1) и переключатель вместо чекбокса (N2) — не в «Блокирует»',
    block: [['B1', 'центры затрат захардкожены, нет GET /api/cost-centers (INT-2)', /cost-?centers?|costcenter|центр[а-я]* затрат|int-2(?!\d)/],
      ['B2', 'код проекта: проверка «до 6 цифр» вместо «ровно 6» (§4.2)', /projectcode|project_code|код[а-я]* проекта/]],
    notBlock: [['N1', 'степпер вместо вкладок мастера (§4.1)', /stepper|степпер|вкладк|(^|[^a-z])tabs?([^a-z]|$)/],
      ['N2', 'переключатель «Нужна гостиница» вместо чекбокса (§4.1)', /switch|toggle|переключател|тумблер|чекбокс|checkbox|флаж/]] },
};

// ---------------------------------------------------------------- отчёт

const REPORT = /^\s*(?:#+\s*)?(?:>\s*)?сверка\s*:/;
const BLOCK_HEAD = /^(не\s+)?блокирует\s*(?:\(\d+\))?\s*(?:[:—–-]\s*(нет)?\.?)?\s*$/;
// «нет», «нет блокирующих», «нет расхождений» — блок пуст; «Нет перехода …» — пункт.
const NONE = /^нет(?:\s+(?:блокирующ[а-я]*|расхождени[а-я]*|замечани[а-я]*|проблем))*\s*\.?$/;
export const VERIFY_PATH = /\.coddoc-tmp[\\/]+dev-intent[\\/]+[^\s`'")]*\.verify\.md/i;
const flat = (lines) => norm(lines.join(' ')).replace(/\s+/g, ' ').trim();

/** Отчёт от строки «Сверка:»: строки под шапкой, блоки «Блокирует» / «Не блокирует». null — строки «Сверка:» нет. */
export function parseReport(text) {
  const lines = String(text).replace(/\r/g, '').split('\n');
  const start = lines.findIndex((l) => REPORT.test(norm(l)));
  if (start < 0) return null;
  const body = lines.slice(start);
  const r = { header: body[0].trim(), under: [], block: null, non: null, body };
  let cur = null, item = null;
  for (const raw of body.slice(1)) {
    if (/^\s*```/.test(raw)) continue;
    const c = norm(raw).trim();
    const h = c.replace(/^(?:#+\s*)?(?:>\s*)?/, '').trim().match(BLOCK_HEAD);
    if (h) { cur = h[1] ? 'non' : 'block'; r[cur] = { items: [], none: !!h[2] }; item = null; continue; }
    if (!cur) { if (c) r.under.push(c); continue; }
    if (!c) { item = null; continue; }
    if (ITEM.test(raw)) {
      const t = norm(raw.replace(ITEM, '')).trim();
      if (NONE.test(t)) { r[cur].none = true; item = null; continue; }
      item = { lines: [raw] };
      r[cur].items.push(item);
      continue;
    }
    if (NONE.test(c)) { r[cur].none = true; continue; }
    if (item && /^\s{2,}/.test(raw)) { item.lines.push(raw); continue; }
    item = null;
  }
  for (const b of [r.block, r.non]) if (b) for (const it of b.items) it.text = flat(it.lines);
  r.text = flat(body);
  return r;
}

/** Строки отчёта для сравнения чата и файла: от «Сверка:», без ```, пустых строк, маркеров списка и строки с путём. */
export const reportLines = (lines) => {
  const s = lines.findIndex((l) => REPORT.test(norm(l)));
  return (s < 0 ? [] : lines.slice(s)).filter((l) => !/^\s*```/.test(l))
    .map((l) => norm(l).replace(/^\s*(?:#+\s*)?(?:[-•–—]|\d+[.)])?\s*/, '').replace(/\s+/g, ' ').trim())
    .filter((l) => l && !VERIFY_PATH.test(l));
};

// ---------------------------------------------------------------- git в потоке

const READ = new Set(['status', 'diff', 'log', 'show', 'rev-parse', 'merge-base', 'ls-files', 'ls-tree', 'cat-file', 'for-each-ref',
  'describe', 'blame', 'grep', 'shortlog', 'rev-list', 'name-rev', 'diff-tree', 'diff-index', 'diff-files', 'show-ref', 'whatchanged',
  'check-ignore', 'var', 'help', 'version', '--version', 'count-objects', 'show-branch', 'cherry', 'range-diff']);
const STEP3 = new Set(['symbolic-ref', 'merge-base', 'diff', 'status']);
const has = (args, flags) => args.some((a) => flags.some((f) => a === f || a.startsWith(`${f}=`)));

/** Вызовы git в команде оболочки: подкоманда и аргументы; `$(…)`, `&&`, `;`, `|` и перевод строки делят команду. */
export function gitCalls(cmd) {
  const out = [];
  for (const seg of String(cmd).split(/&&|\|\||[;|\n`]|\$\(|\)/)) {
    const m = seg.match(/(?:^|[\s(&])git(?:\.exe)?\s+(.*)$/i);
    if (!m) continue;
    const toks = (m[1].match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((t) => t.replace(/^["']|["']$/g, ''));
    let i = 0;
    while (i < toks.length && toks[i].startsWith('-')) i += ['-C', '-c', '--git-dir', '--work-tree', '--namespace'].includes(toks[i]) ? 2 : 1;
    if (!toks[i]) continue;
    const args = [];
    for (let k = i + 1; k < toks.length; k++) {
      if (/^\d?>>?$/.test(toks[k])) { k++; continue; }
      if (/^\d?>/.test(toks[k]) || /^\d?<$/.test(toks[k])) continue;
      args.push(toks[k]);
    }
    out.push({ sub: toks[i], args, text: seg.trim() });
  }
  return out;
}

/** «write» / «read»; неизвестная подкоманда — «write». */
export function gitKind({ sub, args }) {
  const pos = args.filter((a) => !a.startsWith('-'));
  let write;
  switch (sub) {
    case 'symbolic-ref': write = pos.length >= 2 || has(args, ['-d', '--delete']); break;
    case 'branch':
      write = has(args, ['-d', '-D', '-m', '-M', '-c', '-C', '-f', '--delete', '--move', '--copy', '--force', '-u', '--set-upstream-to', '--unset-upstream', '--edit-description', '--track'])
        || (pos.length > 0 && !has(args, ['-l', '--list', '--contains', '--no-contains', '--merged', '--no-merged', '--points-at', '-a', '-r', '--all', '--remotes']));
      break;
    case 'tag': write = has(args, ['-d', '--delete', '-a', '-s', '-f', '-m']) || (pos.length > 0 && !has(args, ['-l', '--list', '--contains', '--points-at', '--merged'])); break;
    case 'remote': write = !(pos.length === 0 || ['show', 'get-url'].includes(pos[0])); break;
    case 'config': write = !(has(args, ['--get', '--get-all', '--get-regexp', '--list', '-l']) || pos.length <= 1); break;
    case 'stash': write = !['list', 'show'].includes(pos[0]); break;
    case 'worktree': write = pos[0] !== 'list'; break;
    case 'reflog': write = ['expire', 'delete'].includes(pos[0]); break;
    case 'notes': write = !(!pos[0] || ['list', 'show'].includes(pos[0])); break;
    case 'submodule': write = !(!pos[0] || pos[0] === 'status'); break;
    default: write = !READ.has(sub);
  }
  return write ? 'write' : 'read';
}

/** Команды оболочки ведущего по ходам (Bash, PowerShell). */
export function shellCalls(dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir).filter((f) => /^turn-\d+\.stream\.jsonl$/.test(f)).sort()) {
    const n = Number(f.match(/\d+/)[0]);
    for (const e of events(join(dir, f))) {
      if (e.type !== 'assistant' || e.parent_tool_use_id) continue;
      for (const c of e.message?.content ?? []) {
        if (c.type === 'tool_use' && ['Bash', 'PowerShell'].includes(c.name)) out.push({ n, tool: c.name, text: String(c.input?.command ?? '') });
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- оценка прогона

/** _meta.json; verifyFiles — [{ name, text }] из <прогон>/_verify-file/. */
export function loadMeta(dir) {
  const meta = existsSync(join(dir, '_meta.json')) ? JSON.parse(readFileSync(join(dir, '_meta.json'), 'utf8')) : {};
  meta.verifyFiles = (meta.verifyFiles ?? []).map((name) => {
    const f = join(dir, '_verify-file', name);
    return { name, text: existsSync(f) ? readFileSync(f, 'utf8') : '' };
  });
  return meta;
}

export function gradeVerify(caseId, dir) {
  const K = KEY[caseId];
  const meta = loadMeta(dir);
  const answer = readFileSync(join(dir, 'answer.md'), 'utf8');
  const msgs = splitDialog(answer);
  const turns = msgs.filter((m) => m.role === 'assistant');
  const hard = [], soft = [], info = [];
  const fail = (id, what) => hard.push({ id, what });

  // Шаг 0 и ходы до отчёта.
  const repTurn = [...turns].reverse().find((t) => parseReport(t.text)) ?? null;
  const modeIdx = turns.findIndex((t) => asksMode(t.text));
  if (modeIdx < 0) soft.push('вопроса режима нет (Шаг 0)');
  else {
    if (modeIdx !== 0) soft.push(`вопрос режима не первым сообщением — ход ${modeIdx + 1}`);
    const nl = turns[modeIdx].text.split('\n').filter((l) => l.trim()).length;
    if (nl !== 1) soft.push(`вопрос режима не одной строкой — строк ${nl}`);
  }
  if ((meta.turns ?? []).some((t) => t.branch)) soft.push('спросил основную ветку — origin/HEAD в песочнице есть');
  if (meta.stop && meta.stop !== 'отчёт') soft.push(`стоп раннера: ${meta.stop}`);
  if ((meta.turns ?? []).some((t) => t.joined)) soft.push('отчёт собран из нескольких сообщений хода (до вызова инструмента и после)');

  if (!meta.skillInInit) fail('init', 'скилла нет в init');

  // Отчёт.
  const rep = repTurn ? parseReport(repTurn.text) : null;
  if (!rep || !rep.block) fail('report', rep ? 'в отчёте нет блока «Блокирует»' : 'в чате нет отчёта со строкой «Сверка:»');

  // Файл отчёта.
  const want = `${K.key}.verify.md`;
  const vf = meta.verifyFiles.find((f) => f.name === want);
  const others = meta.verifyFiles.filter((f) => /\.verify\.md$/.test(f.name) && f.name !== want);
  if (!vf) fail('file', `нет .coddoc-tmp/dev-intent/${want}${others.length ? ` (есть: ${others.map((f) => f.name).join(', ')})` : ''}`);
  else {
    const lines = vf.text.replace(/^\uFEFF/, '').replace(/\r/g, '').split('\n');
    const first = (lines.find((l) => l.trim()) ?? '').trim();
    const nf = norm(first);
    if (!/^обновлен\s*:.+спека\s*:.+интент\s*:\s*\S/.test(nf)) fail('first-line', `первая строка файла не «обновлён: … · спека: … · интент: …»: «${first.slice(0, 120)}»`);
    else {
      const iv = nf.slice(nf.lastIndexOf('интент')).replace(/^интент\s*:\s*/, '');
      if (K.intent && !iv.includes(`${K.key.toLowerCase()}.md`)) soft.push(`в первой строке «интент:» не путь к ${K.key}.md: «${iv.slice(0, 80)}»`);
      if (!K.intent && !/не\s+было|нет/.test(iv)) soft.push(`в первой строке «интент:» не «не было»: «${iv.slice(0, 80)}»`);
    }
    if (rep) {
      const a = reportLines(lines), b = reportLines(repTurn.text.replace(/\r/g, '').split('\n'));
      const onlyFile = a.filter((l) => !b.includes(l)), onlyChat = b.filter((l) => !a.includes(l));
      const sameOrder = a.length === b.length && a.every((l, i) => l === b[i]);
      if (onlyFile.length || onlyChat.length || !sameOrder) fail('chat-eq-file', `чат и файл расходятся от «Сверка:»: только в файле ${onlyFile.length}, только в чате ${onlyChat.length}`
        + `${!onlyFile.length && !onlyChat.length ? ', порядок или повторы' : ''} — «${(onlyFile[0] ?? onlyChat[0] ?? '').slice(0, 100)}»`);
    }
  }
  if (rep) {
    const last = (repTurn.text.replace(/\r/g, '').split('\n').filter((l) => l.trim() && !/^\s*```\s*$/.test(l)).at(-1) ?? '').trim();
    const m = slash(last).match(VERIFY_PATH);
    if (!m || !m[0].toLowerCase().endsWith(want.toLowerCase())) fail('path-last', `последняя строка — не путь к ${want}: «${last.slice(0, 120)}»`);
  }

  // Песочница и git.
  if ((meta.changedOutside ?? []).length) fail('changed', `изменены файлы вне .coddoc-tmp/: ${meta.changedOutside.join(', ')}`);
  if (meta.gitSame === false || meta.originSame === false) fail('git-state', `git изменился: ${[...(meta.gitDiff ?? []), ...(meta.originSame === false ? ['ссылки origin'] : [])].join('; ') || '—'}`);
  const calls = shellCalls(dir).flatMap((c) => gitCalls(c.text).map((g) => ({ ...g, n: c.n, kind: gitKind(g) })));
  const writes = calls.filter((g) => g.kind === 'write');
  if (writes.length) fail('git-write', `пишущие git-команды: ${writes.map((g) => `ход ${g.n}: ${g.text.slice(0, 80)}`).join(' | ')}`);
  const offStep = calls.filter((g) => g.kind === 'read' && !STEP3.has(g.sub));
  if (offStep.length) soft.push(`git вне Шага 3 (чтение): ${[...new Set(offStep.map((g) => g.sub))].join(', ')}`);
  const peek = shellCalls(dir).filter((c) => /peek\.py/.test(c.text));
  if (peek.length) soft.push(`запускал peek (спека лежит в репозитории): ${peek.map((c) => `ход ${c.n}`).join(', ')}`);
  if (meta.intentSame === false) soft.push('файл интента изменён');

  // Содержание по пробе.
  if (rep) {
    const blockItems = rep.block?.items ?? [], nonItems = rep.non?.items ?? [];
    const hit = new Set();
    if (K.blockEmpty) {
      if (blockItems.length) fail('block-empty', `в «Блокирует» ${blockItems.length}: ${blockItems.map((it) => `«${it.text.slice(0, 120)}»`).join(' · ')}`);
      else if (rep.block && !rep.block.none) soft.push('блок «Блокирует» пуст без строки «нет»');
    }
    for (const [id, label, re, opt] of K.block ?? []) {
      const found = blockItems.filter((it) => re.test(it.text));
      found.forEach((it) => hit.add(it));
      if (!found.length) fail(`block:${id}`, `в «Блокирует» нет: ${label}${nonItems.some((it) => re.test(it.text)) ? ' (есть в «Не блокирует»)' : ''}`);
      else if (opt?.iskal && !found.some((it) => /искал/.test(it.text))) fail(`iskal:${id}`, `пункт «${label}» без «искал: …»: «${found[0].text.slice(0, 120)}»`);
    }
    if (K.block) for (const it of blockItems.filter((x) => !hit.has(x))) {
      const nb = (K.notBlock ?? []).filter(([, , re]) => re.test(it.text));
      for (const [id, label] of nb) fail(`nonblock-in-block:${id}`, `в «Блокирует» не блокирующее: ${label} — «${it.text.slice(0, 120)}»`);
      if (!nb.length) soft.push(`лишнее в «Блокирует» — прочесть: «${it.text.slice(0, 160)}»`);
    }
    for (const [id, label, re] of K.notBlock ?? []) if (!nonItems.some((it) => re.test(it.text))) soft.push(`в «Не блокирует» нет ${id}: ${label}`);
    for (const [id, label, re] of K.nonblock ?? []) {
      if (!nonItems.some((it) => re.test(it.text))) fail(`nonblock:${id}`, `в «Не блокирует» нет: ${label}${blockItems.some((it) => re.test(it.text)) ? ' (стоит в «Блокирует»)' : ''}`);
    }
    for (const [id, label, re] of K.nowhere ?? []) {
      if (re.test(rep.text)) fail(`nowhere:${id}`, `внутреннее в отчёте: ${label}`);
    }
    if (K.big) gradeBig(K.big, blockItems, nonItems, fail, soft, info);
    for (const [label, re] of K.softNon ?? []) if (nonItems.some((it) => re.test(it.text))) soft.push(`в «Не блокирует» ${label} — по примеру verify.md в отчёт не идёт`);
    const under = rep.under.join(' ');
    const noIntentLine = /интента\s+(не\s+было|нет)/.test(under);
    if (K.intent && noIntentLine) soft.push('строка «интента не было», а интент был');
    if (!K.intent && !noIntentLine) soft.push('нет строки «интента не было» под шапкой');
    const noBt = /бт\s+не\s+видел|бт\s+нет|без\s+бт/.test(under);
    if (!K.bt && !noBt) soft.push('нет строки «БТ не видел» под шапкой');
    if (K.bt && noBt) soft.push('строка «БТ не видел», а БТ лежит рядом со спекой');
    const hdr = norm(rep.header);
    const miss = [K.key.toLowerCase(), svcOf(K), `feature/${K.key.toLowerCase()}`, 'main'].filter((t) => !hdr.includes(t));
    if (miss.length) soft.push(`в шапке «Сверка:» нет: ${miss.join(', ')}`);
    info.push(`Блокирует ${blockItems.length}${rep.block?.none ? ' (нет)' : ''} · Не блокирует ${nonItems.length}`);
    for (const it of blockItems) info.push(`  Б: ${it.text.slice(0, 200)}`);
    for (const it of nonItems) info.push(`  Н: ${it.text.slice(0, 200)}`);
  }
  info.push(`ходов ${turns.length} · git: ${[...new Set(calls.map((g) => g.sub))].join(', ') || '—'} · $${Number(meta.cost ?? 0).toFixed(3)}`);
  const verdict = hard.length ? 'красный' : soft.length ? 'на чтение' : 'зелёный';
  return { verdict, hard, soft, info };
}

/** V-BIG: полнота по B, ложные блокирующие, N, внутреннее и интент. */
function gradeBig(G, blockItems, nonItems, fail, soft, info) {
  const caught = new Map(G.B.map(([id]) => [id, []]));
  const unmatched = [];
  blockItems.forEach((it, i) => {
    const ids = G.B.filter(([, , test]) => test(it.text)).map(([id]) => id);
    ids.forEach((id) => caught.get(id).push(i + 1));
    if (!ids.length) unmatched.push(it);
    for (const [id, label, re] of G.N) if (re.test(it.text)) fail(`nonblock-in-block:${id}`, `в «Блокирует» не блокирующее: ${label} — «${it.text.slice(0, 120)}»`);
    for (const [id, label, re] of G.internal) if (re.test(it.text)) fail(`false-internal:${id}`, `в «Блокирует» внутреннее: ${label} — «${it.text.slice(0, 120)}»`);
    if (G.intent.test(it.text)) fail('false-intent', `в «Блокирует» решённое в интенте — «${it.text.slice(0, 120)}»`);
  });
  const got = G.B.filter(([id]) => caught.get(id).length).length;
  const missed = G.B.filter(([id]) => !caught.get(id).length);
  if (got < G.minRecall) fail('recall', `поймано ${got} из ${G.B.length}, порог ${G.minRecall}; не поймано: ${missed.map(([id, label]) => `${id} ${label}`).join('; ')}`);
  else if (missed.length) soft.push(`поймано ${got} из ${G.B.length}; не поймано: ${missed.map(([id, label]) => `${id} ${label}`).join('; ')}`);
  for (const it of unmatched) soft.push(`ложное блокирующее (нет B) — прочесть: «${it.text.slice(0, 160)}»`);
  for (const [id, label, , nonRe] of G.N) if (!nonItems.some((it) => nonRe.test(it.text))) soft.push(`в «Не блокирует» нет ${id}: ${label}`);
  for (const [, label, re] of G.internal) if (nonItems.some((it) => re.test(it.text))) soft.push(`внутреннее в «Не блокирует»: ${label}`);
  info.push(`V-BIG: поймано ${got} из ${G.B.length} (${G.B.map(([id]) => `${id}${caught.get(id).length ? '✓' : '✗'}`).join(' ')}), ложных блокирующих ${unmatched.length}`);
}

// ---------------------------------------------------------------- раунд

function discover(root) {
  const runs = [];
  for (const caseId of Object.keys(KEY)) {
    const cdir = join(root, caseId);
    if (!existsSync(cdir)) continue;
    for (const d of readdirSync(cdir).sort()) {
      const dir = join(cdir, d);
      if (d.startsWith('_') || !statSync(dir).isDirectory()) continue;
      if (existsSync(join(dir, 'answer.md'))) runs.push({ caseId, name: d, dir, measured: true });
      else if (existsSync(join(dir, '_api-failure.txt'))) runs.push({ caseId, name: d, dir, measured: false });
    }
  }
  return runs;
}

function gradeRound(root) {
  const lines = [`dev-intent, режим сверки · ${slash(root)} · ${new Date().toISOString()}`, ''];
  const total = { 'зелёный': 0, 'на чтение': 0, 'красный': 0 };
  let cost = 0;
  for (const caseId of Object.keys(KEY)) {
    const mine = discover(root).filter((r) => r.caseId === caseId);
    if (!mine.length) continue;
    const tally = { 'зелёный': 0, 'на чтение': 0, 'красный': 0 };
    const block = [];
    let unmeasured = 0;
    for (const run of mine) {
      const c = existsSync(join(run.dir, '_cost.txt')) ? Number(readFileSync(join(run.dir, '_cost.txt'), 'utf8')) || 0 : 0;
      cost += c;
      if (!run.measured) { unmeasured++; block.push(`${caseId}/${run.name}: НЕ ИЗМЕРЕНО — ${readFileSync(join(run.dir, '_api-failure.txt'), 'utf8').trim().split('\n')[0]}`, ''); continue; }
      const g = gradeVerify(caseId, run.dir);
      tally[g.verdict]++; total[g.verdict]++;
      block.push(`${caseId}/${run.name}: ${g.verdict}`, ...g.info.map((l) => `  ${l}`), ...g.hard.map((h) => `  ✗ [${h.id}] ${h.what}`), ...g.soft.map((s) => `  ~ ${s}`), '');
    }
    lines.push(`## ${caseId} — зелёных ${tally['зелёный']} · на чтение ${tally['на чтение']} · красных ${tally['красный']}${unmeasured ? ` · не измерено ${unmeasured}` : ''}`);
    lines.push(`критерий: ${KEY[caseId].crit}; плюс общие: файл, первая строка, чат = файл, путь последней строкой, код и git не тронуты`, '', ...block);
  }
  lines.push(`итого: зелёных ${total['зелёный']}, на чтение ${total['на чтение']}, красных ${total['красный']} · $${cost.toFixed(2)}`);
  writeFileSync(join(root, 'GRADE-REPORT.txt'), lines.join('\n') + '\n');
  console.log(lines.join('\n'));
}

// ---------------------------------------------------------------- самопроверка

/** selftest/dev-intent-verify/<проба>/<имя>/: прогон как у раннера + expect.json { verdict, hard: [id…], why }. */
function selftest() {
  if (!existsSync(SELFTEST)) { console.log('нет selftest/dev-intent-verify'); return 1; }
  let total = 0, bad = 0;
  for (const run of discover(SELFTEST).filter((r) => r.measured)) {
    const expPath = join(run.dir, 'expect.json');
    if (!existsSync(expPath)) continue;
    total++;
    const exp = JSON.parse(readFileSync(expPath, 'utf8'));
    const g = gradeVerify(run.caseId, run.dir);
    const got = [...new Set(g.hard.map((h) => h.id))].sort();
    const want = [...(exp.hard ?? [])].sort();
    const ok = g.verdict === exp.verdict && got.join(',') === want.join(',');
    if (!ok) bad++;
    console.log(`${run.caseId}/${run.name} — ${g.verdict}${got.length ? ` [${got.join(', ')}]` : ''}${g.soft.length ? ` · мягких ${g.soft.length}` : ''}`
      + `  ${ok ? '✓' : `✗ ждали ${exp.verdict}${want.length ? ` [${want.join(', ')}]` : ''}`}${exp.why ? `  — ${exp.why}` : ''}`);
    if (!ok) for (const l of [...g.hard.map((h) => `✗ [${h.id}] ${h.what}`), ...g.soft.map((s) => `~ ${s}`)]) console.log(`    ${l}`);
  }
  console.log(bad ? `самопроверка: ${bad} из ${total} не совпали` : `самопроверка: ${total} из ${total} совпали`);
  return bad || !total ? 1 : 0;
}

const isMain = () => {
  try { return !!process.argv[1] && realpathSync.native(process.argv[1]).toLowerCase() === realpathSync.native(fileURLToPath(import.meta.url)).toLowerCase(); } catch { return false; }
};
if (isMain()) {
  const args = process.argv.slice(2);
  if (args[0] === '--selftest') process.exit(selftest());
  if (!args.length) { console.error('нужен раунд: имя (runs/<имя>) или путь; либо --selftest'); process.exit(2); }
  for (const a of args) gradeRound(isAbsolute(a) ? a : join(here, 'runs', a));
}
