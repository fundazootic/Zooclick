import { useState } from 'react';
import { Navigate } from 'react-router';
import { LogIn } from 'lucide-react';
import { JungleBackground } from '@/components/brand/JungleBackground';
import { InstitutionLogo, ZooClickLogo } from '@/components/brand/Logo';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/hooks/useAuth';

export default function AdminLogin() {
  const { session, role, signIn, loading } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!loading && session && role) return <Navigate to="/admin" replace />;

  return (
    <JungleBackground>
      <div className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-6 px-5">
        <InstitutionLogo className="h-20" />
        <ZooClickLogo size="md" />
        <form
          className="card w-full space-y-4 p-6"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError(await signIn(email.trim(), password));
            setBusy(false);
          }}
        >
          <h1 className="text-2xl font-bold">Panel de administración</h1>
          <label className="block">
            <span className="label">Correo electrónico</span>
            <input className="input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </label>
          <label className="block">
            <span className="label">Contraseña</span>
            <input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </label>
          {error && (
            <p role="alert" className="rounded-xl bg-mango-500/15 p-3 text-sm font-bold text-mango-600">
              {error}
            </p>
          )}
          <Button type="submit" className="w-full" size="lg" loading={busy} icon={<LogIn className="size-5" />}>
            Ingresar
          </Button>
          <p className="text-xs text-jungle-800/70">Acceso exclusivo para personal autorizado de la Fundación Zoológica de Cali.</p>
        </form>
      </div>
    </JungleBackground>
  );
}
