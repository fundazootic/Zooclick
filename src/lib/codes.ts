/** Utilidades para códigos de evento y de acceso familiar. */
/** Normaliza lo que escribe la familia: minúsculas, espacios, guiones, con o sin prefijo ZOO. */
export function normalizeAccessCode(raw: string): string | null {
  const compact = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const body = compact.startsWith('ZOO') && compact.length === 9 ? compact.slice(3) : compact;
  if (body.length !== 6) return null;
  return `ZOO-${body}`;
}

export function isValidAccessCodeFormat(code: string): boolean {
  return /^ZOO-[A-HJ-NP-Z2-9]{6}$/.test(code);
}

export function normalizeEventCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
}

export function isValidEventCode(code: string): boolean {
  return /^[A-HJ-NP-Z2-9]{6}$/.test(code);
}
