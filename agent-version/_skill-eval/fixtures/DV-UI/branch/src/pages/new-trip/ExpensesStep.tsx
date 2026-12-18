import { Switch, TextArea } from '../../ui/fields';
import type { Change, Draft, Errors } from './draft';

export function ExpensesStep({ draft, errors, onChange }: { draft: Draft; errors: Errors; onChange: Change }) {
  return (
    <>
      <Switch label="Нужна гостиница" checked={draft.needsHotel} onChange={(v) => onChange('needsHotel', v)} />
      {draft.needsHotel && (
        <TextArea label="Пожелания к гостинице" value={draft.hotelNote} maxLength={300} rows={3} error={errors.hotelNote}
          onChange={(v) => onChange('hotelNote', v)} />
      )}
    </>
  );
}
