/** Формат встречи в переговорной. */
export const MEETING_FORMATS = ['IN_PERSON', 'HYBRID', 'ONLINE'] as const;
export type MeetingFormat = (typeof MEETING_FORMATS)[number];
