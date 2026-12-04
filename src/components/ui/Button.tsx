import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'gold';
type Size = 'sm' | 'md' | 'lg' | 'xl';

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-emerald-500 text-jungle-950 shadow-pop hover:bg-emerald-400 active:translate-y-1 active:shadow-none',
  gold: 'bg-tropical-400 text-jungle-950 shadow-pop hover:bg-tropical-300 active:translate-y-1 active:shadow-none',
  secondary: 'bg-cream-100 text-jungle-900 shadow-pop hover:bg-white active:translate-y-1 active:shadow-none',
  danger: 'bg-mango-600 text-white shadow-pop hover:bg-mango-500 active:translate-y-1 active:shadow-none',
  ghost: 'bg-transparent text-current hover:bg-black/5',
};
const SIZES: Record<Size, string> = {
  sm: 'px-3 py-1.5 text-sm rounded-xl gap-1.5',
  md: 'px-4 py-2.5 text-base rounded-2xl gap-2',
  lg: 'px-6 py-3.5 text-lg rounded-2xl gap-2',
  xl: 'px-8 py-5 text-2xl rounded-3xl gap-3',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  icon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', loading, icon, className = '', children, disabled, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      className={`inline-flex items-center justify-center font-display font-semibold transition-all duration-150 disabled:opacity-50 disabled:active:translate-y-0 ${VARIANTS[variant]} ${SIZES[size]} ${className}`}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <Loader2 className="size-5 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
});
