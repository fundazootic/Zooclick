import { useEffect, useState } from 'react';
import { useNavigate, Link } from 'react-router';
import { motion } from 'motion/react';
import { JungleBackground } from '@/components/brand/JungleBackground';
import { InstitutionLogo, ZooClickLogo } from '@/components/brand/Logo';
import { Button } from '@/components/ui/Button';
import { isValidEventCode, normalizeEventCode } from '@/lib/codes';

export default function HomePage() {
  const navigate = useNavigate();
  const [code, setCode] = useState('');
  const valid = isValidEventCode(normalizeEventCode(code));
  // Al completar un código válido se entra automáticamente, sin pulsar botones.
  useEffect(() => {
    if (valid) navigate(`/vote/${normalizeEventCode(code)}`);
  }, [valid, code, navigate]);
  return (
    <JungleBackground dense>
      <main className="mx-auto flex min-h-dvh max-w-lg flex-col items-center justify-center gap-8 px-5 text-center">
        <motion.div initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring' }}>
          <InstitutionLogo className="mx-auto mb-6 h-24" />
          <ZooClickLogo size="lg" slogan />
        </motion.div>
        <form
          className="card w-full space-y-4 p-6"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) navigate(`/vote/${normalizeEventCode(code)}`);
          }}
        >
          <h1 className="text-2xl font-bold">¿Tienes el código del evento?</h1>
          <p className="text-sm text-jungle-800/80">Lo ideal es escanear el código QR de la pantalla gigante. También puedes escribir el código del evento que aparece en la pantalla: entrarás automáticamente.</p>
          <input
            className="input text-center font-display text-3xl tracking-[0.3em] uppercase"
            value={code}
            maxLength={8}
            placeholder="ABC234"
            aria-label="Código del evento"
            onChange={(e) => setCode(e.target.value.toUpperCase())}
          />
          <Button type="submit" size="lg" className="w-full" disabled={!valid}>
            Ir a votar
          </Button>
        </form>
        <Link to="/admin" className="text-sm font-semibold text-cream-100/70 underline">
          Acceso de organizadores
        </Link>
        <p className="text-xs text-cream-100/60">Fundación Zoológica de Cali</p>
      </main>
    </JungleBackground>
  );
}
