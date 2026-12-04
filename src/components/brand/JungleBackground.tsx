import { useReducedMotion } from 'motion/react';
import type { CSSProperties, ReactNode } from 'react';

/** Hoja tropical estilizada (ilustración original). */
export function Leaf({ className = '', color = '#146c43' }: { className?: string; color?: string }) {
  return (
    <svg viewBox="0 0 100 160" className={className} aria-hidden>
      <path d="M50 158 C48 120 46 80 50 4" stroke="#0a3d26" strokeWidth="3" fill="none" />
      <path
        d="M50 6 C88 30 98 80 52 150 C8 92 10 36 50 6 Z"
        fill={color}
        stroke="#052e1c"
        strokeOpacity="0.25"
        strokeWidth="2"
      />
      {[30, 52, 74, 96, 118].map((y, i) => (
        <g key={y} stroke="#052e1c" strokeOpacity="0.25" strokeWidth="2">
          <path d={`M50 ${y} L${78 - i * 3} ${y - 14}`} />
          <path d={`M50 ${y} L${22 + i * 3} ${y - 14}`} />
        </g>
      ))}
    </svg>
  );
}

export function Paw({ className = '', color = 'currentColor', style }: { className?: string; color?: string; style?: CSSProperties }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden fill={color} style={style}>
      <ellipse cx="32" cy="42" rx="14" ry="12" />
      <ellipse cx="14" cy="26" rx="6" ry="8" />
      <ellipse cx="26" cy="16" rx="6" ry="8" />
      <ellipse cx="38" cy="16" rx="6" ry="8" />
      <ellipse cx="50" cy="26" rx="6" ry="8" />
    </svg>
  );
}

const ANIMALS = ['🦜', '🐒', '🦥', '🐸', '🦋', '🐢', '🦒', '🐘', '🦩', '🐆'];

/** Fondo de selva con hojas, huellas y partículas de luz. Respeta movimiento reducido. */
export function JungleBackground({ children, animals = true, dense = false }: { children?: ReactNode; animals?: boolean; dense?: boolean }) {
  const reduce = useReducedMotion();
  return (
    <div className="relative min-h-dvh overflow-hidden bg-gradient-to-b from-jungle-800 via-jungle-900 to-jungle-950">
      <div className="pointer-events-none absolute inset-0" aria-hidden>
        <div className="absolute -top-32 left-1/2 size-[60rem] -translate-x-1/2 rounded-full bg-emerald-400/15 blur-3xl" />
        <div className="absolute -bottom-40 -left-20 size-[36rem] rounded-full bg-tropical-400/10 blur-3xl" />
        <Leaf className={`absolute -left-10 -top-6 w-44 rotate-[-25deg] opacity-90 ${reduce ? '' : 'animate-sway'}`} color="#198754" />
        <Leaf className={`absolute -right-8 -top-10 w-52 rotate-[200deg] opacity-80 ${reduce ? '' : 'animate-sway'}`} color="#146c43" />
        <Leaf className="absolute -bottom-12 -left-6 w-40 rotate-[30deg] opacity-80" color="#0f5132" />
        <Leaf className="absolute -bottom-16 -right-4 w-48 rotate-[-150deg] opacity-80" color="#198754" />
        {dense && (
          <>
            <Leaf className="absolute left-1/4 -top-16 w-32 rotate-[160deg] opacity-60" color="#10b981" />
            <Leaf className="absolute right-1/4 -bottom-20 w-36 rotate-[-10deg] opacity-60" color="#146c43" />
          </>
        )}
        {[...Array(6)].map((_, i) => (
          <Paw
            key={i}
            className="absolute size-8 text-cream-50/5"
            color="currentColor"
            style={{ left: `${10 + i * 15}%`, top: `${20 + ((i * 37) % 60)}%`, transform: `rotate(${i * 40}deg)` }}
          />
        ))}
        {animals &&
          !reduce &&
          ANIMALS.slice(0, dense ? 8 : 4).map((a, i) => (
            <span
              key={a}
              className="absolute animate-float text-4xl opacity-30"
              style={{ left: `${(i * 23 + 7) % 92}%`, top: `${(i * 31 + 12) % 80}%`, animationDelay: `${i * 0.7}s` }}
            >
              {a}
            </span>
          ))}
      </div>
      <div className="relative z-10">{children}</div>
    </div>
  );
}
