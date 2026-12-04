# Seguridad, privacidad, respaldos y eliminación de datos

## Datos que se tratan

| Dato | Dónde | Quién lo ve |
|---|---|---|
| Nombre del niño y código interno | `participants` | Solo administradores (`admin`) |
| Autorización para mostrar el nombre | `participants.reveal_name_authorized` | Administradores; el nombre solo aparece en premiación si está autorizado |
| Nombre de la familia | `families.label` | Administradores; la propia familia en su celular |
| Seudónimo de la familia | `families.pseudonym` | Administradores y operadores; aparece en auditorías |
| Fotografías | Bucket privado `photos` | Admin/operador; el público solo la foto en curso, la siguiente (precarga) y las ganadoras reveladas, mediante URL firmadas de corta duración |
| Códigos de acceso y tokens | Solo hash SHA-256 | Nadie (el texto plano se muestra una vez al generarlo) |
| IP de solicitudes fallidas | `private.rate_limits` (agregado por ventana) | Solo para limitar abusos; no identifica votantes |

Las fotos se recodifican sin metadatos EXIF ni coordenadas GPS antes de subirse.

## Controles de seguridad

- RLS habilitada en todas las tablas; `anon` no tiene acceso directo a tablas con datos.
- Todas las operaciones pasan por funciones RPC `SECURITY DEFINER` con `search_path` fijo; los auxiliares viven en el esquema `private`, no expuesto por la API.
- Triggers que bloquean: cambios de estado fuera del motor, edición de reglas/fotos/participantes después del inicio, modificación de resultados finales y de auditorías.
- Límites de intentos: 30 activaciones fallidas por IP y 300 por evento cada 10 minutos; 60 llamadas de voto por sesión cada 10 s.
- CSP estricta y cabeceras de seguridad (`public/_headers`).
- El frontend solo usa la clave **anon**. La `service_role` no se usa en ningún lugar del proyecto.

## Respaldos

- Supabase realiza copias diarias en planes pagos (Point-in-Time Recovery opcional). Verifíquelo en **Database → Backups** antes del evento.
- Respaldo manual antes del evento (con la cadena de conexión del dashboard; no la guarde en el repositorio):

```bash
pg_dump "$SUPABASE_DB_URL" --schema=public --schema=private --data-only -Fc -f zooclick-respaldo.dump
```

- Las fotos originales deben conservarse en el repositorio institucional de la Fundación, **nunca** en GitHub.
- Los reportes CSV descargados al finalizar son el registro oficial de resultados.

## Eliminación segura

- **Desde la app**: *Configuración → Eliminar evento y datos* (escriba el código del evento). Borra en una transacción: evento, configuración, familias, participantes, credenciales, sesiones, rondas, votos, auditoría y resultados; luego elimina del Storage todas las versiones de las fotos del evento y su logotipo. Solo se permite antes de iniciar, después de finalizar o en eventos de demostración.
- **Plazo de conservación**: el campo *días de conservación* sirve como política documentada y recordatorio en la pantalla de configuración; **la eliminación no es automática**: debe ejecutarla un administrador al vencer el plazo.
- Verificación posterior en el editor SQL:

```sql
select count(*) from public.events where code = 'CODIGO';
select count(*) from storage.objects where bucket_id = 'photos' and name like 'events/EVENT_ID/%';
```

- Las copias de seguridad de Supabase conservan los datos hasta su propia rotación; tenga esto en cuenta en la política de privacidad.

## Recomendaciones operativas

- Cuentas de administrador con contraseñas robustas y únicas; active MFA en Supabase cuando esté disponible para su plan.
- Revoque (elimine de `admin_users`) a los operadores temporales después del evento.
- No comparta el CSV de códigos por canales públicos.
