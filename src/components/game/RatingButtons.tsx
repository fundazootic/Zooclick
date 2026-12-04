import { motion, useReducedMotion } from 'motion/react';
import { Check, Loader2 } from 'lucide-react';
import { RATINGS } from '@/lib/ratings';

interface Props {
  selected: number | null;
  pending: number | null;
  disabled: boolean;
  onSelect: (score: number) => void;
}

/**
 * Cinco botones grandes. Cada uno muestra número, emoji, descriptor y color,
 * de modo que la puntuación no depende únicamente del color.
 */
export function RatingButtons({ selected, pending, disabled, onSelect }: Props) {
  const reduce = useReducedMotion();
  return (
    <div role="radiogroup" aria-label="¿Qué tan creativa te parece?" className="grid grid-cols-5 gap-1.5 sm:gap-3">
      {RATINGS.map((r) => {
        const isSel = selected === r.score;
        const isPending = pending === r.score;
        return (
          <motion.button
            key={r.score}
            role="radio"
            aria-checked={isSel}
            aria-label={`${r.score} puntos: ${r.label}`}
            disabled={disabled}
            onClick={() => onSelect(r.score)}
            whileTap={reduce ? undefined : { scale: 0.88 }}
            animate={isSel && !reduce ? { scale: [1, 1.12, 1] } : { scale: 1 }}
            transition={{ duration: 0.35 }}
            className={`relative flex min-h-28 flex-col items-center justify-center rounded-2xl border-b-[6px] px-1 py-2 text-center shadow-soft transition-opacity disabled:opacity-40 sm:min-h-36 ${r.className} ${
              isSel ? `ring-4 ring-offset-2 ring-offset-jungle-900 ${r.ring}` : ''
            }`}
          >
            <span className="font-display text-2xl font-bold leading-none sm:text-3xl">{r.score}</span>
            <span className="my-1 text-4xl leading-none sm:text-5xl" aria-hidden>
              {r.emoji}
            </span>
            <span className="text-[0.65rem] font-extrabold leading-tight sm:text-sm">{r.label}</span>
            {isPending && (
              <span className="absolute -right-1 -top-1 rounded-full bg-white p-1 shadow">
                <Loader2 className="size-4 animate-spin text-jungle-900" aria-label="Enviando" />
              </span>
            )}
            {isSel && !isPending && (
              <span className="absolute -right-1 -top-1 rounded-full bg-jungle-900 p-1 text-white shadow">
                <Check className="size-4" aria-label="Seleccionado" />
              </span>
            )}
          </motion.button>
        );
      })}
    </div>
  );
}
