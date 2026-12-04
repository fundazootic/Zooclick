-- =====================================================================
-- Migración 0002: funciones auxiliares, RLS, triggers de integridad
-- =====================================================================

-- ---------------------------------------------------------------------
-- Funciones auxiliares de autorización
-- ---------------------------------------------------------------------
create or replace function private.admin_role()
returns text
language sql stable security definer
set search_path = public, pg_temp
as $$
  select role from public.admin_users where user_id = auth.uid();
$$;

create or replace function public.is_admin()
returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select exists (select 1 from public.admin_users where user_id = auth.uid());
$$;

create or replace function public.is_full_admin()
returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select exists (select 1 from public.admin_users where user_id = auth.uid() and role = 'admin');
$$;

-- Lanza excepción si el usuario no tiene el rol requerido.
create or replace function private.require_admin(p_min_role text default 'operator')
returns uuid
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_role text := private.admin_role();
begin
  if v_role is null then
    raise exception 'NOT_AUTHORIZED' using errcode = '42501';
  end if;
  if p_min_role = 'admin' and v_role <> 'admin' then
    raise exception 'NOT_AUTHORIZED' using errcode = '42501';
  end if;
  return auth.uid();
end;
$$;

create or replace function private.sha256_hex(p text)
returns text
language sql immutable
set search_path = public, extensions, pg_temp
as $$
  select encode(extensions.digest(convert_to(p, 'UTF8'), 'sha256'), 'hex');
$$;

-- Genera una cadena aleatoria criptográfica con alfabeto sin caracteres ambiguos.
create or replace function private.random_code(p_len integer)
returns text
language plpgsql volatile
set search_path = public, extensions, pg_temp
as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; -- 31 símbolos
  v_out text := '';
  v_bytes bytea;
  v_b integer;
  i integer;
begin
  while char_length(v_out) < p_len loop
    v_bytes := extensions.gen_random_bytes(16);
    for i in 0..15 loop
      v_b := get_byte(v_bytes, i);
      -- Muestreo por rechazo para evitar sesgo de módulo (248 = 31*8).
      if v_b < 248 and char_length(v_out) < p_len then
        v_out := v_out || substr(v_alphabet, (v_b % 31) + 1, 1);
      end if;
    end loop;
  end loop;
  return v_out;
end;
$$;

create or replace function private.normalize_access_code(p_code text)
returns text
language sql immutable
as $$
  select case
    when regexp_replace(upper(coalesce(p_code, '')), '[^A-Z0-9]', '', 'g') ~ '^ZOO[A-Z0-9]{6}$'
      then 'ZOO-' || substr(regexp_replace(upper(p_code), '[^A-Z0-9]', '', 'g'), 4, 6)
    when regexp_replace(upper(coalesce(p_code, '')), '[^A-Z0-9]', '', 'g') ~ '^[A-Z0-9]{6}$'
      then 'ZOO-' || regexp_replace(upper(p_code), '[^A-Z0-9]', '', 'g')
    else null
  end;
$$;

create or replace function private.log(
  p_event uuid, p_actor_type text, p_actor uuid, p_action text, p_details jsonb default '{}'::jsonb)
returns void
language sql volatile security definer
set search_path = public, pg_temp
as $$
  insert into public.audit_logs (event_id, actor_type, actor_id, action, details)
  values (p_event, p_actor_type, p_actor, p_action, coalesce(p_details, '{}'::jsonb));
$$;

-- Limitador de ventana fija. Devuelve true si se permite la operación.
create or replace function private.rate_limit_hit(p_key text, p_max integer, p_window interval)
returns boolean
language plpgsql volatile security definer
set search_path = public, private, pg_temp
as $$
declare
  v_count integer;
begin
  insert into private.rate_limits as r (key, window_start, count)
  values (p_key, clock_timestamp(), 1)
  on conflict (key) do update
    set count = case when r.window_start < clock_timestamp() - p_window then 1 else r.count + 1 end,
        window_start = case when r.window_start < clock_timestamp() - p_window then clock_timestamp() else r.window_start end
  returning count into v_count;
  return v_count <= p_max;
end;
$$;

create or replace function private.rate_limit_exceeded(p_key text, p_max integer, p_window interval)
returns boolean
language sql stable security definer
set search_path = public, private, pg_temp
as $$
  select coalesce((
    select count >= p_max from private.rate_limits
    where key = p_key and window_start >= clock_timestamp() - p_window), false);
