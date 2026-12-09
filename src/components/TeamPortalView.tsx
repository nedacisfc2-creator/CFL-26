import React, { useMemo, useState } from 'react';
import {
  Bell,
  Building2,
  ClipboardList,
  Download,
  Edit3,
  FileSpreadsheet,
  ImagePlus,
  LayoutDashboard,
  Lock,
  Plus,
  Printer,
  Shirt,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import type {
  AuthSession,
  FitnessStatus,
  JerseyConfig,
  JerseyTemplate,
  Player,
  PlayerPosition,
  PublicTournamentState,
  Team,
} from '../types';
import {
  computeStandings,
  downloadCsvTemplate,
  exportPlayersToCsv,
  parsePlayersCsv,
  resizeImageFileToDataUrl,
} from '../utils/tournament';
import { FutCard } from './FutCard';
import { JerseySvg } from './JerseySvg';
import { TeamRadarChart, TeamTrendChart } from './PerformanceCharts';
import { TeamLogo } from './TeamLogo';
import { safeReadJson } from '../utils/api';
import { downloadScheduleA4Pdf } from '../utils/schedulePdf';

interface TeamPortalViewProps {
  state: PublicTournamentState;
  session: AuthSession | null;
  token: string | null;
  onOpenLogin: () => void;
  onRefreshState: () => void;
}

const FORMATION_COORDS: Record<Team['formation'], { label: string; x: number; y: number }[]> = {
  '1-2-1': [
    { label: 'GK', x: 50, y: 86 },
    { label: 'Anchor', x: 50, y: 64 },
    { label: 'Flank Kiri', x: 22, y: 42 },
    { label: 'Flank Kanan', x: 78, y: 42 },
    { label: 'Pivot', x: 50, y: 18 },
  ],
  '2-2': [
    { label: 'GK', x: 50, y: 86 },
    { label: 'Belakang Kiri', x: 30, y: 60 },
    { label: 'Belakang Kanan', x: 70, y: 60 },
    { label: 'Depan Kiri', x: 30, y: 24 },
    { label: 'Depan Kanan', x: 70, y: 24 },
  ],
  '3-1': [
    { label: 'GK', x: 50, y: 86 },
    { label: 'Sayap Kiri', x: 20, y: 48 },
    { label: 'Tengah', x: 50, y: 54 },
    { label: 'Sayap Kanan', x: 80, y: 48 },
    { label: 'Pivot', x: 50, y: 18 },
  ],
  power_play: [
    { label: 'Kiper Terbang', x: 50, y: 54 },
    { label: 'Flank Kiri', x: 18, y: 34 },
    { label: 'Flank Kanan', x: 82, y: 34 },
    { label: 'Pivot Kiri', x: 34, y: 16 },
    { label: 'Pivot Kanan', x: 66, y: 16 },
  ],
};

export const TeamPortalView: React.FC<TeamPortalViewProps> = ({
  state,
  session,
  token,
  onOpenLogin,
  onRefreshState,
}) => {
  const isAuthorized = session?.role === 'admin' || session?.role === 'team';
  const [adminSelectedTeamId, setAdminSelectedTeamId] = useState<string>(state.teams[0]?.id ?? '');

  const activeTeamId = session?.role === 'team' && session.teamId ? session.teamId : adminSelectedTeamId;
  const activeTeam = useMemo(
    () => state.teams.find((t) => t.id === activeTeamId) || state.teams[0],
    [state.teams, activeTeamId]
  );

  const [tab, setTab] = useState<'overview' | 'profile' | 'squad' | 'lineup' | 'tactics'>('overview');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isExportingSchedulePdf, setIsExportingSchedulePdf] = useState(false);

  // Squad form state
  const [editingPlayerId, setEditingPlayerId] = useState<string | null>(null);
  const [pName, setPName] = useState('');
  const [pBirth, setPBirth] = useState('2008-05-15');
  const [pNisn, setPNisn] = useState('');
  const [pClass, setPClass] = useState('');
  const [pPos, setPPos] = useState<PlayerPosition>('Flank');
  const [pNum, setPNum] = useState<number>(10);
  const [pFitness, setPFitness] = useState<FitnessStatus>('Bugar');
  const [pPhoto, setPPhoto] = useState<string>('');
  const [showFutGrid, setShowFutGrid] = useState(false);
  const [confirmDeletePlayerId, setConfirmDeletePlayerId] = useState<string | null>(null);
  const [deletingPlayerId, setDeletingPlayerId] = useState<string | null>(null);

  // Lineup / DSP state
  const teamMatches = useMemo(
    () =>
      activeTeam
        ? state.matches.filter((m) => m.homeTeamId === activeTeam.id || m.awayTeamId === activeTeam.id)
        : [],
    [activeTeam, state.matches]
  );
  const [selectedMatchId, setSelectedMatchId] = useState<string>('');
  const activeMatch = useMemo(
    () => teamMatches.find((m) => m.id === selectedMatchId) || teamMatches.find((m) => m.status !== 'finished') || teamMatches[0],
    [teamMatches, selectedMatchId]
  );

  const [startersDraft, setStartersDraft] = useState<string[]>([]);
  const [subsDraft, setSubsDraft] = useState<string[]>([]);
  const [captainDraft, setCaptainDraft] = useState<string>('');
  const [officialDraft, setOfficialDraft] = useState<string>('');
  const [jerseyChoiceDraft, setJerseyChoiceDraft] = useState<'home' | 'away'>('home');
  const [lineupLoadedMatchId, setLineupLoadedMatchId] = useState<string>('');

  // Sync lineup draft when match changes
  React.useEffect(() => {
    if (!activeMatch || !activeTeam) return;
    if (lineupLoadedMatchId === `${activeMatch.id}-${activeTeam.id}`) return;
    const isHome = activeMatch.homeTeamId === activeTeam.id;
    const existing = isHome ? activeMatch.homeLineup : activeMatch.awayLineup;
    setStartersDraft(existing.starters || []);
    setSubsDraft(existing.subs || []);
    setCaptainDraft(existing.captainId || '');
    setOfficialDraft(existing.coachOfficial || activeTeam.coachName);
    setJerseyChoiceDraft(isHome ? activeMatch.homeJerseyChoice : activeMatch.awayJerseyChoice);
    setLineupLoadedMatchId(`${activeMatch.id}-${activeTeam.id}`);
  }, [activeMatch, activeTeam, lineupLoadedMatchId]);

  // Team Logo & Biodata drafts
  const [bioName, setBioName] = useState<string>(activeTeam?.name ?? '');
  const [bioShortName, setBioShortName] = useState<string>(activeTeam?.shortName ?? '');
  const [bioCoach, setBioCoach] = useState<string>(activeTeam?.coachName ?? '');
  const [bioManager, setBioManager] = useState<string>(activeTeam?.managerName ?? '');
  const [bioPhone, setBioPhone] = useState<string>(activeTeam?.contactPhone ?? '');
  const [bioAddress, setBioAddress] = useState<string>(activeTeam?.schoolAddress ?? '');
  const [bioFoundedYear, setBioFoundedYear] = useState<number>(activeTeam?.foundedYear ?? 2000);
  const [bioMotto, setBioMotto] = useState<string>(activeTeam?.motto ?? '');
  const [bioDescription, setBioDescription] = useState<string>(activeTeam?.teamBio ?? '');
  const [logoDraft, setLogoDraft] = useState<string>(activeTeam?.logoUrl ?? '');
  const [savingProfile, setSavingProfile] = useState<boolean>(false);

  // Tactics & Jersey draft
  const [formationDraft, setFormationDraft] = useState<Team['formation']>(activeTeam?.formation ?? '1-2-1');
  const [notesDraft, setNotesDraft] = useState<string>(activeTeam?.tacticalNotes ?? '');
  const [homeJerseyDraft, setHomeJerseyDraft] = useState<JerseyConfig>(
    activeTeam?.jerseys.home ?? { template: 'solid', primaryColor: '#059669', secondaryColor: '#064e3b', accentColor: '#ffffff' }
  );
  const [awayJerseyDraft, setAwayJerseyDraft] = useState<JerseyConfig>(
    activeTeam?.jerseys.away ?? { template: 'sash', primaryColor: '#ffffff', secondaryColor: '#059669', accentColor: '#0f172a' }
  );

  React.useEffect(() => {
    if (!activeTeam) return;
    setBioName(activeTeam.name);
    setBioShortName(activeTeam.shortName);
    setBioCoach(activeTeam.coachName);
    setBioManager(activeTeam.managerName ?? '');
    setBioPhone(activeTeam.contactPhone ?? '');
    setBioAddress(activeTeam.schoolAddress);
    setBioFoundedYear(activeTeam.foundedYear);
    setBioMotto(activeTeam.motto ?? '');
    setBioDescription(activeTeam.teamBio ?? '');
    setLogoDraft(activeTeam.logoUrl ?? '');
    setFormationDraft(activeTeam.formation);
    setNotesDraft(activeTeam.tacticalNotes);
    setHomeJerseyDraft(activeTeam.jerseys.home);
    setAwayJerseyDraft(activeTeam.jerseys.away);
  }, [activeTeam?.id]);

  const teamPlayers = useMemo(
    () => (activeTeam ? state.players.filter((p) => p.teamId === activeTeam.id) : []),
    [activeTeam, state.players]
  );

  const teamMap = useMemo(() => new Map(state.teams.map((t) => [t.id, t])), [state.teams]);

  const standings = useMemo(
    () => (activeTeam ? computeStandings(state.teams, state.matches, state.settings, activeTeam.group) : []),
    [state.teams, state.matches, state.settings, activeTeam]
  );

  const teamNotifications = useMemo(
    () =>
      activeTeam
        ? state.notifications.filter((n) => n.teamId === 'ALL' || n.teamId === activeTeam.id)
        : [],
    [state.notifications, activeTeam]
  );

  if (!isAuthorized) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-5 sm:p-8 md:p-12 text-center max-w-xl mx-auto my-4 sm:my-8 space-y-4">
        <Lock className="w-10 h-10 text-emerald-700 mx-auto" />
        <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900">Portal Resmi Akun Tim Sekolah</h2>
        <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
          Masuk menggunakan <strong>Kode Akses Tim</strong> yang diberikan oleh Admin CFL 2026 untuk mengelola data pemain, foto Kartu FUT, import/export CSV, susunan pemain (DSP), pilihan jersey, dan papan taktik.
        </p>
        <button
          type="button"
          onClick={onOpenLogin}
          className="px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold cursor-pointer"
        >
          Masuk dengan Kode Tim
        </button>
      </div>
    );
  }

  if (!activeTeam) return null;

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await resizeImageFileToDataUrl(file, 420);
      setPPhoto(dataUrl);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat foto.');
    }
  };

  const resetPlayerForm = () => {
    setEditingPlayerId(null);
    setPName('');
    setPBirth('2008-05-15');
    setPNisn('');
    setPClass('');
    setPPos('Flank');
    setPNum(10);
    setPFitness('Bugar');
    setPPhoto('');
  };

  const startEditPlayer = (p: Player) => {
    setConfirmDeletePlayerId(null);
    setEditingPlayerId(p.id);
    setPName(p.fullName);
    setPBirth(p.birthDate);
    setPNisn(p.nisn);
    setPClass(p.classGrade);
    setPPos(p.position);
    setPNum(p.jerseyNumber);
    setPFitness(p.fitnessStatus);
    setPPhoto(p.photoUrl);
  };

  const handleSavePlayer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setErrorMsg(null);
    setFeedback(null);
    const url = editingPlayerId
      ? `/api/teams/${activeTeam.id}/players/${editingPlayerId}`
      : `/api/teams/${activeTeam.id}/players`;
    const method = editingPlayerId ? 'PUT' : 'POST';

    try {
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          fullName: pName,
          birthDate: pBirth,
          nisn: pNisn,
          classGrade: pClass,
          position: pPos,
          jerseyNumber: pNum,
          fitnessStatus: pFitness,
          photoUrl: pPhoto,
        }),
      });
      const data = await safeReadJson<{ error?: string }>(res);
      if (!res.ok) {
        setErrorMsg(data.error || 'Gagal menyimpan data pemain.');
        return;
      }
      setFeedback(editingPlayerId ? 'Data pemain diperbarui.' : 'Pemain baru ditambahkan ke skuad.');
      resetPlayerForm();
      onRefreshState();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal terhubung ke server.');
    }
  };

  const handleDeletePlayer = async (playerId: string) => {
    if (!token || !activeTeam) return;
    setErrorMsg(null);
    setFeedback(null);
    setDeletingPlayerId(playerId);
    try {
      const res = await fetch(`/api/teams/${activeTeam.id}/players/${playerId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const data = await safeReadJson<{ error?: string }>(res).catch(() => ({ error: undefined }));
        setErrorMsg(data.error || 'Gagal menghapus pemain dari skuad.');
        return;
      }
      if (editingPlayerId === playerId) {
        resetPlayerForm();
      }
      setConfirmDeletePlayerId(null);
      setFeedback('Pemain dihapus dari skuad.');
      onRefreshState();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus pemain dari skuad.');
    } finally {
      setDeletingPlayerId(null);
    }
  };

  const handleImportCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !token) return;
    setErrorMsg(null);
    setFeedback(null);
    try {
      const text = await file.text();
      const parsed = parsePlayersCsv(text);
      if (parsed.validRows.length === 0) {
        setErrorMsg(parsed.errors.join(' ') || 'Tidak ada baris valid pada CSV.');
        return;
      }
      const res = await fetch(`/api/teams/${activeTeam.id}/players/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ players: parsed.validRows }),
      });
      const data = await safeReadJson<{ importedCount?: number; error?: string }>(res);
      if (!res.ok) {
        setErrorMsg(data.error || 'Gagal mengimpor CSV.');
        return;
      }
      setFeedback(
        `Berhasil mengimpor ${data.importedCount ?? 0} pemain.${
          parsed.errors.length > 0 ? ` (${parsed.errors.length} baris dilewati)` : ''
        }`
      );
      e.target.value = '';
      onRefreshState();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengimpor CSV.');
    }
  };

  const handleSaveLineup = async () => {
    if (!activeMatch || !token) return;
    setErrorMsg(null);
    setFeedback(null);
    try {
      const res = await fetch(`/api/matches/${activeMatch.id}/lineup`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          teamId: activeTeam.id,
          starters: startersDraft,
          subs: subsDraft,
          captainId: captainDraft,
          coachOfficial: officialDraft,
          jerseyChoice: jerseyChoiceDraft,
        }),
      });
      const data = await safeReadJson<{ error?: string }>(res);
      if (!res.ok) {
        setErrorMsg(data.error || 'Gagal menyimpan DSP & jersey.');
        return;
      }
      setFeedback('Daftar Susunan Pemain (DSP) & pilihan jersey berhasil disimpan online!');
      onRefreshState();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan DSP & jersey.');
    }
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await resizeImageFileToDataUrl(file, 360, true);
      setLogoDraft(dataUrl);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat file logo.');
    }
  };

  const handleSaveTeamProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setSavingProfile(true);
    setErrorMsg(null);
    setFeedback(null);
    try {
      const res = await fetch(`/api/teams/${activeTeam.id}/profile`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          name: bioName,
          shortName: bioShortName,
          coachName: bioCoach,
          managerName: bioManager,
          contactPhone: bioPhone,
          schoolAddress: bioAddress,
          foundedYear: bioFoundedYear,
          motto: bioMotto,
          teamBio: bioDescription,
          logoUrl: logoDraft,
        }),
      });
      const data = await safeReadJson<{ error?: string }>(res);
      if (!res.ok) {
        setErrorMsg(data.error || 'Gagal menyimpan logo & biodata tim.');
        return;
      }
      setFeedback('Logo dan biodata tim berhasil diperbarui.');
      onRefreshState();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan logo & biodata tim.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSaveTacticsAndJerseys = async () => {
    if (!token) return;
    setErrorMsg(null);
    setFeedback(null);
    try {
      const res = await fetch(`/api/teams/${activeTeam.id}/profile`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          formation: formationDraft,
          tacticalNotes: notesDraft,
          jerseys: { home: homeJerseyDraft, away: awayJerseyDraft },
        }),
      });
      const data = await safeReadJson<{ error?: string }>(res);
      if (!res.ok) {
        setErrorMsg(data.error || 'Gagal menyimpan profil taktik & jersey.');
        return;
      }
      setFeedback('Formasi taktik dan desain jersey tim tersimpan.');
      onRefreshState();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan profil taktik & jersey.');
    }
  };

  const toggleStarter = (pid: string) => {
    setSubsDraft((prev) => prev.filter((id) => id !== pid));
    setStartersDraft((prev) => {
      if (prev.includes(pid)) return prev.filter((id) => id !== pid);
      if (prev.length >= 5) return prev;
      return [...prev, pid];
    });
  };

  const toggleSub = (pid: string) => {
    setStartersDraft((prev) => prev.filter((id) => id !== pid));
    setSubsDraft((prev) => (prev.includes(pid) ? prev.filter((id) => id !== pid) : [...prev, pid]));
  };

  const handleExportSchedulePdf = async (scope: 'team' | 'all') => {
    if (isExportingSchedulePdf) return;
    const targetMatches = scope === 'team' ? teamMatches : state.matches;
    if (targetMatches.length === 0) {
      setErrorMsg('Belum ada jadwal pertandingan yang tersedia untuk di-export.');
      return;
    }
    setIsExportingSchedulePdf(true);
    setErrorMsg(null);
    setFeedback(null);
    try {
      await downloadScheduleA4Pdf({
        state,
        matches: targetMatches,
        focusTeam: activeTeam,
        scopeLabel:
          scope === 'team'
            ? `Jadwal Khusus Tim: ${activeTeam.name} (${activeTeam.group})`
            : `Seluruh Jadwal Turnamen · Sorotan Tim: ${activeTeam.name}`,
      });
      setFeedback(
        scope === 'team'
          ? `PDF jadwal tim ${activeTeam.shortName} ukuran A4 berhasil diunduh.`
          : 'PDF seluruh jadwal turnamen ukuran A4 berhasil diunduh.'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membuat file PDF jadwal A4.');
    } finally {
      setIsExportingSchedulePdf(false);
    }
  };

  const coords = FORMATION_COORDS[formationDraft] || FORMATION_COORDS['1-2-1'];

  return (
    <div className="space-y-4 sm:space-y-6 pb-4 sm:pb-8">
      {/* Header */}
      <section className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 md:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-3 sm:gap-4 no-print">
        <div className="flex items-center gap-3 sm:gap-4 min-w-0">
          <TeamLogo team={activeTeam} size="md" className="shrink-0" />
          <div className="min-w-0">
            <p className="text-[11px] sm:text-xs font-semibold text-emerald-700 truncate">
              Portal Akun Tim · {activeTeam.group} · {activeTeam.shortName}
            </p>
            <h1 className="font-display text-lg sm:text-2xl font-bold text-slate-900 truncate">{activeTeam.name}</h1>
            <p className="text-[11px] sm:text-xs text-slate-500 truncate">
              {activeTeam.coachName} · {teamPlayers.length} Pemain Terdaftar
            </p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-3 w-full lg:w-auto">
          {session?.role === 'admin' && (
            <select
              value={activeTeam.id}
              onChange={(e) => {
                setAdminSelectedTeamId(e.target.value);
                setLineupLoadedMatchId('');
              }}
              className="w-full sm:w-auto rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold bg-white"
            >
              {state.teams.map((t) => (
                <option key={t.id} value={t.id}>
                  Kelola Tim: {t.name}
                </option>
              ))}
            </select>
          )}

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg max-w-full w-full sm:w-auto sm:overflow-x-auto">
            {(
              [
                { id: 'overview', label: 'Ringkasan', Icon: LayoutDashboard },
                { id: 'profile', label: 'Logo & Biodata', Icon: Building2 },
                { id: 'squad', label: 'Pemain & FUT', Icon: Users },
                { id: 'lineup', label: 'DSP & Jersey', Icon: ClipboardList },
                { id: 'tactics', label: 'Taktik & Kit', Icon: Shirt },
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
        </div>
      </section>

      {feedback && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800 no-print">
          {feedback}
        </div>
      )}
      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-800 no-print">
          {errorMsg}
        </div>
      )}

      {/* TAB 1: OVERVIEW & NOTIFICATIONS */}
      {tab === 'overview' && (
        <div className="grid lg:grid-cols-12 gap-4 sm:gap-6 items-start">
          <div className="lg:col-span-7 space-y-4 sm:space-y-6">
            <div className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5">
              <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 mb-3">Grafik Perkembangan Performa Tim</h2>
              <div className="grid md:grid-cols-2 gap-4 items-center">
                {activeTeam.performanceHistory.length > 0 && (
                  <TeamRadarChart
                    metrics={[
                      { label: 'Serangan', value: activeTeam.performanceHistory.at(-1)!.attackEff },
                      { label: 'Pertahanan', value: activeTeam.performanceHistory.at(-1)!.defenseSolid },
                      { label: 'Passing', value: activeTeam.performanceHistory.at(-1)!.passAcc },
                      { label: 'Transisi', value: activeTeam.performanceHistory.at(-1)!.transition },
                      { label: 'Disiplin', value: activeTeam.performanceHistory.at(-1)!.discipline },
                    ]}
                  />
                )}
                <TeamTrendChart history={activeTeam.performanceHistory} />
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5">
              <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 mb-3">Klasemen {activeTeam.group}</h2>
              <div className="overflow-x-auto -mx-1 px-1">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-2">#</th>
                      <th className="py-2 pr-2">Tim</th>
                      <th className="py-2 px-1.5 text-right">MN</th>
                      <th className="py-2 px-1.5 text-right">SG</th>
                      <th className="py-2 pl-1.5 text-right">Poin</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {standings.map((r, i) => (
                      <tr key={r.teamId} className={r.teamId === activeTeam.id ? 'bg-emerald-50/70 font-semibold' : ''}>
                        <td className="py-2.5 pr-2 font-mono">{i + 1}</td>
                        <td className="py-2.5 pr-2 max-w-[140px] sm:max-w-none truncate">{r.teamName}</td>
                        <td className="py-2.5 px-1.5 text-right font-mono">{r.played}</td>
                        <td className="py-2.5 px-1.5 text-right font-mono">{r.goalDifference}</td>
                        <td className="py-2.5 pl-1.5 text-right font-mono font-bold">{r.points}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 space-y-4 sm:space-y-6">
            <div className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 space-y-3">
              <div className="flex flex-col gap-2.5">
                <div className="flex items-center gap-2">
                  <Bell className="w-4 h-4 text-emerald-700 shrink-0" />
                  <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">Pemberitahuan & Jadwal Tim</h2>
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <button
                    type="button"
                    disabled={teamMatches.length === 0 || isExportingSchedulePdf}
                    onClick={() => void handleExportSchedulePdf('team')}
                    className="px-2.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <Download className={`w-3.5 h-3.5 shrink-0 ${isExportingSchedulePdf ? 'animate-bounce' : ''}`} />
                    <span className="truncate">{isExportingSchedulePdf ? 'Menyiapkan...' : 'PDF Jadwal Tim (A4)'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={state.matches.length === 0 || isExportingSchedulePdf}
                    onClick={() => void handleExportSchedulePdf('all')}
                    className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-700 font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <Download className="w-3.5 h-3.5 shrink-0 text-emerald-700" />
                    <span className="truncate">Semua Jadwal (A4)</span>
                  </button>
                </div>
              </div>
              <div className="divide-y divide-slate-100">
                {teamNotifications.map((n) => (
                  <div key={n.id} className="py-2.5 sm:py-3">
                    <p className="font-semibold text-sm text-slate-900">{n.title}</p>
                    <p className="text-xs text-slate-600 mt-1">{n.message}</p>
                  </div>
                ))}
                {teamMatches.map((m) => {
                  const opp = teamMap.get(m.homeTeamId === activeTeam.id ? m.awayTeamId : m.homeTeamId);
                  return (
                    <div key={m.id} className="py-2.5 sm:py-3 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 truncate">
                          {m.roundLabel} vs {opp?.name}
                        </p>
                        <p className="text-slate-500">
                          {m.date} · {m.time} WIB · {m.venue}
                        </p>
                      </div>
                      <span className="font-mono font-bold text-slate-800 shrink-0">
                        {m.status === 'scheduled' ? 'Jadwal' : `${m.homeScore}-${m.awayScore}`}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB: TEAM LOGO & BIODATA */}
      {tab === 'profile' && (
        <form onSubmit={handleSaveTeamProfile} className="grid lg:grid-cols-12 gap-4 sm:gap-6 items-start">
          {/* Logo Upload Card */}
          <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 md:p-6 space-y-4">
            <div className="flex items-center gap-2">
              <ImagePlus className="w-5 h-5 text-emerald-700" />
              <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">Logo Resmi Tim</h2>
            </div>

            <div className="flex flex-col items-center justify-center p-4 sm:p-6 rounded-xl sm:rounded-2xl border border-slate-200 bg-slate-50/70 space-y-3">
              {logoDraft ? (
                <div className="w-28 h-28 sm:w-32 sm:h-32 rounded-2xl border border-slate-200 bg-white p-2 flex items-center justify-center overflow-hidden shadow-sm">
                  <img src={logoDraft} alt={`Logo ${bioName}`} className="w-full h-full object-contain" />
                </div>
              ) : (
                <div className="w-28 h-28 sm:w-32 sm:h-32 rounded-2xl border border-dashed border-slate-300 bg-white flex flex-col items-center justify-center p-3">
                  <JerseySvg jersey={activeTeam.jerseys.home} size="md" />
                  <span className="text-[11px] text-slate-500 mt-1">Belum ada logo</span>
                </div>
              )}
              <div className="text-center">
                <p className="font-display font-bold text-sm text-slate-900">{bioName || activeTeam.name}</p>
                <p className="text-xs font-mono text-slate-500">
                  {bioShortName || activeTeam.shortName} · {activeTeam.group}
                </p>
              </div>
            </div>

            <div className="space-y-2 text-xs">
              <label className="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors">
                <Upload className="w-4 h-4" />
                {logoDraft ? 'Ganti Logo Tim (PNG/JPG)' : 'Unggah Logo Tim (PNG/JPG)'}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleLogoUpload}
                  className="hidden"
                />
              </label>
              {logoDraft && (
                <button
                  type="button"
                  onClick={() => setLogoDraft('')}
                  className="w-full py-2 rounded-xl border border-red-200 text-red-700 hover:bg-red-50 font-semibold cursor-pointer"
                >
                  Hapus Logo (Gunakan Jersey Default)
                </button>
              )}
              <p className="text-[11px] text-slate-500 leading-relaxed">
                Disarankan logo PNG transparan atau rasio 1:1. Logo tampil di halaman publik, tabel klasemen, modal detail tim, dan portal tim.
              </p>
            </div>
          </div>

          {/* Biodata Form Card */}
          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 md:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <Building2 className="w-5 h-5 text-emerald-700 shrink-0" />
                <div>
                  <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">Biodata & Identitas Tim</h2>
                  <p className="text-xs text-slate-500">
                    Perbarui profil sekolah, ofisial tim, kontak resmi, dan biodata publik tim Anda.
                  </p>
                </div>
              </div>
              <span className="text-xs font-semibold text-slate-600 font-mono">{activeTeam.group}</span>
            </div>

            <div className="grid sm:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Nama Tim / Sekolah *</label>
                <input
                  required
                  value={bioName}
                  onChange={(e) => setBioName(e.target.value)}
                  placeholder="Mis. SMAN 1 Ciamis"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Singkatan Tim *</label>
                <input
                  required
                  value={bioShortName}
                  onChange={(e) => setBioShortName(e.target.value.toUpperCase())}
                  maxLength={10}
                  placeholder="Mis. SMANSA"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm uppercase font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Nama Pelatih Kepala</label>
                <input
                  value={bioCoach}
                  onChange={(e) => setBioCoach(e.target.value)}
                  placeholder="Mis. Coach Dedi Kusnandar"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Manajer / Ofisial Tim</label>
                <input
                  value={bioManager}
                  onChange={(e) => setBioManager(e.target.value)}
                  placeholder="Mis. Bapak Hendra Wijaya, S.Pd."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">No. HP / WhatsApp Resmi</label>
                <input
                  value={bioPhone}
                  onChange={(e) => setBioPhone(e.target.value)}
                  placeholder="Mis. 0812-3456-7890"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Tahun Berdiri</label>
                <input
                  type="number"
                  min={1900}
                  max={2026}
                  value={bioFoundedYear}
                  onChange={(e) => setBioFoundedYear(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">Alamat Sekolah / Basecamp Latihan</label>
                <input
                  value={bioAddress}
                  onChange={(e) => setBioAddress(e.target.value)}
                  placeholder="Jl. Gunung Galuh No. 37, Ciamis"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">Motto / Slogan Tim</label>
                <input
                  value={bioMotto}
                  onChange={(e) => setBioMotto(e.target.value)}
                  placeholder="Mis. Sportif, Solid, Juara Galuh!"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">Biodata & Prestasi Singkat Tim</label>
                <textarea
                  rows={4}
                  value={bioDescription}
                  onChange={(e) => setBioDescription(e.target.value)}
                  placeholder="Tuliskan sejarah singkat tim futsal sekolah, jadwal latihan rutin, atau target musim ini..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="submit"
                disabled={savingProfile}
                className="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
              >
                {savingProfile ? 'Menyimpan...' : 'Simpan Logo & Biodata Tim'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* TAB 2: SQUAD CRUD + PHOTO + CSV + FUT */}
      {tab === 'squad' && (
        <div className="space-y-4 sm:space-y-6">
          {/* Form + CSV Actions */}
          <div className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 md:p-6 space-y-4 sm:space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5 sm:pb-4">
              <div>
                <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">
                  {editingPlayerId ? 'Edit Data Pemain' : 'Tambah Pemain Baru'}
                </h2>
                <p className="text-xs text-slate-500">
                  Field wajib: Nama Lengkap, Tanggal Lahir, NISN, Kelas, Posisi & Nomor Punggung
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => exportPlayersToCsv(activeTeam, teamPlayers)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Export CSV/Excel
                </button>
                <button
                  type="button"
                  onClick={downloadCsvTemplate}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" /> Template CSV
                </button>
                <label className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" /> Import CSV
                  <input type="file" accept=".csv,text/csv" onChange={handleImportCsv} className="hidden" />
                </label>
              </div>
            </div>

            <form onSubmit={handleSavePlayer} className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Nama Lengkap *</label>
                <input
                  required
                  value={pName}
                  onChange={(e) => setPName(e.target.value)}
                  placeholder="Nama lengkap sesuai rapor/KK"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Tanggal Lahir *</label>
                <input
                  required
                  type="date"
                  value={pBirth}
                  onChange={(e) => setPBirth(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">NISN *</label>
                <input
                  required
                  value={pNisn}
                  onChange={(e) => setPNisn(e.target.value)}
                  placeholder="10 digit NISN"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Kelas *</label>
                <input
                  required
                  value={pClass}
                  onChange={(e) => setPClass(e.target.value)}
                  placeholder="Mis. XI IPA 2"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Posisi Futsal *</label>
                <select
                  value={pPos}
                  onChange={(e) => setPPos(e.target.value as PlayerPosition)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  <option value="GK">GK (Kiper)</option>
                  <option value="Anchor">Anchor</option>
                  <option value="Flank">Flank</option>
                  <option value="Pivot">Pivot</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Nomor Punggung *</label>
                <input
                  required
                  type="number"
                  min={1}
                  max={99}
                  value={pNum}
                  onChange={(e) => setPNum(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Status Kebugaran</label>
                <select
                  value={pFitness}
                  onChange={(e) => setPFitness(e.target.value as FitnessStatus)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  <option value="Bugar">Bugar (Siap Tanding)</option>
                  <option value="Pemulihan">Pemulihan</option>
                  <option value="Cedera">Cedera</option>
                  <option value="Akumulasi Kartu">Akumulasi Kartu</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Foto Profil (Kartu FUT)</label>
                <div className="flex items-center gap-2">
                  <label className="flex-1 text-center py-2 px-3 rounded-lg border border-dashed border-slate-300 hover:border-emerald-600 cursor-pointer bg-slate-50 font-semibold text-slate-700">
                    {pPhoto ? 'Ganti Foto' : 'Unggah Foto'}
                    <input type="file" accept="image/*" onChange={handlePhotoUpload} className="hidden" />
                  </label>
                  {pPhoto && (
                    <img src={pPhoto} alt="Preview" className="w-9 h-9 rounded-lg object-cover border border-slate-200" />
                  )}
                </div>
              </div>

              <div className="sm:col-span-2 lg:col-span-4 flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="submit"
                  className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  {editingPlayerId ? 'Simpan Perubahan Pemain' : 'Tambahkan Pemain'}
                </button>
                {editingPlayerId && (
                  <button
                    type="button"
                    onClick={resetPlayerForm}
                    className="w-full sm:w-auto px-4 py-2.5 rounded-xl border border-slate-300 text-xs font-semibold cursor-pointer"
                  >
                    Batal Edit
                  </button>
                )}
              </div>
            </form>
          </div>

          {/* Squad List / FUT Cards */}
          <div className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 md:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2.5 mb-4">
              <h3 className="font-display text-base sm:text-lg font-bold text-slate-900">
                Daftar Skuad ({teamPlayers.length} Pemain)
              </h3>
              <button
                type="button"
                onClick={() => setShowFutGrid((v) => !v)}
                className="px-3.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-semibold cursor-pointer"
              >
                {showFutGrid ? 'Tampilkan Tabel Data' : 'Tampilkan Kartu FUT Skuad'}
              </button>
            </div>

            {showFutGrid ? (
              <div className="flex flex-wrap gap-4 justify-center md:justify-start">
                {teamPlayers.map((p) => (
                  <FutCard key={p.id} player={p} team={activeTeam} compact showDownload />
                ))}
              </div>
            ) : (
              <div className="overflow-x-auto -mx-1 px-1">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2.5 pr-3">Pemain</th>
                      <th className="py-2.5 px-2">NISN / Kelas</th>
                      <th className="hidden md:table-cell py-2.5 px-2">Tgl Lahir</th>
                      <th className="py-2.5 px-2">Posisi</th>
                      <th className="hidden sm:table-cell py-2.5 px-2">Kebugaran</th>
                      <th className="py-2.5 px-2 text-right">OVR</th>
                      <th className="py-2.5 pl-2 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {teamPlayers.map((p) => (
                      <tr key={p.id} className="hover:bg-slate-50">
                        <td className="py-3 pr-3">
                          <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-lg bg-slate-100 overflow-hidden flex items-center justify-center shrink-0 font-mono font-bold text-slate-600">
                              {p.photoUrl ? (
                                <img src={p.photoUrl} alt={p.fullName} className="w-full h-full object-cover" />
                              ) : (
                                `#${p.jerseyNumber}`
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="font-semibold text-slate-900 truncate max-w-[130px] sm:max-w-none">
                                #{p.jerseyNumber} {p.fullName}
                              </p>
                              <p className="text-[11px] text-slate-500">
                                {p.stats.goals}G · {p.stats.assists}A
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-2 font-mono text-slate-700 whitespace-nowrap">
                          {p.nisn}
                          <span className="block font-sans text-slate-500">{p.classGrade}</span>
                        </td>
                        <td className="hidden md:table-cell py-3 px-2 font-mono text-slate-600 whitespace-nowrap">{p.birthDate}</td>
                        <td className="py-3 px-2 font-semibold text-slate-800">{p.position}</td>
                        <td className="hidden sm:table-cell py-3 px-2 whitespace-nowrap">
                          <span className={p.fitnessStatus === 'Bugar' ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
                            {p.fitnessStatus}
                          </span>
                        </td>
                        <td className="py-3 px-2 text-right font-mono font-bold text-slate-900">{p.fut.ovr}</td>
                        <td className="py-3 pl-2 text-right whitespace-nowrap">
                          {confirmDeletePlayerId === p.id ? (
                            <div className="inline-flex items-center gap-1.5">
                              <span className="text-[11px] font-semibold text-red-700">Hapus?</span>
                              <button
                                type="button"
                                disabled={deletingPlayerId === p.id}
                                onClick={() => void handleDeletePlayer(p.id)}
                                className="px-2 py-1 rounded bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-[11px] font-semibold cursor-pointer"
                              >
                                {deletingPlayerId === p.id ? 'Menghapus...' : 'Ya'}
                              </button>
                              <button
                                type="button"
                                disabled={deletingPlayerId === p.id}
                                onClick={() => setConfirmDeletePlayerId(null)}
                                className="px-2 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold cursor-pointer"
                              >
                                Batal
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => startEditPlayer(p)}
                                className="p-1.5 rounded hover:bg-slate-200 text-slate-600 cursor-pointer"
                                aria-label="Edit Pemain"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeletePlayerId(p.id)}
                                className="p-1.5 rounded hover:bg-red-100 text-red-600 cursor-pointer"
                                aria-label="Hapus Pemain"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: LINEUP DSP & PRE-MATCH JERSEY SELECTION */}
      {tab === 'lineup' && (
        <div className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 md:p-6 space-y-5 sm:space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 border-b border-slate-100 pb-3.5 sm:pb-4 no-print">
            <div>
              <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">
                Daftar Susunan Pemain (DSP) & Pemilihan Jersey Laga
              </h2>
              <p className="text-[11px] sm:text-xs text-slate-500">
                Pilih 5 pemain inti, cadangan, kapten, serta jersey Home/Away sebelum kick-off. Siap cetak A4.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full sm:w-auto">
              <select
                value={activeMatch?.id ?? ''}
                onChange={(e) => {
                  setSelectedMatchId(e.target.value);
                  setLineupLoadedMatchId('');
                }}
                className="w-full sm:w-auto rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold bg-white"
              >
                {teamMatches.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.roundLabel} — {teamMap.get(m.homeTeamId)?.shortName} vs {teamMap.get(m.awayTeamId)?.shortName}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => window.print()}
                className="w-full sm:w-auto px-3.5 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
              >
                <Printer className="w-4 h-4" /> Cetak DSP (A4)
              </button>
            </div>
          </div>

          {activeMatch && (
            <div className="grid lg:grid-cols-12 gap-6 items-start no-print">
              {/* Jersey Selection & Official */}
              <div className="lg:col-span-4 space-y-4 border border-slate-200 rounded-xl p-4">
                <h3 className="font-display font-bold text-sm text-slate-900">Pilih Jersey Pertandingan</h3>
                <div className="grid grid-cols-2 gap-3">
                  {(['home', 'away'] as const).map((choice) => (
                    <button
                      key={choice}
                      type="button"
                      onClick={() => setJerseyChoiceDraft(choice)}
                      className={`p-3 rounded-xl border-2 flex flex-col items-center gap-2 cursor-pointer transition-colors ${
                        jerseyChoiceDraft === choice
                          ? 'border-emerald-600 bg-emerald-50/70'
                          : 'border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <JerseySvg jersey={activeTeam.jerseys[choice]} size="md" />
                      <span className="text-xs font-bold uppercase text-slate-900">Jersey {choice}</span>
                    </button>
                  ))}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Kapten Tim</label>
                  <select
                    value={captainDraft}
                    onChange={(e) => setCaptainDraft(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
                  >
                    <option value="">-- Pilih Kapten --</option>
                    {teamPlayers.map((p) => (
                      <option key={p.id} value={p.id}>
                        #{p.jerseyNumber} {p.fullName}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Pelatih / Ofisial Bench</label>
                  <input
                    value={officialDraft}
                    onChange={(e) => setOfficialDraft(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>

                <button
                  type="button"
                  onClick={handleSaveLineup}
                  className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer"
                >
                  Simpan DSP & Pilihan Jersey Online
                </button>
              </div>

              {/* Player Starter / Sub Selector */}
              <div className="lg:col-span-8 space-y-3">
                <div className="flex items-center justify-between text-xs text-slate-600">
                  <span>
                    Inti Terpilih: <strong className="font-mono text-emerald-700">{startersDraft.length}/5</strong> · Cadangan:{' '}
                    <strong className="font-mono text-indigo-700">{subsDraft.length}</strong>
                  </span>
                  <span>Klik Inti atau Cadangan untuk memasukkan ke DSP</span>
                </div>

                <div className="border border-slate-200 rounded-xl divide-y divide-slate-100">
                  {teamPlayers.map((p) => {
                    const isStarter = startersDraft.includes(p.id);
                    const isSub = subsDraft.includes(p.id);
                    return (
                      <div key={p.id} className="p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                        <div>
                          <p className="font-semibold text-slate-900">
                            #{p.jerseyNumber} {p.fullName}
                          </p>
                          <p className="text-slate-500">
                            {p.position} · NISN {p.nisn} · {p.fitnessStatus}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => toggleStarter(p.id)}
                            className={`px-3 py-1.5 rounded-lg font-semibold border cursor-pointer ${
                              isStarter
                                ? 'bg-emerald-600 text-white border-emerald-600'
                                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                            }`}
                          >
                            {isStarter ? 'Inti ✓' : 'Pilih Inti'}
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleSub(p.id)}
                            className={`px-3 py-1.5 rounded-lg font-semibold border cursor-pointer ${
                              isSub
                                ? 'bg-indigo-600 text-white border-indigo-600'
                                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                            }`}
                          >
                            {isSub ? 'Cadangan ✓' : 'Cadangan'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* Print-Only A4 Lineup Sheet */}
          {activeMatch && (
            <div className="hidden print:block a4-lineup-page space-y-4 text-slate-900">
              <div className="border-b-2 border-slate-900 pb-3 flex justify-between items-center">
                <div>
                  <p className="text-xs font-bold uppercase">{state.settings.name}</p>
                  <h2 className="font-display text-2xl font-extrabold">DAFTAR SUSUNAN PEMAIN (DSP) — {activeTeam.name}</h2>
                  <p className="text-xs">
                    {activeMatch.roundLabel} · {activeMatch.date} {activeMatch.time} WIB · {activeMatch.venue}
                  </p>
                </div>
                <JerseySvg jersey={activeTeam.jerseys[jerseyChoiceDraft]} size="sm" />
              </div>
              <p className="text-xs">
                Pelatih / Ofisial: <strong>{officialDraft || activeTeam.coachName}</strong> · Jersey:{' '}
                <strong className="uppercase">{jerseyChoiceDraft}</strong>
              </p>
              <table className="w-full text-xs border border-slate-400 border-collapse">
                <thead>
                  <tr className="bg-slate-100 border-b border-slate-400">
                    <th className="p-2 border-r border-slate-300 text-left">Status</th>
                    <th className="p-2 border-r border-slate-300 text-left">No</th>
                    <th className="p-2 border-r border-slate-300 text-left">Nama Lengkap</th>
                    <th className="p-2 border-r border-slate-300 text-left">Posisi</th>
                    <th className="p-2 text-left">NISN</th>
                  </tr>
                </thead>
                <tbody>
                  {startersDraft.map((id) => {
                    const p = teamPlayers.find((x) => x.id === id);
                    if (!p) return null;
                    return (
                      <tr key={id} className="border-b border-slate-300">
                        <td className="p-2 border-r border-slate-300 font-bold">INTI {captainDraft === id ? '(KAPTEN)' : ''}</td>
                        <td className="p-2 border-r border-slate-300 font-mono">#{p.jerseyNumber}</td>
                        <td className="p-2 border-r border-slate-300 font-semibold">{p.fullName}</td>
                        <td className="p-2 border-r border-slate-300">{p.position}</td>
                        <td className="p-2 font-mono">{p.nisn}</td>
                      </tr>
                    );
                  })}
                  {subsDraft.map((id) => {
                    const p = teamPlayers.find((x) => x.id === id);
                    if (!p) return null;
                    return (
                      <tr key={id} className="border-b border-slate-300">
                        <td className="p-2 border-r border-slate-300">CADANGAN</td>
                        <td className="p-2 border-r border-slate-300 font-mono">#{p.jerseyNumber}</td>
                        <td className="p-2 border-r border-slate-300">{p.fullName}</td>
                        <td className="p-2 border-r border-slate-300">{p.position}</td>
                        <td className="p-2 font-mono">{p.nisn}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: TACTICAL BOARD & JERSEY DESIGNER */}
      {tab === 'tactics' && (
        <div className="grid lg:grid-cols-12 gap-4 sm:gap-6 items-start">
          {/* Tactical Court Board */}
          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 md:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">Papan Taktik & Formasi Futsal</h2>
              <div className="flex gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto max-w-full">
                {(['1-2-1', '2-2', '3-1', 'power_play'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setFormationDraft(f)}
                    className={`px-2.5 py-1 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap shrink-0 ${
                      formationDraft === f ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    {f === 'power_play' ? 'Power Play' : f}
                  </button>
                ))}
              </div>
            </div>

            {/* SVG Futsal Court */}
            <div className="relative aspect-[3/4] max-w-sm mx-auto rounded-xl overflow-hidden border border-emerald-800 bg-emerald-700 p-3">
              <svg viewBox="0 0 100 100" className="w-full h-full">
                {/* Pitch lines */}
                <rect x="4" y="4" width="92" height="92" fill="none" stroke="rgba(255,255,255,0.6)" strokeWidth="0.8" />
                <line x1="4" y1="50" x2="96" y2="50" stroke="rgba(255,255,255,0.5)" strokeWidth="0.7" />
                <circle cx="50" cy="50" r="11" fill="none" stroke="rgba(255,255,255,0.5)" strokeWidth="0.7" />
                <path d="M32 4 A18 18 0 0 0 68 4" fill="none" stroke="rgba(255,255,255,0.5)" strokeWidth="0.7" />
                <path d="M32 96 A18 18 0 0 1 68 96" fill="none" stroke="rgba(255,255,255,0.5)" strokeWidth="0.7" />

                {coords.map((slot, idx) => {
                  const assigned = teamPlayers[idx];
                  return (
                    <g key={slot.label}>
                      <circle
                        cx={slot.x}
                        cy={slot.y}
                        r="6.2"
                        fill={idx === 0 ? '#f59e0b' : homeJerseyDraft.primaryColor}
                        stroke="#ffffff"
                        strokeWidth="1.2"
                      />
                      <text
                        x={slot.x}
                        y={slot.y + 1.4}
                        textAnchor="middle"
                        fontSize="4.2"
                        fontWeight="800"
                        fill="#ffffff"
                      >
                        {assigned ? `#${assigned.jerseyNumber}` : idx + 1}
                      </text>
                      <text
                        x={slot.x}
                        y={slot.y + 9.5}
                        textAnchor="middle"
                        fontSize="3.4"
                        fontWeight="700"
                        fill="#ecfdf5"
                      >
                        {assigned ? assigned.fullName.split(' ')[0] : slot.label}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Instruksi Taktik Pelatih</label>
              <textarea
                rows={3}
                value={notesDraft}
                onChange={(e) => setNotesDraft(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
          </div>

          {/* Jersey Customizer */}
          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 md:p-6 space-y-4 sm:space-y-5">
            <div className="flex items-center gap-2">
              <Shirt className="w-5 h-5 text-emerald-700" />
              <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">Desainer Jersey Tim (Home & Away)</h2>
            </div>

            {(
              [
                { title: 'Jersey Utama (Home)', state: homeJerseyDraft, setter: setHomeJerseyDraft },
                { title: 'Jersey Tandang (Away)', state: awayJerseyDraft, setter: setAwayJerseyDraft },
              ] as const
            ).map((kit) => (
              <div key={kit.title} className="border border-slate-200 rounded-xl p-3.5 sm:p-4 space-y-3">
                <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
                  <div className="space-y-2 flex-1 w-full">
                    <h3 className="font-display font-bold text-sm text-slate-900">{kit.title}</h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-2 text-xs">
                      <div>
                        <label className="block text-slate-600 mb-1">Template Corak</label>
                        <select
                          value={kit.state.template}
                          onChange={(e) => kit.setter({ ...kit.state, template: e.target.value as JerseyTemplate })}
                          className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 bg-white"
                        >
                          <option value="solid">Polos Klasik</option>
                          <option value="stripes">Garis Vertikal</option>
                          <option value="sash">Selempang Diagonal</option>
                          <option value="chevron">Chevron V-Shape</option>
                          <option value="hoops">Garis Horizontal</option>
                        </select>
                      </div>
                      <div className="grid grid-cols-3 gap-1.5">
                        <div>
                          <label className="block text-[10px] text-slate-500">Utama</label>
                          <input
                            type="color"
                            value={kit.state.primaryColor}
                            onChange={(e) => kit.setter({ ...kit.state, primaryColor: e.target.value })}
                            className="w-full h-8 rounded cursor-pointer border border-slate-300"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-500">Corak</label>
                          <input
                            type="color"
                            value={kit.state.secondaryColor}
                            onChange={(e) => kit.setter({ ...kit.state, secondaryColor: e.target.value })}
                            className="w-full h-8 rounded cursor-pointer border border-slate-300"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-500">Aksen</label>
                          <input
                            type="color"
                            value={kit.state.accentColor}
                            onChange={(e) => kit.setter({ ...kit.state, accentColor: e.target.value })}
                            className="w-full h-8 rounded cursor-pointer border border-slate-300"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                  <JerseySvg jersey={kit.state} number={10} size="lg" />
                </div>
              </div>
            ))}

            <button
              type="button"
              onClick={handleSaveTacticsAndJerseys}
              className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold cursor-pointer"
            >
              Simpan Taktik & Desain Jersey Tim
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
