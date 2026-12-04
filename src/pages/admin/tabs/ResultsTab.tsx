import { useEffect, useState } from "react";
import { Download, FileSpreadsheet, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";
import { useToast } from "@/components/ui/Toast";
import { downloadText } from "@/lib/csv";
import { toAppError } from "@/lib/errors";
import { CRITERION_LABELS, type Criterion } from "@/lib/ranking/engine";
import { adminApi, type ExportResults } from "@/services/adminApi";
import {
  auditActionsCsv,
  auditVotesCsv,
  publicSummaryCsv,
  resultsCsv,
} from "@/services/reportService";
import { useEventCtx } from "../EventContext";

export default function ResultsTab() {
  const { event, settings } = useEventCtx();
  const toast = useToast();
  const [data, setData] = useState<ExportResults | null>(null);
  const [authorized, setAuthorized] = useState<Map<string, string>>(new Map());
  const [state, setState] = useState<"loading" | "ready" | "pending">(
    "loading",
  );

  useEffect(() => {
    adminApi
      .exportResults(event.id)
      .then(async (d) => {
        setData(d);
        setState("ready");
        const ps = await adminApi.listParticipants(event.id).catch(() => []);
        setAuthorized(
          new Map(
            ps
              .filter((p) => p.reveal_name_authorized)
              .map((p) => [p.id, p.full_name]),
          ),
        );
      })
      .catch(() => setState("pending"));
  }, [event.id, event.status]);

  const audit = async () => {
    try {
      const a = await adminApi.exportAudit(event.id);
      downloadText(`auditoria-votos-${event.code}.csv`, auditVotesCsv(a));
      downloadText(`auditoria-acciones-${event.code}.csv`, auditActionsCsv(a));
    } catch (e) {
      toast(toAppError(e).message, "error");
    }
  };

  if (state === "loading") return <Spinner className="py-10 text-jungle-900" />;

  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-center gap-3 p-5">
        <ShieldCheck className="size-8 text-emerald-600" />
        <div className="flex-1">
          <h2 className="text-xl font-bold">Reportes</h2>
          <p className="text-sm">
            Archivos CSV compatibles con Microsoft Excel (separador ";", UTF-8).
            Los reportes completos son de uso administrativo exclusivo.
          </p>
        </div>
        <Button
          variant="secondary"
          icon={<FileSpreadsheet className="size-4" />}
          onClick={() => void audit()}
        >
          Reporte de auditoría
        </Button>
        {data && (
          <>
            <Button
              icon={<Download className="size-4" />}
              onClick={() =>
                downloadText(`resultados-${event.code}.csv`, resultsCsv(data))
              }
            >
              Reporte de resultados
            </Button>
            <Button
              variant="gold"
              icon={<Download className="size-4" />}
              onClick={() =>
                downloadText(
                  `resumen-publico-${event.code}.csv`,
                  publicSummaryCsv(
                    event.name,
                    data.rows
                      .filter((r) => r.position <= 3 && r.valid_votes > 0)
                      .map((r) => ({
                        place: r.position,
                        public_code: r.public_code,
                        name:
                          (r.participant_id &&
                            authorized.get(r.participant_id)) ||
                          null,
                        average_display: r.average_display ?? "",
                        valid_votes: r.valid_votes,
                      })),
                    settings,
                  ),
                )
              }
            >
              Resumen público (TOP 3)
            </Button>
          </>
        )}
      </div>

      {state === "pending" ? (
        <div className="card p-8 text-center">
          <p className="text-4xl">🔒</p>
          <p className="font-bold">
            Los resultados permanecen ocultos hasta finalizar la votación y
            cerrar la clasificación.
          </p>
          <p className="text-sm text-jungle-800/70">
            El reporte de auditoría está disponible en cualquier momento.
          </p>
        </div>
      ) : (
        data && (
          <div className="card overflow-x-auto">
            <p className="p-4 text-xs text-jungle-800/70">
              Versión cerrada {data.version} ·{" "}
              {new Date(data.locked_at).toLocaleString("es-CO")} · SHA-256{" "}
              <span className="font-mono">{data.sha256.slice(0, 16)}…</span>
            </p>
            <table className="w-full text-left text-sm">
              <thead className="bg-cream-200 text-xs uppercase">
                <tr>
                  <th className="p-2">Pos.</th>
                  <th className="p-2">Foto</th>
                  <th className="p-2">Participante</th>
                  <th className="p-2">Votos</th>
                  <th className="p-2">Promedio exacto</th>
                  <th className="p-2">Mostrado</th>
                  <th className="p-2">1·2·3·4·5</th>
                  <th className="p-2">Criterio</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr
                    key={r.photo_id}
                    className={`border-t ${r.position <= 3 && r.valid_votes > 0 ? "bg-tropical-300/30 font-semibold" : ""}`}
                  >
                    <td className="p-2">{r.position}</td>
                    <td className="p-2 font-mono">{r.public_code}</td>
                    <td className="p-2">{r.participant_name}</td>
                    <td className="p-2">
                      {r.valid_votes} / {r.eligible_voters ?? "—"}
                    </td>
                    <td className="p-2 font-mono">{r.average_exact ?? "—"}</td>
                    <td className="p-2">{r.average_display ?? "—"}</td>
                    <td className="p-2 font-mono text-xs">
                      {r.counts.join("·")}
                    </td>
                    <td className="p-2">
                      {CRITERION_LABELS[r.criterion as Criterion] ??
                        r.criterion}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
    </div>
  );
}
