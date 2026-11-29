#!/usr/bin/env node
// grade-sm-commit.mjs <раунд> — отметка коммита в карточке после настоящего скана с git (run-sm-mono.sh с
// SM_MONO_GIT=1). По каждой mono-NN: карточка w/AI-SDD/services/<сервис>.md, нет её — services/_pending/<сервис>.md;
// sha — mono-NN/_git-sha.txt. Шапка — строки между первой `---` (строка 1) и следующей `---`.
//   К1 в шапке ровно одна строка на `commit:`;
//   К2 она равна `commit: <sha>` байт в байт (`\r` снимается);
//   К3 строка прямо над ней начинается с `scanned:`.
// Справочно: строк `commit:` в теле, где лежит карточка, цена. «Не измерено» — _api-failure.txt; карточки нет — провал.
import fs from 'node:fs';
import path from 'node:path';

const round = process.argv[2];
if (!round) { console.error('грейдер: node grade-sm-commit.mjs <раунд>'); process.exit(2); }
const meta = JSON.parse(fs.readFileSync(path.join(round, '_mono.json'), 'utf8'));
const { service } = meta;
if (!meta.git) console.log('ВНИМАНИЕ: в _mono.json нет "git" — раунд снят без SM_MONO_GIT=1, отметки ждать неоткуда');
const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null);

function gradeCard(md, sha) {
  const L = md.replace(/\r/g, '').split('\n');
  if (L[0] !== '---') return { k1: false, k2: false, k3: false, why: 'нет шапки `---` в первой строке' };
  const end = L.indexOf('---', 1);
  if (end < 0) return { k1: false, k2: false, k3: false, why: 'шапка не закрыта `---`' };
  const head = L.slice(1, end);
  const at = head.map((l, i) => (l.startsWith('commit:') ? i : -1)).filter((i) => i >= 0);
  const r = { k1: at.length === 1, body: L.slice(end + 1).filter((l) => l.startsWith('commit:')).length };
  r.k2 = r.k1 && head[at[0]] === `commit: ${sha}`;
  r.k3 = r.k1 && at[0] > 0 && head[at[0] - 1].startsWith('scanned:');
  if (!(r.k1 && r.k2 && r.k3)) r.why = `строк commit: в шапке ${at.length}${at.length ? `: ${at.map((i) => `«${head[i]}» (над ней «${head[i - 1] ?? '—'}»)`).join(', ')}` : ''}; ждали «commit: ${sha}» после scanned:`;
  return r;
}

const sb = path.join(round, 'sandbox');
const runs = fs.existsSync(sb) ? fs.readdirSync(sb).filter((d) => /^mono-\d+$/.test(d)).sort() : [];
console.log(`отметка commit: ${meta.fixture}, сервис ${service}, модель ${meta.model}, песочниц ${runs.length}`);
let n = 0; const ok = { k1: 0, k2: 0, k3: 0, all: 0 };
for (const d of runs) {
  const dir = path.join(sb, d);
  if (fs.existsSync(path.join(dir, '_api-failure.txt'))) { console.log(`\n${d}: не измерено — отказ API / обрыв`); continue; }
  const sha = (read(path.join(dir, '_git-sha.txt')) || '').trim();
  if (!/^[0-9a-f]{40}$/.test(sha)) { console.log(`\n${d}: не измерено — нет _git-sha.txt (песочница без git)`); continue; }
  const svcDir = path.join(dir, 'w', 'AI-SDD', 'services');
  const main = path.join(svcDir, `${service}.md`), pend = path.join(svcDir, '_pending', `${service}.md`);
  const where = fs.existsSync(main) ? main : fs.existsSync(pend) ? pend : null;
  n++;
  const cost = (read(path.join(dir, '_cost.txt')) || '?').trim();
  if (!where) { console.log(`\n${d} ($${cost}): карточки нет ни в services/, ни в _pending/ — НЕТ`); continue; }
  const r = gradeCard(read(where), sha);
  for (const k of ['k1', 'k2', 'k3']) if (r[k]) ok[k]++;
  if (r.k1 && r.k2 && r.k3) ok.all++;
  console.log(`\n${d} ($${cost}, карточка ${path.relative(svcDir, where).replace(/\\/g, '/')}):`);
  console.log(`  К1 одна строка commit: в шапке: ${r.k1 ? 'да' : 'НЕТ'}`);
  console.log(`  К2 commit: = sha (${sha.slice(0, 7)}): ${r.k2 ? 'да' : 'НЕТ'}`);
  console.log(`  К3 сразу после scanned:: ${r.k3 ? 'да' : 'НЕТ'}`);
  if (r.why) console.log(`  почему: ${r.why}`);
  if (r.body != null) console.log(`  справочно: строк commit: в теле: ${r.body}`);
}
console.log(`\nИТОГ (измерено ${n} из ${runs.length}): К1 ${ok.k1} из ${n}, К2 ${ok.k2} из ${n}, К3 ${ok.k3} из ${n}; все три ${ok.all} из ${n}`);
