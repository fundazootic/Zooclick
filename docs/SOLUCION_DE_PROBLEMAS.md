# Solución de problemas

| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| La app muestra “Configuración pendiente” | Faltan `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` en la compilación | Configúrelas en Cloudflare Pages (o `.env.local`) y vuelva a desplegar: Vite las incorpora al compilar |
| “Tu cuenta no tiene permisos administrativos en ZooClick” | El usuario existe en Auth pero no en `admin_users` | Ejecute el `insert into public.admin_users …` de DESPLIEGUE.md |
| Una familia dice “código inválido” | Error de digitación, código ya usado o regenerado | Verifique en *Códigos de acceso*; si ya fue usado en otro celular use **Transferir** |
| “Demasiados intentos…” | Límite de activaciones fallidas (por IP o por evento) | Espere 10 minutos o, si muchas familias comparten Wi-Fi y se equivocan, ayúdelas a digitar con cuidado |
| El celular se queda en “Preparando la sala…” o “Conectando con el concurso…” | Red lenta o una petición colgada (cambio de Wi-Fi a datos), o el celular tiene una versión vieja de la app | Desde esta versión cada petición se corta a los 12 s (6 s el voto) y se reintenta sola; el celular muestra **Reintentar** / **Recargar**. Si persiste, recargue la página: el ingreso y los votos se conservan en el servidor |
| El celular muestra “Reconectando…” | Pérdida de red | La sesión y los votos están en el servidor: al volver la red se sincroniza solo. Si se cerró el navegador, basta con abrir de nuevo el enlace (la sesión se reanuda) |
| El panel o el proyector se quedan “cargando” o congelados a mitad del concurso | Servidor o red saturados (60 celulares descargando la misma foto por el mismo Wi-Fi, o Supabase lento) | Recargue la pestaña: el concurso sigue en el servidor y retoma donde iba. Conecte el computador del panel/proyector por cable o a una red distinta de la del público. En Supabase revise *Reports* (CPU, Disk IO, conexiones) y *Logs* a la hora del fallo |
| El indicador del proyector dice “Sincronizando” en lugar de “En vivo” | Realtime no disponible (red, firewall o límite del plan) | El sistema sigue funcionando por sondeo cada 2 s. Revise la red o el estado de Supabase |
| El temporizador no avanza tras llegar a 0 | Ninguna pantalla está invocando el avance | Mantenga abiertos el proyector o el centro de control (llaman `tick_event` cada segundo); como respaldo use `pg_cron` |
| No se puede **Extender** | La ronda ya alcanzó el mínimo o se agotaron las extensiones | Use **Avanzar ahora** o **Marcar pendiente y avanzar** |
| No se puede **Cerrar votación** | No todas las familias habilitadas votaron | Espere el fin del tiempo |
| No se puede cambiar una regla | El concurso ya inició (reglas bloqueadas) | Es intencional para garantizar la equidad |
| Una foto HEIC no se procesa | Navegador sin soporte o archivo dañado | Use Safari o conviértala a JPG; vuelva a intentar |
| “Archivo idéntico ya cargado” | Misma imagen (hash SHA-256) | Es la protección contra duplicados |
| El sonido no se oye en el proyector | El navegador bloquea audio sin interacción | Haga clic en “activar sonido y pantalla completa” |
| “No veo la foto en el celular” | Es intencional: la foto se ve solo en la pantalla gigante | El celular muestra el código de la foto y los botones; así no se satura la red del lugar |
| Se perdieron los códigos impresos | Los códigos no se pueden volver a mostrar | Antes del inicio: **Regenerar códigos no usados**. Después: **Transferir** familia por familia |

## Diagnóstico en la base de datos

```sql
-- Estado público del evento
select status, round_number, total_rounds, phase_ends_at, version
from public.event_public_state where event_code = 'CODIGO';

-- Últimas acciones administrativas
select created_at, action, details from public.audit_logs order by created_at desc limit 30;

-- Rechazos de votos recientes
select server_ts, family_pseudonym, reason from public.vote_audit where action = 'rejected' order by server_ts desc limit 30;
```
