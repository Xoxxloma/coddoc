/**
 * Вид расхождения отметки: MISSING — недостача (числится, не отмечена), SURPLUS — номера нет в учёте,
 * MISPLACED — единица числится на другом складе или не в IN_STOCK. Без расхождения — null.
 */
export const DISCREPANCY_KINDS = ['MISSING', 'SURPLUS', 'MISPLACED'] as const;
export type DiscrepancyKind = (typeof DISCREPANCY_KINDS)[number];