$$;

-- IP del cliente (solo para limitación de intentos, nunca como identidad).
create or replace function private.client_ip()
returns text
language plpgsql stable
as $$
declare
  v_headers json;
begin
  begin
    v_headers := nullif(current_setting('request.headers', true), '')::json;
  exception when others then
    v_headers := null;
  end;
  if v_headers is null then
    return 'unknown';
  end if;
  return coalesce(
    v_headers ->> 'cf-connecting-ip',
    split_part(v_headers ->> 'x-forwarded-for', ',', 1),
    v_headers ->> 'x-real-ip',
    'unknown');
end;
$$;

-- Marca la transacción actual como operación del motor del concurso.
create or replace function private.engine_on()
returns void
language sql volatile
as $$ select set_config('zooclick.engine', 'on', true); $$;

create or replace function private.engine_active()
returns boolean
language sql stable
as $$ select coalesce(current_setting('zooclick.engine', true), '') = 'on'; $$;

-- ---------------------------------------------------------------------
-- Triggers de integridad
-- ---------------------------------------------------------------------
create or replace function private.touch_updated_at()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger events_touch before update on public.events
  for each row execute function private.touch_updated_at();
create trigger participants_touch before update on public.participants
  for each row execute function private.touch_updated_at();
create trigger photos_touch before update on public.photos
  for each row execute function private.touch_updated_at();
create trigger settings_touch before update on public.event_settings
  for each row execute function private.touch_updated_at();

-- Las columnas de estado del concurso solo cambian a través del motor.
create or replace function private.guard_event_state()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if private.engine_active() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.status <> 'DRAFT' or new.current_round_id is not null or new.photos_locked_at is not null
       or new.awards_step <> 0 or new.paused_from is not null then
      raise exception 'STATE_CHANGE_FORBIDDEN' using errcode = '42501';
    end if;
    return new;
  end if;
  if new.status is distinct from old.status
     or new.paused_from is distinct from old.paused_from
     or new.current_round_id is distinct from old.current_round_id
     or new.phase_started_at is distinct from old.phase_started_at
     or new.phase_ends_at is distinct from old.phase_ends_at
     or new.paused_remaining_ms is distinct from old.paused_remaining_ms
     or new.photos_locked_at is distinct from old.photos_locked_at
     or new.shuffle_seed is distinct from old.shuffle_seed
     or new.awards_step is distinct from old.awards_step
     or new.awards_replay is distinct from old.awards_replay
     or new.is_demo is distinct from old.is_demo
     or new.code is distinct from old.code then
    raise exception 'STATE_CHANGE_FORBIDDEN' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger events_guard before insert or update on public.events
  for each row execute function private.guard_event_state();

-- Configuración bloqueada una vez iniciado el concurso (salvo opciones audiovisuales y avance).
create or replace function private.guard_settings()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_locked boolean;
begin
  if private.engine_active() then
    return new;
  end if;
  select photos_locked_at is not null into v_locked from public.events where id = new.event_id;
  if v_locked and (
       new.vote_seconds <> old.vote_seconds
    or new.transition_seconds <> old.transition_seconds
    or new.countdown_seconds <> old.countdown_seconds
    or new.min_participation_pct <> old.min_participation_pct
    or new.max_extensions_per_round <> old.max_extensions_per_round
    or new.extension_seconds <> old.extension_seconds
    or new.allow_early_close <> old.allow_early_close
    or new.repeat_pending_at_end <> old.repeat_pending_at_end
    or new.tiebreak_draw_enabled <> old.tiebreak_draw_enabled) then
    raise exception 'RULES_LOCKED' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create trigger settings_guard before update on public.event_settings
  for each row execute function private.guard_settings();

-- Fotografías: no se agregan, eliminan ni sustituyen una vez iniciado el concurso.
create or replace function private.guard_photos()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_event uuid := coalesce(new.event_id, old.event_id);
  v_locked boolean;
