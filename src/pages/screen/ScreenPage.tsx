import { useEffect, useRef, useState } from "react";
import { useParams } from "react-router";
import { AnimatePresence, motion } from "motion/react";
import { Maximize, Volume2, VolumeX } from "lucide-react";
import { JungleBackground } from "@/components/brand/JungleBackground";
import { InstitutionLogo, ZooClickLogo } from "@/components/brand/Logo";
import { SyncDot } from "@/components/game/ConnectionBanner";
import { CountdownNumber, ShutterTransition } from "@/components/game/Overlays";
import { PhotoFrame } from "@/components/game/PhotoFrame";
import { QrCode } from "@/components/game/QrCode";
import { TimerBar } from "@/components/game/TimerBar";
import { Spinner } from "@/components/ui/Spinner";
import { useCountdown } from "@/hooks/useCountdown";
import { usePublicState } from "@/hooks/usePublicState";
import { useRoundProgress } from "@/hooks/useRoundProgress";
import { useServerClock } from "@/hooks/useServerClock";
import { usePreload } from "@/hooks/useSignedUrl";
import { normalizeEventCode } from "@/lib/codes";
import { voteUrl } from "@/lib/env";
import { RATINGS } from "@/lib/ratings";
import {
  play,
  setSoundEnabled,
  startMusic,
  stopMusic,
  unlockAudio,
} from "@/lib/sound";
import { voterApi, type JoinOptions } from "@/services/voterApi";
import type { PublicState, RoundProgress } from "@/types/domain";
import { AwardsScene, DiscoveringScene, Roulette } from "./Awards";
import { Stage } from "./Stage";

export default function ScreenPage() {
  const eventCode = normalizeEventCode(useParams().eventCode ?? "");
  useServerClock();
  const { state, notFound, sync } = usePublicState(eventCode, {
    driveTicks: true,
  });
  const progress = useRoundProgress(
    eventCode,
    state?.status === "VOTING" || state?.status === "LOBBY",
    1200,
  );
  const [audioOn, setAudioOn] = useState(false);
  const [showControls, setShowControls] = useState(true);

  useEffect(() => {
    let t = window.setTimeout(() => setShowControls(false), 4000);
    const onMove = () => {
      setShowControls(true);
      window.clearTimeout(t);
      t = window.setTimeout(() => setShowControls(false), 3000);
    };
    window.addEventListener("mousemove", onMove);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.clearTimeout(t);
    };
  }, []);

  const soundOK = audioOn && (state?.settings.sounds_enabled ?? false);
  useEffect(() => setSoundEnabled(soundOK), [soundOK]);
  useEffect(() => {
    if (soundOK && state?.settings.music_enabled && state.status === "LOBBY")
      startMusic();
    else stopMusic();
    return () => stopMusic();
  }, [soundOK, state?.settings.music_enabled, state?.status]);

  const enableAudio = () => {
    unlockAudio();
    setAudioOn(true);
  };
  const fullscreen = () => {
    enableAudio();
    void document.documentElement.requestFullscreen?.().catch(() => undefined);
  };

  return (
    <Stage>
      <JungleBackground
        dense
        animals={state?.status === "LOBBY" || state?.status === "DRAFT"}
      >
        <div className="relative h-[1080px] w-[1920px] text-cream-50">
          {notFound ? (
            <Centered>
              <InstitutionLogo className="mb-10 h-32" />
              <ZooClickLogo size="xl" slogan />
              <p className="mt-8 text-4xl">
                Evento no encontrado. Verifique el código: {eventCode}
              </p>
            </Centered>
          ) : !state ? (
            <Centered>
              <Spinner label="Conectando con el concurso…" />
            </Centered>
          ) : (
            <Scene state={state} progress={progress} sound={soundOK} />
          )}

          {/* Controles discretos (no administrativos) */}
          <div
            className={`no-print absolute bottom-4 right-4 flex items-center gap-3 transition-opacity ${showControls ? "opacity-100" : "opacity-0"}`}
          >
            <SyncDot sync={sync} />
            <button
              onClick={() => (audioOn ? setAudioOn(false) : enableAudio())}
              className="rounded-full bg-black/30 p-3"
              aria-label={audioOn ? "Silenciar" : "Activar sonido"}
            >
              {audioOn ? <Volume2 /> : <VolumeX />}
            </button>
            <button
              onClick={fullscreen}
              className="rounded-full bg-black/30 p-3"
              aria-label="Pantalla completa"
            >
              <Maximize />
            </button>
          </div>
          {!audioOn && state && (
            <button
              onClick={fullscreen}
              className="absolute left-1/2 top-6 -translate-x-1/2 rounded-full bg-black/40 px-6 py-2 text-lg font-bold backdrop-blur"
            >
              🔊 Clic aquí para activar sonido y pantalla completa
            </button>
          )}
        </div>
      </JungleBackground>
    </Stage>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center text-center">
      {children}
    </div>
  );
}

