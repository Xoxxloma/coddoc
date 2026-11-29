#!/usr/bin/env bash
# Самотест pull.py (`service-map --pull`) и head_of (отметка коммита для plan.py). Моделей не запускает.
# Песочница: «удалённые» репы — bare в $OUT/origin, клоны — рядом со спек-репой $OUT/ws/specs, как у пользователя.
# Случаи (строка манифеста → ждём):
#   ff          клон позади, правка в путях, отметка старая         → подтянут, ИЗМЕНИЛСЯ, в «перечитать»
#   slice-a/b   два куска одной репы; новое только в пути slice-b   → один fast-forward на репу; a СВЕЖО, b ИЗМЕНИЛСЯ
#   fresh       у origin нового нет, отметка = HEAD                 → СВЕЖО, клон не тронут, не в «перечитать»
#   dirty       клон позади, локальная правка, HEAD = отметке       → не тронут, правка цела, ПРОПУЩЕН с причиной
#   dirtymoved  тянули руками (HEAD ≠ отметки), позади, правка      → не тронут, ИЗМЕНИЛСЯ «клон не подтянут»
#   diverged    свой коммит и чужой                                 → не тронут, ПРОПУЩЕН «разошлась»
#   noup        ветка без upstream                                  → ПРОПУЩЕН «нет upstream»
#   detached    HEAD не на ветке                                    → ПРОПУЩЕН «detached»
#   hook        post-merge, reference-transaction, post-checkout    → подтянут, хуки не выполнились (контроль: вне
#                                                                     pull.py тот же хук срабатывает)
#   nostamp     карточка без commit:                                → НЕТ ОТМЕТКИ, клон всё равно подтянут
#   nocard      карточки нет                                        → НЕТ ОТМЕТКИ «карточки нет»
#   retype      type в манифесте ≠ type карточки                    → ИЗМЕНИЛСЯ «type»
#   lost        отметки нет в истории                               → ИЗМЕНИЛСЯ «нет в истории»
#   gone        папки нет                                           → НЕДОСТУПЕН
#   plain       папка без git                                       → ПРОПУЩЕН «не репозиторий git»
#   release     клон на release, основная main                      → подтянут, «не основная ветка»
#   badremote   origin недоступен                                   → ПРОПУЩЕН «не обновлён», без зависания
#   кир пробел  путь и имя с пробелом и кириллицей                  → подтянут, ИЗМЕНИЛСЯ, имя в кавычках
#   older       карточка с коммита новее клона, клон с правкой      → не тронут, ПРОПУЩЕН «клон старее карточки»
#   olderok     то же, клон чистый                                  → подтянут до отметки, СВЕЖО
#   offline     коммита карточки нет в клоне, origin недоступен     → ПРОПУЩЕН «нет в клоне, не подтянут»
#   ignored     папка без своего git в .gitignore чужой репы        → ПРОПУЩЕН «не под git», чужая репа не тронута
# Плюс: `notes: |` с «path:» внутри не ломает строку; «перечитать» — по порядку манифеста; граница печатается;
# head_of: чистый → HEAD; правка/неотслеживаемый файл в путях → "-"; правка вне путей → HEAD; не git, разные репы,
# папка в .gitignore чужой репы → "-". Отметка: plan.py → promote.py; без файла счёта plan.py отметку пишет;
# check.py: `commit:` в шапке — не секрет, в теле — секрет.
#   bash run.sh [папка reference скилла] — печатает ОК или что разошлось. KEEP=1 — не удалять временную папку.
HERE="$(cd "$(dirname "$0")" && pwd)"
REF="$(cd "${1:-$HERE/../../../service-map/reference}" && pwd)"
PY="${SM_PY:-python}"
OUT="$(mktemp -d)"; if [ -n "${KEEP:-}" ]; then echo "временная папка: $OUT"; else trap 'rm -rf "$OUT"' EXIT; fi
bad=0
say() { echo "$*"; bad=1; }
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t GIT_CONFIG_NOSYSTEM=1
G() { git -c init.defaultBranch=main -c core.autocrlf=false "$@"; }
WS="$OUT/ws"; SP="$WS/specs"; mkdir -p "$OUT/origin" "$OUT/seed" "$SP/services"

