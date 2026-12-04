/** Configuración del entorno (solo valores públicos). */
export const env = {
  supabaseUrl: (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? '',
  supabaseAnonKey: (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? '',
  publicAppUrl: ((import.meta.env.VITE_PUBLIC_APP_URL as string | undefined)?.trim() || '').replace(/\/$/, ''),
};

export const isConfigured = Boolean(env.supabaseUrl && env.supabaseAnonKey);

export function appBaseUrl(): string {
  return env.publicAppUrl || (typeof window !== 'undefined' ? window.location.origin : '');
}

export function voteUrl(eventCode: string): string {
  return `${appBaseUrl()}/vote/${encodeURIComponent(eventCode)}`;
}

export function screenUrl(eventCode: string): string {
  return `${appBaseUrl()}/screen/${encodeURIComponent(eventCode)}`;
}
