import { afterAll, describe, expect, it } from 'vitest';
import {
  ANON,
  SUPER,
  createAdmin,
  createFixture,
  createPlainUser,
  pool,
  publicState,
  q,
  rpc,
  rpcRows,
} from './helpers';

afterAll(async () => {
  await pool.end();
});

describe('registro y carga masiva', () => {
  it('registra 80 participantes con 80 fotografías y 60 familias', async () => {
    const f = await createFixture({ participants: 80, families: 60 });
    const dash = await rpc<Record<string, number>>(f.admin, 'admin_dashboard', { p_event: f.eventId });
    expect(dash.participants).toBe(80);
    expect(dash.photos).toBe(80);
    expect(dash.families).toBe(60);
    expect(dash.families_with_code).toBe(60);
    expect(dash.photos_unassigned).toBe(0);
  });

  it('impide más de una fotografía oficial por niño y fotos duplicadas por hash', async () => {
    const f = await createFixture({ participants: 2 });
    const ph = await q<{ sha256: string }>(SUPER, 'select sha256 from public.photos where id = $1', [f.photos[0]!.id]);
    await expect(
      q(
        f.admin,
        `insert into public.photos (event_id, participant_id, mobile_path, hd_path, thumb_path, sha256, original_mime, width, height, bytes_mobile, bytes_hd)
         values ($1, $2, 'a', 'b', 'c', $3, 'image/jpeg', 10, 10, 1, 1)`,
        [f.eventId, f.participants[0]!.id, 'f'.repeat(64)],
      ),
    ).rejects.toThrow(/duplicate key|unique/i);
    await expect(
      q(
        f.admin,
        `insert into public.photos (event_id, mobile_path, hd_path, thumb_path, sha256, original_mime, width, height, bytes_mobile, bytes_hd)
         values ($1, 'a', 'b', 'c', $2, 'image/jpeg', 10, 10, 1, 1)`,
        [f.eventId, ph[0]!.sha256],
      ),
    ).rejects.toThrow(/duplicate key|unique/i);
  });

  it('el administrador no puede asignar identificadores públicos manualmente', async () => {
    const f = await createFixture({ participants: 1 });
    await expect(
      q(f.admin, "update public.photos set public_code = 'FOTO-001' where id = $1", [f.photos[0]!.id]),
    ).rejects.toThrow(/PUBLIC_CODE_ASSIGNED_BY_SYSTEM/);
  });
});