# repo <имя> — bare-origin, засев (seed) с src/a.txt, src/b/b.txt, other/o.txt; клон в $WS/<имя>
repo() {
  local n="$1"
  G init -q --bare "$OUT/origin/$n.git"
  G clone -q "$OUT/origin/$n.git" "$OUT/seed/$n" 2>/dev/null
  mkdir -p "$OUT/seed/$n/src/b" "$OUT/seed/$n/src/c" "$OUT/seed/$n/other"
  echo a > "$OUT/seed/$n/src/a.txt"; echo b > "$OUT/seed/$n/src/b/b.txt"; echo c > "$OUT/seed/$n/src/c/c.txt"
  echo o > "$OUT/seed/$n/other/o.txt"
  ( cd "$OUT/seed/$n" && G add -A && G commit -qm init && G push -q origin main ) || say "$n: засев не вышел"
  G clone -q "$OUT/origin/$n.git" "$WS/$n" 2>/dev/null || say "$n: клон не вышел"
}
# up <имя> <файл> — новый коммит в origin (через засев, в его текущую ветку)
up() { ( cd "$OUT/seed/$1" && echo "$RANDOM$RANDOM" >> "$2" && G add -A && G commit -qm "up $2" && G push -q origin HEAD ) || say "$1: up не вышел"; }
head() { G -C "$WS/$1" rev-parse HEAD; }
rl() { G -C "$WS/$1" reflog | wc -l; }
# card <имя> <type> <commit|-> — карточка в слепке
card() {
  { echo ---; echo "service: $1"; echo "type: $2            # backend | frontend | fullstack | lib"; echo "repo: ../$1"
    echo "scanned: 2026-11-01"; [ "$3" != - ] && echo "commit: $3"; echo 'description: "тест"'; echo ---; echo "# $1 — $2"; } > "$SP/services/$1.md"
}

# --- песочница ---
for n in ff slices fresh dirty dirtymoved diverged noup detached hook nostamp nocard retype lost release badremote "кир пробел"   older olderok offline outer; do repo "$n"; done
mkdir -p "$WS/plain/src"; echo x > "$WS/plain/src/x.txt"

card ff backend "$(head ff)"; up ff src/a.txt
card slice-a backend "$(head slices)"; card slice-b backend "$(head slices)"; up slices src/b/b.txt
card fresh backend "$(head fresh)"
card dirty backend "$(head dirty)"; up dirty other/o.txt; echo local >> "$WS/dirty/src/a.txt"
card dirtymoved backend "$(head dirtymoved)"; up dirtymoved src/a.txt; G -C "$WS/dirtymoved" pull -q --ff-only 2>/dev/null
up dirtymoved src/a.txt; echo local >> "$WS/dirtymoved/other/o.txt"
( cd "$WS/diverged" && echo mine >> src/a.txt && G commit -qam mine ); card diverged backend "$(head diverged)"; up diverged src/a.txt
G -C "$WS/noup" checkout -q -b solo; card noup backend "$(head noup)"
card detached backend "$(head detached)"; G -C "$WS/detached" checkout -q --detach
card hook backend "$(head hook)"; up hook src/a.txt
for h in post-merge reference-transaction post-checkout; do
  printf '#!/bin/sh\necho %s >> "%s"\n' "$h" "$OUT/hook-fired.txt" > "$WS/hook/.git/hooks/$h"; chmod +x "$WS/hook/.git/hooks/$h"
