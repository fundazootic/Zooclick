import { useState } from 'react';
import { motion } from 'motion/react';
import { KeyRound, PartyPopper } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { InstitutionLogo, ZooClickLogo } from '@/components/brand/Logo';
import { normalizeAccessCode } from '@/lib/codes';
import { messageFor, toAppError } from '@/lib/errors';
import { sessionStore, voterApi } from '@/services/voterApi';

function deviceLabel(): string {
  const ua = navigator.userAgent;
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : 'Otro';
  const br = /CriOS|Chrome/.test(ua) ? 'Chrome' : /FxiOS|Firefox/.test(ua) ? 'Firefox' : /Safari/.test(ua) ? 'Safari' : 'Navegador';
  return `${os} · ${br}`;
}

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
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(notice ?? null);
  const [busy, setBusy] = useState(false);
  const [guestBusy, setGuestBusy] = useState(false);

  // Demostración: cualquiera que escanee el QR puede participar sin código familiar.
  const joinAsGuest = async () => {
    setGuestBusy(true);
    setError(null);
    try {
      const res = await voterApi.joinDemo(eventCode, deviceLabel());
      if (!res.ok) {
        setError(messageFor(res.error));
        return;
      }
      sessionStore.set(eventCode, res.session_token);
      onJoined(res.session_token);
    } catch (err) {
      setError(toAppError(err).message);
    } finally {
      setGuestBusy(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const normalized = normalizeAccessCode(code);
    if (!normalized) {
      setError('El código tiene 6 caracteres después de "ZOO-". Ejemplo: ZOO-K7M4P9');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await voterApi.activate(eventCode, normalized, deviceLabel());
      if (!res.ok) {
        setError(messageFor(res.error));
        return;
      }
      sessionStore.set(eventCode, res.session_token);
      onJoined(res.session_token);
    } catch (err) {
      setError(toAppError(err).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-6 px-5 py-10">
      <InstitutionLogo className="h-16" />
      <ZooClickLogo size="md" slogan />
      {isDemo && (
        <motion.div initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="card w-full space-y-3 border-4 border-tropical-400 p-6 text-center">
          <span className="chip bg-tropical-400 text-jungle-950">MODO DEMOSTRACIÓN</span>
          <p className="font-display text-2xl font-bold text-jungle-900">¡Prueba ZooClick ahora mismo!</p>
          <p className="text-sm text-jungle-800/80">No necesitas código: entra con un toque y califica las fotos como lo hará cada familia el día del evento.</p>
          <Button size="xl" variant="gold" className="w-full" loading={guestBusy} icon={<PartyPopper />} onClick={() => void joinAsGuest()}>
            Participar en la demostración
          </Button>
          {error && (
            <p role="alert" className="rounded-2xl bg-mango-500/15 p-3 text-sm font-bold text-mango-600">
              {error}
            </p>
          )}
        </motion.div>
      )}
      <motion.form
        onSubmit={submit}
        initial={{ y: 30, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        className="card w-full space-y-4 p-6"
        aria-labelledby="join-title"
      >
        <div className="text-center">
          <h1 id="join-title" className="text-3xl font-bold text-jungle-900">
            ¡Únete a la aventura!
          </h1>
          {eventName && <p className="mt-1 font-semibold text-jungle-700">{eventName}</p>}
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
        {error && !isDemo && (
          <p role="alert" className="rounded-2xl bg-mango-500/15 p-3 text-sm font-bold text-mango-600">
            {error}
          </p>
        )}
        <Button type="submit" size="lg" className="w-full" loading={busy}>
          ¡Entrar!
        </Button>
        <p className="text-center text-xs text-jungle-800/70">
          No necesitas cuenta ni instalar nada. Cada código funciona una sola vez.
          <br />
          ¿Cambiaste de celular? Pide ayuda a un organizador.
        </p>
      </motion.form>
    </div>
  );
}
