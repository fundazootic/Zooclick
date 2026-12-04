export function Spinner({ label = 'Cargando…', className = '' }: { label?: string; className?: string }) {
  return (
    <div role="status" className={`flex flex-col items-center gap-3 ${className}`}>
      <div className="relative size-14">
        <span className="absolute inset-0 animate-ping rounded-full bg-emerald-400/40" />
        <span className="absolute inset-2 flex items-center justify-center rounded-full bg-emerald-500 text-2xl">🐾</span>
      </div>
      <span className="text-sm font-semibold opacity-80">{label}</span>
    </div>
  );
}
