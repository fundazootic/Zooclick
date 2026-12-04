import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  Award,
  Calculator,
  DoorOpen,
  FastForward,
  FlaskConical,
  Pause,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  Scale,
  Square,
  Trophy,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/Modal";
import { Spinner } from "@/components/ui/Spinner";
import { useToast } from "@/components/ui/Toast";
import { QrCode } from "@/components/game/QrCode";
import { SyncDot } from "@/components/game/ConnectionBanner";
import { TimerBar } from "@/components/game/TimerBar";
import { useCountdown } from "@/hooks/useCountdown";
import { usePublicState } from "@/hooks/usePublicState";
import { useServerClock } from "@/hooks/useServerClock";
import { useSignedUrl } from "@/hooks/useSignedUrl";
import { voteUrl } from "@/lib/env";
import { toAppError } from "@/lib/errors";
import { adminApi } from "@/services/adminApi";
import { seedDemoEvent } from "@/services/demoService";
import {
  STATUS_LABELS,
  type FamilyStatus,
  type RoundOverview,
} from "@/types/domain";
import { useEventCtx } from "../EventContext";

interface PendingConfirm {
  title: string;
  message: ReactNode;
  label: string;
  danger?: boolean;
  action: () => Promise<unknown>;
}

function Thumb({
  path,
  label,
}: {
  path: string | null | undefined;
  label: string;
}) {
  const { url } = useSignedUrl(path);
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-bold uppercase text-jungle-800/70">
        {label}
      </span>
      <div className="flex aspect-[4/3] items-center justify-center overflow-hidden rounded-2xl bg-jungle-900">
        {url ? (
          <img src={url} alt={label} className="size-full object-contain" />
        ) : (
          <span className="text-3xl">📷</span>
        )}
      </div>
    </div>
  );
}

