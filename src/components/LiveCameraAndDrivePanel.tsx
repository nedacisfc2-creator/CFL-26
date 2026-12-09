import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  CloudUpload,
  Copy,
  Download,
  ExternalLink,
  FolderOpen,
  Link2,
  Loader2,
  RefreshCw,
  Share2,
  Sparkles,
  Square,
  SwitchCamera,
  Trash2,
  Unlink,
  Video,
  X,
} from 'lucide-react';
import type {
  AuthSession,
  LiveObservationCaption,
  Match,
  MatchAIAnalysis,
  Team,
  VideoAnalysisRecord,
} from '../types';
import {
  clearInMemoryDriveSession,
  deleteDriveFile,
  getInMemoryDriveProfile,
  getInMemoryDriveToken,
  setDriveFilePublicSharing,
  signInForDriveAccess,
  subscribeDriveAuthChange,
  uploadAnalysisVideoToDrive,
  type DriveAuthProfile,
} from '../services/googleDrive';
import { CLOUD_ADMIN_TOKEN, safeReadJson } from '../utils/api';
import { GoogleDriveButton } from './GoogleDriveButton';

interface LiveCameraObservationProps {
  selectedMatch: Match | undefined;
  focusTeam: Team | undefined;
  tacticalPrompt: string;
  session: AuthSession | null;
  token: string | null;
  liveCaptions: LiveObservationCaption[];
  onAddLiveCaption: (caption: LiveObservationCaption) => void;
  onClearLiveCaptions: () => void;
  onAnalysisGenerated: (params: {
    blob: Blob | null;
    durationSec: number;
    captions: LiveObservationCaption[];
  }) => Promise<{ analysis?: MatchAIAnalysis; error?: string }>;
  onVideoArchived: (record: VideoAnalysisRecord) => Promise<void>;
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = String(Math.floor(s / 60)).padStart(2, '0');
  const rem = String(s % 60).padStart(2, '0');
  return `${m}:${rem}`;
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '-';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const LiveCameraObservationBox: React.FC<LiveCameraObservationProps> = ({
  selectedMatch,
  focusTeam,
  tacticalPrompt,
  session,
  token,
  liveCaptions,
  onAddLiveCaption,
  onClearLiveCaptions,
  onAnalysisGenerated,
  onVideoArchived,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const elapsedRef = useRef<number>(0);
  const isObservingRef = useRef<boolean>(false);

  const [cameraActive, setCameraActive] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [autoObserve, setAutoObserve] = useState(true);
  const [autoSaveDrive, setAutoSaveDrive] = useState(true);
  const [shareOnSave, setShareOnSave] = useState(false);
  const [observingFrame, setObservingFrame] = useState(false);
  const [savingWorkflow, setSavingWorkflow] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedPreviewUrl, setRecordedPreviewUrl] = useState<string | null>(null);
  const [recordedDuration, setRecordedDuration] = useState<number>(0);
  const [pendingArchiveRecord, setPendingArchiveRecord] = useState<{
    title: string;
    summary: string;
    tacticalFindings: string[];
    recommendedFocus: string;
    captions: LiveObservationCaption[];
  } | null>(null);

  const [driveToken, setDriveToken] = useState<string | null>(() => getInMemoryDriveToken());
  const [driveProfile, setDriveProfile] = useState<DriveAuthProfile | null>(() =>
    getInMemoryDriveProfile()
  );
  const [driveAuthLoading, setDriveAuthLoading] = useState(false);

  useEffect(() => {
    return subscribeDriveAuthChange(() => {
      setDriveToken(getInMemoryDriveToken());
      setDriveProfile(getInMemoryDriveProfile());
    });
  }, []);

  useEffect(() => {
    elapsedRef.current = elapsedSec;
  }, [elapsedSec]);

  useEffect(() => {
    return () => {
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        try {
          recorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (recordedPreviewUrl) {
        URL.revokeObjectURL(recordedPreviewUrl);
      }
    };
  }, [recordedPreviewUrl]);

  const stopCameraTracks = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  const startCamera = useCallback(
    async (mode: 'environment' | 'user' = facingMode) => {
      setCameraError(null);
      setStatusMessage(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('Peramban atau perangkat ini tidak mendukung akses kamera live.');
        return;
      }
      stopCameraTracks();
      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: mode }, width: { ideal: 1280 }, height: { ideal: 720 } },
            audio: true,
          });
        } catch {
          // Fallback without audio if microphone is unavailable or denied
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: mode }, width: { ideal: 1280 }, height: { ideal: 720 } },
            audio: false,
          });
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setCameraActive(true);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal mengakses kamera.';
        setCameraError(`Izin kamera ditolak atau tidak tersedia: ${msg}`);
      }
    },
    [facingMode, stopCameraTracks]
  );

  const handleFlipCamera = async () => {
    const nextMode = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(nextMode);
    if (cameraActive && !isRecording) {
      await startCamera(nextMode);
    }
  };

  const captureAndObserveFrame = useCallback(async () => {
    if (!cameraActive || !videoRef.current || isObservingRef.current) return;
    const videoEl = videoRef.current;
    if (videoEl.videoWidth === 0 || videoEl.videoHeight === 0) return;

    isObservingRef.current = true;
    setObservingFrame(true);
    try {
      const targetWidth = Math.min(840, videoEl.videoWidth);
      const targetHeight = Math.round((videoEl.videoHeight / videoEl.videoWidth) * targetWidth);
      const canvas = document.createElement('canvas');
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(videoEl, 0, 0, targetWidth, targetHeight);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
      const commaIdx = dataUrl.indexOf(',');
      const frameBase64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token && token !== CLOUD_ADMIN_TOKEN) {
        headers.Authorization = `Bearer ${token}`;
      }

      const res = await fetch('/api/ai/observe-live-frame', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          frameBase64,
          mimeType: 'image/jpeg',
          matchId: selectedMatch?.id,
          focusTeamId: focusTeam?.id,
          tacticalPrompt,
          elapsedSec: elapsedRef.current,
          recentCaptions: liveCaptions.slice(-4),
        }),
      });
      const data = await safeReadJson<{ caption?: LiveObservationCaption; error?: string }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Gagal mengamati frame live.');
      }
      if (data.caption) {
        onAddLiveCaption(data.caption);
        setCameraError(null);
      }
    } catch (err) {
      setCameraError(err instanceof Error ? err.message : 'Gagal menganalisis frame kamera.');
    } finally {
      isObservingRef.current = false;
      setObservingFrame(false);
    }
  }, [
    cameraActive,
    focusTeam?.id,
    liveCaptions,
    onAddLiveCaption,
    selectedMatch?.id,
    tacticalPrompt,
    token,
  ]);

  // Timer while recording
  useEffect(() => {
    if (!isRecording) return;
    const timer = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isRecording]);

  // Auto live frame observation interval while camera is active & autoObserve is enabled
  useEffect(() => {
    if (!cameraActive || !autoObserve) return;
    // Observe initial frame immediately after stream stabilizes
    const initialTimeout = window.setTimeout(() => {
      void captureAndObserveFrame();
    }, 900);
    const interval = window.setInterval(() => {
      void captureAndObserveFrame();
    }, 5500);
    return () => {
      window.clearTimeout(initialTimeout);
      window.clearInterval(interval);
    };
  }, [cameraActive, autoObserve, captureAndObserveFrame]);

  const uploadBlobAndSaveArchive = useCallback(
    async (
      blob: Blob,
      durationSec: number,
      meta: {
        title: string;
        summary: string;
        tacticalFindings: string[];
        recommendedFocus: string;
        captions: LiveObservationCaption[];
      }
    ) => {
      const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
      const safeMatchSlug = (selectedMatch?.roundLabel || 'CFL-Live')
        .replace(/[^a-zA-Z0-9_-]+/g, '_')
        .slice(0, 32);
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const fileName = `CFL_AI_${safeMatchSlug}_${stamp}.${ext}`;

      const driveRes = await uploadAnalysisVideoToDrive({
        blob,
        fileName,
        description: `${meta.title}\n\nRingkasan AI:\n${meta.summary}\n\nKeterangan Live:\n${meta.captions
          .map((c) => `[${c.timestampLabel}] ${c.headline}: ${c.detailCaption}`)
          .join('\n')}`,
        sharePublicly: shareOnSave,
      });

      const archivePayload: VideoAnalysisRecord = {
        id: `va-${Date.now()}`,
        matchId: selectedMatch?.id ?? '',
        focusTeamId: focusTeam?.id,
        title: meta.title,
        sourceMode: 'live_camera',
        recordedDurationSec: durationSec,
        createdAt: new Date().toISOString(),
        createdByRole: session?.role ?? 'admin',
        createdByLabel: session?.label ?? 'Analis CFL',
        summary: meta.summary,
        tacticalFindings: meta.tacticalFindings,
        recommendedFocus: meta.recommendedFocus,
        liveCaptions: meta.captions,
        driveFileId: driveRes.fileId,
        driveFileName: driveRes.fileName,
        driveMimeType: driveRes.mimeType,
        driveSizeBytes: driveRes.sizeBytes,
        driveWebViewLink: driveRes.webViewLink,
        driveWebContentLink: driveRes.webContentLink,
        driveAccountType: driveRes.accountType,
        driveAccountName: driveRes.accountName,
        isShared: shareOnSave,
        isPublic: shareOnSave,
      };

      await onVideoArchived(archivePayload);
      setPendingArchiveRecord(null);
      setStatusMessage(
        `Video analisis berhasil disimpan ke ${driveRes.accountName} (${driveRes.fileName}).`
      );
    },
    [focusTeam?.id, onVideoArchived, selectedMatch?.id, selectedMatch?.roundLabel, session?.label, session?.role, shareOnSave]
  );

  const finalizeRecording = useCallback(
    async (blob: Blob, durationSec: number) => {
      setSavingWorkflow(true);
      setCameraError(null);
      setStatusMessage('Menyusun laporan analisis AI & menyiapkan penyimpanan video...');
      try {
        const captionsSnapshot = [...liveCaptions];
        const aiRes = await onAnalysisGenerated({
          blob,
          durationSec,
          captions: captionsSnapshot,
        });

        const title = `Pengamatan Live AI · ${selectedMatch?.roundLabel || 'Laga CFL'} (${formatDuration(
          durationSec
        )})`;
        const summary =
          aiRes.analysis?.summary ||
          (captionsSnapshot.length > 0
            ? captionsSnapshot.map((c) => `[${c.timestampLabel}] ${c.detailCaption}`).join(' ')
            : 'Rekaman pengamatan kamera live laga futsal.');
        const tacticalFindings = aiRes.analysis?.tacticalFindings ?? [];
        const recommendedFocus =
          aiRes.analysis?.recommendedFocus || 'Evaluasi Transisi & Posisi Pemain';

        const meta = {
          title,
          summary,
          tacticalFindings,
          recommendedFocus,
          captions: captionsSnapshot,
        };
        setPendingArchiveRecord(meta);

        if (autoSaveDrive && getInMemoryDriveToken()) {
          setStatusMessage('Mengunggah video rekaman ke Google Drive...');
          await uploadBlobAndSaveArchive(blob, durationSec, meta);
        } else {
          setStatusMessage(
            autoSaveDrive
              ? 'Rekaman selesai! Hubungkan akun Google Drive di bawah untuk mengunggah video ke Drive.'
              : 'Rekaman selesai & analisis AI diperbarui. Anda dapat mengunggah video ke Google Drive kapan saja.'
          );
        }
      } catch (err) {
        setCameraError(err instanceof Error ? err.message : 'Gagal menyelesaikan penyimpanan video.');
      } finally {
        setSavingWorkflow(false);
      }
    },
    [autoSaveDrive, liveCaptions, onAnalysisGenerated, selectedMatch?.roundLabel, uploadBlobAndSaveArchive]
  );

  const handleStartRecording = async () => {
    if (!cameraActive || !streamRef.current) {
      await startCamera(facingMode);
    }
    if (!streamRef.current) return;

    if (recordedPreviewUrl) {
      URL.revokeObjectURL(recordedPreviewUrl);
      setRecordedPreviewUrl(null);
    }
    setRecordedBlob(null);
    setPendingArchiveRecord(null);
    onClearLiveCaptions();
    setElapsedSec(0);
    elapsedRef.current = 0;
    chunksRef.current = [];

    const candidateTypes = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
      'video/mp4',
    ];
    const supportedType = candidateTypes.find(
      (mime) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(mime)
    );

    try {
      const recorder = supportedType
        ? new MediaRecorder(streamRef.current, { mimeType: supportedType, videoBitsPerSecond: 1_200_000 })
        : new MediaRecorder(streamRef.current);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const finalDuration = Math.max(1, elapsedRef.current);
        const mimeType = recorder.mimeType || supportedType || 'video/webm';
        const blob = new Blob(chunksRef.current, { type: mimeType });
        setRecordedBlob(blob);
        setRecordedDuration(finalDuration);
        setRecordedPreviewUrl(URL.createObjectURL(blob));
        setIsRecording(false);
        void finalizeRecording(blob, finalDuration);
      };

      recorderRef.current = recorder;
      recorder.start(1000);
      setIsRecording(true);
      setStatusMessage('Merekam & mengamati laga secara live...');
    } catch (err) {
      setCameraError(
        err instanceof Error ? err.message : 'Gagal memulai perekaman video pada peramban ini.'
      );
    }
  };

  const handleStopRecording = () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    } else {
      setIsRecording(false);
    }
  };

  const handleConnectDrive = async (linkAlternativeAccount: boolean) => {
    setDriveAuthLoading(true);
    setCameraError(null);
    try {
      const res = await signInForDriveAccess({ linkAlternativeAccount });
      setStatusMessage(
        `Terhubung ke Google Drive (${res.profile.email}) untuk penyimpanan otomatis video analisis.`
      );
    } catch (err) {
      setCameraError(
        err instanceof Error ? err.message : 'Gagal menghubungkan akun Google Drive.'
      );
    } finally {
      setDriveAuthLoading(false);
    }
  };

  const handleUploadPendingToDrive = async () => {
    if (!recordedBlob) return;
    setSavingWorkflow(true);
    setCameraError(null);
    try {
      const meta = pendingArchiveRecord ?? {
        title: `Pengamatan Live AI · ${selectedMatch?.roundLabel || 'Laga CFL'} (${formatDuration(
          recordedDuration
        )})`,
        summary:
          liveCaptions.length > 0
            ? liveCaptions.map((c) => `[${c.timestampLabel}] ${c.detailCaption}`).join(' ')
            : 'Rekaman video pengamatan kamera live laga futsal.',
        tacticalFindings: [],
        recommendedFocus: 'Evaluasi Taktik Laga Live',
        captions: liveCaptions,
      };
      await uploadBlobAndSaveArchive(recordedBlob, recordedDuration, meta);
    } catch (err) {
      setCameraError(err instanceof Error ? err.message : 'Gagal mengunggah video ke Google Drive.');
    } finally {
      setSavingWorkflow(false);
    }
  };

  const latestCaption = liveCaptions[liveCaptions.length - 1];

  return (
    <div className="space-y-3">
      {/* Live Camera Viewport + Immediate Detail Overlay */}
      <div className="relative rounded-xl overflow-hidden bg-slate-950 border border-slate-800 aspect-[4/3] sm:aspect-video">
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className={`w-full h-full object-cover ${cameraActive ? 'block' : 'hidden'}`}
        />

        {!cameraActive && (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center text-slate-300 space-y-2.5">
            <div className="w-11 h-11 rounded-full bg-slate-900 border border-slate-700 flex items-center justify-center">
              <Camera className="w-5 h-5 text-emerald-400" />
            </div>
            <div className="space-y-1 max-w-xs">
              <p className="text-xs sm:text-sm font-semibold text-white">Kamera Live Pengamatan AI</p>
              <p className="text-[11px] text-slate-400 leading-snug">
                Nyalakan kamera untuk analisis pertandingan real-time dengan detail keterangan otomatis & simpan rekaman ke Google Drive.
              </p>
            </div>
            <button
              type="button"
              onClick={() => startCamera(facingMode)}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5" />
              Aktifkan Kamera Live
            </button>
          </div>
        )}

        {/* Top Bar Status Overlay */}
        {cameraActive && (
          <div className="absolute top-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2 pointer-events-none">
            <div className="flex items-center gap-1.5 pointer-events-auto">
              <span
                className={`px-2 py-1 rounded-md text-[10px] font-bold font-mono tracking-wide uppercase inline-flex items-center gap-1 ${
                  isRecording
                    ? 'bg-red-600 text-white'
                    : 'bg-slate-900/80 text-emerald-300 border border-emerald-500/40'
                }`}
              >
                {isRecording ? `REC ${formatDuration(elapsedSec)}` : 'KAMERA LIVE'}
              </span>
              {observingFrame && (
                <span className="px-2 py-1 rounded-md bg-indigo-600/90 text-white text-[10px] font-semibold inline-flex items-center gap-1">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Mengamati...
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 pointer-events-auto">
              <button
                type="button"
                disabled={isRecording}
                onClick={handleFlipCamera}
                title="Ganti Kamera Depan/Belakang"
                className="p-1.5 rounded-lg bg-slate-900/80 hover:bg-slate-800 text-white border border-white/15 disabled:opacity-40 cursor-pointer"
              >
                <SwitchCamera className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={isRecording}
                onClick={stopCameraTracks}
                title="Matikan Kamera"
                className="p-1.5 rounded-lg bg-slate-900/80 hover:bg-red-700 text-white border border-white/15 disabled:opacity-40 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Live AI Caption Overlay directly on camera feed */}
        {cameraActive && latestCaption && (
          <div className="absolute bottom-2.5 left-2.5 right-2.5 rounded-lg bg-slate-950/85 backdrop-blur-sm border border-white/15 p-2.5 text-white space-y-1">
            <div className="flex items-center justify-between gap-2 text-[10px]">
              <span className="font-semibold text-emerald-300 truncate">
                {latestCaption.detectedEvent} · {latestCaption.headline}
              </span>
              <span className="font-mono text-slate-300 shrink-0">{latestCaption.timestampLabel}</span>
            </div>
            <p className="text-[11px] leading-snug text-slate-100">{latestCaption.detailCaption}</p>
            <p className="text-[10px] text-amber-300 leading-snug">
              Saran Taktik: {latestCaption.tacticalObservation}
            </p>
          </div>
        )}
      </div>

      {/* Camera Action Controls */}
      <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
        {!cameraActive ? (
          <button
            type="button"
            onClick={() => startCamera(facingMode)}
            className="col-span-2 sm:flex-1 py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Camera className="w-3.5 h-3.5" />
            Buka Kamera Live
          </button>
        ) : !isRecording ? (
          <button
            type="button"
            onClick={handleStartRecording}
            disabled={savingWorkflow}
            className="flex-1 py-2 px-3 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Video className="w-3.5 h-3.5" />
            Rekam & Simpan AI
          </button>
        ) : (
          <button
            type="button"
            onClick={handleStopRecording}
            className="flex-1 py-2 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
            Hentikan & Simpan ({formatDuration(elapsedSec)})
          </button>
        )}

        {cameraActive && (
          <button
            type="button"
            onClick={() => captureAndObserveFrame()}
            disabled={observingFrame || savingWorkflow}
            className="py-2 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{observingFrame ? 'Menganalisis...' : 'Amati Sekarang'}</span>
          </button>
        )}
      </div>

      {/* Live Observation & Auto-Save Options */}
      <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 sm:p-3 space-y-2 text-[11px] sm:text-xs">
        <label className="flex items-center justify-between gap-2 cursor-pointer">
          <span className="text-slate-700 font-medium">
            Detail Keterangan Otomatis Live (tiap 5 dtk)
          </span>
          <input
            type="checkbox"
            checked={autoObserve}
            onChange={(e) => setAutoObserve(e.target.checked)}
            className="w-4 h-4 accent-indigo-600 cursor-pointer"
          />
        </label>
        <label className="flex items-center justify-between gap-2 cursor-pointer">
          <span className="text-slate-700 font-medium">
            Simpan Otomatis ke Google Drive saat Selesai Rekam
          </span>
          <input
            type="checkbox"
            checked={autoSaveDrive}
            onChange={(e) => setAutoSaveDrive(e.target.checked)}
            className="w-4 h-4 accent-emerald-600 cursor-pointer"
          />
        </label>
        {session?.role === 'admin' && (
          <label className="flex items-center justify-between gap-2 cursor-pointer">
            <span className="text-slate-700 font-medium">
              Langsung Aktifkan Link Share Publik Google Drive
            </span>
            <input
              type="checkbox"
              checked={shareOnSave}
              onChange={(e) => setShareOnSave(e.target.checked)}
              className="w-4 h-4 accent-emerald-600 cursor-pointer"
            />
          </label>
        )}
      </div>

      {/* Google Drive Account Connection Box */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <FolderOpen className="w-4 h-4 text-emerald-700 shrink-0" />
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-900">Penyimpanan Google Drive</p>
              <p className="text-[11px] text-slate-500 truncate">
                {driveToken && driveProfile
                  ? `${driveProfile.accountType === 'admin' ? 'Drive Admin' : 'Drive Tertaut'}: ${driveProfile.email}`
                  : 'Belum terhubung — video perlu akun Google Drive'}
              </p>
            </div>
          </div>
          {driveToken && (
            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
              Terhubung
            </span>
          )}
        </div>

        {!driveToken || !driveProfile ? (
          <div className="flex flex-col sm:flex-row gap-2">
            <GoogleDriveButton
              label={driveAuthLoading ? 'Menghubungkan...' : 'Sign in with Google'}
              disabled={driveAuthLoading}
              onClick={() => handleConnectDrive(false)}
              className="flex-1"
            />
            <button
              type="button"
              disabled={driveAuthLoading}
              onClick={() => handleConnectDrive(true)}
              className="px-3 py-2 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Link2 className="w-3.5 h-3.5" />
              Tautkan Akun Lain
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={driveAuthLoading}
              onClick={() => handleConnectDrive(true)}
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-800 text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              Tautkan Akun Drive Lain
            </button>
            <button
              type="button"
              onClick={() => clearInMemoryDriveSession()}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-600 hover:text-red-600 hover:border-red-200 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
            >
              <Unlink className="w-3 h-3" />
              Putuskan
            </button>
          </div>
        )}
      </div>

      {/* Recorded Video Preview & Manual Upload / Download Fallback */}
      {recordedPreviewUrl && recordedBlob && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-bold text-slate-900">
              Hasil Rekaman Live ({formatDuration(recordedDuration)} · {formatBytes(recordedBlob.size)})
            </span>
            <a
              href={recordedPreviewUrl}
              download={`CFL-Live-${Date.now()}.${recordedBlob.type.includes('mp4') ? 'mp4' : 'webm'}`}
              className="text-indigo-700 hover:underline font-semibold inline-flex items-center gap-1"
            >
              <Download className="w-3.5 h-3.5" />
              Unduh Lokal
            </a>
          </div>
          <video
            src={recordedPreviewUrl}
            controls
            playsInline
            className="w-full rounded-lg bg-black max-h-48"
          />
          {pendingArchiveRecord && (
            <button
              type="button"
              disabled={savingWorkflow}
              onClick={() =>
                driveToken ? handleUploadPendingToDrive() : handleConnectDrive(false)
              }
              className="w-full py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {savingWorkflow ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CloudUpload className="w-3.5 h-3.5" />
              )}
              <span>
                {driveToken
                  ? 'Unggah & Simpan ke Google Drive'
                  : 'Hubungkan Google Drive untuk Menyimpan Video'}
              </span>
            </button>
          )}
        </div>
      )}

      {/* Live Observation Chronological Feed */}
      {liveCaptions.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold text-slate-900">
              Detail Keterangan Langsung ({liveCaptions.length})
            </h3>
            <button
              type="button"
              onClick={onClearLiveCaptions}
              className="text-[11px] text-slate-500 hover:text-red-600 cursor-pointer"
            >
              Bersihkan Log
            </button>
          </div>
          <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
            {[...liveCaptions].reverse().map((cap) => (
              <div
                key={cap.id}
                className={`rounded-lg border p-2 text-[11px] space-y-0.5 ${
                  cap.urgency === 'highlight'
                    ? 'border-emerald-200 bg-emerald-50/50'
                    : cap.urgency === 'warning'
                    ? 'border-amber-200 bg-amber-50/50'
                    : 'border-slate-200 bg-slate-50/50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-900 truncate">
                    {cap.detectedEvent} · {cap.headline}
                  </span>
                  <span className="font-mono text-[10px] text-slate-500 shrink-0">
                    {cap.timestampLabel}
                  </span>
                </div>
                <p className="text-slate-700 leading-snug">{cap.detailCaption}</p>
                <p className="text-[10px] text-indigo-700 font-medium">
                  Catatan Taktik: {cap.tacticalObservation}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      {statusMessage && (
        <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 break-words">
          {statusMessage}
        </div>
      )}
      {cameraError && (
        <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 break-words">
          {cameraError}
        </div>
      )}
    </div>
  );
};

interface DriveVideoArchiveSectionProps {
  records: VideoAnalysisRecord[];
  matches: Match[];
  teams: Team[];
  selectedMatchId: string;
  session: AuthSession | null;
  token: string | null;
  onRefreshState: () => void;
  onCloudUpdateRecord?: (updated: VideoAnalysisRecord) => Promise<void>;
  onCloudDeleteRecord?: (recordId: string) => Promise<void>;
}

export const DriveVideoArchiveSection: React.FC<DriveVideoArchiveSectionProps> = ({
  records,
  matches,
  teams,
  selectedMatchId,
  session,
  token,
  onRefreshState,
  onCloudUpdateRecord,
  onCloudDeleteRecord,
}) => {
  const [filterScope, setFilterScope] = useState<'all' | 'match'>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [driveToken, setDriveToken] = useState<string | null>(() => getInMemoryDriveToken());
  const [driveProfile, setDriveProfile] = useState<DriveAuthProfile | null>(() =>
    getInMemoryDriveProfile()
  );

  // Explicit confirmation modal state (Workspace Integration mandatory rule)
  const [confirmAction, setConfirmAction] = useState<
    | { kind: 'delete'; record: VideoAnalysisRecord }
    | { kind: 'share'; record: VideoAnalysisRecord; nextShared: boolean }
    | null
  >(null);

  useEffect(() => {
    return subscribeDriveAuthChange(() => {
      setDriveToken(getInMemoryDriveToken());
      setDriveProfile(getInMemoryDriveProfile());
    });
  }, []);

  const isAdmin = session?.role === 'admin';
  const matchMap = new Map(matches.map((m) => [m.id, m]));
  const teamMap = new Map(teams.map((t) => [t.id, t]));

  const visibleRecords =
    filterScope === 'match' && selectedMatchId
      ? records.filter((r) => r.matchId === selectedMatchId)
      : records;

  const handleCopyLink = async (record: VideoAnalysisRecord) => {
    if (!record.driveWebViewLink) return;
    try {
      await navigator.clipboard.writeText(record.driveWebViewLink);
      setCopiedId(record.id);
      window.setTimeout(() => setCopiedId(null), 2200);
    } catch {
      setActionError('Gagal menyalin tautan ke clipboard.');
    }
  };

  const executeConfirmedShare = async (record: VideoAnalysisRecord, nextShared: boolean) => {
    setBusyId(record.id);
    setActionError(null);
    try {
      let webViewLink = record.driveWebViewLink;
      let webContentLink = record.driveWebContentLink;

      if (record.driveFileId && getInMemoryDriveToken()) {
        const res = await setDriveFilePublicSharing(record.driveFileId, nextShared);
        webViewLink = res.webViewLink;
        webContentLink = res.webContentLink;
      } else if (record.driveFileId && !getInMemoryDriveToken()) {
        throw new Error(
          'Hubungkan Google Drive terlebih dahulu untuk mengubah izin share file di Google Drive.'
        );
      }

      if (token === CLOUD_ADMIN_TOKEN && onCloudUpdateRecord) {
        await onCloudUpdateRecord({
          ...record,
          isShared: nextShared,
          isPublic: nextShared,
          driveWebViewLink: webViewLink,
          driveWebContentLink: webContentLink,
          updatedAt: new Date().toISOString(),
        });
      } else {
        const res = await fetch(`/api/video-analyses/${encodeURIComponent(record.id)}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            isShared: nextShared,
            driveWebViewLink: webViewLink,
            driveWebContentLink: webContentLink,
          }),
        });
        const data = await safeReadJson<{ error?: string }>(res);
        if (!res.ok) throw new Error(data.error || 'Gagal memperbarui status bagikan.');
        onRefreshState();
      }
      setConfirmAction(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Gagal mengubah status bagikan video.');
    } finally {
      setBusyId(null);
    }
  };

  const executeConfirmedDelete = async (
    record: VideoAnalysisRecord,
    alsoDeleteDriveFile: boolean
  ) => {
    setBusyId(record.id);
    setActionError(null);
    try {
      if (alsoDeleteDriveFile && record.driveFileId) {
        if (!getInMemoryDriveToken()) {
          throw new Error(
            'Hubungkan Google Drive terlebih dahulu untuk menghapus file dari Google Drive.'
          );
        }
        await deleteDriveFile(record.driveFileId);
      }

      if (token === CLOUD_ADMIN_TOKEN && onCloudDeleteRecord) {
        await onCloudDeleteRecord(record.id);
      } else {
        const res = await fetch(`/api/video-analyses/${encodeURIComponent(record.id)}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = await safeReadJson<{ error?: string }>(res);
        if (!res.ok) throw new Error(data.error || 'Gagal menghapus arsip video.');
        onRefreshState();
      }
      setConfirmAction(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Gagal menghapus video analisis.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 md:p-6 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div>
          <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">
            Arsip Video Analisis AI & Google Drive ({visibleRecords.length})
          </h2>
          <p className="text-[11px] sm:text-xs text-slate-500">
            Rekaman video analisis laga yang tersimpan di Google Drive Admin atau akun tertaut, dapat dibagikan & dikelola oleh Admin.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs w-full sm:w-auto">
          <button
            type="button"
            onClick={() => setFilterScope('all')}
            className={`flex-1 sm:flex-initial px-3 py-1.5 rounded-md font-semibold cursor-pointer ${
              filterScope === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Semua Video
          </button>
          <button
            type="button"
            onClick={() => setFilterScope('match')}
            className={`flex-1 sm:flex-initial px-3 py-1.5 rounded-md font-semibold cursor-pointer ${
              filterScope === 'match' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Laga Dipilih
          </button>
        </div>
      </div>

      {actionError && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 break-words">
          {actionError}
        </div>
      )}

      {visibleRecords.length === 0 ? (
        <div className="border border-dashed border-slate-200 rounded-xl p-6 text-center space-y-1.5 bg-slate-50/50">
          <FolderOpen className="w-7 h-7 text-slate-400 mx-auto" />
          <p className="text-xs sm:text-sm font-semibold text-slate-700">
            Belum ada video analisis yang tersimpan
          </p>
          <p className="text-[11px] sm:text-xs text-slate-500 max-w-md mx-auto">
            Rekam laga lewat Kamera Live AI atau unggah video pertandingan lalu simpan ke Google Drive agar muncul di arsip ini.
          </p>
        </div>
      ) : (
        <div className="grid md:grid-cols-2 gap-3 sm:gap-4">
          {visibleRecords.map((rec) => {
            const m = matchMap.get(rec.matchId);
            const hTeam = m ? teamMap.get(m.homeTeamId) : undefined;
            const aTeam = m ? teamMap.get(m.awayTeamId) : undefined;
            const isExpanded = expandedId === rec.id;
            const isBusy = busyId === rec.id;

            return (
              <div
                key={rec.id}
                className="border border-slate-200 rounded-xl p-3.5 space-y-2.5 bg-slate-50/40 flex flex-col justify-between"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold text-indigo-600 truncate">
                        {m
                          ? `${m.roundLabel} · ${hTeam?.shortName ?? ''} vs ${aTeam?.shortName ?? ''}`
                          : 'Analisis Video Pertandingan'}
                      </p>
                      <h3 className="font-display font-bold text-xs sm:text-sm text-slate-900 leading-snug">
                        {rec.title}
                      </h3>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold border shrink-0 ${
                        rec.isShared
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-slate-100 text-slate-600 border-slate-200'
                      }`}
                    >
                      {rec.isShared ? 'Dibagikan' : 'Privat'}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-slate-500">
                    <span>{new Date(rec.createdAt).toLocaleString('id-ID')}</span>
                    {rec.recordedDurationSec !== undefined && (
                      <span className="font-mono">{formatDuration(rec.recordedDurationSec)}</span>
                    )}
                    {rec.driveSizeBytes && (
                      <span className="font-mono">{formatBytes(rec.driveSizeBytes)}</span>
                    )}
                    {rec.driveAccountName && (
                      <span className="text-emerald-700 font-medium">{rec.driveAccountName}</span>
                    )}
                  </div>

                  <p className="text-xs text-slate-700 leading-relaxed line-clamp-3">
                    {rec.summary}
                  </p>

                  {rec.liveCaptions.length > 0 && (
                    <div>
                      <button
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : rec.id)}
                        className="text-[11px] font-semibold text-indigo-700 hover:underline cursor-pointer"
                      >
                        {isExpanded
                          ? 'Sembunyikan Detail Keterangan Live'
                          : `Lihat ${rec.liveCaptions.length} Detail Keterangan Live`}
                      </button>

                      {isExpanded && (
                        <div className="mt-2 space-y-1.5 max-h-44 overflow-y-auto pr-1">
                          {rec.liveCaptions.map((cap) => (
                            <div
                              key={cap.id}
                              className="rounded-lg bg-white border border-slate-200 p-2 text-[11px]"
                            >
                              <div className="flex items-center justify-between gap-2 font-semibold text-slate-900">
                                <span>{cap.headline}</span>
                                <span className="font-mono text-[10px] text-slate-500">
                                  {cap.timestampLabel}
                                </span>
                              </div>
                              <p className="text-slate-600 mt-0.5">{cap.detailCaption}</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="pt-2 border-t border-slate-200/80 flex flex-wrap items-center gap-1.5">
                  {rec.driveWebViewLink && (
                    <a
                      href={rec.driveWebViewLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold inline-flex items-center gap-1"
                    >
                      <ExternalLink className="w-3 h-3" />
                      Buka di Drive
                    </a>
                  )}

                  {rec.driveWebViewLink && (
                    <button
                      type="button"
                      onClick={() => handleCopyLink(rec)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      {copiedId === rec.id ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-600" />
                          Tersalin
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          Salin Link
                        </>
                      )}
                    </button>
                  )}

                  {isAdmin && rec.driveFileId && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        setConfirmAction({
                          kind: 'share',
                          record: rec,
                          nextShared: !rec.isShared,
                        })
                      }
                      className="px-2.5 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <Share2 className="w-3 h-3" />
                      {rec.isShared ? 'Batalkan Share' : 'Share Video'}
                    </button>
                  )}

                  {isAdmin && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => setConfirmAction({ kind: 'delete', record: rec })}
                      className="ml-auto px-2.5 py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="w-3 h-3" />
                      Hapus
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Explicit Confirmation Modal for Google Drive Mutations & Deletions */}
      {confirmAction && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">
                  {confirmAction.kind === 'delete'
                    ? 'Hapus Video Analisis & File Drive?'
                    : confirmAction.nextShared
                    ? 'Bagikan Video di Google Drive?'
                    : 'Nonaktifkan Link Publik Google Drive?'}
                </h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  {confirmAction.kind === 'delete'
                    ? `Anda akan menghapus "${confirmAction.record.title}" (${confirmAction.record.driveFileName || 'Arsip Lokal'}). Tindakan ini tidak dapat dibatalkan.`
                    : confirmAction.nextShared
                    ? `File "${confirmAction.record.driveFileName || confirmAction.record.title}" akan diatur agar siapa saja yang memiliki tautan di Google Drive dapat menontonnya.`
                    : `Akses tautan publik untuk "${confirmAction.record.driveFileName || confirmAction.record.title}" di Google Drive akan dicabut menjadi privat.`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {confirmAction.record.driveFileId && !driveToken && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-2">
                <p className="text-[11px] text-amber-900 leading-snug">
                  Akun Google Drive belum terhubung pada sesi ini. Hubungkan akun Google Drive terlebih dahulu untuk memperbarui file langsung di Drive ({driveProfile?.email || 'Admin / Akun Tertaut'}).
                </p>
                <div className="flex flex-wrap gap-2">
                  <GoogleDriveButton
                    label="Sign in with Google"
                    onClick={() => {
                      void signInForDriveAccess({ linkAlternativeAccount: false }).catch((err) =>
                        setActionError(
                          err instanceof Error ? err.message : 'Gagal menghubungkan Drive.'
                        )
                      );
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      void signInForDriveAccess({ linkAlternativeAccount: true }).catch((err) =>
                        setActionError(
                          err instanceof Error ? err.message : 'Gagal menautkan Drive lain.'
                        )
                      );
                    }}
                    className="px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-amber-900 text-[11px] font-semibold cursor-pointer"
                  >
                    Pilih Akun Drive Lain
                  </button>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={busyId === confirmAction.record.id}
                onClick={() => setConfirmAction(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
              >
                Batal
              </button>

              {confirmAction.kind === 'delete' ? (
                <>
                  {confirmAction.record.driveFileId && !driveToken && (
                    <button
                      type="button"
                      disabled={busyId === confirmAction.record.id}
                      onClick={() => executeConfirmedDelete(confirmAction.record, false)}
                      className="px-3.5 py-2 rounded-lg border border-red-300 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold cursor-pointer"
                    >
                      Hapus dari Arsip Saja
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={
                      busyId === confirmAction.record.id ||
                      (Boolean(confirmAction.record.driveFileId) && !driveToken)
                    }
                    onClick={() =>
                      executeConfirmedDelete(
                        confirmAction.record,
                        Boolean(confirmAction.record.driveFileId)
                      )
                    }
                    className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {busyId === confirmAction.record.id && (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    )}
                    {confirmAction.record.driveFileId
                      ? 'Hapus Drive & Arsip'
                      : 'Ya, Hapus Video'}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={busyId === confirmAction.record.id || !driveToken}
                  onClick={() =>
                    executeConfirmedShare(confirmAction.record, confirmAction.nextShared)
                  }
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {busyId === confirmAction.record.id && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  )}
                  {confirmAction.nextShared ? 'Ya, Bagikan Video' : 'Ya, Jadikan Privat'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
