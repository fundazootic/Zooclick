import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { burst } from '@/lib/confetti';
import { play } from '@/lib/sound';
import { Crown, Medal, Trophy3D } from '@/components/game/Medal';
import { PhotoFrame } from '@/components/game/PhotoFrame';
import { Paw } from '@/components/brand/JungleBackground';
import { serverNow } from '@/hooks/useServerClock';
import type { AwardEntry, PublicState } from '@/types/domain';

const PLACE_TEXT = { 1: 'PRIMER LUGAR', 2: 'SEGUNDO LUGAR', 3: 'TERCER LUGAR', 4: 'CUARTO LUGAR' } as const;

/** Fase de preparación: procesamiento animado con siluetas, huellas y partículas. */
export function DiscoveringScene({ sound }: { sound: boolean }) {
  const reduce = useReducedMotion();
  useEffect(() => {
    if (!sound) return;
    play('drumroll');
    const id = window.setInterval(() => play('drumroll'), 2600);
    return () => window.clearInterval(id);
  }, [sound]);
  return (
    <div className="flex h-full flex-col items-center justify-center gap-12 text-center">
      <div className="relative flex h-64 items-end gap-10">
        {['🦒', '🐘', '🦁', '🦜', '🐒'].map((a, i) => (
          <motion.span
            key={a}
            className="text-[9rem] brightness-0 invert-[.15]"
            animate={reduce ? undefined : { y: [0, -30, 0], opacity: [0.4, 1, 0.4] }}
            transition={{ repeat: Infinity, duration: 1.6, delay: i * 0.25 }}
            aria-hidden
          >
            {a}
          </motion.span>
        ))}
      </div>
      <motion.h1
        className="max-w-[1500px] font-display text-8xl font-bold text-tropical-300 text-outline"
        animate={reduce ? undefined : { scale: [1, 1.03, 1] }}
        transition={{ repeat: Infinity, duration: 1.8 }}
      >
        ¡Estamos descubriendo a los grandes ganadores!
      </motion.h1>
      <div className="flex gap-6">
        {[...Array(7)].map((_, i) => (
          <motion.span
            key={i}
            animate={reduce ? undefined : { opacity: [0.15, 1, 0.15], y: [0, -8, 0] }}
            transition={{ repeat: Infinity, duration: 1.4, delay: i * 0.18 }}
          >
            <Paw className="size-14 text-emerald-400" />
          </motion.span>
        ))}
      </div>
    </div>
  );
}

/** Ruleta animada: representación visual del sorteo ya realizado en el servidor. */
export function Roulette({ candidates, order, sound }: { candidates: string[]; order: string[]; sound: boolean }) {
  const [idx, setIdx] = useState(0);
  const [done, setDone] = useState(false);
  const reduce = useReducedMotion();
  useEffect(() => {
    if (reduce) {
      setDone(true);
      return;
    }
    let delay = 60;
    let i = 0;
    let t: number;
    const target = candidates.indexOf(order[0]!);
    const spin = () => {
      i++;
      setIdx(i % candidates.length);
      if (sound) play('tick');
      delay *= 1.12;
      if (delay > 520 && i % candidates.length === target) {
        setDone(true);
        if (sound) play('fanfare');
        return;
      }
      t = window.setTimeout(spin, delay);
    };
    t = window.setTimeout(spin, delay);
    return () => window.clearTimeout(t);
  }, [candidates, order, sound, reduce]);
  return (
    <div className="flex flex-col items-center gap-8">
      <h2 className="font-display text-6xl font-bold text-tropical-300 text-outline">Sorteo público de desempate</h2>
      <div className="flex gap-6">
        {candidates.map((c, i) => (
          <motion.div
            key={c}
            animate={{ scale: (done ? c === order[0] : i === idx) ? 1.15 : 1 }}
            className={`rounded-3xl px-10 py-8 font-display text-5xl font-bold shadow-soft ${
              (done ? c === order[0] : i === idx) ? 'bg-tropical-400 text-jungle-950 shadow-glow' : 'bg-cream-50/90 text-jungle-900'
            }`}
          >
            {c}
          </motion.div>
        ))}
      </div>
      {done && (
        <motion.p initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className="text-3xl font-bold">
          Orden resultante del sorteo: {order.join('  ›  ')}
        </motion.p>
      )}
      <p className="text-xl opacity-80">El resultado fue generado de forma segura en el servidor y quedó registrado para auditoría.</p>
    </div>
  );
}

