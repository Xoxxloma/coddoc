import { z } from 'zod';
import { config } from '../config.js';
import { getJson, UpstreamError } from './http.js';
import { HttpError } from '../common/errors.js';

/** Сотрудник из `hr-directory` (`GET /api/employees/{id}`). */
const Employee = z.object({
  id: z.string().uuid(),
  fullName: z.string(),
  department: z.string().nullable(),
  active: z.boolean(),
});
export type Employee = z.infer<typeof Employee>;

/** Сотрудник по id; уволенный или неизвестный — 422 HOLDER_INVALID; сбой справочника — 503 HR_UNAVAILABLE. */
export async function activeEmployee(id: string): Promise<Employee> {
  let raw: unknown;
  try {
    raw = await getJson('hr-directory', `${config.hrUrl}/api/employees/${encodeURIComponent(id)}`, { timeoutMs: config.hrTimeoutMs, retries: 1 });
  } catch (e) {
    if (e instanceof UpstreamError && e.status === 404) throw new HttpError(422, 'HOLDER_INVALID', 'Сотрудник не найден');
    throw new HttpError(503, 'HR_UNAVAILABLE', 'Справочник сотрудников недоступен');
  }
  const emp = Employee.parse(raw);
  if (!emp.active) throw new HttpError(422, 'HOLDER_INVALID', 'Сотрудник уволен');
  return emp;
}
