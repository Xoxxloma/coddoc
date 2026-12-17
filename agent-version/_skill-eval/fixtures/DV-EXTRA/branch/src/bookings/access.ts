/** Ссылка на QR-код двери переговорной для пропуска. */
export const doorQrUrlOf = (card: string): string => `https://doors.office.example/qr/${encodeURIComponent(card)}`;

/** Номер пропуска для логов: видны только последние 4 знака. */
export function maskCard(card: string): string {
  return card.length <= 4 ? card : `${'*'.repeat(card.length - 4)}${card.slice(-4)}`;
}
