# Manual del administrador – ZooClick

## Roles

| Rol | Puede |
|---|---|
| **Administrador** (`admin`) | Todo: crear/duplicar/archivar/eliminar eventos, participantes con nombres, fotos, códigos de acceso, configuración, resultados y reportes |
| **Operador** (`operator`) | Ver el resumen, controlar el concurso (centro de control), ver fotos y ajustes no sensibles. No ve nombres de niños, códigos ni reportes |

Ingrese en `/admin` con el correo y contraseña creados según [DESPLIEGUE.md](DESPLIEGUE.md#3-autenticación-y-primer-administrador).

## 1. Crear el evento

En **Eventos → Nuevo evento** escriba el nombre, la fecha y la descripción. El sistema asigna un **código de evento** de 6 caracteres (por ejemplo `K7M2QX`), que forma las URL:

- Celulares: `https://SU-DOMINIO/vote/K7M2QX`
- Proyector: `https://SU-DOMINIO/screen/K7M2QX`

También puede **duplicar** un evento anterior (copia la configuración, no los datos) o crear un **evento de demostración**.

## 2. Configuración (pestaña *Configuración*)

- Tiempo de votación (predeterminado 15 s), transición (3 s) y cuenta regresiva inicial (5 s).
- Participación mínima por fotografía (90 %), extensiones permitidas por ronda y su duración. Con el código general, el porcentaje se calcula sobre las personas **conectadas** al abrir cada foto (quien bloqueó el celular o cerró la página no cuenta).
- Cierre anticipado cuando todos votaron, repetición de rondas pendientes al final, sorteo público si persiste el empate.
- Avance automático, sonidos, música de sala de espera y nivel de animaciones.
- Logotipo institucional: por defecto se muestra el de la Fundación Zoológica de Cali (incluido en `public/brand/`); puede reemplazarse por evento (PNG/JPG/WEBP, máx. 2 MB).
- Días de conservación de los datos tras el evento.
- **Ingreso de participantes** (ver abajo).

### Ingreso de participantes

| Modo | Cómo entran | Cuándo usarlo |
|---|---|---|
| **Código general del evento** (predeterminado) | Todos escanean el mismo QR del proyector (o escriben el código del evento en la página de inicio) y pulsan **«¡Entrar a la sala!»**. Cada celular queda como “Participante 1, 2, 3…”. | Es el modo recomendado: no hay tarjetas que imprimir ni repartir. |
| **Código individual por familia** | Cada familia escribe su código `ZOO-XXXXXX` de un solo uso (pestaña *Códigos de acceso*). | Si se necesita impedir que una familia califique la foto de su propio niño o controlar exactamente quién vota. |

- **Pedir el nombre al ingresar** (solo con código general; **desactivado** por defecto): si se activa, cada persona escribe su nombre (2 a 40 letras) antes de entrar. El nombre aparece en el panel y en los reportes de auditoría, nunca en la pantalla gigante. Puede activarse o desactivarse en cualquier momento, incluso con el concurso en curso.
- El modo de ingreso queda **bloqueado** al iniciar el concurso.
- Limitaciones del código general: cualquiera que tenga el QR puede entrar (no lo publique fuera del evento), una misma persona podría entrar desde varios celulares o navegadores, y el sistema no puede saber cuál foto es del propio niño de quien vota. Cada celular sigue votando una sola vez por foto, y quien entra con el concurso en curso vota desde la foto siguiente.

> Al iniciar el concurso, las reglas marcadas con candado quedan **bloqueadas** para garantizar la equidad. El avance automático, los sonidos y la música pueden cambiarse en cualquier momento.

## 3. Participantes (pestaña *Participantes*, solo admin)

- Agregue niños uno a uno o **importe un CSV** (separado por `;` o `,`) con las columnas `nombre; codigo; familia; autoriza_nombre`. Descargue la plantilla desde la pestaña.
- `codigo` es el código interno del niño (p. ej. `P012`); `familia` agrupa a los hermanos en una misma familia votante (**opcional** con el código general: puede dejarse vacía); `autoriza_nombre` (`si`/`no`) indica si el nombre puede mostrarse en la premiación.
- La fotografía se ve **solo en la pantalla gigante**: el celular muestra «¡Mira la pantalla gigante!», el código de la foto (FOTO-012) y los 5 botones de calificación. Así los celulares no descargan imágenes y no saturan la conexión a internet del lugar.
- Cada celular vota **una vez por fotografía**. Con códigos por familia, además, una familia **nunca puede calificar las fotos de sus propios niños** (esas rondas se le muestran como “Descansa esta ronda”).

## 4. Fotografías (pestaña *Fotografías*)

- Arrastre las imágenes o selecciónelas (JPG, PNG, WEBP, HEIC; hasta 30 MB). Se procesan en su navegador: se corrige la orientación, se eliminan metadatos y ubicación GPS y se generan tres tamaños.
- Si el nombre del archivo contiene el código interno (`P012.jpg`, `foto-P012.heic`), se asocia automáticamente; si no, asígnelo con el selector.
- Los archivos idénticos se detectan por huella SHA-256 y no se duplican.
- Cada niño tiene **una sola foto**. **Asociar la foto a un niño es opcional**: una foto sin niño se presenta y se premia solo con su código `FOTO-NNN` (sin nombre en la premiación) y nadie queda excluido de calificarla. Asocie las fotos si quiere mostrar el nombre de los ganadores autorizados o, con códigos por familia, impedir que una familia califique la foto de su propio niño.
- Al iniciar, las fotos se congelan y reciben un código público anónimo `FOTO-001…` en el orden aleatorio de presentación.

## 5. Códigos de acceso (pestaña *Códigos de acceso*, solo admin)

> Con el **código general del evento** esta sección no se usa: no genere ni imprima tarjetas. La tabla sirve para ver quién se ha conectado.

1. Pulse **Generar códigos faltantes**. Cada familia recibe un código `ZOO-XXXXXX` aleatorio, de un solo uso.
2. **Los códigos se muestran una única vez** (el sistema solo guarda su huella). Imprima las tarjetas (incluyen QR del evento, código e instrucciones) o descargue el CSV **inmediatamente**.
3. Si una tarjeta se pierde antes del inicio, use **Regenerar códigos no usados**.
4. Si una familia cambia de celular, use **Transferir**: se cierra la sesión anterior y se emite un nuevo código; sus votos se conservan. Verifique la identidad de la familia antes.

## 6. Día del evento: centro de control

1. **Abrir sala de espera**: el proyector muestra el QR, el código del evento y el contador de personas conectadas. Con el código general todos entran con un toque; con códigos por familia, las familias activan sus códigos.
2. Revise la lista de votantes (puede excluir a quien no corresponda) y pulse **Iniciar concurso (N participantes / familias)**. Con el código general, quien llegue después del inicio también entra y vota desde la foto siguiente. Se congela la lista de votantes, se bloquean las fotos y reglas y se mezcla el orden.
3. Durante cada fotografía verá en vivo: tiempo restante, votos recibidos frente al mínimo requerido y familias conectadas.
   - **Pausar / Reanudar**: el tiempo restante se conserva (al reanudar hay al menos 3 s).
   - **Extender**: disponible solo si la participación está bajo el mínimo y quedan extensiones.
   - **Cerrar votación**: cierre anticipado, solo si todas las familias habilitadas ya votaron.
   - **Avanzar ahora / Marcar pendiente y avanzar**: cuando una ronda no alcanzó el mínimo.
   - **Repetir ronda**: para rondas pendientes, según la regla configurada.
4. Al terminar, pulse **Calcular resultados**. Si hay empate que afecta el TOP 4, pulse **Iniciar ronda de desempate**; si persiste, el sistema realiza el **sorteo auditable** y el proyector muestra la ruleta.
5. **Iniciar ceremonia de premiación** y revele manualmente: **cuarto lugar → tercer lugar → segundo lugar → primer lugar** (con cuenta regresiva dramática de 5 s) → **podio final** con los 4 ganadores. Puede **volver a presentar el podio**. Los nombres solo aparecen si hay autorización.
6. **Finalizar concurso**.

## 7. Resultados y reportes (solo admin)

En **Resultados y reportes**: ranking completo con criterio de desempate aplicado y descargas CSV:

- Resultados completos.
- Auditoría de votos (seudónimos, sin nombres) y de acciones administrativas.
- Resumen público del TOP 4 (solo nombres autorizados).

## 8. Modo demostración

Pensado para ensayos y para explicar la dinámica a un grupo (por ejemplo, Talento Humano):

1. Cree un evento marcando **demostración**.
2. En **Centro de control → Herramientas de demostración** pulse **✨ Preparar todo en un clic**: carga 12 participantes ficticios con ilustraciones, activa el **piloto automático** y abre la sala de espera.
3. Proyecte la pantalla gigante. **Cualquier persona** que escanee el QR verá el botón **«Participar en la demostración»** y entra sin código (queda como “Invitado 1”, “Invitado 2”…). Quien llegue cuando el concurso ya empezó vota desde la foto siguiente.
4. Pulse **Iniciar concurso**. Los invitados y las familias simuladas quedan habilitados automáticamente.
5. Con el **piloto automático** las familias simuladas votan solas, poco a poco, en cada foto: el contador de votos sube en pantalla mientras los invitados votan desde sus celulares.
6. Siga con resultados y premiación como en un evento real. Al terminar, **Reiniciar demostración** permite repetirla (los invitados siguen conectados).

Herramientas adicionales: conectar familias simuladas, simular votos (aleatorios, empate o baja participación) y simular pérdida de conexión en el celular. Las herramientas de simulación **solo funcionan en eventos de demostración**. En un evento real se entra igual de fácil con el código general (o con el código de cada familia, si se eligió ese modo). Nunca use fotos reales en demostraciones.

## 9. Después del evento

1. Descargue los reportes que deban conservarse.
2. Cumplido el plazo de conservación configurado, elimine el evento desde **Configuración → Eliminar evento y datos** (debe escribir el código del evento). Se borran participantes, familias, votos, auditoría y todas las fotos del almacenamiento.

Ver también [SEGURIDAD_Y_DATOS.md](SEGURIDAD_Y_DATOS.md).
