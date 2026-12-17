/** Настройки из окружения; читаются один раз при старте. */
function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Не задана переменная окружения ${name}`);
  return v;
}

function int(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} — не целое число: ${raw}`);
  return n;
}

export const config = {
  port: int('PORT', 3000),
  databaseUrl: required('DATABASE_URL'),
  busUrl: process.env.BUS_URL ?? 'http://bus:8080',
  hrUrl: process.env.HR_URL ?? 'http://hr-directory:8080',
  hrTimeoutMs: int('HR_TIMEOUT_MS', 2000),
  accountingUrl: process.env.ACCOUNTING_URL ?? 'http://accounting-api:8080',
  accountingToken: process.env.ACCOUNTING_TOKEN ?? '',
  staleTransitDays: int('STALE_TRANSIT_DAYS', 14),
  jobsEnabled: process.env.JOBS_ENABLED !== 'false',
};
