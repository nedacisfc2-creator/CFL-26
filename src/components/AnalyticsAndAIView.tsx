import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  BookmarkCheck,
  Camera,
  Check,
  ClipboardList,
  CloudUpload,
  ExternalLink,
  FileDown,
  Film,
  Loader2,
  Lock,
  Minus,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  Sliders,
  Upload,
  Video,
  Zap,
} from 'lucide-react';
import type {
  AuthSession,
  LiveObservationCaption,
  MatchAIAnalysis,
  MatchEvent,
  Player,
  PublicTournamentState,
  VideoAnalysisRecord,
} from '../types';
import { FutCard } from './FutCard';
import { TeamRadarChart, TeamTrendChart } from './PerformanceCharts';
import { TeamLogo } from './TeamLogo';
import {
  DriveVideoArchiveSection,
  GoogleDriveSyncCard,
  LiveCameraObservationBox,
} from './LiveCameraAndDrivePanel';
import {
  buildScenarioReportBlob,
  DRIVE_ENABLE_API_URL,
  getInMemoryDriveToken,
  isDriveApiDisabledMessage,
  signInForDriveAccess,
  subscribeDriveAuthChange,
  uploadAnalysisVideoToDrive,
} from '../services/googleDrive';
import {
  CLOUD_ADMIN_TOKEN,
  isApiUnavailableError,
  safeReadJson,
} from '../utils/api';
import { downloadTacticalAnalysisA4Pdf } from '../utils/tacticalAnalysisPdf';

interface AnalyticsAndAIViewProps {
  state: PublicTournamentState;
  session: AuthSession | null;
  token: string | null;
  cloudConnected?: boolean;
  onOpenLogin: () => void;
  onRefreshState: () => void;
  onCloudSaveState?: (nextState: PublicTournamentState) => Promise<void>;
}

const SAMPLE_CLIPS = [
  {
    id: 'clip-1',
    label: 'Klip 1 · Pressing Tinggi & Gol Transisi Cepat (Babak 1)',
    prompt: 'Analisis efektivitas high-pressing 1-2-1 saat lawan membangun serangan dari kiper, kecepatan transisi bertahan ke menyerang, dan penyelesaian akhir pivot.',
  },
  {
    id: 'clip-2',
    label: 'Klip 2 · Skema Bola Mati & Rotasi Flank (Babak 2)',
    prompt: 'Evaluasi pergerakan rotasi dua flank membuka ruang tembak di second post serta pengawalan zona saat menghadapi tendangan sudut lawan.',
  },
  {
    id: 'clip-3',
    label: 'Klip 3 · Situasi Power Play 5 Menit Terakhir',
    prompt: 'Tinjau risiko kehilangan bola saat skema power play, akurasi umpan diagonal, dan refleks penjaga gawang menutup sudut tembak.',
  },
];

