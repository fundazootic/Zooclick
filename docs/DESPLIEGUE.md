# Despliegue de ZooClick

Estado actual: el código, las migraciones y la CI están listos. **La conexión a un proyecto Supabase real y a Cloudflare Pages no se ha realizado**: requiere credenciales de la Fundación que no se incluyen en el repositorio. Siga estos pasos.

## 1. Crear el proyecto Supabase

1. En <https://supabase.com/dashboard> cree un proyecto (región recomendada: `us-east-1` o la más cercana a Colombia disponible).
2. Guarde la contraseña de la base de datos en un gestor de contraseñas (no en el repositorio).
3. En **Project Settings → API** copie:
   - **Project URL** → `VITE_SUPABASE_URL`
   - **anon / publishable key** → `VITE_SUPABASE_ANON_KEY`
   - La clave **service_role / secret** **no se usa** en ZooClick. No la copie en ningún archivo ni variable `VITE_*`.

Para el día del evento se recomienda un plan pago (Pro) o al menos verificar los límites del plan gratuito: conexiones Realtime simultáneas, peticiones y que el proyecto no esté en pausa por inactividad.

## 2. Base de datos

Las migraciones están en `supabase/migrations/` y deben aplicarse **en orden**.

**Opción A – Supabase CLI (recomendada):**

```bash
npx supabase login
```

```bash
npx supabase link --project-ref SU_PROJECT_REF
```

```bash
npx supabase db push
```

**Opción B – Editor SQL del dashboard:** ejecute el contenido de cada archivo `.sql` en orden (`…0001_schema`, `…0002_security`, `…0003_engine`, `…0004_storage_realtime`, `…0005_demo_and_grants`, `20261204000001_demo_guests_autopilot`, `20261204000002_general_access`, `20261204000003_safeupdate_compat`, `20261204000004_live_crowd`, `20261204000005_optional_photo_participant`, `20261204000006_live_window`, `20261204000007_top4`).

Las migraciones crean: tablas, RLS, funciones RPC, triggers de protección, los buckets `photos` (privado) y `branding` (público), las políticas de Storage y agregan `event_public_state` a la publicación `supabase_realtime`.

Verificación rápida en el editor SQL:

```sql
select public.server_time();
select count(*) from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'event_public_state';
```

## 3. Autenticación y primer administrador

1. **Authentication → Providers → Email**: deje habilitado el acceso por correo y contraseña.
2. **Authentication → Sign In / Providers**: desactive **“Allow new users to sign up”**. Los administradores se crean manualmente; aunque alguien se registrara, no tendría permisos sin una fila en `admin_users`.
3. **Authentication → URL Configuration**: Site URL = URL pública de la app (p. ej. `https://zooclick.pages.dev`).
4. **Authentication → Users → Add user**: cree el usuario del administrador (correo + contraseña robusta, “Auto confirm”).
5. En el editor SQL, otórguele el rol:

```sql
insert into public.admin_users (user_id, role, display_name)
select id, 'admin', 'Administrador principal' from auth.users where email = 'correo-del-admin@ejemplo.org';
```

Para un operador (controla el concurso sin ver nombres ni códigos) use `'operator'`.

## 4. Frontend en Cloudflare Pages

1. En Cloudflare → **Workers & Pages → Create → Pages → Connect to Git**, seleccione el repositorio.
2. Configuración de compilación:
   - Framework preset: *None* (o Vite)
   - Build command: `npm run build`
   - Build output directory: `dist`
3. Variables de entorno (Production y Preview):
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   - `VITE_PUBLIC_APP_URL` (URL final; se usa en el QR)
   - `NODE_VERSION` = `22`
4. Despliegue. `public/_headers` aplica CSP y cabeceras de seguridad. Las rutas de la SPA (`/admin`, `/vote/…`, `/screen/…`) funcionan sin `_redirects`: Pages sirve `index.html` automáticamente y, si el proyecto se creó como **Worker**, `wrangler.jsonc` define `not_found_handling: "single-page-application"`. No agregue un `_redirects` con `/* /index.html 200`: Workers lo rechaza por bucle infinito.

> **Si Cloudflare creó un Worker en lugar de Pages** (la URL del panel contiene `/workers/services/`): deje el comando de despliegue `npx wrangler deploy` y defina las variables `VITE_*` como **variables de compilación** (*Settings → Build → Variables and secrets*), no como variables de ejecución: Vite las incorpora al compilar. Si usa un dominio propio o Supabase con dominio personalizado, ajuste `img-src` y `connect-src` en `_headers`.

Alternativa por CLI:

```bash
npm run build && npx wrangler pages deploy dist --project-name zooclick
```

## 5. GitHub

- La CI (`.github/workflows/ci.yml`) ejecuta: typecheck, lint, pruebas unitarias, build, migraciones + pruebas de BD en PostgreSQL 16, prueba de carga y E2E.
- No requiere secretos. Nunca agregue la `service_role` a GitHub.
- Proteja la rama principal exigiendo que la CI pase antes de fusionar.

## 6. (Opcional) Avance de fases desde el servidor con pg_cron

El proyector y el panel invocan `tick_event` cada segundo; con que uno de ellos esté abierto, el concurso avanza. Como respaldo adicional puede habilitar la extensión `pg_cron` (**Database → Extensions**) y programar:

```sql
select cron.schedule('zooclick-tick', '2 seconds',
  $$ select public.tick_event(code) from public.events
     where status in ('COUNTDOWN','VOTING','ROUND_CLOSED','TRANSITION') $$);
```

Retírelo después del evento con `select cron.unschedule('zooclick-tick');`.

## 7. Ensayo general

1. Inicie sesión en `/admin`, cree un evento de **demostración** y cargue los participantes ficticios.
2. Abra `/screen/CODIGO` en el proyector y varios celulares en `/vote/CODIGO`.
3. Recorra todo el flujo, incluidos pausa, extensión, desempate y premiación.
4. Reinicie la demostración o elimine el evento.

Consulte la [lista de verificación del día del evento](CHECKLIST_DIA_DEL_EVENTO.md).
