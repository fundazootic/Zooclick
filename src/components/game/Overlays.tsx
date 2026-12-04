import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useEffect, useRef } from 'react';
import { play } from '@/lib/sound';
import { Leaf, Paw } from '@/components/brand/JungleBackground';

/** Cuenta regresiva animada (5…4…3…2…1…). */
export function CountdownNumber({ remainingMs, sound = false, label }: { remainingMs: number | null; sound?: boolean; label?: string }) {
  const n = remainingMs === null ? null : Math.ceil(remainingMs / 1000);
  const reduce = useReducedMotion();
  const last = useRef<number | null>(null);
  useEffect(() => {
    if (!sound || n === null || n === last.current) return;
    last.current = n;
    if (n > 0) play('countdown');
    else play('go');
  }, [n, sound]);
  return (
    <div className="flex flex-col items-center gap-4">
      {label && <p className="font-display text-3xl font-semibold text-cream-100 sm:text-4xl">{label}</p>}
      <AnimatePresence mode="popLayout">
        <motion.div
          key={n ?? 'x'}
          initial={reduce ? { opacity: 0 } : { scale: 2.4, opacity: 0, rotate: -12 }}
          animate={{ scale: 1, opacity: 1, rotate: 0 }}
          exit={reduce ? { opacity: 0 } : { scale: 0.3, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 260, damping: 18 }}
          className="flex size-48 items-center justify-center rounded-full bg-tropical-400 font-display text-9xl font-bold text-jungle-950 shadow-glow sm:size-64 sm:text-[10rem]"
          aria-live="assertive"
        >
          {n === null ? '…' : n > 0 ? n : '¡Ya!'}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

/** Efecto de obturador de cámara + hojas y huellas que barren la pantalla. */
export function ShutterTransition({ show, sound = false }: { show: boolean; sound?: boolean }) {
  const reduce = useReducedMotion();
  useEffect(() => {
    if (show && sound) {
      play('shutter');
      window.setTimeout(() => play('whoosh'), 150);
    }
  }, [show, sound]);
  if (reduce) {
    return (
      <AnimatePresence>
        {show && <motion.div className="pointer-events-none fixed inset-0 z-30 bg-jungle-950/60" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />}
      </AnimatePresence>
    );
  }
  return (
    <AnimatePresence>
      {show && (
        <motion.div className="pointer-events-none fixed inset-0 z-30 overflow-hidden" initial={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <motion.div
            className="absolute inset-0 bg-white"
            initial={{ opacity: 0.95 }}
            animate={{ opacity: 0 }}
            transition={{ duration: 0.45 }}
          />
          <motion.div
            className="absolute inset-x-0 top-0 h-1/2 bg-jungle-950"
            initial={{ y: '-100%' }}
            animate={{ y: ['-100%', '0%', '0%', '-100%'] }}
            transition={{ duration: 1.1, times: [0, 0.25, 0.6, 1] }}
          />
          <motion.div
            className="absolute inset-x-0 bottom-0 h-1/2 bg-jungle-950"
            initial={{ y: '100%' }}
            animate={{ y: ['100%', '0%', '0%', '100%'] }}
            transition={{ duration: 1.1, times: [0, 0.25, 0.6, 1] }}
          />
          {[...Array(5)].map((_, i) => (
            <motion.div
              key={i}
              className="absolute"
              style={{ top: `${10 + i * 18}%` }}
              initial={{ x: '-30vw', rotate: -40 }}
              animate={{ x: '130vw', rotate: 40 }}
              transition={{ duration: 1.4, delay: i * 0.08, ease: 'easeInOut' }}
            >
              {i % 2 ? <Paw className="size-16 text-tropical-400" /> : <Leaf className="w-24" color="#10b981" />}
            </motion.div>
          ))}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