export const AnalyticsAndAIView: React.FC<AnalyticsAndAIViewProps> = ({
  state,
  session,
  token,
  cloudConnected,
  onOpenLogin,
  onRefreshState,
  onCloudSaveState,
}) => {
  const [subTab, setSubTab] = useState<'ai_video' | 'pro_stats' | 'fut_editor'>('ai_video');
  const [aiSourceMode, setAiSourceMode] = useState<'live_camera' | 'upload' | 'preset'>('live_camera');
  const [selectedMatchId, setSelectedMatchId] = useState<string>(state.matches[0]?.id ?? '');
  const [aiMatchId, setAiMatchId] = useState<string>(state.matches[0]?.id ?? '__custom__');
  const [customMatchLabel, setCustomMatchLabel] = useState<string>('');
  const [focusTeamId, setFocusTeamId] = useState<string>(state.teams[0]?.id ?? '__manual__');
  const [customFocusTeamName, setCustomFocusTeamName] = useState<string>('');
  const [customAnalysisResult, setCustomAnalysisResult] = useState<MatchAIAnalysis | null>(null);
  const [selectedClipId, setSelectedClipId] = useState<string>(SAMPLE_CLIPS[0].id);
  const [tacticalPrompt, setTacticalPrompt] = useState<string>(SAMPLE_CLIPS[0].prompt);
  const [uploadedMedia, setUploadedMedia] = useState<{
    base64: string;
    mimeType: string;
    name: string;
    file: File;
  } | null>(null);
  const [liveCaptions, setLiveCaptions] = useState<LiveObservationCaption[]>([]);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiSuccessNote, setAiSuccessNote] = useState<string | null>(null);
  const [autoSyncDriveNonLive, setAutoSyncDriveNonLive] = useState(true);
  const [syncingDriveUpload, setSyncingDriveUpload] = useState(false);
  const [driveConnected, setDriveConnected] = useState(() => Boolean(getInMemoryDriveToken()));
  const [pendingDriveSync, setPendingDriveSync] = useState<{
    blob: Blob;
    fileName: string;
    description: string;
    title: string;
    sourceMode: 'live_camera' | 'upload' | 'preset';
    matchId: string;
    customMatchLabel?: string;
    focusTeamId?: string;
    focusTeamName: string;
    liveCaptions?: LiveObservationCaption[];
    analysis: MatchAIAnalysis;
  } | null>(null);

  const aiSectionTopRef = useRef<HTMLDivElement | null>(null);
  const [loadedArchivePreview, setLoadedArchivePreview] = useState<{
    matchId: string;
    analysis: MatchAIAnalysis;
  } | null>(null);
  const [savingSummaryArchive, setSavingSummaryArchive] = useState(false);
  const [exportingSummaryPdf, setExportingSummaryPdf] = useState(false);
  const [savingSummaryDrive, setSavingSummaryDrive] = useState(false);
  const [savedSummaryKey, setSavedSummaryKey] = useState<string | null>(null);
  const [summarySaveFeedback, setSummarySaveFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    return subscribeDriveAuthChange(() => {
      setDriveConnected(Boolean(getInMemoryDriveToken()));
    });
  }, []);

  // Pro stats inputs
  const [eventPlayerId, setEventPlayerId] = useState<string>('');
  const [eventTeamId, setEventTeamId] = useState<string>('');
  const [eventType, setEventType] = useState<MatchEvent['type']>('goal');
  const [eventMinute, setEventMinute] = useState<number>(15);
  const [eventNote, setEventNote] = useState<string>('');
  const [eventPlayerSearch, setEventPlayerSearch] = useState<string>('');
  const [rapidLogMode, setRapidLogMode] = useState<boolean>(false);
  const [statsSaving, setStatsSaving] = useState(false);
  const [statsFeedback, setStatsFeedback] = useState<string | null>(null);

  // FUT editor
  const [futPlayerId, setFutPlayerId] = useState<string>(state.players[0]?.id ?? '');
  const [futAttrs, setFutAttrs] = useState<Player['fut']['attributes']>(
    state.players[0]?.fut.attributes ?? { pac: 80, sho: 80, pas: 80, dri: 80, def: 75, phy: 78 }
  );
  const [futTier, setFutTier] = useState<Player['fut']['cardTier']>(state.players[0]?.fut.cardTier ?? 'gold');

  const canEditStats = session?.role === 'admin' || session?.role === 'stats';

  const teamMap = useMemo(() => new Map(state.teams.map((t) => [t.id, t])), [state.teams]);
  const playerMap = useMemo(() => new Map(state.players.map((p) => [p.id, p])), [state.players]);

  const selectedMatch = useMemo(
    () => state.matches.find((m) => m.id === selectedMatchId) || state.matches[0],
    [state.matches, selectedMatchId]
  );

  const isCustomAiMatch = aiMatchId === '__custom__' || state.matches.length === 0;
  const aiSelectedMatch = useMemo(
    () => (isCustomAiMatch ? undefined : state.matches.find((m) => m.id === aiMatchId) || state.matches[0]),
    [isCustomAiMatch, state.matches, aiMatchId]
  );

  const isManualFocusTeam = focusTeamId === '__manual__' || state.teams.length === 0;
  const focusTeam = useMemo(
    () => (isManualFocusTeam ? undefined : state.teams.find((t) => t.id === focusTeamId) || state.teams[0]),
    [isManualFocusTeam, state.teams, focusTeamId]
  );

  const resolvedAiMatchId = aiSelectedMatch ? aiSelectedMatch.id : 'custom';
  const resolvedAiMatchLabel = aiSelectedMatch
    ? `${aiSelectedMatch.roundLabel} — ${teamMap.get(aiSelectedMatch.homeTeamId)?.shortName ?? ''} vs ${
        teamMap.get(aiSelectedMatch.awayTeamId)?.shortName ?? ''
      }`
    : customMatchLabel.trim() || 'Pertandingan Custom (Uji Coba)';
  const resolvedFocusTeamName = focusTeam
    ? `${focusTeam.name} (${focusTeam.formation})`
    : customFocusTeamName.trim() || 'Tim Fokus Manual';

  const homeTeam = selectedMatch ? teamMap.get(selectedMatch.homeTeamId) : undefined;
  const awayTeam = selectedMatch ? teamMap.get(selectedMatch.awayTeamId) : undefined;

  const { homeRoster, awayRoster, homePlayers, awayPlayers } = useMemo(() => {
    if (!selectedMatch) {
      return {
        homeRoster: [] as Player[],
        awayRoster: [] as Player[],
        homePlayers: [] as Player[],
        awayPlayers: [] as Player[],
      };
    }
    const homeStarters = new Set(selectedMatch.homeLineup?.starters ?? []);
    const awayStarters = new Set(selectedMatch.awayLineup?.starters ?? []);
    const q = eventPlayerSearch.trim().toLowerCase();

    const sortRoster = (teamId: string, starterSet: Set<string>) =>
      state.players
        .filter((p) => p.teamId === teamId)
        .sort((a, b) => {
          const aStarter = starterSet.has(a.id) ? 0 : 1;
          const bStarter = starterSet.has(b.id) ? 0 : 1;
          if (aStarter !== bStarter) return aStarter - bStarter;
          return a.jerseyNumber - b.jerseyNumber;
        });

    const filterRoster = (roster: Player[]) => {
      if (!q) return roster;
      return roster.filter(
        (p) =>
          p.fullName.toLowerCase().includes(q) ||
          String(p.jerseyNumber).includes(q) ||
          p.position.toLowerCase().includes(q)
      );
    };

    const hRoster = sortRoster(selectedMatch.homeTeamId, homeStarters);
    const aRoster = sortRoster(selectedMatch.awayTeamId, awayStarters);

    return {
      homeRoster: hRoster,
      awayRoster: aRoster,
      homePlayers: filterRoster(hRoster),
      awayPlayers: filterRoster(aRoster),
    };
  }, [selectedMatch, state.players, eventPlayerSearch]);

  const futSelectedPlayer = useMemo(
    () => state.players.find((p) => p.id === futPlayerId) || state.players[0],
    [state.players, futPlayerId]
  );

  const handleSelectFutPlayer = (id: string) => {
    setFutPlayerId(id);
    const p = playerMap.get(id);
    if (p) {
      setFutAttrs({ ...p.fut.attributes });
      setFutTier(p.fut.cardTier);
    }
  };

  const handleMediaFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 9 * 1024 * 1024) {
      setAiError('Ukuran file video/gambar maksimal 9 MB untuk analisis langsung.');
      return;
    }
    setAiError(null);
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      const base64 = commaIdx >= 0 ? result.slice(commaIdx + 1) : result;
      setUploadedMedia({ base64, mimeType: file.type || 'video/mp4', name: file.name, file });
    };
    reader.readAsDataURL(file);
  };

  const handleAddLiveCaption = useCallback((caption: LiveObservationCaption) => {
    setLiveCaptions((prev) => [...prev.slice(-49), caption]);
  }, []);

  const handleClearLiveCaptions = useCallback(() => {
    setLiveCaptions([]);
  }, []);

  const handleArchiveVideoRecord = useCallback(
    async (record: VideoAnalysisRecord) => {
      const canUseCloudFallback = Boolean(
        onCloudSaveState && (token === CLOUD_ADMIN_TOKEN || cloudConnected)
      );
      if (token === CLOUD_ADMIN_TOKEN && onCloudSaveState) {
        const nextList = [record, ...(state.videoAnalyses ?? [])];
        await onCloudSaveState({
          ...state,
          videoAnalyses: nextList,
        });
        return;
      }
      try {
        const res = await fetch('/api/video-analyses', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(record),
        });
        if ((res.status === 404 || res.status >= 502) && canUseCloudFallback && onCloudSaveState) {
          const nextList = [record, ...(state.videoAnalyses ?? [])];
          await onCloudSaveState({
            ...state,
            videoAnalyses: nextList,
          });
          return;
        }
        if (res.status === 404) {
          throw new Error(
            'File berhasil tersimpan di Google Drive Anda. Untuk menyinkronkan ke daftar arsip turnamen dari URL ini, masuk sebagai Admin Cloud atau buka melalui URL server utama.'
          );
        }
        const data = await safeReadJson<{ error?: string }>(res);
        if (!res.ok) {
          throw new Error(data.error || 'Gagal menyimpan arsip video analisis.');
        }
        onRefreshState();
      } catch (err) {
        if (isApiUnavailableError(err) && canUseCloudFallback && onCloudSaveState) {
          const nextList = [record, ...(state.videoAnalyses ?? [])];
          await onCloudSaveState({
            ...state,
            videoAnalyses: nextList,
          });
          return;
        }
        throw err;
      }
    },
    [cloudConnected, onCloudSaveState, onRefreshState, state, token]
  );

  const handleCloudUpdateVideoRecord = useCallback(
    async (updated: VideoAnalysisRecord) => {
      if (!onCloudSaveState) return;
      const nextList = (state.videoAnalyses ?? []).map((item) =>
        item.id === updated.id ? updated : item
      );
      await onCloudSaveState({
        ...state,
        videoAnalyses: nextList,
      });
    },
    [onCloudSaveState, state]
  );

  const handleCloudDeleteVideoRecord = useCallback(
    async (recordId: string) => {
      if (!onCloudSaveState) return;
      const nextList = (state.videoAnalyses ?? []).filter((item) => item.id !== recordId);
      await onCloudSaveState({
        ...state,
        videoAnalyses: nextList,
      });
    },
    [onCloudSaveState, state]
  );

  const handleGenerateAnalysisFromLive = useCallback(
    async (params: {
      blob: Blob | null;
      durationSec: number;
      captions: LiveObservationCaption[];
    }): Promise<{ analysis?: MatchAIAnalysis; error?: string }> => {
      setAiLoading(true);
      setAiError(null);
      try {
        const res = await fetch('/api/ai/analyze-match', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            matchId: resolvedAiMatchId,
            customMatchLabel: aiSelectedMatch ? undefined : resolvedAiMatchLabel,
            focusTeamId: focusTeam?.id,
            focusTeamName: resolvedFocusTeamName,
            tacticalPrompt,
            clipLabel: `Kamera Live AI · ${resolvedAiMatchLabel} (${params.durationSec} dtk)`,
            liveCaptions: params.captions,
          }),
        });
        const data = await safeReadJson<{ analysis?: MatchAIAnalysis; error?: string }>(res);
        if (!res.ok) {
          throw new Error(data.error || 'Gagal menyusun analisis AI rekaman live.');
        }
        if (data.analysis) {
          setLoadedArchivePreview(null);
          setSummarySaveFeedback(null);
          if (!aiSelectedMatch) {
            setCustomAnalysisResult(data.analysis);
          } else if (token === CLOUD_ADMIN_TOKEN && onCloudSaveState) {
            await onCloudSaveState({
              ...state,
              matches: state.matches.map((m) =>
                m.id === aiSelectedMatch.id ? { ...m, aiAnalysis: data.analysis } : m
              ),
            }).catch(() => {});
          }
        }
        onRefreshState();
        return { analysis: data.analysis };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal menganalisis rekaman live.';
        setAiError(msg);
        return { error: msg };
      } finally {
        setAiLoading(false);
      }
    },
    [
      aiSelectedMatch,
      focusTeam?.id,
      onCloudSaveState,
      onRefreshState,
      resolvedAiMatchId,
      resolvedAiMatchLabel,
      resolvedFocusTeamName,
      state,
      tacticalPrompt,
      token,
    ]
  );

  const executeDriveSyncAndArchive = useCallback(
    async (payload: {
      blob: Blob;
      fileName: string;
      description: string;
      title: string;
      sourceMode: 'live_camera' | 'upload' | 'preset';
      matchId: string;
      customMatchLabel?: string;
      focusTeamId?: string;
      focusTeamName: string;
      liveCaptions?: LiveObservationCaption[];
      analysis: MatchAIAnalysis;
    }) => {
      setSyncingDriveUpload(true);
      setAiError(null);
      try {
        const driveRes = await uploadAnalysisVideoToDrive({
          blob: payload.blob,
          fileName: payload.fileName,
          description: payload.description,
          sharePublicly: false,
        });
        if (token) {
          await handleArchiveVideoRecord({
            id: `va-${Date.now()}`,
            matchId: payload.matchId,
            customMatchLabel: payload.customMatchLabel,
            focusTeamId: payload.focusTeamId,
            focusTeamName: payload.focusTeamName,
            title: payload.title,
            sourceMode: payload.sourceMode,
            createdAt: new Date().toISOString(),
            createdByRole: session?.role ?? 'admin',
            createdByLabel: session?.label ?? 'Analis CFL',
            summary: payload.analysis.summary,
            tacticalFindings: payload.analysis.tacticalFindings ?? [],
            recommendedFocus: payload.analysis.recommendedFocus ?? 'Evaluasi Taktik',
            sourceLabel: payload.analysis.sourceLabel,
            keyEventsDetected: payload.analysis.keyEventsDetected,
            trainingProgram: payload.analysis.trainingProgram,
            playerAttributeSuggestions: payload.analysis.playerAttributeSuggestions,
            liveCaptions: payload.liveCaptions ?? [],
            driveFileId: driveRes.fileId,
            driveFileName: driveRes.fileName,
            driveMimeType: driveRes.mimeType,
            driveSizeBytes: driveRes.sizeBytes,
            driveWebViewLink: driveRes.webViewLink,
            driveWebContentLink: driveRes.webContentLink,
            driveAccountType: driveRes.accountType,
            driveAccountName: driveRes.accountName,
            isShared: false,
            isPublic: false,
          });
          setSavedSummaryKey(`${payload.matchId}::${payload.analysis.analyzedAt}`);
          setAiSuccessNote(
            `Analisis selesai & tersimpan ke ${driveRes.accountName} (${driveRes.fileName}).`
          );
        } else {
          setAiSuccessNote(
            `Tersimpan ke Google Drive Anda (${driveRes.fileName}). Masuk sebagai Admin/Tim untuk menyinkronkannya ke arsip turnamen.`
          );
        }
        setPendingDriveSync(null);
      } catch (driveErr) {
        setPendingDriveSync(payload);
        setAiError(
          driveErr instanceof Error
            ? `Analisis selesai, namun unggah ke Google Drive gagal: ${driveErr.message}`
            : 'Analisis selesai, namun unggah ke Google Drive gagal.'
        );
      } finally {
        setSyncingDriveUpload(false);
      }
    },
    [handleArchiveVideoRecord, session?.label, session?.role, token]
  );

  const handleSyncPendingDrive = async () => {
    if (!pendingDriveSync) return;
    if (!getInMemoryDriveToken()) {
      setSyncingDriveUpload(true);
      setAiError(null);
      try {
        await signInForDriveAccess({ linkAlternativeAccount: false });
      } catch (err) {
        setSyncingDriveUpload(false);
        setAiError(
          err instanceof Error ? err.message : 'Gagal menghubungkan akun Google Drive.'
        );
        return;
      }
    }
    await executeDriveSyncAndArchive(pendingDriveSync);
  };

  const handleRunAiAnalysis = async () => {
    setAiLoading(true);
    setAiError(null);
    setAiSuccessNote(null);
    setPendingDriveSync(null);
    try {
      const clipObj = SAMPLE_CLIPS.find((c) => c.id === selectedClipId);
      const res = await fetch('/api/ai/analyze-match', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          matchId: resolvedAiMatchId,
          customMatchLabel: aiSelectedMatch ? undefined : resolvedAiMatchLabel,
          focusTeamId: focusTeam?.id,
          focusTeamName: resolvedFocusTeamName,
          tacticalPrompt,
          clipLabel:
            aiSourceMode === 'upload' && uploadedMedia
              ? `Video/Media: ${uploadedMedia.name}`
              : aiSourceMode === 'live_camera'
              ? `Kamera Live AI · ${resolvedAiMatchLabel}`
              : clipObj?.label,
          mediaBase64: aiSourceMode === 'upload' ? uploadedMedia?.base64 : undefined,
          mediaMimeType: aiSourceMode === 'upload' ? uploadedMedia?.mimeType : undefined,
          liveCaptions: aiSourceMode === 'live_camera' ? liveCaptions : undefined,
        }),
      });
      const data = await safeReadJson<{ analysis?: MatchAIAnalysis; error?: string }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Gagal memproses analisis AI.');
      }

      if (data.analysis) {
        setLoadedArchivePreview(null);
        setSummarySaveFeedback(null);
        if (!aiSelectedMatch) {
          setCustomAnalysisResult(data.analysis);
        } else if (token === CLOUD_ADMIN_TOKEN && onCloudSaveState) {
          await onCloudSaveState({
            ...state,
            matches: state.matches.map((m) =>
              m.id === aiSelectedMatch.id ? { ...m, aiAnalysis: data.analysis } : m
            ),
          }).catch(() => {});
        }
      }

      // Synchronize Google Drive across Unggah File and Skenario modes
      if (aiSourceMode === 'upload' && uploadedMedia && data.analysis) {
        const uploadPayload = {
          blob: uploadedMedia.file,
          fileName: `CFL_AI_${uploadedMedia.name}`,
          description: `${resolvedAiMatchLabel}\nTim Fokus: ${resolvedFocusTeamName}\n\n${data.analysis.summary}`,
          title: `Upload Analisis · ${uploadedMedia.name}`,
          sourceMode: 'upload' as const,
          matchId: resolvedAiMatchId,
          customMatchLabel: aiSelectedMatch ? undefined : resolvedAiMatchLabel,
          focusTeamId: focusTeam?.id,
          focusTeamName: resolvedFocusTeamName,
          analysis: data.analysis,
        };
        if (autoSyncDriveNonLive && getInMemoryDriveToken()) {
          await executeDriveSyncAndArchive(uploadPayload);
        } else {
          setPendingDriveSync(uploadPayload);
          setAiSuccessNote(
            autoSyncDriveNonLive
              ? 'Analisis video selesai! Hubungkan Google Drive di bawah untuk menyinkronkan file media ke Drive.'
              : 'Analisis video selesai. Anda dapat menyinkronkan file ke Google Drive kapan saja.'
          );
        }
      } else if (aiSourceMode === 'preset' && data.analysis) {
        const scenarioLabel = clipObj?.label || 'Skenario Taktik Laga';
        const reportBlob = buildScenarioReportBlob({
          matchLabel: resolvedAiMatchLabel,
          focusTeamName: resolvedFocusTeamName,
          scenarioLabel,
          tacticalPrompt,
          analysis: data.analysis,
        });
        const safeSlug = (resolvedAiMatchLabel || 'CFL_Skenario')
          .replace(/[^a-zA-Z0-9_-]+/g, '_')
          .slice(0, 30);
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const presetPayload = {
          blob: reportBlob,
          fileName: `CFL_AI_Skenario_${safeSlug}_${stamp}.html`,
          description: `${resolvedAiMatchLabel} (${scenarioLabel})\nTim Fokus: ${resolvedFocusTeamName}\n\n${data.analysis.summary}`,
          title: `Laporan Skenario AI · ${scenarioLabel}`,
          sourceMode: 'preset' as const,
          matchId: resolvedAiMatchId,
          customMatchLabel: aiSelectedMatch ? undefined : resolvedAiMatchLabel,
          focusTeamId: focusTeam?.id,
          focusTeamName: resolvedFocusTeamName,
          analysis: data.analysis,
        };
        if (autoSyncDriveNonLive && getInMemoryDriveToken()) {
          await executeDriveSyncAndArchive(presetPayload);
        } else {
          setPendingDriveSync(presetPayload);
          setAiSuccessNote(
            autoSyncDriveNonLive
              ? 'Analisis skenario selesai! Hubungkan Google Drive di bawah untuk menyinkronkan laporan ke Drive.'
              : 'Analisis skenario selesai. Anda dapat menyinkronkan laporan ke Google Drive kapan saja.'
          );
        }
      }

      onRefreshState();
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Terjadi kesalahan saat menganalisis laga.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleUpdateMatchStats = async (patch: Record<string, unknown>) => {
    if (!selectedMatch || !token) return;
    setStatsSaving(true);
    setStatsFeedback(null);
    try {
      const res = await fetch(`/api/matches/${selectedMatch.id}/stats`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(patch),
      });
      const data = await safeReadJson<{ error?: string }>(res);
      if (!res.ok) throw new Error(data.error || 'Gagal menyimpan statistik.');
      setStatsFeedback('Statistik pertandingan tersimpan & tersinkronisasi real-time.');
      onRefreshState();
    } catch (err) {
      setStatsFeedback(err instanceof Error ? err.message : 'Gagal menyimpan.');
    } finally {
      setStatsSaving(false);
    }
  };

  const EVENT_ACTIONS: {
    type: MatchEvent['type'];
    label: string;
    shortLabel: string;
    btnClass: string;
    activeClass: string;
  }[] = [
    {
      type: 'goal',
      label: 'Gol (+1)',
      shortLabel: 'Gol',
      btnClass: 'border-emerald-200 bg-emerald-50 hover:bg-emerald-600 hover:text-white text-emerald-900',
      activeClass: 'border-emerald-600 bg-emerald-600 text-white',
    },
    {
      type: 'assist',
      label: 'Assist',
      shortLabel: 'Assist',
      btnClass: 'border-indigo-200 bg-indigo-50 hover:bg-indigo-600 hover:text-white text-indigo-900',
      activeClass: 'border-indigo-600 bg-indigo-600 text-white',
    },
    {
      type: 'save',
      label: 'Save Kiper',
      shortLabel: 'Save Kiper',
      btnClass: 'border-sky-200 bg-sky-50 hover:bg-sky-600 hover:text-white text-sky-900',
      activeClass: 'border-sky-600 bg-sky-600 text-white',
    },
    {
      type: 'yellow_card',
      label: 'Kartu Kuning',
      shortLabel: 'Kartu Kuning',
      btnClass: 'border-amber-200 bg-amber-50 hover:bg-amber-500 hover:text-white text-amber-900',
      activeClass: 'border-amber-500 bg-amber-500 text-white',
    },
    {
      type: 'red_card',
      label: 'Kartu Merah',
      shortLabel: 'Kartu Merah',
      btnClass: 'border-red-200 bg-red-50 hover:bg-red-600 hover:text-white text-red-900',
      activeClass: 'border-red-600 bg-red-600 text-white',
    },
    {
      type: 'foul',
      label: 'Pelanggaran',
      shortLabel: 'Pelanggaran',
      btnClass: 'border-slate-200 bg-slate-100 hover:bg-slate-800 hover:text-white text-slate-800',
      activeClass: 'border-slate-900 bg-slate-900 text-white',
    },
  ];

  const handleQuickRecordEvent = async (
    targetPlayer: Player,
    typeToLog: MatchEvent['type']
  ) => {
    if (!canEditStats || !selectedMatch || statsSaving) return;
    const clampedMinute = Math.max(1, Math.min(60, Number(eventMinute) || 1));
    await handleUpdateMatchStats({
      newEvent: {
        minute: clampedMinute,
        teamId: targetPlayer.teamId,
        playerId: targetPlayer.id,
        type: typeToLog,
        note: eventNote.trim(),
      },
    });
    setEventNote('');
  };

  const handleSaveFut = async () => {
    if (!futSelectedPlayer || !token) return;
    setStatsSaving(true);
    setStatsFeedback(null);
    try {
      const res = await fetch(`/api/players/${futSelectedPlayer.id}/fut`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ attributes: futAttrs, cardTier: futTier }),
      });
      const data = await safeReadJson<{ error?: string }>(res);
      if (!res.ok) throw new Error(data.error || 'Gagal memperbarui Kartu FUT.');
      setStatsFeedback(`Kartu FUT ${futSelectedPlayer.fullName} berhasil diperbarui.`);
      onRefreshState();
    } catch (err) {
      setStatsFeedback(err instanceof Error ? err.message : 'Gagal menyimpan.');
    } finally {
      setStatsSaving(false);
    }
  };

  const activeAnalysis =
    loadedArchivePreview && loadedArchivePreview.matchId === resolvedAiMatchId
      ? loadedArchivePreview.analysis
      : isCustomAiMatch
      ? customAnalysisResult
      : aiSelectedMatch?.aiAnalysis;

  const activeSummaryKey = activeAnalysis
    ? `${resolvedAiMatchId}::${activeAnalysis.analyzedAt || activeAnalysis.summary.slice(0, 32)}`
    : null;

  const handleSaveSummaryToArchive = async () => {
    if (!activeAnalysis) return;
    if (!token) {
      setSummarySaveFeedback({
        type: 'error',
        text: 'Masuk sebagai Admin, Tim Statistik, atau Pelatih Tim untuk menyimpan laporan ke arsip turnamen, atau gunakan tombol Unduh PDF A4.',
      });
      return;
    }

    setSavingSummaryArchive(true);
    setSummarySaveFeedback(null);
    try {
      const record: VideoAnalysisRecord = {
        id: `va-${Date.now()}`,
        matchId: resolvedAiMatchId,
        customMatchLabel: aiSelectedMatch ? undefined : resolvedAiMatchLabel,
        focusTeamId: focusTeam?.id,
        focusTeamName: resolvedFocusTeamName,
        title: `Laporan Taktik AI · ${resolvedAiMatchLabel}`,
        sourceMode: aiSourceMode,
        createdAt: new Date().toISOString(),
        createdByRole: session?.role ?? 'admin',
        createdByLabel: session?.label ?? 'Analis CFL',
        summary: activeAnalysis.summary,
        tacticalFindings: activeAnalysis.tacticalFindings ?? [],
        recommendedFocus: activeAnalysis.recommendedFocus || 'Evaluasi Taktik Futsal',
        sourceLabel: activeAnalysis.sourceLabel,
        keyEventsDetected: activeAnalysis.keyEventsDetected ?? [],
        trainingProgram: activeAnalysis.trainingProgram,
        playerAttributeSuggestions: activeAnalysis.playerAttributeSuggestions ?? [],
        liveCaptions: aiSourceMode === 'live_camera' ? liveCaptions : [],
        isShared: false,
        isPublic: false,
      };
      await handleArchiveVideoRecord(record);
      setSavedSummaryKey(activeSummaryKey);
      setSummarySaveFeedback({
        type: 'success',
        text: 'Ringkasan Taktik, Deteksi Event AI & Program Latihan berhasil disimpan ke arsip turnamen.',
      });
    } catch (err) {
      setSummarySaveFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menyimpan laporan taktik ke arsip.',
      });
    } finally {
      setSavingSummaryArchive(false);
    }
  };

  const handleDownloadSummaryPdf = async () => {
    if (!activeAnalysis) return;
    setExportingSummaryPdf(true);
    setSummarySaveFeedback(null);
    try {
      await downloadTacticalAnalysisA4Pdf({
        analysis: activeAnalysis,
        settings: state.settings,
        matchLabel: resolvedAiMatchLabel,
        focusTeamName: resolvedFocusTeamName,
        tacticalPrompt,
      });
      setSummarySaveFeedback({
        type: 'success',
        text: 'Laporan Ringkasan Taktik & Deteksi Event AI berhasil diunduh dalam format PDF A4.',
      });
    } catch (err) {
      setSummarySaveFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal mengekspor laporan ke PDF.',
      });
    } finally {
      setExportingSummaryPdf(false);
    }
  };

  const handleSaveSummaryToDrive = async () => {
    if (!activeAnalysis) return;
    setSavingSummaryDrive(true);
    setSummarySaveFeedback(null);
    try {
      if (!getInMemoryDriveToken()) {
        await signInForDriveAccess({ linkAlternativeAccount: false });
      }
      const reportBlob = buildScenarioReportBlob({
        matchLabel: resolvedAiMatchLabel,
        focusTeamName: resolvedFocusTeamName,
        scenarioLabel: activeAnalysis.sourceLabel || 'Laporan Taktik & Event AI',
        tacticalPrompt,
        analysis: activeAnalysis,
      });
      const safeSlug = (resolvedAiMatchLabel || 'CFL_Taktik')
        .replace(/[^a-zA-Z0-9_-]+/g, '_')
        .slice(0, 30);
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      await executeDriveSyncAndArchive({
        blob: reportBlob,
        fileName: `CFL_AI_Laporan_${safeSlug}_${stamp}.html`,
        description: `${resolvedAiMatchLabel}\nTim Fokus: ${resolvedFocusTeamName}\n\n${activeAnalysis.summary}`,
        title: `Laporan Taktik AI · ${resolvedAiMatchLabel}`,
        sourceMode: aiSourceMode,
        matchId: resolvedAiMatchId,
        customMatchLabel: aiSelectedMatch ? undefined : resolvedAiMatchLabel,
        focusTeamId: focusTeam?.id,
        focusTeamName: resolvedFocusTeamName,
        liveCaptions: aiSourceMode === 'live_camera' ? liveCaptions : [],
        analysis: activeAnalysis,
      });
      setSummarySaveFeedback({
        type: 'success',
        text: 'Laporan Ringkasan Taktik & Deteksi Event AI berhasil disimpan ke Google Drive.',
      });
    } catch (err) {
      setSummarySaveFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menyimpan laporan taktik ke Google Drive.',
      });
    } finally {
      setSavingSummaryDrive(false);
    }
  };

  const handleLoadArchiveToPanel = (rec: VideoAnalysisRecord) => {
    const hasMatch = rec.matchId !== 'custom' && state.matches.some((m) => m.id === rec.matchId);
    const nextMatchId = hasMatch ? rec.matchId : '__custom__';
    setAiMatchId(nextMatchId);
    if (!hasMatch) {
      setCustomMatchLabel(rec.customMatchLabel || rec.title);
    }
    if (rec.focusTeamId && state.teams.some((t) => t.id === rec.focusTeamId)) {
      setFocusTeamId(rec.focusTeamId);
    } else if (rec.focusTeamName) {
      setFocusTeamId('__manual__');
      setCustomFocusTeamName(rec.focusTeamName);
    }
    if (rec.liveCaptions?.length > 0) {
      setLiveCaptions(rec.liveCaptions);
    }
    const reconstructed: MatchAIAnalysis = {
      analyzedAt: rec.createdAt,
      sourceLabel: rec.sourceLabel || rec.title,
      summary: rec.summary,
      tacticalFindings: rec.tacticalFindings ?? [],
      keyEventsDetected: rec.keyEventsDetected ?? [],
      recommendedFocus: rec.recommendedFocus || 'Evaluasi Taktik Futsal',
      trainingProgram: rec.trainingProgram ?? {
        sessionTitle: 'Program Latihan Evaluasi Taktik',
        totalDurationMinutes: 45,
        intensityLevel: 'Sedang',
        drills: [],
        nextMatchTarget: rec.recommendedFocus || 'Peningkatan efektivitas taktik tim.',
      },
      playerAttributeSuggestions: rec.playerAttributeSuggestions ?? [],
    };
    if (!hasMatch) {
      setCustomAnalysisResult(reconstructed);
    }
    setLoadedArchivePreview({
      matchId: hasMatch ? rec.matchId : 'custom',
      analysis: reconstructed,
    });
    setSavedSummaryKey(null);
    setSummarySaveFeedback({
      type: 'success',
      text: `Menampilkan laporan tersimpan: "${rec.title}".`,
    });
    aiSectionTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const futPreviewPlayer: Player | undefined = futSelectedPlayer
    ? {
        ...futSelectedPlayer,
        fut: {
          ovr: Math.round(
            (futAttrs.pac + futAttrs.sho + futAttrs.pas + futAttrs.dri + futAttrs.def + futAttrs.phy) / 6
          ),
          cardTier: futTier,
          attributes: futAttrs,
        },
      }
    : undefined;

  return (
    <div className="space-y-5 sm:space-y-8 pb-4 sm:pb-6">
      {/* Header & Mode Switcher */}
      <section className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 md:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-3 sm:gap-4">
        <div className="min-w-0">
          <p className="text-[11px] sm:text-xs font-semibold text-indigo-600">Pusat Analitik & Tim Statistik Profesional</p>
          <h1 className="font-display text-lg sm:text-2xl font-bold text-slate-900 mt-0.5 leading-snug">
            Analisis Pertandingan AI, Grafik Performa & Kartu FUT
          </h1>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg max-w-full w-full lg:w-auto sm:overflow-x-auto">
          <button
            type="button"
            onClick={() => setSubTab('ai_video')}
            title="Analisis Video AI"
            aria-label="Analisis Video AI"
            className={`flex-1 sm:flex-initial px-2.5 sm:px-3 py-2 sm:py-1.5 text-xs font-semibold rounded-md transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
              subTab === 'ai_video'
                ? 'bg-white text-emerald-700 sm:text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Video className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
            <span className="hidden sm:inline">Analisis Video AI</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('pro_stats')}
            title="Input Tim Statistik"
            aria-label="Input Tim Statistik"
            className={`flex-1 sm:flex-initial px-2.5 sm:px-3 py-2 sm:py-1.5 text-xs font-semibold rounded-md transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
              subTab === 'pro_stats'
                ? 'bg-white text-emerald-700 sm:text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Activity className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
            <span className="hidden sm:inline">Input Tim Statistik</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('fut_editor')}
            title="Kartu FUT Pemain"
            aria-label="Kartu FUT Pemain"
            className={`flex-1 sm:flex-initial px-2.5 sm:px-3 py-2 sm:py-1.5 text-xs font-semibold rounded-md transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
              subTab === 'fut_editor'
                ? 'bg-white text-emerald-700 sm:text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Sliders className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
            <span className="hidden sm:inline">Kartu FUT Pemain</span>
          </button>
        </div>
      </section>

      {/* TAB 1: AI VIDEO ANALYSIS + COACH TRAINING RECOMMENDATIONS */}
      {subTab === 'ai_video' && (
        <div className="grid lg:grid-cols-12 gap-3.5 sm:gap-6 items-start">
          <div className="lg:col-span-5 min-w-0 w-full bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 md:p-6 space-y-3 sm:space-y-4">
            <h2 className="font-display text-sm sm:text-lg font-bold text-slate-900">Pengamatan Video & Laga AI</h2>

            <div className="min-w-0 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="block text-[11px] sm:text-xs font-semibold text-slate-700">
                  Pilih Pertandingan
                </label>
                <button
                  type="button"
                  onClick={() => {
                    if (isCustomAiMatch) {
                      setAiMatchId(state.matches[0]?.id ?? '__custom__');
                    } else {
                      setAiMatchId('__custom__');
                    }
                  }}
                  className="text-[11px] font-semibold text-indigo-600 hover:underline cursor-pointer"
                >
                  {isCustomAiMatch ? 'Pilih dari Jadwal' : '+ Laga Custom'}
                </button>
              </div>
              <select
                value={isCustomAiMatch ? '__custom__' : aiSelectedMatch?.id ?? '__custom__'}
                onChange={(e) => {
                  const val = e.target.value;
                  setAiMatchId(val);
                  setLoadedArchivePreview(null);
                  setSummarySaveFeedback(null);
                  if (val !== '__custom__') {
                    setSelectedMatchId(val);
                    const m = state.matches.find((x) => x.id === val);
                    if (m) setFocusTeamId(m.homeTeamId);
                  }
                }}
                className="w-full max-w-full min-w-0 rounded-lg border border-slate-300 px-2.5 sm:px-3 py-2 text-xs sm:text-sm bg-white truncate"
              >
                {state.matches.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.roundLabel} — {teamMap.get(m.homeTeamId)?.shortName} vs {teamMap.get(m.awayTeamId)?.shortName}
                  </option>
                ))}
                <option value="__custom__">+ Pertandingan Custom (Isi Manual)...</option>
              </select>
              {isCustomAiMatch && (
                <input
                  type="text"
                  value={customMatchLabel}
                  onChange={(e) => setCustomMatchLabel(e.target.value)}
                  maxLength={160}
                  placeholder="Isi nama pertandingan custom, misal: Uji Coba SMAN 2 vs SMKN 1"
                  className="w-full rounded-lg border border-indigo-300 bg-indigo-50/30 px-3 py-2 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                />
              )}
            </div>

            <div className="min-w-0 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="block text-[11px] sm:text-xs font-semibold text-slate-700">
                  Tim Fokus Evaluasi Pelatih
                </label>
                <button
                  type="button"
                  onClick={() => {
                    if (isManualFocusTeam) {
                      setFocusTeamId(state.teams[0]?.id ?? '__manual__');
                    } else {
                      setFocusTeamId('__manual__');
                    }
                  }}
                  className="text-[11px] font-semibold text-indigo-600 hover:underline cursor-pointer"
                >
                  {isManualFocusTeam ? 'Pilih Daftar Tim' : '+ Isi Manual'}
                </button>
              </div>
              <select
                value={isManualFocusTeam ? '__manual__' : focusTeam?.id ?? '__manual__'}
                onChange={(e) => setFocusTeamId(e.target.value)}
                className="w-full max-w-full min-w-0 rounded-lg border border-slate-300 px-2.5 sm:px-3 py-2 text-xs sm:text-sm bg-white truncate"
              >
                {state.teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.formation})
                  </option>
                ))}
                <option value="__manual__">+ Isi Nama Tim Fokus Manual...</option>
              </select>
              {isManualFocusTeam && (
                <input
                  type="text"
                  value={customFocusTeamName}
                  onChange={(e) => setCustomFocusTeamName(e.target.value)}
                  maxLength={120}
                  placeholder="Isi nama tim fokus manual, misal: Tim Futsal U-17 Ciamis"
                  className="w-full rounded-lg border border-indigo-300 bg-indigo-50/30 px-3 py-2 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                />
              )}
            </div>

            <div className="min-w-0">
              <label className="block text-[11px] sm:text-xs font-semibold text-slate-700 mb-1.5">
                Sumber Pengamatan Video
              </label>
              <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg text-[11px]">
                <button
                  type="button"
                  onClick={() => setAiSourceMode('live_camera')}
                  className={`px-2 py-1.5 rounded-md font-semibold inline-flex items-center justify-center gap-1 cursor-pointer truncate ${
                    aiSourceMode === 'live_camera'
                      ? 'bg-white text-emerald-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Camera className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Kamera Live</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAiSourceMode('upload')}
                  className={`px-2 py-1.5 rounded-md font-semibold inline-flex items-center justify-center gap-1 cursor-pointer truncate ${
                    aiSourceMode === 'upload'
                      ? 'bg-white text-indigo-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Upload className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Unggah File</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAiSourceMode('preset')}
                  className={`px-2 py-1.5 rounded-md font-semibold inline-flex items-center justify-center gap-1 cursor-pointer truncate ${
                    aiSourceMode === 'preset'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Film className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Skenario</span>
                </button>
              </div>
            </div>

            {aiSourceMode === 'live_camera' && (
              <LiveCameraObservationBox
                matchId={resolvedAiMatchId}
                matchLabel={resolvedAiMatchLabel}
                isCustomMatch={isCustomAiMatch}
                focusTeamId={focusTeam?.id}
                focusTeamName={resolvedFocusTeamName}
                tacticalPrompt={tacticalPrompt}
                session={session}
                token={token}
                liveCaptions={liveCaptions}
                onAddLiveCaption={handleAddLiveCaption}
                onClearLiveCaptions={handleClearLiveCaptions}
                onAnalysisGenerated={handleGenerateAnalysisFromLive}
                onVideoArchived={handleArchiveVideoRecord}
              />
            )}

            {aiSourceMode === 'upload' && (
              <div className="min-w-0">
                <label className="block text-[11px] sm:text-xs font-semibold text-slate-700 mb-1.5">
                  Unggah Video Klip Laga / Foto Situasi Lapangan
                </label>
                <label className="w-full min-w-0 flex items-center justify-center gap-2 border border-dashed border-slate-300 hover:border-indigo-500 rounded-xl p-3 sm:p-4 text-[11px] sm:text-xs text-slate-600 cursor-pointer bg-slate-50 overflow-hidden">
                  <Upload className="w-4 h-4 text-indigo-600 shrink-0" />
                  <span className="truncate min-w-0">
                    {uploadedMedia ? `Terpilih: ${uploadedMedia.name}` : 'Pilih Video MP4/WebM atau Foto (Maks 9MB)'}
                  </span>
                  <input
                    type="file"
                    accept="video/mp4,video/webm,image/jpeg,image/png"
                    onChange={handleMediaFileChange}
                    className="hidden"
                  />
                </label>
                {uploadedMedia && (
                  <button
                    type="button"
                    onClick={() => setUploadedMedia(null)}
                    className="mt-1.5 text-xs text-red-600 hover:underline cursor-pointer"
                  >
                    Hapus media terunggah
                  </button>
                )}
              </div>
            )}

            {aiSourceMode === 'preset' && (
              <div className="min-w-0">
                <label className="block text-[11px] sm:text-xs font-semibold text-slate-700 mb-1">Pilih Skenario Klip Laga</label>
                <select
                  value={selectedClipId}
                  onChange={(e) => {
                    setSelectedClipId(e.target.value);
                    const found = SAMPLE_CLIPS.find((c) => c.id === e.target.value);
                    if (found) setTacticalPrompt(found.prompt);
                  }}
                  className="w-full max-w-full min-w-0 rounded-lg border border-slate-300 px-2.5 sm:px-3 py-2 text-xs sm:text-sm bg-white truncate"
                >
                  {SAMPLE_CLIPS.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="min-w-0">
              <label className="block text-[11px] sm:text-xs font-semibold text-slate-700 mb-1">Fokus Pengamatan Taktik</label>
              <textarea
                rows={3}
                value={tacticalPrompt}
                onChange={(e) => setTacticalPrompt(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 sm:px-3 py-2 text-xs sm:text-sm"
              />
            </div>

            {(aiSourceMode === 'upload' || aiSourceMode === 'preset') && (
              <div className="space-y-2.5">
                <GoogleDriveSyncCard
                  autoSyncEnabled={autoSyncDriveNonLive}
                  onToggleAutoSync={setAutoSyncDriveNonLive}
                  autoSyncLabel={
                    aiSourceMode === 'upload'
                      ? 'Simpan Otomatis Media Analisis ke Google Drive'
                      : 'Simpan Otomatis Laporan Skenario ke Google Drive'
                  }
                  onConnected={(profile) =>
                    setAiSuccessNote(
                      `Terhubung ke Google Drive (${profile.email}) untuk sinkronisasi hasil analisis.`
                    )
                  }
                  onError={(msg) => setAiError(msg)}
                />

                {pendingDriveSync && (
                  <button
                    type="button"
                    disabled={syncingDriveUpload}
                    onClick={handleSyncPendingDrive}
                    className="w-full py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {syncingDriveUpload ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CloudUpload className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {driveConnected
                        ? 'Sinkronkan Hasil ke Google Drive Sekarang'
                        : 'Hubungkan Drive & Simpan Hasil Analisis'}
                    </span>
                  </button>
                )}
              </div>
            )}

            {aiSuccessNote && (
              <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 break-words">
                {aiSuccessNote}
              </div>
            )}

            {aiError && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 space-y-2 break-words">
                <p>{aiError}</p>
                {isDriveApiDisabledMessage(aiError) && (
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <a
                      href={DRIVE_ENABLE_API_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-[11px] font-semibold inline-flex items-center gap-1.5"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Aktifkan Google Drive API
                    </a>
                    {pendingDriveSync && (
                      <button
                        type="button"
                        disabled={syncingDriveUpload}
                        onClick={handleSyncPendingDrive}
                        className="px-3 py-1.5 rounded-lg border border-red-300 bg-white hover:bg-red-50 text-red-800 text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        Coba Sinkronkan Ulang
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={handleRunAiAnalysis}
              disabled={aiLoading || syncingDriveUpload}
              className="w-full py-2.5 px-3.5 sm:px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              <Play className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
              <span className="truncate">
                {aiLoading
                  ? 'Menganalisis Video & Statistik...'
                  : syncingDriveUpload
                  ? 'Menyinkronkan ke Google Drive...'
                  : aiSourceMode === 'live_camera'
                  ? 'Buat Laporan Taktik Penuh dari Log Live'
                  : 'Jalankan Analisis Video AI'}
              </span>
            </button>
          </div>

          <div ref={aiSectionTopRef} className="lg:col-span-7 min-w-0 w-full space-y-3.5 sm:space-y-5">
            {activeAnalysis ? (
              <>
                <div className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 md:p-6 space-y-3 sm:space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 border-b border-slate-100 pb-2.5 sm:pb-3">
                    <div className="min-w-0">
                      <p className="text-[11px] sm:text-xs font-semibold text-indigo-600 truncate">{activeAnalysis.sourceLabel}</p>
                      <h3 className="font-display text-sm sm:text-lg font-bold text-slate-900 leading-snug">Ringkasan Taktik & Deteksi Event AI</h3>
                    </div>
                    <span className="text-[11px] sm:text-xs font-medium text-slate-500 shrink-0">
                      Fokus Utama: {activeAnalysis.recommendedFocus}
                    </span>
                  </div>

                  {/* Save & Export Action Toolbar */}
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <button
                      type="button"
                      disabled={savingSummaryArchive}
                      onClick={handleSaveSummaryToArchive}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-60 ${
                        savedSummaryKey && savedSummaryKey === activeSummaryKey
                          ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                          : 'bg-slate-900 hover:bg-slate-800 text-white'
                      }`}
                    >
                      {savingSummaryArchive ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : savedSummaryKey && savedSummaryKey === activeSummaryKey ? (
                        <BookmarkCheck className="w-3.5 h-3.5" />
                      ) : (
                        <Save className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {savingSummaryArchive
                          ? 'Menyimpan...'
                          : savedSummaryKey && savedSummaryKey === activeSummaryKey
                          ? 'Tersimpan di Arsip'
                          : 'Simpan ke Arsip'}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={exportingSummaryPdf}
                      onClick={handleDownloadSummaryPdf}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      {exportingSummaryPdf ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <FileDown className="w-3.5 h-3.5 text-indigo-600" />
                      )}
                      <span>{exportingSummaryPdf ? 'Menyiapkan PDF...' : 'Unduh PDF (A4)'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={savingSummaryDrive || syncingDriveUpload}
                      onClick={handleSaveSummaryToDrive}
                      className="px-3 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      {savingSummaryDrive ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <CloudUpload className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {savingSummaryDrive ? 'Mengunggah...' : 'Simpan ke Google Drive'}
                      </span>
                    </button>
                  </div>

                  {summarySaveFeedback && (
                    <div
                      className={`p-2.5 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-2 ${
                        summarySaveFeedback.type === 'success'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                          : 'bg-amber-50 border-amber-200 text-amber-900'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        {summarySaveFeedback.type === 'success' && (
                          <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        )}
                        {summarySaveFeedback.text}
                      </span>
                      {summarySaveFeedback.type === 'error' && !token && (
                        <button
                          type="button"
                          onClick={onOpenLogin}
                          className="px-2.5 py-1 rounded bg-slate-900 text-white text-[11px] font-semibold cursor-pointer"
                        >
                          Masuk Akun
                        </button>
                      )}
                    </div>
                  )}

                  <p className="text-xs sm:text-sm text-slate-700 leading-relaxed break-words">{activeAnalysis.summary}</p>

                  <div className="grid md:grid-cols-2 gap-2.5 sm:gap-4 pt-1 sm:pt-2">
                    <div className="border border-slate-200 rounded-xl p-3 sm:p-4 bg-slate-50/60 min-w-0">
                      <h4 className="font-display font-bold text-[11px] sm:text-xs uppercase text-slate-700 mb-1.5 sm:mb-2">Temuan Taktik</h4>
                      <ul className="space-y-1.5 text-[11px] sm:text-xs text-slate-700 list-disc pl-4 break-words">
                        {activeAnalysis.tacticalFindings?.map((item, i) => (
                          <li key={i}>{item}</li>
                        ))}
                      </ul>
                    </div>

                    <div className="border border-slate-200 rounded-xl p-3 sm:p-4 bg-slate-50/60 min-w-0">
                      <h4 className="font-display font-bold text-[11px] sm:text-xs uppercase text-slate-700 mb-1.5 sm:mb-2">Event Kunci Terdeteksi</h4>
                      <div className="space-y-2 text-[11px] sm:text-xs">
                        {activeAnalysis.keyEventsDetected?.map((ev, i) => (
                          <div key={i} className="border-b border-slate-200/70 pb-1.5 last:border-0 break-words">
                            <span className="font-mono font-bold text-indigo-700">{ev.timestamp}</span> ·{' '}
                            <span className="font-semibold text-slate-900">{ev.eventType}</span>
                            <p className="text-slate-600 mt-0.5">{ev.detail}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Coach Training Program Recommendation */}
                {activeAnalysis.trainingProgram && (
                  <div className="bg-white border border-emerald-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 md:p-6 space-y-3 sm:space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-2.5 sm:pb-3">
                      <div className="flex items-center gap-2 min-w-0">
                        <ClipboardList className="w-4 h-4 sm:w-5 sm:h-5 text-emerald-700 shrink-0" />
                        <div className="min-w-0">
                          <p className="text-[11px] sm:text-xs font-semibold text-emerald-700">Rekomendasi Program Latihan Pelatih</p>
                          <h3 className="font-display text-sm sm:text-lg font-bold text-slate-900 leading-snug">
                            {activeAnalysis.trainingProgram.sessionTitle}
                          </h3>
                        </div>
                      </div>
                      <div className="sm:text-right text-[11px] sm:text-xs text-slate-600 font-mono flex sm:block items-center gap-2 shrink-0">
                        <p className="font-bold text-slate-900">{activeAnalysis.trainingProgram.totalDurationMinutes} Menit</p>
                        <p>Intensitas: {activeAnalysis.trainingProgram.intensityLevel}</p>
                      </div>
                    </div>

                    <div className="grid md:grid-cols-2 gap-2.5 sm:gap-3">
                      {activeAnalysis.trainingProgram.drills?.map((drill, idx) => (
                        <div key={idx} className="border border-slate-200 rounded-xl p-3 sm:p-3.5 bg-slate-50/50 min-w-0">
                          <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                            <span className="text-slate-900">{drill.title}</span>
                            <span className="font-mono text-emerald-700 shrink-0">{drill.durationMinutes} mnt</span>
                          </div>
                          <p className="text-[11px] font-medium text-indigo-600 mt-0.5">{drill.focusArea}</p>
                          <p className="text-[11px] sm:text-xs text-slate-600 mt-1.5">{drill.description}</p>
                          <p className="text-[11px] font-semibold text-slate-800 mt-2">
                            Target: {drill.targetMetric}
                          </p>
                        </div>
                      ))}
                    </div>

                    <div className="p-3 sm:p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-[11px] sm:text-xs text-emerald-950">
                      <strong>Target Evaluasi Laga Berikutnya:</strong> {activeAnalysis.trainingProgram.nextMatchTarget}
                    </div>
                  </div>
                )}

                {activeAnalysis.playerAttributeSuggestions?.length > 0 && (
                  <div className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5">
                    <h4 className="font-display font-bold text-xs sm:text-sm text-slate-900 mb-2.5 sm:mb-3">
                      Rekomendasi Penyesuaian Atribut FUT Pemain
                    </h4>
                    <div className="grid sm:grid-cols-2 gap-2.5 sm:gap-3">
                      {activeAnalysis.playerAttributeSuggestions.map((s, idx) => (
                        <div key={idx} className="border border-slate-200 rounded-xl p-3 text-xs">
                          <div className="flex items-center justify-between font-bold gap-2">
                            <span className="text-slate-900 truncate">{s.playerName}</span>
                            <span className="font-mono text-emerald-700 shrink-0">
                              {s.suggestedOvrDelta >= 0 ? `+${s.suggestedOvrDelta}` : s.suggestedOvrDelta} OVR
                            </span>
                          </div>
                          <p className="text-[11px] sm:text-xs text-slate-600 mt-1">{s.highlightNote}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-5 sm:p-8 text-center space-y-1.5 sm:space-y-2">
                <BarChart3 className="w-6 h-6 sm:w-8 sm:h-8 text-indigo-600 mx-auto" />
                <h3 className="font-display text-sm sm:text-lg font-bold text-slate-900">Belum Ada Laporan Analisis AI pada Laga Ini</h3>
                <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto leading-relaxed">
                  Pilih pertandingan & unggah video klip atau gunakan skenario preset di panel atas, lalu klik &quot;Jalankan Analisis Video AI&quot; untuk menghasilkan evaluasi taktik dan program latihan pelatih.
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === 'ai_video' && (
        <DriveVideoArchiveSection
          records={state.videoAnalyses ?? []}
          matches={state.matches}
          teams={state.teams}
          settings={state.settings}
          selectedMatchId={resolvedAiMatchId}
          session={session}
          token={token}
          cloudConnected={cloudConnected}
          onRefreshState={onRefreshState}
          onCloudUpdateRecord={handleCloudUpdateVideoRecord}
          onCloudDeleteRecord={handleCloudDeleteVideoRecord}
          onLoadAnalysisToPanel={handleLoadArchiveToPanel}
        />
      )}

      {/* TAB 2: PRO STATS INPUT */}
      {subTab === 'pro_stats' && (
        <div className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 md:p-6 space-y-4 sm:space-y-6">
          {!canEditStats && (
            <div className="p-3.5 sm:p-4 rounded-xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-xs text-amber-900">
                <Lock className="w-4 h-4 shrink-0" />
                <span>Mode hanya-baca. Masuk sebagai <strong>Admin</strong> atau <strong>Tim Statistik</strong> untuk mencatat statistik laga secara real-time.</span>
              </div>
              <button
                type="button"
                onClick={onOpenLogin}
                className="px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold cursor-pointer"
              >
                Masuk dengan Kode Akses
              </button>
            </div>
          )}

          <div className="grid md:grid-cols-2 gap-3.5 sm:gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Pilih Pertandingan</label>
              <select
                value={selectedMatch?.id ?? ''}
                onChange={(e) => {
                  setSelectedMatchId(e.target.value);
                  setEventPlayerId('');
                  setEventTeamId('');
                  setEventPlayerSearch('');
                }}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
              >
                {state.matches.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.roundLabel} — {teamMap.get(m.homeTeamId)?.shortName} ({m.homeScore}) vs ({m.awayScore}) {teamMap.get(m.awayTeamId)?.shortName}
                  </option>
                ))}
              </select>
            </div>

            {selectedMatch && (
              <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-end gap-2.5 sm:gap-3">
                <div className="col-span-2 sm:col-span-1">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Status Laga</label>
                  <select
                    disabled={!canEditStats || statsSaving}
                    value={selectedMatch.status}
                    onChange={(e) => handleUpdateMatchStats({ status: e.target.value })}
                    className="w-full sm:w-auto rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white disabled:opacity-60"
                  >
                    <option value="scheduled">Terjadwal</option>
                    <option value="live">LIVE Berlangsung</option>
                    <option value="finished">Selesai</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1 truncate">
                    Skor {teamMap.get(selectedMatch.homeTeamId)?.shortName}
                  </label>
                  <input
                    type="number"
                    min={0}
                    disabled={!canEditStats}
                    value={selectedMatch.homeScore}
                    onChange={(e) => handleUpdateMatchStats({ homeScore: Number(e.target.value) })}
                    className="w-full sm:w-20 rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono font-bold text-center"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1 truncate">
                    Skor {teamMap.get(selectedMatch.awayTeamId)?.shortName}
                  </label>
                  <input
                    type="number"
                    min={0}
                    disabled={!canEditStats}
                    value={selectedMatch.awayScore}
                    onChange={(e) => handleUpdateMatchStats({ awayScore: Number(e.target.value) })}
                    className="w-full sm:w-20 rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono font-bold text-center"
                  />
                </div>
              </div>
            )}
          </div>

          {selectedMatch && (
            <div className="grid lg:grid-cols-12 gap-3.5 sm:gap-6 pt-1 sm:pt-2 items-start">
              {/* Match Team Stats Editor */}
              <div className="lg:col-span-5 min-w-0 w-full border border-slate-200 rounded-xl p-3 sm:p-4 space-y-2.5 sm:space-y-3">
                <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-100">
                  <h3 className="font-display font-bold text-xs sm:text-sm text-slate-900 truncate">
                    Statistik Tim Pertandingan
                  </h3>
                  <span className="text-[10px] sm:text-[11px] font-mono text-slate-500 shrink-0">
                    {homeTeam?.shortName ?? 'KDG'} vs {awayTeam?.shortName ?? 'TDG'}
                  </span>
                </div>
                {(
                  [
                    { key: 'possession', label: 'Penguasaan Bola (%)' },
                    { key: 'shotsOnTarget', label: 'Shot On Target' },
                    { key: 'shotsOffTarget', label: 'Shot Off Target' },
                    { key: 'passAccuracy', label: 'Akurasi Umpan (%)' },
                    { key: 'intercepts', label: 'Intercept / Tackle' },
                    { key: 'saves', label: 'Save Kiper' },
                    { key: 'fouls', label: 'Pelanggaran (Foul)' },
                  ] as const
                ).map((stat) => (
                  <div
                    key={stat.key}
                    className="grid grid-cols-[62px_1fr_62px] sm:grid-cols-[76px_1fr_76px] items-center gap-1.5 sm:gap-2 text-[11px] sm:text-xs"
                  >
                    <input
                      type="number"
                      min={0}
                      disabled={!canEditStats}
                      value={selectedMatch.teamStats.home[stat.key]}
                      onChange={(e) =>
                        handleUpdateMatchStats({
                          teamStats: { home: { [stat.key]: Number(e.target.value) } },
                        })
                      }
                      className="w-full min-w-0 rounded border border-slate-300 px-1.5 sm:px-2.5 py-1.5 font-mono text-xs tabular-nums text-center"
                    />
                    <span className="text-center font-medium text-slate-600 leading-tight px-0.5">
                      {stat.label}
                    </span>
                    <input
                      type="number"
                      min={0}
                      disabled={!canEditStats}
                      value={selectedMatch.teamStats.away[stat.key]}
                      onChange={(e) =>
                        handleUpdateMatchStats({
                          teamStats: { away: { [stat.key]: Number(e.target.value) } },
                        })
                      }
                      className="w-full min-w-0 rounded border border-slate-300 px-1.5 sm:px-2.5 py-1.5 font-mono text-xs tabular-nums text-center"
                    />
                  </div>
                ))}
              </div>

              {/* Event Logger: Split Kandang & Tandang + Fast 1-Tap Logging */}
              <div className="lg:col-span-7 min-w-0 w-full border border-slate-200 rounded-xl p-3 sm:p-4 md:p-5 space-y-3.5 sm:space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-2.5 pb-2 border-b border-slate-100">
                  <div className="min-w-0">
                    <h3 className="font-display font-bold text-xs sm:text-sm text-slate-900">
                      Catat Event Pertandingan
                    </h3>
                    <p className="text-[11px] text-slate-500 leading-snug mt-0.5">
                      {rapidLogMode
                        ? 'Mode 1-Klik Aktif: pilih jenis event, lalu klik pemain untuk langsung mencatat'
                        : 'Pilih pemain Kandang atau Tandang, lalu klik jenis event untuk mencatat'}
                    </p>
                  </div>

                  {/* Mode Switcher */}
                  <div className="grid grid-cols-2 sm:flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-[11px] w-full sm:w-auto shrink-0">
                    <button
                      type="button"
                      onClick={() => setRapidLogMode(false)}
                      className={`min-w-0 px-2 sm:px-2.5 py-1.5 sm:py-1 rounded-md font-semibold cursor-pointer whitespace-nowrap truncate transition-colors text-center ${
                        !rapidLogMode ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                      }`}
                    >
                      Pilih Pemain → Event
                    </button>
                    <button
                      type="button"
                      onClick={() => setRapidLogMode(true)}
                      className={`min-w-0 px-2 sm:px-2.5 py-1.5 sm:py-1 rounded-md font-semibold inline-flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap truncate transition-colors ${
                        rapidLogMode ? 'bg-emerald-600 text-white shadow-sm' : 'text-slate-600'
                      }`}
                    >
                      <Zap className="w-3 h-3 shrink-0" /> 1-Klik Cepat
                    </button>
                  </div>
                </div>

                {/* Minute + Quick Search + Note Row */}
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 sm:gap-3 text-xs items-end">
                  <div className="sm:col-span-4 min-w-0">
                    <label className="block text-[11px] sm:text-xs font-semibold text-slate-700 mb-1">Menit Ke-</label>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={!canEditStats}
                        onClick={() => setEventMinute((m) => Math.max(1, (Number(m) || 1) - 1))}
                        className="p-2 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 disabled:opacity-50 cursor-pointer shrink-0"
                        title="Kurangi 1 menit"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <input
                        type="number"
                        min={1}
                        max={60}
                        disabled={!canEditStats}
                        value={eventMinute}
                        onChange={(e) => setEventMinute(Number(e.target.value))}
                        className="w-full min-w-0 rounded-lg border border-slate-300 px-2 py-1.5 font-mono tabular-nums font-bold text-center"
                      />
                      <button
                        type="button"
                        disabled={!canEditStats}
                        onClick={() => setEventMinute((m) => Math.min(60, (Number(m) || 1) + 1))}
                        className="p-2 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 disabled:opacity-50 cursor-pointer shrink-0"
                        title="Tambah 1 menit"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="sm:col-span-4 min-w-0">
                    <label className="block text-[11px] sm:text-xs font-semibold text-slate-700 mb-1">
                      Cari Pemain (# / Nama)
                    </label>
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                      <input
                        type="text"
                        value={eventPlayerSearch}
                        onChange={(e) => setEventPlayerSearch(e.target.value)}
                        placeholder="No. punggung atau nama..."
                        className="w-full min-w-0 rounded-lg border border-slate-300 pl-8 pr-2.5 py-1.5 bg-white text-xs"
                      />
                    </div>
                  </div>

                  <div className="sm:col-span-4 min-w-0">
                    <label className="block text-[11px] sm:text-xs font-semibold text-slate-700 mb-1">
                      Catatan (Opsional)
                    </label>
                    <input
                      type="text"
                      disabled={!canEditStats}
                      value={eventNote}
                      onChange={(e) => setEventNote(e.target.value)}
                      placeholder="Mis. Second post / counter"
                      className="w-full min-w-0 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                  </div>
                </div>

                {/* Quick Minute Jump Bar */}
                <div className="flex flex-wrap items-center gap-1 sm:gap-1.5 text-[11px]">
                  <span className="text-slate-500 font-medium mr-0.5">Menit Cepat:</span>
                  {[5, 10, 15, 20, 25, 30, 35, 40].map((mVal) => (
                    <button
                      key={mVal}
                      type="button"
                      disabled={!canEditStats}
                      onClick={() => setEventMinute(mVal)}
                      className={`px-2 py-1 sm:py-0.5 rounded font-mono tabular-nums font-semibold border cursor-pointer disabled:opacity-50 transition-colors ${
                        eventMinute === mVal
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {mVal}&apos;
                    </button>
                  ))}
                </div>

                {/* Rapid Mode Event Pre-Selector (shown right above players in rapid mode) */}
                {rapidLogMode && (
                  <div className="pt-2 border-t border-slate-100 space-y-1.5">
                    <p className="text-[11px] font-semibold text-emerald-800">
                      1. Pilih Jenis Event Aktif (lalu langsung klik pemain di bawah):
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-1.5">
                      {EVENT_ACTIONS.map((act) => (
                        <button
                          key={act.type}
                          type="button"
                          disabled={!canEditStats}
                          onClick={() => setEventType(act.type)}
                          className={`min-w-0 px-2 py-2 rounded-lg border text-[11px] font-semibold cursor-pointer whitespace-nowrap truncate transition-colors disabled:opacity-50 ${
                            eventType === act.type ? act.activeClass : act.btnClass
                          }`}
                        >
                          {act.shortLabel}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Two-Column Split: Kandang (Home) vs Tandang (Away) Players */}
                <div className="grid md:grid-cols-2 gap-2.5 sm:gap-3 pt-1">
                  {/* KANDANG (HOME) */}
                  <div className="min-w-0 border border-emerald-200/80 rounded-xl p-2.5 sm:p-3 bg-emerald-50/25 space-y-2 sm:space-y-2.5">
                    <div className="flex items-center justify-between gap-2 pb-1.5 sm:pb-2 border-b border-emerald-200/60">
                      <div className="flex items-center gap-2 min-w-0">
                        {homeTeam && <TeamLogo team={homeTeam} size="sm" />}
                        <div className="min-w-0">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 leading-none">
                            Tim Kandang
                          </p>
                          <p className="font-display font-bold text-xs text-slate-900 truncate mt-0.5">
                            {homeTeam?.name ?? 'Kandang'}
                          </p>
                        </div>
                      </div>
                      <span className="font-mono tabular-nums font-bold text-sm sm:text-base text-emerald-800 shrink-0">
                        {selectedMatch.homeScore}
                      </span>
                    </div>

                    <div className="min-w-0">
                      <label className="block text-[11px] font-semibold text-emerald-900 mb-1">
                        Dropdown Pemain Kandang
                      </label>
                      <select
                        disabled={!canEditStats || statsSaving}
                        value={
                          homeRoster.some((p) => p.id === eventPlayerId) ? eventPlayerId : ''
                        }
                        onChange={(e) => {
                          const pid = e.target.value;
                          setEventPlayerId(pid);
                          const p = playerMap.get(pid);
                          if (p) {
                            setEventTeamId(p.teamId);
                            if (rapidLogMode) {
                              void handleQuickRecordEvent(p, eventType);
                            }
                          }
                        }}
                        className="w-full max-w-full min-w-0 rounded-lg border border-emerald-300 bg-white px-2.5 py-2 text-xs text-slate-900 disabled:opacity-50 truncate"
                      >
                        <option value="">-- Pilih Pemain {homeTeam?.shortName ?? 'Kandang'} --</option>
                        {homeRoster.map((p) => {
                          const isStarter = selectedMatch.homeLineup?.starters?.includes(p.id);
                          return (
                            <option key={p.id} value={p.id}>
                              #{p.jerseyNumber} {p.fullName} ({p.position}
                              {isStarter ? ' · Inti' : ''})
                            </option>
                          );
                        })}
                      </select>
                    </div>

                    {homePlayers.length === 0 ? (
                      <p className="text-xs text-slate-500 py-3 sm:py-4 text-center">
                        Tidak ada pemain kandang ditemukan.
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 gap-1.5 max-h-48 sm:max-h-60 overflow-y-auto pr-0.5">
                        {homePlayers.map((p) => {
                          const isSelected = eventPlayerId === p.id;
                          const isStarter = selectedMatch.homeLineup?.starters?.includes(p.id);
                          return (
                            <button
                              key={p.id}
                              type="button"
                              disabled={!canEditStats || statsSaving}
                              onClick={() => {
                                setEventPlayerId(p.id);
                                setEventTeamId(p.teamId);
                                if (rapidLogMode) {
                                  void handleQuickRecordEvent(p, eventType);
                                }
                              }}
                              className={`w-full min-w-0 px-2 sm:px-2.5 py-1.5 sm:py-2 rounded-lg border text-left flex items-center justify-between gap-1.5 sm:gap-2 text-[11px] sm:text-xs transition-colors cursor-pointer disabled:opacity-50 ${
                                isSelected
                                  ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                                  : 'bg-white text-slate-800 border-slate-200 hover:border-emerald-400 hover:bg-emerald-50/50'
                              }`}
                            >
                              <span className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                                <span
                                  className={`font-mono tabular-nums font-bold text-[10px] sm:text-[11px] w-6 sm:w-7 shrink-0 ${
                                    isSelected ? 'text-emerald-100' : 'text-emerald-700'
                                  }`}
                                >
                                  #{p.jerseyNumber}
                                </span>
                                <span className="font-semibold truncate">{p.fullName}</span>
                              </span>
                              <span
                                className={`text-[10px] font-mono shrink-0 ${
                                  isSelected ? 'text-emerald-100' : 'text-slate-500'
                                }`}
                              >
                                {p.position}
                                {isStarter ? ' · Inti' : ''}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* TANDANG (AWAY) */}
                  <div className="min-w-0 border border-indigo-200/80 rounded-xl p-2.5 sm:p-3 bg-indigo-50/25 space-y-2 sm:space-y-2.5">
                    <div className="flex items-center justify-between gap-2 pb-1.5 sm:pb-2 border-b border-indigo-200/60">
                      <div className="flex items-center gap-2 min-w-0">
                        {awayTeam && <TeamLogo team={awayTeam} size="sm" />}
                        <div className="min-w-0">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-indigo-700 leading-none">
                            Tim Tandang
                          </p>
                          <p className="font-display font-bold text-xs text-slate-900 truncate mt-0.5">
                            {awayTeam?.name ?? 'Tandang'}
                          </p>
                        </div>
                      </div>
                      <span className="font-mono tabular-nums font-bold text-sm sm:text-base text-indigo-800 shrink-0">
                        {selectedMatch.awayScore}
                      </span>
                    </div>

                    <div className="min-w-0">
                      <label className="block text-[11px] font-semibold text-indigo-900 mb-1">
                        Dropdown Pemain Tandang
                      </label>
                      <select
                        disabled={!canEditStats || statsSaving}
                        value={
                          awayRoster.some((p) => p.id === eventPlayerId) ? eventPlayerId : ''
                        }
                        onChange={(e) => {
                          const pid = e.target.value;
                          setEventPlayerId(pid);
                          const p = playerMap.get(pid);
                          if (p) {
                            setEventTeamId(p.teamId);
                            if (rapidLogMode) {
                              void handleQuickRecordEvent(p, eventType);
                            }
                          }
                        }}
                        className="w-full max-w-full min-w-0 rounded-lg border border-indigo-300 bg-white px-2.5 py-2 text-xs text-slate-900 disabled:opacity-50 truncate"
                      >
                        <option value="">-- Pilih Pemain {awayTeam?.shortName ?? 'Tandang'} --</option>
                        {awayRoster.map((p) => {
                          const isStarter = selectedMatch.awayLineup?.starters?.includes(p.id);
                          return (
                            <option key={p.id} value={p.id}>
                              #{p.jerseyNumber} {p.fullName} ({p.position}
                              {isStarter ? ' · Inti' : ''})
                            </option>
                          );
                        })}
                      </select>
                    </div>

                    {awayPlayers.length === 0 ? (
                      <p className="text-xs text-slate-500 py-3 sm:py-4 text-center">
                        Tidak ada pemain tandang ditemukan.
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 gap-1.5 max-h-48 sm:max-h-60 overflow-y-auto pr-0.5">
                        {awayPlayers.map((p) => {
                          const isSelected = eventPlayerId === p.id;
                          const isStarter = selectedMatch.awayLineup?.starters?.includes(p.id);
                          return (
                            <button
                              key={p.id}
                              type="button"
                              disabled={!canEditStats || statsSaving}
                              onClick={() => {
                                setEventPlayerId(p.id);
                                setEventTeamId(p.teamId);
                                if (rapidLogMode) {
                                  void handleQuickRecordEvent(p, eventType);
                                }
                              }}
                              className={`w-full min-w-0 px-2 sm:px-2.5 py-1.5 sm:py-2 rounded-lg border text-left flex items-center justify-between gap-1.5 sm:gap-2 text-[11px] sm:text-xs transition-colors cursor-pointer disabled:opacity-50 ${
                                isSelected
                                  ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                                  : 'bg-white text-slate-800 border-slate-200 hover:border-indigo-400 hover:bg-indigo-50/50'
                              }`}
                            >
                              <span className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                                <span
                                  className={`font-mono tabular-nums font-bold text-[10px] sm:text-[11px] w-6 sm:w-7 shrink-0 ${
                                    isSelected ? 'text-indigo-100' : 'text-indigo-700'
                                  }`}
                                >
                                  #{p.jerseyNumber}
                                </span>
                                <span className="font-semibold truncate">{p.fullName}</span>
                              </span>
                              <span
                                className={`text-[10px] font-mono shrink-0 ${
                                  isSelected ? 'text-indigo-100' : 'text-slate-500'
                                }`}
                              >
                                {p.position}
                                {isStarter ? ' · Inti' : ''}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                {/* Standard 2-Step Action Strip (Select Player -> Click 1 of 6 Event Buttons) */}
                {!rapidLogMode && (
                  <div className="pt-2 border-t border-slate-100 space-y-2 sm:space-y-2.5">
                    {(() => {
                      const activePlayer = eventPlayerId ? playerMap.get(eventPlayerId) : undefined;
                      const isHomePlayer = activePlayer?.teamId === selectedMatch.homeTeamId;
                      return (
                        <div className="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2 text-[11px] sm:text-xs">
                          <span className="text-slate-600 min-w-0 break-words">
                            {activePlayer ? (
                              <>
                                Pemain Terpilih:{' '}
                                <strong className="text-slate-900">
                                  #{activePlayer.jerseyNumber} {activePlayer.fullName}
                                </strong>{' '}
                                <span className="text-slate-400">·</span>{' '}
                                <span
                                  className={`font-semibold ${
                                    isHomePlayer ? 'text-emerald-700' : 'text-indigo-700'
                                  }`}
                                >
                                  {isHomePlayer ? 'Kandang' : 'Tandang'} ({teamMap.get(activePlayer.teamId)?.shortName})
                                </span>
                              </>
                            ) : (
                              'Klik salah satu pemain Kandang atau Tandang di atas, lalu pilih jenis event:'
                            )}
                          </span>
                          <span className="font-mono tabular-nums text-[11px] text-slate-500 shrink-0">
                            Menit {eventMinute}&apos;
                          </span>
                        </div>
                      );
                    })()}

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 sm:gap-2">
                      {EVENT_ACTIONS.map((act) => {
                        const activePlayer = eventPlayerId ? playerMap.get(eventPlayerId) : undefined;
                        return (
                          <button
                            key={act.type}
                            type="button"
                            disabled={!canEditStats || !activePlayer || statsSaving}
                            onClick={() => {
                              if (activePlayer) {
                                setEventType(act.type);
                                void handleQuickRecordEvent(activePlayer, act.type);
                              }
                            }}
                            className={`min-w-0 px-2 sm:px-3 py-2 sm:py-2.5 rounded-lg border text-[11px] sm:text-xs font-semibold cursor-pointer whitespace-nowrap truncate transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${act.btnClass}`}
                          >
                            {act.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Recorded Events Timeline (Newest First) */}
                <div className="pt-2 border-t border-slate-100 space-y-2">
                  <div className="flex items-center justify-between text-[11px] sm:text-xs">
                    <span className="font-semibold text-slate-700">
                      Riwayat Event Laga ({selectedMatch.events.length})
                    </span>
                    <span className="text-[10px] sm:text-[11px] text-slate-400">Terbaru di atas</span>
                  </div>

                  {selectedMatch.events.length === 0 ? (
                    <p className="text-xs text-slate-500 py-3 text-center">
                      Belum ada event tercatat pada pertandingan ini.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto">
                      {[...selectedMatch.events].reverse().map((ev) => {
                        const evPlayer = playerMap.get(ev.playerId);
                        const evTeam = teamMap.get(ev.teamId);
                        const isHomeSide = ev.teamId === selectedMatch.homeTeamId;
                        const evMeta = EVENT_ACTIONS.find((a) => a.type === ev.type);
                        return (
                          <div
                            key={ev.id}
                            className="py-2 flex items-center justify-between gap-2 text-[11px] sm:text-xs"
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1 sm:gap-1.5">
                                <strong className="font-mono tabular-nums text-slate-900">
                                  {ev.minute}&apos;
                                </strong>
                                <span className="text-slate-300">·</span>
                                <span className="font-semibold text-slate-900">
                                  {evMeta?.shortLabel ?? ev.type.replace('_', ' ')}
                                </span>
                                <span className="text-slate-300">·</span>
                                <span
                                  className={`font-semibold ${
                                    isHomeSide ? 'text-emerald-700' : 'text-indigo-700'
                                  }`}
                                >
                                  {isHomeSide ? 'Kandang' : 'Tandang'} ({evTeam?.shortName})
                                </span>
                                <span className="text-slate-300">·</span>
                                <span className="text-slate-800 truncate">
                                  {evPlayer
                                    ? `#${evPlayer.jerseyNumber} ${evPlayer.fullName}`
                                    : 'Pemain'}
                                </span>
                              </div>
                              {ev.note && (
                                <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                                  Catatan: {ev.note}
                                </p>
                              )}
                            </div>
                            {canEditStats && (
                              <button
                                type="button"
                                disabled={statsSaving}
                                onClick={() => handleUpdateMatchStats({ removeEventId: ev.id })}
                                className="text-red-600 hover:underline font-medium shrink-0 cursor-pointer disabled:opacity-50"
                              >
                                Hapus
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {statsFeedback && (
            <p className="text-xs font-semibold text-emerald-700">{statsFeedback}</p>
          )}
        </div>
      )}

      {/* TAB 3: FUT PLAYER CARD EDITOR */}
      {subTab === 'fut_editor' && futPreviewPlayer && (
        <div className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 md:p-6 grid lg:grid-cols-12 gap-4 sm:gap-6 items-start">
          <div className="lg:col-span-4 min-w-0 w-full flex flex-col items-center gap-3 sm:gap-4">
            <div className="w-full min-w-0">
              <label className="block text-[11px] sm:text-xs font-semibold text-slate-700 mb-1">Pilih Pemain</label>
              <select
                value={futSelectedPlayer?.id ?? ''}
                onChange={(e) => handleSelectFutPlayer(e.target.value)}
                className="w-full max-w-full min-w-0 rounded-lg border border-slate-300 px-2.5 sm:px-3 py-2 text-xs sm:text-sm bg-white truncate"
              >
                {state.players.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.fullName} ({teamMap.get(p.teamId)?.shortName} · {p.position})
                  </option>
                ))}
              </select>
            </div>
            <FutCard player={futPreviewPlayer} team={teamMap.get(futPreviewPlayer.teamId)} showDownload />
          </div>

          <div className="lg:col-span-8 min-w-0 w-full space-y-3.5 sm:space-y-5">
            {!canEditStats && (
              <div className="p-3 sm:p-3.5 rounded-xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 text-xs text-amber-900">
                <span>Masuk sebagai <strong>Tim Statistik</strong> atau <strong>Admin</strong> untuk mengubah rating FUT pemain.</span>
                <button
                  type="button"
                  onClick={onOpenLogin}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-semibold cursor-pointer"
                >
                  Masuk
                </button>
              </div>
            )}

            <div className="min-w-0">
              <label className="block text-[11px] sm:text-xs font-semibold text-slate-700 mb-1.5 sm:mb-2">Tier Kartu FUT</label>
              <div className="grid grid-cols-4 sm:flex sm:flex-wrap gap-1.5 sm:gap-2">
                {(['gold', 'emerald', 'totw', 'icon'] as const).map((tier) => (
                  <button
                    key={tier}
                    type="button"
                    disabled={!canEditStats}
                    onClick={() => setFutTier(tier)}
                    className={`min-w-0 px-1.5 sm:px-3.5 py-2 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold border cursor-pointer disabled:opacity-60 text-center truncate transition-colors ${
                      futTier === tier
                        ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {tier.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:gap-4">
              {(futSelectedPlayer.position === 'GK'
                ? [
                    { key: 'pac', label: 'DIV (Diving)' },
                    { key: 'sho', label: 'HAN (Handling)' },
                    { key: 'pas', label: 'KIC (Kicking)' },
                    { key: 'dri', label: 'REF (Reflexes)' },
                    { key: 'def', label: 'SPD (Speed)' },
                    { key: 'phy', label: 'POS (Positioning)' },
                  ]
                : [
                    { key: 'pac', label: 'PAC (Pace)' },
                    { key: 'sho', label: 'SHO (Shooting)' },
                    { key: 'pas', label: 'PAS (Passing)' },
                    { key: 'dri', label: 'DRI (Dribbling)' },
                    { key: 'def', label: 'DEF (Defending)' },
                    { key: 'phy', label: 'PHY (Physical)' },
                  ]
              ).map((attr) => {
                const k = attr.key as keyof Player['fut']['attributes'];
                return (
                  <div key={attr.key} className="min-w-0 border border-slate-200 rounded-xl p-2.5 sm:p-3 bg-slate-50/40">
                    <div className="flex items-center justify-between gap-1 text-[10px] sm:text-xs font-semibold mb-1.5">
                      <span className="text-slate-700 truncate min-w-0">{attr.label}</span>
                      <span className="font-mono text-emerald-700 shrink-0 tabular-nums">{futAttrs[k]}</span>
                    </div>
                    <input
                      type="range"
                      min={45}
                      max={99}
                      disabled={!canEditStats}
                      value={futAttrs[k]}
                      onChange={(e) => setFutAttrs({ ...futAttrs, [k]: Number(e.target.value) })}
                      className="w-full accent-emerald-600 cursor-pointer"
                    />
                  </div>
                );
              })}
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4 pt-1 sm:pt-2">
              <p className="text-xs text-slate-600">
                Overall Rating (OVR) otomatis:{' '}
                <strong className="font-mono text-sm sm:text-base text-slate-900">{futPreviewPlayer.fut.ovr}</strong>
              </p>
              <button
                type="button"
                disabled={!canEditStats || statsSaving}
                onClick={handleSaveFut}
                className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs sm:text-sm font-semibold cursor-pointer text-center"
              >
                Simpan Atribut FUT
              </button>
            </div>
            {statsFeedback && <p className="text-xs font-semibold text-emerald-700">{statsFeedback}</p>}
          </div>
        </div>
      )}

      {/* Team Performance Charts Showcase */}
      <section className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 md:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">Grafik Performa & Tren Antar Laga Tim</h2>
            <p className="text-[11px] sm:text-xs text-slate-500">Efektivitas serangan, soliditas pertahanan, akurasi passing, transisi, dan disiplin</p>
          </div>
          <select
            value={focusTeam?.id ?? ''}
            onChange={(e) => setFocusTeamId(e.target.value)}
            className="w-full sm:w-auto rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
          >
            {state.teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>

        {focusTeam && (
          <div className="grid md:grid-cols-2 gap-4 sm:gap-6 items-center pt-1 sm:pt-2">
            <div className="border border-slate-200 rounded-xl p-3.5 sm:p-4">
              <h3 className="font-display font-bold text-sm text-slate-800 mb-2">Radar Performa Terkini</h3>
              {focusTeam.performanceHistory.length > 0 && (
                <TeamRadarChart
                  metrics={[
                    { label: 'Serangan', value: focusTeam.performanceHistory.at(-1)!.attackEff },
                    { label: 'Pertahanan', value: focusTeam.performanceHistory.at(-1)!.defenseSolid },
                    { label: 'Passing', value: focusTeam.performanceHistory.at(-1)!.passAcc },
                    { label: 'Transisi', value: focusTeam.performanceHistory.at(-1)!.transition },
                    { label: 'Disiplin', value: focusTeam.performanceHistory.at(-1)!.discipline },
                  ]}
                />
              )}
            </div>
            <div className="border border-slate-200 rounded-xl p-3.5 sm:p-4">
              <h3 className="font-display font-bold text-sm text-slate-800 mb-3">Tren Perkembangan Laga</h3>
              <TeamTrendChart history={focusTeam.performanceHistory} />
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
