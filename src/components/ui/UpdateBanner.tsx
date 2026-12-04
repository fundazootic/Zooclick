import { RefreshCw } from 'lucide-react';
import { useNewVersion } from '@/hooks/useNewVersion';

/** Aviso de versión nueva publicada con botón para recargar. */
export function UpdateBanner({ compact = false }: { compact?: boolean }) {
  const outdated = useNewVersion();
  if (!outdated) return null;
  if (compact) {
    return (
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-full bg-tropical-400 px-4 py-2 text-sm font-bold text-jungle-950 shadow-lg"
      >
        <RefreshCw className="size-4" /> Versión nueva: actualizar
      </button>
    );
  }
  return (
    <div role="alert" className="no-print sticky top-0 z-30 flex flex-wrap items-center justify-center gap-3 bg-tropical-400 px-4 py-2 text-center font-bold text-jungle-950">
      Hay una versión nueva de ZooClick. Actualice para evitar errores en el control del concurso.
      <button type="button" onClick={() => window.location.reload()} className="flex items-center gap-2 rounded-full bg-jungle-900 px-4 py-1 text-cream-50">
        <RefreshCw className="size-4" /> Actualizar ahora
      </button>
    </div>
  );
}
