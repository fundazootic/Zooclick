import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import { Monitor, PartyPopper, Pause, Trophy } from 'lucide-react';
import { JungleBackground } from '@/components/brand/JungleBackground';
import { ZooClickLogo, InstitutionLogo } from '@/components/brand/Logo';
import { ConnectionBanner, SyncDot } from '@/components/game/ConnectionBanner';
import { CountdownNumber } from '@/components/game/Overlays';
import { RatingButtons } from '@/components/game/RatingButtons';
import { TimerBar } from '@/components/game/TimerBar';
import { Spinner } from '@/components/ui/Spinner';
import { Button } from '@/components/ui/Button';
import { UpdateBanner } from '@/components/ui/UpdateBanner';
import { useToast } from '@/components/ui/Toast';
import { useCountdown } from '@/hooks/useCountdown';
import { useOnline } from '@/hooks/useOnline';
import { usePublicState } from '@/hooks/usePublicState';
import { serverNow, useServerClock } from '@/hooks/useServerClock';
import { normalizeEventCode } from '@/lib/codes';
import { startPoller } from '@/lib/poller';
import { messageFor, toAppError } from '@/lib/errors';
import { ratingFor } from '@/lib/ratings';
import { play, setSoundEnabled, unlockAudio } from '@/lib/sound';
import { sessionStore, voterApi } from '@/services/voterApi';
import { publicApi } from '@/services/publicApi';
import type { PublicState, VoterState } from '@/types/domain';
import { JoinForm } from './JoinForm';

const LOBBY_MESSAGES = [
  '¡Estás dentro de la aventura!',
  '¡Prepara tu ojo creativo!',
  'Estamos esperando a los demás exploradores.',
  '¡El concurso está por comenzar!',
];
const WAIT_MESSAGES = ['¡Excelente!', '¡Gracias por participar!', '¡Sigamos explorando!', 'Preparando la siguiente fotografía.', '¡Más creatividad en camino!'];

function useRotating(list: string[], ms = 3500) {
  const [i, setI] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setI((x) => (x + 1) % list.length), ms);
    return () => window.clearInterval(id);
  }, [list, ms]);
  return list[i]!;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export default function VotePage() {
  const params = useParams();
  const eventCode = normalizeEventCode(params.eventCode ?? '');
  const [token, setToken] = useState<string | null>(() => sessionStore.get(eventCode));
  const [joinNotice, setJoinNotice] = useState<string | null>(null);
  const [simOffline, setSimOffline] = useState(false);
  useServerClock();
  const online = useOnline();
  const { state, notFound, sync } = usePublicState(eventCode, { simulateOffline: simOffline });
  const handleInvalidSession = useCallback(() => {
    sessionStore.clear(eventCode);
    setJoinNotice('Tu sesión terminó o fue transferida a otro dispositivo. Ingresa un código válido.');
    setToken(null);
  }, [eventCode]);

  if (notFound) {
    return (
      <JungleBackground>
        <div className="flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
          <ZooClickLogo />
          <p className="card p-6 text-lg font-bold">{messageFor('EVENT_NOT_FOUND')}</p>
        </div>
      </JungleBackground>
    );
  }

  if (!token) {
    return (
      <JungleBackground>
        <JoinForm
          eventCode={eventCode}
          eventName={state?.name}
          isDemo={state?.is_demo ?? false}
          notice={joinNotice}
          onJoined={(t) => {
            unlockAudio();
            setJoinNotice(null);
            setToken(t);
          }}
        />
      </JungleBackground>
    );
  }

  return (
    <JungleBackground animals={false}>
      <ConnectionBanner sync={sync} online={online && !simOffline} />
      <UpdateBanner compact />
      {!state ? (
        <div className="flex min-h-dvh items-center justify-center">
          <ConnectingNotice />
        </div>
      ) : (
        <VoterStage
          state={state}
          token={token}
          sync={sync}
          simOffline={simOffline}
          setSimOffline={setSimOffline}
          onInvalidSession={handleInvalidSession}
        />
      )}
    </JungleBackground>
  );
}

