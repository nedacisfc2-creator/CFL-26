import React, { useMemo, useState } from 'react';
import { Calendar, Camera, ChevronLeft, ChevronRight, Flame, Image as ImageIcon, LayoutGrid, Search, Sparkles, Trophy, X } from 'lucide-react';
import type { GalleryItem, PublicTournamentState } from '../types';

interface GalleryViewProps {
  state: PublicTournamentState;
}

export const GalleryView: React.FC<GalleryViewProps> = ({ state }) => {
  const [dayFilter, setDayFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [lightboxItem, setLightboxItem] = useState<GalleryItem | null>(null);

  const teamMap = useMemo(() => new Map(state.teams.map((t) => [t.id, t])), [state.teams]);
  const matchMap = useMemo(() => new Map(state.matches.map((m) => [m.id, m])), [state.matches]);

  const dayOptions = useMemo(() => {
    const set = new Set(state.gallery.map((g) => g.dayLabel));
    return ['ALL', ...Array.from(set)];
  }, [state.gallery]);

  const filteredGallery = useMemo(() => {
    return state.gallery.filter((item) => {
      if (dayFilter !== 'ALL' && item.dayLabel !== dayFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const linkedMatch = item.matchId ? matchMap.get(item.matchId) : undefined;
        const matchText = linkedMatch
          ? `${teamMap.get(linkedMatch.homeTeamId)?.name ?? ''} ${
              teamMap.get(linkedMatch.awayTeamId)?.name ?? ''
            } ${linkedMatch.roundLabel}`.toLowerCase()
          : '';
        return (
          item.title.toLowerCase().includes(q) ||
          item.caption.toLowerCase().includes(q) ||
          item.photographer.toLowerCase().includes(q) ||
          item.dayLabel.toLowerCase().includes(q) ||
          matchText.includes(q)
        );
      }
      return true;
    });
  }, [state.gallery, dayFilter, searchQuery, matchMap, teamMap]);

  const lightboxIndex = useMemo(() => {
    if (!lightboxItem) return -1;
    return filteredGallery.findIndex((g) => g.id === lightboxItem.id);
  }, [filteredGallery, lightboxItem]);

  const handleStepLightbox = (delta: number) => {
    if (filteredGallery.length === 0 || lightboxIndex < 0) return;
    const nextIdx = (lightboxIndex + delta + filteredGallery.length) % filteredGallery.length;
    setLightboxItem(filteredGallery[nextIdx]);
  };

  return (
    <div className="space-y-4 sm:space-y-6 pb-4 sm:pb-8">
      {/* Header Banner */}
      <section className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-4 sm:p-6 md:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div className="space-y-1.5 sm:space-y-2 max-w-2xl">
          <p className="text-[11px] sm:text-xs font-semibold text-emerald-700">
            Dokumentasi Resmi · {state.settings.name}
          </p>
          <h1 className="font-display text-xl sm:text-2xl md:text-3xl font-bold text-slate-900">
            Galeri & Dokumentasi Kegiatan
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
            Kumpulan foto momen pertandingan, selebrasi tim sekolah, aksi penjaga gawang, dan suasana tribun {state.settings.venue}.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:flex items-center gap-2.5 sm:gap-3 w-full sm:w-auto shrink-0">
          <div className="border border-slate-200 bg-slate-50 rounded-xl px-3.5 sm:px-4 py-2 sm:py-2.5 text-center">
            <p className="text-[10px] sm:text-[11px] font-medium text-slate-500">Total Foto</p>
            <p className="font-mono text-lg sm:text-xl font-bold text-slate-900 tabular-nums">
              {state.gallery.length}
            </p>
          </div>
          <div className="border border-emerald-200 bg-emerald-50/70 rounded-xl px-3.5 sm:px-4 py-2 sm:py-2.5 text-center">
            <p className="text-[10px] sm:text-[11px] font-medium text-emerald-800">Agenda / Hari</p>
            <p className="font-mono text-lg sm:text-xl font-bold text-emerald-800 tabular-nums">
              {Math.max(0, dayOptions.length - 1)}
            </p>
          </div>
        </div>
      </section>

      {/* Filter & Search Bar */}
      <section className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 md:p-6 space-y-4 sm:space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto max-w-full w-full sm:w-auto">
            {dayOptions.map((day) => {
              const label = day === 'ALL' ? 'Semua Kegiatan' : day;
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
              const isActive = dayFilter === day;
              return (
                <button
                  key={day}
                  type="button"
                  onClick={() => setDayFilter(day)}
                  title={label}
                  aria-label={label}
                  className={`flex-1 sm:flex-initial px-2.5 sm:px-3 py-2 sm:py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap inline-flex items-center justify-center gap-1.5 shrink-0 ${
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

          <div className="relative w-full sm:w-64 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari judul, fotografer, atau tim..."
              className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-xs"
            />
          </div>
        </div>

        {/* Gallery Grid */}
        {filteredGallery.length === 0 ? (
          <div className="border border-dashed border-slate-200 rounded-xl p-8 sm:p-10 text-center space-y-2">
            <ImageIcon className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm font-semibold text-slate-700">
              Belum ada foto dokumentasi sesuai filter
            </p>
            <p className="text-xs text-slate-500">
              Coba ubah filter hari atau kata kunci pencarian.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-5">
            {filteredGallery.map((item) => {
              const linkedMatch = item.matchId ? matchMap.get(item.matchId) : undefined;
              const matchBadge = linkedMatch
                ? `${teamMap.get(linkedMatch.homeTeamId)?.shortName ?? ''} vs ${
                    teamMap.get(linkedMatch.awayTeamId)?.shortName ?? ''
                  }`
                : null;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setLightboxItem(item)}
                  className="group text-left border border-slate-200 rounded-xl sm:rounded-2xl overflow-hidden bg-white hover:border-emerald-500/60 hover:shadow-sm transition-all cursor-pointer flex flex-col"
                >
                  <div className="aspect-[4/3] bg-slate-100 relative overflow-hidden w-full">
                    <img
                      src={item.imageUrl}
                      alt={item.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                    />
                    {matchBadge && (
                      <span className="absolute bottom-2.5 left-2.5 px-2.5 py-1 rounded-md bg-slate-950/75 text-white text-[10px] font-mono font-semibold backdrop-blur-xs">
                        {matchBadge}
                      </span>
                    )}
                  </div>
                  <div className="p-3 sm:p-4 flex-1 flex flex-col justify-between gap-2">
                    <div>
                      <p className="text-[11px] text-emerald-700 font-semibold flex items-center gap-1.5">
                        <Camera className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">
                          {item.dayLabel} · {item.photographer}
                        </span>
                      </p>
                      <h2 className="font-display font-bold text-sm sm:text-base text-slate-900 mt-1 line-clamp-1">
                        {item.title}
                      </h2>
                      <p className="text-xs text-slate-600 mt-1 line-clamp-2 leading-relaxed">
                        {item.caption}
                      </p>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Lightbox Modal */}
      {lightboxItem && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4"
          onClick={() => setLightboxItem(null)}
        >
          <div
            className="bg-white rounded-xl sm:rounded-2xl max-w-3xl w-full overflow-hidden border border-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="aspect-[16/10] bg-slate-950 relative">
              <img
                src={lightboxItem.imageUrl}
                alt={lightboxItem.title}
                referrerPolicy="no-referrer"
                className="w-full h-full object-contain"
              />
              <button
                type="button"
                onClick={() => setLightboxItem(null)}
                className="absolute top-2.5 right-2.5 sm:top-3 sm:right-3 p-2 rounded-full bg-black/65 text-white hover:bg-black/85 cursor-pointer"
                aria-label="Tutup Foto"
              >
                <X className="w-4 h-4" />
              </button>

              {filteredGallery.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() => handleStepLightbox(-1)}
                    className="absolute left-2 sm:left-3 top-1/2 -translate-y-1/2 p-2 rounded-full bg-black/65 text-white hover:bg-black/85 cursor-pointer"
                    aria-label="Foto Sebelumnya"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleStepLightbox(1)}
                    className="absolute right-2 sm:right-3 top-1/2 -translate-y-1/2 p-2 rounded-full bg-black/65 text-white hover:bg-black/85 cursor-pointer"
                    aria-label="Foto Berikutnya"
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>
                </>
              )}
            </div>
            <div className="p-3.5 sm:p-5 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 font-medium">
                <span className="flex items-center gap-1.5 text-emerald-700 font-semibold">
                  <Camera className="w-3.5 h-3.5" /> {lightboxItem.dayLabel} ·{' '}
                  {lightboxItem.photographer}
                </span>
                {lightboxIndex >= 0 && (
                  <span className="font-mono text-[11px]">
                    {lightboxIndex + 1} / {filteredGallery.length}
                  </span>
                )}
              </div>
              <h3 className="font-display text-base sm:text-lg font-bold text-slate-900">
                {lightboxItem.title}
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">{lightboxItem.caption}</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
