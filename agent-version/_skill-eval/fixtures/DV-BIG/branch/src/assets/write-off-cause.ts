/** Причины списания единицы. */
export const WRITE_OFF_CAUSES = ['WORN_OUT', 'BROKEN', 'OBSOLETE'] as const;
export type WriteOffCause = (typeof WRITE_OFF_CAUSES)[number];

export const WRITE_OFF_CAUSE_TITLES: Record<WriteOffCause, string> = {
  WORN_OUT: 'Износ',
  BROKEN: 'Поломка, ремонт невозможен',
  OBSOLETE: 'Моральное устаревание',
};

export const isWriteOffCause = (v: unknown): v is WriteOffCause =>
  typeof v === 'string' && (WRITE_OFF_CAUSES as readonly string[]).includes(v);
