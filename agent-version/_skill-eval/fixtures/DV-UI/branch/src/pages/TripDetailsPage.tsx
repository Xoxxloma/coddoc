import { useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { getTrip, type Trip } from '../api/trips';
import { useLoad } from '../hooks/useLoad';
import { formatDate, formatPeriod, statusLabel } from '../format';
import { Tabs } from '../ui/Tabs';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';

const TABS = [
  { id: 'route', title: 'Маршрут' },
  { id: 'expenses', title: 'Расходы' },
  { id: 'history', title: 'История' },
] as const;
type TabId = (typeof TABS)[number]['id'];
const isTabId = (s: string): s is TabId => TABS.some((t) => t.id === s);
/** Пришли из мастера новой заявки сразу после отправки. */
const justCreated = (s: unknown): boolean => typeof s === 'object' && s !== null && 'created' in s && s.created === true;

export function TripDetailsPage() {
  const { id = '' } = useParams();
  const location = useLocation();
  const [tab, setTab] = useState<TabId>('route');
  const { value, retry } = useLoad(() => getTrip(id), [id]);
  if (value.state === 'loading') return <p className="muted">Загрузка…</p>;
  if (value.state === 'error') {
    return <Banner kind="error" action={<Button onClick={retry}>Повторить</Button>}>{value.message}</Banner>;
  }
  const trip = value.data;
  return (
    <section>
      {justCreated(location.state) && <Banner kind="success">Заявка отправлена</Banner>}
      <h1>{trip.destinationCity}, {formatPeriod(trip.dateFrom, trip.dateTo)}</h1>
      <p className="muted">{statusLabel(trip.status)} · создана {formatDate(trip.createdAt)}</p>
      <Tabs tabs={TABS} active={tab} onSelect={(t) => { if (isTabId(t)) setTab(t); }}>
        {tab === 'route' && <RouteTab trip={trip} />}
        {tab === 'expenses' && <ExpensesTab trip={trip} />}
        {tab === 'history' && <HistoryTab trip={trip} />}
      </Tabs>
    </section>
  );
}

function RouteTab({ trip }: { trip: Trip }) {
  return (
    <dl className="facts">
      <dt>Город назначения</dt><dd>{trip.destinationCity}</dd>
      <dt>Центр затрат</dt><dd>{trip.costCenterCode}</dd>
      <dt>Код проекта</dt><dd>{trip.projectCode}</dd>
      <dt>Цель поездки</dt><dd>{trip.purpose}</dd>
    </dl>
  );
}

function ExpensesTab({ trip }: { trip: Trip }) {
  if (!trip.needsHotel) return <p>Гостиница не нужна</p>;
  return <p>Нужна гостиница{trip.hotelNote ? `: ${trip.hotelNote}` : ''}</p>;
}

function HistoryTab({ trip }: { trip: Trip }) {
  return (
    <ol className="history">
      {trip.history.map((h) => (
        <li key={`${h.at}-${h.status}`}>{formatDate(h.at)} — {statusLabel(h.status)} · {h.by}</li>
      ))}
    </ol>
  );
}
