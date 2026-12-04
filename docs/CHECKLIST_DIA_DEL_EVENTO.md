# Lista de verificación – Día del evento ZooClick

## Una semana antes

- [ ] Proyecto Supabase activo (no pausado), migraciones aplicadas, plan con capacidad suficiente para 100+ conexiones Realtime.
- [ ] App desplegada en Cloudflare Pages con `VITE_PUBLIC_APP_URL` correcta (el QR usa esta URL).
- [ ] Cuentas de administrador y operador creadas y probadas; registro público desactivado.
- [ ] Ensayo completo con un evento de **demostración** en el proyector y al menos 5 celulares distintos (Android e iPhone).
- [ ] Reglas del concurso definidas y comunicadas: tiempo por foto, participación mínima, extensiones, repetición, desempate y sorteo.

## Día anterior

- [ ] Evento real creado y configurado; logotipo cargado.
- [ ] Participantes importados y revisados (familias correctas, autorizaciones de nombre).
- [ ] Todas las fotos cargadas (asociarlas a un niño es opcional; solo así se puede mostrar su nombre en la premiación).
- [ ] En *Configuración → Ingreso de participantes*: modo elegido (código general recomendado) y decidido si se pide el nombre.
- [ ] Solo con códigos por familia: ninguna foto con “participante sin familia”, códigos generados, **tarjetas impresas**, CSV guardado en un lugar seguro y tarjetas ordenadas por familia.

## Montaje en sitio (2 h antes)

- [ ] Wi-Fi para el público probado (o verificación de cobertura de datos móviles); anote la red y contraseña en carteles.
- [ ] El computador del **panel y el proyector** NO comparte el Wi-Fi del público: cable de red, otra red o un hotspot propio (con 60 celulares, cada foto son ~15 MB que pasan por el mismo punto de acceso a la vez).
- [ ] Panel y proyector abiertos con la versión más reciente (Ctrl+Shift+R justo antes de empezar).
- [ ] Computador del proyector conectado por cable si es posible, con cargador, suspensión y protector de pantalla **desactivados**.
- [ ] Navegador del proyector en `/screen/CODIGO`, clic en “activar sonido y pantalla completa”, volumen probado.
- [ ] Segundo dispositivo con `/admin` abierto (centro de control) y un tercero de respaldo con la sesión iniciada.
- [ ] Hora del sistema de los equipos razonable (el concurso usa la hora del servidor, pero facilita el soporte).
- [ ] Prueba rápida: un celular del equipo activa un código de prueba de un evento demo y vota.

## Apertura

- [ ] **Abrir sala de espera**; el QR se ve grande en pantalla.
- [ ] Entregar tarjetas; personal de apoyo ayuda a escanear y escribir el código.
- [ ] Vigilar en el centro de control: familias activadas/conectadas.
- [ ] Atender transferencias de celular (verificar identidad antes).
- [ ] Excluir de la lista de votantes a las familias ausentes antes de iniciar.

## Durante el concurso

- [ ] Iniciar el concurso solo cuando la mayoría esté conectada.
- [ ] Observar votos frente al mínimo en cada ronda; usar extensión si se requiere.
- [ ] Ante un problema general (corte de luz, red): **Pausar**, resolver, **Reanudar**.
- [ ] Si el panel o el proyector se congelan: recargue esa pestaña (F5). El concurso, los votos y el tiempo viven en el servidor; al recargar continúa donde iba.
- [ ] No cerrar la pestaña del proyector ni la del centro de control.

## Resultados y premiación

- [ ] Calcular resultados; ejecutar desempate si se solicita.
- [ ] Preparar a los presentadores; revelar 3.º, 2.º y 1.º manualmente.
- [ ] Mostrar el podio final; finalizar el concurso.
- [ ] Descargar reportes (resultados, auditoría, resumen público).

## Después

- [ ] Guardar reportes en el repositorio documental de la Fundación (no en GitHub).
- [ ] Recoger tarjetas sobrantes y destruirlas.
- [ ] Eliminar el evento y sus fotos al cumplirse el plazo de conservación.
- [ ] Si se usó `pg_cron`, retirar la tarea programada.
