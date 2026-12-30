import * as React from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { Camera, CameraOff } from 'lucide-react';
import { Button } from '@/components/ui/button';

export function QrScannerBox({
  onScan,
  disabled = false,
}: {
  onScan: (decodedText: string) => void;
  disabled?: boolean;
}) {
  const containerId = React.useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const scannerRef = React.useRef<Html5Qrcode | null>(null);
  const onScanRef = React.useRef(onScan);
  React.useEffect(() => {
    onScanRef.current = onScan;
  }, [onScan]);

  const [cameraState, setCameraState] = React.useState<'idle' | 'starting' | 'active' | 'denied'>(
    'idle'
  );
  const [cameraMessage, setCameraMessage] = React.useState<string | null>(null);

  const stopCamera = React.useCallback(async () => {
    const inst = scannerRef.current;
    scannerRef.current = null;
    if (inst) {
      try {
        if (inst.isScanning) {
          await inst.stop();
        }
        inst.clear();
      } catch {
        // Ignore cleanup errors on unmount
      }
    }
    setCameraState('idle');
  }, []);

  React.useEffect(() => {
    return () => {
      void stopCamera();
    };
  }, [stopCamera]);

  async function startCamera() {
    setCameraMessage(null);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraState('denied');
      setCameraMessage('Camera is unavailable in this browser. Use the manual code entry instead.');
      return;
    }

    setCameraState('starting');
    try {
      const scanner = new Html5Qrcode(containerId);
      scannerRef.current = scanner;
      await scanner.start(
        { facingMode: 'environment' },
        { fps: 8, qrbox: { width: 220, height: 220 } },
        (decodedText) => {
          void stopCamera();
          onScanRef.current(decodedText);
        },
        () => {
          // Ignore per-frame decode misses
        }
      );
      setCameraState('active');
    } catch {
      scannerRef.current = null;
      setCameraState('denied');
      setCameraMessage(
        'Camera permission was denied or no camera was detected. Use the short code fallback below.'
      );
    }
  }

  return (
    <div className="space-y-3">
      <div
        id={containerId}
        className="overflow-hidden rounded-[var(--radius-control)] border border-border bg-bg min-h-40 flex items-center justify-center"
      >
        {cameraState === 'idle' || cameraState === 'denied' ? (
          <div className="flex flex-col items-center gap-2 p-6 text-center">
            {cameraState === 'denied' ? (
              <CameraOff className="h-7 w-7 text-muted" aria-hidden="true" />
            ) : (
              <Camera className="h-7 w-7 text-primary" aria-hidden="true" />
            )}
            <p className="text-sm text-muted">
              {cameraMessage ?? 'Tap below to scan a QR code with your camera.'}
            </p>
          </div>
        ) : null}
      </div>

      <div className="flex gap-2">
        {cameraState === 'active' || cameraState === 'starting' ? (
          <Button type="button" variant="outline" className="w-full" onClick={() => void stopCamera()}>
            Stop camera
          </Button>
        ) : (
          <Button
            type="button"
            variant="secondary"
            className="w-full"
            disabled={disabled}
            onClick={() => void startCamera()}
          >
            <Camera className="h-4 w-4" aria-hidden="true" />
            {cameraState === 'denied' ? 'Retry camera' : 'Start camera scanner'}
          </Button>
        )}
      </div>
    </div>
  );
}
