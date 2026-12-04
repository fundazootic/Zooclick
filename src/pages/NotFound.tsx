import { Link } from 'react-router';
import { JungleBackground } from '@/components/brand/JungleBackground';

export default function NotFound() {
  return (
    <JungleBackground>
      <div className="flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
        <p className="text-8xl">🦥</p>
        <h1 className="text-4xl font-bold">¡Ups! Este camino no existe</h1>
        <Link to="/" className="rounded-2xl bg-tropical-400 px-5 py-3 font-bold text-jungle-950">
          Volver al inicio
        </Link>
      </div>
    </JungleBackground>
  );
}
