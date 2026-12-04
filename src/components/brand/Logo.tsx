import { brandingUrl } from '@/services/storage';

/** Identidad propia de ZooClick: cámara con orejas de animal y huella. */
export function ZooClickMark({ className = 'size-12' }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden>
      <circle cx="16" cy="14" r="8" fill="#f97316" />
      <circle cx="48" cy="14" r="8" fill="#f97316" />
      <circle cx="16" cy="14" r="4" fill="#fde68a" />
      <circle cx="48" cy="14" r="4" fill="#fde68a" />
      <rect x="6" y="18" width="52" height="38" rx="12" fill="#facc15" stroke="#052e1c" strokeWidth="3" />
      <rect x="22" y="12" width="20" height="9" rx="4" fill="#052e1c" />
      <circle cx="32" cy="37" r="13" fill="#052e1c" />
      <circle cx="32" cy="37" r="9" fill="#10b981" />
      <circle cx="28.5" cy="33.5" r="3" fill="#ffffff" opacity="0.85" />
      <circle cx="49" cy="26" r="2.5" fill="#052e1c" />
    </svg>
  );
}

export function ZooClickLogo({ size = 'md', slogan = false }: { size?: 'sm' | 'md' | 'lg' | 'xl'; slogan?: boolean }) {
  const text = { sm: 'text-2xl', md: 'text-4xl', lg: 'text-6xl', xl: 'text-8xl' }[size];
  const mark = { sm: 'size-9', md: 'size-12', lg: 'size-20', xl: 'size-28' }[size];
  return (
    <div className="flex flex-col items-center">
      <div className="flex items-center gap-3">
        <ZooClickMark className={mark} />
        <span className={`font-display font-bold tracking-tight text-outline ${text}`}>
          <span className="text-tropical-400">Zoo</span>
          <span className="text-cream-50">Click</span>
        </span>
      </div>
      {slogan && <p className="mt-1 font-display text-lg text-cream-100/90">Una aventura, una foto, muchas risas.</p>}
    </div>
  );
}

/** Logotipo institucional cargado desde la configuración administrativa. */
/** Logotipo oficial de la Fundación Zoológica de Cali incluido en la app (blanco para fondos oscuros, verde para claros). */
export const FZC_LOGO = { blanco: '/brand/fzc-logo-blanco.webp', verde: '/brand/fzc-logo-verde.webp' } as const;

/**
 * Logotipo institucional. Si el evento tiene un logotipo cargado se usa ese;
 * si no, se muestra el de la Fundación Zoológica de Cali.
 */
export function InstitutionLogo({
  path,
  className = 'h-16',
  tone = 'blanco',
}: {
  path?: string | null;
  className?: string;
  tone?: keyof typeof FZC_LOGO;
}) {
  const url = brandingUrl(path) ?? FZC_LOGO[tone];
  return <img src={url} alt="Fundación Zoológica de Cali" className={`${className} w-auto object-contain drop-shadow`} />;
}
