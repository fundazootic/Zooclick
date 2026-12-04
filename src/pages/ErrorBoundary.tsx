import { useRouteError } from 'react-router';

export function ErrorBoundary() {
  const err = useRouteError() as Error | undefined;
  console.error(err);
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-jungle-900 p-6 text-center text-cream-50">
      <p className="text-7xl">🐒</p>
      <h1 className="text-3xl font-bold">Algo salió mal</h1>
      <p className="max-w-md opacity-80">Recarga la página. Tu sesión y tus votos están guardados en el servidor.</p>
      <button className="rounded-2xl bg-tropical-400 px-5 py-3 font-bold text-jungle-950" onClick={() => window.location.reload()}>
        Recargar
      </button>
    </div>
  );
}