/** Si la conexión tarda, explica qué hacer en lugar de dejar el indicador girando sin fin. */
function ConnectingNotice() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setSlow(true), 10_000);
    return () => window.clearTimeout(id);
  }, []);
  return (
    <div className="flex flex-col items-center gap-4 p-6 text-center">
      <Spinner label="Conectando con el concurso…" />
      {slow && (
        <div className="card max-w-sm space-y-3 p-5" role="status">
          <p className="font-bold text-jungle-900">La conexión está tardando más de lo normal.</p>
          <p className="text-sm text-jungle-800/80">Seguimos intentando. Si no avanza, revisa tu internet o recarga la página: tu ingreso se conserva.</p>
          <Button type="button" className="w-full" onClick={() => window.location.reload()}>
            Recargar
          </Button>
        </div>
      )}
    </div>
  );
}

/** En lugar de la foto: indica mirar la pantalla gigante y muestra el código de la foto en juego. */
function LookAtScreen({ code }: { code: string | null }) {
  return (
    <div className="card flex flex-col items-center gap-2 p-5 text-center" role="note" aria-label={`Mira la pantalla gigante: ${code ?? ''}`}>
      <Monitor className="size-12 text-tropical-500" aria-hidden />
      <p className="font-display text-xl font-bold text-jungle-900">¡Mira la pantalla gigante!</p>
      {code && <p className="font-display text-4xl font-bold tracking-wider text-jungle-900">{code}</p>}
    </div>
  );
}

interface StageProps {
  state: PublicState;
  token: string;
  sync: ReturnType<typeof usePublicState>['sync'];
  simOffline: boolean;
  setSimOffline: (v: boolean) => void;
  onInvalidSession: () => void;
}

