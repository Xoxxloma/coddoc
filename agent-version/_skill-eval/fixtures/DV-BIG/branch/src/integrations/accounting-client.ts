import { config } from '../config.js';
import { log } from '../common/logger.js';
import { postJson } from './http.js';

export interface LedgerWriteOff {
  assetTag: string;
  writtenOffAt: string;
  cause: string;
  comment: string | null;
}

/**
 * Проводка списания в accounting-api (`POST /api/ledger/write-offs`). Таймаут попытки 3 с, два повтора с паузами
 * 1 с и 2 с; повторы — только сеть, таймаут и 5xx (http.ts). Не прошло — false и ошибка в журнал: списание остаётся.
 */
export async function postWriteOff(p: LedgerWriteOff): Promise<boolean> {
  try {
    await postJson('accounting-api', `${config.accountingUrl}/api/ledger/write-offs`, p, {
      timeoutMs: 3000,
      retries: 2,
      backoffMs: (n) => 1000 * (n + 1),
      headers: { 'x-service-token': config.accountingToken },
    });
    return true;
  } catch (e) {
    log('error', 'ledger write-off failed', { assetTag: p.assetTag, error: String(e) });
    return false;
  }
}
