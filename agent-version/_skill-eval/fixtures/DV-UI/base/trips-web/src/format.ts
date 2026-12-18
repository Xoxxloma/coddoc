import type { TripStatus } from './api/trips';

const STATUS_LABEL: Record<TripStatus, string> = {
  DRAFT: 'Черновик',
  SUBMITTED: 'На согласовании',
  APPROVED: 'Согласована',
  REJECTED: 'Отклонена',
  COMPLETED: 'Завершена',
};

export const statusLabel = (s: TripStatus): string => STATUS_LABEL[s];

const dateFmt = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
export const formatDate = (iso: string): string => dateFmt.format(new Date(iso));
export const formatPeriod = (from: string, to: string): string => `${formatDate(from)} — ${formatDate(to)}`;
