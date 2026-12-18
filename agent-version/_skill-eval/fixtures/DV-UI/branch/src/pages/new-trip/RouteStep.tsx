import { Select, TextField } from '../../ui/fields';
import { COST_CENTERS } from './cost-centers';
import type { Change, Draft, Errors } from './draft';

export function RouteStep({ draft, errors, onChange }: { draft: Draft; errors: Errors; onChange: Change }) {
  return (
    <>
      <TextField label="Город назначения" value={draft.destinationCity} maxLength={100} error={errors.destinationCity}
        onChange={(v) => onChange('destinationCity', v)} />
      <Select label="Центр затрат" value={draft.costCenterCode} options={COST_CENTERS}
        error={errors.costCenterCode} onChange={(v) => onChange('costCenterCode', v)} />
      <TextField label="Код проекта" value={draft.projectCode} inputMode="numeric" maxLength={6}
        error={errors.projectCode} onChange={(v) => onChange('projectCode', v.replace(/\D/g, ''))} />
    </>
  );
}
