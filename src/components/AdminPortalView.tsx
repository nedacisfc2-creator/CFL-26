import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  Bell,
  Calendar,
  Camera,
  Check,
  Clock,
  Cloud,
  Copy,
  Download,
  Image as ImageIcon,
  KeyRound,
  Layout,
  Lock,
  Palette,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Sparkles,
  Trash2,
  Trophy,
  Upload,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import type {
  AdminAccountView,
  AppBrandingSettings,
  AuthSession,
  GroupLegMode,
  PublicTournamentState,
  Team,
  TournamentFormat,
} from '../types';
import {
  addDaysToIsoDate,
  computeMatchEndTime,
  computeStandings,
  formatMinutesToHHMM,
  parseTimeToMinutes,
  resizeImageFileToDataUrl,
} from '../utils/tournament';
import { loadAdminAccessAccountsFromFirestore } from '../services/firestoreSync';
import { JerseySvg } from './JerseySvg';
import { TeamLogo } from './TeamLogo';
import { CLOUD_ADMIN_TOKEN, isApiUnavailableError, safeReadJson } from '../utils/api';
import { downloadScheduleA4Pdf } from '../utils/schedulePdf';

interface AdminPortalViewProps {
  state: PublicTournamentState;
  session: AuthSession | null;
  token: string | null;
  onOpenLogin: () => void;
  onRefreshState: () => void;
  cloudConnected?: boolean;
  cloudSyncing?: boolean;
  onSyncToCloud?: () => Promise<void>;
  onConnectGoogleCloud?: () => Promise<void>;
  onSyncAccessAccounts?: (accounts: AdminAccountView[]) => Promise<void>;
  onCloudSaveState?: (nextState: PublicTournamentState) => Promise<void>;
}

interface FlyerSpec {
  kicker: string;
  headline: string;
  subheadline: string;
  highlightBadge: string;
  callToAction: string;
  captionSosmed: string;
  palette: {
    bgPrimary: string;
    bgSecondary: string;
    accentColor: string;
  };
}

