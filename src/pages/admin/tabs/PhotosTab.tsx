import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ImagePlus, RefreshCw, Trash2, UploadCloud } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/Modal";
import { Spinner } from "@/components/ui/Spinner";
import { useToast } from "@/components/ui/Toast";
import { toAppError } from "@/lib/errors";
import { adminApi } from "@/services/adminApi";
import {
  deletePhoto,
  matchParticipantByFilename,
  replacePhoto,
  uploadPhoto,
} from "@/services/photoService";
import { signedPhotoUrls } from "@/services/storage";
import type { ParticipantRowDb, PhotoRow } from "@/types/domain";
import { useEventCtx } from "../EventContext";

interface QueueItem {
  id: string;
  file: File;
  status: "waiting" | "processing" | "done" | "duplicate" | "error";
  message?: string;
}

const CONCURRENCY = 3;

export default function PhotosTab() {
  const { event, settings, isAdmin } = useEventCtx();
  const general = settings.access_mode === "general";
  const toast = useToast();
  const locked = !!event.photos_locked_at;
  const [photos, setPhotos] = useState<PhotoRow[] | null>(null);
  const [participants, setParticipants] = useState<ParticipantRowDb[]>([]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [drag, setDrag] = useState(false);
  const [toDelete, setToDelete] = useState<PhotoRow | null>(null);
  const replaceTarget = useRef<PhotoRow | null>(null);
  const replaceInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const [ph, pa] = await Promise.all([
        adminApi.listPhotos(event.id),
        isAdmin ? adminApi.listParticipants(event.id) : Promise.resolve([]),
      ]);
      setPhotos(ph);
      setParticipants(pa);
      setUrls(await signedPhotoUrls(ph.map((p) => p.thumb_path)));
    } catch (e) {
      toast(toAppError(e).message, "error");
    }
  }, [event.id, isAdmin, toast]);
  useEffect(() => void load(), [load]);

  const byParticipant = useMemo(
    () => new Map(participants.map((p) => [p.id, p])),
    [participants],
  );
  const assigned = useMemo(
    () => new Set((photos ?? []).map((p) => p.participant_id).filter(Boolean)),
    [photos],
  );

  const enqueue = (files: FileList | File[]) => {
    const items = [...files].map((file) => ({
      id: crypto.randomUUID(),
      file,
      status: "waiting" as const,
    }));
    setQueue((q) => [...q, ...items]);
    void processQueue(items);
  };

  const processQueue = async (items: QueueItem[]) => {
    const taken = new Set(assigned);
    let idx = 0;
    const update = (id: string, patch: Partial<QueueItem>) =>
      setQueue((q) => q.map((x) => (x.id === id ? { ...x, ...patch } : x)));
    const worker = async () => {
      while (idx < items.length) {
        const item = items[idx++]!;
        update(item.id, { status: "processing" });
        let pid = matchParticipantByFilename(item.file.name, participants);
        if (pid && taken.has(pid)) pid = null;
        if (pid) taken.add(pid);
        const res = await uploadPhoto(event.id, item.file, pid);
        if (res.status === "uploaded")
          update(item.id, {
            status: "done",
            message: pid
              ? `Asociada a ${byParticipant.get(pid)?.internal_code}`
              : "Sin asociar",
          });
        else if (res.status === "duplicate")
          update(item.id, {
            status: "duplicate",
            message: "Archivo idéntico ya cargado (hash SHA-256)",
          });
        else update(item.id, { status: "error", message: res.message });
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    await load();
  };

  if (!photos) return <Spinner className="py-10 text-jungle-900" />;
  const done = queue.filter(
    (q) => q.status !== "waiting" && q.status !== "processing",
  ).length;
  const pct = queue.length ? Math.round((done / queue.length) * 100) : 0;

  return (
    <div className="space-y-4">
      {locked ? (
        <p className="rounded-2xl bg-tropical-400/30 p-3 text-sm font-semibold">
          El concurso inició: las fotografías están congeladas (no se pueden
          agregar, eliminar ni sustituir).
        </p>
      ) : (
        isAdmin && (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDrag(true);
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrag(false);
              enqueue(e.dataTransfer.files);
            }}
            className={`card flex flex-col items-center gap-3 border-4 border-dashed p-8 text-center transition ${drag ? "border-emerald-500 bg-emerald-50" : "border-jungle-800/20"}`}
          >
            <UploadCloud className="size-14 text-emerald-600" />
            <p className="text-lg font-bold">
              Arrastre aquí las fotografías o selecciónelas
            </p>
            <p className="max-w-2xl text-sm text-jungle-800/70">
              JPG, PNG, WEBP o HEIC (iPhone), hasta 30 MB. Se corrige la
              orientación, se eliminan los metadatos EXIF y la geolocalización,
              se generan miniatura, versión para celular (~200 KB) y alta
              resolución, sin recortar ni deformar. Si el nombre del archivo
              contiene el código interno (p. ej. <code>P012.jpg</code>) se
              asocia automáticamente.
            </p>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-2xl bg-emerald-500 px-5 py-3 font-display font-semibold shadow-pop">
              <ImagePlus className="size-5" /> Seleccionar fotografías
              <input
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"
                className="sr-only"
                onChange={(e) => e.target.files && enqueue(e.target.files)}
              />
            </label>
          </div>
        )
      )}

      {queue.length > 0 && (
        <div className="card space-y-2 p-4">
          <div className="flex justify-between text-sm font-bold">
            <span>
              Carga: {done} / {queue.length}
            </span>
            <button
              className="text-jungle-700 underline"
              onClick={() =>
                setQueue((q) =>
                  q.filter(
                    (x) => x.status === "waiting" || x.status === "processing",
                  ),
                )
              }
            >
              Limpiar finalizadas
            </button>
          </div>
          <div
            className="h-3 overflow-hidden rounded-full bg-cream-200"
            role="progressbar"
            aria-valuenow={pct}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div
              className="h-full bg-emerald-500 transition-all"
              style={{ width: `${pct}%` }}
            />
          </div>
          <ul className="max-h-40 overflow-auto text-xs">
            {queue.map((q) => (
              <li key={q.id} className="flex justify-between gap-2 py-0.5">
                <span className="truncate">{q.file.name}</span>
                <span
                  className={`font-bold ${q.status === "error" ? "text-mango-600" : q.status === "duplicate" ? "text-tropical-500" : q.status === "done" ? "text-emerald-700" : ""}`}
                >
                  {
                    {
                      waiting: "En espera",
                      processing: "Procesando…",
                      done: "Cargada",
                      duplicate: "Duplicada",
                      error: "Error",
                    }[q.status]
                  }
                  {q.message ? ` · ${q.message}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="font-bold">
        {photos.length} fotografías ·{" "}
        {photos.filter((p) => !p.participant_id).length} sin asociar
      </p>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
        {photos.map((p) => {
          const owner = p.participant_id
            ? byParticipant.get(p.participant_id)
            : null;
          return (
            <div
              key={p.id}
              className={`card overflow-hidden ${!p.participant_id ? "ring-2 ring-mango-500" : ""}`}
            >
              <div className="flex aspect-[4/3] items-center justify-center bg-jungle-900">
                {urls[p.thumb_path] ? (
                  <img
                    src={urls[p.thumb_path]}
                    alt={p.public_code ?? "Fotografía"}
                    loading="lazy"
                    className="size-full object-contain"
                  />
                ) : (
                  <span className="text-3xl">📷</span>
                )}
              </div>
              <div className="space-y-2 p-3 text-xs">
                <p className="flex justify-between font-bold">
                  <span>
                    {p.public_code ?? "Sin código (se asigna al iniciar)"}
                  </span>
                  <span>{Math.round(p.bytes_mobile / 1024)} KB</span>
                </p>
                {isAdmin ? (
                  <select
                    className="input !px-2 !py-1.5 text-xs"
                    value={p.participant_id ?? ""}
                    disabled={locked}
                    aria-label="Participante asociado"
                    onChange={async (e) => {
                      try {
                        await adminApi.assignPhoto(
                          p.id,
                          e.target.value || null,
                        );
                        await load();
                      } catch (err) {
                        toast(toAppError(err).message, "error");
                      }
                    }}
                  >
                    <option value="">— Sin asociar —</option>
                    {participants
                      .filter(
                        (x) => x.id === p.participant_id || !assigned.has(x.id),
                      )
                      .map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.internal_code} · {x.full_name}
                        </option>
                      ))}
                  </select>
                ) : (
                  <p>{p.participant_id ? "Asociada" : "Sin asociar"}</p>
                )}
                {owner && !owner.family_id && !general && (
                  <p className="font-bold text-mango-600">
                    El participante no tiene familia
                  </p>
                )}
                {isAdmin && !locked && (
                  <div className="flex gap-1">
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={<RefreshCw className="size-3.5" />}
                      onClick={() => {
                        replaceTarget.current = p;
                        replaceInput.current?.click();
                      }}
                    >
                      Reemplazar
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-mango-600"
                      icon={<Trash2 className="size-3.5" />}
                      onClick={() => setToDelete(p)}
                    >
                      Eliminar
                    </Button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <input
        ref={replaceInput}
        type="file"
        className="sr-only"
        accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          const target = replaceTarget.current;
          e.target.value = "";
          if (!f || !target) return;
          const res = await replacePhoto(event.id, target, f);
          if (res.status === "uploaded")
            toast("Fotografía reemplazada", "success");
          else if (res.status === "duplicate")
            toast("Esa imagen ya está cargada en otra fotografía", "error");
          else toast(res.message, "error");
          await load();
        }}
      />
      <ConfirmDialog
        open={!!toDelete}
        title="Eliminar fotografía"
        message="Se eliminará la fotografía y sus versiones del almacenamiento."
        danger
        confirmLabel="Eliminar"
        onConfirm={async () => {
          try {
            await deletePhoto(toDelete!);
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
