import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { KeyRound, PartyPopper, UserRound } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Spinner';
import { InstitutionLogo, ZooClickLogo } from '@/components/brand/Logo';
import { normalizeAccessCode } from '@/lib/codes';
import { messageFor, toAppError } from '@/lib/errors';
import { sessionStore, voterApi, type ActivationResult, type JoinOptions } from '@/services/voterApi';

function deviceLabel(): string {
  const ua = navigator.userAgent;
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : 'Otro';
  const br = /CriOS|Chrome/.test(ua) ? 'Chrome' : /FxiOS|Firefox/.test(ua) ? 'Firefox' : /Safari/.test(ua) ? 'Safari' : 'Navegador';
  return `${os} · ${br}`;
}

function ErrorMsg({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <p role="alert" className="rounded-2xl bg-mango-500/15 p-3 text-sm font-bold text-mango-600">
      {text}
    </p>
  );
}

/**
 * Ingreso al evento. Según la configuración del evento:
 * - Código general (predeterminado) o demostración: se entra con un toque (y el nombre, si el evento lo pide).
 * - Códigos por familia: se escribe el código ZOO-XXXXXX de un solo uso.
 */
export function JoinForm({
  eventCode,
  eventName,
  isDemo = false,
  notice,
  onJoined,
}: {
  eventCode: string;
  eventName?: string;
  isDemo?: boolean;
  notice?: string | null;
  onJoined: (token: string) => void;
}) {
  const [options, setOptions] = useState<JoinOptions | null | undefined>(undefined);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(notice ?? null);
  const [busy, setBusy] = useState(false);

  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoadFailed(false);
    voterApi
      .joinOptions(eventCode)
      .then((o) => alive && setOptions(o))
      .catch((err: unknown) => {
        if (!alive) return;
        // Sin red o sin respuesta: ofrecer reintentar (no cambiar al formulario de códigos por error).
        if (toAppError(err).code === 'NETWORK') setLoadFailed(true);
        else setOptions(null); // servidor sin la migración de ingreso general: comportamiento anterior
      });
    return () => {
      alive = false;
    };
  }, [eventCode, attempt]);

  // Reintento automático mientras la pantalla muestra el error de conexión.
  useEffect(() => {
    if (!loadFailed) return;
    const id = window.setTimeout(() => setAttempt((a) => a + 1), 5_000);
    return () => window.clearTimeout(id);
  }, [loadFailed]);

  const finish = (res: ActivationResult | { ok: false; error: string }) => {
    if (!res.ok) {
      setError(messageFor(res.error));
      return;
    }
    sessionStore.set(eventCode, res.session_token);
    onJoined(res.session_token);
  };

  const run = async (fn: () => Promise<ActivationResult | { ok: false; error: string }>) => {
    setBusy(true);
    setError(null);
    try {
      finish(await fn());
    } catch (err) {
      setError(toAppError(err).message);
    } finally {
      setBusy(false);
    }
  };

  const demo = options?.is_demo ?? isDemo;
  const openJoin = options ? options.open_join : isDemo;
  const askName = !!options?.ask_voter_name;

  const joinOpen = (e: React.FormEvent) => {
    e.preventDefault();
    if (askName && name.trim().length < 2) {
      setError('Escribe tu nombre (mínimo 2 letras).');
      return;
    }
    void run(() => (options ? voterApi.join(eventCode, askName ? name : null, deviceLabel()) : voterApi.joinDemo(eventCode, deviceLabel())));
  };

  const joinWithCode = (e: React.FormEvent) => {
    e.preventDefault();
    const normalized = normalizeAccessCode(code);
    if (!normalized) {
      setError('El código tiene 6 caracteres después de "ZOO-". Ejemplo: ZOO-K7M4P9');
      return;
    }
    void run(() => voterApi.activate(eventCode, normalized, deviceLabel()));
  };

  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-6 px-5 py-10">
      <InstitutionLogo className="h-16" />
      <ZooClickLogo size="md" slogan />

      {options === undefined && loadFailed ? (
        <div className="card w-full space-y-4 p-6 text-center" role="alert">
          <p className="text-lg font-bold text-jungle-900">No pudimos conectar con la sala.</p>
          <p className="text-sm text-jungle-800/80">Revisa tu conexión a internet o al Wi-Fi del evento. Lo intentamos de nuevo en unos segundos.</p>
          <Button type="button" size="lg" className="w-full" onClick={() => setAttempt((a) => a + 1)}>
            Reintentar
          </Button>
        </div>
      ) : options === undefined ? (
        <Spinner label="Preparando la sala…" />
      ) : openJoin ? (
        <motion.form
          onSubmit={joinOpen}
          initial={{ scale: 0.9, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          className={`card w-full space-y-4 p-6 text-center ${demo ? 'border-4 border-tropical-400' : ''}`}
          aria-labelledby="join-title"
        >
          {demo && <span className="chip bg-tropical-400 text-jungle-950">MODO DEMOSTRACIÓN</span>}
          <div>
            <h1 id="join-title" className="text-3xl font-bold text-jungle-900">
              ¡Únete a la aventura!
            </h1>
            {(options?.name ?? eventName) && <p className="mt-1 font-semibold text-jungle-700">{options?.name ?? eventName}</p>}
          </div>
          {askName ? (
            <label className="block text-left">
              <span className="label">¿Cómo te llamas?</span>
              <div className="relative">
                <UserRound className="absolute left-4 top-1/2 size-5 -translate-y-1/2 text-jungle-700" aria-hidden />
                <input
                  className="input pl-12 text-lg"
                  placeholder="Tu nombre"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoComplete="name"
                  maxLength={40}
                  required
                />
              </div>
            </label>
          ) : (
            <p className="text-sm text-jungle-800/80">Toca el botón para entrar a la sala. Cuando empiece el concurso, califica cada foto del 1 al 5.</p>
          )}
          <ErrorMsg text={error} />
          <Button type="submit" size="xl" variant="gold" className="w-full" loading={busy} icon={<PartyPopper />}>
            {demo ? 'Participar en la demostración' : '¡Entrar a la sala!'}
          </Button>
          <p className="text-xs text-jungle-800/70">No necesitas cuenta ni instalar nada.</p>
        </motion.form>
      ) : (
        <motion.form
          onSubmit={joinWithCode}
          initial={{ y: 30, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          className="card w-full space-y-4 p-6"
          aria-labelledby="join-title"
        >
          <div className="text-center">
            <h1 id="join-title" className="text-3xl font-bold text-jungle-900">
              ¡Únete a la aventura!
            </h1>
            {(options?.name ?? eventName) && <p className="mt-1 font-semibold text-jungle-700">{options?.name ?? eventName}</p>}
          </div>
          <label className="block">
            <span className="label">Código de acceso de tu familia</span>
            <div className="relative">
              <KeyRound className="absolute left-4 top-1/2 size-5 -translate-y-1/2 text-jungle-700" aria-hidden />
              <input
                className="input pl-12 text-center font-display text-2xl tracking-[0.2em] uppercase"
                placeholder="ZOO-XXXXXX"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                autoComplete="one-time-code"
                autoCapitalize="characters"
                spellCheck={false}
                inputMode="text"
                maxLength={12}
                required
                aria-describedby="join-help"
              />
            </div>
            <span id="join-help" className="mt-1 block text-xs text-jungle-800/70">
              Lo encuentras en la tarjeta que te entregaron los organizadores.
            </span>
          </label>
          <ErrorMsg text={error} />
          <Button type="submit" size="lg" className="w-full" loading={busy}>
            ¡Entrar!
          </Button>
          <p className="text-center text-xs text-jungle-800/70">
            No necesitas cuenta ni instalar nada. Cada código funciona una sola vez.
            <br />
            ¿Cambiaste de celular? Pide ayuda a un organizador.
          </p>
        </motion.form>
      )}
    </div>
  );
}
