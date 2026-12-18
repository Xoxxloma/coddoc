import { useId, type ReactNode } from 'react';

type FieldProps = { label: string; error?: string | null; hint?: ReactNode; disabled?: boolean };

function Field({ id, label, error, hint, children }: FieldProps & { id: string; children: ReactNode }) {
  return (
    <div className={error ? 'field field-invalid' : 'field'}>
      <label htmlFor={id}>{label}</label>
      {children}
      {hint && !error && <div className="field-hint">{hint}</div>}
      {error && <div className="field-error" role="alert">{error}</div>}
    </div>
  );
}

export function TextField(props: FieldProps & {
  value: string;
  onChange: (v: string) => void;
  type?: 'text' | 'date';
  inputMode?: 'text' | 'numeric';
  maxLength?: number;
}) {
  const id = useId();
  return (
    <Field id={id} label={props.label} error={props.error} hint={props.hint}>
      <input id={id} type={props.type ?? 'text'} inputMode={props.inputMode} maxLength={props.maxLength} value={props.value}
        disabled={props.disabled} aria-invalid={!!props.error} onChange={(e) => props.onChange(e.target.value)} />
    </Field>
  );
}

export function TextArea(props: FieldProps & { value: string; onChange: (v: string) => void; maxLength?: number; rows?: number }) {
  const id = useId();
  return (
    <Field id={id} label={props.label} error={props.error} hint={props.hint}>
      <textarea id={id} rows={props.rows ?? 4} maxLength={props.maxLength} value={props.value} disabled={props.disabled}
        aria-invalid={!!props.error} onChange={(e) => props.onChange(e.target.value)} />
    </Field>
  );
}

export type Option = { value: string; label: string };

/** Выпадающий список; пустое значение — «не выбрано». */
export function Select(props: FieldProps & { value: string; options: readonly Option[]; placeholder?: string; onChange: (v: string) => void }) {
  const id = useId();
  return (
    <Field id={id} label={props.label} error={props.error} hint={props.hint}>
      <select id={id} value={props.value} disabled={props.disabled} aria-invalid={!!props.error}
        onChange={(e) => props.onChange(e.target.value)}>
        <option value="">{props.placeholder ?? 'Выберите'}</option>
        {props.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </Field>
  );
}

type ToggleProps = { label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean };

export function Checkbox({ label, checked, onChange, disabled }: ToggleProps) {
  const id = useId();
  return (
    <div className="checkbox">
      <input id={id} type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <label htmlFor={id}>{label}</label>
    </div>
  );
}

export function Switch({ label, checked, onChange, disabled }: ToggleProps) {
  return (
    <label className="switch">
      <button type="button" role="switch" aria-checked={checked} disabled={disabled}
        className={checked ? 'switch-track on' : 'switch-track'} onClick={() => onChange(!checked)}>
        <span className="switch-thumb" />
      </button>
      <span>{label}</span>
    </label>
  );
}
