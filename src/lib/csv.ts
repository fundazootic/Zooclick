import Papa from "papaparse";
import { z } from "zod";

/** Escapa un valor para CSV compatible con Excel y evita inyección de fórmulas. */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let s = typeof value === "string" ? value : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[";\n\r]/.test(s) || s.includes(",")) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

/** Construye un CSV con separador ';' (configuración regional en español de Excel) y BOM UTF-8. */
export function buildCsv(headers: string[], rows: unknown[][]): string {
  const lines = [
    headers.map(csvCell).join(";"),
    ...rows.map((r) => r.map(csvCell).join(";")),
  ];
  return "﻿" + lines.join("\r\n");
}

export function downloadText(
  filename: string,
  content: string,
  mime = "text/csv;charset=utf-8",
) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const yes = new Set([
  "si",
  "sí",
  "s",
  "yes",
  "y",
  "true",
  "1",
  "x",
  "autorizado",
]);

export const participantRowSchema = z.object({
  full_name: z
    .string()
    .trim()
    .min(1, "Nombre vacío")
    .max(120, "Nombre demasiado largo"),
  internal_code: z
    .string()
    .trim()
    .regex(
      /^[A-Za-z0-9_-]{1,32}$/,
      "Código interno inválido (solo letras, números, - y _)",
    ),
  // Opcional: con el código general del evento los niños no necesitan familia.
  family_label: z
    .string()
    .trim()
    .max(80, "Nombre de familia demasiado largo")
    .default(""),
  reveal_name_authorized: z.boolean(),
});
export type ParticipantRow = z.infer<typeof participantRowSchema>;

export interface ParseResult {
  rows: ParticipantRow[];
  errors: { line: number; message: string }[];
}

const HEADER_ALIASES: Record<string, keyof ParticipantRow> = {
  nombre: "full_name",
  nombre_completo: "full_name",
  participante: "full_name",
  codigo: "internal_code",
  codigo_interno: "internal_code",
  código: "internal_code",
  código_interno: "internal_code",
  familia: "family_label",
  grupo_familiar: "family_label",
  autoriza_nombre: "reveal_name_authorized",
  autorizacion: "reveal_name_authorized",
  autorización: "reveal_name_authorized",
  revelar_nombre: "reveal_name_authorized",
};

/**
 * Importa participantes desde CSV. Columnas aceptadas:
 * nombre; codigo; familia; autoriza_nombre (si/no). Detecta ',' o ';'.
 */
export function parseParticipantsCsv(text: string): ParseResult {
  const parsed = Papa.parse<Record<string, string>>(
    text.replace(/^\uFEFF/, ""),
    {
      header: true,
      skipEmptyLines: "greedy",
      transformHeader: (h) => h.trim().toLowerCase().replace(/\s+/g, "_"),
    },
  );
  const rows: ParticipantRow[] = [];
  const errors: ParseResult["errors"] = [];
  const seen = new Set<string>();
  parsed.data.forEach((raw, idx) => {
    const line = idx + 2;
    const mapped: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw)) {
      const key = HEADER_ALIASES[k];
      if (key) mapped[key] = v;
    }
    mapped.reveal_name_authorized = yes.has(
      String(mapped.reveal_name_authorized ?? "")
        .trim()
        .toLowerCase(),
    );
    const res = participantRowSchema.safeParse(mapped);
    if (!res.success) {
      errors.push({
        line,
        message: res.error.issues.map((i) => i.message).join("; "),
      });
      return;
    }
    const code = res.data.internal_code.toUpperCase();
    if (seen.has(code)) {
      errors.push({
        line,
        message: `Código interno repetido: ${res.data.internal_code}`,
      });
      return;
    }
    seen.add(code);
    rows.push(res.data);
  });
  for (const e of parsed.errors)
    errors.push({ line: (e.row ?? 0) + 2, message: e.message });
  return { rows, errors };
}

export const PARTICIPANTS_TEMPLATE = buildCsv(
  ["nombre", "codigo", "familia", "autoriza_nombre"],
  [
    ["Ana Pérez", "P001", "Familia Pérez", "si"],
    ["Luis Pérez", "P002", "Familia Pérez", "no"],
    ["Sara Gómez", "P003", "Familia Gómez", "si"],
  ],
);
