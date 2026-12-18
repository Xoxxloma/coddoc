import type { ReactNode } from 'react';

export type Tab = { id: string; title: string; disabled?: boolean };

/** Вкладки: заголовки в ряд, под ними — содержимое активной. */
export function Tabs({ tabs, active, onSelect, children }: {
  tabs: readonly Tab[];
  active: string;
  onSelect: (id: string) => void;
  children: ReactNode;
}) {
  return (
    <div className="tabs">
      <div role="tablist" className="tabs-list">
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={t.id === active} disabled={t.disabled}
            className={t.id === active ? 'tab tab-active' : 'tab'} onClick={() => onSelect(t.id)}>
            {t.title}
          </button>
        ))}
      </div>
      <div role="tabpanel" className="tabs-panel">{children}</div>
    </div>
  );
}
