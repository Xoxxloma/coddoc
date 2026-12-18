import { Link, Navigate, Route, Routes } from 'react-router-dom';
import { RequireSession } from './auth/RequireSession';
import { TripsListPage } from './pages/TripsListPage';
import { TripDetailsPage } from './pages/TripDetailsPage';

export function App() {
  return (
    <RequireSession>
      {(session) => (
        <div className="app">
          <header className="app-header">
            <Link to="/trips">Командировки</Link>
            <span className="muted">{session.fullName}</span>
          </header>
          <main>
            <Routes>
              <Route path="/" element={<Navigate to="/trips" replace />} />
              <Route path="/trips" element={<TripsListPage />} />
              <Route path="/trips/:id" element={<TripDetailsPage />} />
              <Route path="*" element={<p>Страница не найдена</p>} />
            </Routes>
          </main>
        </div>
      )}
    </RequireSession>
  );
}
