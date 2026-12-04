import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useSignedUrl } from '@/hooks/useSignedUrl';
import { Spinner } from '@/components/ui/Spinner';

interface Props {
  path: string | null | undefined;
  alt: string;
  className?: string;
  fit?: 'contain' | 'cover';
  /** Marco tipo "Polaroid" con borde crema. */
  framed?: boolean;
}

/** Muestra la fotografía autorizada con transición suave (sin recortar: object-contain). */
export function PhotoFrame({ path, alt, className = '', fit = 'contain', framed = true }: Props) {
  const { url, loading } = useSignedUrl(path);
  const reduce = useReducedMotion();
  return (
    <div className={`relative flex items-center justify-center overflow-hidden ${framed ? 'rounded-[2rem] border-8 border-cream-50 bg-jungle-950 shadow-soft' : ''} ${className}`}>
      <AnimatePresence mode="wait">
        {url ? (
          <motion.img
            key={url}
            src={url}
            alt={alt}
            decoding="async"
            initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 1.08 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
            transition={{ duration: 0.5, ease: 'easeOut' }}
            className={`size-full ${fit === 'contain' ? 'object-contain' : 'object-cover'}`}
            draggable={false}
          />
        ) : (
          <motion.div key="loading" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="p-10 text-cream-50">
            {loading || path ? <Spinner label="Cargando fotografía…" /> : <span className="text-6xl">📷</span>}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
