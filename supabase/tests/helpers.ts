/**
 * Utilidades para pruebas de integración contra PostgreSQL real
 * (ver scripts/test-db.sh). Simula los roles de Supabase (anon/authenticated)
 * y las claims del JWT con `set local role` y `request.jwt.claims`.
 */
import pg from 'pg';
import { randomBytes, randomUUID } from 'node:crypto';

export const pool = new pg.Pool({ max: 120 });

export type Role = 'anon' | 'authenticated' | 'postgres';

export interface Actor {
  role: Role;
  uid?: string;
  ip?: string;
}

export const ANON: Actor = { role: 'anon' };
export const SUPER: Actor = { role: 'postgres' };

export async function q<T = Record<string, unknown>>(actor: Actor, sql: string, params: unknown[] = []): Promise<T[]> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    if (actor.role !== 'postgres') {
      await client.query(`set local role ${actor.role}`);
    }
    await client.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify(actor.uid ? { sub: actor.uid, role: actor.role } : { role: actor.role }),
    ]);
    await client.query("select set_config('request.headers', $1, true)", [
      JSON.stringify({ 'x-forwarded-for': actor.ip ?? '10.0.0.1' }),
    ]);
    const res = await client.query(sql, params);
    await client.query('commit');
    return res.rows as T[];
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** Llama a una función RPC con argumentos nombrados y devuelve el valor escalar. */
export async function rpc<T = unknown>(actor: Actor, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const keys = Object.keys(args);
  const sql = `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`;
  const rows = await q<{ r: T }>(actor, sql, keys.map((k) => args[k]));
  return rows[0]!.r;
}

export async function rpcRows<T = Record<string, unknown>>(actor: Actor, fn: string, args: Record<string, unknown> = {}): Promise<T[]> {
  const keys = Object.keys(args);
  const sql = `select * from public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')})`;
  return q<T>(actor, sql, keys.map((k) => args[k]));
}

export async function createAdmin(role: 'admin' | 'operator' = 'admin'): Promise<Actor> {
  const uid = randomUUID();
  await q(SUPER, 'insert into auth.users (id, email) values ($1, $2)', [uid, `${uid}@test.local`]);
  await q(SUPER, 'insert into public.admin_users (user_id, role) values ($1, $2)', [uid, role]);
  return { role: 'authenticated', uid };
}

export async function createPlainUser(): Promise<Actor> {
  const uid = randomUUID();
  await q(SUPER, 'insert into auth.users (id, email) values ($1, $2)', [uid, `${uid}@test.local`]);
  return { role: 'authenticated', uid };
}

const hex = (n: number) => randomBytes(n).toString('hex');

export interface Fixture {
  eventId: string;
  code: string;
  admin: Actor;
  families: { id: string; label: string; token?: string; accessCode?: string }[];
  participants: { id: string; familyId: string }[];
  photos: { id: string; participantId: string; familyId: string; mobilePath: string }[];
}

export interface FixtureOptions {
  participants: number;
  families?: number; // por defecto, una familia por participante
  isDemo?: boolean;
  settings?: Record<string, unknown>;
  activate?: number | 'all';
}

