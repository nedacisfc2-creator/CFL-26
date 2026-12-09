import React, { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Camera, CameraOff, RefreshCw, SwitchCamera } from 'lucide-react';

interface QrCameraScannerProps {
  onDetected: (code: string) => void;
  disabled?: boolean;
}

interface VideoDeviceOption {
  deviceId: string;
  label: string;
}

export const QrCameraScanner: React.FC<QrCameraScannerProps> = ({ onDetected, disabled = false }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastScanRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const onDetectedRef = useRef(onDetected);
  onDetectedRef.current = onDetected;

  const [isActive, setIsActive] = useState(false);
  const [continuousMode, setContinuousMode] = useState(true);
  const [devices, setDevices] = useState<VideoDeviceOption[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastDetectedCode, setLastDetectedCode] = useState<string | null>(null);

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setIsActive(false);
  }, []);

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      const cams = all
        .filter((d) => d.kind === 'videoinput')
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label || `Kamera ${idx + 1}`,
        }));
      setDevices(cams);
    } catch {
      // Ignore device enumeration errors
    }
  }, []);

  const startCamera = useCallback(
    async (opts?: { deviceId?: string; facing?: 'environment' | 'user' }) => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setErrorMsg('Browser atau perangkat ini tidak mendukung akses kamera.');
        return;
      }

      stopCamera();
      setErrorMsg(null);

      const targetDeviceId = opts?.deviceId ?? selectedDeviceId;
      const targetFacing = opts?.facing ?? facingMode;

      const tryConstraints: MediaStreamConstraints[] = targetDeviceId
        ? [
            { video: { deviceId: { exact: targetDeviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false },
            { video: true, audio: false },
          ]
        : [
            { video: { facingMode: { ideal: targetFacing }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false },
            { video: true, audio: false },
          ];

      let stream: MediaStream | null = null;
      let lastErr: unknown = null;

      for (const constraints of tryConstraints) {
        try {
          stream = await navigator.mediaDevices.getUserMedia(constraints);
          break;
        } catch (err) {
          lastErr = err;
        }
      }

      if (!stream) {
        const msg =
          lastErr instanceof DOMException && lastErr.name === 'NotAllowedError'
            ? 'Izin kamera ditolak. Aktifkan izin kamera pada browser Anda lalu coba lagi.'
            : lastErr instanceof DOMException && lastErr.name === 'NotFoundError'
            ? 'Kamera / webcam tidak ditemukan pada perangkat ini.'
            : 'Gagal menyalakan kamera. Pastikan tidak sedang dipakai aplikasi lain.';
        setErrorMsg(msg);
        return;
      }

      streamRef.current = stream;
      await refreshDevices();

      const activeTrack = stream.getVideoTracks()[0];
      const activeDeviceId = activeTrack?.getSettings()?.deviceId;
      if (activeDeviceId) {
        setSelectedDeviceId(activeDeviceId);
      }

      const video = videoRef.current;
      if (!video) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      video.srcObject = stream;
      video.setAttribute('playsinline', 'true');
      await video.play().catch(() => undefined);
      setIsActive(true);
    },
    [facingMode, refreshDevices, selectedDeviceId, stopCamera]
  );

  // Scan loop when active
  useEffect(() => {
    if (!isActive) return;

    let cancelled = false;
    const scanFrame = () => {
      if (cancelled) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;

      if (video && canvas && video.readyState >= HTMLMediaElement.HAVE_ENOUGH_DATA && video.videoWidth > 0) {
        const w = Math.min(video.videoWidth, 640);
        const h = Math.round((video.videoHeight / video.videoWidth) * w);
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          ctx.drawImage(video, 0, 0, w, h);
          const imageData = ctx.getImageData(0, 0, w, h);
          const decoded = jsQR(imageData.data, w, h, { inversionAttempts: 'dontInvert' });
          if (decoded?.data) {
            const cleaned = decoded.data.trim().toUpperCase();
            const now = Date.now();
            const isSameRecent =
              lastScanRef.current.code === cleaned && now - lastScanRef.current.at < 2500;
            if (cleaned && !isSameRecent && !disabled) {
              lastScanRef.current = { code: cleaned, at: now };
              setLastDetectedCode(cleaned);
              onDetectedRef.current(cleaned);
              if (!continuousMode) {
                stopCamera();
                return;
              }
            }
          }
        }
      }
      rafRef.current = requestAnimationFrame(scanFrame);
    };

    rafRef.current = requestAnimationFrame(scanFrame);
    return () => {
      cancelled = true;
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [isActive, continuousMode, disabled, stopCamera]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const handleFlipCamera = () => {
    if (devices.length > 1) {
      const idx = devices.findIndex((d) => d.deviceId === selectedDeviceId);
      const next = devices[(idx + 1) % devices.length];
      setSelectedDeviceId(next.deviceId);
      if (isActive) {
        void startCamera({ deviceId: next.deviceId });
      }
    } else {
      const nextFacing = facingMode === 'environment' ? 'user' : 'environment';
      setFacingMode(nextFacing);
      setSelectedDeviceId('');
      if (isActive) {
        void startCamera({ deviceId: '', facing: nextFacing });
      }
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 sm:p-3 space-y-2 sm:space-y-2.5 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 w-full sm:w-auto">
          {!isActive ? (
            <button
              type="button"
              onClick={() => void startCamera()}
              disabled={disabled}
              className="flex-1 sm:flex-initial justify-center px-2.5 sm:px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] sm:text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              <Camera className="w-3.5 h-3.5 shrink-0" />
              <span>Buka Kamera Scan QR</span>
              <span className="hidden sm:inline">(HP / Webcam)</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={stopCamera}
              className="flex-1 sm:flex-initial justify-center px-2.5 sm:px-3 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-[11px] sm:text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <CameraOff className="w-3.5 h-3.5 shrink-0" />
              Matikan Kamera
            </button>
          )}

          {isActive && (
            <button
              type="button"
              onClick={handleFlipCamera}
              title="Ganti Kamera"
              className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-[11px] sm:text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
            >
              <SwitchCamera className="w-3.5 h-3.5 shrink-0" />
              <span>Ganti</span>
              <span className="hidden sm:inline">Kamera</span>
            </button>
          )}
        </div>

        <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={continuousMode}
            onChange={(e) => setContinuousMode(e.target.checked)}
            className="rounded border-slate-300"
          />
          Scan beruntun
        </label>
      </div>

      {isActive && devices.length > 1 && (
        <select
          value={selectedDeviceId}
          onChange={(e) => {
            const id = e.target.value;
            setSelectedDeviceId(id);
            void startCamera({ deviceId: id });
          }}
          className="w-full max-w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 truncate"
        >
          {devices.map((d) => (
            <option key={d.deviceId} value={d.deviceId}>
              {d.label}
            </option>
          ))}
        </select>
      )}

      {errorMsg && (
        <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-[11px] sm:text-xs text-red-800 flex items-center justify-between gap-2">
          <span className="min-w-0 break-words">{errorMsg}</span>
          <button
            type="button"
            onClick={() => void startCamera()}
            className="px-2 py-1 rounded bg-white border border-red-200 text-red-700 font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" /> Coba Lagi
          </button>
        </div>
      )}

      <div
        className={`relative rounded-xl overflow-hidden bg-slate-950 ${
          isActive ? 'block' : 'hidden'
        }`}
      >
        <video
          ref={videoRef}
          muted
          playsInline
          autoPlay
          className="w-full aspect-[4/3] sm:aspect-video object-cover block"
        />
        {/* Viewfinder overlay */}
        <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
          <div className="w-32 h-32 sm:w-40 sm:h-40 relative">
            <span className="absolute top-0 left-0 w-5 h-5 border-t-3 border-l-3 border-emerald-400 rounded-tl-md" />
            <span className="absolute top-0 right-0 w-5 h-5 border-t-3 border-r-3 border-emerald-400 rounded-tr-md" />
            <span className="absolute bottom-0 left-0 w-5 h-5 border-b-3 border-l-3 border-emerald-400 rounded-bl-md" />
            <span className="absolute bottom-0 right-0 w-5 h-5 border-b-3 border-r-3 border-emerald-400 rounded-br-md" />
          </div>
        </div>
        <div className="absolute bottom-2 inset-x-2 flex items-center justify-between gap-2 px-2 sm:px-2.5 py-1 rounded-lg bg-slate-950/75 text-[10px] sm:text-[11px] text-white font-medium">
          <span className="truncate">Arahkan QR Code tiket ke kotak</span>
          {lastDetectedCode && (
            <span className="font-mono text-emerald-300 font-bold shrink-0">
              {lastDetectedCode}
            </span>
          )}
        </div>
      </div>

      <canvas ref={canvasRef} className="hidden" />
    </div>
  );
};
