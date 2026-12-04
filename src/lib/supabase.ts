import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env, isConfigured } from './env';

/**
 * Cliente único de Supabase. Usa exclusivamente la clave ANON pública:
 * toda la autorización se aplica en la base de datos (RLS y funciones SECURITY DEFINER).
 */
export const supabase: SupabaseClient = createClient(
  isConfigured ? env.supabaseUrl : 'http://localhost:54321',
  isConfigured ? env.supabaseAnonKey : 'public-anon-key-not-configured',
  {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: 'zooclick-admin-auth' },
    realtime: { params: { eventsPerSecond: 5 } },
  },
);
