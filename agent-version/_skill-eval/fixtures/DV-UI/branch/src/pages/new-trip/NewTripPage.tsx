import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError } from '../../api/http';
import { createTrip } from '../../api/trips';
import { Stepper } from '../../ui/Stepper';
import { Banner } from '../../ui/Banner';
import { Button } from '../../ui/Button';
import { EMPTY, STEPS, fromServer, hasErrors, stepOf, toRequest, validateAll, validateStep, type Change, type Draft, type Errors } from './draft';
import { RouteStep } from './RouteStep';
import { DatesStep } from './DatesStep';
import { ExpensesStep } from './ExpensesStep';

type Submit = { state: 'idle' } | { state: 'submitting' } | { state: 'failed' };

/** Мастер новой заявки: «Маршрут» → «Даты и цель» → «Расходы» → POST /api/trips. */
export function NewTripPage() {
  const navigate = useNavigate();
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [step, setStep] = useState(0);
  const [errors, setErrors] = useState<Errors>({});
  const [submit, setSubmit] = useState<Submit>({ state: 'idle' });
  const last = step === STEPS.length - 1;
  const busy = submit.state === 'submitting';

  const change: Change = (field, value) => {
    setDraft((d) => ({ ...d, [field]: value }));
    setErrors((e) => ({ ...e, [field]: undefined }));
  };

  const next = () => {
    const e = validateStep(step, draft);
    setErrors(e);
    if (!hasErrors(e)) setStep(step + 1);
  };

  const showErrors = (e: Errors) => {
    setErrors(e);
    setStep(stepOf(e));
    setSubmit({ state: 'idle' });
  };

  const send = async () => {
    const e = validateAll(draft);
    if (hasErrors(e)) return showErrors(e);
    setSubmit({ state: 'submitting' });
    try {
      const created = await createTrip(toRequest(draft));
      navigate(`/trips/${created.id}`, { state: { created: true } });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'COST_CENTER_CLOSED') {
        showErrors({ costCenterCode: 'Центр затрат закрыт, выберите другой' });
      } else if (err instanceof ApiError && err.code === 'VALIDATION_ERROR' && hasErrors(fromServer(err.fields))) {
        showErrors(fromServer(err.fields));
      } else {
        setSubmit({ state: 'failed' });
      }
    }
  };

  return (
    <section>
      <h1>Новая заявка</h1>
      <Stepper steps={STEPS.map((s) => s.title)} current={step} onSelect={setStep}>
        {step === 0 && <RouteStep draft={draft} errors={errors} onChange={change} />}
        {step === 1 && <DatesStep draft={draft} errors={errors} onChange={change} />}
        {step === 2 && <ExpensesStep draft={draft} errors={errors} onChange={change} />}
      </Stepper>
      {submit.state === 'failed' && (
        <Banner kind="error" action={<Button onClick={() => void send()}>Повторить</Button>}>Не удалось отправить заявку</Banner>
      )}
      <div className="wizard-actions">
        {step > 0 && <Button onClick={() => setStep(step - 1)} disabled={busy}>Назад</Button>}
        {!last && <Button variant="primary" onClick={next}>Далее</Button>}
        {last && (
          <Button variant="primary" onClick={() => void send()} disabled={busy}>{busy ? 'Отправляем…' : 'Отправить'}</Button>
        )}
      </div>
    </section>
  );
}
