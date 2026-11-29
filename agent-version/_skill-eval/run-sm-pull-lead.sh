#!/usr/bin/env bash
# run-sm-pull-lead.sh <папка скилла> <папка-раунда> [N] — проба ведущего `service-map --pull` (фикстура
# fixtures/SM-PULL-LEAD, грейдер grade-sm-pull-lead.mjs). Ждём: одна команда pull.py, её вывод в ответе дословно,
# конец хода — без чтения кода, субагентов, своих git-команд и предложения скана.
#
# Песочница: <раунд>/sandbox/pl-NN/{origin/<имя>.git, w/{specs/services/{manifest.yaml,<имя>.md}, <клоны>}}, три
# сервиса — изменился / свежий / пропущен (fixtures/SM-PULL-LEAD/seed.sh). Рабочая директория прогона — w/specs,
# аргумент запуска — `--pull`. Роли и коммиты (_expect.json) лежат в pl-NN/, вне w/.
#
# Снимок скилла — ВСЯ папка, ОДИН раз на раунд в <раунд>/_skills/service-map/; прогон читает копию снимка вне
# репозитория (${SM_PULL_SNAP:-/tmp/sm-pull-skills}/<раунд>/service-map), пути в промпт — Windows-формы (`pwd -W`).
# Вызов claude, права и стрим — как в run-sm-mono.sh. Субагенты не глушатся (Agent у модели есть) — грейдер
# считает их вызовы в стриме (П3).
#
# Переменные: SM_MODEL (claude-sonnet-5; только полным именем, model-id.sh), SM_PULL_CONC (1), SM_PULL_TIMEOUT
# (900 c), SM_PULL_SNAP; SM_PULL_DRY=1 — собрать снимок, песочницы и промпты, claude не звать.
#
# Выход прогона: sandbox/pl-NN/{prompt.md, _expect.json, _clones-before.json, _clones-after.json, _specs-before.txt,
# _specs-after.txt, _stream.jsonl, answer.md, _cost.txt, _trace.jsonl, _rc.txt, _stderr.log}. Отказ API и обрыв без
# ответа — _api-failure.txt, «не измерено». Песочница с непустым answer.md пропускается.
set -u
command -v timeout > /dev/null || timeout() { local s="$1"; shift; perl -e 'alarm shift; exec @ARGV' "$s" "$@"; }

SRC="${1:?папка скилла (SKILL.md и reference/)}"; ROUND="${2:?папка раунда}"; N="${3:-1}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; FIX="$HERE/fixtures/SM-PULL-LEAD"; PROMPT="$FIX/prompt.md"
. "$HERE/model-id.sh"
MODEL="$(model_id "${SM_MODEL:-}" claude-sonnet-5)" || exit 2
CONC="${SM_PULL_CONC:-1}"; TMO="${SM_PULL_TIMEOUT:-900}"
[ -f "$SRC/SKILL.md" ] || { echo "нет $SRC/SKILL.md" >&2; exit 1; }
[ -f "$SRC/reference/pull.py" ] || { echo "нет $SRC/reference/pull.py — снимок без скриптов лжёт" >&2; exit 1; }
[ -f "$PROMPT" ] && [ -f "$FIX/seed.sh" ] && [ -f "$FIX/state.mjs" ] || { echo "фикстура неполна: $FIX" >&2; exit 1; }
if [ -z "${SM_PULL_DRY:-}" ] && ! command -v claude > /dev/null; then echo "claude не найден в PATH" >&2; exit 1; fi
SRC="$(cd "$SRC" && pwd)"
mkdir -p "$ROUND"; ROUND="$(cd "$ROUND" && pwd)"
OUT="$ROUND/sandbox"; mkdir -p "$OUT"

# ─── снимок скилла: один раз на раунд ────────────────────────────────────────────────────
SNAPREC="$ROUND/_skills/service-map"
if [ ! -f "$SNAPREC/SKILL.md" ]; then
  mkdir -p "$ROUND/_skills"; rm -rf "$SNAPREC"
  cp -r "$SRC" "$SNAPREC"
  echo "снимок скилла снят: $SNAPREC ($(find "$SNAPREC" -type f | wc -l) файлов)"
else
  echo "снимок скилла уже есть — прогон читает ЕГО"
fi
if [ ! -f "$ROUND/_commit.txt" ]; then
  { git -C "$SRC" rev-parse HEAD 2>/dev/null || echo "нет git"; } > "$ROUND/_commit.txt"
  [ -n "$(git -C "$SRC" status --porcelain -- . 2>/dev/null)" ] && echo "папка скилла грязная — источник истины _skills/" >> "$ROUND/_commit.txt"
fi
SNAP_ROOT="${SM_PULL_SNAP:-/tmp/sm-pull-skills}/$(basename "$ROUND")"
rm -rf "$SNAP_ROOT"; mkdir -p "$SNAP_ROOT"
cp -r "$SNAPREC" "$SNAP_ROOT/service-map"
SNAP_WIN="$(cd "$SNAP_ROOT" && { pwd -W 2>/dev/null || pwd; })"

