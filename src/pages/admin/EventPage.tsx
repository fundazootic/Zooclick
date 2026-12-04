import { useCallback, useEffect, useState } from 'react';
import { NavLink, Outlet, useParams, Link } from 'react-router';
import { ArrowLeft, ExternalLink } from 'lucide-react';
import { Spinner } from '@/components/ui/Spinner';
import { useToast } from '@/components/ui/Toast';
import { useAuth } from '@/hooks/useAuth';
import { toAppError } from '@/lib/errors';
import { screenUrl, voteUrl } from '@/lib/env';
import { adminApi } from '@/services/adminApi';
import { STATUS_LABELS, type EventRow, type EventSettingsRow } from '@/types/domain';
import { EventContext } from './EventContext';

const TABS = [
  { to: '', label: 'Resumen', end: true },
  { to: 'control', label: 'Centro de control' },
  { to: 'participants', label: 'Participantes', adminOnly: true },
  { to: 'photos', label: 'Fotografías' },
  { to: 'codes', label: 'Códigos de acceso', adminOnly: true },
  { to: 'settings', label: 'Configuración' },
  { to: 'results', label: 'Resultados y reportes', adminOnly: true },
];

export default function EventPage() {
  const { eventId = '' } = useParams();
  const { role } = useAuth();
  const toast = useToast();
  const [event, setEvent] = useState<EventRow | null>(null);
  const [settings, setSettings] = useState<EventSettingsRow | null>(null);

  const reload = useCallback(async () => {
    try {
      const [e, s] = await Promise.all([adminApi.getEvent(eventId), adminApi.getSettings(eventId)]);
      setEvent(e);
      setSettings(s);
    } catch (err) {
      toast(toAppError(err).message, 'error');
    }
  }, [eventId, toast]);
  useEffect(() => void reload(), [reload]);

  if (!event || !settings) return <Spinner className="py-20" />;
  const isAdmin = role === 'admin';

  return (
    <EventContext.Provider value={{ event, settings, reload, isAdmin }}>
      <div className="space-y-5">
        <div className="no-print flex flex-wrap items-start justify-between gap-3">
          <div>
            <Link to="/admin" className="mb-1 inline-flex items-center gap-1 text-sm font-semibold text-jungle-700">
              <ArrowLeft className="size-4" /> Eventos
            </Link>
            <h1 className="text-3xl font-bold text-jungle-900">{event.name}</h1>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
              <span className="chip bg-jungle-900 text-cream-50">{STATUS_LABELS[event.status]}</span>
              {event.is_demo && <span className="chip bg-tropical-400 text-jungle-950">DEMO / ENSAYO</span>}
              <span>
                Código del evento: <strong className="font-mono">{event.code}</strong>
              </span>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 text-sm">
            <a className="inline-flex items-center gap-1 rounded-xl bg-jungle-900 px-3 py-2 font-semibold text-cream-50" href={screenUrl(event.code)} target="_blank" rel="noreferrer">
              <ExternalLink className="size-4" /> Abrir proyector
            </a>
            <a className="inline-flex items-center gap-1 rounded-xl bg-cream-200 px-3 py-2 font-semibold" href={voteUrl(event.code)} target="_blank" rel="noreferrer">
              <ExternalLink className="size-4" /> Página de votación
            </a>
          </div>
        </div>
        <nav className="no-print flex gap-1 overflow-x-auto rounded-2xl bg-white p-1 shadow-soft" aria-label="Secciones del evento">
          {TABS.filter((t) => !t.adminOnly || isAdmin).map((t) => (
            <NavLink
              key={t.to}
              to={t.to}
              end={t.end}
              className={({ isActive }) =>
                `whitespace-nowrap rounded-xl px-4 py-2 text-sm font-bold transition ${isActive ? 'bg-emerald-500 text-jungle-950' : 'hover:bg-cream-100'}`
              }
            >
              {t.label}
            </NavLink>
          ))}
        </nav>
        <Outlet />
      </div>
    </EventContext.Provider>
  );
}
