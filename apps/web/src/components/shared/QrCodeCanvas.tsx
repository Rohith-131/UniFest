import * as React from 'react';
import QRCode from 'qrcode';

export function QrCodeCanvas({
  value,
  size = 220,
  label = 'QR code',
}: {
  value: string;
  size?: number;
  label?: string;
}) {
  const [dataUrl, setDataUrl] = React.useState<string | null>(null);
  const [err, setErr] = React.useState<string | null>(null);

  React.useEffect(() => {
    let active = true;
    QRCode.toDataURL(value, {
      width: size,
      margin: 2,
      errorCorrectionLevel: 'M',
    })
      .then((url) => {
        if (active) {
          setDataUrl(url);
          setErr(null);
        }
      })
      .catch(() => {
        if (active) setErr('Could not render QR code');
      });

    return () => {
      active = false;
    };
  }, [value, size]);

  if (err) {
    return (
      <div className="flex h-[220px] w-[220px] items-center justify-center rounded-[var(--radius-control)] border border-border bg-bg p-4 text-center text-xs text-danger">
        {err}
      </div>
    );
  }

  if (!dataUrl) {
    return (
      <div
        style={{ width: size, height: size }}
        className="animate-pulse rounded-[var(--radius-control)] bg-border/60"
        aria-label="Generating QR code"
      />
    );
  }

  return (
    <img
      src={dataUrl}
      width={size}
      height={size}
      alt={label}
      className="rounded-[var(--radius-control)] border border-border bg-surface p-2"
    />
  );
}
