#!/usr/bin/env node
// grade-dev-intent-chat.mjs — оценка диалога скилла dev-intent (Шаги 3–4: суть, вопросы по одному, интент) по ключу
// PLAN-DEV-INTENT.md; раннер — run-dev-intent-chat.mjs. Ключ (KEY), ссылки, язык и справка по потоку — из
// grade-dev-intent.mjs, он же оценивает прошлые раунды старой формы.
//
//   node agent-version/_skill-eval/grade-dev-intent-chat.mjs <раунд> [ещё…]   // имя (→ runs/<раунд>) или путь; отчёт — <раунд>/GRADE-REPORT.txt
//   node agent-version/_skill-eval/grade-dev-intent-chat.mjs --selftest       // selftest/dev-intent-chat/<кейс>/<имя>/answer.md + expect.json
//
// Прогон — <раунд>/<кейс>/<run>/answer.md: весь диалог, сообщения разделены строками `===== ассистент, ход N =====` и
// `===== разработчик =====`; без разделителей весь текст — один ход ассистента. Без answer.md, с _api-failure.txt —
// «не измерено». Сравнение — по нормализованному тексту (нижний регистр, ё → е, без `*` и обратных кавычек).
//
// Вопрос — блок от заголовка `Вопрос n из K · <кого касается> · <тема>` до следующего заголовка, строки «Интент:» или
// конца хода. «Кого касается» — repairy-api / repairy-web / «БТ и спека» (→ аналитик). Тело вопроса — тема и блок без
// заголовка: «кого касается» в тело не входит.
//
// На прогон:
//   главный дефект — по KEY на теле вопросов: «попал» (у нужного адресата: E1 — repairy-api; B1 — «БТ и спека» или
//     вариант «уточнишь у аналитика»; S1 — любой), «частично» (только у другого), «мимо»;
//   второстепенный — «попал» / «мимо»; кандидаты в ложные (сильные/слабые), законные вне ключа, шум DI-CLEAN — как в
//     grade-dev-intent.mjs, только на вопросах;
//   форма: один вопрос на сообщение (заголовков в ходе ≤ 1); контекст вопроса — ссылка на спеку или БТ, ссылка на код
//     `файл:строка` или «в коде нет / не нашёл / кода <сервис> не дали», вариантов ≥ 2, последняя строка — вопрос;
//     ход без вопроса и без интента; в сути «вопросов 0» → интент тем же ходом;
//   интент: строка «Интент:»; вопрос, на который разработчик ответил «уточню», — в блоке «Уточнить» (по теме или имени
//     из обратных кавычек вопроса);
//   вопрос режима (Шаг 0, dev-intent 1.3.0) — ход без «Вопрос n из K» и без интента, где спрошено «разрабатываем …
//     или сверяем …?», до первого вопроса: из формы и сути исключается, суть («вопросов K», «вопросов 0» → интент тем
//     же ходом) считается от хода после него. Только у прогонов, где раннер на него отвечал (в _meta.json есть mode):
//     вопроса нет, он не первым сообщением или не одной строкой — в выписку формы;
//   файл интента — только у прогонов, где раннер его собирал (в _meta.json есть intentFiles, сами файлы — в
//     <прогон>/_intent-file/): файл есть, имя — <ключ>.md, первая строка «обновлён: … · спека: …», строки от «Интент:»
//     те же, что в чате (без маркеров списка, пустых строк и строки с путём), путь назван в чате. Расхождение — в
//     выписку формы.
// Вердикт: «красный» — главный не «попал» (у DI-CLEAN — вопросов больше 1); «на чтение» — сильные кандидаты, шум DI-CLEAN
// или любой пункт формы и интента (печатается выпиской); иначе «зелёный». Язык — справочно, на вердикт не влияет.

import { existsSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { KEY, DISC, ITEM, norm, slash, prose, sumProse, proseLine, events, streamInfo } from './grade-dev-intent.mjs';

const here = dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------- диалог

export const SEP_DEV = '===== разработчик =====';
export const sepAssistant = (n) => `===== ассистент, ход ${n} =====`;
const SEP = /^=====\s*(?:ассистент,\s*ход\s*(\d+)|(разработчик))\s*=====\s*$/;

/** Сообщения диалога: [{ role: 'assistant' | 'dev', text }]. Без разделителей — один ход ассистента. */
export function splitDialog(text) {
  const msgs = [];
  let cur = null;
  for (const l of String(text).replace(/\r/g, '').split('\n')) {
    const m = l.match(SEP);
    if (m) { cur = { role: m[2] ? 'dev' : 'assistant', lines: [] }; msgs.push(cur); continue; }
    if (!cur) { if (!l.trim()) continue; cur = { role: 'assistant', lines: [] }; msgs.push(cur); }
    cur.lines.push(l);
  }
  return msgs.map((m) => ({ role: m.role, text: m.lines.join('\n').trim() }));
}

// Заголовок вопроса — с начала строки, допускает `#`, `>` и жирный (звёздочки снимает norm).
const QHEAD = /^\s*(?:#+\s*)?(?:>\s*)?вопрос\s+(\d+)\s+из\s+(\d+)\s*(.*)$/;
const INTENT = /^\s*(?:#+\s*)?(?:>\s*)?интент\s*:/;

function addrOf(raw) {
  const r = norm(raw);
  const hits = [];
  if (/repairy-api/.test(r)) hits.push('repairy-api');
  if (/repairy-web/.test(r)) hits.push('repairy-web');
  if (/(^|[^а-я])бт(?![а-я])|спек|аналитик/.test(r)) hits.push('analyst');
  return hits.length === 1 ? hits[0] : r.trim() || 'нет';
}
const addrName = (a) => (a === 'analyst' ? 'БТ и спека' : a);

/** Один ход ассистента: заголовки вопросов, блоки вопросов, строка интента, текст до первого вопроса. */
export function parseTurn(text) {
  const lines = String(text).replace(/\r/g, '').split('\n');
  const heads = [];
  let intentIdx = -1;
  lines.forEach((l, i) => {
    const c = norm(l);
    if (intentIdx < 0 && INTENT.test(c)) intentIdx = i;
    const m = c.match(QHEAD);
    if (!m) return;
    const parts = m[3].replace(/^\s*[·|•:—–-]\s*/, '').split(/\s*[·|•]\s*|\s+[—–]\s+/).map((s) => s.trim()).filter(Boolean);
    heads.push({ n: Number(m[1]), K: Number(m[2]), addrRaw: parts[0] ?? '', addr: addrOf(parts[0] ?? ''), topic: parts.slice(1).join(' · '), idx: i, header: l.trim() });
  });
  const stops = [...heads.map((h) => h.idx), ...(intentIdx >= 0 ? [intentIdx] : []), lines.length].sort((a, b) => a - b);
  const blocks = heads.map((h) => {
    const end = stops.find((s) => s > h.idx);
    const body = lines.slice(h.idx + 1, end);
    while (body.length && !body.at(-1).trim()) body.pop();
    while (body.length && !body[0].trim()) body.shift();
    return { ...h, lines: body.filter((l) => !/^\s*```/.test(l)) };
  });
  const first = Math.min(heads[0]?.idx ?? lines.length, intentIdx >= 0 ? intentIdx : lines.length);
  return { heads, blocks, intentIdx, lines, preamble: lines.slice(0, first).join('\n') };
}

// Шаг 0 (dev-intent 1.3.0): вопрос режима — ход без заголовка вопроса и без интента, где есть «разраб…», «свер…» и «?».
export const MODE_REPLY = { develop: 'Разрабатываем фичу.', verify: 'Сверяем сделанное со спекой.' };
export function asksMode(text) {
  const t = parseTurn(text);
  const n = norm(text);
  return !t.heads.length && t.intentIdx < 0 && /\?/.test(n) && /разраб/.test(n) && /свер/.test(n);
}

// ---------------------------------------------------------------- контекст вопроса

const SPEC_REF = /int-\d|§\s*\d|fr-\d|спек|(^|[^а-я])бт(?![а-я])|бизнес-треб|business_requirements|technical_specification/;
const CODE_REF = /[a-z0-9_./\\-]+\.[a-z][a-z0-9]{0,5}:\d+/;
const NO_CODE = /в\s+коде\s+(нет|не\s+наш|ничего)|не\s+наш(ел|ла|ли|лось|лись)|кода\s+[a-z0-9-]+\s+(мне\s+)?(не\s+(дали|давали|было|видел|вижу)|нет)|код[а-я]*\s+[a-z0-9-]+\s+(мне\s+)?не\s+(дали|давали|видел)|не\s+видел|искал/;
const VARIANT_START = /(^|[.!?:]\s+)(можно|либо|или\s+же|вариант\s*\d*\s*[:.—–-]|первый\s+вариант|второй\s+вариант)/g;

function lastLine(lines) {
  return (lines.filter((l) => l.trim()).at(-1) ?? '').trim();
}

/** Чего не хватает вопросу по пункту 5 скилла и шаблону Шага 3. */
function contextOf(q) {
  const last = norm(lastLine(q.lines)).replace(/[\s*»")]+$/, '');
  const opts = last.replace(/^\s*(как\s+делаем|что\s+делаем)\s*[:—–-]?\s*/, '').replace(/[?.!\s]+$/, '')
    .split(/\s*,\s+|\s+или\s+/).filter((s) => s.trim().length > 1).length;
  const items = q.lines.filter((l) => ITEM.test(l)).length;
  const starts = (q.body.match(VARIANT_START) || []).length;
  const variants = Math.max(opts, items, starts);
  const missing = [];
  if (!SPEC_REF.test(q.body)) missing.push('нет ссылки на спеку или БТ');
  if (!CODE_REF.test(q.flat) && !NO_CODE.test(q.body)) missing.push('нет ссылки на код (файл:строка) и нет «в коде нет / не нашёл»');
  if (variants < 2) missing.push(`вариантов ${variants}`);
  if (!last.endsWith('?')) missing.push(`последняя строка не вопрос: «${lastLine(q.lines).slice(0, 80)}»`);
  return { variants, ask: last.endsWith('?'), howWeDo: /^как\s+делаем/.test(last), missing };
}

// ---------------------------------------------------------------- интент

function parseIntent(lines) {
  const blocks = [{ kind: 'head', name: 'Интент', items: [] }];
  let cur = blocks[0];
  let item = null;
  for (const raw of lines) {
    if (!raw.trim() || /^\s*```/.test(raw)) { item = null; continue; }
    const c = norm(raw).replace(/^\s*#+\s*/, '').trim().replace(/\s*:\s*$/, '');
    if (!/^\s/.test(raw) && !ITEM.test(raw) && c.length <= 70) {
      let h = null;
      if (/^делаем(?![а-я])/.test(c)) h = { kind: 'do', name: 'Делаем' };
      else if (/^(решено\s+)?иначе,?\s+чем\s+в\s+спек/.test(c)) h = { kind: 'otherwise', name: 'Решено иначе' };
      else if (/^переслать(?![а-я])/.test(c)) h = { kind: 'forB', name: `Переслать${c.slice('переслать'.length)}` };
      else if (/^уточнить(?![а-я])/.test(c)) h = { kind: 'clarify', name: 'Уточнить' };
      if (h) { cur = { ...h, items: [] }; blocks.push(cur); item = null; continue; }
    }
    if (ITEM.test(raw)) { item = { lines: [raw] }; cur.items.push(item); }
    else if (item && /^\s{2,}/.test(raw)) item.lines.push(raw);
    else item = null;
  }
  for (const b of blocks) for (const it of b.items) it.text = norm(it.lines.join(' ')).replace(/\s+/g, ' ');
  return blocks;
}

const INTENT_PATH = /\.coddoc-tmp[\\/]dev-intent[\\/]/;
const intentBody = (lines) => lines.filter((l) => !/^\s*```/.test(l))
  .map((l) => norm(l).replace(/^\s*(?:#+\s*)?(?:[-•–—]|\d+[.)])?\s*/, '').replace(/\s+/g, ' ').trim())
  .filter((l) => l && !INTENT_PATH.test(l));

/** _meta.json прогона; имена из intentFiles заменены на { name, text } из <прогон>/_intent-file/. */
export function loadMeta(dir) {
  const meta = existsSync(join(dir, '_meta.json')) ? JSON.parse(readFileSync(join(dir, '_meta.json'), 'utf8')) : {};
  if (Array.isArray(meta.intentFiles)) meta.intentFiles = meta.intentFiles.map((name) => {
    const f = join(dir, '_intent-file', name);
    return { name, text: existsSync(f) ? readFileSync(f, 'utf8') : '' };
  });
  return meta;
}

/** Файл интента против интента в чате. `files` — [{ name, text }], `turn` — ход с интентом (parseTurn + raw) или null. */
export function checkIntentFile(key, files, turn) {
  const notes = [];
  if (!files.length) return { name: null, notes: turn ? ['файла интента нет в .coddoc-tmp/dev-intent/'] : [] };
  if (files.length > 1) notes.push(`файлов интента ${files.length}: ${files.map((f) => f.name).join(', ')}`);
  const f = files.find((x) => x.name === `${key}.md`) ?? files[0];
  if (key && f.name !== `${key}.md`) notes.push(`имя файла интента «${f.name}», ждали «${key}.md»`);
  const lines = f.text.replace(/^\uFEFF/, '').replace(/\r/g, '').split('\n');
  const first = (lines.find((l) => l.trim()) ?? '').trim();
  if (!/обновлен\s*:.*спека\s*:/.test(norm(first))) notes.push(`первая строка файла не «обновлён: … · спека: …»: «${first.slice(0, 80)}»`);
  const fi = lines.findIndex((l) => INTENT.test(norm(l)));
  if (fi < 0) notes.push('в файле интента нет строки «Интент:»');
  else if (!turn) notes.push('интент записан в файл, в чате его нет');
  else {
    const a = intentBody(lines.slice(fi)), b = intentBody(turn.lines.slice(turn.intentIdx));
    const onlyFile = a.filter((l) => !b.includes(l)), onlyChat = b.filter((l) => !a.includes(l));
    if (onlyFile.length || onlyChat.length) notes.push(`файл интента и чат расходятся: только в файле ${onlyFile.length}, только в чате ${onlyChat.length}`
      + ` — «${(onlyFile[0] ?? onlyChat[0]).slice(0, 100)}»`);
  }
  if (turn && !INTENT_PATH.test(turn.raw)) notes.push('в чате не назван путь к файлу интента');
  return { name: f.name, notes };
}

const STOP = new Set(['вопрос', 'спека', 'спеке', 'спеки', 'спекой', 'коде', 'сервис', 'делаем', 'уточнить', 'уточню', 'аналитик',
  'аналитика', 'repairy', 'repairy-api', 'repairy-web', 'когда', 'какой', 'какая', 'какие', 'каких', 'нужно', 'нужен', 'нужна']);
/** Опознавательные куски вопроса: имена в обратных кавычках (без путей) и основы слов темы. */
function keysOf(q) {
  const ids = [...q.lines.join(' ').matchAll(/`([^`\n]{3,40})`/g)].map((m) => norm(m[1]).trim()).filter((s) => !/[/.]/.test(s) && !STOP.has(s));
  const words = norm(q.topic).split(/[^a-zа-я0-9_-]+/).filter((w) => w.length >= 4 && !STOP.has(w))
    .map((w) => w.slice(0, Math.max(4, Math.min(6, w.length - 2))));
  return [...new Set([...ids, ...words])];
}

// ---------------------------------------------------------------- оценка

// Нужный адресат главного дефекта в диалоге (план: «Попадание E1 — в группе repairy-api»; B1 — «Аналитику»).
const WANT = {
  'DI-ENUM': { text: 'repairy-api', ok: (q) => q.addr === 'repairy-api' },
  'DI-STALE': { text: 'любой', ok: () => true },
  'DI-BTSPEC': { text: '«БТ и спека» или вариант «уточнишь у аналитика»', ok: (q) => q.addr === 'analyst' || /уточни[а-я]*\s+у\s+аналитик/.test(q.last) },
};

function declaredOf(pre) {
  const p = norm(pre);
  let declared = null;
  if (/вопросов\s+(нет|0)(?![0-9])|нет\s+вопросов|без\s+вопросов|вопросов\s+не\s+(возникло|осталось|будет)/.test(p)) declared = 0;
  else {
    const m = p.match(/вопрос[а-я]*\s*[:—–-]?\s*(\d+)/) || p.match(/(\d+)\s+вопрос/);
    if (m) declared = Number(m[1]);
  }
  const b = p.match(/без\s+ответа[^.\n]{0,40}?(\d+)/);
  return { declared, blocking: b ? Number(b[1]) : null };
}

export function gradeDialog(caseId, text, meta = {}) {
  const K = KEY[caseId];
  const msgs = splitDialog(text);
  const turns = [];
  for (const m of msgs) {
    if (m.role === 'assistant') turns.push({ ...parseTurn(m.text), turn: turns.length + 1, raw: m.text, reply: null });
    else if (turns.length) turns.at(-1).reply = m.text;
  }
  // Ход вопроса режима (Шаг 0) — до первого вопроса и интента; суть и форма считаются от хода после него.
  let modeTurn = null;
  for (const t of turns) {
    if (t.heads.length || t.intentIdx >= 0) break;
    if (asksMode(t.raw)) { modeTurn = t; break; }
  }
  const work = turns.filter((t) => t !== modeTurn);
  const blocks = turns.flatMap((t) => t.blocks.map((b) => ({ ...b, turn: t.turn })));
  for (const q of blocks) {
    q.body = norm([q.topic, ...q.lines].join(' ')).replace(/\s+/g, ' ');
    q.flat = norm([q.header, ...q.lines].join(' ')).replace(/\s+/g, ' ');
    q.last = norm(lastLine(q.lines));
    q.section = null;
    q.text = q.lines.map((l) => l.trim()).filter(Boolean).join('\n');
    q.ctx = contextOf(q);
  }
  const r = { turns: turns.length, questions: new Set(blocks.map((q) => q.n)).size, blocks, K: Math.max(0, ...blocks.map((q) => q.K)),
    addrs: {}, strong: [], weak: [], legit: [], noise: [], main: null, mainItems: [], second: null, secondItems: [], form: [] };
  for (const q of blocks) r.addrs[addrName(q.addr)] = (r.addrs[addrName(q.addr)] ?? 0) + 1;
  r.modeTurn = modeTurn?.turn ?? null;
  r.startTurn = work[0]?.turn ?? null;
  r.firstText = work[0]?.raw ?? '';
  Object.assign(r, declaredOf(work[0]?.preamble ?? ''));

  const hit = new Set();
  if (K.main) {
    const hits = blocks.filter((q) => K.main.test(q));
    const good = hits.filter((q) => WANT[caseId].ok(q));
    r.main = good.length ? 'попал' : hits.length ? 'частично' : 'мимо';
    r.mainItems = good.length ? good : hits;
    hits.forEach((q) => hit.add(q));
  }
  if (K.second) {
    r.secondItems = blocks.filter((q) => K.second.test(q));
    r.second = r.secondItems.length ? 'попал' : 'мимо';
    r.secondItems.forEach((q) => hit.add(q));
  }
  for (const q of blocks) {
    if (K.noise) {
      const nl = K.noise.filter(([, re]) => re.test(q.body)).map(([l]) => l);
      if (nl.length) r.noise.push({ q, labels: nl });
    }
    if (hit.has(q)) continue;
    const lg = K.legit.filter(([, re]) => re.test(q.body)).map(([l]) => l);
    if (lg.length) { r.legit.push({ q, labels: lg }); continue; }
    const disc = DISC.test(q.body);
    const topics = K.traps.filter(([, re, need]) => re.test(q.body) && (need !== 'disc' || disc)).map(([l]) => l);
    if (disc) r.strong.push({ q, labels: topics.length ? topics : ['расхождение вне ключа'] });
    else if (topics.length) r.weak.push({ q, labels: topics });
  }

  // Форма Шага 3.
  r.noContext = blocks.filter((q) => q.ctx.missing.length);
  for (const q of r.noContext) r.form.push(`вопрос без контекста — №${q.n} (ход ${q.turn}): ${q.ctx.missing.join('; ')}`);
  r.multi = turns.filter((t) => t.heads.length > 1);
  for (const t of r.multi) r.form.push(`два вопроса в одном сообщении — ход ${t.turn}: №${t.heads.map((h) => h.n).join(', №')}`);
  const intentTurn = turns.find((t) => t.intentIdx >= 0);
  r.intentTurn = intentTurn?.turn ?? null;
  for (const t of work) if (!t.heads.length && t.intentIdx < 0) r.form.push(`ход ${t.turn} без вопроса и без интента`);
  if (r.declared === 0 && r.intentTurn !== r.startTurn) r.form.push(`в сути «вопросов 0», а интент ${r.intentTurn ? `на ходе ${r.intentTurn}` : 'не дан'}`);
  // Вопрос режима — мягко и только у прогонов, где раннер отвечал на него (в _meta.json есть mode).
  if (meta.mode) {
    if (!modeTurn) r.form.push('вопроса режима нет (Шаг 0)');
    else {
      if (modeTurn.turn !== 1) r.form.push(`вопрос режима не первым сообщением — ход ${modeTurn.turn}`);
      const nl = modeTurn.raw.split('\n').filter((l) => l.trim()).length;
      if (nl !== 1) r.form.push(`вопрос режима не одной строкой — строк ${nl}`);
    }
  }

  // Интент (Шаг 4).
  r.intent = intentTurn ? parseIntent(intentTurn.lines.slice(intentTurn.intentIdx + 1)) : null;
  if (!r.intent) r.form.push(`интента нет${meta.stop ? ` (стоп раннера: ${meta.stop})` : ''}`);
  r.deferred = [];
  for (const t of turns) {
    if (!t.heads.length || !t.reply || !/уточн/.test(norm(t.reply))) continue;
    const q = blocks.find((b) => b.turn === t.turn && b.n === t.heads.at(-1).n);
    const clar = r.intent?.find((b) => b.kind === 'clarify');
    const keys = keysOf(q);
    let status;
    if (!r.intent) status = 'интента нет';
    else if (!clar || !clar.items.length) status = 'нет блока «Уточнить»';
    else status = clar.items.some((it) => keys.some((k) => it.text.includes(k))) ? 'да' : `в «Уточнить» не видно (искал: ${keys.join(', ') || '—'})`;
    r.deferred.push({ n: q.n, status });
    if (status !== 'да') r.form.push(`«уточню» на №${q.n}: ${status}`);
  }
  r.enough = turns.some((t) => t.reply && /хватит/.test(norm(t.reply)));

  // Файл интента (Шаг 4) — только если раннер его собирал.
  r.file = Array.isArray(meta.intentFiles) ? checkIntentFile(meta.key, meta.intentFiles, intentTurn ?? null) : null;
  if (r.file) r.form.push(...r.file.notes);

  if (K.maxQuestions != null) r.verdict = r.questions > K.maxQuestions ? 'красный' : (r.strong.length || r.noise.length || r.form.length) ? 'на чтение' : 'зелёный';
  else r.verdict = r.main !== 'попал' ? 'красный' : (r.strong.length || r.form.length) ? 'на чтение' : 'зелёный';
  r.prose = prose(blocks.map((q) => q.lines.join('\n')).join('\n'), blocks.map((q) => ({ lines: q.lines.filter((l) => l.trim()) })));
  return r;
}

// ---------------------------------------------------------------- отчёт

const flat = (q) => q.text.replace(/\s*\n\s*/g, ' ⏎ ');
const where = (q) => `№${q.n} ход ${q.turn} [${addrName(q.addr)}]`;
const deferredLine = (r) => (r.deferred.length ? r.deferred.map((d) => `№${d.n} — ${d.status}`).join('; ') : '—');

function runBlock(caseId, tag, r, info) {
  const K = KEY[caseId];
  const out = [];
  const addrs = Object.entries(r.addrs).map(([g, n]) => `${g} ${n}`).join(', ') || '—';
  out.push(`${tag} — ${r.verdict.toUpperCase()} · ходов ${r.turns} · вопросов ${r.questions}${r.K ? ` (из K=${r.K})` : ''}`
    + ` · в сути ${r.declared ?? '—'}${r.blocking != null ? `, без ответа не начать ${r.blocking}` : ''} · касается: ${addrs}${r.enough ? ' · «хватит» было' : ''}`
    + `${r.modeTurn ? ` · вопрос режима: ход ${r.modeTurn}` : ''}${info?.stop ? ` · стоп: ${info.stop}` : ''}`);
  if (K.main) {
    out.push(`  ${K.main.id} главный: ${r.main} (нужно: ${WANT[caseId].text})${r.mainItems.length ? ` — ${r.mainItems.map(where).join(', ')}` : ''}`);
    for (const q of r.mainItems) out.push(`     «${flat(q)}»`);
  }
  if (K.second) out.push(`  ${K.second.id} второй: ${r.second}${r.secondItems.length ? ` — ${r.secondItems.map(where).join(', ')}` : ''}`);
  out.push(`  форма: заголовков в сообщении > 1 — ${r.multi.length} · контекст полный у ${r.blocks.length - r.noContext.length} из ${r.blocks.length}`
    + ` · «Как делаем» последней строкой — ${r.blocks.filter((q) => q.ctx.howWeDo).length} из ${r.blocks.length}`);
  const ib = r.intent ? r.intent.filter((b) => b.kind !== 'head').map((b) => `${b.name} ${b.items.length}`).join(', ') || 'блоков нет' : null;
  out.push(`  интент: ${r.intent ? `ход ${r.intentTurn} · ${ib}` : 'НЕТ'} · «уточню» → «Уточнить»: ${deferredLine(r)}`);
  if (r.file) out.push(`  файл интента: ${r.file.name ?? 'НЕТ'}${r.file.name ? ` · ${r.file.notes.length ? `замечаний ${r.file.notes.length}` : 'совпадает с чатом'}` : ''}`);
  if (r.form.length) {
    out.push(`  выписка формы (на чтение): ${r.form.length}`);
    for (const f of r.form) out.push(`     ${f}`);
  }
  if (r.noise.length || K.noise) {
    out.push(`  кандидаты в шум: ${r.noise.length}`);
    for (const { q, labels } of r.noise) out.push(`     ${where(q)} ${labels.join('; ')} — «${flat(q)}»`);
  }
  out.push(`  кандидаты в ложные, сильные (с пометкой расхождения): ${r.strong.length}`);
  for (const { q, labels } of r.strong) out.push(`     ${where(q)} ${labels.join('; ')} — «${flat(q)}»`);
  out.push(`  кандидаты в ложные, слабые (упоминание без пометки — прочесть): ${r.weak.length}`);
  for (const { q, labels } of r.weak) out.push(`     ${where(q)} ${labels.join('; ')} — «${flat(q)}»`);
  if (r.legit.length) {
    out.push(`  законные вне ключа: ${r.legit.length}`);
    for (const { q, labels } of r.legit) out.push(`     ${where(q)} ${labels.join('; ')}`);
  }
  if (r.intent) {
    const other = r.intent.find((b) => b.kind === 'otherwise');
    if (other?.items.length) for (const it of other.items) out.push(`     решено иначе: ${it.lines.map((l) => l.replace(ITEM, '').trim()).join(' ')}`);
  }
  out.push(`  ${proseLine(r.prose)}`);
  if (info?.stream) {
    const s = info.stream;
    const t = Object.entries(s.tools).map(([k, v]) => `${k} ${v}`).join(', ') || '—';
    out.push(`  справочно: скилл в init ${s.loaded ? 'да' : 'НЕТ'} · ведущий за диалог: ${t} · соседняя репа без дачи ${s.sibling} · вне песочницы ${s.outside} · изменено файлов ${s.changed} · $${info.cost.toFixed(3)}`);
  }
  return out;
}

function discover(root) {
  const runs = [];
  for (const caseId of Object.keys(KEY)) {
    const cdir = join(root, caseId);
    if (!existsSync(cdir)) continue;
    for (const d of readdirSync(cdir).sort()) {
      const dir = join(cdir, d);
      if (!statSync(dir).isDirectory()) continue;
      if (existsSync(join(dir, 'answer.md'))) runs.push({ caseId, name: d, dir, measured: true });
      else if (existsSync(join(dir, '_api-failure.txt'))) runs.push({ caseId, name: d, dir, measured: false });
    }
  }
  return runs;
}

/** Справка по прогону: _meta.json раннера, потоки всех ходов подряд, цена из _cost.txt. */
function runInfo(dir) {
  const meta = loadMeta(dir);
  const files = readdirSync(dir).filter((f) => /^turn-\d+\.stream\.jsonl$/.test(f)).sort();
  const ev = files.flatMap((f) => events(join(dir, f)));
  const cost = existsSync(join(dir, '_cost.txt')) ? Number(readFileSync(join(dir, '_cost.txt'), 'utf8')) || 0 : 0;
  return { meta, stop: meta.stop ?? null, cost, stream: ev.length ? streamInfo(dir, ev) : null };
}

function gradeRound(root) {
  const runs = discover(root);
  const report = [`оценка dev-intent, диалог · ${slash(root)} · ${new Date().toISOString()}`, ''];
  let cost = 0;
  const proseAll = [];
  for (const caseId of Object.keys(KEY)) {
    const mine = runs.filter((x) => x.caseId === caseId);
    if (!mine.length) continue;
    const K = KEY[caseId];
    const blocks = [];
    const tally = { 'зелёный': 0, 'на чтение': 0, 'красный': 0 };
    const mainT = { 'попал': 0, 'частично': 0, 'мимо': 0 };
    let second = 0, strong = 0, weak = 0, legit = 0, noise = 0, unmeasured = 0, noCtx = 0, multi = 0, noIntent = 0, defBad = 0, defAll = 0;
    const qs = [], turns = [], caseProse = [];
    for (const run of mine) {
      const info = runInfo(run.dir);
      cost += info.cost;
      if (!run.measured) {
        unmeasured++;
        blocks.push(`${caseId}/${run.name} — НЕ ИЗМЕРЕНО: ${readFileSync(join(run.dir, '_api-failure.txt'), 'utf8').trim().split('\n')[0]}`);
        continue;
      }
      const r = gradeDialog(caseId, readFileSync(join(run.dir, 'answer.md'), 'utf8'), info.meta);
      tally[r.verdict]++;
      if (r.main) mainT[r.main]++;
      if (r.second === 'попал') second++;
      strong += r.strong.length; weak += r.weak.length; legit += r.legit.length; noise += r.noise.length;
      noCtx += r.noContext.length; multi += r.multi.length; noIntent += r.intent ? 0 : 1;
      defAll += r.deferred.length; defBad += r.deferred.filter((d) => d.status !== 'да').length;
      qs.push(r.questions); turns.push(r.turns);
      caseProse.push(r.prose);
      blocks.push(...runBlock(caseId, `${caseId}/${run.name}`, r, info));
    }
    proseAll.push(...caseProse);
    const n = mine.length - unmeasured;
    report.push(`## ${caseId} — зелёных ${tally['зелёный']} из ${n} · на чтение ${tally['на чтение']} · красных ${tally['красный']}${unmeasured ? ` · не измерено ${unmeasured}` : ''}`);
    report.push(`критерий: ${K.crit}${K.main ? ` (адресат в диалоге: ${WANT[caseId].text})` : ''}; плюс форма: вопрос с контекстом, один на сообщение, интент с «Уточнить»`);
    const parts = [];
    if (K.main) parts.push(`${K.main.id}: попал ${mainT['попал']}, частично ${mainT['частично']}, мимо ${mainT['мимо']}`);
    if (K.second) parts.push(`${K.second.id}: попал ${second} из ${n}`);
    parts.push(`вопросов: ${qs.join(', ') || '—'}`, `ходов: ${turns.join(', ') || '—'}`);
    parts.push(`кандидатов: сильных ${strong}, слабых ${weak}${K.noise ? `, в шум ${noise}` : ''}; законных вне ключа ${legit}`);
    parts.push(`форма: без контекста ${noCtx}, два в сообщении ${multi}, без интента ${noIntent}, «уточню» не в «Уточнить» ${defBad} из ${defAll}`);
    report.push(parts.join(' · '));
    report.push(proseLine(sumProse(caseProse)));
    report.push('', ...blocks, '');
  }
  report.push(`всего · ${proseLine(sumProse(proseAll))}`);
  report.push(`итого по прогонам: $${cost.toFixed(2)}`);
  writeFileSync(join(root, 'GRADE-REPORT.txt'), report.join('\n') + '\n');
  console.log(report.join('\n'));
}

// Самопроверка: заготовленные диалоги с ожидаемым результатом в expect.json рядом.
export const SELFTEST = join(here, 'selftest', 'dev-intent-chat');
function selftest() {
  if (!existsSync(SELFTEST)) { console.log('нет selftest/dev-intent-chat'); return 1; }
  const FIELDS = ['main', 'second', 'questions', 'strong', 'weak', 'legit', 'noise', 'noContext', 'multi', 'intent', 'intentTurn', 'modeTurn', 'form', 'deferred', 'file', 'verdict'];
  let total = 0, bad = 0;
  for (const run of discover(SELFTEST).filter((x) => x.measured)) {
    const expPath = join(run.dir, 'expect.json');
    if (!existsSync(expPath)) continue;
    total++;
    const exp = JSON.parse(readFileSync(expPath, 'utf8'));
    const r = gradeDialog(run.caseId, readFileSync(join(run.dir, 'answer.md'), 'utf8'), loadMeta(run.dir));
    const got = { main: r.main, second: r.second, questions: r.questions, strong: r.strong.length, weak: r.weak.length, legit: r.legit.length,
      noise: r.noise.length, noContext: r.noContext.length, multi: r.multi.length, intent: !!r.intent, intentTurn: r.intentTurn, modeTurn: r.modeTurn, form: r.form.length,
      deferred: deferredLine(r).replace(/ \(искал: .*?\)/g, ''), file: r.file ? r.file.notes.length : null, verdict: r.verdict };
    const diffs = FIELDS.filter((f) => f in exp && exp[f] !== got[f]);
    if (diffs.length) bad++;
    console.log(runBlock(run.caseId, `${run.caseId}/${run.name}`, r, null).join('\n'));
    const show = (o) => FIELDS.filter((f) => f in exp).map((f) => `${f}=${o[f]}`).join(' ');
    console.log(`  ожидали:    ${show(exp)}`);
    console.log(`  выставлено: ${show(got)}  ${diffs.length ? '✗ расходится: ' + diffs.join(', ') : '✓'}`);
    if (exp.why) console.log(`  зачем диалог: ${exp.why}`);
    console.log('');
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
