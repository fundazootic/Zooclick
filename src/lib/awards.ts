/** Puestos premiados en la ceremonia (TOP 4). */
export const AWARDED_PLACES = 4;

const PLACE_NAMES: Record<number, string> = { 4: 'cuarto', 3: 'tercer', 2: 'segundo', 1: 'primer' };

/**
 * Texto del botón de la ceremonia. Pasos: 1 = 4º, 2 = 3º, 3 = 2º, 4 = 1º, 5 = podio.
 * El servidor salta los lugares que no existen (p. ej. resultados con solo 3 premiados),
 * por eso, si se conocen los puestos guardados, se nombra el que realmente se revelará.
 */
export function nextAwardLabel(step: number, prized: readonly number[] | null): string {
  for (let s = step + 1; s <= AWARDED_PLACES; s++) {
    const place = AWARDED_PLACES + 1 - s;
    if (!prized || prized.includes(place)) return `Revelar ${PLACE_NAMES[place]} lugar`;
  }
  return 'Mostrar podio final';
}
