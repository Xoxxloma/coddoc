обновлён: 2026-12-09 · спека: STK-318/technical_specification.md

Интент: STK-318, сервис stockroom-api

Делаем
- Ход инвентаризации: начать, отправить, утвердить, на пересчёт, отменить — пять ручек POST /api/inventory-counts… — INT-1
- Список и карточка инвентаризаций — INT-2
- Отметка POST /api/inventory-counts/{id}/marks с discrepancyKind MISSING, SURPLUS, WRONG_LOCATION — INT-3
- Расхождения GET /api/inventory-counts/{id}/discrepancies — INT-4
- Списание POST /api/assets/{id}/write-off, статус WRITTEN_OFF — INT-5
- Новые поля единицы lastCountedAt, writtenOffAt, writeOffCause — INT-6
- countId в assets.status-changed при утверждении и в markLost при открытой инвентаризации — INT-7, §6.2
- Проводка в accounting-api: таймаут 3 с, два повтора — INT-8, §5.2
- Таблицы inventory_counts, inventory_count_marks, колонки assets — §3.2
- Роли по §3.3; флаг inventory-counts — §6.3

Решено иначе, чем в спеке
- Повторная отметка того же номера в той же инвентаризации отдаёт 200 и прежнюю отметку, а не 409 ALREADY_MARKED: сканер шлёт дубли при плохой связи. Основание: ответ на вопрос 3

Переслать stockroom-web
- Повторная отметка номера отдаёт 200 с прежней отметкой, 409 ALREADY_MARKED не будет — INT-3