export const AdminPortalView: React.FC<AdminPortalViewProps> = ({
  state,
  session,
  token,
  onOpenLogin,
  onRefreshState,
  cloudConnected = false,
  cloudSyncing = false,
  onSyncToCloud,
  onConnectGoogleCloud,
  onSyncAccessAccounts,
  onCloudSaveState,
}) => {
  const isAdmin = session?.role === 'admin';
  const canUseCloudFallback = Boolean(cloudConnected && onCloudSaveState);
  const isCloudDirect = token === CLOUD_ADMIN_TOKEN;
  const [tab, setTab] = useState<'settings' | 'branding' | 'matches' | 'accounts' | 'flyer' | 'media'>('settings');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isExportingSchedulePdf, setIsExportingSchedulePdf] = useState(false);

  const defaultBranding: AppBrandingSettings = {
    appName: 'FutsalPro CFL',
    appShortTagline: 'Official Tournament Hub',
    headerTitle: 'FutsalPro CFL',
    headerLogoUrl: '',
    headerShowLogo: true,
    headerAccentColor: '#059669',
    heroImageUrl: '',
    footerTitle: `${state.settings.name} · ${state.settings.venue}`,
    footerDescription: 'FutsalPro Youth Analytics & Tournament Hub',
    footerCopyright: '© 2026 Panitia Resmi Ciamis Futsal League',
    footerLogoUrl: '',
    footerShowLogo: true,
    organizerName: 'Asosiasi Futsal Kabupaten Ciamis & Panitia CFL',
    footerContactPhone: '',
    footerContactEmail: '',
    socialInstagram: '',
  };

  // Settings form
  const [tName, setTName] = useState(state.settings.name);
  const [tSub, setTSub] = useState(state.settings.subtitle);
  const [tSeason, setTSeason] = useState(state.settings.season);
  const [tVenue, setTVenue] = useState(state.settings.venue);
  const [tFormat, setTFormat] = useState<TournamentFormat>(state.settings.format);
  const [tGroupLegMode, setTGroupLegMode] = useState<GroupLegMode>(state.settings.groupLegMode ?? 'single');
  const [tHalfDuration, setTHalfDuration] = useState<number>(state.settings.halfDurationMinutes ?? 20);
  const [tHalftime, setTHalftime] = useState<number>(state.settings.halftimeMinutes ?? 5);
  const [tMatchBreak, setTMatchBreak] = useState<number>(state.settings.matchBreakMinutes ?? 10);
  const [tStartDate, setTStartDate] = useState<string>(state.settings.scheduleStartDate ?? '2026-12-10');
  const [tStartTime, setTStartTime] = useState<string>(state.settings.scheduleStartTime ?? '08:00');
  const [tLeg2StartDate, setTLeg2StartDate] = useState<string>(state.settings.leg2StartDate ?? '2026-12-17');
  const [tLeg2StartTime, setTLeg2StartTime] = useState<string>(state.settings.leg2StartTime ?? '08:00');
  const [tLeg2HalfDuration, setTLeg2HalfDuration] = useState<number>(
    state.settings.leg2HalfDurationMinutes ?? state.settings.halfDurationMinutes ?? 20
  );
  const [replaceExistingSchedule, setReplaceExistingSchedule] = useState<boolean>(true);
  const [confirmMatchesAction, setConfirmMatchesAction] = useState<'reset' | 'deleteAll' | null>(null);
  const [tTicketing, setTTicketing] = useState(state.settings.ticketingEnabled);
  const [tAwards, setTAwards] = useState(state.settings.awards);
  const [tBranding, setTBranding] = useState<AppBrandingSettings>(
    state.settings.branding ? { ...defaultBranding, ...state.settings.branding } : defaultBranding
  );
  const [brandingSaving, setBrandingSaving] = useState(false);

  // New team form & Team list management
  const [newTeamName, setNewTeamName] = useState('');
  const [newTeamShort, setNewTeamShort] = useState('');
  const [newTeamGroup, setNewTeamGroup] = useState('Grup A');
  const [newTeamCoach, setNewTeamCoach] = useState('');
  const [teamSearch, setTeamSearch] = useState('');
  const [editingTeamId, setEditingTeamId] = useState<string | null>(null);
  const [editTeamForm, setEditTeamForm] = useState({
    name: '',
    shortName: '',
    group: 'Grup A',
    coachName: '',
    schoolAddress: '',
    foundedYear: 2000,
    fairPlayPoints: 95,
  });
  const [confirmDeleteTeamId, setConfirmDeleteTeamId] = useState<string | null>(null);
  const [teamActionLoading, setTeamActionLoading] = useState(false);

  // New match form
  const [mRound, setMRound] = useState('Perempat Final');
  const [mHome, setMHome] = useState(state.teams[0]?.id ?? '');
  const [mAway, setMAway] = useState(state.teams[1]?.id ?? '');
  const [mDate, setMDate] = useState('2026-12-06');
  const [mTime, setMTime] = useState('14:00');

  // Accounts
  const [accounts, setAccounts] = useState<AdminAccountView[]>([]);
  const [accRole, setAccRole] = useState<'team' | 'ticketing' | 'stats'>('team');
  const [accTeamId, setAccTeamId] = useState(state.teams[0]?.id ?? '');
  const [accLabel, setAccLabel] = useState('');
  const [accCode, setAccCode] = useState('');

  // Gallery & Notifications
  const [galTitle, setGalTitle] = useState('');
  const [galDay, setGalDay] = useState('Hari 4 · Semifinal');
  const [galCaption, setGalCaption] = useState('');
  const [galImage, setGalImage] = useState('');
  const [notifTeam, setNotifTeam] = useState('ALL');
  const [notifTitle, setNotifTitle] = useState('');
  const [notifMsg, setNotifMsg] = useState('');

  // Flyer & Banner Studio AI
  const [flyerTemplate, setFlyerTemplate] = useState<'matchday' | 'standings' | 'ticket_promo' | 'mvp_spotlight'>('matchday');
  const [flyerRatio, setFlyerRatio] = useState<'feed' | 'story' | 'banner'>('feed');
  const [flyerMatchId, setFlyerMatchId] = useState(state.matches[0]?.id ?? '');
  const [flyerNotes, setFlyerNotes] = useState('');
  const [flyerLoading, setFlyerLoading] = useState(false);
  const [flyerSpec, setFlyerSpec] = useState<FlyerSpec>({
    kicker: 'CIAMIS FUTSAL LEAGUE 2026',
    headline: 'DUEL PENENTUAN JUARA GRUP A',
    subheadline: 'Saksikan aksi talenta futsal pelajar terbaik Kabupaten Ciamis secara langsung di GOR GGT.',
    highlightBadge: 'LIVE DI GOR GALUH TARUNA',
    callToAction: 'Dapatkan Tiket Resmi di Loket Arena!',
    captionSosmed: 'Pertandingan panas Ciamis Futsal League 2026 segera dimulai! Dukung sekolah kebanggaanmu di GOR Gelanggang Galuh Taruna. #CiamisFutsalLeague #FutsalPelajarCiamis #CFL2026',
    palette: { bgPrimary: '#064e3b', bgSecondary: '#0f172a', accentColor: '#10b981' },
  });
  const flyerCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const teamMap = useMemo(() => new Map(state.teams.map((t) => [t.id, t])), [state.teams]);
  const standings = useMemo(() => computeStandings(state.teams, state.matches, state.settings), [state]);

  const loadAccounts = async (): Promise<AdminAccountView[]> => {
    if (!token || !isAdmin) return [];
    const fallbackCloudAccounts = async () => {
      const list = await loadAdminAccessAccountsFromFirestore();
      setAccounts(list);
      return list;
    };
    if (isCloudDirect) {
      try {
        return await fallbackCloudAccounts();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat daftar akun dari Cloud.');
        return [];
      }
    }
    try {
      const res = await fetch('/api/admin/accounts', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 404 || res.status >= 502) {
        return await fallbackCloudAccounts();
      }
      if (res.ok) {
        const data = await safeReadJson<{ accounts?: AdminAccountView[] }>(res);
        const list = data.accounts || [];
        setAccounts(list);
        return list;
      }
    } catch (err) {
      if (isApiUnavailableError(err) && cloudConnected) {
        return await fallbackCloudAccounts().catch(() => []);
      }
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat daftar akun.');
    }
    return [];
  };

  useEffect(() => {
    setTName(state.settings.name);
    setTSub(state.settings.subtitle);
    setTSeason(state.settings.season);
    setTVenue(state.settings.venue);
    setTFormat(state.settings.format);
    setTGroupLegMode(state.settings.groupLegMode ?? 'single');
    setTHalfDuration(state.settings.halfDurationMinutes ?? 20);
    setTHalftime(state.settings.halftimeMinutes ?? 5);
    setTMatchBreak(state.settings.matchBreakMinutes ?? 10);
    setTStartDate(state.settings.scheduleStartDate ?? '2026-12-10');
    setTStartTime(state.settings.scheduleStartTime ?? '08:00');
    setTLeg2StartDate(state.settings.leg2StartDate ?? '2026-12-17');
    setTLeg2StartTime(state.settings.leg2StartTime ?? '08:00');
    setTLeg2HalfDuration(
      state.settings.leg2HalfDurationMinutes ?? state.settings.halfDurationMinutes ?? 20
    );
    setTTicketing(state.settings.ticketingEnabled);
    setTAwards(state.settings.awards);
    if (state.settings.branding) {
      setTBranding({ ...defaultBranding, ...state.settings.branding });
    }
  }, [state.settings]);

  useEffect(() => {
    if (isAdmin && tab === 'accounts') {
      loadAccounts();
    }
  }, [isAdmin, tab]);

  useEffect(() => {
    if (state.teams.length > 0) {
      if (!state.teams.some((t) => t.id === mHome)) setMHome(state.teams[0].id);
      if (!state.teams.some((t) => t.id === mAway)) setMAway((state.teams[1] ?? state.teams[0]).id);
      if (!state.teams.some((t) => t.id === accTeamId)) setAccTeamId(state.teams[0].id);
    } else {
      setMHome('');
      setMAway('');
      setAccTeamId('');
    }
  }, [state.teams, mHome, mAway, accTeamId]);

  const filteredTeams = useMemo(() => {
    const q = teamSearch.trim().toLowerCase();
    if (!q) return state.teams;
    return state.teams.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.shortName.toLowerCase().includes(q) ||
        t.group.toLowerCase().includes(q) ||
        t.coachName.toLowerCase().includes(q)
    );
  }, [state.teams, teamSearch]);

  const playerCountByTeam = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of state.players) {
      map.set(p.teamId, (map.get(p.teamId) ?? 0) + 1);
    }
    return map;
  }, [state.players]);

  const schedulePreview = useMemo(() => {
    const n = state.teams.length;
    let leg1Matches = 0;
    let leg2Matches = 0;
    const isTwoLeg =
      tGroupLegMode === 'home_away' &&
      (tFormat === 'league' ||
        tFormat === 'round_robin' ||
        tFormat === 'group_only' ||
        tFormat === 'group_knockout');

    if (n >= 2) {
      if (tFormat === 'league' || tFormat === 'round_robin') {
        leg1Matches = (n * (n - 1)) / 2;
        leg2Matches = isTwoLeg ? leg1Matches : 0;
      } else if (tFormat === 'group_only' || tFormat === 'group_knockout') {
        const counts = new Map<string, number>();
        for (const t of state.teams) counts.set(t.group, (counts.get(t.group) ?? 0) + 1);
        for (const gCount of counts.values()) {
          leg1Matches += (gCount * (gCount - 1)) / 2;
        }
        leg2Matches = isTwoLeg ? leg1Matches : 0;
      } else {
        leg1Matches = Math.floor(n / 2);
      }
    }

    const totalMatches = leg1Matches + leg2Matches;
    const halfDur = Math.max(5, Math.min(60, Math.round(Number(tHalfDuration) || 20)));
    const leg2HalfDur = Math.max(5, Math.min(60, Math.round(Number(tLeg2HalfDuration) || halfDur)));
    const halftime = Math.max(0, Math.min(30, Math.round(Number(tHalftime) || 0)));
    const breakMins = Math.max(0, Math.min(60, Math.round(Number(tMatchBreak) || 0)));
    const matchDuration = halfDur * 2 + halftime;
    const leg2MatchDuration = leg2HalfDur * 2 + halftime;
    const dailyCutoffMins = 21 * 60;

    const simulateLeg = (count: number, legBaseDate: string, legStartStr: string, dur: number) => {
      const startMins = parseTimeToMinutes(legStartStr, 480);
      const dailyEndMins = Math.max(startMins + dur, dailyCutoffMins);
      let dayOffset = 0;
      let cur = startMins;
      let onDay = 0;
      let lastEndMins = startMins + dur;
      for (let i = 0; i < count; i++) {
        if (onDay > 0 && cur + dur > dailyEndMins) {
          dayOffset += 1;
          cur = startMins;
          onDay = 0;
        }
        lastEndMins = cur + dur;
        cur += dur + breakMins;
        onDay += 1;
      }
      return {
        days: count > 0 ? dayOffset + 1 : 0,
        lastDate: addDaysToIsoDate(legBaseDate, dayOffset),
        lastEndTime: count > 0 ? formatMinutesToHHMM(lastEndMins) : legStartStr,
      };
    };

    const leg1Sim = simulateLeg(leg1Matches, tStartDate, tStartTime, matchDuration);
    const leg2Sim =
      leg2Matches > 0 ? simulateLeg(leg2Matches, tLeg2StartDate, tLeg2StartTime, leg2MatchDuration) : null;

    return {
      totalMatches,
      matchDuration,
      leg2MatchDuration,
      totalDays: leg1Sim.days + (leg2Sim?.days ?? 0),
      lastDate: leg2Sim ? leg2Sim.lastDate : leg1Sim.lastDate,
      lastEndTime: leg2Sim ? leg2Sim.lastEndTime : leg1Sim.lastEndTime,
    };
  }, [
    state.teams,
    tFormat,
    tGroupLegMode,
    tHalfDuration,
    tLeg2HalfDuration,
    tHalftime,
    tMatchBreak,
    tStartDate,
    tStartTime,
    tLeg2StartDate,
    tLeg2StartTime,
  ]);

  // Render HD Canvas Flyer whenever spec/ratio/match changes
  useEffect(() => {
    const canvas = flyerCanvasRef.current;
    if (!canvas || tab !== 'flyer') return;
    const dims =
      flyerRatio === 'story'
        ? { w: 1080, h: 1920 }
        : flyerRatio === 'banner'
        ? { w: 1200, h: 628 }
        : { w: 1080, h: 1350 };
    canvas.width = dims.w;
    canvas.height = dims.h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { bgPrimary, bgSecondary, accentColor } = flyerSpec.palette;
    const grad = ctx.createLinearGradient(0, 0, dims.w, dims.h);
    grad.addColorStop(0, bgPrimary || '#064e3b');
    grad.addColorStop(1, bgSecondary || '#0f172a');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, dims.w, dims.h);

    // Subtle geometric futsal court lines
    ctx.strokeStyle = 'rgba(255,255,255,0.1)';
    ctx.lineWidth = 4;
    ctx.strokeRect(44, 44, dims.w - 88, dims.h - 88);
    ctx.beginPath();
    ctx.arc(dims.w / 2, dims.h / 2, Math.min(dims.w, dims.h) * 0.22, 0, Math.PI * 2);
    ctx.stroke();

    // Accent top bar
    ctx.fillStyle = accentColor || '#10b981';
    ctx.fillRect(44, 44, dims.w - 88, 12);

    // Kicker
    ctx.fillStyle = accentColor || '#34d399';
    ctx.font = '700 28px Outfit, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(flyerSpec.kicker.toUpperCase(), dims.w / 2, dims.h * 0.14);

    // Headline wrapped
    ctx.fillStyle = '#ffffff';
    const headFontSize = flyerRatio === 'banner' ? 54 : 68;
    ctx.font = `800 ${headFontSize}px Outfit, sans-serif`;
    const words = flyerSpec.headline.toUpperCase().split(' ');
    const lines: string[] = [];
    let cur = '';
    for (const w of words) {
      const test = cur ? `${cur} ${w}` : w;
      if (ctx.measureText(test).width > dims.w - 160) {
        lines.push(cur);
        cur = w;
      } else {
        cur = test;
      }
    }
    if (cur) lines.push(cur);
    let yCursor = dims.h * 0.24;
    for (const line of lines.slice(0, 3)) {
      ctx.fillText(line, dims.w / 2, yCursor);
      yCursor += headFontSize * 1.15;
    }

    // Center Content Block based on template
    const match = state.matches.find((m) => m.id === flyerMatchId) || state.matches[0];
    const home = match ? teamMap.get(match.homeTeamId) : undefined;
    const away = match ? teamMap.get(match.awayTeamId) : undefined;

    if (flyerTemplate === 'matchday' && match && home && away) {
      const boxY = flyerRatio === 'banner' ? dims.h * 0.48 : dims.h * 0.44;
      const boxH = flyerRatio === 'banner' ? 190 : 320;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
      ctx.beginPath();
      ctx.roundRect(80, boxY, dims.w - 160, boxH, 28);
      ctx.fill();
      ctx.strokeStyle = accentColor || '#10b981';
      ctx.lineWidth = 3;
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.font = `800 ${flyerRatio === 'banner' ? 38 : 46}px Outfit, sans-serif`;
      ctx.fillText(`${home.shortName}   VS   ${away.shortName}`, dims.w / 2, boxY + boxH * 0.42);
      ctx.font = '600 24px Plus Jakarta Sans, sans-serif';
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText(`${home.name} vs ${away.name}`, dims.w / 2, boxY + boxH * 0.64);
      ctx.fillStyle = accentColor || '#34d399';
      ctx.font = '700 26px JetBrains Mono, monospace';
      ctx.fillText(`${match.date} · ${match.time} WIB · ${match.roundLabel}`, dims.w / 2, boxY + boxH * 0.84);
    } else if (flyerTemplate === 'standings') {
      const boxY = flyerRatio === 'banner' ? dims.h * 0.45 : dims.h * 0.42;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
      ctx.beginPath();
      ctx.roundRect(90, boxY, dims.w - 180, flyerRatio === 'banner' ? 230 : 420, 24);
      ctx.fill();
      ctx.textAlign = 'left';
      standings.slice(0, 4).forEach((row, idx) => {
        const ry = boxY + 65 + idx * (flyerRatio === 'banner' ? 45 : 85);
        ctx.fillStyle = '#ffffff';
        ctx.font = '700 28px Outfit, sans-serif';
        ctx.fillText(`${idx + 1}. ${row.teamName}`, 130, ry);
        ctx.textAlign = 'right';
        ctx.fillStyle = accentColor || '#34d399';
        ctx.font = '700 28px JetBrains Mono, monospace';
        ctx.fillText(`${row.points} PTS`, dims.w - 130, ry);
        ctx.textAlign = 'left';
      });
      ctx.textAlign = 'center';
    } else {
      const boxY = flyerRatio === 'banner' ? dims.h * 0.52 : dims.h * 0.48;
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.beginPath();
      ctx.roundRect(100, boxY, dims.w - 200, 220, 24);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 34px Outfit, sans-serif';
      ctx.fillText(flyerSpec.highlightBadge.toUpperCase(), dims.w / 2, boxY + 95);
      ctx.font = '500 24px Plus Jakarta Sans, sans-serif';
      ctx.fillStyle = '#e2e8f0';
      ctx.fillText(state.settings.venue, dims.w / 2, boxY + 150);
    }

    // Subheadline & Footer CTA
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '500 24px Plus Jakarta Sans, sans-serif';
    ctx.fillText(flyerSpec.subheadline.slice(0, 74), dims.w / 2, dims.h * 0.82);

    ctx.fillStyle = accentColor || '#10b981';
    ctx.beginPath();
    ctx.roundRect(dims.w / 2 - 260, dims.h * 0.86, 520, 64, 16);
    ctx.fill();
    ctx.fillStyle = '#0f172a';
    ctx.font = '800 24px Outfit, sans-serif';
    ctx.fillText(flyerSpec.callToAction.slice(0, 42), dims.w / 2, dims.h * 0.86 + 40);
  }, [flyerSpec, flyerRatio, flyerTemplate, flyerMatchId, tab, state.matches, state.settings.venue, standings, teamMap]);

  if (!isAdmin) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-5 sm:p-8 md:p-12 text-center max-w-xl mx-auto my-4 sm:my-8 space-y-4">
        <Lock className="w-9 h-9 sm:w-10 sm:h-10 text-slate-800 mx-auto" />
        <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900">Panel Kontrol Penuh Admin Turnamen</h2>
        <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
          Masuk menggunakan kode akses Admin CFL untuk mengelola format turnamen, jadwal, skor, akun tim & tiketing, mengaktifkan/menonaktifkan penjualan tiket, serta membuat banner/flyer media sosial AI.
        </p>
        <button
          type="button"
          onClick={onOpenLogin}
          className="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold cursor-pointer"
        >
          Masuk Panel Admin
        </button>
      </div>
    );
  }

  const showMsg = (msg: string) => {
    setFeedback(msg);
    setErrorMsg(null);
  };

  const commitCloudPatch = async (
    updater: (prev: PublicTournamentState) => PublicTournamentState,
    successMessage: string
  ) => {
    if (!onCloudSaveState) {
      throw new Error('Server API belum aktif di URL ini. Hubungkan Google Cloud Admin untuk menyimpan.');
    }
    const nextState = updater(state);
    await onCloudSaveState(nextState);
    showMsg(successMessage);
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    const settingsPayload = {
      name: tName,
      subtitle: tSub,
      venue: tVenue,
      format: tFormat,
      groupLegMode: tGroupLegMode,
      halfDurationMinutes: tHalfDuration,
      halftimeMinutes: tHalftime,
      matchBreakMinutes: tMatchBreak,
      scheduleStartDate: tStartDate,
      scheduleStartTime: tStartTime,
      leg2StartDate: tLeg2StartDate,
      leg2StartTime: tLeg2StartTime,
      leg2HalfDurationMinutes: tLeg2HalfDuration,
      ticketingEnabled: tTicketing,
      awards: tAwards,
    };
    const saveToCloud = () =>
      commitCloudPatch(
        (prev) => ({
          ...prev,
          settings: { ...prev.settings, ...settingsPayload },
        }),
        'Pengaturan turnamen, format kompetisi, waktu laga & status penjualan tiket diperbarui di Cloud.'
      );
    try {
      if (isCloudDirect) {
        await saveToCloud();
        return;
      }
      const res = await fetch('/api/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(settingsPayload),
      });
      if ((res.status === 404 || res.status >= 502) && canUseCloudFallback) {
        await saveToCloud();
        return;
      }
      if (!res.ok) {
        const data = await safeReadJson<{ error?: string }>(res).catch(() => ({ error: undefined }));
        setErrorMsg(data.error || 'Gagal menyimpan pengaturan turnamen.');
        return;
      }
      showMsg('Pengaturan turnamen, format kompetisi, waktu laga & status penjualan tiket diperbarui.');
      onRefreshState();
    } catch (err) {
      if (isApiUnavailableError(err) && canUseCloudFallback) {
        await saveToCloud().catch((e2) =>
          setErrorMsg(e2 instanceof Error ? e2.message : 'Gagal menyimpan ke Cloud.')
        );
        return;
      }
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan turnamen.');
    }
  };

  const handleClearAllAwards = async () => {
    const emptyAwards = {
      mvpPlayerId: '',
      topScorerPlayerId: '',
      bestGkPlayerId: '',
      fairPlayTeamId: '',
      best5: {
        gk: '',
        anchor: '',
        flank1: '',
        flank2: '',
        pivot: '',
      },
    };
    setTAwards(emptyAwards);
    if (!token) return;
    const saveToCloud = () =>
      commitCloudPatch(
        (prev) => ({
          ...prev,
          settings: { ...prev.settings, awards: emptyAwards },
        }),
        'Penghargaan & Best 5 Futsal dikosongkan di Cloud (belum ada hasil).'
      );
    try {
      if (isCloudDirect) {
        await saveToCloud();
        return;
      }
      const res = await fetch('/api/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ awards: emptyAwards }),
      });
      if ((res.status === 404 || res.status >= 502) && canUseCloudFallback) {
        await saveToCloud();
        return;
      }
      if (!res.ok) {
        const data = await safeReadJson<{ error?: string }>(res).catch(() => ({ error: undefined }));
        setErrorMsg(data.error || 'Gagal mengosongkan penghargaan.');
        return;
      }
      showMsg('Penghargaan & Best 5 Futsal dikosongkan (belum ada hasil).');
      onRefreshState();
    } catch (err) {
      if (isApiUnavailableError(err) && canUseCloudFallback) {
        await saveToCloud().catch((e2) =>
          setErrorMsg(e2 instanceof Error ? e2.message : 'Gagal menyimpan ke Cloud.')
        );
        return;
      }
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengosongkan penghargaan.');
    }
  };

  const handleSaveBranding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setBrandingSaving(true);
    const saveToCloud = () =>
      commitCloudPatch(
        (prev) => ({
          ...prev,
          settings: { ...prev.settings, season: tSeason, branding: tBranding },
        }),
        'Pengaturan aplikasi, header, footer, dan logo berhasil disimpan ke Cloud.'
      );
    try {
      if (isCloudDirect) {
        await saveToCloud();
        return;
      }
      const res = await fetch('/api/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          season: tSeason,
          branding: tBranding,
        }),
      });
      if ((res.status === 404 || res.status >= 502) && canUseCloudFallback) {
        await saveToCloud();
        return;
      }
      if (!res.ok) {
        const data = await safeReadJson<{ error?: string }>(res).catch(() => ({ error: undefined }));
        setErrorMsg(data.error || 'Gagal menyimpan pengaturan aplikasi.');
        return;
      }
      showMsg('Pengaturan aplikasi, header, footer, dan logo berhasil disimpan.');
      onRefreshState();
    } catch (err) {
      if (isApiUnavailableError(err) && canUseCloudFallback) {
        await saveToCloud().catch((e2) =>
          setErrorMsg(e2 instanceof Error ? e2.message : 'Gagal menyimpan ke Cloud.')
        );
        return;
      }
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan aplikasi.');
    } finally {
      setBrandingSaving(false);
    }
  };

  const handleResetBranding = async () => {
    const resetVal: AppBrandingSettings = {
      appName: 'FutsalPro CFL',
      appShortTagline: 'Official Tournament Hub',
      headerTitle: 'FutsalPro CFL',
      headerLogoUrl: '',
      headerShowLogo: true,
      headerAccentColor: '#059669',
      heroImageUrl: '',
      footerTitle: `${state.settings.name} · ${state.settings.venue}`,
      footerDescription: 'FutsalPro Youth Analytics & Tournament Hub',
      footerCopyright: '© 2026 Panitia Resmi Ciamis Futsal League',
      footerLogoUrl: '',
      footerShowLogo: true,
      organizerName: 'Asosiasi Futsal Kabupaten Ciamis & Panitia CFL',
      footerContactPhone: '',
      footerContactEmail: '',
      socialInstagram: '',
    };
    setTBranding(resetVal);
    if (!token) return;
    const saveToCloud = () =>
      commitCloudPatch(
        (prev) => ({
          ...prev,
          settings: { ...prev.settings, branding: resetVal },
        }),
        'Pengaturan tampilan aplikasi dikembalikan ke setelan bawaan di Cloud.'
      );
    try {
      if (isCloudDirect) {
        await saveToCloud();
        return;
      }
      const res = await fetch('/api/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ branding: resetVal }),
      });
      if ((res.status === 404 || res.status >= 502) && canUseCloudFallback) {
        await saveToCloud();
        return;
      }
      if (!res.ok) {
        const data = await safeReadJson<{ error?: string }>(res).catch(() => ({ error: undefined }));
        setErrorMsg(data.error || 'Gagal mereset pengaturan tampilan aplikasi.');
        return;
      }
      showMsg('Pengaturan tampilan aplikasi dikembalikan ke setelan bawaan.');
      onRefreshState();
    } catch (err) {
      if (isApiUnavailableError(err) && canUseCloudFallback) {
        await saveToCloud().catch((e2) =>
          setErrorMsg(e2 instanceof Error ? e2.message : 'Gagal mereset di Cloud.')
        );
        return;
      }
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mereset pengaturan tampilan aplikasi.');
    }
  };

  const handleAddTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    const saveToCloud = async () => {
      const cleanName = newTeamName.trim();
      const cleanShort = (newTeamShort.trim() || cleanName.slice(0, 4)).toUpperCase();
      if (cleanName.length < 2) {
        throw new Error('Nama tim minimal 2 karakter.');
      }
      const newTeam: Team = {
        id: `team-${Date.now()}`,
        name: cleanName,
        shortName: cleanShort,
        group: newTeamGroup.trim() || 'Grup A',
        coachName: newTeamCoach.trim() || 'Pelatih Tim',
        schoolAddress: 'Kabupaten Ciamis',
        foundedYear: 2010,
        logoUrl: '',
        formation: '1-2-1',
        tacticalNotes: '',
        jerseys: {
          home: { template: 'solid', primaryColor: '#059669', secondaryColor: '#ffffff', accentColor: '#10b981' },
          away: { template: 'sash', primaryColor: '#0f172a', secondaryColor: '#ffffff', accentColor: '#38bdf8' },
        },
        fairPlayPoints: 95,
        performanceHistory: [],
      };
      await commitCloudPatch(
        (prev) => ({ ...prev, teams: [...prev.teams, newTeam] }),
        `Tim ${newTeam.name} berhasil ditambahkan ke Cloud.`
      );
      setNewTeamName('');
      setNewTeamShort('');
      setNewTeamCoach('');
    };
    try {
      if (isCloudDirect) {
        await saveToCloud();
        return;
      }
      const res = await fetch('/api/admin/teams', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          name: newTeamName,
          shortName: newTeamShort,
          group: newTeamGroup,
          coachName: newTeamCoach,
        }),
      });
      if ((res.status === 404 || res.status >= 502) && canUseCloudFallback) {
        await saveToCloud();
        return;
      }
      const data = await safeReadJson<{ error?: string; team?: { name: string } }>(res);
      if (!res.ok || !data.team) {
        setErrorMsg(data.error || 'Gagal menambahkan tim.');
        return;
      }
      setNewTeamName('');
      setNewTeamShort('');
      setNewTeamCoach('');
      showMsg(`Tim ${data.team.name} berhasil ditambahkan.`);
      onRefreshState();
    } catch (err) {
      if (isApiUnavailableError(err) && canUseCloudFallback) {
        await saveToCloud().catch((e2) =>
          setErrorMsg(e2 instanceof Error ? e2.message : 'Gagal menambahkan tim ke Cloud.')
        );
        return;
      }
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menambahkan tim.');
    }
  };

  const startEditTeam = (team: Team) => {
    setConfirmDeleteTeamId(null);
    setEditingTeamId(team.id);
    setEditTeamForm({
      name: team.name,
      shortName: team.shortName,
      group: team.group,
      coachName: team.coachName,
      schoolAddress: team.schoolAddress,
      foundedYear: team.foundedYear,
      fairPlayPoints: team.fairPlayPoints,
    });
  };

  const handleSaveTeamEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !editingTeamId) return;
    setTeamActionLoading(true);
    const saveToCloud = async () => {
      const targetName = editTeamForm.name.trim() || 'Tim Futsal';
      await commitCloudPatch(
        (prev) => ({
          ...prev,
          teams: prev.teams.map((t) =>
            t.id === editingTeamId
              ? {
                  ...t,
                  name: targetName,
                  shortName: editTeamForm.shortName.trim().toUpperCase() || t.shortName,
                  group: editTeamForm.group.trim() || t.group,
                  coachName: editTeamForm.coachName.trim(),
                  schoolAddress: editTeamForm.schoolAddress.trim(),
                  foundedYear: Number(editTeamForm.foundedYear) || t.foundedYear,
                  fairPlayPoints: Number(editTeamForm.fairPlayPoints) || t.fairPlayPoints,
                }
              : t
          ),
        }),
        `Data tim ${targetName} berhasil diperbarui di Cloud.`
      );
      setEditingTeamId(null);
    };
    try {
      if (isCloudDirect) {
        await saveToCloud();
        return;
      }
      const res = await fetch(`/api/admin/teams/${editingTeamId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(editTeamForm),
      });
      if ((res.status === 404 || res.status >= 502) && canUseCloudFallback) {
        await saveToCloud();
        return;
      }
      const data = await safeReadJson<{ error?: string; team?: { name: string } }>(res);
      if (!res.ok || !data.team) {
        setErrorMsg(data.error || 'Gagal memperbarui data tim.');
        return;
      }
      setEditingTeamId(null);
      showMsg(`Data tim ${data.team.name} berhasil diperbarui.`);
      onRefreshState();
    } catch (err) {
      if (isApiUnavailableError(err) && canUseCloudFallback) {
        await saveToCloud().catch((e2) =>
          setErrorMsg(e2 instanceof Error ? e2.message : 'Gagal memperbarui tim di Cloud.')
        );
        return;
      }
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memperbarui data tim.');
    } finally {
      setTeamActionLoading(false);
    }
  };

  const handleDeleteTeam = async (teamId: string) => {
    if (!token) return;
    setTeamActionLoading(true);
    const saveToCloud = async () => {
      const targetName = teamMap.get(teamId)?.name ?? '';
      await commitCloudPatch(
        (prev) => ({
          ...prev,
          teams: prev.teams.filter((t) => t.id !== teamId),
          players: prev.players.filter((p) => p.teamId !== teamId),
          matches: prev.matches.filter((m) => m.homeTeamId !== teamId && m.awayTeamId !== teamId),
        }),
        `Tim ${targetName} beserta pemain dan jadwal terkait berhasil dihapus dari Cloud.`
      );
      setConfirmDeleteTeamId(null);
      if (editingTeamId === teamId) setEditingTeamId(null);
    };
    try {
      if (isCloudDirect) {
        await saveToCloud();
        return;
      }
      const res = await fetch(`/api/admin/teams/${teamId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if ((res.status === 404 || res.status >= 502) && canUseCloudFallback) {
        await saveToCloud();
        return;
      }
      const data = await safeReadJson<{ error?: string; deletedTeamName?: string }>(res);
      if (!res.ok) {
        setErrorMsg(data.error || 'Gagal menghapus tim.');
        return;
      }
      setConfirmDeleteTeamId(null);
      if (editingTeamId === teamId) setEditingTeamId(null);
      showMsg(`Tim ${data.deletedTeamName ?? ''} beserta pemain dan jadwal terkait berhasil dihapus.`);
      onRefreshState();
    } catch (err) {
      if (isApiUnavailableError(err) && canUseCloudFallback) {
        await saveToCloud().catch((e2) =>
          setErrorMsg(e2 instanceof Error ? e2.message : 'Gagal menghapus tim di Cloud.')
        );
        return;
      }
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus tim.');
    } finally {
      setTeamActionLoading(false);
    }
  };

  const handleAddMatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    const computedEndTime = computeMatchEndTime(mTime, tHalfDuration, tHalftime);
    const saveToCloud = () => {
      if (!mHome || !mAway || mHome === mAway) {
        throw new Error('Pilih dua tim berbeda untuk pertandingan.');
      }
      const homeTeam = teamMap.get(mHome);
      const newMatch = {
        id: `match-${Date.now()}`,
        roundLabel: mRound.trim() || 'Laga Turnamen',
        stage: 'group' as const,
        group: homeTeam?.group || 'Grup A',
        date: mDate,
        time: mTime,
        endTime: computedEndTime,
        venue: state.settings.venue,
        homeTeamId: mHome,
        awayTeamId: mAway,
        status: 'scheduled' as const,
        homeScore: 0,
        awayScore: 0,
        homeJerseyChoice: 'home' as const,
        awayJerseyChoice: 'away' as const,
        homeLineup: { starters: [], subs: [] },
        awayLineup: { starters: [], subs: [] },
        events: [],
        teamStats: {
          home: {
            possession: 50,
            shotsOnTarget: 0,
            shotsOffTarget: 0,
            passes: 0,
            passAccuracy: 0,
            intercepts: 0,
            saves: 0,
            fouls: 0,
          },
          away: {
            possession: 50,
            shotsOnTarget: 0,
            shotsOffTarget: 0,
            passes: 0,
            passAccuracy: 0,
            intercepts: 0,
            saves: 0,
            fouls: 0,
          },
        },
      };
      return commitCloudPatch(
        (prev) => ({ ...prev, matches: [...prev.matches, newMatch] }),
        `Jadwal pertandingan baru (${mTime}–${computedEndTime} WIB) ditambahkan ke Cloud.`
      );
    };
    try {
      if (isCloudDirect) {
        await saveToCloud();
        return;
      }
      const res = await fetch('/api/admin/matches', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          roundLabel: mRound,
          homeTeamId: mHome,
          awayTeamId: mAway,
          date: mDate,
          time: mTime,
          endTime: computedEndTime,
        }),
      });
      if ((res.status === 404 || res.status >= 502) && canUseCloudFallback) {
        await saveToCloud();
        return;
      }
      const data = await safeReadJson<{ error?: string }>(res);
      if (!res.ok) {
        setErrorMsg(data.error || 'Gagal menambahkan jadwal pertandingan.');
        return;
      }
      showMsg(`Jadwal pertandingan baru (${mTime}–${computedEndTime} WIB) ditambahkan.`);
      onRefreshState();
    } catch (err) {
      if (isApiUnavailableError(err) && canUseCloudFallback) {
        await saveToCloud().catch((e2) =>
          setErrorMsg(e2 instanceof Error ? e2.message : 'Gagal menambah jadwal di Cloud.')
        );
        return;
      }
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menambahkan jadwal pertandingan.');
    }
  };

  const handleAutoSchedule = async () => {
    if (!token) return;
    if (isCloudDirect) {
      setErrorMsg(
        'Generator jadwal otomatis membutuhkan server API aktif. Silakan gunakan tombol Tambah Jadwal Manual di bawah atau buka server utama.'
      );
      return;
    }
    try {
      const res = await fetch('/api/admin/matches/auto-generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          format: tFormat,
          groupLegMode: tGroupLegMode,
          halfDurationMinutes: tHalfDuration,
          halftimeMinutes: tHalftime,
          matchBreakMinutes: tMatchBreak,
          startDate: tStartDate,
          startTime: tStartTime,
          leg2StartDate: tLeg2StartDate,
          leg2StartTime: tLeg2StartTime,
          leg2HalfDurationMinutes: tLeg2HalfDuration,
          replaceExisting: replaceExistingSchedule,
        }),
      });
      const data = await safeReadJson<{
        error?: string;
        addedCount?: number;
        lastDate?: string;
        lastEndTime?: string;
      }>(res);
      if (!res.ok) {
        setErrorMsg(data.error || 'Gagal membuat jadwal otomatis.');
        return;
      }
      showMsg(
        `${data.addedCount ?? 0} jadwal laga otomatis tersusun (tanpa tim bermain 2x berurutan), selesai ${data.lastDate ?? '-'} pukul ${data.lastEndTime ?? '-'} WIB.`
      );
      onRefreshState();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membuat jadwal otomatis.');
    }
  };

  const handleResetAllMatches = async () => {
    if (!token) return;
    const saveToCloud = async () => {
      const count = state.matches.length;
      await commitCloudPatch(
        (prev) => ({
          ...prev,
          matches: prev.matches.map((m) => ({
            ...m,
            status: 'scheduled',
            homeScore: 0,
            awayScore: 0,
            events: [],
            aiAnalysis: undefined,
            teamStats: {
              home: {
                possession: 50,
                shotsOnTarget: 0,
                shotsOffTarget: 0,
                passes: 0,
                passAccuracy: 0,
                intercepts: 0,
                saves: 0,
                fouls: 0,
              },
              away: {
                possession: 50,
                shotsOnTarget: 0,
                shotsOffTarget: 0,
                passes: 0,
                passAccuracy: 0,
                intercepts: 0,
                saves: 0,
                fouls: 0,
              },
            },
          })),
        }),
        `Seluruh ${count} pertandingan berhasil di-reset ke 0-0 (Terjadwal) di Cloud.`
      );
      setConfirmMatchesAction(null);
    };
    try {
      if (isCloudDirect) {
        await saveToCloud();
        return;
      }
      const res = await fetch('/api/admin/matches/reset', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if ((res.status === 404 || res.status >= 502) && canUseCloudFallback) {
        await saveToCloud();
        return;
      }
      const data = await safeReadJson<{ error?: string; resetCount?: number }>(res);
      if (!res.ok) {
        setErrorMsg(data.error || 'Gagal mereset pertandingan.');
        return;
      }
      setConfirmMatchesAction(null);
      showMsg(`Seluruh ${data.resetCount ?? 0} pertandingan dan statistik klasemen berhasil di-reset ke 0-0 (Terjadwal).`);
      onRefreshState();
    } catch (err) {
      if (isApiUnavailableError(err) && canUseCloudFallback) {
        await saveToCloud().catch((e2) =>
          setErrorMsg(e2 instanceof Error ? e2.message : 'Gagal mereset di Cloud.')
        );
        return;
      }
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mereset pertandingan.');
    }
  };

  const handleDeleteAllMatches = async () => {
    if (!token) return;
    const saveToCloud = async () => {
      const count = state.matches.length;
      await commitCloudPatch(
        (prev) => ({ ...prev, matches: [] }),
        `Seluruh ${count} jadwal pertandingan telah dihapus dari Cloud.`
      );
      setConfirmMatchesAction(null);
    };
    try {
      if (isCloudDirect) {
        await saveToCloud();
        return;
      }
      const res = await fetch('/api/admin/matches', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if ((res.status === 404 || res.status >= 502) && canUseCloudFallback) {
        await saveToCloud();
        return;
      }
      const data = await safeReadJson<{ error?: string; deletedCount?: number }>(res);
      if (!res.ok) {
        setErrorMsg(data.error || 'Gagal menghapus jadwal pertandingan.');
        return;
      }
      setConfirmMatchesAction(null);
      showMsg(`Seluruh ${data.deletedCount ?? 0} jadwal pertandingan telah dihapus.`);
      onRefreshState();
    } catch (err) {
      if (isApiUnavailableError(err) && canUseCloudFallback) {
        await saveToCloud().catch((e2) =>
          setErrorMsg(e2 instanceof Error ? e2.message : 'Gagal menghapus jadwal di Cloud.')
        );
        return;
      }
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus jadwal pertandingan.');
    }
  };

  const handleQuickScore = async (matchId: string, homeScore: number, awayScore: number, status: string) => {
    if (!token) return;
    const saveToCloud = () =>
      commitCloudPatch(
        (prev) => ({
          ...prev,
          matches: prev.matches.map((m) =>
            m.id === matchId
              ? {
                  ...m,
                  homeScore: Math.max(0, homeScore),
                  awayScore: Math.max(0, awayScore),
                  status: status as 'scheduled' | 'live' | 'finished',
                }
              : m
          ),
        }),
        'Skor & status laga diperbarui secara real-time ke Cloud.'
      );
    try {
      if (isCloudDirect) {
        await saveToCloud();
        return;
      }
      const res = await fetch(`/api/matches/${matchId}/stats`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ homeScore, awayScore, status }),
      });
      if ((res.status === 404 || res.status >= 502) && canUseCloudFallback) {
        await saveToCloud();
        return;
      }
      if (!res.ok) {
        const data = await safeReadJson<{ error?: string }>(res).catch(() => ({ error: undefined }));
        setErrorMsg(data.error || 'Gagal memperbarui skor laga.');
        return;
      }
      showMsg('Skor & status laga diperbarui secara real-time.');
      onRefreshState();
    } catch (err) {
      if (isApiUnavailableError(err) && canUseCloudFallback) {
        await saveToCloud().catch((e2) =>
          setErrorMsg(e2 instanceof Error ? e2.message : 'Gagal memperbarui skor di Cloud.')
        );
        return;
      }
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memperbarui skor laga.');
    }
  };

  const handleDeleteMatch = async (matchId: string) => {
    if (!token) return;
    const saveToCloud = () =>
      commitCloudPatch(
        (prev) => ({ ...prev, matches: prev.matches.filter((m) => m.id !== matchId) }),
        'Jadwal pertandingan dihapus dari Cloud.'
      );
    try {
      if (isCloudDirect) {
        await saveToCloud();
        return;
      }
      const res = await fetch(`/api/admin/matches/${matchId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if ((res.status === 404 || res.status >= 502) && canUseCloudFallback) {
        await saveToCloud();
        return;
      }
      if (!res.ok) {
        const data = await safeReadJson<{ error?: string }>(res).catch(() => ({ error: undefined }));
        setErrorMsg(data.error || 'Gagal menghapus jadwal pertandingan.');
        return;
      }
      showMsg('Jadwal pertandingan dihapus.');
      onRefreshState();
    } catch (err) {
      if (isApiUnavailableError(err) && canUseCloudFallback) {
        await saveToCloud().catch((e2) =>
          setErrorMsg(e2 instanceof Error ? e2.message : 'Gagal menghapus jadwal di Cloud.')
        );
        return;
      }
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus jadwal pertandingan.');
    }
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    const label =
      accRole === 'team'
        ? `Akun Tim ${teamMap.get(accTeamId)?.name ?? ''}`
        : accLabel.trim() || (accRole === 'ticketing' ? 'Petugas Tiketing' : 'Tim Statistik');

    const saveAccountToCloud = async () => {
      const cleanCode = accCode.trim();
      if (cleanCode.length < 4 || cleanCode.length > 40) {
        throw new Error('Kode akses harus 4–40 karakter.');
      }
      if (!onSyncAccessAccounts) {
        throw new Error('Sinkronisasi akun Cloud belum terhubung.');
      }
      const existing = accounts.length > 0 ? accounts : await loadAccounts();
      const newAcc: AdminAccountView = {
        id: `acc-${Date.now()}`,
        role: accRole,
        label,
        teamId: accRole === 'team' ? accTeamId : undefined,
        displayCode: cleanCode,
        updatedAt: new Date().toISOString(),
      };
      const nextList = [...existing, newAcc];
      await onSyncAccessAccounts(nextList);
      setAccounts(nextList);
      setAccCode('');
      setAccLabel('');
      showMsg(`Kode akses ${newAcc.displayCode} berhasil disimpan ke Cloud untuk ${newAcc.label}.`);
    };

    try {
      if (isCloudDirect) {
        await saveAccountToCloud();
        return;
      }
      const res = await fetch('/api/admin/accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          role: accRole,
          teamId: accRole === 'team' ? accTeamId : undefined,
          label,
          accessCode: accCode,
        }),
      });
      if ((res.status === 404 || res.status >= 502) && cloudConnected) {
        await saveAccountToCloud();
        return;
      }
      const data = await safeReadJson<{
        error?: string;
        account?: { displayCode: string; label: string };
      }>(res);
      if (!res.ok || !data.account) {
        setErrorMsg(data.error || 'Gagal membuat kode akses akun.');
        return;
      }
      setAccCode('');
      setAccLabel('');
      showMsg(`Kode akses ${data.account.displayCode} berhasil disimpan untuk ${data.account.label}.`);
      const nextList = await loadAccounts();
      if (onSyncAccessAccounts) {
        void onSyncAccessAccounts(nextList);
      }
    } catch (err) {
      if (isApiUnavailableError(err) && cloudConnected) {
        await saveAccountToCloud().catch((e2) =>
          setErrorMsg(e2 instanceof Error ? e2.message : 'Gagal menyimpan kode akses ke Cloud.')
        );
        return;
      }
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membuat kode akses akun.');
    }
  };

  const handleAutoGenerateAccounts = async () => {
    if (!token) return;
    const generateToCloud = async () => {
      if (!onSyncAccessAccounts) {
        throw new Error('Sinkronisasi akun Cloud belum terhubung.');
      }
      const existing = accounts.length > 0 ? accounts : await loadAccounts();
      const nowIso = new Date().toISOString();
      const randSuffix = () => Math.random().toString(36).slice(2, 6).toUpperCase();
      const nextList: AdminAccountView[] = [...existing];
      for (const t of state.teams) {
        const hasTeamAcc = nextList.some((a) => a.role === 'team' && a.teamId === t.id);
        if (!hasTeamAcc) {
          nextList.push({
            id: `acc-team-${t.id}`,
            role: 'team',
            teamId: t.id,
            label: `Akun Tim ${t.name}`,
            displayCode: `${t.shortName}-${randSuffix()}`,
            updatedAt: nowIso,
          });
        }
      }
      if (!nextList.some((a) => a.role === 'ticketing')) {
        nextList.push({
          id: `acc-tiket-${Date.now()}`,
          role: 'ticketing',
          label: 'Petugas Tiketing CFL',
          displayCode: `TIKET-${randSuffix()}`,
          updatedAt: nowIso,
        });
      }
      if (!nextList.some((a) => a.role === 'stats')) {
        nextList.push({
          id: `acc-stats-${Date.now() + 1}`,
          role: 'stats',
          label: 'Tim Statistik CFL',
          displayCode: `STATS-${randSuffix()}`,
          updatedAt: nowIso,
        });
      }
      await onSyncAccessAccounts(nextList);
      setAccounts(nextList);
      showMsg('Kode akses otomatis untuk semua tim, petugas tiketing, dan tim statistik telah disimpan ke Cloud.');
    };
    try {
      if (isCloudDirect) {
        await generateToCloud();
        return;
      }
      const res = await fetch('/api/admin/accounts/auto-generate', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if ((res.status === 404 || res.status >= 502) && cloudConnected) {
        await generateToCloud();
        return;
      }
      const data = await safeReadJson<{ error?: string; accounts?: AdminAccountView[] }>(res);
      if (!res.ok) {
        setErrorMsg(data.error || 'Gagal membuat kode akses otomatis.');
        return;
      }
      const nextList = data.accounts || [];
      setAccounts(nextList);
      showMsg('Kode akses otomatis untuk semua tim, petugas tiketing, dan tim statistik telah dibuat.');
      if (onSyncAccessAccounts) {
        void onSyncAccessAccounts(nextList);
      }
    } catch (err) {
      if (isApiUnavailableError(err) && cloudConnected) {
        await generateToCloud().catch((e2) =>
          setErrorMsg(e2 instanceof Error ? e2.message : 'Gagal membuat akun di Cloud.')
        );
        return;
      }
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membuat kode akses otomatis.');
    }
  };

  const handleDeleteAccount = async (id: string) => {
    if (!token) return;
    const deleteFromCloud = async () => {
      if (!onSyncAccessAccounts) {
        throw new Error('Sinkronisasi akun Cloud belum terhubung.');
      }
      const nextList = accounts.filter((a) => a.id !== id);
      await onSyncAccessAccounts(nextList);
      setAccounts(nextList);
      showMsg('Akun akses dihapus dari Cloud Database.');
    };
    try {
      if (isCloudDirect) {
        await deleteFromCloud();
        return;
      }
      const res = await fetch(`/api/admin/accounts/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if ((res.status === 404 || res.status >= 502) && cloudConnected) {
        await deleteFromCloud();
        return;
      }
      if (!res.ok) {
        const errData = await safeReadJson<{ error?: string }>(res).catch(() => ({ error: undefined }));
        setErrorMsg(errData.error || 'Gagal menghapus akun akses.');
        return;
      }
      const data = await safeReadJson<{ accounts?: AdminAccountView[] }>(res).catch(() => ({
        accounts: undefined,
      }));
      const nextList = Array.isArray(data.accounts) ? data.accounts : await loadAccounts();
      setAccounts(nextList);
      if (onSyncAccessAccounts) {
        void onSyncAccessAccounts(nextList);
      }
    } catch (err) {
      if (isApiUnavailableError(err) && cloudConnected) {
        await deleteFromCloud().catch((e2) =>
          setErrorMsg(e2 instanceof Error ? e2.message : 'Gagal menghapus akun di Cloud.')
        );
        return;
      }
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus akun akses.');
    }
  };

  const handleGenerateAiFlyer = async () => {
    if (!token) return;
    if (isCloudDirect) {
      setErrorMsg('Pembuatan konsep flyer AI membutuhkan server API aktif.');
      return;
    }
    setFlyerLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/ai/generate-flyer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          templateType: flyerTemplate,
          matchId: flyerMatchId,
          customNotes: flyerNotes,
        }),
      });
      const data = await safeReadJson<{ error?: string; flyerSpec?: FlyerSpec }>(res);
      if (!res.ok || !data.flyerSpec) throw new Error(data.error || 'Gagal membuat desain AI.');
      setFlyerSpec(data.flyerSpec);
      showMsg('Konsep, palet warna & copywriting flyer AI berhasil dibuat!');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghubungi AI.');
    } finally {
      setFlyerLoading(false);
    }
  };

  const handleDownloadFlyer = () => {
    const canvas = flyerCanvasRef.current;
    if (!canvas) return;
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `CFL2026_Flyer_${flyerTemplate}_${flyerRatio}.png`;
    a.click();
  };

  const handleAddGallery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !galImage) return;
    const saveToCloud = async () => {
      const nowIso = new Date().toISOString();
      const newItem = {
        id: `gal-${Date.now()}`,
        title: galTitle.trim() || 'Dokumentasi CFL',
        dayLabel: galDay.trim() || 'Matchday',
        imageUrl: galImage,
        caption: galCaption.trim(),
        photographer: 'Panitia CFL',
        createdAt: nowIso,
      };
      await commitCloudPatch(
        (prev) => ({ ...prev, gallery: [newItem, ...prev.gallery] }),
        'Foto dokumentasi ditambahkan ke galeri publik di Cloud.'
      );
      setGalTitle('');
      setGalCaption('');
      setGalImage('');
    };
    try {
      if (isCloudDirect) {
        await saveToCloud();
        return;
      }
      const res = await fetch('/api/admin/gallery', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ title: galTitle, dayLabel: galDay, imageUrl: galImage, caption: galCaption }),
      });
      if ((res.status === 404 || res.status >= 502) && canUseCloudFallback) {
        await saveToCloud();
        return;
      }
      if (!res.ok) {
        const data = await safeReadJson<{ error?: string }>(res).catch(() => ({ error: undefined }));
        setErrorMsg(data.error || 'Gagal menambahkan foto dokumentasi.');
        return;
      }
      setGalTitle('');
      setGalCaption('');
      setGalImage('');
      showMsg('Foto dokumentasi ditambahkan ke galeri publik.');
      onRefreshState();
    } catch (err) {
      if (isApiUnavailableError(err) && canUseCloudFallback) {
        await saveToCloud().catch((e2) =>
          setErrorMsg(e2 instanceof Error ? e2.message : 'Gagal menambah galeri ke Cloud.')
        );
        return;
      }
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menambahkan foto dokumentasi.');
    }
  };

  const handleSendNotif = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    const saveToCloud = async () => {
      const newNotif = {
        id: `notif-${Date.now()}`,
        teamId: notifTeam || 'ALL',
        title: notifTitle.trim() || 'Pengumuman Resmi',
        message: notifMsg.trim(),
        type: 'admin' as const,
        createdAt: new Date().toISOString(),
      };
      await commitCloudPatch(
        (prev) => ({ ...prev, notifications: [newNotif, ...prev.notifications] }),
        'Notifikasi resmi dikirim ke portal tim via Cloud.'
      );
      setNotifTitle('');
      setNotifMsg('');
    };
    try {
      if (isCloudDirect) {
        await saveToCloud();
        return;
      }
      const res = await fetch('/api/admin/notifications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ teamId: notifTeam, title: notifTitle, message: notifMsg, type: 'admin' }),
      });
      if ((res.status === 404 || res.status >= 502) && canUseCloudFallback) {
        await saveToCloud();
        return;
      }
      if (!res.ok) {
        const data = await safeReadJson<{ error?: string }>(res).catch(() => ({ error: undefined }));
        setErrorMsg(data.error || 'Gagal mengirim notifikasi.');
        return;
      }
      setNotifTitle('');
      setNotifMsg('');
      showMsg('Notifikasi resmi dikirim ke portal tim.');
      onRefreshState();
    } catch (err) {
      if (isApiUnavailableError(err) && canUseCloudFallback) {
        await saveToCloud().catch((e2) =>
          setErrorMsg(e2 instanceof Error ? e2.message : 'Gagal mengirim notifikasi ke Cloud.')
        );
        return;
      }
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengirim notifikasi.');
    }
  };

  const handleExportSchedulePdf = async () => {
    if (state.matches.length === 0 || isExportingSchedulePdf) return;
    setIsExportingSchedulePdf(true);
    setErrorMsg(null);
    try {
      await downloadScheduleA4Pdf({
        state,
        scopeLabel: 'Jadwal Resmi Turnamen · Seluruh Pertandingan',
      });
      showMsg('File PDF jadwal pertandingan ukuran A4 berhasil diunduh.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membuat file PDF jadwal A4.');
    } finally {
      setIsExportingSchedulePdf(false);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-6 pb-6 sm:pb-8">
      {/* Admin Header */}
      <section className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 md:p-6 space-y-3 sm:space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-emerald-700">Admin Full Control Panel</p>
            <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 leading-tight">Kendali Turnamen Ciamis Futsal League</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              disabled={state.matches.length === 0 || isExportingSchedulePdf}
              onClick={() => void handleExportSchedulePdf()}
              className="w-full sm:w-auto justify-center inline-flex items-center gap-1.5 px-3 py-2 sm:py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer transition-colors"
            >
              <Download className={`w-3.5 h-3.5 ${isExportingSchedulePdf ? 'animate-bounce' : ''}`} />
              {isExportingSchedulePdf ? 'Menyiapkan PDF...' : 'Export PDF Jadwal (A4)'}
            </button>
            {cloudConnected ? (
              onSyncToCloud && (
                <button
                  type="button"
                  disabled={cloudSyncing}
                  onClick={() => {
                    void onSyncToCloud().then(() => {
                      showMsg('Seluruh database turnamen berhasil disimpan & disinkronkan ke Cloud.');
                    }).catch((err) => {
                      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyinkronkan ke Cloud.');
                    });
                  }}
                  className="w-full sm:w-auto justify-center inline-flex items-center gap-1.5 px-3 py-2 sm:py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-60 text-emerald-800 text-xs font-semibold cursor-pointer transition-colors"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${cloudSyncing ? 'animate-spin' : ''}`} />
                  {cloudSyncing ? 'Menyimpan...' : 'Simpan Database ke Cloud'}
                </button>
              )
            ) : (
              onConnectGoogleCloud && (
                <button
                  type="button"
                  disabled={cloudSyncing}
                  onClick={() => {
                    void onConnectGoogleCloud().then(() => {
                      showMsg('Akun Google Admin terhubung. Database tersinkronisasi lintas perangkat.');
                    }).catch((err) => {
                      const msg = err instanceof Error ? err.message : 'Gagal menghubungkan Google Cloud.';
                      if (!msg.includes('popup-closed-by-user')) {
                        setErrorMsg(msg);
                      }
                    });
                  }}
                  className="w-full sm:w-auto justify-center inline-flex items-center gap-1.5 px-3 py-2 sm:py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-60 text-slate-700 text-xs font-semibold cursor-pointer transition-colors"
                >
                  <Cloud className="w-3.5 h-3.5 text-emerald-600" />
                  {cloudSyncing ? 'Menghubungkan...' : 'Hubungkan Google Cloud DB'}
                </button>
              )
            )}
          </div>
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg max-w-full w-full sm:w-fit sm:overflow-x-auto">
          {(
            [
              { id: 'settings', label: 'Turnamen & Awards', Icon: Trophy },
              { id: 'branding', label: 'Pengaturan Aplikasi', Icon: Palette },
              { id: 'matches', label: 'Tim & Jadwal', Icon: Calendar },
              { id: 'accounts', label: 'Kode Akses Akun', Icon: KeyRound },
              { id: 'flyer', label: 'Studio Flyer AI', Icon: Sparkles },
              { id: 'media', label: 'Galeri & Info', Icon: Camera },
            ] as const
          ).map((t) => {
            const TabIcon = t.Icon;
            const isActive = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                title={t.label}
                aria-label={t.label}
                className={`flex-1 sm:flex-initial px-1.5 sm:px-3 py-2 sm:py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap inline-flex items-center justify-center gap-1.5 shrink-0 ${
                  isActive
                    ? 'bg-white text-emerald-700 sm:text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <TabIcon className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
                <span className="hidden sm:inline">{t.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {feedback && (
        <div className="p-3 sm:p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800">
          {feedback}
        </div>
      )}
      {errorMsg && (
        <div className="p-3 sm:p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-800">
          {errorMsg}
        </div>
      )}

      {/* TAB 1: SETTINGS, TICKETING TOGGLE & AWARDS */}
      {tab === 'settings' && (
        <form onSubmit={handleSaveSettings} className="grid lg:grid-cols-12 gap-4 sm:gap-6 items-start">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 md:p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Settings className="w-5 h-5 text-emerald-700 shrink-0" />
              <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">Identitas, Format & Status Tiket</h2>
            </div>

            <div className="grid sm:grid-cols-2 gap-4 text-xs">
              <div className="sm:col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">Nama Turnamen</label>
                <input
                  value={tName}
                  onChange={(e) => setTName(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">Subjudul / Slogan</label>
                <input
                  value={tSub}
                  onChange={(e) => setTSub(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Venue Utama</label>
                <input
                  value={tVenue}
                  onChange={(e) => setTVenue(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Format Kompetisi</label>
                <select
                  value={tFormat}
                  onChange={(e) => setTFormat(e.target.value as TournamentFormat)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  <option value="league">Sistem Liga (1 Tabel Klasemen)</option>
                  <option value="group_only">Sistem Grup Saja</option>
                  <option value="group_knockout">Sistem Grup + Gugur (Knockout)</option>
                  <option value="round_robin">Sistem Ronde / Setengah Kompetisi</option>
                  <option value="knockout">Sistem Gugur Langsung</option>
                  <option value="custom">Format Kustom</option>
                </select>
              </div>
              {(tFormat === 'league' ||
                tFormat === 'group_only' ||
                tFormat === 'group_knockout' ||
                tFormat === 'round_robin') && (
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1.5">
                    {tFormat === 'league' || tFormat === 'round_robin'
                      ? 'Sistem Pertemuan Liga'
                      : 'Sistem Pertemuan Fase Grup'}
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setTGroupLegMode('single')}
                      className={`p-3 rounded-xl border text-left cursor-pointer transition-colors ${
                        tGroupLegMode === 'single'
                          ? 'border-emerald-600 bg-emerald-50 text-emerald-950'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span className="block font-bold text-xs">Tandang (1 Pertemuan)</span>
                      <span className="block text-[11px] opacity-80 mt-0.5">
                        Setiap tim bertemu 1 kali (Single Round)
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setTGroupLegMode('home_away')}
                      className={`p-3 rounded-xl border text-left cursor-pointer transition-colors ${
                        tGroupLegMode === 'home_away'
                          ? 'border-emerald-600 bg-emerald-50 text-emerald-950'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span className="block font-bold text-xs">Tandang Kandang (2 Pertemuan)</span>
                      <span className="block text-[11px] opacity-80 mt-0.5">
                        Leg 1 & Leg 2 (Home & Away penuh)
                      </span>
                    </button>
                  </div>
                </div>
              )}

              <div className="sm:col-span-2 pt-2 border-t border-slate-100">
                <label className="block font-semibold text-slate-700 mb-2">
                  Durasi Pertandingan & Jam Operasional Jadwal
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Waktu 1 Babak (mnt)</label>
                    <input
                      type="number"
                      min={5}
                      max={60}
                      value={tHalfDuration}
                      onChange={(e) => setTHalfDuration(Number(e.target.value))}
                      className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Istirahat Babak (mnt)</label>
                    <input
                      type="number"
                      min={0}
                      max={30}
                      value={tHalftime}
                      onChange={(e) => setTHalftime(Number(e.target.value))}
                      className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Jeda Antar Laga (mnt)</label>
                    <input
                      type="number"
                      min={0}
                      max={60}
                      value={tMatchBreak}
                      onChange={(e) => setTMatchBreak(Number(e.target.value))}
                      className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Tanggal Mulai</label>
                    <input
                      type="date"
                      value={tStartDate}
                      onChange={(e) => setTStartDate(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Jam Mulai</label>
                    <input
                      type="time"
                      value={tStartTime}
                      onChange={(e) => setTStartTime(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono"
                    />
                  </div>
                  <div className="col-span-2 sm:col-span-3 pt-2 mt-1 border-t border-slate-100">
                    <p className="text-[11px] font-semibold text-emerald-800 mb-2">
                      Pengaturan Waktu Leg ke-2 (Tandang Kandang / 2 Pertemuan)
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">Tanggal Mulai Leg 2</label>
                        <input
                          type="date"
                          value={tLeg2StartDate}
                          onChange={(e) => setTLeg2StartDate(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">Jam Mulai Leg 2</label>
                        <input
                          type="time"
                          value={tLeg2StartTime}
                          onChange={(e) => setTLeg2StartTime(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">Waktu 1 Babak Leg 2 (mnt)</label>
                        <input
                          type="number"
                          min={5}
                          max={60}
                          value={tLeg2HalfDuration}
                          onChange={(e) => setTLeg2HalfDuration(Number(e.target.value))}
                          className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-mono tabular-nums"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Ticketing ON/OFF Toggle */}
            <div className="p-3.5 sm:p-4 rounded-xl border border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
              <div>
                <p className="font-display font-bold text-sm text-slate-900">Status Halaman Penjualan Tiket</p>
                <p className="text-xs text-slate-500">
                  Aktifkan atau tutup halaman penjualan tiket publik secara instan di seluruh perangkat.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTTicketing((v) => !v)}
                className={`w-full sm:w-auto shrink-0 px-4 py-2 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                  tTicketing ? 'bg-emerald-600 text-white' : 'bg-slate-300 text-slate-800'
                }`}
              >
                {tTicketing ? 'ON · Penjualan Dibuka' : 'OFF · Ditutup'}
              </button>
            </div>

            <button
              type="submit"
              className="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold cursor-pointer"
            >
              Simpan Pengaturan Turnamen
            </button>
          </div>

          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 md:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Trophy className="w-5 h-5 text-amber-600 shrink-0" />
                <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">Penghargaan & Best 5 Futsal</h2>
              </div>
              <button
                type="button"
                onClick={handleClearAllAwards}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                Kosongkan Semua
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Pilih kosong apabila turnamen masih berjalan atau belum ada hasil akhir.
            </p>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">MVP / Pemain Terbaik</label>
                <select
                  value={tAwards.mvpPlayerId}
                  onChange={(e) => setTAwards({ ...tAwards, mvpPlayerId: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 bg-white"
                >
                  <option value="">-- Belum Ada Hasil (Kosong) --</option>
                  {state.players.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.fullName} ({teamMap.get(p.teamId)?.shortName})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Top Scorer</label>
                <select
                  value={tAwards.topScorerPlayerId}
                  onChange={(e) => setTAwards({ ...tAwards, topScorerPlayerId: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 bg-white"
                >
                  <option value="">-- Belum Ada Hasil (Kosong) --</option>
                  {state.players.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.fullName} ({p.stats.goals} Gol)
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Best Goalkeeper</label>
                <select
                  value={tAwards.bestGkPlayerId}
                  onChange={(e) => setTAwards({ ...tAwards, bestGkPlayerId: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 bg-white"
                >
                  <option value="">-- Belum Ada Hasil (Kosong) --</option>
                  {state.players.filter((p) => p.position === 'GK').map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.fullName} ({teamMap.get(p.teamId)?.shortName})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Tim Fair Play</label>
                <select
                  value={tAwards.fairPlayTeamId}
                  onChange={(e) => setTAwards({ ...tAwards, fairPlayTeamId: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 bg-white"
                >
                  <option value="">-- Belum Ada Hasil (Kosong) --</option>
                  {state.teams.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="pt-2 border-t border-slate-100 space-y-2">
                <p className="font-bold text-slate-800 flex items-center gap-1.5">
                  <Award className="w-4 h-4 text-amber-600" /> Pilihan Best 5 Futsal
                </p>
                {(
                  [
                    { key: 'gk', label: 'GK' },
                    { key: 'anchor', label: 'Anchor' },
                    { key: 'flank1', label: 'Flank 1' },
                    { key: 'flank2', label: 'Flank 2' },
                    { key: 'pivot', label: 'Pivot' },
                  ] as const
                ).map((slot) => (
                  <div key={slot.key} className="grid grid-cols-3 items-center gap-2">
                    <span className="font-semibold text-slate-600">{slot.label}</span>
                    <select
                      value={tAwards.best5[slot.key]}
                      onChange={(e) =>
                        setTAwards({
                          ...tAwards,
                          best5: { ...tAwards.best5, [slot.key]: e.target.value },
                        })
                      }
                      className="col-span-2 rounded-lg border border-slate-300 px-2.5 py-1.5 bg-white"
                    >
                      <option value="">-- Belum Ada Hasil (Kosong) --</option>
                      {state.players.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.fullName} ({p.position})
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </div>

            <button
              type="submit"
              className="w-full px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
            >
              Simpan Penghargaan & Best 5
            </button>
          </div>
        </form>
      )}

      {/* TAB 1B: APP BRANDING, HEADER, FOOTER & LOGO SETTINGS */}
      {tab === 'branding' && (
        <form onSubmit={handleSaveBranding} className="space-y-4 sm:space-y-6">
          {/* Live Header & Footer Preview */}
          <div className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 md:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Layout className="w-5 h-5 text-emerald-700 shrink-0" />
                <div>
                  <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">
                    Pratinjau Header & Footer Aplikasi
                  </h2>
                  <p className="text-xs text-slate-500">
                    Perubahan nama aplikasi, logo, warna aksen, header, footer, dan banner langsung diterapkan secara real-time.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleResetBranding}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Reset Bawaan
              </button>
            </div>

            <div className="rounded-xl border border-slate-200 overflow-hidden bg-slate-50">
              {/* Simulated Header */}
              <div className="bg-white border-b border-slate-200 px-4 py-3 flex items-center justify-between gap-4">
                <div className="flex items-center gap-2.5">
                  {tBranding.headerShowLogo && (
                    tBranding.headerLogoUrl ? (
                      <img
                        src={tBranding.headerLogoUrl}
                        alt={tBranding.headerTitle || tBranding.appName}
                        className="w-8 h-8 rounded-lg object-contain bg-white border border-slate-200 p-0.5 shrink-0"
                      />
                    ) : (
                      <span
                        className="w-8 h-8 rounded-lg text-white font-display text-xs font-extrabold flex items-center justify-center shrink-0"
                        style={{ backgroundColor: tBranding.headerAccentColor || '#059669' }}
                      >
                        {(tBranding.headerTitle || tBranding.appName || 'FP').slice(0, 2).toUpperCase()}
                      </span>
                    )
                  )}
                  <div>
                    <p className="font-display font-extrabold text-sm text-slate-900 leading-tight">
                      {tBranding.headerTitle || tBranding.appName || 'FutsalPro CFL'}
                    </p>
                    {tBranding.appShortTagline && (
                      <p className="text-[10px] text-slate-500">{tBranding.appShortTagline}</p>
                    )}
                  </div>
                </div>
                <div className="hidden sm:flex items-center gap-4 text-xs text-slate-600">
                  <span
                    className="font-semibold text-slate-900 border-b-2 pb-0.5"
                    style={{ borderBottomColor: tBranding.headerAccentColor || '#059669' }}
                  >
                    Beranda
                  </span>
                  <span>Jadwal & Bagan</span>
                  <span>Galeri</span>
                </div>
                <span
                  className="px-3 py-1 rounded-md text-white text-[11px] font-semibold"
                  style={{ backgroundColor: tBranding.headerAccentColor || '#059669' }}
                >
                  Log In
                </span>
              </div>

              <div className="px-4 py-3 text-[11px] text-slate-400 text-center">
                — Konten Halaman Utama & Turnamen ({tBranding.appName || 'FutsalPro CFL'} · Musim {tSeason}) —
              </div>

              {/* Simulated Footer */}
              <div className="bg-white border-t border-slate-200 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] text-slate-500">
                <div className="flex items-center gap-2.5">
                  {tBranding.footerShowLogo && (tBranding.footerLogoUrl || tBranding.headerLogoUrl) && (
                    <img
                      src={tBranding.footerLogoUrl || tBranding.headerLogoUrl}
                      alt="Logo Footer"
                      className="w-7 h-7 rounded-md object-contain bg-white border border-slate-200 p-0.5 shrink-0"
                    />
                  )}
                  <div>
                    <p className="font-semibold text-slate-700">
                      {tBranding.footerTitle || `${state.settings.name} · ${state.settings.venue}`}
                    </p>
                    <p>
                      {[tBranding.organizerName, tBranding.footerCopyright].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                </div>
                <div className="sm:text-right">
                  <p className="font-medium text-slate-600">{tBranding.footerDescription}</p>
                  {(tBranding.footerContactPhone || tBranding.footerContactEmail || tBranding.socialInstagram) && (
                    <p className="text-[10px] text-slate-500">
                      {[
                        tBranding.footerContactPhone ? `WA: ${tBranding.footerContactPhone}` : '',
                        tBranding.footerContactEmail ? tBranding.footerContactEmail : '',
                        tBranding.socialInstagram ? `IG: ${tBranding.socialInstagram}` : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="grid lg:grid-cols-2 gap-4 sm:gap-6 items-start">
            {/* Card 1: Identitas Aplikasi, Header & Logo */}
            <div className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 md:p-6 space-y-4 text-xs">
              <div className="flex items-center gap-2">
                <Palette className="w-5 h-5 text-emerald-700 shrink-0" />
                <h3 className="font-display text-base sm:text-lg font-bold text-slate-900">
                  Identitas Aplikasi, Header & Logo
                </h3>
              </div>

              <div className="grid sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Nama Aplikasi (Title Tab)</label>
                  <input
                    required
                    value={tBranding.appName}
                    onChange={(e) => setTBranding({ ...tBranding, appName: e.target.value })}
                    placeholder="mis. FutsalPro CFL"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Judul Brand di Header</label>
                  <input
                    required
                    value={tBranding.headerTitle}
                    onChange={(e) => setTBranding({ ...tBranding, headerTitle: e.target.value })}
                    placeholder="mis. Ciamis Futsal Hub"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">Subjudul / Tagline Header</label>
                  <input
                    value={tBranding.appShortTagline}
                    onChange={(e) => setTBranding({ ...tBranding, appShortTagline: e.target.value })}
                    placeholder="mis. Official Tournament Hub (kosongkan jika tidak perlu)"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Penyelenggara / Panitia</label>
                  <input
                    value={tBranding.organizerName}
                    onChange={(e) => setTBranding({ ...tBranding, organizerName: e.target.value })}
                    placeholder="mis. Asosiasi Futsal Ciamis"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Musim / Tahun Edisi</label>
                  <input
                    value={tSeason}
                    onChange={(e) => setTSeason(e.target.value)}
                    placeholder="mis. 2026"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-semibold text-slate-800">Logo Header Aplikasi</p>
                    <p className="text-[11px] text-slate-500">PNG transparan / JPG / WebP (rasio persegi disarankan)</p>
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer font-semibold text-slate-700">
                    <input
                      type="checkbox"
                      checked={tBranding.headerShowLogo}
                      onChange={(e) => setTBranding({ ...tBranding, headerShowLogo: e.target.checked })}
                      className="rounded border-slate-300 text-emerald-600"
                    />
                    Tampilkan Logo
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  {tBranding.headerLogoUrl ? (
                    <img
                      src={tBranding.headerLogoUrl}
                      alt="Preview Logo Header"
                      className="w-14 h-14 rounded-xl object-contain bg-slate-50 border border-slate-200 p-1"
                    />
                  ) : (
                    <div
                      className="w-14 h-14 rounded-xl text-white font-display font-extrabold text-base flex items-center justify-center"
                      style={{ backgroundColor: tBranding.headerAccentColor || '#059669' }}
                    >
                      {(tBranding.headerTitle || tBranding.appName || 'FP').slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer">
                      <Upload className="w-3.5 h-3.5" /> Upload Logo Header
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={async (e) => {
                          const f = e.target.files?.[0];
                          if (!f) return;
                          try {
                            const url = await resizeImageFileToDataUrl(f, 360, true);
                            setTBranding({ ...tBranding, headerLogoUrl: url, headerShowLogo: true });
                            setErrorMsg(null);
                          } catch (err) {
                            setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat logo header.');
                          }
                        }}
                      />
                    </label>
                    {tBranding.headerLogoUrl && (
                      <button
                        type="button"
                        onClick={() => setTBranding({ ...tBranding, headerLogoUrl: '' })}
                        className="px-3 py-2 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 font-semibold cursor-pointer"
                      >
                        Hapus Logo
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-semibold text-slate-800">Warna Aksen Brand & Header</p>
                  <p className="text-[11px] text-slate-500">Digunakan untuk tombol masuk, indikator tab aktif, dan badge logo</p>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={tBranding.headerAccentColor || '#059669'}
                    onChange={(e) => setTBranding({ ...tBranding, headerAccentColor: e.target.value })}
                    className="w-10 h-9 rounded border border-slate-300 cursor-pointer bg-white p-0.5"
                  />
                  <span className="font-mono text-xs text-slate-700 uppercase">
                    {tBranding.headerAccentColor}
                  </span>
                </div>
              </div>
            </div>

            {/* Card 2: Footer, Kontak Panitia & Banner Beranda */}
            <div className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 md:p-6 space-y-4 text-xs">
              <div className="flex items-center gap-2">
                <ImageIcon className="w-5 h-5 text-indigo-600 shrink-0" />
                <h3 className="font-display text-base sm:text-lg font-bold text-slate-900">
                  Footer, Kontak & Banner Beranda
                </h3>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Judul Utama Footer</label>
                  <input
                    value={tBranding.footerTitle}
                    onChange={(e) => setTBranding({ ...tBranding, footerTitle: e.target.value })}
                    placeholder="mis. Ciamis Futsal League 2026 · GOR GGT Ciamis"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Deskripsi / Tagline Footer</label>
                  <input
                    value={tBranding.footerDescription}
                    onChange={(e) => setTBranding({ ...tBranding, footerDescription: e.target.value })}
                    placeholder="mis. Platform Resmi Jadwal, Klasemen & Statistik Futsal Pelajar"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Teks Hak Cipta (Copyright)</label>
                  <input
                    value={tBranding.footerCopyright}
                    onChange={(e) => setTBranding({ ...tBranding, footerCopyright: e.target.value })}
                    placeholder="mis. © 2026 Panitia Resmi CFL"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-3 gap-3 pt-1">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Telepon / WhatsApp</label>
                  <input
                    value={tBranding.footerContactPhone ?? ''}
                    onChange={(e) => setTBranding({ ...tBranding, footerContactPhone: e.target.value })}
                    placeholder="0812-xxxx-xxxx"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Email Panitia</label>
                  <input
                    type="email"
                    value={tBranding.footerContactEmail ?? ''}
                    onChange={(e) => setTBranding({ ...tBranding, footerContactEmail: e.target.value })}
                    placeholder="panitia@cfl.id"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Instagram / Sosmed</label>
                  <input
                    value={tBranding.socialInstagram ?? ''}
                    onChange={(e) => setTBranding({ ...tBranding, socialInstagram: e.target.value })}
                    placeholder="@ciamisfutsalleague"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-slate-800">Logo Footer</p>
                    <p className="text-[11px] text-slate-500">
                      Jika kosong, otomatis mengikuti Logo Header bila aktif
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer font-semibold text-slate-700">
                    <input
                      type="checkbox"
                      checked={tBranding.footerShowLogo}
                      onChange={(e) => setTBranding({ ...tBranding, footerShowLogo: e.target.checked })}
                      className="rounded border-slate-300 text-emerald-600"
                    />
                    Tampilkan Logo Footer
                  </label>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  {(tBranding.footerLogoUrl || tBranding.headerLogoUrl) && (
                    <img
                      src={tBranding.footerLogoUrl || tBranding.headerLogoUrl}
                      alt="Logo Footer"
                      className="w-11 h-11 rounded-lg object-contain bg-slate-50 border border-slate-200 p-1"
                    />
                  )}
                  <label className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold inline-flex items-center gap-1.5 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" /> Upload Logo Footer Khusus
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        try {
                          const url = await resizeImageFileToDataUrl(f, 360, true);
                          setTBranding({ ...tBranding, footerLogoUrl: url, footerShowLogo: true });
                          setErrorMsg(null);
                        } catch (err) {
                          setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat logo footer.');
                        }
                      }}
                    />
                  </label>
                  {tBranding.footerLogoUrl && (
                    <button
                      type="button"
                      onClick={() => setTBranding({ ...tBranding, footerLogoUrl: '' })}
                      className="px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 font-semibold cursor-pointer"
                    >
                      Hapus Logo Khusus
                    </button>
                  )}
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 space-y-2.5">
                <p className="font-semibold text-slate-800">Banner Hero Beranda (Opsional)</p>
                <div className="flex flex-wrap items-center gap-3">
                  <img
                    src={tBranding.heroImageUrl || '/src/assets/images/hero_futsal_arena_1796537834559.jpg'}
                    alt="Preview Hero Beranda"
                    className="w-24 h-14 rounded-lg object-cover border border-slate-200"
                  />
                  <label className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold inline-flex items-center gap-1.5 cursor-pointer">
                    <Camera className="w-3.5 h-3.5" /> Ganti Foto Banner Beranda
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        try {
                          const url = await resizeImageFileToDataUrl(f, 1280);
                          setTBranding({ ...tBranding, heroImageUrl: url });
                          setErrorMsg(null);
                        } catch (err) {
                          setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat banner.');
                        }
                      }}
                    />
                  </label>
                  {tBranding.heroImageUrl && (
                    <button
                      type="button"
                      onClick={() => setTBranding({ ...tBranding, heroImageUrl: '' })}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-700 font-semibold cursor-pointer"
                    >
                      Pakai Banner Default
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3">
            <button
              type="submit"
              disabled={brandingSaving}
              className="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-sm font-semibold cursor-pointer"
            >
              {brandingSaving ? 'Menyimpan...' : 'Simpan Pengaturan Aplikasi'}
            </button>
          </div>
        </form>
      )}

      {/* TAB 2: TEAMS, MATCHES & SCORE MANAGEMENT */}
      {tab === 'matches' && (
        <div className="space-y-4 sm:space-y-6">
          <div className="grid lg:grid-cols-2 gap-4 sm:gap-6">
            <form onSubmit={handleAddTeam} className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 space-y-3 text-xs">
              <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">Daftarkan Tim Sekolah Baru</h2>
              <div className="grid sm:grid-cols-2 gap-2.5 sm:gap-3">
                <input
                  required
                  value={newTeamName}
                  onChange={(e) => setNewTeamName(e.target.value)}
                  placeholder="Nama Sekolah (mis. SMAN 3 Ciamis)"
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <input
                  required
                  value={newTeamShort}
                  onChange={(e) => setNewTeamShort(e.target.value)}
                  placeholder="Singkatan (mis. SMANTI)"
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm uppercase"
                />
                <select
                  value={newTeamGroup}
                  onChange={(e) => setNewTeamGroup(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  <option value="Grup A">Grup A</option>
                  <option value="Grup B">Grup B</option>
                  <option value="Grup C">Grup C</option>
                  <option value="Grup D">Grup D</option>
                </select>
                <input
                  value={newTeamCoach}
                  onChange={(e) => setNewTeamCoach(e.target.value)}
                  placeholder="Nama Pelatih"
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <button
                type="submit"
                className="w-full sm:w-auto px-4 py-2 rounded-lg bg-emerald-600 text-white font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" /> Tambah Tim
              </button>
            </form>

            <form onSubmit={handleAddMatch} className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">Tambah Jadwal Laga Manual</h2>
                <span className="text-[11px] text-slate-500 font-mono">
                  Selesai otomatis: {computeMatchEndTime(mTime, tHalfDuration, tHalftime)} WIB
                </span>
              </div>
              <div className="grid sm:grid-cols-3 gap-2.5">
                <input
                  value={mRound}
                  onChange={(e) => setMRound(e.target.value)}
                  placeholder="Label Babak"
                  className="rounded-lg border border-slate-300 px-3 py-2"
                />
                <input
                  type="date"
                  value={mDate}
                  onChange={(e) => setMDate(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2"
                />
                <input
                  type="time"
                  value={mTime}
                  onChange={(e) => setMTime(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <select
                  value={mHome}
                  onChange={(e) => setMHome(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 bg-white"
                >
                  {state.teams.map((t) => (
                    <option key={t.id} value={t.id}>
                      Home: {t.name}
                    </option>
                  ))}
                </select>
                <select
                  value={mAway}
                  onChange={(e) => setMAway(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 bg-white"
                >
                  {state.teams.map((t) => (
                    <option key={t.id} value={t.id}>
                      Away: {t.name}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="submit"
                className="w-full sm:w-auto px-4 py-2 rounded-lg bg-slate-900 text-white font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" /> Jadwalkan Pertandingan
              </button>
            </form>
          </div>

          {/* Smart Auto-Scheduler Designer */}
          <div className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Clock className="w-5 h-5 text-indigo-600 shrink-0" />
                <div>
                  <h3 className="font-display text-base sm:text-lg font-bold text-slate-900">
                    Perancang Jadwal Otomatis Terstruktur
                  </h3>
                  <p className="text-xs text-slate-500">
                    Algoritma otomatis memastikan 1 tim tidak bertanding 2 kali berurutan & menghitung waktu akhir dari durasi babak.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleAutoSchedule}
                className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold cursor-pointer whitespace-nowrap"
              >
                Buat Jadwal Otomatis ({schedulePreview.totalMatches} Laga)
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
              <div className="col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">Format Kompetisi</label>
                <select
                  value={tFormat}
                  onChange={(e) => setTFormat(e.target.value as TournamentFormat)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-2 bg-white font-semibold"
                >
                  <option value="league">Sistem Liga (1 Tabel Klasemen)</option>
                  <option value="group_only">Sistem Grup Saja</option>
                  <option value="group_knockout">Sistem Grup + Gugur</option>
                  <option value="round_robin">Setengah Kompetisi</option>
                  <option value="knockout">Gugur Langsung</option>
                </select>
              </div>
              <div className="col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">Pertemuan</label>
                <select
                  value={tGroupLegMode}
                  onChange={(e) => setTGroupLegMode(e.target.value as GroupLegMode)}
                  disabled={tFormat === 'knockout'}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-2 bg-white font-semibold disabled:opacity-50"
                >
                  <option value="single">Tandang (1 Pertemuan)</option>
                  <option value="home_away">Tandang Kandang (2 Pertemuan)</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Tanggal Mulai</label>
                <input
                  type="date"
                  value={tStartDate}
                  onChange={(e) => setTStartDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-2 font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Jam Mulai</label>
                <input
                  type="time"
                  value={tStartTime}
                  onChange={(e) => setTStartTime(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-2 font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">1 Babak (mnt)</label>
                <input
                  type="number"
                  min={5}
                  max={60}
                  value={tHalfDuration}
                  onChange={(e) => setTHalfDuration(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-2 font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Tgl Mulai Leg 2</label>
                <input
                  type="date"
                  value={tLeg2StartDate}
                  onChange={(e) => setTLeg2StartDate(e.target.value)}
                  disabled={tGroupLegMode !== 'home_away' || tFormat === 'knockout'}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-2 font-mono disabled:opacity-50"
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-2 lg:grid-cols-6 gap-3 items-center pt-1">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Jam Mulai Leg 2</label>
                <input
                  type="time"
                  value={tLeg2StartTime}
                  onChange={(e) => setTLeg2StartTime(e.target.value)}
                  disabled={tGroupLegMode !== 'home_away' || tFormat === 'knockout'}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono disabled:opacity-50"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">1 Babak Leg 2 (mnt)</label>
                <input
                  type="number"
                  min={5}
                  max={60}
                  value={tLeg2HalfDuration}
                  onChange={(e) => setTLeg2HalfDuration(Number(e.target.value))}
                  disabled={tGroupLegMode !== 'home_away' || tFormat === 'knockout'}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono tabular-nums disabled:opacity-50"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Istirahat Antar Babak (mnt)</label>
                <input
                  type="number"
                  min={0}
                  max={30}
                  value={tHalftime}
                  onChange={(e) => setTHalftime(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Jeda Antar Laga (mnt)</label>
                <input
                  type="number"
                  min={0}
                  max={60}
                  value={tMatchBreak}
                  onChange={(e) => setTMatchBreak(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono tabular-nums"
                />
              </div>
              <label className="sm:col-span-2 flex items-center gap-2 pt-4 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={replaceExistingSchedule}
                  onChange={(e) => setReplaceExistingSchedule(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600"
                />
                <span className="font-semibold text-slate-700">
                  Ganti seluruh jadwal lama dengan jadwal terancang baru
                </span>
              </label>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 grid grid-cols-2 md:grid-cols-4 gap-3">
              <div>
                <p className="text-[11px] text-slate-500">Durasi Per Laga</p>
                <p className="font-mono font-bold text-slate-900 tabular-nums">
                  {schedulePreview.matchDuration} mnt (2×{tHalfDuration}+{tHalftime})
                  {tGroupLegMode === 'home_away' && tFormat !== 'knockout' && (
                    <span className="block text-[11px] font-semibold text-indigo-700">
                      Leg 2: {schedulePreview.leg2MatchDuration} mnt (2×{tLeg2HalfDuration}+{tHalftime})
                    </span>
                  )}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Total Pertandingan</p>
                <p className="font-mono font-bold text-indigo-700 tabular-nums">
                  {schedulePreview.totalMatches} Laga ({state.teams.length} Tim)
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Estimasi Selesai</p>
                <p className="font-mono font-bold text-emerald-700 tabular-nums">
                  {schedulePreview.lastDate} · {schedulePreview.lastEndTime} WIB
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Rentang Hari</p>
                <p className="font-mono font-bold text-slate-900 tabular-nums">
                  {schedulePreview.totalDays} Hari · Anti Back-to-Back
                </p>
              </div>
            </div>
          </div>

          {/* Registered Teams List (Edit & Delete) */}
          <div className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Users className="w-5 h-5 text-emerald-700 shrink-0" />
                <div>
                  <h3 className="font-display text-base sm:text-lg font-bold text-slate-900">
                    Daftar Tim Terdaftar ({state.teams.length})
                  </h3>
                  <p className="text-xs text-slate-500">
                    Kelola identitas sekolah, grup, pelatih, atau hapus tim peserta liga.
                  </p>
                </div>
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={teamSearch}
                  onChange={(e) => setTeamSearch(e.target.value)}
                  placeholder="Cari nama tim, singkatan, grup..."
                  className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-1.5 text-xs"
                />
              </div>
            </div>

            {editingTeamId && (
              <form
                onSubmit={handleSaveTeamEdit}
                className="p-4 rounded-xl border border-emerald-200 bg-emerald-50/50 space-y-3 text-xs"
              >
                <div className="flex items-center justify-between">
                  <p className="font-display font-bold text-sm text-slate-900">
                    Edit Data Tim Sekolah
                  </p>
                  <button
                    type="button"
                    onClick={() => setEditingTeamId(null)}
                    className="p-1 rounded hover:bg-slate-200 text-slate-600 cursor-pointer"
                    aria-label="Tutup form edit"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Nama Sekolah / Tim *</label>
                    <input
                      required
                      value={editTeamForm.name}
                      onChange={(e) => setEditTeamForm({ ...editTeamForm, name: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Singkatan *</label>
                    <input
                      required
                      value={editTeamForm.shortName}
                      onChange={(e) =>
                        setEditTeamForm({ ...editTeamForm, shortName: e.target.value.toUpperCase() })
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs uppercase"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Grup</label>
                    <select
                      value={editTeamForm.group}
                      onChange={(e) => setEditTeamForm({ ...editTeamForm, group: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    >
                      <option value="Grup A">Grup A</option>
                      <option value="Grup B">Grup B</option>
                      <option value="Grup C">Grup C</option>
                      <option value="Grup D">Grup D</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Nama Pelatih</label>
                    <input
                      value={editTeamForm.coachName}
                      onChange={(e) => setEditTeamForm({ ...editTeamForm, coachName: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-semibold text-slate-700 mb-1">Alamat Sekolah</label>
                    <input
                      value={editTeamForm.schoolAddress}
                      onChange={(e) => setEditTeamForm({ ...editTeamForm, schoolAddress: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Tahun Berdiri</label>
                    <input
                      type="number"
                      min={1900}
                      max={2026}
                      value={editTeamForm.foundedYear}
                      onChange={(e) =>
                        setEditTeamForm({ ...editTeamForm, foundedYear: Number(e.target.value) })
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Poin Fair Play (0-100)</label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={editTeamForm.fairPlayPoints}
                      onChange={(e) =>
                        setEditTeamForm({ ...editTeamForm, fairPlayPoints: Number(e.target.value) })
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs tabular-nums"
                    />
                  </div>
                </div>
                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setEditingTeamId(null)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={teamActionLoading}
                    className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" /> Simpan Perubahan
                  </button>
                </div>
              </form>
            )}

            <div className="overflow-x-auto -mx-1 px-1">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3">Tim & Sekolah</th>
                    <th className="hidden sm:table-cell py-2 px-2">Singkatan</th>
                    <th className="py-2 px-2">Grup</th>
                    <th className="hidden md:table-cell py-2 px-2">Pelatih</th>
                    <th className="py-2 px-2 text-right">Skuad</th>
                    <th className="hidden sm:table-cell py-2 px-2 text-right">Fair Play</th>
                    <th className="py-2 pl-2 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredTeams.map((team) => {
                    const isConfirming = confirmDeleteTeamId === team.id;
                    const isEditing = editingTeamId === team.id;
                    return (
                      <tr key={team.id} className={isEditing ? 'bg-emerald-50/40' : undefined}>
                        <td className="py-2.5 pr-3">
                          <div className="flex items-center gap-2">
                            <TeamLogo team={team} size="sm" />
                            <div className="min-w-0">
                              <p className="font-semibold text-slate-900 truncate max-w-[130px] sm:max-w-none">{team.name}</p>
                              <p className="text-[11px] text-slate-500 truncate max-w-[130px] sm:max-w-none">{team.schoolAddress}</p>
                            </div>
                          </div>
                        </td>
                        <td className="hidden sm:table-cell py-2.5 px-2 font-mono font-bold text-slate-800 whitespace-nowrap">
                          {team.shortName}
                        </td>
                        <td className="py-2.5 px-2 font-semibold text-emerald-700 whitespace-nowrap">
                          {team.group}
                        </td>
                        <td className="hidden md:table-cell py-2.5 px-2 text-slate-700 whitespace-nowrap">{team.coachName}</td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {playerCountByTeam.get(team.id) ?? 0}
                        </td>
                        <td className="hidden sm:table-cell py-2.5 px-2 text-right font-mono font-semibold tabular-nums text-slate-800 whitespace-nowrap">
                          {team.fairPlayPoints}
                        </td>
                        <td className="py-2.5 pl-2 text-right whitespace-nowrap">
                          {isConfirming ? (
                            <div className="inline-flex items-center gap-1.5">
                              <span className="text-[11px] font-semibold text-red-700">Hapus tim?</span>
                              <button
                                type="button"
                                disabled={teamActionLoading}
                                onClick={() => handleDeleteTeam(team.id)}
                                className="px-2 py-1 rounded bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold cursor-pointer"
                              >
                                Ya
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteTeamId(null)}
                                className="px-2 py-1 rounded border border-slate-300 bg-white text-slate-700 text-[11px] font-semibold cursor-pointer"
                              >
                                Batal
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => startEditTeam(team)}
                                className="p-1.5 rounded hover:bg-slate-100 text-slate-700 cursor-pointer"
                                aria-label={`Edit ${team.name}`}
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingTeamId(null);
                                  setConfirmDeleteTeamId(team.id);
                                }}
                                className="p-1.5 rounded hover:bg-red-100 text-red-600 cursor-pointer"
                                aria-label={`Hapus ${team.name}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {filteredTeams.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-slate-500">
                        Tidak ada tim yang cocok dengan pencarian.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base sm:text-lg font-bold text-slate-900">
                  Kontrol Skor & Status Laga Real-Time ({state.matches.length})
                </h3>
                <p className="text-xs text-slate-500">
                  Ubah skor langsung, reset skor klasemen ke 0-0, atau hapus semua jadwal untuk memulai penyusunan ulang.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {confirmMatchesAction === 'reset' ? (
                  <div className="inline-flex flex-wrap items-center gap-1.5 bg-amber-50 border border-amber-200 px-2.5 py-1.5 rounded-lg">
                    <span className="font-semibold text-amber-900">Reset semua skor & statistik ke 0?</span>
                    <button
                      type="button"
                      onClick={handleResetAllMatches}
                      className="px-2.5 py-1 rounded bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer"
                    >
                      Ya, Reset
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmMatchesAction(null)}
                      className="px-2.5 py-1 rounded border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
                    >
                      Batal
                    </button>
                  </div>
                ) : confirmMatchesAction === 'deleteAll' ? (
                  <div className="inline-flex flex-wrap items-center gap-1.5 bg-red-50 border border-red-200 px-2.5 py-1.5 rounded-lg">
                    <span className="font-semibold text-red-900">Hapus semua {state.matches.length} jadwal?</span>
                    <button
                      type="button"
                      onClick={handleDeleteAllMatches}
                      className="px-2.5 py-1 rounded bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer"
                    >
                      Ya, Hapus Semua
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmMatchesAction(null)}
                      className="px-2.5 py-1 rounded border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
                    >
                      Batal
                    </button>
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={state.matches.length === 0 || isExportingSchedulePdf}
                      onClick={() => void handleExportSchedulePdf()}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <Download className={`w-3.5 h-3.5 ${isExportingSchedulePdf ? 'animate-bounce' : ''}`} />
                      {isExportingSchedulePdf ? 'Menyiapkan PDF...' : 'Export PDF Jadwal (A4)'}
                    </button>
                    <button
                      type="button"
                      disabled={state.matches.length === 0}
                      onClick={() => setConfirmMatchesAction('reset')}
                      className="px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 disabled:opacity-50 text-amber-900 font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Reset Skor & Status
                    </button>
                    <button
                      type="button"
                      disabled={state.matches.length === 0}
                      onClick={() => setConfirmMatchesAction('deleteAll')}
                      className="px-3 py-1.5 rounded-lg border border-red-300 bg-red-50 hover:bg-red-100 disabled:opacity-50 text-red-700 font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Hapus Semua Jadwal
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="overflow-x-auto -mx-1 px-1">
              <table className="w-full min-w-[500px] text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3">Babak & Waktu</th>
                    <th className="py-2 px-2">Pertandingan</th>
                    <th className="py-2 px-2">Skor Home : Away</th>
                    <th className="py-2 px-2">Status</th>
                    <th className="py-2 pl-2 text-right">Hapus</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {state.matches.map((m) => (
                    <tr key={m.id}>
                      <td className="py-3 pr-3">
                        <span className="font-semibold text-slate-900">{m.roundLabel}</span>
                        <span className="block text-slate-500 font-mono tabular-nums">
                          {m.date} · {m.time}–{m.endTime || computeMatchEndTime(m.time, tHalfDuration, tHalftime)} WIB
                        </span>
                      </td>
                      <td className="py-3 px-2 font-semibold text-slate-800 whitespace-nowrap">
                        {teamMap.get(m.homeTeamId)?.shortName} vs {teamMap.get(m.awayTeamId)?.shortName}
                      </td>
                      <td className="py-3 px-2">
                        <div className="inline-flex items-center gap-1">
                          <input
                            type="number"
                            min={0}
                            value={m.homeScore}
                            onChange={(e) => handleQuickScore(m.id, Number(e.target.value), m.awayScore, m.status)}
                            className="w-12 sm:w-14 rounded border border-slate-300 px-1.5 sm:px-2 py-1 text-center font-mono font-bold"
                          />
                          <span>:</span>
                          <input
                            type="number"
                            min={0}
                            value={m.awayScore}
                            onChange={(e) => handleQuickScore(m.id, m.homeScore, Number(e.target.value), m.status)}
                            className="w-12 sm:w-14 rounded border border-slate-300 px-1.5 sm:px-2 py-1 text-center font-mono font-bold"
                          />
                        </div>
                      </td>
                      <td className="py-3 px-2">
                        <select
                          value={m.status}
                          onChange={(e) => handleQuickScore(m.id, m.homeScore, m.awayScore, e.target.value)}
                          className="rounded border border-slate-300 px-2 py-1 bg-white font-semibold"
                        >
                          <option value="scheduled">Terjadwal</option>
                          <option value="live">LIVE</option>
                          <option value="finished">Selesai</option>
                        </select>
                      </td>
                      <td className="py-3 pl-2 text-right">
                        <button
                          type="button"
                          onClick={() => handleDeleteMatch(m.id)}
                          className="p-1.5 rounded hover:bg-red-100 text-red-600 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: ACCESS CODE MANAGEMENT */}
      {tab === 'accounts' && (
        <div className="grid lg:grid-cols-12 gap-4 sm:gap-6 items-start">
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 space-y-4 text-xs">
            <div className="flex items-center gap-2">
              <KeyRound className="w-5 h-5 text-emerald-700 shrink-0" />
              <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">Buat / Reset Kode Akses Akun</h2>
            </div>

            <button
              type="button"
              onClick={handleAutoGenerateAccounts}
              className="w-full py-2.5 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold cursor-pointer"
            >
              Generate Kode Otomatis Semua Tim, Tiketing & Statistik
            </button>

            <form onSubmit={handleCreateAccount} className="space-y-3 pt-3 border-t border-slate-100">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Jenis Akun</label>
                <select
                  value={accRole}
                  onChange={(e) => setAccRole(e.target.value as 'team' | 'ticketing' | 'stats')}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 bg-white"
                >
                  <option value="team">Akun Tim Sekolah</option>
                  <option value="ticketing">Akun Petugas Tiketing</option>
                  <option value="stats">Akun Tim Statistik</option>
                </select>
              </div>
              {accRole === 'team' ? (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Pilih Sekolah</label>
                  <select
                    value={accTeamId}
                    onChange={(e) => setAccTeamId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 bg-white"
                  >
                    {state.teams.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Nama Petugas / Akun</label>
                  <input
                    value={accLabel}
                    onChange={(e) => setAccLabel(e.target.value)}
                    placeholder="Mis. Loket Utara GGT"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
              )}
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Kode Akses Login *</label>
                <input
                  required
                  value={accCode}
                  onChange={(e) => setAccCode(e.target.value)}
                  placeholder="Mis. SMAN1-CFL26"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                />
              </div>
              <button
                type="submit"
                className="w-full py-2.5 rounded-xl bg-slate-900 text-white font-semibold cursor-pointer"
              >
                Simpan Kode Akses
              </button>
            </form>
          </div>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h3 className="font-display text-base sm:text-lg font-bold text-slate-900">
                Daftar Kode Akses Aktif ({accounts.length})
              </h3>
              <span className="text-[11px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1">
                Berlaku di semua perangkat & browser tanpa login Google
              </span>
            </div>
            <div className="divide-y divide-slate-100 text-xs">
              {accounts.map((acc) => (
                <div key={acc.id} className="py-3 flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900 truncate">{acc.label}</p>
                    <p className="text-slate-500 uppercase">{acc.role}</p>
                  </div>
                  <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                    <span className="font-mono font-bold text-xs sm:text-sm px-2.5 py-1 rounded bg-slate-100 text-slate-900">
                      {acc.displayCode}
                    </span>
                    <button
                      type="button"
                      onClick={() => navigator.clipboard?.writeText(acc.displayCode)}
                      className="p-1.5 rounded hover:bg-slate-100 text-slate-600 cursor-pointer"
                      aria-label="Salin Kode"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteAccount(acc.id)}
                      className="p-1.5 rounded hover:bg-red-100 text-red-600 cursor-pointer"
                      aria-label="Hapus Akun"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
              {accounts.length === 0 && (
                <p className="py-6 text-center text-slate-500">
                  Belum ada akun dibuat. Klik &quot;Generate Kode Otomatis&quot; di kiri untuk membuat kode akses seluruh tim dan petugas secara instan.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: AI SOCIAL MEDIA FLYER & BANNER STUDIO */}
      {tab === 'flyer' && (
        <div className="grid lg:grid-cols-12 gap-4 sm:gap-6 items-start">
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 space-y-4 text-xs">
            <div className="flex items-center gap-2">
              <Wand2 className="w-5 h-5 text-indigo-600 shrink-0" />
              <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">
                Studio Banner & Flyer Sosial Media AI
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Jenis Konten</label>
                <select
                  value={flyerTemplate}
                  onChange={(e) => setFlyerTemplate(e.target.value as typeof flyerTemplate)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 bg-white"
                >
                  <option value="matchday">Matchday Poster</option>
                  <option value="standings">Update Klasemen</option>
                  <option value="ticket_promo">Promo Tiket Resmi</option>
                  <option value="mvp_spotlight">MVP & Best 5 Spotlight</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Ukuran Rasio</label>
                <select
                  value={flyerRatio}
                  onChange={(e) => setFlyerRatio(e.target.value as typeof flyerRatio)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 bg-white"
                >
                  <option value="feed">Feed IG (4:5 HD)</option>
                  <option value="story">Story WA / IG (9:16)</option>
                  <option value="banner">Banner Web (16:9)</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Pertandingan Sorotan</label>
              <select
                value={flyerMatchId}
                onChange={(e) => setFlyerMatchId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 bg-white"
              >
                {state.matches.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.roundLabel} — {teamMap.get(m.homeTeamId)?.shortName} vs {teamMap.get(m.awayTeamId)?.shortName}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Arahan Gaya Desain AI (Opsional)</label>
              <input
                value={flyerNotes}
                onChange={(e) => setFlyerNotes(e.target.value)}
                placeholder="Mis. Nuansa final spektakuler, ajak suporter hadir..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>

            <button
              type="button"
              onClick={handleGenerateAiFlyer}
              disabled={flyerLoading}
              className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Sparkles className="w-4 h-4" />
              {flyerLoading ? 'AI Merancang Konsep & Copy...' : 'Generate Desain & Copywriting AI'}
            </button>

            <div className="pt-3 border-t border-slate-100 space-y-2.5">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Judul Utama (Headline)</label>
                <input
                  value={flyerSpec.headline}
                  onChange={(e) => setFlyerSpec({ ...flyerSpec, headline: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Subjudul</label>
                <input
                  value={flyerSpec.subheadline}
                  onChange={(e) => setFlyerSpec({ ...flyerSpec, subheadline: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Ajakan Aksi (CTA)</label>
                <input
                  value={flyerSpec.callToAction}
                  onChange={(e) => setFlyerSpec({ ...flyerSpec, callToAction: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Caption Sosial Media Siap Posting</label>
                <textarea
                  rows={3}
                  value={flyerSpec.captionSosmed}
                  onChange={(e) => setFlyerSpec({ ...flyerSpec, captionSosmed: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5"
                />
              </div>
            </div>
          </div>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <h3 className="font-display font-bold text-sm sm:text-base text-slate-900">Pratinjau HD & Unduh ke Galeri</h3>
              <button
                type="button"
                onClick={handleDownloadFlyer}
                className="w-full sm:w-auto justify-center px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-4 h-4" /> Unduh Flyer PNG ke Galeri
              </button>
            </div>
            <div className="bg-slate-100 rounded-xl p-2.5 sm:p-4 flex justify-center overflow-hidden">
              <canvas
                ref={flyerCanvasRef}
                className="max-w-full max-h-[420px] sm:max-h-[540px] w-auto h-auto rounded-lg shadow-md border border-slate-200"
              />
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: GALLERY & TEAM NOTIFICATIONS */}
      {tab === 'media' && (
        <div className="grid lg:grid-cols-2 gap-4 sm:gap-6 items-start">
          <form onSubmit={handleAddGallery} className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 space-y-3 text-xs">
            <div className="flex items-center gap-2">
              <Camera className="w-5 h-5 text-emerald-700 shrink-0" />
              <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">Tambah Foto Dokumentasi Turnamen</h2>
            </div>
            <input
              required
              value={galTitle}
              onChange={(e) => setGalTitle(e.target.value)}
              placeholder="Judul Momen / Foto"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              value={galDay}
              onChange={(e) => setGalDay(e.target.value)}
              placeholder="Kategori Hari / Laga"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <textarea
              rows={2}
              value={galCaption}
              onChange={(e) => setGalCaption(e.target.value)}
              placeholder="Keterangan singkat momen pertandingan..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <label className="block text-center py-3 rounded-xl border border-dashed border-slate-300 hover:border-emerald-600 cursor-pointer bg-slate-50 font-semibold text-slate-700">
              {galImage ? 'Foto Siap Diunggah ✓' : 'Pilih Foto Dokumentasi (JPG/PNG)'}
              <input
                type="file"
                accept="image/*"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (f) setGalImage(await resizeImageFileToDataUrl(f, 900));
                }}
                className="hidden"
              />
            </label>
            <button
              type="submit"
              disabled={!galImage}
              className="w-full py-2.5 rounded-xl bg-emerald-600 disabled:opacity-50 text-white font-semibold cursor-pointer"
            >
              Publikasikan ke Galeri
            </button>
          </form>

          <form onSubmit={handleSendNotif} className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 space-y-3 text-xs">
            <div className="flex items-center gap-2">
              <Bell className="w-5 h-5 text-indigo-600 shrink-0" />
              <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">Kirim Pengumuman ke Akun Tim</h2>
            </div>
            <select
              value={notifTeam}
              onChange={(e) => setNotifTeam(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 bg-white text-sm"
            >
              <option value="ALL">Semua Tim Peserta CFL</option>
              {state.teams.map((t) => (
                <option key={t.id} value={t.id}>
                  Khusus: {t.name}
                </option>
              ))}
            </select>
            <input
              required
              value={notifTitle}
              onChange={(e) => setNotifTitle(e.target.value)}
              placeholder="Judul Pengumuman"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <textarea
              required
              rows={3}
              value={notifMsg}
              onChange={(e) => setNotifMsg(e.target.value)}
              placeholder="Isi pesan pemberitahuan jadwal, regulasi, atau revisi laga..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <button
              type="submit"
              className="w-full py-2.5 rounded-xl bg-slate-900 text-white font-semibold cursor-pointer"
            >
              Kirim Notifikasi Real-Time
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
