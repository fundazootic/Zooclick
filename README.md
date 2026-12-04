# ZooClick – La foto más creativa

> **Una aventura, una foto, mucha creatividad.**
> Plataforma de concurso fotográfico en vivo de la **Fundación Zoológica de Cali**.

ZooClick permite que las familias califiquen, desde su celular y en tiempo real, las fotografías más creativas tomadas por los niños durante la visita al zoológico. Las fotos son anónimas, se proyectan en una pantalla gigante y, al final, una ceremonia revela el TOP 4.

| Interfaz | Ruta | Uso |
|---|---|---|
| Panel de administración | `/admin` | Crear eventos, cargar participantes y fotos, elegir el modo de ingreso (código general del evento o códigos por familia), controlar el concurso, ver reportes |
| Pantalla gigante (proyector) | `/screen/:codigoEvento` | Sala de espera con QR, fotos, temporizador, desempates y premiación |
| Votación móvil | `/vote/:codigoEvento` | Activación con código familiar y calificación de 1 a 5 |

Capacidad objetivo: 60 niños, 80+ fotografías, 100+ usuarios simultáneos (validado con una prueba de carga a nivel de base de datos, ver más abajo).

---

## Arquitectura en una frase

**React + Vite (estático en Cloudflare Pages)** → **Supabase** (Postgres + RLS + funciones RPC `SECURITY DEFINER` + Realtime + Storage privado + Auth). Toda la lógica crítica (identidad del votante, permisos, votos, tiempos oficiales, cálculo de resultados, sorteo) vive **en la base de datos**. El navegador nunca decide nada que afecte la equidad del concurso.

Detalles: [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md).

## Tecnologías

React 19 · Vite 8 · TypeScript (strict) · Tailwind CSS 4 · Supabase (Postgres, Realtime, Storage, Auth) · Motion · Lucide · canvas-confetti · qrcode · PapaParse · Zod · Vitest · Playwright · GitHub Actions · Cloudflare Pages.

## Requisitos

- Node.js ≥ 20.19 y npm.
- Un proyecto de Supabase (gratuito sirve para pruebas; ver recomendaciones para el día del evento en [docs/DESPLIEGUE.md](docs/DESPLIEGUE.md)).
- Para pruebas de base de datos locales: PostgreSQL 16 (`initdb`, `pg_ctl`, `psql`).

## Inicio rápido (desarrollo)

```bash
npm install
```

```bash
cp .env.example .env.local
```

Complete `.env.local` con la **URL** y la clave **anon/publishable** de su proyecto Supabase (nunca la `service_role`). Aplique las migraciones (ver [docs/DESPLIEGUE.md](docs/DESPLIEGUE.md#2-base-de-datos)) y cree el primer administrador. Luego:

```bash
npm run dev
```

Sin variables configuradas la app muestra una pantalla de “Configuración pendiente” en lugar de fallar.

## Scripts

| Comando | Descripción |
|---|---|
| `npm run dev` | Servidor de desarrollo |
| `npm run build` | Verificación de tipos + compilación de producción en `dist/` |
| `npm run typecheck` | TypeScript estricto |
| `npm run lint` | ESLint |
| `npm test` | Pruebas unitarias (Vitest) |
| `npm run test:db` | Levanta un PostgreSQL efímero, aplica migraciones y ejecuta pruebas de seguridad y del flujo completo del concurso |
| `npm run test:load` | Prueba de carga: 100 familias × 12 rondas votando simultáneamente |
| `npm run test:sim` | Simulacro del día del evento en tiempo real: 60 personas entran con el código general, votan, se desconectan o llegan tarde; operador, cálculo y premiación |
| `npm run test:e2e` | Pruebas E2E de interfaz con Playwright (Supabase simulado en el navegador) |
| `npm run check` | typecheck + lint + unitarias + build |

## Pruebas

- **Unitarias** (`src/**/*.test.ts`): motor de clasificación exacto (BigInt, multiplicación cruzada), CSV (incluida protección contra inyección de fórmulas), validación de imágenes por *magic bytes*, procesamiento de imágenes, reloj del servidor, códigos.
- **Base de datos** (`supabase/tests`): RLS y permisos por rol (anon, operador, admin), códigos de un solo uso, límites de intentos, voto duplicado, voto a la propia foto, votos fuera de tiempo, idempotencia, cambio de voto, pausa/reanudación, extensiones, rondas pendientes y repetición, cálculo exacto y paridad con el motor TypeScript, desempate por % de 5 y % de 4, ronda especial de desempate, sorteo auditable, ceremonia TOP 4, modo demostración, exportaciones y eliminación segura.
- **Carga**: 100 familias simultáneas × 12 rondas contra PostgreSQL real con el esquema completo (verifica ausencia de votos perdidos, duplicados o tardíos y consistencia de la auditoría).
- **E2E**: inicio, página 404, activación con código inválido y válido, sala de espera, voto y cambio de voto en el celular, sala de espera del proyector con QR y ceremonia (en perfil celular y escritorio 1920×1080).

## Despliegue

Guía paso a paso (Supabase, Cloudflare Pages, GitHub): **[docs/DESPLIEGUE.md](docs/DESPLIEGUE.md)**.

## Documentación

- [Arquitectura y decisiones](docs/ARQUITECTURA.md)
- [Despliegue](docs/DESPLIEGUE.md)
- [Manual del administrador](docs/MANUAL_ADMINISTRADOR.md)
- [Lista de verificación del día del evento](docs/CHECKLIST_DIA_DEL_EVENTO.md)
- [Seguridad, privacidad, respaldos y eliminación de datos](docs/SEGURIDAD_Y_DATOS.md)
- [Solución de problemas](docs/SOLUCION_DE_PROBLEMAS.md)
- [Guía para agentes y colaboradores](AGENTS.md)

## Reglas de seguridad del repositorio

- **Nunca** exponer la clave `service_role` en el frontend ni en variables `VITE_*`.
- **Nunca** subir credenciales reales, archivos `.env` ni fotografías reales de menores. El `.gitignore` bloquea `.env*`, `uploads/`, `fotos/` y `*.heic`; el modo demostración genera ilustraciones sintéticas.
- No se usan logotipos, personajes ni recursos de terceros protegidos; la identidad visual (cámara-animal, hojas, huellas) es original y los sonidos se sintetizan con WebAudio.

## Licencia

Uso interno de la Fundación Zoológica de Cali.
