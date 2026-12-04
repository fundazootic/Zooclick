import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { adminApi } from '@/services/adminApi';

interface AuthState {
  session: Session | null;
  role: 'admin' | 'operator' | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<string | null>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [role, setRole] = useState<'admin' | 'operator' | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    let seq = 0;
    const load = async (s: Session | null) => {
      const mine = ++seq;
      const r = s ? await adminApi.myRole().catch(() => null) : null;
      if (!mounted || mine !== seq) return;
      setSession(s);
      setRole(r);
      setLoading(false);
    };
    void supabase.auth.getSession().then(({ data }) => load(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === 'INITIAL_SESSION') return; // ya lo carga getSession()
      // Nunca llamar a Supabase dentro de este callback: supabase-js mantiene tomado
      // el candado de autenticación y cualquier petición queda bloqueada para siempre.
      setTimeout(() => void load(s), 0);
    });
    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  const signIn = async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) return 'Correo o contraseña incorrectos.';
    const r = await adminApi.myRole();
    if (!r) {
      await supabase.auth.signOut();
      return 'Tu cuenta no tiene permisos administrativos en ZooClick.';
    }
    return null;
  };

  const signOut = async () => {
    await supabase.auth.signOut();
  };

  return <AuthContext.Provider value={{ session, role, loading, signIn, signOut }}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth debe usarse dentro de AuthProvider');
  return ctx;
}
