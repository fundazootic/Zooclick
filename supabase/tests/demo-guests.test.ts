import { afterAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { ANON, SUPER, createFixture, createPlainUser, expirePhase, pool, publicState, q, rpc } from './helpers';

afterAll(async () => {
  await pool.end();
});

/** Deja la ronda abierta a punto de cerrar (1 s) para que el piloto automático haga votar a todos. */
async function nearEndOfRound(eventId: string) {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query("select set_config('zooclick.engine', 'on', true)");
    await client.query(
      `update public.rounds set closes_at = clock_timestamp() + interval '1 second'
       where id = (select current_round_id from public.events where id = $1) and status = 'voting'`,
      [eventId],
    );
    await client.query('commit');
  } finally {
    client.release();
  }
}

async function seedDemoWithPhotos(participants: number) {
  const f = await createFixture({ participants: 0, isDemo: true });
  await rpc(f.admin, 'admin_seed_demo', { p_event: f.eventId, p_participants: participants });
  const parts = await q<{ id: string }>(SUPER, 'select id from public.participants where event_id = $1', [f.eventId]);
  for (const p of parts) {
    await q(
      f.admin,
      `insert into public.photos (event_id, participant_id, mobile_path, hd_path, thumb_path, sha256, original_mime, width, height, bytes_mobile, bytes_hd)
       values ($1, $2, gen_random_uuid()::text, gen_random_uuid()::text, gen_random_uuid()::text, encode(sha256(gen_random_uuid()::text::bytea), 'hex'), 'image/png', 800, 600, 1000, 2000)`,
      [f.eventId, p.id],
    );
  }
  return f;
}

describe('invitados de demostración', () => {
  it('se rechaza en eventos reales con códigos por familia', async () => {
    const f = await createFixture({ participants: 2 });
    await q(f.admin, "update public.event_settings set access_mode = 'family_codes' where event_id = $1", [f.eventId]);
    const res = await rpc<any>(ANON, 'join_demo_guest', { p_event_code: f.code, p_device_label: 'test' });
    expect(res).toEqual({ ok: false, error: 'FAMILY_CODE_REQUIRED' });
    const fams = await q(SUPER, "select 1 from public.families where event_id = $1 and label like 'Invitado %'", [f.eventId]);
    expect(fams).toHaveLength(0);
  });

  it('permite entrar sin código, votar y ver votos simulados automáticos', async () => {
    const f = await seedDemoWithPhotos(10);
    await rpc(f.admin, 'admin_open_lobby', { p_event: f.eventId });

    const g1 = await rpc<any>(ANON, 'join_demo_guest', { p_event_code: f.code.toLowerCase(), p_device_label: 'Android · Chrome' });
    const g2 = await rpc<any>(ANON, 'join_demo_guest', { p_event_code: f.code, p_device_label: 'iOS · Safari' });
    expect(g1.ok).toBe(true);
    expect(g1.family_label).toBe('Invitado 1');
    expect(g2.family_label).toBe('Invitado 2');
    expect(g1.session_token).toMatch(/^[0-9a-f]{64}$/);

    const auto = await rpc<any>(f.admin, 'admin_demo_set_autopilot', { p_event: f.eventId, p_on: true });
    expect(auto.connected).toBeGreaterThan(0);

    await rpc(f.admin, 'admin_start_contest', { p_event: f.eventId, p_family_ids: null });
    const eligibleGuests = await q(SUPER, "select 1 from public.families where event_id = $1 and label like 'Invitado %' and eligible", [f.eventId]);
    expect(eligibleGuests).toHaveLength(2);

    // Cuenta regresiva -> primera fotografía.
    await expirePhase(f);
    let st = await publicState(f.code);
    expect(st.status).toBe('VOTING');

    // El invitado vota como cualquier familia.
    const v = await rpc<any>(ANON, 'cast_vote', { p_token: g1.session_token, p_round_id: st.round_id, p_score: 5, p_idempotency_key: randomUUID() });
    expect(v.ok).toBe(true);

    // Piloto automático: al final de la ronda todas las familias simuladas habilitadas ya votaron.
    await nearEndOfRound(f.eventId);
    await rpc(ANON, 'tick_event', { p_event_code: f.code });
    await rpc(ANON, 'tick_event', { p_event_code: f.code });
    st = await publicState(f.code);
    const [counts] = await q<{ sim: string; expected: string; dup: string }>(
      SUPER,
      `select
         (select count(*) from public.votes v join public.families fa on fa.id = v.family_id
           where v.round_id = $2 and fa.is_simulated) as sim,
         (select count(*) from public.families fa where fa.event_id = $1 and fa.is_simulated and fa.eligible
           and not exists (select 1 from public.photos ph join public.participants pa on pa.id = ph.participant_id
                           where ph.id = (select photo_id from public.rounds where id = $2) and pa.family_id = fa.id)) as expected,
         (select count(*) - count(distinct family_id) from public.votes where round_id = $2) as dup`,
      [f.eventId, st.round_id],
    );
    expect(Number(counts!.expected)).toBeGreaterThan(0);
    expect(Number(counts!.sim)).toBe(Number(counts!.expected));
    expect(Number(counts!.dup)).toBe(0);
    const audit = await q(SUPER, "select 1 from public.vote_audit where round_id = $1 and reason = 'demo_autopilot'", [st.round_id]);
    expect(audit.length).toBe(Number(counts!.sim));

    // Un invitado que llega tarde queda habilitado para votar.
    const late = await rpc<any>(ANON, 'join_demo_guest', { p_event_code: f.code, p_device_label: '' });
    expect(late.family_label).toBe('Invitado 3');
    const voter = await rpc<any>(ANON, 'get_voter_state', { p_token: late.session_token });
    expect(voter.eligible).toBe(true);
  });

  it('el piloto automático solo lo controla el personal y solo en demostraciones', async () => {
    const real = await createFixture({ participants: 2 });
    await expect(rpc(real.admin, 'admin_demo_set_autopilot', { p_event: real.eventId, p_on: true })).rejects.toThrow(/DEMO_ONLY/);
    const demo = await createFixture({ participants: 0, isDemo: true });
    await expect(rpc(ANON, 'admin_demo_set_autopilot', { p_event: demo.eventId, p_on: true })).rejects.toThrow(/permission denied/);
    const outsider = await createPlainUser();
    await expect(rpc(outsider, 'admin_demo_set_autopilot', { p_event: demo.eventId, p_on: true })).rejects.toThrow();
    await expect(q(ANON, 'select private.demo_autovote($1)', [demo.eventId])).rejects.toThrow(/permission denied/);
  });
});
