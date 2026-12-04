import { describe, expect, it } from 'vitest';
import { auditVotesCsv, resultsCsv } from './reportService';

describe('reportes CSV', () => {
  it('incluye todas las columnas del reporte de resultados', () => {
    const csv = resultsCsv({
      version: 1,
      sha256: 'abc',
      locked_at: '2026-12-03T20:00:00Z',
      rows: [
        {
          position: 1, photo_id: 'x', public_code: 'FOTO-001', participant_id: 'p', participant_name: 'Ana', participant_code: 'P1',
          valid_votes: 59, eligible_voters: 59, total_points: 280, average_exact: '280/59', average_decimal: '4.7457627119',
          average_display: '4.75', counts: [0, 0, 3, 9, 47], tiebreak: null, draw_position: null, criterion: 'promedio',
          closed_at: '2026-12-03T19:00:00Z',
        },
      ],
    });
    expect(csv).toContain('Posición final;Identificador de fotografía;Participante');
    expect(csv).toContain('1;FOTO-001;Ana;P1;59;59;"100,0 %";280;280/59;"4,7457627119";"4,75";0;0;3;9;47;Promedio exacto');
  });
  it('el reporte de auditoría usa seudónimos', () => {
    const csv = auditVotesCsv({
      votes: [{ server_ts: '2026-12-03T19:00:00Z', pseudonym: 'V-1A2B3C4D', public_code: 'FOTO-002', round_seq: 2, round_kind: 'main', action: 'update', old_score: 3, new_score: 5, reason: null }],
      actions: [],
    });
    expect(csv).toContain('V-1A2B3C4D;FOTO-002;2;Principal;Voto modificado;3;5');
  });
});