describe('códigos de acceso', () => {
  it('genera códigos únicos con formato ZOO-XXXXXX y solo guarda su hash', async () => {
    const f = await createFixture({ participants: 60 });
    const codes = f.families.map((x) => x.accessCode!);
    expect(new Set(codes).size).toBe(60);
    for (const c of codes) expect(c).toMatch(/^ZOO-[A-HJ-NP-Z2-9]{6}$/);
    const stored = await q<{ code_hash: string }>(SUPER, 'select code_hash from public.voter_credentials where event_id = $1', [
      f.eventId,
    ]);
    expect(stored.every((r) => /^[0-9a-f]{64}$/.test(r.code_hash))).toBe(true);
    expect(stored.some((r) => codes.includes(r.code_hash))).toBe(false);
  });

  it('activa una identidad una sola vez y rechaza la reutilización del código', async () => {
    const f = await createFixture({ participants: 2 });
    const first = await rpc<any>(ANON, 'activate_voter', {
      p_event_code: f.code,
      p_access_code: f.families[0]!.accessCode!.toLowerCase().replace('-', ' '),
      p_device_label: 'iPhone',
    });
    expect(first.ok).toBe(true);
    expect(first.session_token).toMatch(/^[0-9a-f]{64}$/);
    const again = await rpc<any>(ANON, 'activate_voter', {
      p_event_code: f.code,
      p_access_code: f.families[0]!.accessCode,
      p_device_label: 'otro',
    });
    expect(again).toEqual({ ok: false, error: 'CODE_ALREADY_USED' });
    const sessions = await q(SUPER, 'select 1 from public.voter_sessions where family_id = $1', [f.families[0]!.id]);
    expect(sessions).toHaveLength(1);
  });

  it('rechaza códigos inválidos y limita intentos masivos por IP', async () => {
    const f = await createFixture({ participants: 1 });
    const attacker = { ...ANON, ip: '203.0.113.77' };
    let limited = false;
    for (let i = 0; i < 35; i++) {
      const r = await rpc<any>(attacker, 'activate_voter', {
        p_event_code: f.code,
        p_access_code: `ZOO-X${String(i).padStart(5, '0')}`,
        p_device_label: '',
      });
      if (r.error === 'RATE_LIMITED') {
        limited = true;
        expect(i).toBeGreaterThanOrEqual(30);
        break;
      }
      expect(r.error).toBe('INVALID_CODE');
    }
    expect(limited).toBe(true);
    // Incluso con el código correcto, la IP bloqueada no puede activar.
    const blocked = await rpc<any>(attacker, 'activate_voter', {
      p_event_code: f.code,
      p_access_code: f.families[0]!.accessCode,
      p_device_label: '',
    });
    expect(blocked.error).toBe('RATE_LIMITED');
    // Otra familia en otra red no se ve afectada.
    const ok = await rpc<any>({ ...ANON, ip: '198.51.100.5' }, 'activate_voter', {
      p_event_code: f.code,
      p_access_code: f.families[0]!.accessCode,
      p_device_label: '',
    });
    expect(ok.ok).toBe(true);
  });

  it('la transferencia de sesión revoca el dispositivo anterior y emite un nuevo código', async () => {
    const f = await createFixture({ participants: 2, activate: 'all' });
    const newCode = await rpc<string>(f.admin, 'admin_transfer_family', { p_family: f.families[0]!.id });
    expect(newCode).toMatch(/^ZOO-/);
    const old = await rpc<any>(ANON, 'get_voter_state', { p_token: f.families[0]!.token });
    expect(old).toEqual({ ok: false, error: 'INVALID_SESSION' });
    const act = await rpc<any>(ANON, 'activate_voter', { p_event_code: f.code, p_access_code: newCode, p_device_label: '' });
    expect(act.ok).toBe(true);
    const st = await rpc<any>(ANON, 'get_voter_state', { p_token: act.session_token });
    expect(st.ok).toBe(true);
    expect(st.family_label).toBe(f.families[0]!.label);
  });

  it('recupera la sesión con el token (recarga de página)', async () => {
    const f = await createFixture({ participants: 1, activate: 'all' });
    const st = await rpc<any>(ANON, 'get_voter_state', { p_token: f.families[0]!.token });
    expect(st.ok).toBe(true);
    const bad = await rpc<any>(ANON, 'get_voter_state', { p_token: 'x'.repeat(64) });
    expect(bad.ok).toBe(false);
  });
});