done
card nostamp backend -; up nostamp src/a.txt
card retype backend "$(head retype)"
card lost backend 0123456789abcdef0123456789abcdef01234567
( cd "$OUT/seed/release" && G checkout -q -b release && G push -q origin release ) 2>/dev/null
G -C "$WS/release" fetch -q origin; G -C "$WS/release" checkout -q -b release --track origin/release 2>/dev/null
card release backend "$(head release)"; up release src/a.txt
card badremote backend "$(head badremote)"; up badremote src/a.txt; G -C "$WS/badremote" remote set-url origin "$OUT/origin/нет-такой.git"
card "кир пробел" backend "$(head "кир пробел")"; up "кир пробел" src/a.txt
card gone backend -; card plain backend -
sh() { G -C "$OUT/seed/$1" rev-parse HEAD; }
up older src/a.txt; card older backend "$(sh older)"; echo local >> "$WS/older/other/o.txt"   # снял коллега со свежего клона
up olderok src/a.txt; card olderok backend "$(sh olderok)"
up offline src/a.txt; card offline backend "$(sh offline)"; G -C "$WS/offline" remote set-url origin "$OUT/origin/нет-такой.git"
mkdir -p "$WS/outer/svc/src"; echo s > "$WS/outer/svc/src/s.txt"; echo 'svc/' >> "$WS/outer/.git/info/exclude"
up outer src/a.txt; card ignored backend -

cat > "$SP/services/manifest.yaml" <<'EOF'
services:
  - name: ff
    path: ../ff
    type: backend
  - name: slice-a
    path: ../slices/other, ../slices/src/c
    type: backend
    notes: |
      Не путать:
        path: ../nowhere
  - name: slice-b
    path: ../slices/src/b
    type: backend
  - name: fresh
    path: ../fresh
    type: backend
  - name: dirty
    path: ../dirty
    type: backend
  - name: dirtymoved
    path: ../dirtymoved/src
    type: backend
  - name: diverged
    path: ../diverged
    type: backend
  - name: noup
    path: ../noup
    type: backend
  - name: detached
    path: ../detached
    type: backend
  - name: hook
    path: ../hook
    type: backend
  - name: nostamp
    path: ../nostamp
    type: backend
  - name: nocard
    path: ../nocard
    type: backend
  - name: retype
    path: ../retype
    type: fullstack     # был backend
  - name: lost
    path: ../lost
    type: backend
  - name: gone
    path: ../gone
    type: backend
  - name: plain
    path: ../plain
    type: backend
  - name: release
    path: ../release
    type: backend
  - name: badremote
    path: ../badremote
    type: backend
  - name: "кир пробел"
    path: "../кир пробел"
    type: backend
  - name: older
    path: ../older
    type: backend
  - name: olderok
    path: ../olderok
    type: backend
  - name: offline
    path: ../offline
    type: backend
  - name: ignored
    path: ../outer/svc
    type: backend
EOF
declare -A H0; for n in ff slices fresh dirty dirtymoved diverged release older outer; do H0[$n]=$(head "$n"); done
RL_OUT=$(rl outer)
RL_SL=$(rl slices); RL_FR=$(rl fresh)

# --- запуск ---
start=$(date +%s)
( cd "$SP" && "$PY" "$REF/pull.py" services services/manifest.yaml > "$OUT/pull.out" 2> "$OUT/pull.err" ); rc=$?
took=$(( $(date +%s) - start ))
[ -n "${KEEP:-}" ] && cat "$OUT/pull.out" "$OUT/pull.err"
[ "$rc" = 0 ] || { say "код выхода $rc, ждали 0"; cat "$OUT/pull.err"; }
[ "$took" -lt 120 ] || say "прогон шёл $took с — что-то ждало ответа"

row() { grep -F "| $1 | $2 |" "$OUT/pull.out" | tr -d '\r'; }
want() { local r; r="$(row "$1" "$2")"; [ -n "$r" ] || { say "$1: нет строки со статусом $2 — $(grep -F "| $1 |" "$OUT/pull.out")"; return; }
  [ -z "${3:-}" ] || echo "$r" | grep -q -F -- "$3" || say "$1: в строке нет «$3» — $r"; }