begin
  if private.engine_active() then
    return coalesce(new, old);
  end if;
  select photos_locked_at is not null into v_locked from public.events where id = v_event;
  if v_locked then
    raise exception 'PHOTOS_LOCKED' using errcode = 'P0001';
  end if;
  if tg_op = 'INSERT' then
    if new.public_code is not null or new.public_number is not null then
      raise exception 'PUBLIC_CODE_ASSIGNED_BY_SYSTEM' using errcode = 'P0001';
    end if;
    if (select count(*) from public.photos where event_id = new.event_id) >= 200 then
      raise exception 'PHOTO_LIMIT_REACHED' using errcode = 'P0001';
    end if;
  elsif tg_op = 'UPDATE' then
    if new.public_code is distinct from old.public_code or new.public_number is distinct from old.public_number then
      raise exception 'PUBLIC_CODE_ASSIGNED_BY_SYSTEM' using errcode = 'P0001';
    end if;
  end if;
  return coalesce(new, old);
end;
$$;
create trigger photos_guard before insert or update or delete on public.photos
  for each row execute function private.guard_photos();

-- Participantes y familias: altas/bajas solo antes del inicio.
-- Se permite cambiar la autorización de revelar el nombre en cualquier momento (consentimiento).
create or replace function private.guard_participants()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_event uuid := coalesce(new.event_id, old.event_id);
  v_locked boolean;
begin
  if private.engine_active() then
    return coalesce(new, old);
  end if;
  select photos_locked_at is not null into v_locked from public.events where id = v_event;
  if not v_locked then
    return coalesce(new, old);
  end if;
  if tg_op = 'UPDATE'
     and new.full_name = old.full_name
     and new.internal_code = old.internal_code
     and new.family_id is not distinct from old.family_id
     and new.event_id = old.event_id then
    return new; -- solo cambia reveal_name_authorized
  end if;
  raise exception 'PARTICIPANTS_LOCKED' using errcode = 'P0001';
end;
$$;
create trigger participants_guard before insert or update or delete on public.participants
  for each row execute function private.guard_participants();

create or replace function private.guard_families()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_event uuid := coalesce(new.event_id, old.event_id);
  v_locked boolean;
begin
  if private.engine_active() then
    return coalesce(new, old);
  end if;
  if tg_op = 'UPDATE' and (new.eligible is distinct from old.eligible
      or new.confirmed_at is distinct from old.confirmed_at
      or new.pseudonym is distinct from old.pseudonym
      or new.is_simulated is distinct from old.is_simulated) then
    raise exception 'STATE_CHANGE_FORBIDDEN' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' and (new.eligible or new.confirmed_at is not null or new.is_simulated) then
    raise exception 'STATE_CHANGE_FORBIDDEN' using errcode = '42501';
  end if;
  select photos_locked_at is not null into v_locked from public.events where id = v_event;
  if v_locked and tg_op <> 'UPDATE' then
    raise exception 'FAMILIES_LOCKED' using errcode = 'P0001';
  end if;
  return coalesce(new, old);
end;
$$;
create trigger families_guard before insert or update or delete on public.families
  for each row execute function private.guard_families();

-- Resultados cerrados: inmutables.
create or replace function private.guard_final_results()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    if old.is_final and coalesce(current_setting('zooclick.purge', true), '') <> 'on' then
      raise exception 'RESULTS_IMMUTABLE' using errcode = 'P0001';
    end if;
    return old;
  end if;
  if old.is_final then
    raise exception 'RESULTS_IMMUTABLE' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create trigger final_results_guard before update or delete on public.final_results
  for each row execute function private.guard_final_results();

-- Auditoría: solo inserción.
create or replace function private.guard_append_only()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if coalesce(current_setting('zooclick.purge', true), '') = 'on' and tg_op = 'DELETE' then
    return old;
  end if;
  raise exception 'AUDIT_APPEND_ONLY' using errcode = 'P0001';
end;
$$;
create trigger vote_audit_append_only before update or delete on public.vote_audit
  for each row execute function private.guard_append_only();
create trigger audit_logs_append_only before update or delete on public.audit_logs
  for each row execute function private.guard_append_only();

-- Votos: nunca se modifican fuera del motor (prohibido alterar puntuaciones).
create or replace function private.guard_votes()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if private.engine_active() then
    return coalesce(new, old);
  end if;
  if tg_op = 'DELETE' and coalesce(current_setting('zooclick.purge', true), '') = 'on' then
    return old;
  end if;
  raise exception 'VOTES_ENGINE_ONLY' using errcode = '42501';
end;
$$;
create trigger votes_guard before insert or update or delete on public.votes
  for each row execute function private.guard_votes();