describe('protección de datos y autorización', () => {
  it('el rol anónimo no puede leer tablas privadas', async () => {
    for (const t of ['participants', 'families', 'votes', 'events', 'photos', 'voter_sessions', 'voter_credentials', 'audit_logs', 'final_results']) {
      await expect(q(ANON, `select * from public.${t} limit 1`)).rejects.toThrow(/permission denied/);
    }
  });

  it('el estado público no contiene nombres de participantes', async () => {
    const f = await createFixture({ participants: 3, activate: 'all' });
    await rpc(f.admin, 'admin_open_lobby', { p_event: f.eventId });
    const st = await publicState(f.code);
    expect(JSON.stringify(st)).not.toMatch(/Niño Secreto/);
  });

  it('un usuario autenticado sin rol administrativo no accede a funciones ni datos', async () => {
    const f = await createFixture({ participants: 2 });
    const user = await createPlainUser();
    await expect(rpc(user, 'admin_dashboard', { p_event: f.eventId })).rejects.toThrow(/NOT_AUTHORIZED/);
    await expect(rpc(user, 'admin_open_lobby', { p_event: f.eventId })).rejects.toThrow(/NOT_AUTHORIZED/);
    await expect(rpc(user, 'admin_create_event', { p_name: 'Hack', p_description: '', p_event_date: null, p_is_demo: false })).rejects.toThrow(
      /NOT_AUTHORIZED/,
    );
    const rows = await q(user, 'select * from public.participants');
    expect(rows).toHaveLength(0);
    const evs = await q(user, 'select * from public.events');
    expect(evs).toHaveLength(0);
  });

  it('el rol anónimo no puede invocar funciones administrativas', async () => {
    const f = await createFixture({ participants: 1 });
    await expect(rpc(ANON, 'admin_open_lobby', { p_event: f.eventId })).rejects.toThrow(/permission denied/);
    await expect(rpc(ANON, 'admin_export_results', { p_event: f.eventId })).rejects.toThrow(/permission denied/);
  });

  it('el operador controla el concurso pero no ve nombres ni reportes completos', async () => {
    const f = await createFixture({ participants: 2 });
    const op = await createAdmin('operator');
    const names = await q(op, 'select full_name from public.participants where event_id = $1', [f.eventId]);
    expect(names).toHaveLength(0);
    await expect(rpc(op, 'admin_export_audit', { p_event: f.eventId })).rejects.toThrow(/NOT_AUTHORIZED/);
    await rpc(op, 'admin_open_lobby', { p_event: f.eventId });
    expect((await publicState(f.code)).status).toBe('LOBBY');
  });

  it('nadie puede cambiar el estado ni insertar votos saltándose el motor', async () => {
    const f = await createFixture({ participants: 2 });
    await expect(q(f.admin, "update public.events set status = 'AWARDS' where id = $1", [f.eventId])).rejects.toThrow(
      /STATE_CHANGE_FORBIDDEN/,
    );
    await expect(
      q(f.admin, 'insert into public.votes (event_id, round_id, photo_id, family_id, score, idempotency_key) values ($1, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 5, gen_random_uuid())', [
        f.eventId,
      ]),
    ).rejects.toThrow(/permission denied|VOTES_ENGINE_ONLY/);
    await expect(q(f.admin, "update public.families set eligible = true where event_id = $1", [f.eventId])).rejects.toThrow(
      /STATE_CHANGE_FORBIDDEN/,
    );
  });

  it('las funciones de demostración se niegan a operar sobre eventos reales', async () => {
    const f = await createFixture({ participants: 2 });
    await expect(rpc(f.admin, 'admin_seed_demo', { p_event: f.eventId, p_participants: 10 })).rejects.toThrow(/DEMO_ONLY/);
    await expect(rpc(f.admin, 'admin_demo_simulate_votes', { p_event: f.eventId, p_scenario: 'random' })).rejects.toThrow(
      /DEMO_ONLY/,
    );
    await expect(rpc(f.admin, 'admin_reset_demo', { p_event: f.eventId })).rejects.toThrow(/DEMO_ONLY/);
  });

  it('solo permite ver la fotografía de la ronda en curso desde el almacenamiento', async () => {
    const f = await createFixture({ participants: 3, activate: 'all' });
    for (const ph of f.photos) {
      expect(await rpc<boolean>(ANON, 'photo_object_viewable', { p_name: ph.mobilePath })).toBe(false);
    }
    await rpc(f.admin, 'admin_open_lobby', { p_event: f.eventId });
    await rpc(f.admin, 'admin_start_contest', { p_event: f.eventId, p_family_ids: null });
    // Durante la cuenta regresiva solo la primera fotografía (precarga).
    const st = await publicState(f.code);
    const visible = [];
    for (const ph of f.photos) {
      if (await rpc<boolean>(ANON, 'photo_object_viewable', { p_name: ph.mobilePath })) visible.push(ph.mobilePath);
    }
    expect(visible).toEqual([st.next_photo_mobile_path]);
  });

  it('elimina eventos solo con la confirmación del código', async () => {
    const f = await createFixture({ participants: 2 });
    await expect(rpc(f.admin, 'admin_delete_event', { p_event: f.eventId, p_confirm_code: 'XXXXXX' })).rejects.toThrow(
      /CONFIRMATION_MISMATCH/,
    );
    const res = await rpc<any>(f.admin, 'admin_delete_event', { p_event: f.eventId, p_confirm_code: f.code });
    expect(res.deleted).toBe(true);
    expect(res.storage_paths).toHaveLength(6);
    expect(await publicState(f.code)).toBeNull();
  });

  it('lista el estado de familias sin revelar códigos', async () => {
    const f = await createFixture({ participants: 3, activate: 1 });
    const rows = await rpcRows<any>(f.admin, 'admin_family_status', { p_event: f.eventId });
    expect(rows).toHaveLength(3);
    expect(rows.filter((r) => r.activated)).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toMatch(/ZOO-/);
  });
});