want ff ИЗМЕНИЛСЯ "клон подтянут: +1"
[ "$(head ff)" = "$(G -C "$WS/ff" rev-parse origin/main)" ] || say "ff: клон не подтянут до origin/main"
want slice-a СВЕЖО "клон подтянут: +1"
want slice-b ИЗМЕНИЛСЯ "1 коммит(ов) в путях"
[ $(( $(rl slices) - RL_SL )) -eq 1 ] || say "slices: ждали один fast-forward на репу, новых записей reflog $(( $(rl slices) - RL_SL ))"
want fresh СВЕЖО "| fresh | СВЕЖО | main | — |"
[ "$(rl fresh)" = "$RL_FR" ] && [ "$(head fresh)" = "${H0[fresh]}" ] || say "fresh: клон без обновлений тронут"
want dirty ПРОПУЩЕН "локальные правки: 1"
want dirty ПРОПУЩЕН "карточка может быть старее кода"
[ "$(head dirty)" = "${H0[dirty]}" ] || say "dirty: клон с локальной правкой тронут"
grep -q '^local$' "$WS/dirty/src/a.txt" || say "dirty: локальная правка пропала"
want dirtymoved ИЗМЕНИЛСЯ "клон не подтянут: локальные правки"
[ "$(head dirtymoved)" = "${H0[dirtymoved]}" ] || say "dirtymoved: клон с локальной правкой тронут"
want diverged ПРОПУЩЕН "разошлась"
[ "$(head diverged)" = "${H0[diverged]}" ] || say "diverged: клон тронут"
want noup ПРОПУЩЕН "нет upstream"
want detached ПРОПУЩЕН "detached"
want hook ИЗМЕНИЛСЯ "клон подтянут: +1"
[ -f "$OUT/hook-fired.txt" ] && say "hook: хуки выполнились — $(tr '\n' ' ' < "$OUT/hook-fired.txt")"
G -C "$WS/hook" update-ref refs/heads/ctl HEAD   # контроль: без pull.py хук срабатывает
[ -f "$OUT/hook-fired.txt" ] || say "hook: контроль — хук не срабатывает и вне pull.py, случай ничего не проверяет"
want nostamp "НЕТ ОТМЕТКИ" "в карточке нет commit:"
[ "$(head nostamp)" = "$(G -C "$WS/nostamp" rev-parse origin/main)" ] || say "nostamp: клон без отметки не подтянут"
want nocard "НЕТ ОТМЕТКИ" "карточки нет"
want retype ИЗМЕНИЛСЯ "type: в карточке backend, в манифесте fullstack"
want lost ИЗМЕНИЛСЯ "нет в истории"
want gone НЕДОСТУПЕН "нет папки ../gone"
want plain ПРОПУЩЕН "не репозиторий git"
want release ИЗМЕНИЛСЯ "не основная ветка (основная — origin/main)"
[ "$(head release)" = "$(G -C "$WS/release" rev-parse origin/release)" ] || say "release: клон не подтянут"
want badremote ПРОПУЩЕН "origin не обновлён: fatal:"
want "кир пробел" ИЗМЕНИЛСЯ "клон подтянут: +1"
want older ПРОПУЩЕН "клон старее карточки"
want older ПРОПУЩЕН "подтяните клон, карточку не перечитывайте"
[ "$(head older)" = "${H0[older]}" ] || say "older: клон с локальной правкой тронут"
want olderok СВЕЖО "клон подтянут: +1"
[ "$(head olderok)" = "$(sh olderok)" ] || say "olderok: клон не подтянут до отметки"
want offline ПРОПУЩЕН "нет в клоне, клон не подтянут: origin не обновлён"
want offline ПРОПУЩЕН "подтяните клон, карточку не перечитывайте"
want ignored ПРОПУЩЕН "не под git"
[ "$(rl outer)" = "$RL_OUT" ] && [ "$(head outer)" = "${H0[outer]}" ] || say "ignored: чужая репа тронута"
grep -q -F 'nowhere' "$OUT/pull.out" && say "notes: строка из блока notes прочитана как path"
exp='перечитать: `service-map ff slice-b dirtymoved hook nostamp nocard retype lost release "кир пробел"`'
got="$(grep '^перечитать' "$OUT/pull.out" | tr -d '\r')"
[ "$got" = "$exp" ] || say "строка «перечитать»: «$got», ждали «$exp»"
grep -q '^не видно: правки вне путей' "$OUT/pull.out" || say "нет строки границы «не видно: …»"
grep -q '^реп 19: подтянуто 7, не тронуто 8 ' "$OUT/pull.out" || say "итоговая строка: $(grep '^реп' "$OUT/pull.out")"

