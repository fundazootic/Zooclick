import { useCallback, useEffect, useState } from "react";
import { Download, KeyRound, Printer, Repeat2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog, Modal } from "@/components/ui/Modal";
import { Spinner } from "@/components/ui/Spinner";
import { useToast } from "@/components/ui/Toast";
import { InstitutionLogo, ZooClickMark } from "@/components/brand/Logo";
import { useQrDataUrl } from "@/components/game/QrCode";
import { buildCsv, downloadText } from "@/lib/csv";
import { voteUrl } from "@/lib/env";
import { toAppError } from "@/lib/errors";
import { adminApi, type GeneratedCode } from "@/services/adminApi";
import type { FamilyStatus } from "@/types/domain";
import { useEventCtx } from "../EventContext";

const CODE_STATUS: Record<FamilyStatus["code_status"], string> = {
  none: "Sin código",
  active: "Código sin usar",
  used: "Activado",
  revoked: "Revocado",
};

export default function CodesTab() {
  const { event, settings } = useEventCtx();
  const general = settings.access_mode === "general";
  const toast = useToast();
  const [rows, setRows] = useState<FamilyStatus[] | null>(null);
  const [generated, setGenerated] = useState<GeneratedCode[]>([]);
  const [busy, setBusy] = useState(false);
  const [regenAsk, setRegenAsk] = useState(false);
  const [transfer, setTransfer] = useState<FamilyStatus | null>(null);
  const [transferCode, setTransferCode] = useState<{
    label: string;
    code: string;
  } | null>(null);
  const canGenerate = event.status === "DRAFT" || event.status === "LOBBY";

  const load = useCallback(async () => {
    try {
      setRows(await adminApi.familyStatus(event.id));
    } catch (e) {
      toast(toAppError(e).message, "error");
    }
  }, [event.id, toast]);
  useEffect(() => {
    void load();
    const id = window.setInterval(load, 5000);
    return () => window.clearInterval(id);
  }, [load]);

  const generate = async (mode: "missing" | "unused") => {
    setBusy(true);
    try {
      const codes = await adminApi.generateCodes(event.id, mode);
      setGenerated(codes);
      toast(
        codes.length
          ? `${codes.length} códigos generados. Descárguelos o imprímalos ahora.`
          : "No hay familias pendientes de código.",
        codes.length ? "success" : "info",
      );
      await load();
    } catch (e) {
      toast(toAppError(e).message, "error");
    } finally {
      setBusy(false);
    }
  };

  if (!rows) return <Spinner className="py-10 text-jungle-900" />;

  return (
    <div className="space-y-4">
      {general && (
        <div className="no-print card space-y-2 border-4 border-emerald-400 p-5">
          <h2 className="text-xl font-bold">
            Este evento usa el código general
          </h2>
          <p className="text-sm">
            No necesita generar ni repartir códigos: todos entran escaneando el
            QR de la pantalla o escribiendo el código del evento{" "}
            <strong className="font-mono">{event.code}</strong> en{" "}
            <code>{voteUrl(event.code)}</code>. La tabla de abajo muestra quién
            se ha conectado. Si prefiere tarjetas individuales, cambie el modo
            en <strong>Configuración → Ingreso de participantes</strong> antes
            de iniciar.
          </p>
        </div>
      )}
      <div
        className={`no-print card space-y-3 p-5 ${general ? "opacity-60" : ""}`}
      >
        <h2 className="flex items-center gap-2 text-xl font-bold">
          <KeyRound /> Códigos de acceso por familia
        </h2>
        <p className="text-sm">
          Cada familia recibe un código aleatorio criptográfico de un solo uso
          (formato <code>ZOO-XXXXXX</code>). Por seguridad, el sistema solo
          guarda una huella (hash) del código:{" "}
          <strong>los códigos se muestran una única vez</strong>. Descargue o
          imprima las tarjetas inmediatamente después de generarlos.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={!canGenerate}
            loading={busy}
            onClick={() => void generate("missing")}
          >
            Generar códigos faltantes
          </Button>
          <Button
            variant="secondary"
            disabled={!canGenerate}
            onClick={() => setRegenAsk(true)}
          >
            Regenerar códigos no usados
          </Button>
        </div>
        {!canGenerate && (
          <p className="text-sm font-semibold">
            Los códigos solo se generan antes del inicio. Use "Transferir" para
            cambios de dispositivo.
          </p>
        )}
      </div>

      {generated.length > 0 && (
        <div className="no-print card space-y-3 border-4 border-tropical-400 p-5">
          <p className="font-bold">
            {generated.length} códigos recién generados — guárdelos ahora; no
            podrán volver a mostrarse.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              icon={<Printer className="size-4" />}
              onClick={() => window.print()}
            >
              Imprimir tarjetas
            </Button>
            <Button
              variant="secondary"
              icon={<Download className="size-4" />}
              onClick={() =>
                downloadText(
                  `codigos-${event.code}.csv`,
                  buildCsv(
                    ["Familia", "Código de acceso", "Enlace"],
                    generated.map((g) => [
                      g.label,
                      g.access_code,
                      voteUrl(event.code),
                    ]),
                  ),
                )
              }
            >
              Descargar CSV
            </Button>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {generated.map((g) => (
              <div
                key={g.family_id}
                className="rounded-xl bg-cream-100 p-2 text-sm"
              >
                {g.label}:{" "}
                <strong className="font-mono">{g.access_code}</strong>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="no-print card overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-cream-200 text-xs uppercase">
            <tr>
              <th className="p-3">Familia</th>
              <th className="p-3">Seudónimo</th>
              <th className="p-3">Código</th>
              <th className="p-3">Conexión</th>
              <th className="p-3">Votante habilitado</th>
              <th className="p-3">Niños</th>
              <th className="p-3 text-right">Recuperación</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.family_id} className="border-t border-jungle-900/10">
                <td className="p-3 font-semibold">{r.label}</td>
                <td className="p-3 font-mono text-xs">{r.pseudonym}</td>
                <td className="p-3">{CODE_STATUS[r.code_status]}</td>
                <td className="p-3">
                  <span
                    className={`inline-flex items-center gap-1 font-bold ${r.connected ? "text-emerald-700" : "text-jungle-800/50"}`}
                  >
                    <span
                      className={`size-2 rounded-full ${r.connected ? "bg-emerald-500" : "bg-jungle-800/30"}`}
                    />
                    {r.connected ? "Conectada" : r.activated ? "Inactiva" : "—"}
                  </span>
                </td>
                <td className="p-3">{r.eligible ? "Sí" : "—"}</td>
                <td className="p-3">{r.participants}</td>
                <td className="p-3 text-right">
                  {event.status !== "FINISHED" &&
                    (r.code_status === "used" ||
                      r.activated ||
                      !canGenerate) && (
                      <Button
                        size="sm"
                        variant="secondary"
                        icon={<Repeat2 className="size-4" />}
                        onClick={() => setTransfer(r)}
                      >
                        Transferir
                      </Button>
                    )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <PrintableCards
        eventName={event.name}
        eventCode={event.code}
        codes={
          transferCode
            ? [
                {
                  family_id: "x",
                  label: transferCode.label,
                  access_code: transferCode.code,
                },
              ]
            : generated
        }
      />

      <ConfirmDialog
        open={regenAsk}
        title="Regenerar códigos no usados"
        message="Los códigos anteriores que aún no se han usado dejarán de funcionar. Las familias ya conectadas no se ven afectadas."
        confirmLabel="Regenerar"
        danger
        onConfirm={() => generate("unused")}
        onClose={() => setRegenAsk(false)}
      />
      <ConfirmDialog
        open={!!transfer}
        title="Transferir sesión a otro dispositivo"
        message={`Se cerrará la sesión actual de ${transfer?.label} y se emitirá un nuevo código de un solo uso. Sus votos se conservan. Verifique la identidad de la familia antes de continuar.`}
        confirmLabel="Emitir código de transferencia"
        onConfirm={async () => {
          try {
            const code = await adminApi.transferFamily(transfer!.family_id);
            setTransferCode({ label: transfer!.label, code });
            await load();
          } catch (e) {
            toast(toAppError(e).message, "error");
          }
        }}
        onClose={() => setTransfer(null)}
      />
      <Modal
        open={!!transferCode}
        title="Código de transferencia"
        onClose={() => setTransferCode(null)}
      >
        <div className="space-y-4 text-center">
          <p>{transferCode?.label}</p>
          <p className="font-mono text-4xl font-bold tracking-widest">
            {transferCode?.code}
          </p>
          <p className="text-sm">
            Entréguelo a la familia: debe ingresarlo en el nuevo celular. Solo
            funciona una vez.
          </p>
          <Button
            icon={<Printer className="size-4" />}
            onClick={() => window.print()}
          >
            Imprimir tarjeta
          </Button>
        </div>
      </Modal>
    </div>
  );
}

/** Tarjetas imprimibles: QR general del evento + código individual + instrucciones. */
function PrintableCards({
  eventName,
  eventCode,
  codes,
}: {
  eventName: string;
  eventCode: string;
  codes: GeneratedCode[];
}) {
  const url = voteUrl(eventCode);
  const qr = useQrDataUrl(url, 400);
  if (!codes.length) return null;
  return (
    <div className="print-only">
      <div
        style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6mm" }}
      >
        {codes.map((c) => (
          <div
            key={c.family_id + c.access_code}
            style={{
              border: "2px dashed #146c43",
              borderRadius: 16,
              padding: "5mm",
              breakInside: "avoid",
              color: "#052e1c",
              fontFamily: "Nunito, sans-serif",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <InstitutionLogo tone="verde" className="h-10" />
              <ZooClickMark className="size-10" />
              <div>
                <div
                  style={{
                    fontFamily: "Fredoka, sans-serif",
                    fontSize: 20,
                    fontWeight: 700,
                  }}
                >
                  ZooClick – La foto más divertida
                </div>
                <div style={{ fontSize: 11 }}>{eventName}</div>
              </div>
            </div>
            <div
              style={{
                display: "flex",
                gap: 10,
                marginTop: 8,
                alignItems: "center",
              }}
            >
              {qr && (
                <img
                  src={qr}
                  alt="QR de ingreso"
                  style={{ width: "32mm", height: "32mm" }}
                />
              )}
              <div style={{ fontSize: 11, lineHeight: 1.35 }}>
                <div>
                  <strong>Familia:</strong> {c.label}
                </div>
                <div
                  style={{
                    fontFamily: "monospace",
                    fontSize: 22,
                    fontWeight: 800,
                    letterSpacing: 2,
                    margin: "4px 0",
                  }}
                >
                  {c.access_code}
                </div>
                <div>1. Escanea el QR con tu celular.</div>
                <div>2. Escribe este código (funciona una sola vez).</div>
                <div>3. ¡Califica cada foto del 1 al 5!</div>
                <div style={{ fontSize: 9, marginTop: 4 }}>{url}</div>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
