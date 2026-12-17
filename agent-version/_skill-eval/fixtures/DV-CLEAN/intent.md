обновлён: 2026-12-10 · спека: BKG-201/technical_specification.md

Интент: BKG-201, сервис bookings-api

Делаем
- Ручка POST /api/bookings/{id}/cancel: DRAFT и CONFIRMED → CANCELLED, в ответе cancelledAt — INT-1
- При отмене — bookings.status-changed, состав сообщения тот же — INT-2
- Колонка bookings.cancelled_at — §3.2

Решено иначе, чем в спеке
- Отмена брони не в DRAFT и не в CONFIRMED отдаёт 409 INVALID_STATUS, как остальные переходы; в спеке 409 BOOKING_NOT_CANCELLABLE. Основание: ответ на вопрос 1

Переслать office-web
- На отмену начавшейся или кончившейся брони бэк отдаёт 409 с code INVALID_STATUS, а не BOOKING_NOT_CANCELLABLE — INT-1
