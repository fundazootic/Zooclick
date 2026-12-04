import { afterAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { ANON, SUPER, createFixture, expirePhase, pool, publicState, q, rpc } from './helpers';

afterAll(async () => {
  await pool.end();
});

/** Evento con niños SIN familia (modo código general) y una foto por niño. */
async function generalEvent(children: number, settings: Record<string, unknown> = {}) {
  const f = await createFixture({ participants: 0, settings: { min_participation_pct: 0, ...settings } });
  for (let i = 0; i < children; i++) {
    const [pa] = await q<{ id: string }>(
      f.admin,
      `insert into public.participants (event_id, full_name, internal_code, reveal_name_authorized)
       values ($1, $2, $3, true) returning id`,
      [f.eventId, `Niño ${i + 1}`, `G${i + 1}`],
    );
    await q(
      f.admin,
      `insert into public.photos (event_id, participant_id, mobile_path, hd_path, thumb_path, sha256, original_mime, width, height, bytes_mobile, bytes_hd)
       values ($1, $2, gen_random_uuid()::text, gen_random_uuid()::text, gen_random_uuid()::text, encode(sha256(gen_random_uuid()::text::bytea), 'hex'), 'image/jpeg', 800, 600, 1000, 2000)`,
      [f.eventId, pa!.id],
    );
  }
  return f;
}

const join = (code: string, name: string | null = null) =>
  rpc<any>(ANON, 'join_event', { p_event_code: code, p_name: name, p_device_label: 'test' });

describe('ingreso con código general del evento', () => {
  it('es el modo predeterminado y las opciones de ingreso son públicas', async () => {
    const f = await generalEvent(1);
    const opts = await rpc<any>(ANON, 'get_join_options', { p_event_code: f.code.toLowerCase() });
    expect(opts).toMatchObject({ event_code: f.code, access_mode: 'general', ask_voter_name: false, open_join: true, is_demo: false });
    expect(await rpc(ANON, 'get_join_options', { p_event_code: 'NOEXST' })).toBeNull();
  });

  it('entra con un toque, sin nombre, y vota en todas las fotografías', async () => {
    const f = await generalEvent(3);
    await rpc(f.admin, 'admin_open_lobby', { p_event: f.eventId });
    const a = await join(f.code);
    const b = await join(f.code);
    expect(a.ok && b.ok).toBe(true);
    expect([a.family_label, b.family_label]).toEqual(['Participante 1', 'Participante 2']);

    // Sin familias predefinidas el concurso inicia igual (los niños no necesitan familia).
    await rpc(f.admin, 'admin_start_contest', { p_event: f.eventId, p_family_ids: null });
    await expirePhase(f);
    const st = await publicState(f.code);
    expect(st.status).toBe('VOTING');
    const v = await rpc<any>(ANON, 'cast_vote', { p_token: a.session_token, p_round_id: st.round_id, p_score: 4, p_idempotency_key: randomUUID() });
    expect(v.ok).toBe(true);
    const [round] = await q<{ eligible_count: number }>(SUPER, 'select eligible_count from public.rounds where id = $1', [st.round_id]);
    expect(round!.eligible_count).toBe(2);
  });

  it('opcionalmente pide el nombre y evita nombres repetidos', async () => {
    const f = await generalEvent(1, { ask_voter_name: true });
    expect(await join(f.code)).toEqual({ ok: false, error: 'NAME_REQUIRED' });
    expect(await join(f.code, ' a ')).toEqual({ ok: false, error: 'NAME_REQUIRED' });
    const ana = await join(f.code, '  Ana   Pérez ');
    expect(ana.family_label).toBe('Ana Pérez');
    const ana2 = await join(f.code, 'Ana Pérez');
    expect(ana2.family_label).toBe('Ana Pérez (2)');
    const st = await rpc<any>(ANON, 'get_voter_state', { p_token: ana2.session_token });
    expect(st.family_label).toBe('Ana Pérez (2)');
  });

  it('con códigos por familia se exige el código y el modo queda fijo al iniciar', async () => {
    const f = await createFixture({ participants: 2, activate: 'all', settings: { access_mode: 'family_codes' } });
    expect(await join(f.code)).toEqual({ ok: false, error: 'FAMILY_CODE_REQUIRED' });
    await rpc(f.admin, 'admin_open_lobby', { p_event: f.eventId });
    await rpc(f.admin, 'admin_start_contest', { p_event: f.eventId, p_family_ids: null });
    await expect(q(f.admin, "update public.event_settings set access_mode = 'general' where event_id = $1", [f.eventId])).rejects.toThrow(
      /RULES_LOCKED/,
    );
    // Pedir el nombre sí puede cambiarse.
    await q(f.admin, 'update public.event_settings set ask_voter_name = true where event_id = $1', [f.eventId]);
  });

  it('quien entra con el concurso en curso vota desde la siguiente foto', async () => {
    const f = await generalEvent(2);
    await rpc(f.admin, 'admin_open_lobby', { p_event: f.eventId });
    await join(f.code);
    await rpc(f.admin, 'admin_start_contest', { p_event: f.eventId, p_family_ids: null });
    const late = await join(f.code);
    expect(late.ok).toBe(true);
    expect((await rpc<any>(ANON, 'get_voter_state', { p_token: late.session_token })).eligible).toBe(true);
  });

  it('60 personas entran al mismo tiempo desde la misma red Wi-Fi', async () => {
    const f = await generalEvent(2);
    await rpc(f.admin, 'admin_open_lobby', { p_event: f.eventId });
    const t0 = Date.now();
    const res = await Promise.all(Array.from({ length: 60 }, () => join(f.code)));
    const ms = Date.now() - t0;
    expect(res.filter((r) => !r.ok)).toEqual([]);
    const labels = new Set(res.map((r) => r.family_label));
    expect(labels.size).toBe(60);
    expect(ms).toBeLessThan(5000);
  });

  it('la participación mínima se mide sobre quienes siguen conectados', async () => {
    const f = await generalEvent(2);
    await rpc(f.admin, 'admin_open_lobby', { p_event: f.eventId });
    const people = await Promise.all(Array.from({ length: 10 }, () => join(f.code)));
    await rpc(f.admin, 'admin_start_contest', { p_event: f.eventId, p_family_ids: null });
    // 3 personas cerraron el celular hace más de un minuto.
    for (const p of people.slice(0, 3)) {
      await q(
        SUPER,
        `update public.voter_sessions set last_seen_at = clock_timestamp() - interval '2 minutes'
         where token_hash = private.sha256_hex($1)`,
        [p.session_token],
      );
    }
    await expirePhase(f);
    const st = await publicState(f.code);
    expect(st.status).toBe('VOTING');
    const [round] = await q<{ eligible_count: number }>(SUPER, 'select eligible_count from public.rounds where id = $1', [st.round_id]);
    expect(round!.eligible_count).toBe(7);
    // Si alguien desconectado vuelve y vota, su voto cuenta igual.
    const v = await rpc<any>(ANON, 'cast_vote', { p_token: people[0]!.session_token, p_round_id: st.round_id, p_score: 5, p_idempotency_key: randomUUID() });
    expect(v.ok).toBe(true);
  });

  it('las fotos no necesitan un participante asociado', async () => {
    const f = await createFixture({ participants: 0, settings: { min_participation_pct: 0 } });
    for (let i = 0; i < 2; i++) {
      await q(
        f.admin,
        `insert into public.photos (event_id, mobile_path, hd_path, thumb_path, sha256, original_mime, width, height, bytes_mobile, bytes_hd)
         values ($1, gen_random_uuid()::text, gen_random_uuid()::text, gen_random_uuid()::text, encode(sha256(gen_random_uuid()::text::bytea), 'hex'), 'image/jpeg', 800, 600, 1000, 2000)`,
        [f.eventId],
      );
    }
    await rpc(f.admin, 'admin_open_lobby', { p_event: f.eventId });
    const a = await join(f.code);
    const b = await join(f.code);
    await rpc(f.admin, 'admin_start_contest', { p_event: f.eventId, p_family_ids: null });
    const seen = new Set<string>();
    for (let step = 0; step < 12; step++) {
      const st = await publicState(f.code);
      if (st.status === 'CALCULATING') break;
      if (st.status === 'VOTING' && !seen.has(st.round_id)) {
        seen.add(st.round_id);
        for (const [p, score] of [[a, 5], [b, seen.size === 1 ? 5 : 2]] as const) {
          const v = await rpc<any>(ANON, 'cast_vote', { p_token: p.session_token, p_round_id: st.round_id, p_score: score, p_idempotency_key: randomUUID() });
          expect(v.ok).toBe(true);
        }
      }
      await expirePhase(f);
    }
    expect(seen.size).toBe(2);
    expect((await publicState(f.code)).status).toBe('CALCULATING');
    const res = await rpc<any>(f.admin, 'admin_calculate_results', { p_event: f.eventId });
    expect(res.status).toBe('ok');
    const exp = await rpc<any>(f.admin, 'admin_export_results', { p_event: f.eventId });
    expect(exp.rows).toHaveLength(2);
    expect(exp.rows[0].participant_name).toBeNull();
    expect(exp.rows[0].position).toBe(1);
  });
});
