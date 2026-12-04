-- =====================================================================
-- Migración 0004: almacenamiento privado de fotografías y Realtime
-- =====================================================================

-- Bucket privado para fotografías (solo WEBP/JPEG re-codificados por el panel).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 8388608, array['image/webp', 'image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Bucket público para logotipos institucionales (sin SVG para evitar XSS).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('branding', 'branding', true, 2097152, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- ¿Puede el público ver este objeto en este momento?
--  * La fotografía de la ronda actual (votación, pausa, cierre, transición).
--  * La siguiente fotografía durante transición o cuenta regresiva (precarga).
--  * Las fotografías ganadoras ya reveladas durante la premiación.
create or replace function public.photo_object_viewable(p_name text)
returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.photos ph
    join public.events e on e.id = ph.event_id
    where (ph.mobile_path = p_name or ph.hd_path = p_name)
      and e.archived_at is null
      and (
        (e.status in ('VOTING', 'PAUSED', 'ROUND_CLOSED', 'TRANSITION')
          and exists (select 1 from public.rounds r where r.id = e.current_round_id and r.photo_id = ph.id))
        or (e.status in ('TRANSITION', 'COUNTDOWN')
          and ph.id = (select r2.photo_id from public.rounds r2 where r2.id = private.next_scheduled_round(e.id)))
        or (e.status in ('AWARDS', 'FINISHED')
          and exists (select 1 from public.event_public_state ps, jsonb_array_elements(ps.awards) a
                      where ps.event_id = e.id
                        and (a ->> 'photo_hd_path' = p_name or a ->> 'photo_mobile_path' = p_name)))
      )
  );
$$;
revoke all on function public.photo_object_viewable(text) from public;
grant execute on function public.photo_object_viewable(text) to anon, authenticated;

create policy zooclick_photos_admin_write on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and public.is_full_admin());
create policy zooclick_photos_admin_update on storage.objects for update to authenticated
  using (bucket_id = 'photos' and public.is_full_admin()) with check (bucket_id = 'photos' and public.is_full_admin());
create policy zooclick_photos_admin_delete on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and public.is_full_admin());
create policy zooclick_photos_staff_read on storage.objects for select to authenticated
  using (bucket_id = 'photos' and public.is_admin());
create policy zooclick_photos_public_read on storage.objects for select to anon, authenticated
  using (bucket_id = 'photos' and public.photo_object_viewable(name));

create policy zooclick_branding_admin_write on storage.objects for insert to authenticated
  with check (bucket_id = 'branding' and public.is_full_admin());
create policy zooclick_branding_admin_update on storage.objects for update to authenticated
  using (bucket_id = 'branding' and public.is_full_admin()) with check (bucket_id = 'branding' and public.is_full_admin());
create policy zooclick_branding_admin_delete on storage.objects for delete to authenticated
  using (bucket_id = 'branding' and public.is_full_admin());

-- Realtime: solo el estado público (sin datos personales ni puntuaciones).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.event_public_state;
  end if;
end;
$$;
