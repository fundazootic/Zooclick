import type { Page, Route } from '@playwright/test';

type Status = 'LOBBY' | 'VOTING' | 'RESULTS_READY' | 'AWARDS' | 'FINISHED';

/** Estado simulado del servidor para pruebas de interfaz (no hay datos reales). */
export interface MockServer {
  status: Status;
  activated: boolean;
  votes: { round_id: string; score: number; key: string }[];
  awardsStep: number;
  /** Modo de ingreso: demostración, código general (con o sin nombre) o códigos por familia. */
  access: 'demo' | 'general' | 'family_codes';
  askName: boolean;
  joinedName: string | null;
  /** Simula una red caída: las RPC listadas fallan como "Failed to fetch". */
  failRpcs: string[];
}

const ONE_PX_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

export async function mockSupabase(page: Page, initial: Partial<MockServer> = {}): Promise<MockServer> {
  const srv: MockServer = {
    status: 'LOBBY',
    activated: false,
    votes: [],
    awardsStep: 0,
    access: 'demo',
    askName: false,
    joinedName: null,
    failRpcs: [],
    ...initial,
  };
  let version = 1;

  const state = () => {
    const now = Date.now();
    return {
      event_id: '00000000-0000-0000-0000-000000000001',
      event_code: 'ABC234',
      name: 'Concurso de prueba',
      description: '',
      logo_path: null,
      is_demo: srv.access === 'demo',
      status: srv.status,
      paused_from: null,
      round_id: srv.status === 'VOTING' ? 'r1' : null,
      round_kind: srv.status === 'VOTING' ? 'main' : null,
      round_number: srv.status === 'VOTING' ? 1 : null,
      total_rounds: 3,
      photo_public_code: srv.status === 'VOTING' ? 'FOTO-001' : null,
      photo_mobile_path: srv.status === 'VOTING' ? 'e/1/m.webp' : null,
      photo_hd_path: srv.status === 'VOTING' ? 'e/1/hd.webp' : null,
      next_photo_mobile_path: null,
      next_photo_hd_path: null,
      phase_started_at: new Date(now - 1000).toISOString(),
      phase_ends_at: srv.status === 'VOTING' ? new Date(now + 60_000).toISOString() : null,
      paused_remaining_ms: null,
      awards_step: srv.awardsStep,
      awards_replay: 0,
      awards:
        srv.status === 'AWARDS' || srv.status === 'FINISHED'
          ? [4, 3, 2, 1].slice(0, srv.awardsStep).map((place) => ({
              place,
              public_code: `FOTO-00${place}`,
              photo_mobile_path: `e/${place}/m.webp`,
              photo_hd_path: `e/${place}/hd.webp`,
              average_display: (5 - place * 0.25).toFixed(2),
              valid_votes: 10,
              eligible_voters: 10,
              name: null,
            }))
          : [],
      extra: {},
      settings: {
        vote_seconds: 60,
        transition_seconds: 3,
        countdown_seconds: 5,
        sounds_enabled: false,
        music_enabled: false,
        animations_level: 'reduced',
        min_participation_pct: 90,
        tiebreak_draw_enabled: true,
      },
      version: version++,
      updated_at: new Date(now).toISOString(),
      server_time: new Date(now).toISOString(),
    };
  };

  const json = (route: Route, body: unknown) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify(body),
    });

  await page.route('http://supabase.e2e.invalid/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') {
      return route.fulfill({
        status: 204,
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-headers': '*',
          'access-control-allow-methods': '*',
        },
      });
    }
    const url = new URL(req.url());
    const fn = url.pathname.replace('/rest/v1/rpc/', '');
    const args = (req.postDataJSON() ?? {}) as Record<string, unknown>;
    if (req.method() === 'POST' && url.pathname.startsWith('/storage/v1/object/sign/photos')) {
      if (url.pathname.endsWith('/photos')) {
        const paths = (args.paths as string[]) ?? [];
        return json(
          route,
          paths.map((p) => ({
            path: p,
            signedURL: `/object/sign/photos/${p}?token=t`,
            error: null,
          })),
        );
      }
      return json(route, { signedURL: `/object/sign/photos/x?token=t` });
    }
    if (url.pathname.startsWith('/storage/v1/object')) {
      return route.fulfill({
        status: 200,
        contentType: 'image/png',
        headers: { 'access-control-allow-origin': '*' },
        body: ONE_PX_PNG,
      });
    }
    switch (fn) {
      case 'server_time':
        return json(route, new Date().toISOString());
      case 'get_public_state':
      case 'tick_event':
        return json(route, args.p_event_code === 'ABC234' ? state() : null);
      case 'get_round_progress':
        return json(route, null);
      case 'activate_voter':
        if (args.p_access_code !== 'ZOO-ABC234') return json(route, { ok: false, error: 'INVALID_CODE' });
        srv.activated = true;
        return json(route, {
          ok: true,
          session_token: 'tok-e2e',
          family_label: 'Familia de prueba',
          event_code: 'ABC234',
        });
      case 'get_join_options':
        if (srv.failRpcs.includes('get_join_options')) return route.abort('failed');
        if (args.p_event_code !== 'ABC234') return json(route, null);
        return json(route, {
          event_code: 'ABC234',
          name: 'Concurso de prueba',
          is_demo: srv.access === 'demo',
          status: srv.status,
          access_mode: srv.access === 'family_codes' ? 'family_codes' : 'general',
          ask_voter_name: srv.askName,
          open_join: srv.access !== 'family_codes',
        });
      case 'join_event': {
        if (srv.access === 'family_codes') return json(route, { ok: false, error: 'FAMILY_CODE_REQUIRED' });
        const name = typeof args.p_name === 'string' ? args.p_name.trim() : '';
        if (srv.askName && name.length < 2) return json(route, { ok: false, error: 'NAME_REQUIRED' });
        srv.activated = true;
        srv.joinedName = srv.askName ? name : null;
        return json(route, {
          ok: true,
          session_token: 'tok-join',
          family_label: srv.joinedName ?? 'Participante 1',
          event_code: 'ABC234',
        });
      }
      case 'join_demo_guest':
        srv.activated = true;
        return json(route, {
          ok: true,
          session_token: 'tok-guest',
          family_label: 'Invitado 1',
          event_code: 'ABC234',
        });
      case 'get_voter_state': {
        const mine = srv.votes.filter((v) => v.round_id === 'r1').at(-1);
        return json(route, {
          ok: true,
          family_label: 'Familia de prueba',
          event_code: 'ABC234',
          eligible: true,
          round_id: srv.status === 'VOTING' ? 'r1' : null,
          my_score: mine?.score ?? null,
          revision: mine ? srv.votes.length : null,
          block_reason: null,
          server_time: new Date().toISOString(),
        });
      }
      case 'cast_vote': {
        const prev = srv.votes.find((v) => v.key === args.p_idempotency_key);
        if (!prev)
          srv.votes.push({
            round_id: String(args.p_round_id),
            score: Number(args.p_score),
            key: String(args.p_idempotency_key),
          });
        return json(route, {
          ok: true,
          score: Number(args.p_score),
          revision: srv.votes.length,
          round_id: args.p_round_id,
          replay: !!prev,
        });
      }
      default:
        return json(route, null);
    }
  });
  // Realtime: sin websocket en las pruebas; la app debe caer al sondeo periódico.
  await page.routeWebSocket(/supabase\.e2e\.invalid/, (ws) => ws.close());
  return srv;
}