/** Dominio sin protocolo, para que el público lo escriba a mano. */
function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function Header({
  state,
  compact = false,
}: {
  state: PublicState;
  compact?: boolean;
}) {
  return (
    <div
      className={`absolute inset-x-0 top-0 flex items-center justify-between px-12 ${compact ? "pt-6" : "pt-10"}`}
    >
      <div className="flex items-center gap-6">
        <InstitutionLogo
          path={state.logo_path}
          className={compact ? "h-16" : "h-24"}
        />
        <ZooClickLogo size={compact ? "sm" : "md"} />
      </div>
      <div className="text-right">
        <p
          className={`font-display font-bold ${compact ? "text-2xl" : "text-3xl"}`}
        >
          {state.name}
        </p>
        <p
          className={`font-display font-bold text-tropical-300 ${compact ? "text-xl" : "text-2xl"}`}
        >
          Código: {state.event_code}
        </p>
        {state.is_demo && (
          <span className="chip bg-tropical-400 text-jungle-950">
            MODO DEMOSTRACIÓN
          </span>
        )}
      </div>
    </div>
  );
}

function Scene({
  state,
  progress,
  sound,
}: {
  state: PublicState;
  progress: RoundProgress | null;
  sound: boolean;
}) {
  const remaining = useCountdown(
    state.phase_ends_at,
    state.paused_remaining_ms,
    100,
  );
  usePreload(state.next_photo_hd_path);
  const url = voteUrl(state.event_code);

  // Transición: efecto de obturador al cerrar la ronda.
  const prevStatus = useRef(state.status);
  const [shutter, setShutter] = useState(false);
  useEffect(() => {
    if (state.status === "TRANSITION" && prevStatus.current !== "TRANSITION") {
      setShutter(true);
      const id = window.setTimeout(() => setShutter(false), 1400);
      prevStatus.current = state.status;
      return () => window.clearTimeout(id);
    }
    if (state.status === "VOTING" && prevStatus.current !== "VOTING" && sound)
      play("whoosh");
    prevStatus.current = state.status;
    return undefined;
  }, [state.status, sound]);

  const s =
    state.status === "PAUSED" ? (state.paused_from ?? "PAUSED") : state.status;
  // El logotipo institucional ya aparece en la sala de espera y junto a cada foto; en las demás escenas va en una esquina.
  const cornerLogo = ![
    "DRAFT",
    "LOBBY",
    "COUNTDOWN",
    "TIEBREAK",
    "VOTING",
    "ROUND_CLOSED",
    "TRANSITION",
  ].includes(s);

  return (
    <>
      {cornerLogo && (
        <InstitutionLogo
          path={state.logo_path}
          className="absolute left-10 top-8 z-10 h-20 opacity-90"
        />
      )}
      <ShutterTransition show={shutter} sound={sound} />
      <AnimatePresence mode="wait">
        <motion.div
          key={
            s === "VOTING" || s === "ROUND_CLOSED" || s === "TRANSITION"
              ? "round"
              : `${s}-${state.awards_step}`
          }
          className="absolute inset-0"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.5 }}
        >
          {s === "DRAFT" && (
            <Centered>
              <InstitutionLogo path={state.logo_path} className="mb-10 h-40" />
              <ZooClickLogo size="xl" slogan />
              <p className="mt-10 font-display text-5xl">{state.name}</p>
              <p className="mt-4 text-3xl opacity-80">
                ¡Muy pronto comenzaremos!
              </p>
            </Centered>
          )}

          {s === "LOBBY" && (
            <Lobby state={state} progress={progress} url={url} />
          )}

          {s === "COUNTDOWN" && (
            <Centered>
              <Header state={state} />
              <div className="scale-150">
                <CountdownNumber
                  remainingMs={remaining}
                  sound={sound && state.status !== "PAUSED"}
                  label={
                    state.extra.tiebreak_running
                      ? "¡Ronda especial de desempate!"
                      : "¡El concurso está por comenzar!"
                  }
                />
              </div>
            </Centered>
          )}

          {(s === "VOTING" || s === "ROUND_CLOSED" || s === "TRANSITION") && (
            <RoundView
              state={state}
              progress={progress}
              remaining={remaining}
              url={url}
            />
          )}

          {s === "TIEBREAK" && (
            <Centered>
              <Header state={state} />
              <motion.p
                className="text-[10rem]"
                animate={{ rotate: [-8, 8, -8] }}
                transition={{ repeat: Infinity, duration: 1.6 }}
              >
                ⚖️
              </motion.p>
              <h1 className="font-display text-8xl font-bold text-tropical-300 text-outline">
                ¡Tenemos un empate!
              </h1>
              <p className="mt-6 text-4xl">
                Ronda especial de desempate con{" "}
                {state.extra.tiebreak_photos ?? "varias"} fotografías.
              </p>
              <p className="mt-3 text-2xl opacity-80">
                Las familias de las fotografías empatadas descansan esta ronda.
              </p>
            </Centered>
          )}

          {s === "CALCULATING" && <DiscoveringScene sound={sound} />}

          {s === "RESULTS_READY" && (
            <div className="flex h-full flex-col items-center justify-center gap-14">
              {state.extra.draws && state.extra.draws.length > 0 ? (
                state.extra.draws.map((d, i) => (
                  <Roulette
                    key={i}
                    candidates={d.candidates}
                    order={d.order}
                    sound={sound}
                  />
                ))
              ) : (
                <DiscoveringScene sound={false} />
              )}
            </div>
          )}

          {(s === "AWARDS" || s === "FINISHED") && (
            <AwardsScene state={state} sound={sound} />
          )}
        </motion.div>
      </AnimatePresence>

      {state.status === "PAUSED" && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-jungle-950/80 backdrop-blur-sm">
          <motion.p
            className="text-[9rem]"
            animate={{ scale: [1, 1.1, 1] }}
            transition={{ repeat: Infinity, duration: 2 }}
          >
            ⏸️
          </motion.p>
          <h1 className="font-display text-8xl font-bold text-tropical-300">
            Concurso en pausa
          </h1>
          <p className="mt-4 text-4xl">
            Enseguida continuamos. ¡No cierren su página!
          </p>
        </div>
      )}
    </>
  );
}

