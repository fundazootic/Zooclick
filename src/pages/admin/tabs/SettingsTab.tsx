import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { Lock, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { InstitutionLogo } from "@/components/brand/Logo";
import { toAppError } from "@/lib/errors";
import { adminApi } from "@/services/adminApi";
import { removeLogo, removeStorage, uploadLogo } from "@/services/photoService";
import type { EventSettingsRow } from "@/types/domain";
import { useEventCtx } from "../EventContext";

type NumKey =
  | "vote_seconds"
  | "transition_seconds"
  | "countdown_seconds"
  | "min_participation_pct"
  | "max_extensions_per_round"
  | "extension_seconds"
  | "data_retention_days";

const NUMBERS: {
  key: NumKey;
  label: string;
  min: number;
  max: number;
  suffix: string;
  rule: boolean;
}[] = [
  {
    key: "vote_seconds",
    label: "Tiempo de votación",
    min: 5,
    max: 120,
    suffix: "s",
    rule: true,
  },
  {
    key: "transition_seconds",
    label: "Tiempo de transición",
    min: 1,
    max: 30,
    suffix: "s",
    rule: true,
  },
  {
    key: "countdown_seconds",
    label: "Cuenta regresiva inicial",
    min: 3,
    max: 30,
    suffix: "s",
    rule: true,
  },
  {
    key: "min_participation_pct",
    label: "Participación mínima por fotografía",
    min: 0,
    max: 100,
    suffix: "%",
    rule: true,
  },
  {
    key: "max_extensions_per_round",
    label: "Extensiones permitidas por ronda",
    min: 0,
    max: 5,
    suffix: "",
    rule: true,
  },
  {
    key: "extension_seconds",
    label: "Duración de cada extensión",
    min: 5,
    max: 60,
    suffix: "s",
    rule: true,
  },
  {
    key: "data_retention_days",
    label: "Conservación de fotos y datos tras el evento",
    min: 1,
    max: 365,
    suffix: "días",
    rule: false,
  },
];

const BOOLS: {
  key: keyof EventSettingsRow;
  label: string;
  rule: boolean;
  help: string;
}[] = [
  {
    key: "allow_early_close",
    label: "Cierre anticipado cuando todos votaron",
    rule: true,
    help: "Solo si el 100 % de los votantes habilitados ya calificó.",
  },
  {
    key: "repeat_pending_at_end",
    label: "Repetir rondas pendientes al final",
    rule: true,
    help: "Regla de repetición para rondas con participación insuficiente.",
  },
  {
    key: "tiebreak_draw_enabled",
    label: "Sorteo público si persiste el empate",
    rule: true,
    help: "Debe anunciarse antes del concurso.",
  },
  {
    key: "auto_advance",
    label: "Avance automático entre fotografías",
    rule: false,
    help: "Puede cambiarse durante el concurso.",
  },
  { key: "sounds_enabled", label: "Sonidos y efectos", rule: false, help: "" },
  {
    key: "music_enabled",
    label: "Música ambiental en la sala de espera",
    rule: false,
    help: "",
  },
];

export default function SettingsTab() {
  const { event, settings, reload, isAdmin } = useEventCtx();
  const toast = useToast();
  const navigate = useNavigate();
  const locked = !!event.photos_locked_at;
  const [info, setInfo] = useState({
    name: event.name,
    description: event.description,
    event_date: event.event_date ?? "",
  });
  const [form, setForm] = useState<EventSettingsRow>(settings);
  const [busy, setBusy] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  useEffect(() => setForm(settings), [settings]);

  const save = async () => {
    setBusy(true);
    try {
      if (isAdmin)
        await adminApi.updateEvent(event.id, {
          name: info.name,
          description: info.description,
          event_date: info.event_date || null,
        });
      const patch: Partial<EventSettingsRow> = {};
      for (const n of NUMBERS)
        if (!locked || !n.rule) patch[n.key] = Number(form[n.key]);
      for (const b of BOOLS)
        if (!locked || !b.rule)
          (patch as Record<string, unknown>)[b.key] = form[b.key];
      patch.animations_level = form.animations_level;
      // Campos de la migración 0007 (solo si el servidor ya los tiene).
      if (form.access_mode !== undefined && !locked)
        patch.access_mode = form.access_mode;
      if (form.ask_voter_name !== undefined)
        patch.ask_voter_name = form.ask_voter_name;
      await adminApi.updateSettings(event.id, patch);
      toast("Configuración guardada", "success");
      await reload();
    } catch (e) {
      toast(toAppError(e).message, "error");
    } finally {
      setBusy(false);
    }
  };

  const totalMinutes = Math.round(
    ((form.vote_seconds + form.transition_seconds) * 80) / 60,
  );
  const finishedAgo = event.status === "FINISHED";

  return (
    <div className="space-y-6">
      <div className="card space-y-4 p-5">
        <h2 className="text-xl font-bold">Información del evento</h2>
        <div className="grid gap-4 md:grid-cols-2">
          <label className="block">
            <span className="label">Nombre</span>
            <input
              className="input"
              value={info.name}
              disabled={!isAdmin}
              onChange={(e) => setInfo({ ...info, name: e.target.value })}
            />
          </label>
          <label className="block">
            <span className="label">Fecha</span>
            <input
              className="input"
              type="date"
              value={info.event_date}
              disabled={!isAdmin}
              onChange={(e) => setInfo({ ...info, event_date: e.target.value })}
            />
          </label>
          <label className="block md:col-span-2">
            <span className="label">Descripción</span>
            <textarea
              className="input"
              rows={2}
              value={info.description}
              disabled={!isAdmin}
              onChange={(e) =>
                setInfo({ ...info, description: e.target.value })
              }
            />
          </label>
        </div>
        {isAdmin && (
          <div className="flex flex-wrap items-center gap-4">
            <div className="rounded-2xl bg-jungle-900 p-3">
              <InstitutionLogo path={event.logo_path} className="h-16" />
            </div>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-cream-200 px-3 py-2 text-sm font-bold">
              <Upload className="size-4" /> Cambiar logotipo (opcional; por
              defecto se usa el de la Fundación)
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="sr-only"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  try {
                    const path = await uploadLogo(event.id, f);
                    await adminApi.updateEvent(event.id, { logo_path: path });
                    toast("Logotipo actualizado", "success");
                    await reload();
                  } catch (err) {
                    toast(toAppError(err).message, "error");
                  }
                }}
              />
            </label>
          </div>
        )}
      </div>

      {form.access_mode !== undefined && (
        <div className="card space-y-4 p-5">
          <h2 className="text-xl font-bold">Ingreso de participantes</h2>
          <div className="grid gap-3 md:grid-cols-2">
            {(
              [
                [
                  "general",
                  "Código general del evento (recomendado)",
                  "Todos escanean el mismo QR o escriben el código del evento y entran con un toque. No hay que imprimir ni repartir códigos.",
                ],
                [
                  "family_codes",
                  "Código individual por familia",
                  "Cada familia recibe una tarjeta con un código ZOO-XXXXXX de un solo uso. Permite impedir que una familia califique la foto de su propio niño.",
                ],
              ] as const
            ).map(([value, title, help]) => (
              <label
                key={value}
                className={`flex cursor-pointer items-start gap-3 rounded-2xl p-3 ${form.access_mode === value ? "bg-emerald-100 ring-2 ring-emerald-500" : "bg-cream-100"}`}
              >
                <input
                  type="radio"
                  name="access_mode"
                  className="mt-1"
                  checked={form.access_mode === value}
                  disabled={locked || !isAdmin}
                  onChange={() => setForm({ ...form, access_mode: value })}
                />
                <span>
                  <span className="flex items-center gap-1 font-bold">
                    {locked && <Lock className="size-3" />} {title}
                  </span>
                  <span className="text-xs text-jungle-800/70">{help}</span>
                </span>
              </label>
            ))}
          </div>
          {form.access_mode === "general" && (
            <label className="flex items-start gap-3 rounded-2xl bg-cream-100 p-3">
              <input
                type="checkbox"
                className="mt-1"
                checked={!!form.ask_voter_name}
                disabled={!isAdmin}
                onChange={(e) =>
                  setForm({ ...form, ask_voter_name: e.target.checked })
                }
              />
              <span>
                <span className="block font-bold">
                  Pedir el nombre al ingresar
                </span>
                <span className="text-xs text-jungle-800/70">
                  Desactivado: cada persona entra con un toque y aparece como
                  “Participante 1, 2, 3…”. Activado: escribe su nombre antes de
                  entrar a la sala (aparece en el panel y en los reportes de
                  auditoría; nunca en la pantalla gigante).
                </span>
              </span>
            </label>
          )}
          <div className="flex justify-end">
            <Button loading={busy} onClick={() => void save()}>
              Guardar cambios
            </Button>
          </div>
        </div>
      )}

      <div className="card space-y-4 p-5">
        <h2 className="text-xl font-bold">Reglas, tiempos y experiencia</h2>
        {locked && (
          <p className="flex items-center gap-2 rounded-xl bg-tropical-400/30 p-3 text-sm font-semibold">
            <Lock className="size-4" /> El concurso inició: las reglas marcadas
            con candado quedaron fijadas para garantizar la equidad.
          </p>
        )}
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {NUMBERS.map((n) => (
            <label key={n.key} className="block">
              <span className="label flex items-center gap-1">
                {n.rule && locked && <Lock className="size-3" />} {n.label}
              </span>
              <div className="flex items-center gap-2">
                <input
                  className="input"
                  type="number"
                  min={n.min}
                  max={n.max}
                  value={form[n.key]}
                  disabled={(n.rule && locked) || !isAdmin}
                  onChange={(e) =>
                    setForm({ ...form, [n.key]: Number(e.target.value) })
                  }
                />
                <span className="text-sm font-bold">{n.suffix}</span>
              </div>
            </label>
          ))}
        </div>
        <p className="text-sm text-jungle-800/70">
          Con 80 fotografías, la votación y transiciones durarán aproximadamente{" "}
          {totalMinutes} minutos (sin introducción, pausas, desempates ni
          premiación).
        </p>
        <div className="grid gap-3 md:grid-cols-2">
          {BOOLS.map((b) => (
            <label
              key={b.key}
              className="flex items-start gap-3 rounded-2xl bg-cream-100 p-3"
            >
              <input
                type="checkbox"
                className="mt-1"
                checked={Boolean(form[b.key])}
                disabled={
                  (b.rule && locked) ||
                  (!isAdmin &&
                    b.key !== "auto_advance" &&
                    b.key !== "sounds_enabled" &&
                    b.key !== "music_enabled")
                }
                onChange={(e) =>
                  setForm({ ...form, [b.key]: e.target.checked })
                }
              />
              <span>
                <span className="flex items-center gap-1 font-bold">
                  {b.rule && locked && <Lock className="size-3" />} {b.label}
                </span>
                {b.help && (
                  <span className="text-xs text-jungle-800/70">{b.help}</span>
                )}
              </span>
            </label>
          ))}
          <label className="flex items-center gap-3 rounded-2xl bg-cream-100 p-3">
            <span className="font-bold">Animaciones</span>
            <select
              className="input !w-auto"
              value={form.animations_level}
              onChange={(e) =>
                setForm({
                  ...form,
                  animations_level: e.target.value as "full" | "reduced",
                })
              }
            >
              <option value="full">Completas</option>
              <option value="reduced">Reducidas</option>
            </select>
          </label>
        </div>
        <div className="flex justify-end">
          <Button loading={busy} onClick={() => void save()}>
            Guardar cambios
          </Button>
        </div>
      </div>

      {isAdmin && (
        <div className="card space-y-3 border-2 border-mango-500 p-5">
          <h2 className="text-xl font-bold text-mango-600">
            Eliminación segura de datos
          </h2>
          <p className="text-sm">
            Elimina definitivamente el evento, participantes, familias, votos,
            auditoría y todas las fotografías del almacenamiento. Plazo de
            conservación configurado: {settings.data_retention_days} días
            después del evento.
            {finishedAgo &&
              " Descargue antes los reportes que necesite conservar."}
          </p>
          <Button
            variant="danger"
            icon={<Trash2 className="size-4" />}
            onClick={() => setDeleteOpen(true)}
          >
            Eliminar evento y datos
          </Button>
        </div>
      )}

      <ConfirmDialog
        open={deleteOpen}
        title="Eliminar evento definitivamente"
        message="Esta acción es irreversible. Solo puede realizarse antes de iniciar o después de finalizar el concurso (o en demostraciones)."
        requireText={event.code}
        confirmLabel="Eliminar definitivamente"
        danger
        onConfirm={async () => {
          try {
            const res = await adminApi.deleteEvent(event.id, event.code);
            await removeStorage(res.storage_paths).catch(() => undefined);
            await removeLogo(res.logo_path).catch(() => undefined);
            toast("Evento y datos eliminados", "success");
            navigate("/admin");
          } catch (e) {
            toast(toAppError(e).message, "error");
          }
        }}
        onClose={() => setDeleteOpen(false)}
      />
    </div>
  );
}