# второй запуск: всё уже подтянуто — клоны не трогаются, отметки те же → те же статусы у ff (отметка не менялась)
RL_FF=$(rl ff)
( cd "$SP" && "$PY" "$REF/pull.py" services services/manifest.yaml > "$OUT/pull2.out" 2>&1 )
[ "$(rl ff)" = "$RL_FF" ] || say "второй запуск: подтянутый клон тронут снова"
grep -F "| ff | ИЗМЕНИЛСЯ |" "$OUT/pull2.out" | grep -q -v "клон подтянут" || say "второй запуск: у ff ждали ИЗМЕНИЛСЯ без «клон подтянут»"

# --- head_of ---
ho() { ( cd "$REF" && "$PY" -c 'import sys; sys.dont_write_bytecode=True; import pull; print(pull.head_of(sys.argv[1:]))' "$@" ) | tr -d '\r'; }
[ "$(ho "$WS/fresh")" = "$(head fresh)" ] || say "head_of: чистый клон — ждали HEAD, получили $(ho "$WS/fresh")"
[ "$(ho "$WS/dirty")" = "-" ] || say "head_of: правка в путях — ждали «-»"
[ "$(ho "$WS/dirty/other")" = "$(head dirty)" ] || say "head_of: правка вне путей — ждали HEAD"
echo new > "$WS/fresh/src/new.txt"
[ "$(ho "$WS/fresh/src")" = "-" ] || say "head_of: неотслеживаемый файл в путях — ждали «-»"
[ "$(ho "$WS/fresh/other")" = "$(head fresh)" ] || say "head_of: неотслеживаемый файл вне путей — ждали HEAD"
[ "$(ho "$WS/plain")" = "-" ] || say "head_of: не git — ждали «-»"
[ "$(ho "$WS/slices/src/b" "$WS/slices/other")" = "$(head slices)" ] || say "head_of: два пути одной репы — ждали HEAD"
[ "$(ho "$WS/ff" "$WS/fresh")" = "-" ] || say "head_of: пути в разных репах — ждали «-»"
[ "$(ho "$WS/кир пробел")" = "$(head "кир пробел")" ] || say "head_of: путь с пробелом и кириллицей"
[ "$(ho "$WS/gone")" = "-" ] || say "head_of: нет папки — ждали «-»"
[ "$(ho "$WS/outer/svc")" = "-" ] || say "head_of: папка в .gitignore чужой репы — ждали «-», получили $(ho "$WS/outer/svc")"

# --- отметка на полном скане: plan.py (до чтения) → commit.txt → promote.py ставит в шапку ---
# draft <имя> — черновик читающего; модель перенесла `commit:` прежней карточки — его быть не должно
draft() {
  mkdir -p "$SP/services/.work/$1"
  printf -- '---\nservice: %s\ntype: backend\nrepo: ../%s\nscanned: 2026-11-27\ncommit: 1111111111111111111111111111111111111111\ndescription: "тест"\n---\n# %s — backend\n\n### `GET /x`\n- факт\n' \
    "$1" "$1" "$1" > "$SP/services/.work/$1.md"
  printf '## контракт :: ключ\nsrc/a.txt:1\n' > "$SP/services/.work/$1/counts.txt"   # путь от корня сервиса
}
plan() { ( cd "$SP" && "$PY" "$REF/plan.py" "services/.work/$1/counts.txt" 30 1 "$WS/$1" "services/.work/$1/plan.tsv" backend > "$OUT/plan-$1.log" 2>&1 ) || say "$1: plan.py код $? — $(cat "$OUT/plan-$1.log")"; }
promote() { ( cd "$SP" && "$PY" "$REF/promote.py" "services/.work/$1.md" "$2" > "$OUT/promote-$1.log" 2>&1 ) || say "$1: promote.py код $? — $(tail -1 "$OUT/promote-$1.log")"; }
commits() { grep -c '^commit:' "$SP/$1" | tr -d '\r'; }

