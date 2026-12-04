/**
 * Efectos de sonido sintetizados con Web Audio (sin archivos externos ni licencias).
 * Los navegadores exigen una interacción del usuario antes de reproducir audio:
 * llame a `unlockAudio()` desde un clic.
 */
type Effect = 'tick' | 'shutter' | 'vote' | 'whoosh' | 'fanfare' | 'drumroll' | 'celebrate' | 'countdown' | 'go';

let ctx: AudioContext | null = null;
let enabled = true;
let musicNodes: { stop: () => void } | null = null;

export function setSoundEnabled(value: boolean) {
  enabled = value;
  if (!value) stopMusic();
}

export function unlockAudio(): boolean {
  try {
    if (!ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      ctx = new Ctor();
    }
    if (ctx.state === 'suspended') void ctx.resume();
    return true;
  } catch {
    return false;
  }
}

export function audioUnlocked(): boolean {
  return !!ctx && ctx.state === 'running';
}

function tone(freq: number, start: number, duration: number, type: OscillatorType = 'sine', gain = 0.2) {
  if (!ctx) return;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, ctx.currentTime + start);
  g.gain.setValueAtTime(0, ctx.currentTime + start);
  g.gain.linearRampToValueAtTime(gain, ctx.currentTime + start + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + duration);
  osc.connect(g).connect(ctx.destination);
  osc.start(ctx.currentTime + start);
  osc.stop(ctx.currentTime + start + duration + 0.05);
}

function noise(start: number, duration: number, gain = 0.25, highpass = 1500) {
  if (!ctx) return;
  const len = Math.floor(ctx.sampleRate * duration);
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = 'highpass';
  filter.frequency.value = highpass;
  const g = ctx.createGain();
  g.gain.value = gain;
  src.connect(filter).connect(g).connect(ctx.destination);
  src.start(ctx.currentTime + start);
}

export function play(effect: Effect) {
  if (!enabled || !ctx || ctx.state !== 'running') return;
  switch (effect) {
    case 'tick':
      tone(880, 0, 0.06, 'square', 0.05);
      break;
    case 'countdown':
      tone(660, 0, 0.18, 'triangle', 0.18);
      break;
    case 'go':
      tone(988, 0, 0.12, 'triangle', 0.2);
      tone(1319, 0.1, 0.3, 'triangle', 0.2);
      break;
    case 'shutter':
      noise(0, 0.05, 0.35, 2500);
      noise(0.07, 0.06, 0.25, 3500);
      break;
    case 'vote':
      tone(784, 0, 0.1, 'sine', 0.18);
      tone(1175, 0.08, 0.18, 'sine', 0.15);
      break;
    case 'whoosh':
      noise(0, 0.35, 0.12, 600);
      break;
    case 'drumroll':
      for (let i = 0; i < 40; i++) noise(i * 0.06, 0.05, 0.08 + i * 0.004, 200);
      break;
    case 'fanfare':
      [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.14, 0.3, 'sawtooth', 0.09));
      tone(1047, 0.6, 0.8, 'triangle', 0.16);
      break;
    case 'celebrate':
      [784, 988, 1175, 1568, 1319, 1568].forEach((f, i) => tone(f, i * 0.1, 0.25, 'triangle', 0.14));
      noise(0.6, 0.4, 0.1, 4000);
      break;
  }
}

/** Música ambiental suave (arpegio pentatónico) para la sala de espera. */
export function startMusic() {
  if (!enabled || !ctx || musicNodes) return;
  const notes = [392, 440, 523, 587, 659, 784, 659, 587, 523, 440];
  let i = 0;
  const id = window.setInterval(() => {
    tone(notes[i % notes.length]!, 0, 0.5, 'sine', 0.035);
    if (i % 4 === 0) tone(notes[i % notes.length]! / 2, 0, 1.2, 'triangle', 0.03);
    i++;
  }, 420);
  musicNodes = { stop: () => window.clearInterval(id) };
}

export function stopMusic() {
  musicNodes?.stop();
  musicNodes = null;
}
