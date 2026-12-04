/** Escala oficial de calificación (1 a 5). Cada opción tiene número, emoji, texto y color. */
export interface RatingOption {
  score: 1 | 2 | 3 | 4 | 5;
  emoji: string;
  label: string;
  /** Clases de Tailwind para fondo / texto / borde. */
  className: string;
  ring: string;
}

export const RATINGS: readonly RatingOption[] = [
  { score: 1, emoji: '😐', label: 'Nada creativa', className: 'bg-slate-200 text-slate-900 border-slate-400', ring: 'ring-slate-500' },
  { score: 2, emoji: '🙂', label: 'Poco creativa', className: 'bg-sky-200 text-sky-950 border-sky-500', ring: 'ring-sky-500' },
  { score: 3, emoji: '😊', label: 'Creativa', className: 'bg-yellow-200 text-yellow-950 border-yellow-500', ring: 'ring-yellow-500' },
  { score: 4, emoji: '🤩', label: 'Muy creativa', className: 'bg-orange-200 text-orange-950 border-orange-500', ring: 'ring-orange-500' },
  { score: 5, emoji: '🌟', label: '¡Súper creativa!', className: 'bg-emerald-300 text-emerald-950 border-emerald-600', ring: 'ring-emerald-600' },
] as const;

export function ratingFor(score: number | null | undefined): RatingOption | undefined {
  return RATINGS.find((r) => r.score === score);
}
