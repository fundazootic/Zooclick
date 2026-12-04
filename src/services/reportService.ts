import { buildCsv } from '@/lib/csv';
import { CRITERION_LABELS, type Criterion } from '@/lib/ranking/engine';
import type { EventSettingsRow } from '@/types/domain';
import type { ExportAudit, ExportResults } from './adminApi';

const fmtDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('es-CO', { timeZone: 'America/Bogota', hour12: false }) : '';

const pct = (a: number, b: number | null | undefined) => (b ? ((a / b) * 100).toFixed(1).replace('.', ',') + ' %' : '');

/** Reporte completo de resultados (uso administrativo exclusivo). */
export function resultsCsv(data: ExportResults): string {
  const headers = [
    'Posición final',
    'Identificador de fotografía',
    'Participante',
    'Código interno',
    'Votos válidos',
    'Votantes habilitados',
    'Participación',
    'Total de puntos',
    'Promedio exacto (fracción)',
    'Promedio exacto (decimal)',
    'Promedio mostrado',
    'Votos de 1 punto',
    'Votos de 2 puntos',
    'Votos de 3 puntos',
    'Votos de 4 puntos',
    'Votos de 5 puntos',
    'Criterio de desempate aplicado',
    'Desempate: votos',
    'Desempate: puntos',
    'Posición en sorteo',
    'Fecha y hora de cierre',
  ];
  const rows = data.rows.map((r) => [
    r.position,
    r.public_code,
    r.participant_name ?? '',
    r.participant_code ?? '',
    r.valid_votes,
    r.eligible_voters ?? '',
    pct(r.valid_votes, r.eligible_voters),
    r.total_points,
    r.average_exact ?? 'Sin votos',
    r.average_decimal?.replace('.', ',') ?? '',
    r.average_display?.replace('.', ',') ?? '',
    ...r.counts,
    CRITERION_LABELS[r.criterion as Criterion] ?? r.criterion,
    r.tiebreak?.votes ?? '',
    r.tiebreak?.points ?? '',
    r.draw_position ?? '',
    fmtDate(r.closed_at),
  ]);
  rows.push([]);
  rows.push([`Versión de resultados: ${data.version}`, `Cerrados: ${fmtDate(data.locked_at)}`, `SHA-256: ${data.sha256}`]);
  return buildCsv(headers, rows);
}

const ACTION_LABELS: Record<string, string> = {
  insert: 'Voto registrado',
  update: 'Voto modificado',
  idempotent_replay: 'Reintento idempotente (sin cambios)',
  rejected: 'Voto rechazado',
};

export function auditVotesCsv(data: ExportAudit): string {
  return buildCsv(
    ['Fecha y hora oficial', 'Votante (seudónimo)', 'Fotografía', 'Ronda', 'Tipo de ronda', 'Acción', 'Calificación anterior', 'Calificación registrada', 'Motivo'],
    data.votes.map((v) => [
      fmtDate(v.server_ts),
      v.pseudonym,
      v.public_code ?? '',
      v.round_seq ?? '',
      v.round_kind === 'tiebreak' ? 'Desempate' : 'Principal',
      ACTION_LABELS[v.action] ?? v.action,
      v.old_score ?? '',
      v.new_score ?? '',
      v.reason ?? '',
    ]),
  );
}

export function auditActionsCsv(data: ExportAudit): string {
  return buildCsv(
    ['Fecha y hora oficial', 'Actor', 'Identificador del actor', 'Acción', 'Detalles'],
    data.actions.map((a) => [fmtDate(a.created_at), a.actor_type, a.actor_id ?? '', a.action, JSON.stringify(a.details)]),
  );
}

/** Resumen público: solo TOP 4 (nombres únicamente si están autorizados) y reglas aplicadas. */
export function publicSummaryCsv(
  eventName: string,
  top3: { place: number; public_code: string; name: string | null; average_display: string; valid_votes: number }[],
  settings: EventSettingsRow,
): string {
  const rows: unknown[][] = top3.map((t) => [
    `${t.place}.º lugar`,
    t.public_code,
    t.name ?? '(nombre no autorizado)',
    t.average_display.replace('.', ','),
    t.valid_votes,
  ]);
  rows.push([]);
  rows.push(['Reglas aplicadas']);
  rows.push(['Escala de calificación: 1 a 5. Puntuación = suma de puntos válidos / cantidad de votos válidos.']);
  rows.push(['Desempate: 1) promedio exacto, 2) % de votos de 5, 3) % de votos de 4, 4) ronda especial, 5) sorteo auditable.']);
  rows.push([`Participación mínima por fotografía: ${settings.min_participation_pct} % de los votantes habilitados.`]);
  rows.push([`Tiempo de votación: ${settings.vote_seconds} s por fotografía. Una familia = un voto por fotografía; no se vota la foto propia.`]);
  return buildCsv([`ZooClick – ${eventName} – Resumen público`, 'Fotografía', 'Participante', 'Puntuación (sobre 5)', 'Votos válidos'], rows);
}
