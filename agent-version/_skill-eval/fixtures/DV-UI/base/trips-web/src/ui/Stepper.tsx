import type { ReactNode } from 'react';

/** Шаги процесса: номер и название в ряд; пройденные отмечены и кликабельны; под ними — содержимое текущего шага. */
export function Stepper({ steps, current, onSelect, children }: {
  steps: readonly string[];
  current: number;
  onSelect: (index: number) => void;
  children: ReactNode;
}) {
  return (
    <div className="stepper">
      <ol className="stepper-steps">
        {steps.map((title, i) => {
          const state = i < current ? 'done' : i === current ? 'current' : 'next';
          return (
            <li key={title} className={`step step-${state}`} aria-current={i === current ? 'step' : undefined}>
              <button type="button" disabled={i >= current} onClick={() => onSelect(i)}>
                <span className="step-index">{i < current ? '✓' : i + 1}</span>
                <span className="step-title">{title}</span>
              </button>
            </li>
          );
        })}
      </ol>
      <div className="stepper-panel">{children}</div>
    </div>
  );
}