/** Crea un evento completo: familias, participantes, fotos y códigos (y activa familias si se pide). */
export async function createFixture(opts: FixtureOptions): Promise<Fixture> {
  const admin = await createAdmin('admin');
  const eventId = await rpc<string>(admin, 'admin_create_event', {
    p_name: `Evento de prueba ${hex(3)}`,
    p_description: 'Prueba',
    p_event_date: null,
    p_is_demo: opts.isDemo ?? false,
  });
  const [{ code }] = (await q<{ code: string }>(admin, 'select code from public.events where id = $1', [eventId])) as [
    { code: string },
  ];
  if (opts.settings) {
    const sets = Object.keys(opts.settings).map((k, i) => `${k} = $${i + 2}`);
    await q(admin, `update public.event_settings set ${sets.join(', ')} where event_id = $1`, [
      eventId,
      ...Object.values(opts.settings),
    ]);
  }
  const nFamilies = opts.families ?? opts.participants;
  const families: Fixture['families'] = [];
  for (let i = 0; i < nFamilies; i++) {
    const label = `Familia ${String(i + 1).padStart(3, '0')}`;
    const [row] = await q<{ id: string }>(admin, 'insert into public.families (event_id, label) values ($1, $2) returning id', [
      eventId,
      label,
    ]);
    families.push({ id: row!.id, label });
  }
  const participants: Fixture['participants'] = [];
  const photos: Fixture['photos'] = [];
  for (let i = 0; i < opts.participants; i++) {
    const fam = families[i % nFamilies]!;
    const [pa] = await q<{ id: string }>(
      admin,
      `insert into public.participants (event_id, family_id, full_name, internal_code, reveal_name_authorized)
       values ($1, $2, $3, $4, $5) returning id`,
      [eventId, fam.id, `Niño Secreto ${i + 1}`, `P${i + 1}`, i % 2 === 0],
    );
    participants.push({ id: pa!.id, familyId: fam.id });
    const base = `events/${eventId}/${randomUUID()}`;
    const [ph] = await q<{ id: string }>(
      admin,
      `insert into public.photos (event_id, participant_id, mobile_path, hd_path, thumb_path, sha256, original_mime,
         width, height, bytes_mobile, bytes_hd)
       values ($1, $2, $3, $4, $5, $6, 'image/jpeg', 1600, 1200, 200000, 900000) returning id`,
      [eventId, pa!.id, `${base}/mobile.webp`, `${base}/hd.webp`, `${base}/thumb.webp`, hex(32)],
    );
    photos.push({ id: ph!.id, participantId: pa!.id, familyId: fam.id, mobilePath: `${base}/mobile.webp` });
  }
  const codes = await rpcRows<{ family_id: string; access_code: string }>(admin, 'admin_generate_codes', {
    p_event: eventId,
    p_mode: 'missing',
  });
  for (const c of codes) {
    const f = families.find((x) => x.id === c.family_id)!;
    f.accessCode = c.access_code;
  }
  const toActivate = opts.activate === 'all' ? families.length : (opts.activate ?? 0);
  for (let i = 0; i < toActivate; i++) {
    const f = families[i]!;
    const res = await rpc<{ ok: boolean; session_token: string }>(ANON, 'activate_voter', {
      p_event_code: code,
      p_access_code: f.accessCode,
      p_device_label: 'test',
    });
    if (!res.ok) throw new Error(`No se pudo activar ${f.label}: ${JSON.stringify(res)}`);
    f.token = res.session_token;
  }
  return { eventId, code, admin, families, participants, photos };
}

export async function publicState(code: string) {
  return rpc<Record<string, any>>(ANON, 'get_public_state', { p_event_code: code });
}

/** Fuerza el vencimiento de la fase actual (simula el paso del tiempo) y ejecuta tick. */
export async function expirePhase(f: Fixture) {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query("select set_config('zooclick.engine', 'on', true)");
    await client.query(
      `update public.rounds set closes_at = clock_timestamp() - interval '1 millisecond'
       where id = (select current_round_id from public.events where id = $1) and status = 'voting'`,
      [f.eventId],
    );
    await client.query(
      `update public.events set phase_ends_at = clock_timestamp() - interval '1 millisecond'
       where id = $1 and phase_ends_at is not null`,
      [f.eventId],
    );
    await client.query('commit');
  } finally {
    client.release();
  }
  return rpc<Record<string, any>>(ANON, 'tick_event', { p_event_code: f.code });
}

export async function vote(f: Fixture, familyIdx: number, score: number, key: string = randomUUID()) {
  const st = await publicState(f.code);
  return rpc<Record<string, any>>(ANON, 'cast_vote', {
    p_token: f.families[familyIdx]!.token,
    p_round_id: st.round_id,
    p_score: score,
    p_idempotency_key: key,
  });
}

export function ownerIndexOfCurrent(f: Fixture, photoId: string): number {
  const ph = f.photos.find((p) => p.id === photoId)!;
  return f.families.findIndex((x) => x.id === ph.familyId);
}

export async function currentPhotoId(f: Fixture): Promise<string> {
  const [r] = await q<{ photo_id: string }>(
    SUPER,
    'select r.photo_id from public.rounds r join public.events e on e.current_round_id = r.id where e.id = $1',
    [f.eventId],
  );
  return r!.photo_id;
}

export { randomUUID };
