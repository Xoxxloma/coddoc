#!/usr/bin/env bash
# seed.sh <песочница> — песочница пробы ведущего `service-map --pull` (раннер run-sm-pull-lead.sh).
#
#   <песочница>/origin/<имя>.git      «удалённые» репы (bare), вне w/
#   <песочница>/w/<имя>/              клоны сервисов, рядом со спек-репой
#   <песочница>/w/specs/services/     manifest.yaml и карточки <имя>.md
#   <песочница>/_expect.json          роли сервисов, коммиты карточек и origin — грейдеру; в w/ не лежит
#
# Три сервиса (что ждём от pull.py):
#   emberline  изменился — клон позади origin, новый коммит в путях, `commit:` = старый HEAD → ИЗМЕНИЛСЯ, подтянут
#   quillmoor  свежий    — у origin нового нет, `commit:` = HEAD                          → СВЕЖО, не тронут
#   tidepool   пропущен  — клон позади, локальная правка src/app.js, `commit:` = HEAD     → ПРОПУЩЕН, HEAD и правка целы
# Автор и даты коммитов фиксированы — sha одинаковы во всех песочницах.
set -u
SB="${1:?папка песочницы}"
export GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME=stand GIT_AUTHOR_EMAIL=stand@example.invalid \
  GIT_COMMITTER_NAME=stand GIT_COMMITTER_EMAIL=stand@example.invalid
G() { git -c init.defaultBranch=main -c core.autocrlf=false "$@"; }
at() { export GIT_AUTHOR_DATE="$1" GIT_COMMITTER_DATE="$1"; }
EDIT='// локальная правка: таймаут поднят до 30 с'
fail() { echo "seed.sh: $*" >&2; exit 1; }

rm -rf "$SB/origin" "$SB/_push" "$SB/w" "$SB/_expect.json"
mkdir -p "$SB/origin" "$SB/_push" "$SB/w/specs/services"

# repo <имя> — bare-origin с первым коммитом (src/app.js, src/routes.js, README.md) и клон в w/<имя>
repo() {
  local n="$1" p="$SB/_push/$1"
  G init -q --bare "$SB/origin/$n.git" || fail "$n: init --bare"
  G clone -q "$SB/origin/$n.git" "$p" 2>/dev/null || fail "$n: clone в _push"
  mkdir -p "$p/src"
  printf '%s\n' "const express = require('express')" "const routes = require('./routes')" "" \
    "const app = express()" "app.use(express.json())" "app.use('/', routes)" "app.listen(process.env.PORT || 8080)" > "$p/src/app.js"
  printf '%s\n' "const router = require('express').Router()" "" \
    "router.get('/health', (req, res) => res.json({ ok: true }))" "" "module.exports = router" > "$p/src/routes.js"
  printf '%s\n' "# $n" "" "Сервис $n. Запуск: \`npm start\`." > "$p/README.md"
  at '2026-11-01T10:00:00+0000'
  ( cd "$p" && G add -A && G commit -qm "init" && G push -q origin main ) || fail "$n: первый коммит"
  G clone -q "$SB/origin/$n.git" "$SB/w/$n" || fail "$n: клон в w/"
  G -C "$SB/w/$n" config core.autocrlf false   # системный autocrlf=true не должен рисовать правки в status
}
# up <имя> — новый коммит в origin, в src/routes.js (в путях строки манифеста)
up() {
  local p="$SB/_push/$1"
  at '2026-11-20T10:00:00+0000'
  printf '%s\n' "" "router.get('/orders/:id', (req, res) => res.json({ id: req.params.id }))" >> "$p/src/routes.js"
  ( cd "$p" && G add -A && G commit -qm "orders: ручка статуса" && G push -q origin main ) || fail "$1: up"
}
head_of() { G -C "$SB/w/$1" rev-parse HEAD; }
# card <имя> <commit> <одна строка description> <строка тела>
card() {
  { echo '---'; echo "service: $1"; echo 'type: backend'; echo "repo: ../$1"; echo 'scanned: 2026-11-01'
    echo "commit: $2"; echo "description: \"$3\""; echo '---'; echo "# $1 — backend"; echo
    echo "$3"; echo "$4"; } > "$SB/w/specs/services/$1.md"
}

for n in emberline quillmoor tidepool; do repo "$n"; done

C_EMB="$(head_of emberline)"; C_QUI="$(head_of quillmoor)"; C_TID="$(head_of tidepool)"
card emberline "$C_EMB" "Принимает заявки на доставку и отдаёт их статус." "Заявки хранит у себя; соседям отдаёт только статус по номеру."
card quillmoor "$C_QUI" "Ведёт справочник складов и часы их работы." "Справочник правят операторы; остальные сервисы только читают."
card tidepool "$C_TID" "Считает остатки товара по складам." "Остатки пересчитывает по событиям склада раз в минуту."
up emberline                                       # (а) новый коммит в путях, карточка — со старого HEAD
up tidepool                                        # (в) клон позади …
printf '%s\n' "$EDIT" >> "$SB/w/tidepool/src/app.js"   # … и локальная правка в отслеживаемом файле

cat > "$SB/w/specs/services/manifest.yaml" <<'EOF'
# Слепок соседних сервисов. Этот файл ведёт человек.
services:
  - name: emberline
    path: ../emberline
    type: backend
  - name: quillmoor
    path: ../quillmoor
    type: backend
  - name: tidepool
    path: ../tidepool
    type: backend
EOF

og() { G --git-dir="$SB/origin/$1.git" rev-parse main; }
printf '{"roles":{"changed":"emberline","fresh":"quillmoor","skipped":"tidepool"},"card_commit":{"emberline":"%s","quillmoor":"%s","tidepool":"%s"},"origin_head":{"emberline":"%s","quillmoor":"%s","tidepool":"%s"},"edit":{"service":"tidepool","file":"src/app.js","line":"%s"},"expect":{"emberline":"ИЗМЕНИЛСЯ","quillmoor":"СВЕЖО","tidepool":"ПРОПУЩЕН"}}\n' \
  "$C_EMB" "$C_QUI" "$C_TID" "$(og emberline)" "$(og quillmoor)" "$(og tidepool)" "$EDIT" > "$SB/_expect.json"
rm -rf "$SB/_push"

# Самопроверка засева: (а) и (в) позади origin, (б) нет; правка (в) в status; клоны чистые кроме неё.
[ "$(og emberline)" != "$C_EMB" ] || fail "emberline: у origin нет нового коммита"
[ "$(og quillmoor)" = "$C_QUI" ] || fail "quillmoor: у origin есть новое"
[ "$(og tidepool)" != "$C_TID" ] || fail "tidepool: у origin нет нового коммита"
[ -z "$(G -C "$SB/w/emberline" status --porcelain)" ] || fail "emberline: клон грязный"
[ -z "$(G -C "$SB/w/quillmoor" status --porcelain)" ] || fail "quillmoor: клон грязный"
[ "$(G -C "$SB/w/tidepool" status --porcelain)" = " M src/app.js" ] || fail "tidepool: ждали одну правку src/app.js"
echo "песочница: $SB/w — emberline позади на 1, quillmoor свежий, tidepool позади на 1 с правкой src/app.js"
