import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Camera,
  Flame,
  Image as ImageIcon,
  LayoutGrid,
  Pause,
  Play,
  Shield,
  Sparkles,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import type { GalleryItem, Match, Player, PublicTournamentState, Team } from '../types';
import { computeMatchEndTime, computeStandings, formatShortDate } from '../utils/tournament';
import { FutCard } from './FutCard';
import { JerseySvg } from './JerseySvg';
import { TeamRadarChart, TeamTrendChart } from './PerformanceCharts';
import { TeamLogo } from './TeamLogo';

interface PublicHubProps {
  state: PublicTournamentState;
  onNavigate: (tab: 'home' | 'schedule' | 'gallery' | 'analytics' | 'tickets' | 'portal') => void;
}

export const PublicHub: React.FC<PublicHubProps> = ({ state, onNavigate }) => {
  const [groupFilter, setGroupFilter] = useState<string>('ALL');
  const [matchStatusFilter, setMatchStatusFilter] = useState<'all' | 'live' | 'finished' | 'scheduled'>('all');
  const [galleryFilter, setGalleryFilter] = useState<string>('ALL');
  const [selectedTeam, setSelectedTeam] = useState<Team | null>(null);
  const [lightboxItem, setLightboxItem] = useState<GalleryItem | null>(null);
  const [spotlightIndex, setSpotlightIndex] = useState(0);
  const [spotlightAutoPlay, setSpotlightAutoPlay] = useState(true);
  const [spotlightHovered, setSpotlightHovered] = useState(false);
  const dragStartXRef = useRef<number | null>(null);

  const isSingleLeague = state.settings.format === 'league';
  const effectiveGroupFilter = isSingleLeague ? 'ALL' : groupFilter;
  const halfMins = state.settings.halfDurationMinutes ?? 20;
  const htMins = state.settings.halftimeMinutes ?? 5;

  const groups = useMemo(() => {
    const set = new Set(state.teams.map((t) => t.group));
    return ['ALL', ...Array.from(set)];
  }, [state.teams]);

  const standings = useMemo(
    () => computeStandings(state.teams, state.matches, state.settings, effectiveGroupFilter),
    [state.teams, state.matches, state.settings, effectiveGroupFilter]
  );

  const visibleMatches = useMemo(() => {
    if (state.settings.format === 'group_only') {
      return state.matches.filter((m) => m.stage === 'group');
    }
    if (state.settings.format === 'league' || state.settings.format === 'round_robin') {
      return state.matches.filter((m) => m.stage === 'round_robin' || m.stage === 'group');
    }
    return state.matches;
  }, [state.matches, state.settings.format]);

  const filteredMatches = useMemo(() => {
    return visibleMatches.filter((m) => {
      if (matchStatusFilter !== 'all' && m.status !== matchStatusFilter) return false;
      if (effectiveGroupFilter !== 'ALL' && m.group && m.group !== effectiveGroupFilter) return false;
      return true;
    });
  }, [visibleMatches, matchStatusFilter, effectiveGroupFilter]);

  const spotlightMatches = useMemo(() => {
    const source = visibleMatches.length > 0 ? visibleMatches : state.matches;
    const rank = (status: Match['status']) => (status === 'live' ? 0 : status === 'scheduled' ? 1 : 2);
    return [...source].sort((a, b) => {
      const rDiff = rank(a.status) - rank(b.status);
      if (rDiff !== 0) return rDiff;
      if (a.status === 'finished') {
        return `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`);
      }
      return `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`);
    });
  }, [visibleMatches, state.matches]);

  const safeSpotlightIndex = spotlightMatches.length > 0 ? spotlightIndex % spotlightMatches.length : 0;
  const activeSpotlightMatch = spotlightMatches[safeSpotlightIndex];

  const goToNextSpotlight = useCallback(() => {
    if (spotlightMatches.length <= 1) return;
    setSpotlightIndex((prev) => (prev + 1) % spotlightMatches.length);
  }, [spotlightMatches.length]);

  const goToPrevSpotlight = useCallback(() => {
    if (spotlightMatches.length <= 1) return;
    setSpotlightIndex((prev) => (prev - 1 + spotlightMatches.length) % spotlightMatches.length);
  }, [spotlightMatches.length]);

  useEffect(() => {
    if (spotlightIndex >= spotlightMatches.length && spotlightMatches.length > 0) {
      setSpotlightIndex(0);
    }
  }, [spotlightIndex, spotlightMatches.length]);

  useEffect(() => {
    if (!spotlightAutoPlay || spotlightHovered || spotlightMatches.length <= 1) return;
    const timer = window.setInterval(() => {
      setSpotlightIndex((prev) => (prev + 1) % spotlightMatches.length);
    }, 4500);
    return () => window.clearInterval(timer);
  }, [spotlightAutoPlay, spotlightHovered, spotlightMatches.length]);

  const teamMap = useMemo(() => new Map(state.teams.map((t) => [t.id, t])), [state.teams]);
  const playerMap = useMemo(() => new Map(state.players.map((p) => [p.id, p])), [state.players]);

  const totalGoals = useMemo(
    () => visibleMatches.reduce((acc, m) => acc + m.homeScore + m.awayScore, 0),
    [visibleMatches]
  );

  const topScorerList = useMemo(
    () => [...state.players].sort((a, b) => b.stats.goals - a.stats.goals || b.stats.assists - a.stats.assists).slice(0, 5),
    [state.players]
  );

  const mvpPlayer = state.settings.awards.mvpPlayerId
    ? playerMap.get(state.settings.awards.mvpPlayerId)
    : undefined;
  const topScorerPlayer = state.settings.awards.topScorerPlayerId
    ? playerMap.get(state.settings.awards.topScorerPlayerId)
    : undefined;
  const bestGkPlayer = state.settings.awards.bestGkPlayerId
    ? playerMap.get(state.settings.awards.bestGkPlayerId)
    : undefined;
  const fairPlayTeam = state.settings.awards.fairPlayTeamId
    ? teamMap.get(state.settings.awards.fairPlayTeamId)
    : undefined;

  const best5Slots = useMemo(() => {
    const b = state.settings.awards.best5;
    return [
      { slot: 'Kiper Terbaik (GK)', player: b.gk ? playerMap.get(b.gk) : undefined },
      { slot: 'Anchor Terbaik', player: b.anchor ? playerMap.get(b.anchor) : undefined },
      { slot: 'Flank Kiri Terbaik', player: b.flank1 ? playerMap.get(b.flank1) : undefined },
      { slot: 'Flank Kanan Terbaik', player: b.flank2 ? playerMap.get(b.flank2) : undefined },
      { slot: 'Pivot Terbaik', player: b.pivot ? playerMap.get(b.pivot) : undefined },
    ];
  }, [state.settings.awards.best5, playerMap]);

  const hasAnyBest5 = useMemo(() => best5Slots.some((item) => Boolean(item.player)), [best5Slots]);

  const galleryDays = useMemo(() => {
    const set = new Set(state.gallery.map((g) => g.dayLabel));
    return ['ALL', ...Array.from(set)];
  }, [state.gallery]);

  const filteredGallery = useMemo(
    () => state.gallery.filter((g) => galleryFilter === 'ALL' || g.dayLabel === galleryFilter),
    [state.gallery, galleryFilter]
  );

  const selectedTeamPlayers = useMemo(
    () => (selectedTeam ? state.players.filter((p) => p.teamId === selectedTeam.id) : []),
    [selectedTeam, state.players]
  );

  const selectedTeamMatches = useMemo(
    () =>
      selectedTeam
        ? visibleMatches.filter((m) => m.homeTeamId === selectedTeam.id || m.awayTeamId === selectedTeam.id)
        : [],
    [selectedTeam, visibleMatches]
  );

  const liveHome = activeSpotlightMatch ? teamMap.get(activeSpotlightMatch.homeTeamId) : undefined;
  const liveAway = activeSpotlightMatch ? teamMap.get(activeSpotlightMatch.awayTeamId) : undefined;

  return (
    <div className="space-y-5 sm:space-y-8 md:space-y-10 pb-4 sm:pb-6">
      {/* Hero Banner */}
      <section className="relative rounded-xl sm:rounded-2xl overflow-hidden border border-slate-200 bg-slate-900">
        <div className="grid lg:grid-cols-12 items-stretch">
          <div className="lg:col-span-7 relative min-h-[210px] sm:min-h-[300px] lg:min-h-[380px] flex flex-col justify-end p-3.5 sm:p-6 md:p-9 min-w-0">
            <img
              src={state.settings.branding?.heroImageUrl || '/src/assets/images/hero_futsal_arena_1796537834559.jpg'}
              alt={state.settings.name}
              referrerPolicy="no-referrer"
              className="absolute inset-0 w-full h-full object-cover object-center"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/95 via-slate-950/65 to-slate-950/25" />

            <div className="relative z-10 w-full max-w-xl min-w-0 space-y-1.5 sm:space-y-3">
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 text-[10px] sm:text-xs text-emerald-300 font-medium">
                <span>{state.settings.season}</span>
                <span aria-hidden="true">·</span>
                <span className="truncate max-w-[200px] sm:max-w-none">{state.settings.venue}</span>
              </div>
              <h1 className="font-display text-xl sm:text-3xl md:text-4xl lg:text-5xl font-extrabold text-white tracking-tight text-balance leading-[1.12]">
                {state.settings.name}
              </h1>
              <p className="text-[11px] sm:text-sm md:text-base text-slate-200 max-w-lg leading-relaxed line-clamp-2 sm:line-clamp-none">
                {state.settings.subtitle}
              </p>
              <div className="pt-1 sm:pt-2 grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5 sm:gap-3 w-full max-w-full">
                <button
                  type="button"
                  onClick={() => onNavigate('schedule')}
                  className="min-w-0 px-2.5 sm:px-5 py-1.5 sm:py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] sm:text-sm font-semibold transition-colors cursor-pointer truncate text-center"
                >
                  Lihat Jadwal & Bagan
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('gallery')}
                  className="min-w-0 px-2.5 sm:px-5 py-1.5 sm:py-2.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-[11px] sm:text-sm font-semibold backdrop-blur-sm transition-colors cursor-pointer truncate text-center"
                >
                  Galeri Kegiatan
                </button>
              </div>
            </div>
          </div>

          {/* Right Match Spotlight Slideshow */}
          <div
            className="lg:col-span-5 bg-slate-900 text-white p-3 sm:p-6 md:p-8 flex flex-col justify-between border-t lg:border-t-0 lg:border-l border-slate-800 select-none min-w-0"
            onMouseEnter={() => setSpotlightHovered(true)}
            onMouseLeave={() => {
              setSpotlightHovered(false);
              dragStartXRef.current = null;
            }}
            onTouchStart={(e) => {
              setSpotlightHovered(true);
              dragStartXRef.current = e.touches[0]?.clientX ?? null;
            }}
            onTouchEnd={(e) => {
              const startX = dragStartXRef.current;
              const endX = e.changedTouches[0]?.clientX ?? null;
              dragStartXRef.current = null;
              setSpotlightHovered(false);
              if (startX !== null && endX !== null) {
                const delta = endX - startX;
                if (delta <= -36) goToNextSpotlight();
                else if (delta >= 36) goToPrevSpotlight();
              }
            }}
            onPointerDown={(e) => {
              if (e.pointerType === 'mouse') {
                dragStartXRef.current = e.clientX;
              }
            }}
            onPointerUp={(e) => {
              if (e.pointerType === 'mouse' && dragStartXRef.current !== null) {
                const delta = e.clientX - dragStartXRef.current;
                dragStartXRef.current = null;
                if (delta <= -40) goToNextSpotlight();
                else if (delta >= 40) goToPrevSpotlight();
              }
            }}
          >
            <div>
              <div className="flex items-center justify-between gap-1.5 sm:gap-2 text-[11px] sm:text-xs text-slate-400">
                <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                  {activeSpotlightMatch?.status === 'live' ? (
                    <span className="inline-flex items-center gap-1 font-semibold text-red-400 shrink-0">
                      <span className="w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full bg-red-500 animate-pulse" />
                      LIVE PERTANDINGAN
                    </span>
                  ) : activeSpotlightMatch?.status === 'finished' ? (
                    <span className="font-semibold text-emerald-400 shrink-0">HASIL LAGA</span>
                  ) : (
                    <span className="font-semibold text-indigo-300 shrink-0">JADWAL LAGA</span>
                  )}
                  <span className="truncate text-slate-400">· {activeSpotlightMatch?.roundLabel ?? 'Sorotan Laga'}</span>
                </div>

                {spotlightMatches.length > 1 && (
                  <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
                    <span className="font-mono text-[10px] sm:text-[11px] text-slate-400 tabular-nums mr-0.5 sm:mr-1">
                      {safeSpotlightIndex + 1}/{spotlightMatches.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSpotlightAutoPlay((v) => !v)}
                      title={spotlightAutoPlay ? 'Jeda geser otomatis' : 'Putar geser otomatis'}
                      aria-label={spotlightAutoPlay ? 'Jeda geser otomatis' : 'Putar geser otomatis'}
                      className="p-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                    >
                      {spotlightAutoPlay ? <Pause className="w-3 h-3 sm:w-3.5 sm:h-3.5" /> : <Play className="w-3 h-3 sm:w-3.5 sm:h-3.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={goToPrevSpotlight}
                      aria-label="Laga sebelumnya"
                      className="p-1 rounded-md bg-slate-800 hover:bg-slate-700 text-white cursor-pointer"
                    >
                      <ChevronLeft className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={goToNextSpotlight}
                      aria-label="Laga berikutnya"
                      className="p-1 rounded-md bg-slate-800 hover:bg-slate-700 text-white cursor-pointer"
                    >
                      <ChevronRight className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    </button>
                  </div>
                )}
              </div>

              {activeSpotlightMatch && liveHome && liveAway ? (
                <div key={activeSpotlightMatch.id} className="mt-2.5 sm:mt-6">
                  <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1.5 sm:gap-3 text-center">
                    <button
                      type="button"
                      onClick={() => setSelectedTeam(liveHome)}
                      className="flex flex-col items-center gap-1 sm:gap-2 group cursor-pointer min-w-0"
                    >
                      <JerseySvg jersey={liveHome.jerseys[activeSpotlightMatch.homeJerseyChoice]} size="md" className="w-8 h-8 sm:w-12 sm:h-12" />
                      <span className="font-display font-bold text-[11px] sm:text-sm text-white group-hover:text-emerald-400 transition-colors leading-tight">
                        {liveHome.shortName}
                      </span>
                      <span className="text-[9px] sm:text-[11px] text-slate-400 truncate max-w-full leading-tight">{liveHome.name}</span>
                    </button>

                    <div className="flex flex-col items-center px-0.5 sm:px-1 min-w-0">
                      <div className="font-mono text-xl sm:text-4xl md:text-5xl font-bold tracking-tight tabular-nums text-white whitespace-nowrap">
                        {activeSpotlightMatch.status === 'scheduled' ? (
                          <span className="text-lg sm:text-3xl md:text-4xl text-slate-300">VS</span>
                        ) : (
                          <>
                            {activeSpotlightMatch.homeScore} <span className="text-slate-500">:</span>{' '}
                            {activeSpotlightMatch.awayScore}
                          </>
                        )}
                      </div>
                      <span className="mt-0.5 sm:mt-1.5 text-[9px] sm:text-[11px] text-slate-400 font-mono tabular-nums tracking-tight sm:tracking-normal text-center leading-tight sm:whitespace-nowrap">
                        <span className="block sm:inline">{activeSpotlightMatch.date}</span>
                        <span className="hidden sm:inline"> · </span>
                        <span className="block sm:inline">
                          {activeSpotlightMatch.time}–
                          {activeSpotlightMatch.endTime || computeMatchEndTime(activeSpotlightMatch.time, halfMins, htMins)}
                        </span>
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => setSelectedTeam(liveAway)}
                      className="flex flex-col items-center gap-1 sm:gap-2 group cursor-pointer min-w-0"
                    >
                      <JerseySvg jersey={liveAway.jerseys[activeSpotlightMatch.awayJerseyChoice]} size="md" className="w-8 h-8 sm:w-12 sm:h-12" />
                      <span className="font-display font-bold text-[11px] sm:text-sm text-white group-hover:text-emerald-400 transition-colors leading-tight">
                        {liveAway.shortName}
                      </span>
                      <span className="text-[9px] sm:text-[11px] text-slate-400 truncate max-w-full leading-tight">{liveAway.name}</span>
                    </button>
                  </div>

                  {/* Quick stats comparison */}
                  <div className="mt-3 sm:mt-6 pt-2.5 sm:pt-5 border-t border-slate-800 space-y-1.5 sm:space-y-2 text-[10px] sm:text-xs">
                    <div className="flex justify-between text-slate-300 font-mono tabular-nums">
                      <span>{activeSpotlightMatch.teamStats.home.possession}%</span>
                      <span className="text-slate-400 font-sans">Penguasaan Bola</span>
                      <span>{activeSpotlightMatch.teamStats.away.possession}%</span>
                    </div>
                    <div className="h-1 sm:h-1.5 w-full bg-slate-800 rounded-full overflow-hidden flex">
                      <div
                        className="bg-emerald-500 h-full transition-all duration-300"
                        style={{ width: `${activeSpotlightMatch.teamStats.home.possession}%` }}
                      />
                      <div
                        className="bg-indigo-500 h-full transition-all duration-300"
                        style={{ width: `${activeSpotlightMatch.teamStats.away.possession}%` }}
                      />
                    </div>
                    <div className="flex justify-between text-slate-300 font-mono tabular-nums pt-0.5">
                      <span>{activeSpotlightMatch.teamStats.home.shotsOnTarget}</span>
                      <span className="text-slate-400 font-sans">Tembakan Tepat Sasaran</span>
                      <span>{activeSpotlightMatch.teamStats.away.shotsOnTarget}</span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="mt-4 sm:mt-8 py-4 sm:py-8 text-center text-xs text-slate-400 border border-dashed border-slate-800 rounded-xl">
                  Belum ada jadwal pertandingan yang tersedia.
                </div>
              )}
            </div>

            <div className="mt-3 sm:mt-6 pt-2.5 sm:pt-4 border-t border-slate-800 space-y-2 sm:space-y-3">
              {spotlightMatches.length > 1 && (
                <div className="flex items-center justify-center gap-1 sm:gap-1.5 flex-wrap">
                  {spotlightMatches.slice(0, 12).map((m, idx) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setSpotlightIndex(idx)}
                      aria-label={`Lihat laga ${idx + 1}`}
                      className={`h-1 sm:h-1.5 rounded-full transition-all cursor-pointer ${
                        safeSpotlightIndex === idx
                          ? 'w-4 sm:w-5 bg-emerald-400'
                          : 'w-1 sm:w-1.5 bg-slate-700 hover:bg-slate-500'
                      }`}
                    />
                  ))}
                  {spotlightMatches.length > 12 && (
                    <span className="text-[10px] font-mono text-slate-400 ml-1">
                      +{spotlightMatches.length - 12}
                    </span>
                  )}
                </div>
              )}

              <div className="flex items-center justify-between text-[11px] sm:text-xs text-slate-400">
                <span className="truncate pr-2">{activeSpotlightMatch?.venue ?? state.settings.venue}</span>
                <button
                  type="button"
                  onClick={() => onNavigate(state.settings.ticketingEnabled ? 'tickets' : 'schedule')}
                  className="text-emerald-400 hover:text-emerald-300 font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                >
                  {state.settings.ticketingEnabled ? 'Tiket Arena' : 'Jadwal Laga'}{' '}
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* KPI Strip */}
      <section
        className={`grid grid-cols-2 ${
          state.settings.ticketingEnabled ? 'lg:grid-cols-4' : 'sm:grid-cols-3 lg:grid-cols-3'
        } gap-2.5 sm:gap-4`}
      >
        <div className="bg-white border border-slate-200 rounded-xl p-3 sm:p-4">
          <p className="text-[11px] sm:text-xs text-slate-500 font-medium">Tim Sekolah Peserta</p>
          <p className="mt-0.5 sm:mt-1 font-display text-lg sm:text-2xl font-bold text-slate-900 tabular-nums">{state.teams.length} Tim</p>
          <p className="mt-0.5 text-[11px] sm:text-xs text-slate-500 truncate">{state.players.length} pemain terdaftar</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3 sm:p-4">
          <p className="text-[11px] sm:text-xs text-slate-500 font-medium">Pertandingan Terjadwal</p>
          <p className="mt-0.5 sm:mt-1 font-display text-lg sm:text-2xl font-bold text-slate-900 tabular-nums">{visibleMatches.length} Laga</p>
          <p className="mt-0.5 text-[11px] sm:text-xs text-slate-500 truncate">
            {visibleMatches.filter((m) => m.status === 'finished').length} selesai · {visibleMatches.filter((m) => m.status === 'live').length} live
          </p>
        </div>
        <div className={`bg-white border border-slate-200 rounded-xl p-3 sm:p-4 ${!state.settings.ticketingEnabled ? 'col-span-2 sm:col-span-1' : ''}`}>
          <p className="text-[11px] sm:text-xs text-slate-500 font-medium">Total Gol Turnamen</p>
          <p className="mt-0.5 sm:mt-1 font-display text-lg sm:text-2xl font-bold text-emerald-700 tabular-nums">{totalGoals} Gol</p>
          <p className="mt-0.5 text-[11px] sm:text-xs text-slate-500 truncate">Top skor: {topScorerPlayer?.fullName.split(' ')[0] ?? '-'} ({topScorerPlayer?.stats.goals ?? 0})</p>
        </div>
        {state.settings.ticketingEnabled && (
          <div className="bg-white border border-slate-200 rounded-xl p-3 sm:p-4">
            <p className="text-[11px] sm:text-xs text-slate-500 font-medium">Tiket Terdistribusi</p>
            <p className="mt-0.5 sm:mt-1 font-display text-lg sm:text-2xl font-bold text-indigo-700 tabular-nums">
              {state.tickets.filter((t) => t.status !== 'available').length}/{state.tickets.length}
            </p>
            <p className="mt-0.5 text-[11px] sm:text-xs text-slate-500 truncate">Penjualan tiket dibuka</p>
          </div>
        )}
      </section>

      {/* Standings + Match Updates */}
      <section className="grid lg:grid-cols-12 gap-4 sm:gap-6 items-start">
        {/* Standings Table */}
        <div className="lg:col-span-7 bg-white border border-emerald-200/80 rounded-xl sm:rounded-2xl overflow-hidden shadow-xs min-w-0">
          <div className="bg-gradient-to-r from-emerald-800 via-emerald-700 to-teal-700 text-white px-3.5 py-3 sm:px-5 sm:py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 sm:gap-2">
                <Trophy className="w-4 h-4 sm:w-5 sm:h-5 text-emerald-200 shrink-0" />
                <h2 className="font-display text-base sm:text-xl font-bold text-white leading-tight">
                  {isSingleLeague ? 'Klasemen Liga (1 Tabel Utama)' : 'Klasemen Real-Time'}
                </h2>
              </div>
              <p className="text-[11px] sm:text-xs text-emerald-100/90 mt-0.5">
                Klik nama sekolah untuk melihat skuad, kartu FUT, dan statistik tim
              </p>
            </div>
            {!isSingleLeague && (
              <div className="flex items-center gap-1 p-1 bg-emerald-950/30 border border-white/15 rounded-lg overflow-x-auto max-w-full w-full sm:w-auto">
                {groups.map((grp) => (
                  <button
                    key={grp}
                    type="button"
                    onClick={() => setGroupFilter(grp)}
                    className={`px-2.5 sm:px-3 py-1 sm:py-1.5 text-[11px] sm:text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      groupFilter === grp
                        ? 'bg-white text-emerald-900 shadow-xs'
                        : 'text-emerald-100 hover:text-white'
                    }`}
                  >
                    {grp === 'ALL' ? 'Semua' : grp}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="px-2 py-1.5 sm:px-5 sm:py-3">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-[9.5px] sm:text-[11px] font-bold uppercase tracking-tight sm:tracking-normal text-slate-500 bg-slate-50/70">
                    <th className="py-2 sm:py-2.5 pl-1 pr-1 sm:pl-2 sm:pr-2">#</th>
                    <th className="py-2 sm:py-2.5 pr-1 sm:pr-3">Tim</th>
                    <th className="py-2 sm:py-2.5 px-[3px] sm:px-2 text-right">MN</th>
                    <th className="py-2 sm:py-2.5 px-[3px] sm:px-2 text-right">M</th>
                    <th className="py-2 sm:py-2.5 px-[3px] sm:px-2 text-right">S</th>
                    <th className="py-2 sm:py-2.5 px-[3px] sm:px-2 text-right">K</th>
                    <th className="py-2 sm:py-2.5 px-[3px] sm:px-2 text-right whitespace-nowrap">GM-GK</th>
                    <th className="py-2 sm:py-2.5 px-[3px] sm:px-2 text-right">SG</th>
                    <th className="py-2 sm:py-2.5 pl-[4px] pr-1.5 sm:px-2.5 text-right text-emerald-800">Poin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs sm:text-sm">
                  {standings.map((row, idx) => {
                    const teamObj = teamMap.get(row.teamId);
                    return (
                      <tr
                        key={row.teamId}
                        onClick={() => teamObj && setSelectedTeam(teamObj)}
                        className="hover:bg-emerald-50/40 transition-colors cursor-pointer"
                      >
                        <td className="py-2 sm:py-3 pl-1 pr-1 sm:pl-2 sm:pr-2 font-mono text-[10px] sm:text-xs font-bold tabular-nums">
                          <span
                            className={`inline-flex items-center justify-center w-4 h-4 sm:w-5 sm:h-5 rounded-full ${
                              idx === 0
                                ? 'bg-emerald-600 text-white'
                                : idx === 1
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'text-slate-500'
                            }`}
                          >
                            {idx + 1}
                          </span>
                        </td>
                        <td className="py-2 sm:py-3 pr-1 sm:pr-3 min-w-0">
                          <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0">
                            {teamObj && (
                              <TeamLogo
                                team={teamObj}
                                size="sm"
                                className="w-4 h-4 sm:w-7 sm:h-7 shrink-0"
                              />
                            )}
                            <div className="min-w-0">
                              <p className="font-semibold text-slate-900 truncate max-w-[74px] sm:max-w-none text-[11px] sm:text-sm leading-tight">
                                <span className="sm:hidden">{teamObj?.shortName || row.teamName}</span>
                                <span className="hidden sm:inline">{row.teamName}</span>
                              </p>
                              <p className="text-[9px] sm:text-[11px] text-slate-500 leading-none mt-0.5 truncate">
                                {row.group}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="py-2 sm:py-3 px-[3px] sm:px-2 text-right font-mono text-[10px] sm:text-xs tabular-nums text-slate-700 whitespace-nowrap">
                          {row.played}
                        </td>
                        <td className="py-2 sm:py-3 px-[3px] sm:px-2 text-right font-mono text-[10px] sm:text-xs tabular-nums text-emerald-700 font-semibold whitespace-nowrap">
                          {row.won}
                        </td>
                        <td className="py-2 sm:py-3 px-[3px] sm:px-2 text-right font-mono text-[10px] sm:text-xs tabular-nums text-slate-600 whitespace-nowrap">
                          {row.drawn}
                        </td>
                        <td className="py-2 sm:py-3 px-[3px] sm:px-2 text-right font-mono text-[10px] sm:text-xs tabular-nums text-slate-600 whitespace-nowrap">
                          {row.lost}
                        </td>
                        <td className="py-2 sm:py-3 px-[3px] sm:px-2 text-right font-mono text-[10px] sm:text-xs tabular-nums text-slate-600 whitespace-nowrap">
                          {row.goalsFor}-{row.goalsAgainst}
                        </td>
                        <td className="py-2 sm:py-3 px-[3px] sm:px-2 text-right font-mono text-[10px] sm:text-xs tabular-nums text-slate-700 whitespace-nowrap">
                          {row.goalDifference > 0 ? `+${row.goalDifference}` : row.goalDifference}
                        </td>
                        <td className="py-2 sm:py-3 pl-[4px] pr-1.5 sm:px-2.5 text-right font-mono text-[11px] sm:text-sm font-extrabold text-emerald-800 bg-emerald-50/40 tabular-nums whitespace-nowrap">
                          {row.points}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="px-3 py-2 sm:px-5 bg-slate-50/80 border-t border-slate-100 text-[9.5px] sm:text-[11px] text-slate-500 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <span>MN: Main · M: Menang · S: Seri · K: Kalah · GM-GK: Gol · SG: Selisih</span>
            <span className="font-medium text-emerald-700">Ketuk tim untuk detail</span>
          </div>
        </div>

        {/* Match Feed */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 md:p-6 min-w-0">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 mb-3.5 sm:mb-4">
            <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900">Update Pertandingan</h2>
            <div className="grid grid-cols-4 sm:flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-full sm:w-auto">
              {(
                [
                  { id: 'all', label: 'Semua' },
                  { id: 'live', label: 'Live' },
                  { id: 'finished', label: 'Selesai' },
                  { id: 'scheduled', label: 'Jadwal' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setMatchStatusFilter(tab.id)}
                  className={`px-2 sm:px-2.5 py-1.5 sm:py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap text-center ${
                    matchStatusFilter === tab.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="divide-y divide-slate-100">
            {filteredMatches.slice(0, 6).map((m) => {
              const home = teamMap.get(m.homeTeamId);
              const away = teamMap.get(m.awayTeamId);
              if (!home || !away) return null;
              return (
                <div key={m.id} className="py-3 sm:py-3.5 first:pt-1 last:pb-1">
                  <div className="flex items-center justify-between text-[11px] text-slate-500 mb-1.5 sm:mb-2 gap-2">
                    <span className="truncate">{m.roundLabel}</span>
                    <span
                      className={`font-semibold shrink-0 ${
                        m.status === 'live'
                          ? 'text-red-600'
                          : m.status === 'finished'
                          ? 'text-emerald-700'
                          : 'text-indigo-600'
                      }`}
                    >
                      {m.status === 'live'
                        ? 'LIVE SEKARANG'
                        : m.status === 'finished'
                        ? 'Selesai'
                        : `${m.date} · ${m.time}–${m.endTime || computeMatchEndTime(m.time, halfMins, htMins)}`}
                    </span>
                  </div>
                  <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedTeam(home)}
                      className="text-left font-semibold text-xs sm:text-sm text-slate-900 hover:text-emerald-700 truncate cursor-pointer min-w-0"
                    >
                      {home.name}
                    </button>
                    <div className="min-w-[46px] px-2 text-center font-mono text-xs sm:text-sm font-bold tabular-nums text-slate-900 bg-slate-100 rounded-md py-1 whitespace-nowrap">
                      {m.status === 'scheduled' ? 'vs' : `${m.homeScore}-${m.awayScore}`}
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedTeam(away)}
                      className="text-right font-semibold text-xs sm:text-sm text-slate-900 hover:text-emerald-700 truncate cursor-pointer min-w-0"
                    >
                      {away.name}
                    </button>
                  </div>
                </div>
              );
            })}
            {filteredMatches.length === 0 && (
              <p className="py-8 text-center text-sm text-slate-500">Tidak ada pertandingan pada filter ini.</p>
            )}
          </div>
        </div>
      </section>

      {/* Awards & Best 5 Futsal Showcase */}
      <section className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 md:p-7 space-y-4 sm:space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-3 sm:gap-4">
          <div>
            <h2 className="font-display text-lg sm:text-2xl font-bold text-slate-900">Kategori Penghargaan & Best 5 Futsal</h2>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5 sm:mt-1">
              Pemain dan tim paling menonjol berdasarkan penilaian Tim Statistik dan performa laga CFL 2026
            </p>
          </div>
        </div>

        {/* 4 Award Leaders */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
          <div className="border border-slate-200 rounded-xl p-3 sm:p-4 bg-slate-50/70">
            <div className="flex items-center justify-between text-[11px] sm:text-xs font-semibold text-amber-700 gap-1">
              <span className="truncate">MVP / Terbaik</span>
              <Trophy className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            </div>
            <p className="mt-1.5 sm:mt-2 font-display text-sm sm:text-lg font-bold text-slate-900 line-clamp-1">
              {mvpPlayer?.fullName ?? 'Belum Ada Hasil'}
            </p>
            <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5 truncate">
              {mvpPlayer
                ? `${teamMap.get(mvpPlayer.teamId)?.name} · OVR ${mvpPlayer.fut.ovr}`
                : 'Menunggu hasil akhir'}
            </p>
          </div>

          <div className="border border-slate-200 rounded-xl p-3 sm:p-4 bg-slate-50/70">
            <div className="flex items-center justify-between text-[11px] sm:text-xs font-semibold text-emerald-700 gap-1">
              <span className="truncate">Top Scorer</span>
              <Award className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            </div>
            <p className="mt-1.5 sm:mt-2 font-display text-sm sm:text-lg font-bold text-slate-900 line-clamp-1">
              {topScorerPlayer?.fullName ?? 'Belum Ada Hasil'}
            </p>
            <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5 truncate">
              {topScorerPlayer
                ? `${topScorerPlayer.stats.goals} Gol · ${teamMap.get(topScorerPlayer.teamId)?.shortName}`
                : 'Menunggu hasil akhir'}
            </p>
          </div>

          <div className="border border-slate-200 rounded-xl p-3 sm:p-4 bg-slate-50/70">
            <div className="flex items-center justify-between text-[11px] sm:text-xs font-semibold text-indigo-700 gap-1">
              <span className="truncate">Best Goalkeeper</span>
              <Shield className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            </div>
            <p className="mt-1.5 sm:mt-2 font-display text-sm sm:text-lg font-bold text-slate-900 line-clamp-1">
              {bestGkPlayer?.fullName ?? 'Belum Ada Hasil'}
            </p>
            <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5 truncate">
              {bestGkPlayer
                ? `${bestGkPlayer.stats.saves} Save · ${teamMap.get(bestGkPlayer.teamId)?.shortName}`
                : 'Menunggu hasil akhir'}
            </p>
          </div>

          <div className="border border-slate-200 rounded-xl p-3 sm:p-4 bg-slate-50/70">
            <div className="flex items-center justify-between text-[11px] sm:text-xs font-semibold text-slate-700 gap-1">
              <span className="truncate">Tim Fair Play</span>
              <Users className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            </div>
            <p className="mt-1.5 sm:mt-2 font-display text-sm sm:text-lg font-bold text-slate-900 line-clamp-1">
              {fairPlayTeam?.name ?? 'Belum Ada Hasil'}
            </p>
            <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5 truncate">
              {fairPlayTeam
                ? `Indeks ${fairPlayTeam.fairPlayPoints}/100`
                : 'Menunggu hasil akhir'}
            </p>
          </div>
        </div>

        {/* Best 5 Futsal Lineup Cards */}
        <div>
          <h3 className="font-display text-sm sm:text-base font-bold text-slate-800 mb-3">
            Best 5 Futsal CFL 2026 (1 GK · 1 Anchor · 2 Flank · 1 Pivot)
          </h3>
          {!hasAnyBest5 ? (
            <div className="border border-dashed border-slate-200 rounded-xl p-5 sm:p-6 text-center text-xs sm:text-sm text-slate-500 bg-slate-50/60">
              Susunan Best 5 Futsal belum ditentukan — menunggu hasil resmi turnamen.
            </div>
          ) : (
            <div className="flex overflow-x-auto pb-2 sm:pb-0 sm:flex-wrap justify-start sm:justify-center lg:justify-between gap-3 sm:gap-4 -mx-1 px-1">
              {best5Slots.map(({ slot, player }) => (
                <div key={slot} className="flex flex-col items-center gap-2 shrink-0">
                  <span className="text-[11px] sm:text-xs font-semibold text-slate-600">{slot}</span>
                  {player ? (
                    <FutCard
                      player={player}
                      team={teamMap.get(player.teamId)}
                      compact
                      showDownload
                    />
                  ) : (
                    <div className="w-[152px] min-h-[210px] rounded-xl border border-dashed border-slate-200 bg-slate-50/70 flex flex-col items-center justify-center p-4 text-center">
                      <Award className="w-6 h-6 text-slate-300 mb-2" />
                      <p className="text-xs font-semibold text-slate-500">Belum Ada Hasil</p>
                      <p className="text-[11px] text-slate-400 mt-0.5">Menunggu penetapan</p>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Top Scorers & Gallery Split */}
      <section className="grid lg:grid-cols-12 gap-4 sm:gap-6 items-start">
        {/* Top Scorers Leaderboard */}
        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 md:p-6 min-w-0">
          <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 mb-3 sm:mb-4">Top Scorer Sementara</h2>
          <div className="divide-y divide-slate-100">
            {topScorerList.map((p, idx) => (
              <div key={p.id} className="py-2.5 sm:py-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                  <span className="font-mono text-xs font-bold text-slate-400 w-4 shrink-0">{idx + 1}</span>
                  <div className="min-w-0">
                    <p className="font-semibold text-xs sm:text-sm text-slate-900 truncate">{p.fullName}</p>
                    <p className="text-[11px] sm:text-xs text-slate-500 truncate">
                      {teamMap.get(p.teamId)?.name} · {p.position}
                    </p>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <span className="font-mono font-bold text-sm sm:text-base text-emerald-700 tabular-nums">{p.stats.goals}</span>
                  <span className="block text-[10px] sm:text-[11px] text-slate-400">{p.stats.assists} ast</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Documentation Gallery */}
        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 md:p-6 min-w-0">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 mb-3.5 sm:mb-4">
            <div>
              <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900">Dokumentasi Kegiatan Turnamen</h2>
              <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5">Momen pertandingan dan highlight fotografi resmi panitia</p>
            </div>
            <div className="flex items-center justify-between sm:justify-end gap-2 w-full sm:w-auto">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto max-w-full flex-1 sm:flex-initial">
                {galleryDays.map((day) => {
                  const label = day === 'ALL' ? 'Semua' : day;
                  const lower = day.toLowerCase();
                  const dayNumberMatch = day.match(/\d+/);
                  const DayIcon =
                    day === 'ALL'
                      ? LayoutGrid
                      : lower.includes('final') && !lower.includes('semi')
                      ? Trophy
                      : lower.includes('semi') || lower.includes('perempat') || lower.includes('gugur')
                      ? Flame
                      : lower.includes('open') || lower.includes('buka') || lower.includes('award') || lower.includes('juara')
                      ? Sparkles
                      : lower.includes('hari') || lower.includes('day') || dayNumberMatch
                      ? Calendar
                      : Camera;
                  const isActive = galleryFilter === day;
                  return (
                    <button
                      key={day}
                      type="button"
                      onClick={() => setGalleryFilter(day)}
                      title={label}
                      aria-label={label}
                      className={`flex-1 sm:flex-initial px-2.5 py-2 sm:py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap inline-flex items-center justify-center gap-1.5 shrink-0 ${
                        isActive
                          ? 'bg-white text-emerald-700 sm:text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <DayIcon className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
                      {day !== 'ALL' && dayNumberMatch && (
                        <span className="sm:hidden text-[10px] font-bold leading-none tabular-nums">
                          {dayNumberMatch[0]}
                        </span>
                      )}
                      <span className="hidden sm:inline">{label}</span>
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={() => onNavigate('gallery')}
                title="Buka Galeri"
                aria-label="Buka Galeri"
                className="p-2 sm:p-0 rounded-lg sm:rounded-none border border-emerald-200 sm:border-0 bg-emerald-50 sm:bg-transparent hover:bg-emerald-100 sm:hover:bg-transparent text-xs font-semibold text-emerald-700 hover:text-emerald-600 inline-flex items-center justify-center gap-0.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                <ImageIcon className="w-4 h-4 sm:hidden" />
                <span className="hidden sm:inline-flex items-center gap-0.5">
                  Buka Galeri <ChevronRight className="w-3.5 h-3.5" />
                </span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
            {filteredGallery.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setLightboxItem(item)}
                className="group text-left border border-slate-200 rounded-xl overflow-hidden bg-white hover:border-emerald-500/60 transition-colors cursor-pointer"
              >
                <div className="aspect-[4/3] bg-slate-100 relative overflow-hidden">
                  <img
                    src={item.imageUrl}
                    alt={item.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                  />
                </div>
                <div className="p-3 sm:p-3.5">
                  <p className="text-[11px] text-slate-500 font-medium">
                    {item.dayLabel} · {item.photographer}
                  </p>
                  <p className="font-display font-bold text-sm text-slate-900 mt-1 line-clamp-1">{item.title}</p>
                  <p className="text-xs text-slate-600 mt-1 line-clamp-2">{item.caption}</p>
                </div>
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Team Detail Modal */}
      {selectedTeam && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4"
          onClick={() => setSelectedTeam(null)}
        >
          <div
            className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl max-w-4xl w-full max-h-[92vh] sm:max-h-[90vh] overflow-y-auto p-4 sm:p-5 md:p-7 space-y-4 sm:space-y-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 sm:gap-4 border-b border-slate-200 pb-3.5 sm:pb-4">
              <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                <TeamLogo team={selectedTeam} size="md" className="shrink-0" />
                <div className="min-w-0">
                  <p className="text-[11px] sm:text-xs text-emerald-700 font-semibold">
                    {selectedTeam.group} · Berdiri {selectedTeam.foundedYear} · {selectedTeam.shortName}
                  </p>
                  <h3 className="font-display text-lg sm:text-2xl font-bold text-slate-900 truncate">{selectedTeam.name}</h3>
                  <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5">
                    Pelatih: {selectedTeam.coachName}
                    {selectedTeam.managerName ? ` · Manajer: ${selectedTeam.managerName}` : ''} · {selectedTeam.schoolAddress}
                  </p>
                  {selectedTeam.motto && (
                    <p className="text-xs italic text-slate-600 mt-1">&ldquo;{selectedTeam.motto}&rdquo;</p>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTeam(null)}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer shrink-0"
                aria-label="Tutup Detail Tim"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {selectedTeam.teamBio && (
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 leading-relaxed">
                <p className="font-display font-bold text-slate-900 mb-1">Biodata Tim</p>
                <p>{selectedTeam.teamBio}</p>
              </div>
            )}

            {/* Tactical Profile & Charts */}
            <div className="grid md:grid-cols-2 gap-6">
              <div className="border border-slate-200 rounded-xl p-4">
                <h4 className="font-display font-bold text-sm text-slate-900 mb-2">
                  Profil Performa Tim (Formasi {selectedTeam.formation})
                </h4>
                <p className="text-xs text-slate-600 mb-3">{selectedTeam.tacticalNotes}</p>
                {selectedTeam.performanceHistory.length > 0 && (
                  <TeamRadarChart
                    metrics={[
                      { label: 'Serangan', value: selectedTeam.performanceHistory.at(-1)!.attackEff },
                      { label: 'Pertahanan', value: selectedTeam.performanceHistory.at(-1)!.defenseSolid },
                      { label: 'Passing', value: selectedTeam.performanceHistory.at(-1)!.passAcc },
                      { label: 'Transisi', value: selectedTeam.performanceHistory.at(-1)!.transition },
                      { label: 'Disiplin', value: selectedTeam.performanceHistory.at(-1)!.discipline },
                    ]}
                  />
                )}
              </div>

              <div className="border border-slate-200 rounded-xl p-4 flex flex-col justify-between">
                <div>
                  <h4 className="font-display font-bold text-sm text-slate-900 mb-3">Tren Performa Antar Laga</h4>
                  <TeamTrendChart history={selectedTeam.performanceHistory} />
                </div>
                <div className="mt-4 pt-3 border-t border-slate-100 flex items-center gap-4">
                  <div className="flex items-center gap-2 text-xs text-slate-600">
                    <JerseySvg jersey={selectedTeam.jerseys.home} size="sm" className="w-8 h-8" />
                    <span>Jersey Home</span>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-slate-600">
                    <JerseySvg jersey={selectedTeam.jerseys.away} size="sm" className="w-8 h-8" />
                    <span>Jersey Away</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Star FUT Cards */}
            <div>
              <h4 className="font-display font-bold text-base text-slate-900 mb-3">Kartu FUT Pemain Unggulan</h4>
              <div className="flex gap-4 overflow-x-auto pb-2">
                {selectedTeamPlayers
                  .slice()
                  .sort((a, b) => b.fut.ovr - a.fut.ovr)
                  .slice(0, 4)
                  .map((p) => (
                    <div key={p.id} className="shrink-0">
                      <FutCard player={p} team={selectedTeam} compact showDownload />
                    </div>
                  ))}
              </div>
            </div>

            {/* Squad Roster & Match History */}
            <div className="grid md:grid-cols-2 gap-6">
              <div>
                <h4 className="font-display font-bold text-base text-slate-900 mb-2">Daftar Skuad ({selectedTeamPlayers.length})</h4>
                <div className="border border-slate-200 rounded-xl divide-y divide-slate-100">
                  {selectedTeamPlayers.map((p) => (
                    <div key={p.id} className="p-3 flex items-center justify-between text-xs">
                      <div>
                        <p className="font-semibold text-slate-900">
                          #{p.jerseyNumber} {p.fullName}
                        </p>
                        <p className="text-slate-500">
                          {p.position} · Kelas {p.classGrade} · {p.fitnessStatus}
                        </p>
                      </div>
                      <span className="font-mono font-bold text-emerald-700 tabular-nums">
                        {p.stats.goals}G / {p.stats.assists}A
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <h4 className="font-display font-bold text-base text-slate-900 mb-2">Riwayat & Jadwal Laga</h4>
                <div className="border border-slate-200 rounded-xl divide-y divide-slate-100">
                  {selectedTeamMatches.map((m) => {
                    const oppId = m.homeTeamId === selectedTeam.id ? m.awayTeamId : m.homeTeamId;
                    const opp = teamMap.get(oppId);
                    return (
                      <div key={m.id} className="p-3 flex items-center justify-between text-xs">
                        <div>
                          <p className="font-semibold text-slate-900">vs {opp?.name ?? '-'}</p>
                          <p className="text-slate-500">
                            {m.roundLabel} · {formatShortDate(m.date)}
                          </p>
                        </div>
                        <span className="font-mono font-bold text-slate-900 tabular-nums">
                          {m.status === 'scheduled' ? m.time : `${m.homeScore} - ${m.awayScore}`}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Lightbox Modal */}
      {lightboxItem && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4"
          onClick={() => setLightboxItem(null)}
        >
          <div
            className="bg-white rounded-xl sm:rounded-2xl max-w-2xl w-full overflow-hidden border border-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="aspect-[4/3] bg-slate-900 relative">
              <img
                src={lightboxItem.imageUrl}
                alt={lightboxItem.title}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
              <button
                type="button"
                onClick={() => setLightboxItem(null)}
                className="absolute top-2.5 right-2.5 sm:top-3 sm:right-3 p-2 rounded-full bg-black/60 text-white hover:bg-black/80 cursor-pointer"
                aria-label="Tutup Foto"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3.5 sm:p-5">
              <p className="text-[11px] sm:text-xs text-slate-500 font-medium flex items-center gap-1.5">
                <Camera className="w-3.5 h-3.5" /> {lightboxItem.dayLabel} · {lightboxItem.photographer}
              </p>
              <h3 className="font-display text-base sm:text-lg font-bold text-slate-900 mt-1">{lightboxItem.title}</h3>
              <p className="text-xs sm:text-sm text-slate-600 mt-1">{lightboxItem.caption}</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