function Reveal({ award, sound }: { award: AwardEntry; sound: boolean }) {
  const reduce = useReducedMotion();
  useEffect(() => {
    burst(award.place === 1 ? 'gold' : 'big');
    if (sound) play(award.place === 1 ? 'celebrate' : 'fanfare');
  }, [award.place, sound]);
  const isGold = award.place === 1;
  return (
    <motion.div
      key={award.place}
      initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.6, rotate: -4 }}
      animate={{ opacity: 1, scale: 1, rotate: 0 }}
      transition={{ type: 'spring', stiffness: 120, damping: 14 }}
      className="relative flex h-full items-center justify-center gap-16 px-16"
    >
      {isGold && (
        <motion.div
          className="pointer-events-none absolute inset-0"
          style={{ background: 'radial-gradient(circle at 50% 45%, rgba(250,204,21,0.45), transparent 60%)' }}
          animate={reduce ? undefined : { opacity: [0.6, 1, 0.6] }}
          transition={{ repeat: Infinity, duration: 2 }}
        />
      )}
      <div className="relative">
        {isGold && (
          <motion.div
            className="absolute -top-28 left-1/2 z-10 -translate-x-1/2"
            initial={{ y: -200 }}
            animate={{ y: 0 }}
            transition={{ delay: 0.6, type: 'spring' }}
          >
            <Crown className="size-48" />
          </motion.div>
        )}
        <PhotoFrame
          path={award.photo_hd_path}
          alt={`Fotografía ganadora ${award.public_code}`}
          className={`${isGold ? 'h-[860px] w-[1150px] border-tropical-400 shadow-glow' : 'h-[760px] w-[1010px]'}`}
        />
      </div>
      <div className="flex w-[560px] flex-col items-center gap-6 text-center">
        {isGold ? <Trophy3D className="size-56" /> : null}
        <Medal place={award.place} className={isGold ? 'size-44' : 'size-56'} />
        {isGold && <p className="font-display text-6xl font-bold text-tropical-300 text-outline">¡TENEMOS UN GANADOR!</p>}
        <p className="font-display text-6xl font-bold text-cream-50 text-outline">{PLACE_TEXT[award.place]}</p>
        {award.name && <p className="font-display text-5xl font-semibold text-tropical-300">{award.name}</p>}
        <p className="font-display text-4xl">{award.public_code}</p>
        <p className="rounded-3xl bg-cream-50 px-8 py-4 font-display text-5xl font-bold text-jungle-900">
          {award.average_display} <span className="text-3xl">/ 5</span>
        </p>
        <p className="text-2xl font-semibold opacity-90">{award.valid_votes} votos válidos</p>
      </div>
    </motion.div>
  );
}

