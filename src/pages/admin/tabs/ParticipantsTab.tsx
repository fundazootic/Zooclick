import { useCallback, useEffect, useMemo, useState } from "react";
import { Download, Pencil, Plus, Trash2, Upload, Users } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog, Modal } from "@/components/ui/Modal";
import { Spinner } from "@/components/ui/Spinner";
import { useToast } from "@/components/ui/Toast";
import {
  downloadText,
  parseParticipantsCsv,
  PARTICIPANTS_TEMPLATE,
  type ParseResult,
} from "@/lib/csv";
import { toAppError } from "@/lib/errors";
import { adminApi } from "@/services/adminApi";
import type { FamilyRow, ParticipantRowDb } from "@/types/domain";
import { useEventCtx } from "../EventContext";

export default function ParticipantsTab() {
  const { event, settings } = useEventCtx();
  const general = settings.access_mode === "general";
  const toast = useToast();
  const locked = !!event.photos_locked_at;
  const [participants, setParticipants] = useState<ParticipantRowDb[] | null>(
    null,
  );
  const [families, setFamilies] = useState<FamilyRow[]>([]);
  const [editing, setEditing] = useState<ParticipantRowDb | "new" | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [familyOpen, setFamilyOpen] = useState(false);
  const [toDelete, setToDelete] = useState<ParticipantRowDb | null>(null);
  const [filter, setFilter] = useState("");

  const load = useCallback(async () => {
    try {
      const [p, f] = await Promise.all([
        adminApi.listParticipants(event.id),
        adminApi.listFamilies(event.id),
      ]);
      setParticipants(p);
      setFamilies(f);
    } catch (e) {
      toast(toAppError(e).message, "error");
    }
  }, [event.id, toast]);
  useEffect(() => void load(), [load]);

  const famName = useMemo(
    () => new Map(families.map((f) => [f.id, f.label])),
    [families],
  );
  if (!participants) return <Spinner className="py-10 text-jungle-900" />;
  const shown = participants.filter((p) =>
    `${p.full_name} ${p.internal_code} ${famName.get(p.family_id ?? "") ?? ""}`
      .toLowerCase()
      .includes(filter.toLowerCase()),
  );

  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <p className="font-bold">
            {participants.length} participantes · {families.length} familias
          </p>
          <p className="text-sm text-jungle-800/70">
            Solo se registran nombre, código interno, familia y autorización de
            nombre. No se solicitan documentos, teléfonos ni correos.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            icon={<Users className="size-4" />}
            onClick={() => setFamilyOpen(true)}
          >
            Familias
          </Button>
          {!locked && (
            <>
              <Button
                variant="secondary"
                icon={<Upload className="size-4" />}
                onClick={() => setImportOpen(true)}
              >
                Importar CSV
              </Button>
              <Button
                icon={<Plus className="size-4" />}
                onClick={() => setEditing("new")}
              >
                Agregar
              </Button>
            </>
          )}
        </div>
      </div>
      {locked && (
        <p className="rounded-2xl bg-tropical-400/30 p-3 text-sm font-semibold">
          El concurso inició: solo puede modificarse la autorización para
          revelar nombres.
        </p>
      )}
      <input
        className="input"
        placeholder="Buscar por nombre, código o familia…"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
      />
      <div className="card overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-cream-200 text-xs uppercase">
            <tr>
              <th className="p-3">Código</th>
              <th className="p-3">Nombre</th>
              <th className="p-3">Familia</th>
              <th className="p-3">¿Revelar nombre en premiación?</th>
              <th className="p-3 text-right">Acciones</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((p) => (
              <tr key={p.id} className="border-t border-jungle-900/10">
                <td className="p-3 font-mono font-bold">{p.internal_code}</td>
                <td className="p-3">{p.full_name}</td>
                <td className="p-3">
                  {p.family_id ? (
                    famName.get(p.family_id)
                  ) : (
                    <span
                      className={
                        general
                          ? "text-jungle-800/50"
                          : "font-bold text-mango-600"
                      }
                    >
                      Sin familia
                    </span>
                  )}
                </td>
                <td className="p-3">
                  <label className="inline-flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={p.reveal_name_authorized}
                      onChange={async (e) => {
                        try {
                          await adminApi.updateParticipant(p.id, {
                            reveal_name_authorized: e.target.checked,
                          });
                          await load();
                        } catch (err) {
                          toast(toAppError(err).message, "error");
                        }
                      }}
                    />
                    {p.reveal_name_authorized ? "Autorizado" : "No autorizado"}
                  </label>
                </td>
                <td className="p-3 text-right">
                  {!locked && (
                    <div className="inline-flex gap-1">
                      <button
                        className="rounded-lg p-2 hover:bg-cream-200"
                        onClick={() => setEditing(p)}
                        aria-label={`Editar ${p.full_name}`}
                      >
                        <Pencil className="size-4" />
                      </button>
                      <button
                        className="rounded-lg p-2 text-mango-600 hover:bg-cream-200"
                        onClick={() => setToDelete(p)}
                        aria-label={`Eliminar ${p.full_name}`}
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
            {shown.length === 0 && (
              <tr>
                <td colSpan={5} className="p-6 text-center text-jungle-800/60">
                  Sin participantes.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <ParticipantModal
        value={editing}
        families={families}
        eventId={event.id}
        onClose={() => setEditing(null)}
        onSaved={async () => {
          setEditing(null);
          await load();
        }}
      />
      <ImportModal
        open={importOpen}
        eventId={event.id}
        onClose={() => setImportOpen(false)}
        onDone={load}
      />
      <FamiliesModal
        open={familyOpen}
        eventId={event.id}
        families={families}
        locked={locked}
        onClose={() => setFamilyOpen(false)}
        onChanged={load}
      />
      <ConfirmDialog
        open={!!toDelete}
        title="Eliminar participante"
        message={`¿Eliminar a ${toDelete?.full_name}? Su fotografía quedará sin asociar.`}
        danger
        confirmLabel="Eliminar"
        onConfirm={async () => {
          try {
            await adminApi.deleteParticipant(toDelete!.id);
            await load();
          } catch (e) {
            toast(toAppError(e).message, "error");
          }
        }}
        onClose={() => setToDelete(null)}
      />
    </div>
  );
}

function ParticipantModal({
  value,
  families,
  eventId,
  onClose,
  onSaved,
}: {
  value: ParticipantRowDb | "new" | null;
  families: FamilyRow[];
  eventId: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const toast = useToast();
  const editing = value && value !== "new" ? value : null;
  const [form, setForm] = useState({
    full_name: "",
    internal_code: "",
    family_id: "",
    new_family: "",
    reveal_name_authorized: false,
  });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (editing)
      setForm({
        full_name: editing.full_name,
        internal_code: editing.internal_code,
        family_id: editing.family_id ?? "",
        new_family: "",
        reveal_name_authorized: editing.reveal_name_authorized,
      });
    else
      setForm({
        full_name: "",
        internal_code: "",
        family_id: "",
        new_family: "",
        reveal_name_authorized: false,
      });
  }, [value, editing]);

  return (
    <Modal
      open={!!value}
      title={editing ? "Editar participante" : "Nuevo participante"}
      onClose={onClose}
    >
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!/^[A-Za-z0-9_-]{1,32}$/.test(form.internal_code)) {
            toast(
              "Código interno inválido: solo letras, números, - y _",
              "error",
            );
            return;
          }
          setBusy(true);
          try {
            let familyId = form.family_id || null;
            if (form.family_id === "__new") {
              const f = await adminApi.createFamily(eventId, form.new_family);
              familyId = f.id;
            }
            const row = {
              full_name: form.full_name.trim(),
              internal_code: form.internal_code.trim(),
              family_id: familyId,
              reveal_name_authorized: form.reveal_name_authorized,
            };
            if (editing) await adminApi.updateParticipant(editing.id, row);
            else
              await adminApi.createParticipant({ ...row, event_id: eventId });
            await onSaved();
          } catch (err) {
            toast(toAppError(err).message, "error");
          } finally {
            setBusy(false);
          }
        }}
      >
        <label className="block">
          <span className="label">Nombre del niño o niña</span>
          <input
            className="input"
            value={form.full_name}
            maxLength={120}
            onChange={(e) => setForm({ ...form, full_name: e.target.value })}
            required
          />
        </label>
        <label className="block">
          <span className="label">Código interno</span>
          <input
            className="input font-mono"
            value={form.internal_code}
            maxLength={32}
            onChange={(e) =>
              setForm({ ...form, internal_code: e.target.value })
            }
            required
          />
        </label>
        <label className="block">
          <span className="label">Familia</span>
          <select
            className="input"
            value={form.family_id}
            onChange={(e) => setForm({ ...form, family_id: e.target.value })}
          >
            <option value="">— Sin familia —</option>
            {families.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
            <option value="__new">+ Nueva familia…</option>
          </select>
        </label>
        {form.family_id === "__new" && (
          <label className="block">
            <span className="label">Nombre de la nueva familia</span>
            <input
              className="input"
              value={form.new_family}
              maxLength={80}
              onChange={(e) => setForm({ ...form, new_family: e.target.value })}
              required
            />
          </label>
        )}
        <label className="flex items-center gap-2 font-semibold">
          <input
            type="checkbox"
            checked={form.reveal_name_authorized}
            onChange={(e) =>
              setForm({ ...form, reveal_name_authorized: e.target.checked })
            }
          />
          Autoriza revelar el nombre durante la premiación
        </label>
        <div className="flex justify-end">
          <Button type="submit" loading={busy}>
            Guardar
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function ImportModal({
  open,
  eventId,
  onClose,
  onDone,
}: {
  open: boolean;
  eventId: string;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const toast = useToast();
  const [result, setResult] = useState<ParseResult | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) setResult(null);
  }, [open]);
  return (
    <Modal
      open={open}
      title="Importar participantes (CSV)"
      onClose={onClose}
      wide
    >
      <div className="space-y-4">
        <p className="text-sm">
          Columnas: <code>nombre</code>, <code>codigo</code>,{" "}
          <code>familia</code>, <code>autoriza_nombre</code> (si/no). Separador
          coma o punto y coma. La columna
          <code>familia</code> es opcional (con el código general del evento
          puede dejarse vacía); si se llena, las familias inexistentes se crean
          automáticamente. Un código existente se actualiza.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            size="sm"
            icon={<Download className="size-4" />}
            onClick={() =>
              downloadText("plantilla-participantes.csv", PARTICIPANTS_TEMPLATE)
            }
          >
            Descargar plantilla
          </Button>
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-emerald-500 px-3 py-1.5 text-sm font-bold">
            <Upload className="size-4" /> Seleccionar archivo
            <input
              type="file"
              accept=".csv,text/csv"
              className="sr-only"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                if (f.size > 1024 * 1024) {
                  toast("El archivo CSV no debe superar 1 MB", "error");
                  return;
                }
                setResult(parseParticipantsCsv(await f.text()));
              }}
            />
          </label>
        </div>
        {result && (
          <div className="space-y-2">
            <p className="font-bold">
              {result.rows.length} filas válidas · {result.errors.length} con
              errores
            </p>
            {result.errors.length > 0 && (
              <ul className="max-h-40 overflow-auto rounded-xl bg-mango-500/10 p-3 text-sm text-mango-600">
                {result.errors.map((e, i) => (
                  <li key={i}>
                    Línea {e.line}: {e.message}
                  </li>
                ))}
              </ul>
            )}
            <div className="max-h-60 overflow-auto rounded-xl border text-sm">
              <table className="w-full">
                <tbody>
                  {result.rows.slice(0, 100).map((r) => (
                    <tr key={r.internal_code} className="border-b">
                      <td className="p-2 font-mono">{r.internal_code}</td>
                      <td className="p-2">{r.full_name}</td>
                      <td className="p-2">{r.family_label}</td>
                      <td className="p-2">
                        {r.reveal_name_authorized ? "Autoriza" : "No autoriza"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex justify-end">
              <Button
                disabled={result.rows.length === 0}
                loading={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const r = await adminApi.importParticipants(
                      eventId,
                      result.rows,
                    );
                    toast(
                      `${r.participants} participantes importados (${r.familiesCreated} familias nuevas)`,
                      "success",
                    );
                    await onDone();
                    onClose();
                  } catch (e) {
                    toast(toAppError(e).message, "error");
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Importar {result.rows.length} participantes
              </Button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

function FamiliesModal({
  open,
  eventId,
  families,
  locked,
  onClose,
  onChanged,
}: {
  open: boolean;
  eventId: string;
  families: FamilyRow[];
  locked: boolean;
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const toast = useToast();
  const [label, setLabel] = useState("");
  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      await onChanged();
    } catch (e) {
      toast(toAppError(e).message, "error");
    }
  };
  return (
    <Modal
      open={open}
      title="Familias (identidades de votación)"
      onClose={onClose}
    >
      <div className="space-y-3">
        {!locked && (
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void act(() => adminApi.createFamily(eventId, label)).then(() =>
                setLabel(""),
              );
            }}
          >
            <input
              className="input"
              placeholder="Nombre de la familia"
              value={label}
              maxLength={80}
              onChange={(e) => setLabel(e.target.value)}
              required
            />
            <Button type="submit">Agregar</Button>
          </form>
        )}
        <ul className="max-h-96 divide-y overflow-auto">
          {families.map((f) => (
            <li
              key={f.id}
              className="flex items-center justify-between gap-2 py-2"
            >
              <span>
                {f.label}{" "}
                <span className="font-mono text-xs text-jungle-800/60">
                  {f.pseudonym}
                </span>
              </span>
              {!locked && (
                <button
                  className="rounded-lg p-2 text-mango-600 hover:bg-cream-200"
                  aria-label={`Eliminar ${f.label}`}
                  onClick={() => void act(() => adminApi.deleteFamily(f.id))}
                >
                  <Trash2 className="size-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>
    </Modal>
  );
}