create trigger tiebreak_votes_guard before insert or update or delete on public.tiebreak_votes
  for each row execute function private.guard_votes();

create or replace function private.guard_rounds()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if private.engine_active() then
    return coalesce(new, old);
  end if;
  if tg_op = 'DELETE' and coalesce(current_setting('zooclick.purge', true), '') = 'on' then
    return old;
  end if;
  raise exception 'ROUNDS_ENGINE_ONLY' using errcode = '42501';
end;
$$;
create trigger rounds_guard before insert or update or delete on public.rounds
  for each row execute function private.guard_rounds();
create trigger tiebreak_rounds_guard before insert or update or delete on public.tiebreak_rounds
  for each row execute function private.guard_rounds();

-- ---------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------
alter table public.admin_users        enable row level security;
alter table public.events             enable row level security;
alter table public.event_settings     enable row level security;
alter table public.families           enable row level security;
alter table public.participants       enable row level security;
alter table public.voter_credentials  enable row level security;
alter table public.voter_sessions     enable row level security;
alter table public.photos             enable row level security;
alter table public.rounds             enable row level security;
alter table public.tiebreak_rounds    enable row level security;
alter table public.votes              enable row level security;
alter table public.tiebreak_votes     enable row level security;
alter table public.vote_audit         enable row level security;
alter table public.final_results      enable row level security;
alter table public.audit_logs         enable row level security;
alter table public.event_public_state enable row level security;

-- Por defecto Supabase concede privilegios amplios; los retiramos y concedemos lo mínimo.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all tables in schema private from anon, authenticated;

-- Estado público: lectura para todos (sin datos personales ni puntuaciones).
grant select on public.event_public_state to anon, authenticated;
create policy public_state_read on public.event_public_state for select to anon, authenticated using (true);

-- admin_users: cada administrador ve su propio registro; admins completos ven todos.
grant select on public.admin_users to authenticated;
create policy admin_users_self on public.admin_users for select to authenticated
  using (user_id = auth.uid() or public.is_full_admin());

-- Eventos y configuración: lectura para operadores/admins; escritura de campos no críticos para admins.
grant select, insert, update on public.events to authenticated;
create policy events_read on public.events for select to authenticated using (public.is_admin());
create policy events_insert on public.events for insert to authenticated with check (public.is_full_admin());
create policy events_update on public.events for update to authenticated
  using (public.is_full_admin()) with check (public.is_full_admin());

grant select, insert, update on public.event_settings to authenticated;
create policy settings_read on public.event_settings for select to authenticated using (public.is_admin());
create policy settings_insert on public.event_settings for insert to authenticated with check (public.is_full_admin());
create policy settings_update on public.event_settings for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Datos de menores y familias: solo administradores completos.
grant select, insert, update, delete on public.participants to authenticated;
create policy participants_all on public.participants for all to authenticated
  using (public.is_full_admin()) with check (public.is_full_admin());

grant select, insert, update, delete on public.families to authenticated;
create policy families_admin on public.families for all to authenticated
  using (public.is_full_admin()) with check (public.is_full_admin());

-- Fotografías: los operadores ven metadatos (sin nombres); admins gestionan.
grant select, insert, update, delete on public.photos to authenticated;
create policy photos_read on public.photos for select to authenticated using (public.is_admin());
create policy photos_write on public.photos for insert to authenticated with check (public.is_full_admin());
create policy photos_update on public.photos for update to authenticated
  using (public.is_full_admin()) with check (public.is_full_admin());
create policy photos_delete on public.photos for delete to authenticated using (public.is_full_admin());

-- Rondas: lectura administrativa.
grant select on public.rounds, public.tiebreak_rounds to authenticated;
create policy rounds_read on public.rounds for select to authenticated using (public.is_admin());
create policy tb_rounds_read on public.tiebreak_rounds for select to authenticated using (public.is_admin());

-- Resultados y auditoría: solo administradores completos.
grant select on public.final_results, public.audit_logs to authenticated;
create policy results_read on public.final_results for select to authenticated using (public.is_full_admin());
create policy audit_read on public.audit_logs for select to authenticated using (public.is_full_admin());

-- votes, tiebreak_votes, vote_audit, voter_credentials, voter_sessions:
-- sin políticas => sin acceso directo. Solo funciones del motor y reportes administrativos.