function VoterStage({ state, token, sync, simOffline, setSimOffline, onInvalidSession }: StageProps) {
  const toast = useToast();
  const [voter, setVoter] = useState<VoterState | null>(null);
  const [confirmed, setConfirmed] = useState<{ roundId: string; score: number } | null>(null);
  const [pending, setPending] = useState<number | null>(null);
  const [voteError, setVoteError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const inFlight = useRef(false);
  const desired = useRef<{ roundId: string; score: number } | null>(null);
  const simRef = useRef(simOffline);
  simRef.current = simOffline;

  useEffect(() => setSoundEnabled(state.settings.sounds_enabled), [state.settings.sounds_enabled]);

  // Estado personal: al cambiar de ronda/estado y cada 10 s (latido de conexión).
  const loadVoter = useCallback(async () => {
    if (simRef.current) return;
    try {
      const v = await voterApi.state(token);
      if (!v.ok) {
        if (v.error === 'INVALID_SESSION') onInvalidSession();
        return;
      }
      setVoter(v);
      if (v.round_id && v.my_score) setConfirmed({ roundId: v.round_id, score: v.my_score });
    } catch {
      /* sin red: se reintenta */
    }
  }, [token, onInvalidSession]);

  useEffect(() => {
    void loadVoter();
  }, [loadVoter, state.round_id, state.status]);
  useEffect(() => {
    // Latido sin solaparse y con desfase aleatorio: 60 celulares no consultan en el mismo instante.
    const poller = startPoller(loadVoter, { intervalMs: 10_000, jitter: 0.2, immediate: false });
    return () => poller.stop();
  }, [loadVoter]);

  // Al recuperar la conexión, verificar el estado del voto con el servidor.
  const prevSync = useRef(sync);
  useEffect(() => {
    if (prevSync.current === 'offline' && sync !== 'offline') {
      setVerifying(true);
      void loadVoter().finally(() => setVerifying(false));
    }
    prevSync.current = sync;
  }, [sync, loadVoter]);

  // Respaldo: si la fase venció y nadie la avanzó, pedir al servidor que la procese.
  const remaining = useCountdown(state.phase_ends_at, state.paused_remaining_ms);
  useEffect(() => {
    if (remaining !== 0 || !['COUNTDOWN', 'VOTING', 'TRANSITION'].includes(state.status)) return;
    const id = window.setTimeout(() => void publicApi.tick(state.event_code).catch(() => undefined), 1500 + Math.random() * 1500);
    return () => window.clearTimeout(id);
  }, [remaining, state.status, state.event_code]);

  const roundId = state.round_id;
  const votingOpen = state.status === 'VOTING' && remaining !== null && remaining > 0;
  const blocked = voter?.round_id === roundId ? voter?.block_reason : null;
  const myScore = confirmed && confirmed.roundId === roundId ? confirmed.score : null;

  useEffect(() => {
    setVoteError(null);
    setPending(null);
    desired.current = null;
  }, [roundId]);

  /** Envía votos en serie: solo la última selección viaja, con reintentos idempotentes. */
  const flush = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      while (desired.current) {
        const job = desired.current;
        desired.current = null;
        const key = crypto.randomUUID();
        setPending(job.score);
        let done = false;
        for (let attempt = 0; attempt < 4 && !done; attempt++) {
          try {
            if (simRef.current) throw new Error('Failed to fetch (simulado)');
            const res = await voterApi.vote(token, job.roundId, job.score, key);
            done = true;
            if (res.ok) {
              setConfirmed({ roundId: res.round_id, score: res.score });
              setVoteError(null);
              play('vote');
              if (!desired.current) toast('¡Tu voto ha sido registrado!', 'success');
            } else if (res.error === 'INVALID_SESSION') {
              onInvalidSession();
            } else {
              setVoteError(messageFor(res.error));
            }
          } catch (err) {
            const e = toAppError(err);
            if (e.code !== 'NETWORK') {
              setVoteError(e.message);
              done = true;
            } else {
              setVoteError('Verificando el estado de tu voto…');
              await sleep(600 * 2 ** attempt);
            }
          }
        }
        if (!done) setVoteError('No pudimos confirmar tu voto. Revisa tu conexión e inténtalo de nuevo.');
      }
    } finally {
      setPending(null);
      inFlight.current = false;
    }
  }, [token, toast, onInvalidSession]);

  const onSelect = (score: number) => {
    if (!roundId || !votingOpen || blocked) return;
    unlockAudio();
    desired.current = { roundId, score };
    void flush();
  };

  const waitMsg = useRotating(WAIT_MESSAGES);
  const lobbyMsg = useRotating(LOBBY_MESSAGES);

  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col px-4 pb-6 pt-4">
      <header className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <InstitutionLogo path={state.logo_path} className="h-9" />
          <ZooClickLogo size="sm" />
        </div>
        <div className="flex flex-col items-end gap-1 text-right">
          <SyncDot sync={simOffline ? 'offline' : sync} />
          {voter && <span className="max-w-40 truncate text-xs opacity-80">{voter.family_label}</span>}
        </div>
      </header>

      {state.is_demo && (
        <label className="mb-3 flex items-center justify-center gap-2 rounded-2xl bg-tropical-400/20 px-3 py-2 text-xs font-bold">
          <input type="checkbox" checked={simOffline} onChange={(e) => setSimOffline(e.target.checked)} />
          MODO DEMO · Simular pérdida de conexión
        </label>
      )}

      <AnimatePresence mode="wait">
        <motion.section
          key={`${state.status}-${roundId ?? ''}`}
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -16 }}
          transition={{ duration: 0.3 }}
          className="flex flex-1 flex-col"
        >
          {state.status === 'DRAFT' && <Message emoji="🌿" title="¡Estás dentro de la aventura!" text="La sala de espera aún no ha abierto. Mantén esta página abierta." />}

          {state.status === 'LOBBY' && (
            <div className="flex flex-1 flex-col items-center justify-center gap-5 text-center">
              <motion.div className="text-7xl" animate={{ rotate: [0, -10, 10, 0] }} transition={{ repeat: Infinity, duration: 2.5 }}>
                🦁
              </motion.div>
              <h1 className="text-4xl font-bold text-tropical-300">{lobbyMsg}</h1>
              <div className="card space-y-2 p-5 text-left">
                <p className="font-display text-xl font-bold">¿Cómo se juega?</p>
                <ol className="list-decimal space-y-1 pl-5 font-semibold">
                  <li>Mira la fotografía en la pantalla gigante y en tu celular.</li>
                  <li>Toca una carita del 1 al 5 según qué tan creativa te parezca.</li>
                  <li>Puedes cambiar tu voto mientras el tiempo no termine.</li>
                  <li>¡Las fotos son anónimas! Vota con honestidad.</li>
                </ol>
              </div>
              <p className="opacity-80">Estamos esperando a los demás exploradores…</p>
            </div>
          )}

          {state.status === 'COUNTDOWN' && (
            <div className="flex flex-1 items-center justify-center">
              <CountdownNumber
                remainingMs={remaining}
                label={state.round_kind === 'tiebreak' || state.extra.tiebreak_running ? '¡Ronda de desempate!' : '¡El concurso está por comenzar!'}
              />
            </div>
          )}

          {(state.status === 'VOTING' || state.status === 'PAUSED' || state.status === 'ROUND_CLOSED' || state.status === 'TRANSITION') && roundId && (
            <div className="flex flex-1 flex-col gap-3">
              <div className="flex items-center justify-between">
                <span className="chip bg-tropical-400 text-jungle-950">
                  {state.round_kind === 'tiebreak' ? 'DESEMPATE · ' : ''}FOTOGRAFÍA {state.round_number} DE {state.total_rounds}
                </span>
                <span className="font-display text-sm font-bold opacity-90">{state.photo_public_code}</span>
              </div>
              {/* La foto se ve solo en la pantalla gigante: los celulares no la descargan (con 60 personas,
                  cada foto eran ~15 MB por la misma conexión a internet del lugar). */}
              <LookAtScreen code={state.photo_public_code} />
              {state.status === 'VOTING' && <TimerBar remaining={remaining} total={state.settings.vote_seconds} />}

              {state.status === 'PAUSED' && <Message emoji="⏸️" icon={<Pause />} title="Concurso en pausa" text="Espera un momento, enseguida continuamos." compact />}

              {blocked ? (
                <div className="card p-5 text-center">
                  <p className="text-4xl">🦥</p>
                  <p className="font-display text-xl font-bold">
                    {blocked === 'not_eligible' ? 'Tu familia no está en la lista confirmada de votantes.' : 'Descansa esta ronda. ¡Pronto podrás seguir votando!'}
                  </p>
                </div>
              ) : (
                <>
                  <p className="text-center font-display text-2xl font-bold">¿Qué tan creativa te parece?</p>
                  <RatingButtons selected={myScore} pending={pending} disabled={!votingOpen || simOffline} onSelect={onSelect} />
                  <div aria-live="polite" className="min-h-14 text-center">
                    {verifying ? (
                      <p className="font-bold text-tropical-300">Verificando el estado de tu voto…</p>
                    ) : voteError ? (
                      <p className="font-bold text-mango-400">{voteError}</p>
                    ) : myScore ? (
                      <motion.p initial={{ scale: 0.8 }} animate={{ scale: 1 }} className="font-display text-xl font-bold text-emerald-400">
                        ¡Tu voto ha sido registrado! {ratingFor(myScore)?.emoji} ({myScore})
                        {votingOpen && <span className="block text-sm font-semibold text-cream-100/80">Puedes cambiarlo mientras haya tiempo.</span>}
                      </motion.p>
                    ) : votingOpen ? (
                      <p className="opacity-80">Toca una opción para votar.</p>
                    ) : null}
                    {(state.status === 'ROUND_CLOSED' || state.status === 'TRANSITION') && (
                      <p className="mt-1 font-display text-xl font-bold text-tropical-300">{waitMsg}</p>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {state.status === 'TIEBREAK' && <Message emoji="⚖️" title="¡Tenemos un empate!" text="Prepárate para una ronda especial de desempate." />}
          {(state.status === 'CALCULATING' || state.status === 'RESULTS_READY') && (
            <Message emoji="🔍" title="¡Estamos descubriendo a los grandes ganadores!" text="Mira la pantalla gigante. ¡Gracias por participar!" />
          )}
          {(state.status === 'AWARDS' || state.status === 'FINISHED') && <AwardsMobile state={state} />}
        </motion.section>
      </AnimatePresence>
    </main>
  );
}

function Message({ emoji, title, text, icon, compact }: { emoji: string; title: string; text: string; icon?: React.ReactNode; compact?: boolean }) {
  return (
    <div className={`flex flex-col items-center justify-center gap-3 text-center ${compact ? 'py-3' : 'flex-1'}`}>
      <motion.div className="text-7xl" animate={{ y: [0, -10, 0] }} transition={{ repeat: Infinity, duration: 2 }} aria-hidden>
        {icon ? <span className="inline-flex size-16 items-center justify-center rounded-full bg-tropical-400 text-jungle-950">{icon}</span> : emoji}
      </motion.div>
      <h1 className="text-3xl font-bold text-tropical-300">{title}</h1>
      <p className="max-w-sm text-lg font-semibold opacity-90">{text}</p>
    </div>
  );
}

/** Oculta el primer lugar en el celular durante la cuenta regresiva dramática del proyector. */
function useVisibleAwards(state: PublicState) {
  const [, force] = useState(0);
  const started = state.phase_started_at ? new Date(state.phase_started_at).getTime() : 0;
  const hideGold = state.awards_step === 4 && serverNow() - started < 5000;
  useEffect(() => {
    if (!hideGold) return;
    const id = window.setTimeout(() => force((x) => x + 1), Math.max(0, 5000 - (serverNow() - started)) + 50);
    return () => window.clearTimeout(id);
  }, [hideGold, started]);
  return hideGold ? state.awards.filter((a) => a.place !== 1) : state.awards;
}

function AwardsMobile({ state }: { state: PublicState }) {
  const medal = { 1: '🥇', 2: '🥈', 3: '🥉', 4: '🏅' } as const;
  const awards = useVisibleAwards(state);
  return (
    <div className="flex flex-1 flex-col items-center gap-4 text-center">
      <Trophy className="size-14 text-tropical-400" aria-hidden />
      <h1 className="text-3xl font-bold text-tropical-300">{state.status === 'FINISHED' ? '¡Felicitaciones a nuestros exploradores!' : '¡Premiación en curso!'}</h1>
      {awards.length === 0 && <p className="text-lg font-semibold">Mira la pantalla gigante… ¡el suspenso está en el aire!</p>}
      <div className="w-full space-y-3">
        {[...awards]
          .sort((a, b) => a.place - b.place)
          .map((a) => (
            <motion.div key={a.place} initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="card flex items-center gap-3 p-3 text-left">
              <span className="text-5xl">{medal[a.place]}</span>
              <div>
                <p className="font-display text-lg font-bold">{a.place}.º lugar · {a.public_code}</p>
                {a.name && <p className="font-semibold">{a.name}</p>}
                <p className="text-sm">{a.average_display} / 5 · {a.valid_votes} votos</p>
              </div>
            </motion.div>
          ))}
      </div>
      {state.status === 'FINISHED' && (
        <div className="space-y-1">
          <p className="flex items-center justify-center gap-2 font-semibold">
            <PartyPopper className="size-5" /> Gracias por capturar la creatividad.
          </p>
          <p className="font-display text-xl font-bold text-tropical-300">¡Nuestro Trabajo es Pasión por la Vida!</p>
        </div>
      )}
    </div>
  );
}
