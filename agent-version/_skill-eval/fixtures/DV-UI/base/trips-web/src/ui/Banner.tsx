import type { ReactNode } from 'react';

/** Плашка над содержимым: успех, ошибка или сведения; action — кнопка справа. */
export function Banner({ kind, children, action }: { kind: 'info' | 'success' | 'error'; children: ReactNode; action?: ReactNode }) {
  return (
    <div className={`banner banner-${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      <span>{children}</span>
      {action}
    </div>
  );
}
