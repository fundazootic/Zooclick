# AGENTS.md – Guía para agentes de IA y colaboradores

## Proyecto

ZooClick – La foto más divertida (Fundación Zoológica de Cali). Concurso fotográfico en vivo: admin (`/admin`), proyector (`/screen/:code`), votación móvil (`/vote/:code`). Todo el texto de usuario y la documentación están **en español**.

## Reglas no negociables

1. La **base de datos es la autoridad**. Permisos, identidad del votante, elegibilidad, tiempos oficiales, puntuaciones, resultados y sorteo se deciden en funciones SQL (`SECURITY DEFINER`, `search_path` fijo). Nunca muevas esa lógica al cliente ni confíes en valores enviados por el navegador.
2. Nunca uses ni expongas la clave `service_role`. El frontend solo usa la clave anon (`VITE_SUPABASE_ANON_KEY`).
3. Nunca subas credenciales, `.env`, fotografías reales de menores ni datos personales. El modo demo usa imágenes sintéticas (`src/lib/demoArt.ts`).
4. La IP no es un identificador; LocalStorage no es un mecanismo de seguridad.
5. Sin recursos protegidos de terceros (logos, personajes, texturas, música). Sonidos: WebAudio sintetizado.
6. No inventes credenciales ni simules conexiones exitosas. No declares aprobada una prueba que no ejecutaste.
7. Aritmética de resultados **exacta** (enteros/BigInt, multiplicación cruzada). Nada de flotantes para comparar promedios.

## Estructura

```
supabase/migrations/   Esquema, seguridad (RLS, triggers), motor del concurso, storage/realtime, demo y permisos
supabase/tests/        Shim de Supabase para Postgres local + pruebas de BD (vitest) + prueba de carga
src/lib/               Lógica pura (ranking, csv, códigos, imagen, tiempo, sonido)
src/services/          Llamadas RPC/Storage (adminApi, voterApi, publicApi, photoService…)
src/hooks/             Estado público en tiempo real, reloj del servidor, autenticación
src/pages/             vote/, screen/, admin/ (pestañas en admin/tabs)
tests/e2e/             Playwright con Supabase simulado (mockSupabase.ts)
docs/                  Arquitectura, despliegue, manual, checklist, seguridad, problemas
```

## Cambios en la base de datos

- Agrega **nuevas migraciones** con prefijo de fecha creciente; no edites migraciones ya desplegadas.
- Funciones nuevas: PostgreSQL (y los privilegios por defecto de Supabase) otorgan EXECUTE a `public`/`anon`/`authenticated` al crearlas. En cada migración nueva ejecuta `revoke execute on function … from public, anon, authenticated;` y luego `grant execute` solo al rol necesario (patrón de `…0005_demo_and_grants.sql`). Los auxiliares van en el esquema `private`.
- Bloqueos: usa `FOR NO KEY UPDATE` sobre `events`/`rounds` (evita interbloqueos con las FK de `votes`).
- Las mutaciones de estado deben llamar `private.engine_on()`; los triggers rechazan cambios fuera del motor.
- Toda acción administrativa se registra con `private.log(...)`.

## Verificación obligatoria antes de entregar

```bash
npm run typecheck && npm run lint && npm test && npm run build
```

```bash
npm run test:db
```

```bash
npm run test:load
```

```bash
npm run test:sim
```

```bash
npm run test:e2e
```

`test:db`, `test:load` y `test:sim` necesitan PostgreSQL 16 local (`PG_BIN` si no está en `/usr/lib/postgresql/16/bin`). Si cambias la lógica de clasificación, actualiza **a la vez** `private.compute_ranking` (SQL) y `src/lib/ranking/engine.ts`; la prueba de paridad debe pasar.

## Estilo

- TypeScript estricto (`noUncheckedIndexedAccess`), alias `@/` → `src/`.
- Tailwind 4 con los colores de `src/index.css` (`jungle`, `emerald`, `tropical`, `mango`, `cream`).
- Accesibilidad: roles ARIA en controles de voto, contraste alto, `prefers-reduced-motion`.
- Mensajes de error al usuario mediante `src/lib/errors.ts` (códigos del servidor → texto en español).
