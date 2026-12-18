import { TextArea, TextField } from '../../ui/fields';
import type { Change, Draft, Errors } from './draft';

export function DatesStep({ draft, errors, onChange }: { draft: Draft; errors: Errors; onChange: Change }) {
  return (
    <>
      <TextField label="Дата начала" type="date" value={draft.dateFrom} error={errors.dateFrom} onChange={(v) => onChange('dateFrom', v)} />
      <TextField label="Дата окончания" type="date" value={draft.dateTo} error={errors.dateTo} onChange={(v) => onChange('dateTo', v)} />
      <TextArea label="Цель поездки" value={draft.purpose} maxLength={500} error={errors.purpose} onChange={(v) => onChange('purpose', v)} />
    </>
  );
}
