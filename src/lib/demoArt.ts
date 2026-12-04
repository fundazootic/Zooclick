/**
 * Genera fotografías de demostración ORIGINALES (ilustraciones en canvas),
 * sin usar fotografías reales ni recursos con licencia de terceros.
 */
const ANIMALS = ['🦁', '🐒', '🦜', '🐘', '🦒', '🐊', '🐸', '🦥', '🐢', '🦩', '🐆', '🦓', '🐻', '🐼', '🦘', '🐧', '🦉', '🐍', '🦛', '🐯'];
const PROPS = ['🕶️', '🎩', '🥸', '🎉', '👑', '🎈', '🍌', '🧢', '🎀', '🍉', '📸', '🌈'];
const BG = [
  ['#10b981', '#065f46'],
  ['#facc15', '#f97316'],
  ['#38bdf8', '#0f5132'],
  ['#fb923c', '#be123c'],
  ['#a3e635', '#15803d'],
  ['#fde68a', '#0d9488'],
];

export async function generateDemoImage(index: number): Promise<File> {
  const w = 1200;
  const h = 900;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const [c1, c2] = BG[index % BG.length]!;
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, c1!);
  g.addColorStop(1, c2!);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  // Hojas decorativas
  for (let i = 0; i < 14; i++) {
    ctx.save();
    ctx.translate(Math.random() * w, Math.random() * h);
    ctx.rotate(Math.random() * Math.PI * 2);
    ctx.fillStyle = `rgba(5, 46, 28, ${0.15 + Math.random() * 0.2})`;
    ctx.beginPath();
    ctx.ellipse(0, 0, 40 + Math.random() * 60, 14 + Math.random() * 18, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const animal = ANIMALS[index % ANIMALS.length]!;
  const prop = PROPS[(index * 7) % PROPS.length]!;
  ctx.save();
  ctx.translate(w / 2, h / 2 + 30);
  ctx.rotate(((index % 5) - 2) * 0.08);
  ctx.font = '440px serif';
  ctx.fillText(animal, 0, 0);
  ctx.font = '200px serif';
  ctx.fillText(prop, 120 - (index % 3) * 120, -200);
  ctx.restore();
  ctx.font = 'bold 54px Fredoka, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.fillText(`Foto de demostración #${index + 1}`, w / 2, h - 60);
  // Variación única para evitar hashes idénticos
  ctx.fillStyle = `rgba(255,255,255,${Math.random() * 0.05})`;
  ctx.fillRect(Math.random() * w, Math.random() * h, 3, 3);
  const blob: Blob = await new Promise((r) => canvas.toBlob((b) => r(b!), 'image/png'));
  return new File([blob], `DEMO-${String(index + 1).padStart(3, '0')}.png`, { type: 'image/png' });
}
