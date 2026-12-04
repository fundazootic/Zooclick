import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Circle } from "lucide-react";
import { QrCode } from "@/components/game/QrCode";
import { Spinner } from "@/components/ui/Spinner";
import { voteUrl } from "@/lib/env";
import { adminApi } from "@/services/adminApi";
import { STATUS_LABELS, type Dashboard } from "@/types/domain";
import { useEventCtx } from "../EventContext";

export function Stat({
  label,
  value,
  hint,
  tone = "default",
}: {
  label: string;
  value: number | string;
  hint?: string;
  tone?: "default" | "warn" | "ok";
}) {
  return (
    <div
      className={`card p-4 ${tone === "warn" ? "ring-2 ring-mango-500" : tone === "ok" ? "ring-2 ring-emerald-500" : ""}`}
    >
      <p className="text-sm font-bold text-jungle-800/70">{label}</p>
      <p className="font-display text-4xl font-bold tabular-nums text-jungle-900">
        {value}
      </p>
      {hint && <p className="text-xs text-jungle-800/70">{hint}</p>}
    </div>
  );
}

export default function SummaryTab() {
  const { event } = useEventCtx();
  const [d, setD] = useState<Dashboard | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      adminApi
        .dashboard(event.id)
        .then((x) => alive && setD(x))
        .catch(() => undefined);
    void load();
    const id = window.setInterval(load, 4000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [event.id]);
  if (!d) return <Spinner className="py-10 text-jungle-900" />;

  const checklist = [
    {
      ok: d.participants > 0,
      text: `Participantes registrados (${d.participants})`,
    },
    {
      ok: d.photos > 0 && d.photos_unassigned === 0,
      text: `Fotografías cargadas y asociadas (${d.photos}, sin asociar: ${d.photos_unassigned})`,
    },
    {
      ok: d.participants_without_family === 0,
      text: `Todos los participantes con familia (pendientes: ${d.participants_without_family})`,
    },
    {
      ok: d.families > 0 && d.families_with_code === d.families,
      text: `Códigos generados (${d.families_with_code}/${d.families})`,
    },
    {
      ok: d.families_activated > 0,
      text: `Familias conectadas por QR (${d.families_activated})`,
    },
  ];
  const progressPct = d.rounds_total
    ? Math.round((d.rounds_closed / d.rounds_total) * 100)
    : 0;
  const connectivityAlert =
    d.families_eligible > 0 &&
    d.families_connected < d.families_eligible * 0.8 &&
    ["VOTING", "COUNTDOWN", "TRANSITION", "ROUND_CLOSED"].includes(d.status);

  return (
    <div className="space-y-6">
      {(connectivityAlert || d.failed_activations_10m > 10) && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-2xl bg-mango-500 p-4 font-semibold text-white"
        >
          <AlertTriangle className="mt-0.5 size-6 shrink-0" />
          <div>
            {connectivityAlert && (
              <p>
                Alerta de conectividad: solo {d.families_connected} de{" "}
                {d.families_eligible} familias habilitadas están conectadas.
                Considere pausar el concurso.
              </p>
            )}
            {d.failed_activations_10m > 10 && (
              <p>
                Se detectaron {d.failed_activations_10m} intentos fallidos de
                activación en los últimos 10 minutos.
              </p>
            )}
          </div>
        </div>
      )}
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <Stat label="Estado del concurso" value={STATUS_LABELS[d.status]} />
        <Stat label="Participantes" value={d.participants} />
        <Stat
          label="Fotografías"
          value={d.photos}
          hint={
            d.photos_unassigned
              ? `${d.photos_unassigned} sin asociar`
              : "Todas asociadas"
          }
          tone={d.photos_unassigned ? "warn" : "default"}
        />
        <Stat label="Familias registradas" value={d.families} />
        <Stat
          label="Familias habilitadas para votar"
          value={d.families_eligible}
          hint="Se confirman al iniciar"
        />
        <Stat label="Familias activadas" value={d.families_activated} />
        <Stat
          label="Familias conectadas ahora"
          value={d.families_connected}
          tone={connectivityAlert ? "warn" : "ok"}
        />
        <Stat
          label="Votos recibidos"
          value={d.votes + d.tiebreak_votes}
          hint={
            d.tiebreak_votes ? `${d.tiebreak_votes} de desempate` : undefined
          }
        />
      </div>
      <div className="card p-5">
        <div className="mb-2 flex justify-between font-bold">
          <span>Progreso general</span>
          <span>
            {d.rounds_closed} / {d.rounds_total} rondas{" "}
            {d.rounds_pending ? `· ${d.rounds_pending} pendientes` : ""}
          </span>
        </div>
        <div className="h-4 overflow-hidden rounded-full bg-cream-200">
          <div
            className="h-full bg-gradient-to-r from-emerald-500 to-tropical-400 transition-all"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>
      <div className="grid gap-6 md:grid-cols-2">
        <div className="card space-y-3 p-5">
          <h2 className="text-xl font-bold">Lista de verificación previa</h2>
          {checklist.map((c) => (
            <p key={c.text} className="flex items-center gap-2 font-semibold">
              {c.ok ? (
                <CheckCircle2 className="size-5 text-emerald-600" />
              ) : (
                <Circle className="size-5 text-jungle-800/40" />
              )}
              {c.text}
            </p>
          ))}
        </div>
        <div className="card flex flex-col items-center gap-3 p-5 text-center">
          <h2 className="text-xl font-bold">QR de ingreso</h2>
          <QrCode text={voteUrl(event.code)} size={200} />
          <p className="break-all font-mono text-sm">{voteUrl(event.code)}</p>
        </div>
      </div>
    </div>
  );
}