export default function ControlTab() {
  const { event, settings, reload } = useEventCtx();
  const general = settings.access_mode === "general";
  const who = general ? "participantes" : "familias";
  const toast = useToast();
  useServerClock();
  const { state, sync } = usePublicState(event.code, { driveTicks: true });
  const [ov, setOv] = useState<RoundOverview | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<PendingConfirm | null>(null);
  const [families, setFamilies] = useState<FamilyStatus[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [demoMsg, setDemoMsg] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    try {
      setOv(await adminApi.overview(event.id));
    } catch {
      /* reintento */
    }
  }, [event.id]);

  useEffect(() => {
    void loadOverview();
    const id = window.setInterval(loadOverview, 1000);
    return () => window.clearInterval(id);
  }, [loadOverview, state?.version]);

  // Sala de espera: listado de familias para confirmar votantes.
  const inLobby = state?.status === "LOBBY";
  useEffect(() => {
    if (!inLobby) return;
    let alive = true;
    const load = async () => {
      const f = await adminApi.familyStatus(event.id).catch(() => null);
      if (!alive || !f) return;
      setFamilies(f);
      setSelected((prev) => {
        const next = new Set(prev);
        for (const x of f)
          if (x.activated && !prev.has(`seen:${x.family_id}`))
            next.add(x.family_id);
        for (const x of f) if (x.activated) next.add(`seen:${x.family_id}`);
        return next;
      });
    };
    void load();
    const id = window.setInterval(load, 3000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [inLobby, event.id]);

  const remaining = useCountdown(
    state?.phase_ends_at,
    state?.paused_remaining_ms,
  );

  const run = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    try {
      await fn();
      if (ok) toast(ok, "success");
      await Promise.all([loadOverview(), reload()]);
    } catch (e) {
      toast(toAppError(e).message, "error");
    } finally {
      setBusy(null);
    }
  };
  const ask = (c: PendingConfirm) => setConfirm(c);

  if (!state || !ov) return <Spinner className="py-10 text-jungle-900" />;
  const status = state.status;
  const cur = ov.current;
  const lowParticipation = cur ? cur.votes < cur.min_required : false;
  const extensionsLeft = cur ? cur.max_extensions - cur.extensions_used : 0;
  const chosen = families?.filter((f) => selected.has(f.family_id)) ?? [];

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
      <div className="space-y-6">
        {/* Estado */}
        <div className="card p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-bold uppercase text-jungle-800/70">
                Estado actual
              </p>
              <p className="font-display text-4xl font-bold text-jungle-900">
                {STATUS_LABELS[status]}
                {status === "PAUSED" && state.paused_from
                  ? ` (desde ${STATUS_LABELS[state.paused_from]})`
                  : ""}
              </p>
            </div>
            <div className="flex flex-col items-end gap-1">
              <SyncDot sync={sync} />
              <label className="flex items-center gap-2 text-sm font-bold">
                <input
                  type="checkbox"
                  checked={ov.auto_advance}
                  onChange={(e) =>
                    void run("auto", () =>
                      adminApi.setAutoAdvance(event.id, e.target.checked),
                    )
                  }
                />
                Avance automático
              </label>
            </div>
          </div>
          {(status === "VOTING" ||
            status === "COUNTDOWN" ||
            status === "TRANSITION") && (
            <div className="mt-4 rounded-2xl bg-jungle-900 p-4 text-cream-50">
              <TimerBar
                remaining={remaining}
                total={
                  status === "VOTING"
                    ? settings.vote_seconds
                    : status === "COUNTDOWN"
                      ? settings.countdown_seconds
                      : settings.transition_seconds
                }
              />
            </div>
          )}
        </div>

        {/* Ronda actual */}
        {(cur || ov.next) && (
          <div className="card p-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Thumb
                  path={cur?.thumb_path}
                  label={
                    cur
                      ? `Actual: ${cur.public_code} (${cur.kind === "tiebreak" ? "desempate · " : ""}${cur.seq})`
                      : "Actual"
                  }
                />
              </div>
              <div>
                <Thumb
                  path={ov.next?.thumb_path}
                  label={
                    ov.next
                      ? `Siguiente: ${ov.next.public_code}`
                      : "Siguiente: —"
                  }
                />
              </div>
            </div>
            {cur && (
              <div className="mt-4 grid grid-cols-2 gap-3 text-center sm:grid-cols-4">
                <Counter label="Habilitados" value={cur.eligible} />
                <Counter label="Conectados" value={ov.connected} />
                <Counter
                  label="Ya votaron"
                  value={cur.votes}
                  tone={lowParticipation ? "warn" : "ok"}
                />
                <Counter label="Mínimo requerido" value={cur.min_required} />
              </div>
            )}
            {cur &&
              lowParticipation &&
              (status === "ROUND_CLOSED" || status === "VOTING") && (
                <p
                  role="alert"
                  className="mt-3 flex items-center gap-2 rounded-xl bg-mango-500/15 p-3 font-bold text-mango-600"
                >
                  <AlertTriangle className="size-5" />
                  Participación por debajo del mínimo (
                  {settings.min_participation_pct} %). Extensiones disponibles:{" "}
                  {Math.max(0, extensionsLeft)}.
                </p>
              )}
            <p className="mt-3 text-sm text-jungle-800/70">
              Progreso: {ov.rounds_done} / {ov.rounds_total} fotografías
              presentadas.
            </p>
          </div>
        )}

        {/* Acciones */}
        <div className="card space-y-4 p-5">
          <h2 className="text-xl font-bold">Acciones</h2>
          <div className="flex flex-wrap gap-3">
            {status === "DRAFT" && (
              <Button
                size="lg"
                icon={<DoorOpen />}
                loading={busy === "lobby"}
                onClick={() =>
                  ask({
                    title: "Abrir la sala de espera",
                    message: general
                      ? "Cualquier persona podrá entrar escaneando el QR o con el código del evento. El proyector mostrará el QR de ingreso."
                      : "Las familias podrán ingresar con su código. El proyector mostrará el QR de ingreso.",
                    label: "Abrir sala",
                    action: () =>
                      run(
                        "lobby",
                        () => adminApi.openLobby(event.id),
                        "Sala de espera abierta",
                      ),
                  })
                }
              >
                Abrir sala de espera
              </Button>
            )}
            {status === "LOBBY" && (
              <>
                <Button
                  size="lg"
                  icon={<Play />}
                  disabled={chosen.length === 0}
                  loading={busy === "start"}
                  onClick={() =>
                    ask({
                      title: "Iniciar el concurso",
                      message: (
                        <>
                          Se confirmará el listado definitivo de{" "}
                          <strong>
                            {chosen.length} {who} votantes
                          </strong>
                          , se congelarán las fotografías y se mezclará
                          aleatoriamente el orden. Esta acción no se puede
                          deshacer.
                        </>
                      ),
                      label: "Iniciar concurso",
                      action: () =>
                        run(
                          "start",
                          () =>
                            adminApi.startContest(
                              event.id,
                              chosen.map((f) => f.family_id),
                            ),
                          "¡Concurso iniciado!",
                        ),
                    })
                  }
                >
                  Iniciar concurso ({chosen.length} {who})
                </Button>
                <Button
                  variant="secondary"
                  loading={busy === "draft"}
                  onClick={() =>
                    void run("draft", () => adminApi.closeLobby(event.id))
                  }
                >
                  Volver a borrador
                </Button>
              </>
            )}
            {["COUNTDOWN", "VOTING", "ROUND_CLOSED", "TRANSITION"].includes(
              status,
            ) && (
              <Button
                variant="secondary"
                icon={<Pause />}
                loading={busy === "pause"}
                onClick={() =>
                  void run(
                    "pause",
                    () => adminApi.pause(event.id),
                    "Concurso en pausa",
                  )
                }
              >
                Pausar
              </Button>
            )}
            {status === "PAUSED" && (
              <Button
                size="lg"
                icon={<Play />}
                loading={busy === "resume"}
                onClick={() =>
                  void run(
                    "resume",
                    () => adminApi.resume(event.id),
                    "Concurso reanudado",
                  )
                }
              >
                Reanudar
              </Button>
            )}
            {(status === "VOTING" || status === "ROUND_CLOSED") &&
              cur &&
              lowParticipation &&
              extensionsLeft > 0 && (
                <Button
                  variant="gold"
                  icon={<Plus />}
                  loading={busy === "extend"}
                  onClick={() =>
                    void run(
                      "extend",
                      () => adminApi.extend(event.id),
                      `Tiempo ampliado ${settings.extension_seconds} s`,
                    )
                  }
                >
                  Ampliar tiempo (+{settings.extension_seconds} s)
                </Button>
              )}
            {status === "VOTING" && cur && ov.allow_early_close && (
              <Button
                variant="secondary"
                icon={<Square />}
                disabled={cur.votes < cur.eligible}
                title={
                  cur.votes < cur.eligible
                    ? "Solo cuando todos los votantes habilitados hayan votado"
                    : undefined
                }
                loading={busy === "close"}
                onClick={() =>
                  void run("close", () => adminApi.closeEarly(event.id))
                }
              >
                Cerrar votación
              </Button>
            )}
            {status === "ROUND_CLOSED" && cur && !lowParticipation && (
              <Button
                size="lg"
                icon={<FastForward />}
                loading={busy === "next"}
                onClick={() =>
                  void run("next", () => adminApi.advance(event.id, false))
                }
              >
                Siguiente fotografía
              </Button>
            )}
            {status === "ROUND_CLOSED" && cur && lowParticipation && (
              <Button
                variant="danger"
                icon={<FastForward />}
                loading={busy === "next"}
                onClick={() =>
                  ask({
                    title: "Participación insuficiente",
                    message: `Esta fotografía recibió ${cur.votes} de ${cur.min_required} votos requeridos. Se marcará como PENDIENTE: ${
                      settings.repeat_pending_at_end
                        ? "se repetirá automáticamente al final de la secuencia"
                        : "deberá repetirse manualmente"
                    }. No se declararán resultados mientras existan rondas pendientes. Los votos ya emitidos se conservan.`,
                    label: "Marcar pendiente y avanzar",
                    danger: true,
                    action: () =>
                      run(
                        "next",
                        () => adminApi.advance(event.id, true),
                        "Ronda marcada como pendiente",
                      ),
                  })
                }
              >
                Marcar pendiente y avanzar
              </Button>
            )}
            {status === "TRANSITION" && (
              <Button
                variant="secondary"
                icon={<FastForward />}
                loading={busy === "skip"}
                onClick={() =>
                  void run("skip", () => adminApi.advance(event.id, false))
                }
              >
                Avanzar ahora
              </Button>
            )}
            {status === "CALCULATING" && (
              <Button
                size="lg"
                icon={<Calculator />}
                disabled={ov.pending_rounds.length > 0}
                loading={busy === "calc"}
                onClick={() =>
                  ask({
                    title: "Calcular resultados",
                    message:
                      "Se calcularán los resultados con aritmética exacta. Si hay empates que afecten el TOP 3 se preparará una ronda de desempate; si persisten, se realizará un sorteo auditable. Los resultados quedarán cerrados e inmutables.",
                    label: "Calcular",
                    action: () =>
                      run("calc", async () => {
                        const r = await adminApi.calculate(event.id);
                        if (r.status === "tiebreak_required")
                          toast("Se requiere una ronda de desempate", "info");
                        else if (r.status === "ok")
                          toast("Resultados calculados y cerrados", "success");
                        else
                          toast(
                            "El empate persiste y el sorteo no está habilitado en las reglas.",
                            "error",
                          );
                      }),
                  })
                }
              >
                Calcular resultados
              </Button>
            )}
            {status === "TIEBREAK" && (
              <Button
                size="lg"
                icon={<Scale />}
                loading={busy === "tb"}
                onClick={() =>
                  void run(
                    "tb",
                    () => adminApi.startTiebreak(event.id),
                    "Ronda de desempate iniciada",
                  )
                }
              >
                Iniciar ronda de desempate
              </Button>
            )}
            {status === "RESULTS_READY" && (
              <Button
                size="lg"
                variant="gold"
                icon={<Trophy />}
                loading={busy === "awards"}
                onClick={() =>
                  ask({
                    title: "Iniciar la ceremonia",
                    message:
                      "El proyector mostrará la pantalla de preparación. Usted revelará cada lugar manualmente.",
                    label: "Iniciar ceremonia",
                    action: () =>
                      run("awards", () => adminApi.startAwards(event.id)),
                  })
                }
              >
                Iniciar ceremonia de premiación
              </Button>
            )}
            {status === "AWARDS" && state.awards_step < 4 && (
              <Button
                size="lg"
                variant="gold"
                icon={<Award />}
                loading={busy === "reveal"}
                onClick={() =>
                  void run("reveal", () => adminApi.awardsNext(event.id))
                }
              >
                {state.awards_step === 0
                  ? "Revelar tercer lugar"
                  : state.awards_step === 1
                    ? "Revelar segundo lugar"
                    : state.awards_step === 2
                      ? "Revelar primer lugar"
                      : "Mostrar podio final"}
              </Button>
            )}
            {(status === "AWARDS" || status === "FINISHED") &&
              state.awards_step >= 4 && (
                <Button
                  variant="secondary"
                  icon={<Repeat />}
                  loading={busy === "replay"}
                  onClick={() =>
                    void run("replay", () => adminApi.awardsReplay(event.id))
                  }
                >
                  Volver a presentar el podio
                </Button>
              )}
            {status === "AWARDS" && state.awards_step >= 4 && (
              <Button
                variant="danger"
                loading={busy === "finish"}
                onClick={() =>
                  ask({
                    title: "Finalizar el concurso",
                    message:
                      "Se cerrarán todas las sesiones de votación. El podio seguirá visible en el proyector.",
                    label: "Finalizar",
                    danger: true,
                    action: () =>
                      run(
                        "finish",
                        () => adminApi.finish(event.id),
                        "Concurso finalizado",
                      ),
                  })
                }
              >
                Finalizar concurso
              </Button>
            )}
          </div>
          {status === "CALCULATING" && ov.pending_rounds.length > 0 && (
            <div className="rounded-2xl bg-mango-500/10 p-4">
              <p className="font-bold text-mango-600">
                Rondas pendientes por participación insuficiente (no se pueden
                declarar resultados):
              </p>
              <ul className="mt-2 space-y-2">
                {ov.pending_rounds.map((r) => (
                  <li
                    key={r.round_id}
                    className="flex items-center justify-between gap-2"
                  >
                    <span>
                      {r.public_code} — {r.votes} de {r.eligible} votos
                    </span>
                    <Button
                      size="sm"
                      icon={<Repeat className="size-4" />}
                      loading={busy === r.round_id}
                      onClick={() =>
                        void run(r.round_id, () =>
                          adminApi.repeatRound(event.id, r.round_id),
                        )
                      }
                    >
                      Repetir ronda
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {ov.tiebreaks.length > 0 && (
            <div className="rounded-2xl bg-cream-100 p-4 text-sm">
              <p className="font-bold">Desempates</p>
              {ov.tiebreaks.map((t, i) => (
                <p key={t.id}>
                  #{i + 1}: {t.photos} fotografías · posiciones{" "}
                  {t.positions.join("–")} · {t.eligible} familias habilitadas ·
                  estado {t.status}
                  {t.draws ? ` · ${t.draws} sorteo(s) registrado(s)` : ""}
                </p>
              ))}
            </div>
          )}
        </div>

        {event.is_demo && (
          <div className="card space-y-3 border-4 border-dashed border-tropical-400 p-5">
            <h2 className="flex items-center gap-2 text-xl font-bold">
              <FlaskConical /> Herramientas de demostración
            </h2>
            <p className="text-sm">
              Solo disponibles en eventos DEMO. Nunca afectan eventos reales.
            </p>
            <div className="space-y-2 rounded-2xl bg-emerald-50 p-4 text-sm">
              <p className="font-bold">📱 Cualquier persona puede participar</p>
              <p>
                Quien escanee el QR de la pantalla verá el botón{" "}
                <strong>«Participar en la demostración»</strong> y entra sin
                código. Ideal para mostrar la dinámica a un grupo.
              </p>
              <label className="flex items-start gap-3 rounded-xl bg-white p-3">
                <input
                  type="checkbox"
                  className="mt-1 size-5"
                  checked={!!event.demo_autopilot}
                  disabled={busy === "auto"}
                  onChange={(e) =>
                    void run(
                      "auto",
                      () =>
                        adminApi.demoSetAutopilot(event.id, e.target.checked),
                      e.target.checked
                        ? "Piloto automático activado"
                        : "Piloto automático desactivado",
                    )
                  }
                />
                <span>
                  <span className="block font-bold">Piloto automático</span>
                  Las familias simuladas se conectan y votan solas, poco a poco,
                  en cada fotografía. Así el contador de votos se mueve en la
                  pantalla mientras ustedes votan desde sus celulares.
                </span>
              </label>
            </div>
            {demoMsg && <Spinner label={demoMsg} className="text-jungle-900" />}
            <div className="flex flex-wrap gap-2">
              {status === "DRAFT" && (
                <Button
                  size="lg"
                  variant="gold"
                  disabled={!!demoMsg}
                  onClick={async () => {
                    try {
                      const d = await adminApi.dashboard(event.id);
                      if (d.participants === 0)
                        await seedDemoEvent(event.id, 12, setDemoMsg);
                      setDemoMsg("Activando piloto automático…");
                      await adminApi.demoSetAutopilot(event.id, true);
                      setDemoMsg("Abriendo la sala de espera…");
                      await adminApi.openLobby(event.id);
                      toast(
                        "¡Demostración lista! Escaneen el QR de la pantalla para participar.",
                        "success",
                      );
                    } catch (e) {
                      toast(toAppError(e).message, "error");
                    } finally {
                      setDemoMsg(null);
                      await Promise.all([loadOverview(), reload()]);
                    }
                  }}
                >
                  ✨ Preparar todo en un clic
                </Button>
              )}
              {status === "DRAFT" && (
                <Button
                  variant="secondary"
                  disabled={!!demoMsg}
                  onClick={async () => {
                    try {
                      await seedDemoEvent(event.id, 12, setDemoMsg);
                      toast("Datos ficticios cargados", "success");
                    } catch (e) {
                      toast(toAppError(e).message, "error");
                    } finally {
                      setDemoMsg(null);
                      await reload();
                    }
                  }}
                >
                  Cargar 12 participantes ficticios con fotos
                </Button>
              )}
              {(status === "DRAFT" || status === "LOBBY") && (
                <Button
                  variant="secondary"
                  onClick={() =>
                    void run(
                      "act",
                      () => adminApi.demoActivateAll(event.id),
                      "Familias simuladas conectadas",
                    )
                  }
                >
                  Conectar familias simuladas
                </Button>
              )}
              {status === "VOTING" && (
                <>
                  <Button
                    variant="secondary"
                    onClick={() =>
                      void run(
                        "sim",
                        () => adminApi.demoSimulateVotes(event.id, "random"),
                        "Votos simulados",
                      )
                    }
                  >
                    Simular votos (usuarios simultáneos)
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() =>
                      void run(
                        "sim",
                        () => adminApi.demoSimulateVotes(event.id, "tie"),
                        "Votos de empate simulados",
                      )
                    }
                  >
                    Simular empate
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() =>
                      void run(
                        "sim",
                        () => adminApi.demoSimulateVotes(event.id, "low"),
                        "Baja participación simulada",
                      )
                    }
                  >
                    Simular baja participación
                  </Button>
                </>
              )}
              <Button
                variant="danger"
                icon={<RotateCcw />}
                onClick={() =>
                  ask({
                    title: "Reiniciar la demostración",
                    message:
                      "Se eliminan rondas, votos y resultados de esta demostración. Participantes y fotografías se conservan.",
                    label: "Reiniciar",
                    danger: true,
                    action: () =>
                      run(
                        "reset",
                        () => adminApi.resetDemo(event.id),
                        "Demostración reiniciada",
                      ),
                  })
                }
              >
                Reiniciar demostración
              </Button>
            </div>
            <p className="text-xs">
              Para simular pérdida de conexión, abra la página de votación de
              este evento: en modo demo aparece un interruptor.
            </p>
          </div>
        )}
      </div>

      <aside className="space-y-6">
        {status === "LOBBY" && families && (
          <div className="card p-5">
            <h2 className="mb-2 text-lg font-bold">Confirmar votantes</h2>
            <p className="mb-3 text-sm">
              Marque{" "}
              {general ? "quiénes integran" : "las familias que integran"} el
              listado definitivo. Por defecto se incluyen las conectadas.
              {general &&
                " Quien entre después del inicio también podrá votar desde la siguiente foto."}
            </p>
            <ul className="max-h-96 space-y-1 overflow-auto pr-1 text-sm">
              {families.map((f) => (
                <li key={f.family_id}>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={selected.has(f.family_id)}
                      disabled={!f.activated}
                      onChange={(e) =>
                        setSelected((s) => {
                          const n = new Set(s);
                          if (e.target.checked) n.add(f.family_id);
                          else n.delete(f.family_id);
                          return n;
                        })
                      }
                    />
                    <span
                      className={`size-2 rounded-full ${f.connected ? "bg-emerald-500" : f.activated ? "bg-tropical-400" : "bg-jungle-800/20"}`}
                    />
                    {f.label}
                    {!f.activated && (
                      <span className="text-xs text-jungle-800/60">
                        (sin activar)
                      </span>
                    )}
                  </label>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="card flex flex-col items-center gap-2 p-5 text-center">
          <h2 className="text-lg font-bold">QR de ingreso</h2>
          <QrCode text={voteUrl(event.code)} size={180} />
          <p className="break-all font-mono text-xs">{voteUrl(event.code)}</p>
        </div>
      </aside>

      <ConfirmDialog
        open={!!confirm}
        title={confirm?.title ?? ""}
        message={confirm?.message}
        confirmLabel={confirm?.label}
        danger={confirm?.danger}
        onConfirm={async () => {
          await confirm?.action();
        }}
        onClose={() => setConfirm(null)}
      />
    </div>
  );
}

function Counter({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone?: "warn" | "ok";
}) {
  return (
    <div
      className={`rounded-2xl p-3 ${tone === "warn" ? "bg-mango-500/15" : tone === "ok" ? "bg-emerald-500/15" : "bg-cream-100"}`}
    >
      <p className="font-display text-3xl font-bold tabular-nums">{value}</p>
      <p className="text-xs font-bold uppercase">{label}</p>
    </div>
  );
}