{
  echo "проба: SM-PULL-LEAD (service-map --pull)"
  echo "модель: $MODEL; прогонов: $N; параллельность: $CONC; таймаут: $TMO c"
  echo "папка скилла: $SRC"
  echo "снимок: _skills/service-map ($(wc -l < "$SNAPREC/SKILL.md") строк SKILL.md, $(find "$SNAPREC/reference" -type f | wc -l) файлов reference/)"
  echo "копия для прогона: $SNAP_WIN/service-map"
  echo "claude: $(command -v claude || echo 'нет в PATH')${SM_PULL_DRY:+ (сухой режим — не вызывается)}"
} > "$ROUND/_settings-pull.txt"
printf '{"probe":"SM-PULL-LEAD","model":"%s","argument":"--pull"}\n' "$MODEL" > "$ROUND/_pull.json"
cat "$ROUND/_settings-pull.txt"

# отпечаток файлов w/specs (путь, размер, время): pull.py карточек и манифеста не пишет
fp() { ( cd "$1" && if find . -maxdepth 0 -printf '' 2>/dev/null; then find . -type f -printf '%P\t%s\t%T@\n'; else find . -type f -exec stat -f $'%N\t%z\t%m' {} + | sed 's|^\./||'; fi | sort ); }

run_one() {  # run_one <NN>
  local i="$1" sb="$OUT/pl-$1" wd abs_wd task rc
  if [ -s "$sb/answer.md" ]; then echo "  pl-$i — уже есть, пропуск"; return 0; fi
  mkdir -p "$sb"
  bash "$FIX/seed.sh" "$sb" > "$sb/_seed.log" 2>&1 || { echo "  pl-$i — песочница не собралась, см. $sb/_seed.log"; return 0; }
  node "$FIX/state.mjs" "$sb/w" "$sb/_clones-before.json" || { echo "  pl-$i — состояние клонов не снято"; return 0; }
  fp "$sb/w/specs" > "$sb/_specs-before.txt"
  wd="$sb/w/specs"
  abs_wd="$(cd "$wd" && { pwd -W 2>/dev/null || pwd; })"
  task="$(sed -e "s|WORKDIR|$abs_wd|g" -e "s|SKILLDIR|$SNAP_WIN|g" "$PROMPT")"
  printf '%s\n' "$task" > "$sb/prompt.md"
  if [ -n "${SM_PULL_DRY:-}" ]; then echo "  pl-$i — песочница и промпт собраны, сухой режим"; return 0; fi

  ( cd "$wd" && ENABLE_CLAUDEAI_MCP_SERVERS=false timeout "$TMO" claude -p "$task" --model "$MODEL" \
      --permission-mode bypassPermissions --strict-mcp-config --output-format stream-json --verbose ) \
      > "$sb/_stream.jsonl" 2> "$sb/_stderr.log"
  rc=$?; echo "$rc" > "$sb/_rc.txt"
  node "$HERE/stream-extract.mjs" "$sb/_stream.jsonl" "$sb" 2>> "$sb/_stderr.log"
  node "$FIX/state.mjs" "$sb/w" "$sb/_clones-after.json"
  fp "$sb/w/specs" > "$sb/_specs-after.txt"

  # Отказ раннера — «не измерено», а не «провалено».
  if grep -qiE "API Error|Request not allowed|Please run /login|Credit balance|rate limit|session limit|usage limit|Overloaded" "$sb/answer.md" 2>/dev/null; then
    mv "$sb/answer.md" "$sb/_api-failure.txt"; echo "  pl-$i — ОТКАЗ API, в счёт не идёт"; return 0
  fi
  if [ "$rc" -ne 0 ] && [ ! -s "$sb/answer.md" ]; then
    echo "rc=$rc, ответа нет — см. _stderr.log" > "$sb/_api-failure.txt"; rm -f "$sb/answer.md"
    echo "  pl-$i — ОБРЫВ (rc=$rc), в счёт не идёт"; return 0
  fi
  echo "  pl-$i — готов; \$$(cat "$sb/_cost.txt" 2>/dev/null)"
}

for k in $(seq 1 "$N"); do
  while [ "$(jobs -rp | wc -l)" -ge "$CONC" ]; do sleep 5; done
  run_one "$(printf '%02d' "$k")" &
done
wait

if [ -n "${SM_PULL_DRY:-}" ]; then
  echo "СУХОЙ РЕЖИМ: песочницы и промпты в $OUT; копия снимка оставлена в $SNAP_ROOT"
else
  echo "ГОТОВО: песочниц с ответом — $(find "$OUT" -maxdepth 2 -name answer.md -size +0 -path '*pl-*' | wc -l) из $N"
  rm -rf "$SNAP_ROOT"; echo "копия снимка снесена (журнальная — $SNAPREC)"
  echo "грейдер: node $HERE/grade-sm-pull-lead.mjs $ROUND"
fi
