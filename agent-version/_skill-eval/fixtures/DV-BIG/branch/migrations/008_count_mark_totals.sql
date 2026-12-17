-- Счётчики отметок по инвентаризации: карточка не считает отметки на каждый запрос. Ведутся в тех же транзакциях,
-- что и отметки.
CREATE TABLE count_mark_totals (
  count_id       uuid PRIMARY KEY REFERENCES inventory_counts (id),
  found          integer NOT NULL DEFAULT 0,
  discrepancies  integer NOT NULL DEFAULT 0
);
