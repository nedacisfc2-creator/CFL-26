import React, { useMemo, useState } from 'react';
import { Calendar, CheckCircle2, Clock, Download, GitBranch, Printer, Radio, ShieldCheck, Trophy, X } from 'lucide-react';
import type { AuthSession, Match, PublicTournamentState, TournamentFormat } from '../types';
import { computeMatchEndTime, computeStandings } from '../utils/tournament';
import { downloadMatchLineupA4Pdf } from '../utils/lineupPdf';
import { JerseySvg } from './JerseySvg';
import { TeamLogo } from './TeamLogo';

interface ScheduleAndLineupViewProps {
  state: PublicTournamentState;
  session?: AuthSession | null;
}

const FORMAT_LABELS: Record<TournamentFormat, string> = {
  league: 'Sistem Liga (1 Tabel Klasemen)',
  group_only: 'Sistem Grup Saja',
  group_knockout: 'Sistem Grup + Gugur (Knockout)',
  round_robin: 'Sistem Ronde / Setengah Kompetisi',
  knockout: 'Sistem Gugur Langsung',
  custom: 'Format Kustom Panitia',
};

export const ScheduleAndLineupView: React.FC<ScheduleAndLineupViewProps> = ({ state, session }) => {
  const canViewDsp = Boolean(session && session.role !== 'public');
  const [stageFilter, setStageFilter] = useState<'all' | 'standings' | 'live' | 'results' | 'knockout'>('all');
  const [printMatch, setPrintMatch] = useState<Match | null>(null);
  const [isExportingLineupPdf, setIsExportingLineupPdf] = useState(false);

  const handleExportLineupPdf = async () => {
    if (!printMatch || isExportingLineupPdf) return;
    setIsExportingLineupPdf(true);
    try {
      await downloadMatchLineupA4Pdf({ state, match: printMatch });
    } finally {
      setIsExportingLineupPdf(false);
    }
  };

  const isGroupOnly = state.settings.format === 'group_only';
  const isLeagueOnly = state.settings.format === 'league' || state.settings.format === 'round_robin';
  const hideKnockout = isGroupOnly || isLeagueOnly;
  const legModeLabel =
    state.settings.groupLegMode === 'home_away'
      ? 'Tandang Kandang (2 Pertemuan)'
      : 'Tandang (1 Pertemuan)';
  const halfMins = state.settings.halfDurationMinutes ?? 20;
  const htMins = state.settings.halftimeMinutes ?? 5;

  const teamMap = useMemo(() => new Map(state.teams.map((t) => [t.id, t])), [state.teams]);
  const playerMap = useMemo(() => new Map(state.players.map((p) => [p.id, p])), [state.players]);

  const isGroupedFormat =
    state.settings.format === 'group_only' || state.settings.format === 'group_knockout';

  const standingsGroups = useMemo(() => {
    if (!isGroupedFormat) {
      return [
        {
          title: 'Tabel Klasemen Liga',
          rows: computeStandings(state.teams, state.matches, state.settings),
        },
      ];
    }
    const groupNames = Array.from(new Set(state.teams.map((t) => t.group))).sort();
    return groupNames.map((grp) => ({
      title: `Klasemen ${grp}`,
      rows: computeStandings(state.teams, state.matches, state.settings, grp),
    }));
  }, [state.teams, state.matches, state.settings, isGroupedFormat]);

  const baseMatches = useMemo(() => {
    return state.matches.filter((m) => {
      if (isGroupOnly && m.stage !== 'group') return false;
      if (isLeagueOnly && m.stage !== 'round_robin' && m.stage !== 'group') return false;
      return true;
    });
  }, [state.matches, isGroupOnly, isLeagueOnly]);

  const liveMatches = useMemo(
    () => baseMatches.filter((m) => m.status === 'live'),
    [baseMatches]
  );

  const finishedMatches = useMemo(
    () =>
      baseMatches
        .filter((m) => m.status === 'finished')
        .slice()
        .sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`)),
    [baseMatches]
  );

  const upcomingMatches = useMemo(
    () =>
      baseMatches
        .filter((m) => m.status === 'scheduled')
        .slice()
        .sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`)),
    [baseMatches]
  );

  const filteredMatches = useMemo(() => {
    if (stageFilter === 'live') return liveMatches;
    if (stageFilter === 'results') return finishedMatches;
    if (stageFilter === 'knockout') {
      return state.matches.filter((m) => ['quarterfinal', 'semifinal', 'final'].includes(m.stage));
    }
    return baseMatches;
  }, [stageFilter, liveMatches, finishedMatches, baseMatches, state.matches]);

  const semifinals = state.matches.filter((m) => m.stage === 'semifinal');
  const finals = state.matches.filter((m) => m.stage === 'final');

  const tabs = hideKnockout
    ? ([
        { id: 'all', label: 'Semua Jadwal', Icon: Calendar },
        { id: 'standings', label: 'Tabel Klasemen', Icon: Trophy },
        { id: 'live', label: `Live Score${liveMatches.length > 0 ? ` (${liveMatches.length})` : ''}`, Icon: Radio },
        { id: 'results', label: `Riwayat Hasil (${finishedMatches.length})`, Icon: CheckCircle2 },
      ] as const)
    : ([
        { id: 'all', label: 'Semua Laga', Icon: Calendar },
        { id: 'standings', label: 'Tabel Klasemen', Icon: Trophy },
        { id: 'live', label: `Live Score${liveMatches.length > 0 ? ` (${liveMatches.length})` : ''}`, Icon: Radio },
        { id: 'results', label: `Riwayat Hasil (${finishedMatches.length})`, Icon: CheckCircle2 },
        { id: 'knockout', label: 'Bagan Gugur', Icon: GitBranch },
      ] as const);

  return (
    <div className="space-y-5 sm:space-y-8 pb-4 sm:pb-6">
      {/* Format Header */}
      <section className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 md:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-3 sm:gap-4 no-print">
        <div className="min-w-0">
          <p className="text-[11px] sm:text-xs font-semibold text-emerald-700">Format Kompetisi Aktif</p>
          <h1 className="font-display text-lg sm:text-2xl font-bold text-slate-900 mt-0.5 leading-snug">
            {FORMAT_LABELS[state.settings.format]}
            {(state.settings.format === 'league' ||
              state.settings.format === 'group_only' ||
              state.settings.format === 'group_knockout' ||
              state.settings.format === 'round_robin') && (
              <span className="text-sm sm:text-base font-semibold text-slate-600"> · {legModeLabel}</span>
            )}
          </h1>
          <p className="text-[11px] sm:text-xs text-slate-500 mt-1">
            Durasi: 2 × {halfMins} mnt (istirahat {htMins} mnt) · Poin: M {state.settings.pointsWin} · S{' '}
            {state.settings.pointsDraw} · K {state.settings.pointsLoss} · {state.settings.venue}
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg max-w-full w-full lg:w-auto sm:overflow-x-auto">
          {tabs.map((tab) => {
            const TabIcon = tab.Icon;
            const isActive = stageFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStageFilter(tab.id)}
                title={tab.label}
                aria-label={tab.label}
                className={`relative flex-1 sm:flex-initial px-2 sm:px-3 py-2 sm:py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap inline-flex items-center justify-center gap-1.5 shrink-0 ${
                  isActive
                    ? 'bg-white text-emerald-700 sm:text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.id === 'live' && liveMatches.length > 0 && (
                  <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse sm:static absolute top-1.5 right-2" />
                )}
                <TabIcon className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
                <span className="hidden sm:inline">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Standings Table Only */}
      {stageFilter === 'standings' && (
        <section className="space-y-4 sm:space-y-5 no-print">
          {standingsGroups.map((grp) => (
            <div
              key={grp.title}
              className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 md:p-6 space-y-3 sm:space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Trophy className="w-4 h-4 sm:w-5 sm:h-5 text-emerald-700 shrink-0" />
                  <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900">{grp.title}</h2>
                </div>
                <span className="text-[11px] sm:text-xs text-slate-500">
                  {grp.rows.length} Tim · Menang {state.settings.pointsWin} · Seri{' '}
                  {state.settings.pointsDraw} · Kalah {state.settings.pointsLoss}
                </span>
              </div>

              <div className="overflow-x-auto -mx-3.5 sm:mx-0 px-3.5 sm:px-0">
                <table className="w-full text-left border-collapse text-xs sm:text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 text-[11px] sm:text-xs">
                      <th className="py-2 sm:py-2.5 pr-1.5 sm:pr-2 w-6 sm:w-8">#</th>
                      <th className="py-2 sm:py-2.5 px-1.5 sm:px-2">Tim Sekolah</th>
                      <th className="py-2 sm:py-2.5 px-1.5 sm:px-2 text-center">MN</th>
                      <th className="py-2 sm:py-2.5 px-1.5 sm:px-2 text-center">M</th>
                      <th className="py-2 sm:py-2.5 px-2 text-center hidden sm:table-cell">S</th>
                      <th className="py-2 sm:py-2.5 px-2 text-center hidden sm:table-cell">K</th>
                      <th className="py-2 sm:py-2.5 px-2 text-center hidden sm:table-cell">GM</th>
                      <th className="py-2 sm:py-2.5 px-2 text-center hidden sm:table-cell">GK</th>
                      <th className="py-2 sm:py-2.5 px-1.5 sm:px-2 text-center">SG</th>
                      <th className="py-2 sm:py-2.5 px-1.5 sm:px-2 text-center font-bold text-slate-800">Poin</th>
                      <th className="py-2 sm:py-2.5 pl-2 text-right hidden md:table-cell">5 Laga</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {grp.rows.map((row, idx) => {
                      const team = teamMap.get(row.teamId);
                      return (
                        <tr
                          key={row.teamId}
                          className={idx === 0 ? 'bg-emerald-50/40' : 'hover:bg-slate-50/70'}
                        >
                          <td className="py-2.5 sm:py-3 pr-1.5 sm:pr-2 font-mono font-bold text-slate-500 tabular-nums">
                            {idx + 1}
                          </td>
                          <td className="py-2.5 sm:py-3 px-1.5 sm:px-2">
                            <div className="flex items-center gap-2 sm:gap-2.5">
                              {team && <TeamLogo team={team} size="sm" className="w-6 h-6 sm:w-7 sm:h-7 shrink-0" />}
                              <div className="min-w-0">
                                <p className="font-semibold text-slate-900 truncate max-w-[125px] sm:max-w-none">
                                  {row.teamName}
                                </p>
                                <p className="text-[10px] sm:text-[11px] font-mono text-slate-500">
                                  {row.shortName}
                                </p>
                              </div>
                            </div>
                          </td>
                          <td className="py-2.5 sm:py-3 px-1.5 sm:px-2 text-center font-mono tabular-nums">
                            {row.played}
                          </td>
                          <td className="py-2.5 sm:py-3 px-1.5 sm:px-2 text-center font-mono tabular-nums text-emerald-700">
                            {row.won}
                          </td>
                          <td className="py-2.5 sm:py-3 px-2 text-center font-mono tabular-nums text-slate-600 hidden sm:table-cell">
                            {row.drawn}
                          </td>
                          <td className="py-2.5 sm:py-3 px-2 text-center font-mono tabular-nums text-red-600 hidden sm:table-cell">
                            {row.lost}
                          </td>
                          <td className="py-2.5 sm:py-3 px-2 text-center font-mono tabular-nums hidden sm:table-cell">
                            {row.goalsFor}
                          </td>
                          <td className="py-2.5 sm:py-3 px-2 text-center font-mono tabular-nums hidden sm:table-cell">
                            {row.goalsAgainst}
                          </td>
                          <td className="py-2.5 sm:py-3 px-1.5 sm:px-2 text-center font-mono tabular-nums font-semibold">
                            {row.goalDifference > 0 ? `+${row.goalDifference}` : row.goalDifference}
                          </td>
                          <td className="py-2.5 sm:py-3 px-1.5 sm:px-2 text-center font-mono font-extrabold text-slate-900 tabular-nums">
                            {row.points}
                          </td>
                          <td className="py-2.5 sm:py-3 pl-2 text-right hidden md:table-cell">
                            <div className="inline-flex items-center gap-1">
                              {row.form.length === 0 ? (
                                <span className="text-xs text-slate-400">-</span>
                              ) : (
                                row.form.map((f, fIdx) => (
                                  <span
                                    key={fIdx}
                                    className={`w-5 h-5 rounded text-[10px] font-mono font-bold inline-flex items-center justify-center ${
                                      f === 'W'
                                        ? 'bg-emerald-100 text-emerald-800'
                                        : f === 'D'
                                        ? 'bg-slate-200 text-slate-700'
                                        : 'bg-red-100 text-red-700'
                                    }`}
                                  >
                                    {f}
                                  </span>
                                ))
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </section>
      )}

      {/* Live Score Notice + Upcoming Next Matches when Live tab active & no live match */}
      {stageFilter === 'live' && (
        <section className="space-y-3 sm:space-y-4 no-print">
          <div className="bg-slate-900 text-white rounded-xl sm:rounded-2xl p-3.5 sm:p-5 md:p-6 flex flex-wrap items-center justify-between gap-3 sm:gap-4">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-red-500/20 border border-red-400/30 flex items-center justify-center shrink-0">
                <Radio className="w-4 h-4 sm:w-5 sm:h-5 text-red-400" />
              </div>
              <div>
                <h2 className="font-display text-base sm:text-lg font-bold">Live Score Pertandingan</h2>
                <p className="text-[11px] sm:text-xs text-slate-300">
                  {liveMatches.length > 0
                    ? `${liveMatches.length} pertandingan sedang berlangsung secara langsung sekarang`
                    : 'Belum ada pertandingan yang sedang live saat ini'}
                </p>
              </div>
            </div>
            <span className="font-mono text-xs px-3 py-1.5 rounded-lg bg-white/10 text-slate-200">
              {upcomingMatches.length} Laga Menunggu
            </span>
          </div>

          {liveMatches.length === 0 && upcomingMatches.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 space-y-3">
              <div className="flex items-center gap-2 text-slate-800">
                <Clock className="w-4 h-4 text-indigo-600" />
                <h3 className="font-display font-bold text-sm">Jadwal Pertandingan Berikutnya</h3>
              </div>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {upcomingMatches.slice(0, 6).map((m) => {
                  const home = teamMap.get(m.homeTeamId);
                  const away = teamMap.get(m.awayTeamId);
                  if (!home || !away) return null;
                  return (
                    <div
                      key={m.id}
                      className="border border-slate-200 rounded-xl p-3 sm:p-3.5 bg-slate-50/70 space-y-2"
                    >
                      <div className="flex items-center justify-between text-[11px] text-slate-500">
                        <span className="font-semibold text-slate-700">{m.roundLabel}</span>
                        <span className="font-mono">
                          {m.date} · {m.time}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-xs font-bold text-slate-900">
                        <span className="flex items-center gap-1.5 truncate">
                          <TeamLogo team={home} size="sm" />
                          <span className="truncate">{home.shortName}</span>
                        </span>
                        <span className="font-mono text-slate-400">vs</span>
                        <span className="flex items-center gap-1.5 truncate">
                          <span className="truncate">{away.shortName}</span>
                          <TeamLogo team={away} size="sm" />
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Riwayat Hasil Header when Results tab active */}
      {stageFilter === 'results' && (
        <section className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 flex flex-wrap items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-emerald-100 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-5 h-5 text-emerald-700" />
            </div>
            <div>
              <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">
                Riwayat Hasil Pertandingan
              </h2>
              <p className="text-[11px] sm:text-xs text-slate-500">
                Rekap skor akhir, pencetak gol, kartu, dan susunan pemain seluruh laga yang telah selesai
              </p>
            </div>
          </div>
          <span className="font-mono text-xs font-semibold px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200">
            {finishedMatches.length} Laga Selesai
          </span>
        </section>
      )}

      {/* Knockout Bracket Visual */}
      {!hideKnockout && (semifinals.length > 0 || finals.length > 0) && stageFilter !== 'standings' && stageFilter !== 'live' && stageFilter !== 'results' && (
        <section className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 md:p-6 no-print">
          <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 mb-3 sm:mb-4">Bagan Fase Gugur (Knockout)</h2>
          <div className="grid md:grid-cols-2 gap-6 items-center">
            <div className="space-y-4">
              {semifinals.map((m) => {
                const home = teamMap.get(m.homeTeamId);
                const away = teamMap.get(m.awayTeamId);
                return (
                  <div key={m.id} className="border border-slate-200 rounded-xl p-4 bg-slate-50/70">
                    <div className="flex items-center justify-between text-xs text-slate-500 mb-2">
                      <span className="font-semibold text-slate-700">{m.roundLabel}</span>
                      <span>{m.date} · {m.time}</span>
                    </div>
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-sm font-semibold">
                        <span>{home?.name ?? 'TBD'}</span>
                        <span className="font-mono tabular-nums">{m.status === 'scheduled' ? '-' : m.homeScore}</span>
                      </div>
                      <div className="flex items-center justify-between text-sm font-semibold">
                        <span>{away?.name ?? 'TBD'}</span>
                        <span className="font-mono tabular-nums">{m.status === 'scheduled' ? '-' : m.awayScore}</span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="space-y-4">
              {finals.map((m) => {
                const home = teamMap.get(m.homeTeamId);
                const away = teamMap.get(m.awayTeamId);
                return (
                  <div key={m.id} className="border border-amber-300 bg-amber-50/60 rounded-xl p-5">
                    <div className="flex items-center justify-between text-xs text-amber-800 mb-3">
                      <span className="font-bold">{m.roundLabel}</span>
                      <span>{m.date} · {m.time} WIB</span>
                    </div>
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between text-base font-bold text-slate-900">
                        <span>{home?.name ?? 'Pemenang SF 1'}</span>
                        <span className="font-mono tabular-nums">{m.status === 'scheduled' ? '-' : m.homeScore}</span>
                      </div>
                      <div className="flex items-center justify-between text-base font-bold text-slate-900">
                        <span>{away?.name ?? 'Pemenang SF 2'}</span>
                        <span className="font-mono tabular-nums">{m.status === 'scheduled' ? '-' : m.awayScore}</span>
                      </div>
                    </div>
                    {canViewDsp && (
                      <button
                        type="button"
                        onClick={() => setPrintMatch(m)}
                        className="mt-4 w-full py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Printer className="w-3.5 h-3.5" /> Pratinjau & Cetak DSP (A4)
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {/* Match Cards Grid (hidden when Tabel Klasemen tab is active) */}
      {stageFilter !== 'standings' && (
        filteredMatches.length === 0 && stageFilter !== 'live' ? (
          <section className="bg-white border border-dashed border-slate-200 rounded-xl sm:rounded-2xl p-6 sm:p-8 text-center text-sm text-slate-500 no-print">
            {stageFilter === 'results'
              ? 'Belum ada pertandingan yang berstatus selesai saat ini.'
              : 'Belum ada jadwal pertandingan yang tersedia.'}
          </section>
        ) : (
          <section className="grid md:grid-cols-2 gap-3 sm:gap-4 no-print">
            {filteredMatches.map((m) => {
          const home = teamMap.get(m.homeTeamId);
          const away = teamMap.get(m.awayTeamId);
          if (!home || !away) return null;

          const goals = m.events.filter((e) => e.type === 'goal');
          const cards = m.events.filter((e) => e.type === 'yellow_card' || e.type === 'red_card');

          return (
            <div key={m.id} className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 flex flex-col justify-between">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] sm:text-xs text-slate-500 pb-2.5 sm:pb-3 border-b border-slate-100">
                  <span className="font-semibold text-slate-700">{m.roundLabel}</span>
                  <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                    <Calendar className="w-3.5 h-3.5 shrink-0" /> {m.date} · {m.time}–
                    {m.endTime || computeMatchEndTime(m.time, halfMins, htMins)} WIB
                  </span>
                </div>

                <div className="py-3.5 sm:py-5 grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-center">
                  <div className="flex flex-col items-center gap-1.5 min-w-0">
                    <JerseySvg jersey={home.jerseys[m.homeJerseyChoice]} size="md" className="w-10 h-10 sm:w-12 sm:h-12" />
                    <p className="font-display font-bold text-xs sm:text-sm text-slate-900 leading-tight line-clamp-2">{home.name}</p>
                    <p className="text-[10px] sm:text-[11px] text-slate-500">
                      Jersey {m.homeJerseyChoice === 'home' ? 'Home' : 'Away'}
                    </p>
                  </div>

                  <div className="px-1">
                    <div className="font-mono text-xl sm:text-3xl font-bold text-slate-900 tabular-nums whitespace-nowrap">
                      {m.status === 'scheduled' ? 'VS' : `${m.homeScore} : ${m.awayScore}`}
                    </div>
                    <p
                      className={`mt-1 text-[10px] sm:text-[11px] font-semibold whitespace-nowrap ${
                        m.status === 'live'
                          ? 'text-red-600'
                          : m.status === 'finished'
                          ? 'text-emerald-700'
                          : 'text-indigo-600'
                      }`}
                    >
                      {m.status === 'live' ? 'LIVE' : m.status === 'finished' ? 'SELESAI' : 'AKAN DATANG'}
                    </p>
                  </div>

                  <div className="flex flex-col items-center gap-1.5 min-w-0">
                    <JerseySvg jersey={away.jerseys[m.awayJerseyChoice]} size="md" className="w-10 h-10 sm:w-12 sm:h-12" />
                    <p className="font-display font-bold text-xs sm:text-sm text-slate-900 leading-tight line-clamp-2">{away.name}</p>
                    <p className="text-[10px] sm:text-[11px] text-slate-500">
                      Jersey {m.awayJerseyChoice === 'home' ? 'Home' : 'Away'}
                    </p>
                  </div>
                </div>

                {(goals.length > 0 || cards.length > 0) && (
                  <div className="pt-2.5 sm:pt-3 border-t border-slate-100 text-[11px] sm:text-xs text-slate-600 space-y-1">
                    {goals.map((g) => (
                      <p key={g.id}>
                        <span className="font-mono font-semibold text-slate-900">{g.minute}'</span> · Gol{' '}
                        <span className="font-semibold text-slate-800">{playerMap.get(g.playerId)?.fullName ?? 'Pemain'}</span>{' '}
                        ({teamMap.get(g.teamId)?.shortName})
                      </p>
                    ))}
                    {cards.map((c) => (
                      <p key={c.id} className="text-amber-700">
                        <span className="font-mono font-semibold">{c.minute}'</span> ·{' '}
                        {c.type === 'yellow_card' ? 'Kartu Kuning' : 'Kartu Merah'}{' '}
                        {playerMap.get(c.playerId)?.fullName ?? 'Pemain'}
                      </p>
                    ))}
                  </div>
                )}
              </div>

              {canViewDsp && (
                <div className="mt-3 sm:mt-4 pt-2.5 sm:pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500 flex items-center gap-1">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    DSP: {m.homeLineup.starters.length + m.homeLineup.subs.length} vs {m.awayLineup.starters.length + m.awayLineup.subs.length} pemain
                  </span>
                  <button
                    type="button"
                    onClick={() => setPrintMatch(m)}
                    className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Printer className="w-3.5 h-3.5" /> Daftar Susunan Pemain (A4)
                  </button>
                </div>
              )}
            </div>
          );
        })}
          </section>
        )
      )}

      {/* Printable A4 Lineup Modal */}
      {canViewDsp && printMatch && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-2 md:p-6 overflow-y-auto print:static print:bg-white print:p-0"
          onClick={() => setPrintMatch(null)}
        >
          <div
            className="bg-white rounded-xl sm:rounded-2xl max-w-4xl w-full max-h-[92vh] overflow-y-auto p-3.5 sm:p-5 md:p-8 print:max-h-none print:overflow-visible print:rounded-none print:p-0"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 sm:pb-4 border-b border-slate-200 mb-4 sm:mb-6 no-print">
              <div className="min-w-0">
                <h3 className="font-display text-base sm:text-lg font-bold text-slate-900">
                  Daftar Susunan Pemain (DSP) — Format Cetak A4
                </h3>
                <p className="text-[11px] sm:text-xs text-slate-500">Siap dicetak untuk meja pengawas pertandingan dan wasit CFL 2026</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={isExportingLineupPdf}
                  onClick={() => void handleExportLineupPdf()}
                  className="px-3.5 sm:px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className={`w-4 h-4 ${isExportingLineupPdf ? 'animate-bounce' : ''}`} />
                  {isExportingLineupPdf ? 'Menyiapkan PDF...' : 'Export PDF (A4)'}
                </button>
                <button
                  type="button"
                  onClick={() => setPrintMatch(null)}
                  className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* A4 Lineup Sheet */}
            <div className="a4-lineup-page border border-slate-300 print:border-0 p-3.5 sm:p-6 print:p-0 space-y-4 sm:space-y-5 text-slate-900">
              <div className="border-b-2 border-slate-900 pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 print:flex-row">
                <div>
                  <p className="text-[11px] sm:text-xs font-bold uppercase tracking-wider text-emerald-700">
                    {state.settings.name}
                  </p>
                  <h2 className="font-display text-lg sm:text-2xl font-extrabold">DAFTAR SUSUNAN PEMAIN (LINEUP SHEET)</h2>
                  <p className="text-[11px] sm:text-xs text-slate-600 mt-0.5">
                    {printMatch.roundLabel} · {printMatch.date} Pukul {printMatch.time} WIB · {printMatch.venue}
                  </p>
                </div>
                <div className="sm:text-right font-mono text-[11px] sm:text-xs print:text-right">
                  <p className="font-bold">ID LAGA: {printMatch.id.toUpperCase()}</p>
                  <p>FORMAT: A4 OFFICIAL</p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 print:grid-cols-2 gap-4 sm:gap-6">
                {(['home', 'away'] as const).map((side) => {
                  const team = teamMap.get(side === 'home' ? printMatch.homeTeamId : printMatch.awayTeamId);
                  const lineup = side === 'home' ? printMatch.homeLineup : printMatch.awayLineup;
                  const jerseyChoice = side === 'home' ? printMatch.homeJerseyChoice : printMatch.awayJerseyChoice;
                  if (!team) return null;

                  const starters = lineup.starters.map((id) => playerMap.get(id)).filter(Boolean);
                  const subs = lineup.subs.map((id) => playerMap.get(id)).filter(Boolean);

                  return (
                    <div key={side} className="border border-slate-300 rounded-lg p-4 space-y-3">
                      <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
                        <div>
                          <p className="text-[11px] font-bold uppercase text-slate-500">
                            {side === 'home' ? 'Tim Tuan Rumah (Home)' : 'Tim Tamu (Away)'}
                          </p>
                          <h4 className="font-display font-bold text-base">{team.name}</h4>
                          <p className="text-xs text-slate-600">
                            Pelatih: {lineup.coachOfficial || team.coachName} · Formasi {team.formation}
                          </p>
                        </div>
                        <div className="text-center">
                          <JerseySvg jersey={team.jerseys[jerseyChoice]} size="sm" />
                          <span className="block text-[10px] font-semibold mt-0.5 uppercase">{jerseyChoice}</span>
                        </div>
                      </div>

                      <div>
                        <p className="text-xs font-bold uppercase text-slate-700 mb-1.5">5 Pemain Utama (Starters)</p>
                        <table className="w-full text-xs border-collapse">
                          <thead>
                            <tr className="border-b border-slate-200 text-slate-500">
                              <th className="py-1 text-left">No</th>
                              <th className="py-1 text-left">Nama Pemain</th>
                              <th className="py-1 text-left">Posisi</th>
                              <th className="py-1 text-right">NISN</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {starters.map((p) => (
                              <tr key={p!.id}>
                                <td className="py-1 font-mono font-bold">#{p!.jerseyNumber}</td>
                                <td className="py-1 font-medium">
                                  {p!.fullName} {lineup.captainId === p!.id ? '(C)' : ''}
                                </td>
                                <td className="py-1">{p!.position}</td>
                                <td className="py-1 text-right font-mono">{p!.nisn}</td>
                              </tr>
                            ))}
                            {starters.length === 0 && (
                              <tr>
                                <td colSpan={4} className="py-3 text-center text-slate-400">Belum disubmit oleh akun tim</td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>

                      <div>
                        <p className="text-xs font-bold uppercase text-slate-700 mb-1.5">Pemain Cadangan (Substitutes)</p>
                        <div className="space-y-1 text-xs">
                          {subs.map((p) => (
                            <div key={p!.id} className="flex justify-between border-b border-slate-100 py-0.5">
                              <span>
                                <strong className="font-mono">#{p!.jerseyNumber}</strong> {p!.fullName} ({p!.position})
                              </span>
                              <span className="font-mono text-slate-500">{p!.nisn}</span>
                            </div>
                          ))}
                          {subs.length === 0 && <p className="text-slate-400">Tidak ada cadangan tercatat.</p>}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 print:grid-cols-3 gap-4 sm:gap-6 pt-4 sm:pt-8 text-center text-xs">
                <div>
                  <p className="font-semibold">Ofisial Tim Home</p>
                  <div className="h-14 border-b border-slate-400" />
                </div>
                <div>
                  <p className="font-semibold">Pengawas Pertandingan CFL</p>
                  <div className="h-14 border-b border-slate-400" />
                </div>
                <div>
                  <p className="font-semibold">Ofisial Tim Away</p>
                  <div className="h-14 border-b border-slate-400" />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
