import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Archive, ArchiveRestore, Copy, FlaskConical, Plus, Presentation } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Spinner } from '@/components/ui/Spinner';
import { useToast } from '@/components/ui/Toast';
import { useAuth } from '@/hooks/useAuth';
import { toAppError } from '@/lib/errors';
import { adminApi } from '@/services/adminApi';
import { seedDemoEvent } from '@/services/demoService';
import { STATUS_LABELS, type EventRow } from '@/types/domain';

export default function AdminHome() {
  const { role } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [events, setEvents] = useState<EventRow[] | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [demoOpen, setDemoOpen] = useState(false);
  const [dupSource, setDupSource] = useState<EventRow | null>(null);

  const load = useCallback(async () => {
    try {
      setEvents(await adminApi.listEvents());
    } catch (e) {
      toast(toAppError(e).message, 'error');
    }
  }, [toast]);
  useEffect(() => void load(), [load]);

  if (!events) return <Spinner className="py-20" />;
  const visible = events.filter((e) => (showArchived ? e.archived_at : !e.archived_at));
  const active = events.find((e) => !e.archived_at && !e.is_demo && !['DRAFT', 'FINISHED'].includes(e.status));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-4xl font-bold text-jungle-900">Eventos</h1>
          <p className="text-jungle-800/80">
            {events.filter((e) => !e.archived_at).length} eventos · {active ? `Evento activo: ${active.name}` : 'Ningún concurso real en curso'}
          </p>
        </div>
        {role === 'admin' && (
          <div className="flex flex-wrap gap-2">
            <Button variant="gold" icon={<FlaskConical className="size-5" />} onClick={() => setDemoOpen(true)}>
              Crear demostración
            </Button>
            <Button icon={<Plus className="size-5" />} onClick={() => setCreateOpen(true)}>
              Nuevo evento
            </Button>
          </div>
        )}
      </div>
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Ver archivados
      </label>

      {visible.length === 0 ? (
        <div className="card p-10 text-center">
          <p className="text-5xl">🌿</p>
          <p className="mt-2 text-lg font-semibold">No hay eventos {showArchived ? 'archivados' : 'todavía'}.</p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {visible.map((ev) => (
            <div key={ev.id} className="card flex flex-col gap-3 p-5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-xl font-bold">{ev.name}</h2>
                  <p className="text-sm text-jungle-800/70">
                    Código <span className="font-mono font-bold">{ev.code}</span>
                    {ev.event_date ? ` · ${new Date(ev.event_date + 'T12:00:00').toLocaleDateString('es-CO')}` : ''}
                  </p>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <span className="chip bg-jungle-900 text-cream-50">{STATUS_LABELS[ev.status]}</span>
                  {ev.is_demo && <span className="chip bg-tropical-400 text-jungle-950">DEMO / ENSAYO</span>}
                </div>
              </div>
              {ev.description && <p className="line-clamp-2 text-sm">{ev.description}</p>}
              <div className="mt-auto flex flex-wrap gap-2">
                <Button size="sm" onClick={() => navigate(`/admin/events/${ev.id}`)}>
                  Abrir
                </Button>
                <Link to={`/screen/${ev.code}`} target="_blank" className="inline-flex items-center gap-1 rounded-xl bg-cream-200 px-3 py-1.5 text-sm font-semibold">
                  <Presentation className="size-4" /> Proyector
                </Link>
                {role === 'admin' && (
                  <>
                    <Button size="sm" variant="secondary" icon={<Copy className="size-4" />} onClick={() => setDupSource(ev)}>
                      Duplicar
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={ev.archived_at ? <ArchiveRestore className="size-4" /> : <Archive className="size-4" />}
                      onClick={async () => {
                        try {
                          await adminApi.archiveEvent(ev.id, !ev.archived_at);
                          await load();
                        } catch (e) {
                          toast(toAppError(e).message, 'error');
                        }
                      }}
                    >
                      {ev.archived_at ? 'Restaurar' : 'Archivar'}
                    </Button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <CreateEventModal open={createOpen} onClose={() => setCreateOpen(false)} onCreated={(id) => navigate(`/admin/events/${id}`)} />
      <DemoModal open={demoOpen} onClose={() => setDemoOpen(false)} onCreated={(id) => navigate(`/admin/events/${id}`)} />
      <DuplicateModal source={dupSource} onClose={() => setDupSource(null)} onCreated={(id) => navigate(`/admin/events/${id}`)} />
    </div>
  );
}

function CreateEventModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal open={open} title="Nuevo evento" onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            const id = await adminApi.createEvent(name, description, date || null, false);
            toast('Evento creado', 'success');
            onCreated(id);
          } catch (err) {
            toast(toAppError(err).message, 'error');
          } finally {
            setBusy(false);
          }
        }}
      >
        <label className="block">
          <span className="label">Nombre del evento</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} minLength={3} maxLength={120} required />
        </label>
        <label className="block">
          <span className="label">Descripción</span>
          <textarea className="input" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={1000} />
        </label>
        <label className="block">
          <span className="label">Fecha</span>
          <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <div className="flex justify-end">
          <Button type="submit" loading={busy}>
            Crear evento
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function DuplicateModal({ source, onClose, onCreated }: { source: EventRow | null; onClose: () => void; onCreated: (id: string) => void }) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [asDemo, setAsDemo] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (source) setName(`${source.name} (copia)`);
  }, [source]);
  return (
    <Modal open={!!source} title="Duplicar configuración" onClose={onClose}>
      <div className="space-y-4">
        <p>Se copian el nombre, la descripción, el logotipo y todas las reglas y tiempos. No se copian participantes, fotos ni votos.</p>
        <label className="block">
          <span className="label">Nombre del nuevo evento</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="flex items-center gap-2 font-semibold">
          <input type="checkbox" checked={asDemo} onChange={(e) => setAsDemo(e.target.checked)} />
          Crear como modo de ensayo (independiente de resultados reales)
        </label>
        <div className="flex justify-end">
          <Button
            loading={busy}
            onClick={async () => {
              if (!source) return;
              setBusy(true);
              try {
                const id = await adminApi.duplicateEvent(source.id, name, asDemo);
                onCreated(id);
              } catch (e) {
                toast(toAppError(e).message, 'error');
              } finally {
                setBusy(false);
              }
            }}
          >
            Duplicar
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function DemoModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const toast = useToast();
  const [count, setCount] = useState(12);
  const [progress, setProgress] = useState<string | null>(null);
  const run = async () => {
    try {
      setProgress('Creando evento de demostración…');
      const id = await adminApi.createEvent(`Demostración ZooClick ${new Date().toLocaleDateString('es-CO')}`, 'Evento ficticio para probar todas las funciones.', null, true);
      await adminApi.updateSettings(id, { vote_seconds: 15, transition_seconds: 3, countdown_seconds: 5, music_enabled: true });
      await seedDemoEvent(id, count, setProgress);
      toast('¡Demostración lista!', 'success');
      onCreated(id);
    } catch (e) {
      toast(toAppError(e).message, 'error');
    } finally {
      setProgress(null);
    }
  };
  return (
    <Modal open={open} title="Crear demostración" onClose={() => !progress && onClose()}>
      {progress ? (
        <Spinner label={progress} className="py-6 text-jungle-900" />
      ) : (
        <div className="space-y-4">
          <p>
            Crea un evento <strong>DEMO</strong> totalmente independiente de los eventos reales, con participantes, familias y fotografías ficticias
            (ilustraciones originales). Podrá simular votos, empates, pérdida de conexión y la premiación.
          </p>
          <label className="block">
            <span className="label">Cantidad de participantes ficticios</span>
            <input className="input" type="number" min={4} max={80} value={count} onChange={(e) => setCount(Number(e.target.value))} />
          </label>
          <div className="flex justify-end">
            <Button variant="gold" onClick={() => void run()}>
              Crear demostración
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
