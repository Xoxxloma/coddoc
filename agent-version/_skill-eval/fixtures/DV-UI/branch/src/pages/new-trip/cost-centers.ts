import type { Option } from '../../ui/fields';

/** Центры затрат в заявке: в списке — название, в заявку уходит код. */
export const COST_CENTERS: readonly Option[] = [
  { value: 'CC-110', label: 'Продажи, Москва' },
  { value: 'CC-120', label: 'Продажи, регионы' },
  { value: 'CC-210', label: 'Разработка' },
  { value: 'CC-310', label: 'Внедрение у клиентов' },
  { value: 'CC-410', label: 'Административный отдел' },
];

export const COST_CENTER_CODES: ReadonlySet<string> = new Set(COST_CENTERS.map((c) => c.value));