function Lobby({
  state,
  progress,
  url,
}: {
  state: PublicState;
  progress: RoundProgress | null;
  url: string;
}) {
  const [opts, setOpts] = useState<JoinOptions | null>(null);
  useEffect(() => {
    let alive = true;
    voterApi
      .joinOptions(state.event_code)
      .then((o) => alive && setOpts(o))
      .catch(() => undefined); // servidor sin la migración 0007: textos anteriores
    return () => {
      alive = false;
    };
  }, [state.event_code]);
  const familyCodes = opts ? !opts.open_join : !state.is_demo;
  const step2 = state.is_demo
    ? "🎉 2. Pulsa «Participar en la demostración»."
    : familyCodes
      ? "🔑 2. Escribe el código de tu familia (ZOO-XXXXXX)."
      : opts?.ask_voter_name
        ? "✍️ 2. Escribe tu nombre y pulsa «¡Entrar a la sala!»."
        : "🎉 2. Pulsa «¡Entrar a la sala!».";
  return (
    <div className="flex h-full flex-col">
      <Header state={state} />
      <div className="flex flex-1 items-center justify-between gap-16 px-24 pt-24">
        <div className="max-w-[1000px]">
          <motion.h1
            className="font-display text-9xl font-bold leading-none text-tropical-300 text-outline"
            initial={{ x: -60, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
          >
            ¡Bienvenidos a ZooClick!
          </motion.h1>
          <p className="mt-8 text-4xl leading-snug">
            {state.is_demo
              ? "¡Esto es una demostración! Escanea el código QR con tu celular, entra con un toque y vota como lo harán las familias."
              : familyCodes
                ? "Escanea el código QR, ingresa tu código de acceso y prepárate para elegir las fotografías más divertidas del zoológico."
                : "Escanea el código QR, entra a la sala con un toque y prepárate para elegir las fotografías más divertidas del zoológico."}
          </p>
          <ol className="mt-10 space-y-4 text-3xl font-semibold">
            <li>📱 1. Escanea el código QR con la cámara del celular.</li>
            <li>{step2}</li>
            <li>😂 3. ¡Califica cada foto del 1 al 5!</li>
          </ol>
          <div className="mt-12 inline-flex items-center gap-6 rounded-3xl bg-cream-50/10 px-8 py-5">
            <span className="text-7xl">👨‍👩‍👧</span>
            <div>
              <p className="font-display text-7xl font-bold tabular-nums text-emerald-400">
                {progress?.activated_families ?? 0}
              </p>
              <p className="text-2xl">
                {familyCodes ? "familias conectadas" : "personas en la sala"}
                {familyCodes && progress?.registered_families
                  ? ` de ${progress.registered_families}`
                  : ""}
              </p>
            </div>
          </div>
        </div>
        <div className="flex flex-col items-center gap-5">
          <QrCode text={url} size={440} />
          <div className="w-full rounded-3xl bg-tropical-400 px-8 py-4 text-center text-jungle-950 shadow-soft">
            <p className="font-display text-2xl font-bold uppercase tracking-wide">
              Código del evento
            </p>
            <p
              className="font-display text-8xl font-bold leading-none tracking-[0.15em]"
              data-testid="event-code"
            >
              {state.event_code}
            </p>
          </div>
          <p className="max-w-[560px] text-center text-2xl leading-snug">
            ¿Sin cámara? Entra a{" "}
            <strong className="font-mono">{hostOf(url)}</strong> y escribe el
            código.
          </p>
        </div>
      </div>
    </div>
  );
}

function RoundView({
  state,
  progress,
  remaining,
  url,
}: {
  state: PublicState;
  progress: RoundProgress | null;
  remaining: number | null;
  url: string;
}) {
  const s = state.status === "PAUSED" ? state.paused_from : state.status;
  const votes = progress?.round_id === state.round_id ? progress.votes : null;
  const eligible =
    progress?.round_id === state.round_id ? progress.round_eligible : null;
  return (
    <div className="flex h-full gap-10 p-10">
      <div className="relative flex-1">
        <PhotoFrame
          path={state.photo_hd_path}
          alt={`Fotografía ${state.photo_public_code}`}
          className="h-full w-full"
        />
        <div className="absolute left-8 top-8 rounded-2xl bg-jungle-950/80 px-6 py-3 font-display text-4xl font-bold backdrop-blur">
          {state.photo_public_code}
        </div>
      </div>
      <aside className="flex w-[520px] flex-col gap-6">
        <div className="flex items-center justify-between">
          <ZooClickLogo size="sm" />
          <InstitutionLogo path={state.logo_path} className="h-14" />
        </div>
        <div className="rounded-3xl bg-tropical-400 p-6 text-center text-jungle-950 shadow-soft">
          {state.round_kind === "tiebreak" && (
            <p className="font-display text-2xl font-bold">
              RONDA DE DESEMPATE
            </p>
          )}
          <p className="font-display text-5xl font-bold">
            FOTOGRAFÍA {state.round_number} DE {state.total_rounds}
          </p>
        </div>
        <p className="text-center font-display text-5xl font-bold leading-tight">
          ¿Qué tan graciosa te parece?
        </p>
        {s === "VOTING" ? (
          <div className="card-dark space-y-4 p-6">
            <p className="text-2xl font-semibold">Tiempo restante</p>
            <TimerBar
              remaining={remaining}
              total={state.settings.vote_seconds}
              big
            />
          </div>
        ) : (
          <div className="card-dark p-6 text-center">
            <p className="font-display text-4xl font-bold text-tropical-300">
              {s === "TRANSITION"
                ? "¡Más risas en camino!"
                : "Votación cerrada"}
            </p>
            <p className="mt-2 text-2xl">
              {s === "TRANSITION"
                ? "Preparando la siguiente fotografía…"
                : "Esperando al presentador…"}
            </p>
          </div>
        )}
        <div className="card-dark flex items-center justify-between p-6">
          <div>
            <p className="text-2xl font-semibold">Votos recibidos</p>
            <p className="font-display text-6xl font-bold tabular-nums">
              {votes ?? "—"}{" "}
              <span className="text-3xl opacity-80">de {eligible ?? "—"}</span>
            </p>
          </div>
          <span
            className={`chip px-4 py-2 text-lg ${s === "VOTING" ? "bg-emerald-500 text-jungle-950" : "bg-mango-500 text-white"}`}
          >
            {s === "VOTING" ? "● Votación abierta" : "Cerrada"}
          </span>
        </div>
        <div className="grid grid-cols-5 gap-2">
          {RATINGS.map((r) => (
            <div
              key={r.score}
              className={`rounded-2xl border-b-4 p-2 text-center ${r.className}`}
            >
              <p className="font-display text-2xl font-bold">{r.score}</p>
              <p className="text-3xl">{r.emoji}</p>
            </div>
          ))}
        </div>
        <div className="mt-auto flex items-center gap-4">
          <QrCode text={url} size={120} />
          <div className="leading-tight">
            <p className="text-lg opacity-90">
              ¿Aún no te conectas? Escanea o usa el código:
            </p>
            <p className="font-display text-5xl font-bold tracking-[0.12em] text-tropical-300">
              {state.event_code}
            </p>
          </div>
        </div>
      </aside>
    </div>
  );
}
