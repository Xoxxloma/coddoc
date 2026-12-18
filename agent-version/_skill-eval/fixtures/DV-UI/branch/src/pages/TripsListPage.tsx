import { useState } from 'react';
import { Link } from 'react-router-dom';
import { listTrips } from '../api/trips';
import { useLoad } from '../hooks/useLoad';
import { formatPeriod, statusLabel } from '../format';
import { Switch } from '../ui/fields';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';

export function TripsListPage() {
  const [onlyActive, setOnlyActive] = useState(true);
  const { value, retry } = useLoad(() => listTrips(onlyActive), [onlyActive]);
  return (
    <section>
      <div className="page-head">
        <h1>Мои командировки</h1>
        <Link className="btn btn-primary" to="/trips/new">Новая заявка</Link>
      </div>
      <Switch label="Только текущие и будущие" checked={onlyActive} onChange={setOnlyActive} />
      {value.state === 'loading' && <p className="muted">Загрузка…</p>}
      {value.state === 'error' && (
        <Banner kind="error" action={<Button onClick={retry}>Повторить</Button>}>Не удалось загрузить заявки</Banner>
      )}
      {value.state === 'ready' && value.data.items.length === 0 && <p className="muted">Заявок нет</p>}
      {value.state === 'ready' && value.data.items.length > 0 && (
        <table className="trips">
          <thead>
            <tr><th>Город</th><th>Даты</th><th>Статус</th></tr>
          </thead>
          <tbody>
            {value.data.items.map((t) => (
              <tr key={t.id}>
                <td><Link to={`/trips/${t.id}`}>{t.destinationCity}</Link></td>
                <td>{formatPeriod(t.dateFrom, t.dateTo)}</td>
                <td>{statusLabel(t.status)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
