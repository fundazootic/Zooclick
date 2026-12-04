import confetti from 'canvas-confetti';

const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const JUNGLE = ['#10b981', '#facc15', '#f97316', '#34d399', '#fde68a', '#ffffff'];
const GOLD = ['#facc15', '#fde68a', '#eab308', '#fff7cc', '#f59e0b'];

export function burst(kind: 'small' | 'big' | 'gold' = 'small') {
  if (reduced()) return;
  if (kind === 'small') {
    void confetti({ particleCount: 60, spread: 70, origin: { y: 0.7 }, colors: JUNGLE, disableForReducedMotion: true });
    return;
  }
  const colors = kind === 'gold' ? GOLD : JUNGLE;
  const end = Date.now() + (kind === 'gold' ? 4500 : 2500);
  const frame = () => {
    void confetti({ particleCount: 7, angle: 60, spread: 70, origin: { x: 0, y: 0.75 }, colors, disableForReducedMotion: true });
    void confetti({ particleCount: 7, angle: 120, spread: 70, origin: { x: 1, y: 0.75 }, colors, disableForReducedMotion: true });
    if (Date.now() < end) requestAnimationFrame(frame);
  };
  frame();
  void confetti({ particleCount: 180, spread: 120, startVelocity: 45, origin: { y: 0.55 }, colors, scalar: 1.2, disableForReducedMotion: true });
}
