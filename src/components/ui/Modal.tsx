import { useEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { Button } from './Button';

interface ModalProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}

export function Modal({ open, title, onClose, children, wide }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className={`card m-auto w-[calc(100%-2rem)] p-0 backdrop:bg-jungle-950/70 backdrop:backdrop-blur-sm ${wide ? 'max-w-3xl' : 'max-w-lg'}`}
    >
      {open && (
        <div className="p-6">
          <div className="mb-4 flex items-start justify-between gap-4">
            <h2 className="text-2xl font-bold text-jungle-900">{title}</h2>
            <button onClick={onClose} className="rounded-full p-1 hover:bg-black/5" aria-label="Cerrar">
              <X className="size-6" />
            </button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}

interface ConfirmProps {
  open: boolean;
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  /** Si se define, el usuario debe escribir este texto para confirmar. */
  requireText?: string;
  onConfirm: () => Promise<void> | void;
  onClose: () => void;
}

/** Confirmación obligatoria para acciones críticas. */
export function ConfirmDialog({ open, title, message, confirmLabel = 'Confirmar', danger, requireText, onConfirm, onClose }: ConfirmProps) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) setText('');
  }, [open]);
  const can = !requireText || text.trim().toUpperCase() === requireText.toUpperCase();
  return (
    <Modal open={open} title={title} onClose={onClose}>
      <div className="space-y-4 text-jungle-900">
        <div className="text-base leading-relaxed">{message}</div>
        {requireText && (
          <label className="block">
            <span className="label">
              Escriba <strong className="font-mono">{requireText}</strong> para confirmar
            </span>
            <input className="input font-mono uppercase" value={text} onChange={(e) => setText(e.target.value)} autoFocus />
          </label>
        )}
        <div className="flex justify-end gap-3 pt-2">
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            disabled={!can}
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm();
                onClose();
              } finally {
                setBusy(false);
              }
            }}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