repo stamp; draft stamp; plan stamp
sha1=$(head stamp)
[ "$(tr -d '\r\n' < "$SP/services/.work/stamp/commit.txt")" = "$sha1" ] || say "stamp: commit.txt — не HEAD до чтения"
up stamp src/a.txt; G -C "$WS/stamp" pull -q --ff-only 2>/dev/null   # клон сдвинулся во время скана
[ "$(head stamp)" != "$sha1" ] || say "stamp: клон не сдвинулся — случай ничего не проверяет"
promote stamp services/stamp.md
[ "$(commits services/stamp.md)" = 1 ] || say "stamp: строк commit: $(commits services/stamp.md), ждали 1"
grep -q "^commit: $sha1\$" "$SP/services/stamp.md" || say "stamp: в шапке не sha до чтения — $(grep '^commit:' "$SP/services/stamp.md")"
[ "$(sed -n 5,6p "$SP/services/stamp.md" | cut -c1-7 | tr '\n' ' ')" = "scanned commit: " ] || say "stamp: commit: не сразу после scanned:"
cmp -s "$SP/services/.work/stamp.md" "$SP/services/stamp.md" || say "stamp: карточка не равна черновику"
grep -q 'КОПИЯ ВЕРНА' "$OUT/promote-stamp.log" || say "stamp: продвижение — $(tail -1 "$OUT/promote-stamp.log")"
# сверка кандидата в _pending идёт по отмеченному черновику: `commit:` шапки — не секрет; та же строка в теле — секрет
OPIS="$HERE/../SM-CHECK/cases/base-backend/opis.md"
sec() { "$PY" "$REF/check.py" "$OPIS" "$1" 2>&1 | grep -o 'похожих на секрет строк: [0-9]*' | tr -d ''; }
[ "$(sec "$SP/services/.work/stamp.md")" = "похожих на секрет строк: 0" ] || say "stamp: check.py — $(sec "$SP/services/.work/stamp.md")"
cp "$SP/services/.work/stamp.md" "$OUT/body.md"; echo "commit: $sha1" >> "$OUT/body.md"
[ "$(sec "$OUT/body.md")" = "похожих на секрет строк: 1" ] || say "stamp: check.py, commit: в теле — $(sec "$OUT/body.md"), ждали 1"

repo stampdirty; draft stampdirty; echo local >> "$WS/stampdirty/src/a.txt"; plan stampdirty
[ "$(tr -d '\r\n' < "$SP/services/.work/stampdirty/commit.txt")" = "-" ] || say "stampdirty: commit.txt при правке в путях — не «-»"
promote stampdirty services/_pending/stampdirty.md
[ "$(commits services/_pending/stampdirty.md)" = 0 ] || say "stampdirty: при правке в путях отметка есть"

repo stampnone; draft stampnone   # разведчик без маркеров — plan.py не звался
promote stampnone services/stampnone.md
[ "$(commits services/stampnone.md)" = 0 ] || say "stampnone: без commit.txt отметка есть (перенесённая моделью?)"

repo stampnocnt; draft stampnocnt; rm "$SP/services/.work/stampnocnt/counts.txt"   # маркеров нет — файла счёта нет
( cd "$SP" && "$PY" "$REF/plan.py" "services/.work/stampnocnt/counts.txt" 30 1 "$WS/stampnocnt" "services/.work/stampnocnt/plan.tsv" backend > "$OUT/plan-stampnocnt.log" 2>&1 )
grep -q 'НЕТ ФАЙЛА' "$OUT/plan-stampnocnt.log" || say "stampnocnt: plan.py без файла счёта — $(cat "$OUT/plan-stampnocnt.log")"
promote stampnocnt services/stampnocnt.md
grep -q "^commit: $(head stampnocnt)\$" "$SP/services/stampnocnt.md" || say "stampnocnt: без файла счёта отметки нет"

repo stamppend; draft stamppend; plan stamppend
promote stamppend services/_pending/stamppend.md
grep -q "^commit: $(head stamppend)\$" "$SP/services/_pending/stamppend.md" || say "stamppend: кандидат в _pending без отметки"

[ "$bad" -eq 0 ] && echo "ОК"
exit "$bad"