/** Cuenta regresiva dramática sincronizada con el servidor antes del primer lugar. */
function DramaticCountdown({ startedAt, onDone, sound }: { startedAt: string | null; onDone: () => void; sound: boolean }) {
  const [n, setN] = useState(5);
  const doneRef = useRef(false);
  const lastN = useRef(6);
  useEffect(() => {
    const start = startedAt ? new Date(startedAt).getTime() : serverNow();
    const id = window.setInterval(() => {
      const left = 5 - Math.floor((serverNow() - start) / 1000);
      if (left <= 0) {
        if (!doneRef.current) {
          doneRef.current = true;
          onDone();
        }
        return;
      }
      if (left !== lastN.current) {
        lastN.current = left;
        setN(left);
        if (sound) play('countdown');
      }
    }, 100);
    return () => window.clearInterval(id);
  }, [startedAt, onDone, sound]);
  return (
    <div className="flex h-full flex-col items-center justify-center gap-10">
      <p className="font-display text-6xl font-bold text-tropical-300 text-outline">Y el primer lugar es para…</p>
      <AnimatePresence mode="popLayout">
        <motion.div
          key={n}
          initial={{ scale: 3, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.2, opacity: 0 }}
          className="flex size-[420px] items-center justify-center rounded-full bg-tropical-400 font-display text-[16rem] font-bold text-jungle-950 shadow-glow"
        >
          {n}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

export function Podium({ awards, replay }: { awards: AwardEntry[]; replay: number }) {
  const reduce = useReducedMotion();
  const byPlace = useMemo(() => new Map(awards.map((a) => [a.place, a])), [awards]);
  useEffect(() => {
    const id = window.setTimeout(() => burst('big'), 900);
    return () => window.clearTimeout(id);
  }, [replay]);
  // TOP 4: el podio sube hacia el centro (4º · 2º · 1º · 3º).
  const cols: { place: 1 | 2 | 3 | 4; height: number; delay: number }[] = [
    { place: 4, height: 130, delay: 0 },
    { place: 2, height: 260, delay: 0.4 },
    { place: 1, height: 360, delay: 0.9 },
    { place: 3, height: 190, delay: 0.2 },
  ];
  const PEDESTAL = {
    1: 'linear-gradient(#facc15, #eab308)',
    2: 'linear-gradient(#f3f4f6, #9ca3af)',
    3: 'linear-gradient(#fbbf24, #b45309)',
    4: 'linear-gradient(#6ee7b7, #047857)',
  } as const;
  return (
    <div key={replay} className="flex h-full flex-col items-center justify-end pb-0">
      <motion.div initial={{ opacity: 0, y: -40 }} animate={{ opacity: 1, y: 0 }} className="mb-6 text-center">
        <h1 className="font-display text-7xl font-bold text-tropical-300 text-outline">¡Felicitaciones a nuestros exploradores!</h1>
        <p className="mt-2 font-display text-3xl text-cream-100">Gracias por capturar la creatividad.</p>
        <p className="mt-1 font-display text-4xl font-bold text-tropical-300">¡Nuestro Trabajo es Pasión por la Vida!</p>
      </motion.div>
      <div className="flex items-end gap-6" style={{ perspective: 1200 }}>
        {cols.map(({ place, height, delay }) => {
          const a = byPlace.get(place);
          return (
            <motion.div
              key={place}
              className="flex w-[440px] flex-col items-center"
              initial={reduce ? { opacity: 0 } : { opacity: 0, y: 300 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay, type: 'spring', stiffness: 80, damping: 14 }}
            >
              {a ? (
                <>
                  {place === 1 && <Crown className="mb-[-14px] size-24" />}
                  <PhotoFrame
                    path={a.photo_hd_path}
                    alt={`Fotografía ganadora ${a.public_code}`}
                    className={`${place === 1 ? 'h-[310px] w-[430px] border-tropical-400' : 'h-[260px] w-[370px]'} !border-[6px]`}
                  />
                  <div className="mt-3 flex items-center gap-3">
                    <Medal place={place} className="size-20" />
                    <div className="text-left">
                      <p className="max-w-[300px] truncate font-display text-3xl font-bold">{a.name ?? a.public_code}</p>
                      <p className="text-xl font-semibold">
                        {a.average_display} / 5 · {a.valid_votes} votos
                      </p>
                    </div>
                  </div>
                </>
              ) : (
                <div className="h-[310px]" />
              )}
              <div
                className="mt-4 flex w-full items-start justify-center rounded-t-3xl border-t-8 border-white/30 pt-4 font-display text-8xl font-bold text-jungle-950"
                style={{
                  height,
                  background: PEDESTAL[place],
                  transform: 'rotateX(8deg)',
                  boxShadow: 'inset 0 -20px 40px rgba(0,0,0,0.25), 0 -6px 30px rgba(0,0,0,0.3)',
                }}
              >
                {place}
              </div>
            </motion.div>
          );
        })}
      </div>
    </div>
  );
}

/** Ceremonia del TOP 4 controlada manualmente: paso 1 = 4º, 2 = 3º, 3 = 2º, 4 = 1º, 5 = podio. */
export function AwardsScene({ state, sound }: { state: PublicState; sound: boolean }) {
  const step = state.awards_step;
  const byPlace = new Map(state.awards.map((a) => [a.place, a]));
  const [goldRevealed, setGoldRevealed] = useState(false);
  useEffect(() => {
    if (step !== 4) setGoldRevealed(false);
  }, [step]);

  if (state.status === 'FINISHED' || step >= 5) return <Podium awards={state.awards} replay={state.awards_replay} />;
  if (step === 0) return <DiscoveringScene sound={sound} />;
  if (step === 4) {
    const gold = byPlace.get(1);
    const fresh = state.phase_started_at ? serverNow() - new Date(state.phase_started_at).getTime() < 5000 : false;
    if (!goldRevealed && fresh) return <DramaticCountdown startedAt={state.phase_started_at} onDone={() => setGoldRevealed(true)} sound={sound} />;
    return gold ? <Reveal award={gold} sound={sound} /> : <DiscoveringScene sound={false} />;
  }
  const place = (5 - step) as 2 | 3 | 4;
  const a = byPlace.get(place);
  return a ? <Reveal award={a} sound={sound} /> : <DiscoveringScene sound={false} />;
}
