import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

export function useQrDataUrl(text: string, size = 512) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    void QRCode.toDataURL(text, { width: size, margin: 1, errorCorrectionLevel: 'M', color: { dark: '#052e1c', light: '#ffffff' } }).then(
      (u) => !cancelled && setUrl(u),
    );
    return () => {
      cancelled = true;
    };
  }, [text, size]);
  return url;
}

export function QrCode({ text, size = 256, className = '' }: { text: string; size?: number; className?: string }) {
  const url = useQrDataUrl(text, size * 2);
  return (
    <div className={`rounded-3xl bg-white p-3 shadow-soft ${className}`} style={{ width: size + 24 }}>
      {url ? <img src={url} width={size} height={size} alt={`Código QR para ingresar: ${text}`} /> : <div style={{ width: size, height: size }} />}
    </div>
  );
}
