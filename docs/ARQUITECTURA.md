# Arquitectura de ZooClick

## Visión general

```
 Celulares (/vote)  ─┐                         ┌─ Postgres (RLS + RPC SECURITY DEFINER)
 Proyector (/screen) ─┼─ HTTPS ─ Supabase ─────┼─ Realtime (tabla event_public_state)
 Admin (/admin)      ─┘   (anon key / JWT)     ├─ Storage: photos (privado), branding (público)
                                               └─ Auth (solo administradores/operadores)
 Frontend estático: Cloudflare Pages (React + Vite)
```

No hay servidor propio ni Edge Functions: **la base de datos es la autoridad**. El frontend solo invoca funciones RPC; el rol `anon` no puede leer ni escribir tablas directamente (salvo `event_public_state`, que no contiene datos privados).

## Principios

1. **Ningún valor del cliente determina permisos, identidad, puntuaciones ni tiempos.** La familia se identifica por un token de sesión cuyo hash se valida en cada llamada; la ronda abierta, el instante oficial y la elegibilidad se calculan en el servidor con `clock_timestamp()`.
2. **La IP no identifica a nadie.** Solo se usa como una de varias claves de *rate limiting* (junto con el evento y la sesión).
3. **LocalStorage no es seguridad.** Guarda el token solo para reanudar la sesión; el token se puede revocar (transferencia) y se valida contra su hash SHA-256.
4. **Auditoría completa.** Cada voto (inserción, cambio, reintento idempotente, rechazo) queda en `vote_audit`; cada acción administrativa en `audit_logs`. Ambas tablas son *append-only* por trigger.

## Modelo de datos (resumen)

| Tabla | Contenido |
|---|---|
| `admin_users` | Usuarios de Supabase Auth autorizados: `admin` (todo) u `operator` (controla el concurso, sin datos personales) |
| `events`, `event_settings` | Evento, estado y reglas (tiempos, participación mínima, extensiones, desempate, retención) |
| `families`, `participants` | Familias votantes (seudónimo) y niños (nombre visible solo para admin; `reveal_name_authorized`) |
| `voter_credentials`, `voter_sessions` | Hash de códigos de acceso de un solo uso y de tokens de sesión |
| `photos` | Una foto por niño, hash SHA-256 único por evento, rutas thumb/móvil/HD, código público `FOTO-NNN` |
| `rounds`, `tiebreak_rounds` | Rondas (principal/desempate) con inicio, fin, extensiones, estado y elegibles congelados |
| `votes`, `tiebreak_votes` | Un voto por familia y ronda (y por foto); `revision` cuenta los cambios |
| `vote_audit`, `audit_logs` | Auditoría inmutable |
| `final_results` | Ranking y TOP 4 inmutables tras el cálculo, incluido el sorteo (la columna se llama `top3` por compatibilidad y guarda los 4 premiados) |
| `event_public_state` | Proyección pública del estado (lo único publicado por Realtime) |

## Máquina de estados

```
DRAFT → LOBBY → COUNTDOWN → VOTING ⇄ PAUSED
                             │
                             ▼
                        ROUND_CLOSED → TRANSITION → (siguiente foto) VOTING …
                             │
                             ▼ (última ronda)
                        CALCULATING → TIEBREAK (si hay empate en TOP 4) → CALCULATING
                             │
                             ▼
                        RESULTS_READY → AWARDS → FINISHED
```

- Un trigger impide cambiar `events.status` salvo desde el motor (`private.engine_on()`).
- `tick_event(codigo)` es idempotente y lo puede invocar cualquiera: avanza las fases vencidas con `FOR NO KEY UPDATE SKIP LOCKED`. El proyector y el panel lo llaman cada segundo; los celulares lo usan como respaldo. Opcionalmente puede programarse con `pg_cron` (ver DESPLIEGUE).
- Las reglas (`event_settings` que afectan la equidad) y las fotos quedan bloqueadas al iniciar.

## Votación

`cast_vote(token, round_id, score, idempotency_key)`:

1. Valida el token (hash), la sesión activa y el *rate limit* (60 llamadas / 10 s por sesión).
2. Toma `FOR SHARE` sobre la ronda: un cierre concurrente espera a los votos en curso, de modo que ningún voto aceptado queda fuera ni entra uno tardío.
3. Verifica: ronda abierta según el reloj del servidor, familia elegible en la lista congelada, foto que no pertenece a la familia.
4. Inserta o actualiza (cuenta la última selección, `revision++`); un reintento con la misma `idempotency_key` se reconoce como *replay*.
5. Devuelve `{ok:false,error}` en lugar de lanzar excepción para que el rechazo quede auditado.

## Participación mínima

`min_required = ceil(elegibles × pct / 100)` con aritmética entera. Si una ronda vence sin alcanzarlo: se ofrece la extensión (hasta el máximo configurado), luego el operador puede marcarla pendiente y repetirla al final (una sola vez) según la regla configurada.

Elegibles de cada foto: con códigos por familia, todas las familias habilitadas (excepto la del niño de la foto). Con el **código general** en un evento real, solo las personas habilitadas que siguen conectadas al abrir la foto (latido del celular, cada 10 s, en los últimos 25 s): un celular bloqueado o una entrada duplicada no frena el concurso. Los votos de quien se reconecta durante la ronda cuentan igual.

## Cálculo de resultados

- Promedios exactos: se comparan fracciones con multiplicación cruzada; en SQL con claves enteras `div(puntos × K, votos)` con K = mcm de los conteos. Nunca se usan flotantes.
- Desempate: promedio → % de 5 → % de 4 → ronda especial de desempate → sorteo auditable con aleatoriedad criptográfica (candidatas, orden resultante, instante y nonce guardados en `tiebreak_rounds.draw_results` y en `audit_logs`; se ejecuta una sola vez y luego se reutiliza).
- Solo se resuelven los empates que afectan al TOP 4.
- El motor TypeScript (`src/lib/ranking/engine.ts`) replica la lógica y las pruebas verifican la paridad con SQL.

## Fotografías

- Procesamiento en el navegador del administrador: validación por *magic bytes*, HEIC→JPEG (`heic2any`, cargado bajo demanda), orientación EXIF aplicada, recodificación en canvas (elimina EXIF/GPS), versiones miniatura (420 px), móvil (1280 px, ≤ 250 KB) y HD (2560 px), sin recorte. Durante la votación los celulares **no** descargan la foto (se ve en la pantalla gigante); solo el proyector usa la versión HD y el panel la miniatura.
- Bucket `photos` **privado**: la política `photo_object_viewable(name)` solo permite URL firmadas para la foto actual, la siguiente (precarga durante transición/cuenta regresiva) y las ganadoras ya reveladas. Las demás fotos no son accesibles para el público en ningún momento.

## Sincronización en el cliente

- Suscripción Realtime a `event_public_state` + sondeo de respaldo (2 s sin Realtime, 12 s con Realtime). Solo se aceptan versiones más nuevas.
- Desfase de reloj estimado con `server_time()` (punto medio del RTT); todos los temporizadores usan la hora del servidor.
- El proyector es un escenario fijo de 1920×1080 escalado a la pantalla.

## Seguridad de la interfaz

- CSP estricta y cabeceras de seguridad en `public/_headers`.
- Sin `dangerouslySetInnerHTML`; los CSV se protegen contra inyección de fórmulas.
- `prefers-reduced-motion` y el nivel de animaciones del evento se respetan.
