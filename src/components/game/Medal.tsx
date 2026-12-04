const COLORS = {
  1: { main: '#facc15', dark: '#b45309', ribbon: '#10b981', label: 'Oro' },
  2: { main: '#e5e7eb', dark: '#6b7280', ribbon: '#38bdf8', label: 'Plata' },
  3: { main: '#f59e0b', dark: '#7c2d12', ribbon: '#f97316', label: 'Bronce' },
  4: { main: '#34d399', dark: '#065f46', ribbon: '#a855f7', label: 'Cuarto lugar' },
} as const;

/** Medalla ilustrada (original) con el número de la posición. */
export function Medal({ place, className = 'size-24' }: { place: 1 | 2 | 3 | 4; className?: string }) {
  const c = COLORS[place];
  return (
    <svg viewBox="0 0 100 130" className={className} role="img" aria-label={`Medalla de ${c.label}`}>
      <path d="M30 0 L50 45 L70 0 Z" fill={c.ribbon} />
      <path d="M20 0 L42 50 L30 55 L8 5 Z" fill={c.ribbon} opacity="0.75" />
      <path d="M80 0 L58 50 L70 55 L92 5 Z" fill={c.ribbon} opacity="0.75" />
      <circle cx="50" cy="85" r="40" fill={c.dark} />
      <circle cx="50" cy="85" r="34" fill={c.main} />
      <circle cx="50" cy="85" r="26" fill="none" stroke={c.dark} strokeOpacity="0.35" strokeWidth="3" strokeDasharray="4 5" />
      <text x="50" y="99" textAnchor="middle" fontFamily="Fredoka, sans-serif" fontWeight="700" fontSize="40" fill={c.dark}>
        {place}
      </text>
      <ellipse cx="38" cy="70" rx="9" ry="5" fill="#ffffff" opacity="0.5" transform="rotate(-30 38 70)" />
    </svg>
  );
}

export function Trophy3D({ className = 'size-40' }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 140" className={className} role="img" aria-label="Trofeo">
      <path d="M30 15 h60 v30 a30 30 0 0 1 -60 0 z" fill="#facc15" stroke="#b45309" strokeWidth="4" />
      <path d="M30 22 h-14 a14 14 0 0 0 14 28" fill="none" stroke="#b45309" strokeWidth="6" />
      <path d="M90 22 h14 a14 14 0 0 1 -14 28" fill="none" stroke="#b45309" strokeWidth="6" />
      <rect x="52" y="74" width="16" height="22" fill="#eab308" stroke="#b45309" strokeWidth="3" />
      <rect x="36" y="96" width="48" height="14" rx="4" fill="#eab308" stroke="#b45309" strokeWidth="3" />
      <rect x="28" y="110" width="64" height="18" rx="5" fill="#0f5132" stroke="#052e1c" strokeWidth="3" />
      <path d="M48 30 l4 8 9 1 -7 6 2 9 -8 -5 -8 5 2 -9 -7 -6 9 -1 z" fill="#fff7cc" />
    </svg>
  );
}

export function Crown({ className = 'size-24' }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 80" className={className} role="img" aria-label="Corona">
      <path d="M10 70 L18 20 L42 45 L60 8 L78 45 L102 20 L110 70 Z" fill="#facc15" stroke="#b45309" strokeWidth="4" strokeLinejoin="round" />
      <circle cx="18" cy="18" r="6" fill="#f97316" />
      <circle cx="60" cy="7" r="7" fill="#10b981" />
      <circle cx="102" cy="18" r="6" fill="#f97316" />
      <rect x="10" y="62" width="100" height="10" fill="#eab308" />
    </svg>
  );
}
