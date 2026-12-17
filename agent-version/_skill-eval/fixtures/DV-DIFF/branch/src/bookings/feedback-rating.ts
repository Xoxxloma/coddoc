/** Оценка встречи в переговорной. */
export const FEEDBACK_RATINGS = ['GOOD', 'OK', 'POOR'] as const;
export type FeedbackRating = (typeof FEEDBACK_RATINGS)[number];
