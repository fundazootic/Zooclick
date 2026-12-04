import { Link, Navigate, Outlet, useLocation } from 'react-router';
import { LogOut, ShieldCheck } from 'lucide-react';
import { InstitutionLogo, ZooClickMark } from '@/components/brand/Logo';
import { Spinner } from '@/components/ui/Spinner';
import { UpdateBanner } from '@/components/ui/UpdateBanner';
import { useAuth } from '@/hooks/useAuth';

/** Protege todas las rutas /admin: requiere sesión y rol administrativo (verificado también en el servidor). */
export default function AdminLayout() {
  const { session, role, loading, signOut } = useAuth();
  const location = useLocation();
  if (loading) {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <Spinner />
      </div>
    );
  }
  if (!session || !role) return <Navigate to="/admin/login" replace state={{ from: location.pathname }} />;
  return (
    <div className="min-h-dvh bg-cream-100 text-jungle-950">
      <UpdateBanner />
      <header className="no-print sticky top-0 z-20 border-b border-jungle-900/10 bg-jungle-900 text-cream-50">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3">
          <Link to="/admin" className="flex items-center gap-2 font-display text-xl font-bold">
            <InstitutionLogo className="h-9" />
            <ZooClickMark className="size-9" />
            <span>
              <span className="text-tropical-400">Zoo</span>Click <span className="font-normal opacity-70">· Administración</span>
            </span>
          </Link>
          <div className="flex items-center gap-3 text-sm">
            <span className="hidden items-center gap-1 sm:flex">
              <ShieldCheck className="size-4" /> {session.user.email} · {role === 'admin' ? 'Administrador' : 'Operador'}
            </span>
            <button onClick={() => void signOut()} className="flex items-center gap-1 rounded-xl px-3 py-1.5 hover:bg-white/10">
              <LogOut className="size-4" /> Salir
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-6">
        <Outlet />
      </main>
    </div>
  );
}
