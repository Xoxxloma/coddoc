import type { FieldError } from '../../api/http';
import type { NewTrip } from '../../api/trips';
import { COST_CENTER_CODES } from './cost-centers';

/** Черновик заявки в мастере: всё строками, как в полях ввода. */
export type Draft = {
  destinationCity: string;
  costCenterCode: string;
  projectCode: string;
  dateFrom: string;
  dateTo: string;
  purpose: string;
  needsHotel: boolean;
  hotelNote: string;
};
export type DraftField = keyof Draft;
export type Errors = Partial<Record<DraftField, string>>;
export type Change = <K extends DraftField>(field: K, value: Draft[K]) => void;

export const EMPTY: Draft = {
  destinationCity: '', costCenterCode: '', projectCode: '', dateFrom: '', dateTo: '', purpose: '', needsHotel: false, hotelNote: '',
};

export const STEPS: readonly { title: string; fields: readonly DraftField[] }[] = [
  { title: 'Маршрут', fields: ['destinationCity', 'costCenterCode', 'projectCode'] },
  { title: 'Даты и цель', fields: ['dateFrom', 'dateTo', 'purpose'] },
  { title: 'Расходы', fields: ['needsHotel', 'hotelNote'] },
];

const PROJECT_CODE = /^\d{1,6}$/;
const today = (): string => new Date().toISOString().slice(0, 10);

function check(field: DraftField, d: Draft): string | null {
  switch (field) {
    case 'destinationCity':
      if (!d.destinationCity.trim()) return 'Укажите город';
      return d.destinationCity.length > 100 ? 'Не больше 100 знаков' : null;
    case 'costCenterCode':
      return COST_CENTER_CODES.has(d.costCenterCode) ? null : 'Выберите центр затрат';
    case 'projectCode':
      return PROJECT_CODE.test(d.projectCode) ? null : 'Код проекта — 6 цифр';
    case 'dateFrom':
      if (!d.dateFrom) return 'Укажите дату';
      return d.dateFrom < today() ? 'Дата не может быть в прошлом' : null;
    case 'dateTo':
      if (!d.dateTo) return 'Укажите дату';
      return d.dateFrom && d.dateTo < d.dateFrom ? 'Дата окончания раньше начала' : null;
    case 'purpose':
      if (!d.purpose.trim()) return 'Опишите цель поездки';
      return d.purpose.length > 500 ? 'Не больше 500 знаков' : null;
    case 'needsHotel':
      return null;
    case 'hotelNote':
      return d.needsHotel && d.hotelNote.length > 300 ? 'Не больше 300 знаков' : null;
    default: {
      const never: never = field;
      return never;
    }
  }
}

function validate(fields: readonly DraftField[], d: Draft): Errors {
  const errors: Errors = {};
  for (const f of fields) {
    const e = check(f, d);
    if (e) errors[f] = e;
  }
  return errors;
}

export const validateStep = (index: number, d: Draft): Errors => validate(STEPS[index]?.fields ?? [], d);
export const validateAll = (d: Draft): Errors => validate(STEPS.flatMap((s) => s.fields), d);
export const hasErrors = (e: Errors): boolean => Object.values(e).some(Boolean);

/** Первый шаг, на котором есть ошибка; ошибок нет — 0. */
export function stepOf(e: Errors): number {
  const i = STEPS.findIndex((s) => s.fields.some((f) => e[f]));
  return i < 0 ? 0 : i;
}

const isDraftField = (s: string): s is DraftField => Object.prototype.hasOwnProperty.call(EMPTY, s);

/** Ошибки полей из 400 VALIDATION_ERROR — под свои поля. */
export function fromServer(fields: readonly FieldError[]): Errors {
  const errors: Errors = {};
  for (const f of fields) if (isDraftField(f.field)) errors[f.field] = f.message;
  return errors;
}

export function toRequest(d: Draft): NewTrip {
  return {
    destinationCity: d.destinationCity,
    costCenterCode: d.costCenterCode,
    projectCode: d.projectCode,
    dateFrom: d.dateFrom,
    dateTo: d.dateTo,
    purpose: d.purpose,
    needsHotel: d.needsHotel,
    hotelNote: d.needsHotel && d.hotelNote ? d.hotelNote : null,
  };
}
