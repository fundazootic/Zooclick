export default function SetupRequired() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-jungle-900 p-6 text-cream-50">
      <div className="card max-w-xl space-y-3 p-6">
        <h1 className="text-2xl font-bold">Configuración pendiente</h1>
        <p>
          Faltan las variables de entorno <code>VITE_SUPABASE_URL</code> y <code>VITE_SUPABASE_ANON_KEY</code>. Copie <code>.env.example</code> a{' '}
          <code>.env.local</code> y complete los valores de su proyecto Supabase (ver <code>docs/DESPLIEGUE.md</code>).
        </p>
      </div>
    </div>
  );
}
