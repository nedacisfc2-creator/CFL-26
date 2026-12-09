import { jsPDF } from 'jspdf';
import type { Match, PublicTournamentState, Team, TournamentFormat } from '../types';
import { computeMatchEndTime } from './tournament';

export interface ExportSchedulePdfOptions {
  state: PublicTournamentState;
  matches?: Match[];
  focusTeam?: Team | null;
  scopeLabel?: string;
  fileName?: string;
}

const A4_WIDTH_MM = 210;
const A4_HEIGHT_MM = 297;
const PX_PER_MM = 8; // 1680 x 2376 px (~203 DPI)

const MARGIN_X_MM = 10;
const CONTENT_W_MM = A4_WIDTH_MM - MARGIN_X_MM * 2; // 190mm
const PAGE_TOP_MM = 9;
const FOOTER_H_MM = 12;
const PAGE_MAX_Y_MM = A4_HEIGHT_MM - MARGIN_X_MM - FOOTER_H_MM; // 275mm

function mm(val: number): number {
  return val * PX_PER_MM;
}

function normalizeHex(input: string | undefined, fallback = '#047857'): string {
  const trimmed = (input || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed;
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const r = trimmed[1];
    const g = trimmed[2];
    const b = trimmed[3];
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return fallback;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = normalizeHex(hex).slice(1);
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

function mixHex(hexA: string, hexB: string, ratioB: number): string {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  const t = Math.max(0, Math.min(1, ratioB));
  const r = Math.round(a.r * (1 - t) + b.r * t);
  const g = Math.round(a.g * (1 - t) + b.g * t);
  const bl = Math.round(a.b * (1 - t) + b.b * t);
  return `#${[r, g, bl].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

function rgba(hex: string, alpha: number): string {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function loadSafeImage(src?: string): Promise<HTMLImageElement | null> {
  const url = (src || '').trim();
  if (!url) return Promise.resolve(null);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (img: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      resolve(img);
    };
    const timer = window.setTimeout(() => finish(null), 4000);
    const img = new Image();
    if (!url.startsWith('data:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => {
      window.clearTimeout(timer);
      finish(img);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      finish(null);
    };
    img.src = url;
  });
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawImageContain(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  w: number,
  h: number
) {
  const iw = Math.max(1, img.naturalWidth);
  const ih = Math.max(1, img.naturalHeight);
  const scale = Math.min(w / iw, h / ih);
  const dw = iw * scale;
  const dh = ih * scale;
  const dx = x + (w - dw) / 2;
  const dy = y + (h - dh) / 2;
  ctx.drawImage(img, dx, dy, dw, dh);
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let clipped = text;
  while (clipped.length > 1 && ctx.measureText(`${clipped}…`).width > maxWidth) {
    clipped = clipped.slice(0, -1);
  }
  return `${clipped}…`;
}

function formatDateHeading(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((isoDate || '').trim());
  if (!match) return isoDate || 'Jadwal Pertandingan';
  const d = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0));
  if (Number.isNaN(d.getTime())) return isoDate;
  const formatted = d.toLocaleDateString('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  return formatted.toUpperCase();
}

function formatFormatLabel(format: TournamentFormat, legMode?: string): string {
  const base =
    format === 'league'
      ? 'Sistem Liga'
      : format === 'group_only'
      ? 'Sistem Grup'
      : format === 'group_knockout'
      ? 'Grup + Gugur'
      : format === 'round_robin'
      ? 'Setengah Kompetisi'
      : format === 'knockout'
      ? 'Sistem Gugur'
      : 'Format Kustom';
  if (format === 'knockout') return base;
  return legMode === 'home_away' ? `${base} (2 Leg)` : `${base} (1 Pertemuan)`;
}

function formatStageLabel(stage: Match['stage'], group?: string): string {
  if (group) return group;
  if (stage === 'quarterfinal') return 'Perempat Final';
  if (stage === 'semifinal') return 'Semifinal';
  if (stage === 'final') return 'Grand Final';
  if (stage === 'round_robin') return 'Klasemen Liga';
  if (stage === 'group') return 'Fase Grup';
  return 'Pertandingan';
}

interface DayGroup {
  date: string;
  heading: string;
  matches: Match[];
}

type PageRowBlock =
  | { type: 'day_header'; date: string; heading: string; totalInDay: number; continued: boolean }
  | { type: 'table_header' }
  | { type: 'match'; match: Match; indexNumber: number; isAlt: boolean };

interface PagePlan {
  pageNumber: number;
  blocks: PageRowBlock[];
}

const FONT_SANS = '"Inter", "Segoe UI", system-ui, -apple-system, sans-serif';
const FONT_MONO = '"JetBrains Mono", "SFMono-Regular", ui-monospace, Menlo, monospace';

const DAY_HEADER_H_MM = 8.2;
const TABLE_HEADER_H_MM = 6.6;
const MATCH_ROW_H_MM = 11.2;
const DAY_GAP_MM = 3.2;

export async function downloadScheduleA4Pdf(options: ExportSchedulePdfOptions): Promise<void> {
  const { state, matches: customMatches, focusTeam, scopeLabel, fileName } = options;
  const settings = state.settings;
  const branding = settings.branding;

  const sourceMatches = customMatches ?? state.matches;
  const sortedMatches = [...sourceMatches].sort((a, b) => {
    const dateCmp = (a.date || '').localeCompare(b.date || '');
    if (dateCmp !== 0) return dateCmp;
    const timeCmp = (a.time || '').localeCompare(b.time || '');
    if (timeCmp !== 0) return timeCmp;
    return a.id.localeCompare(b.id);
  });

  if (sortedMatches.length === 0) {
    throw new Error('Belum ada jadwal pertandingan yang tersedia untuk di-export ke PDF.');
  }

  const teamMap = new Map<string, Team>(state.teams.map((t) => [t.id, t]));
  const accentHex = normalizeHex(branding?.headerAccentColor, '#047857');
  const darkBrandHex = mixHex(accentHex, '#0f172a', 0.65);

  const appName = branding?.appName?.trim() || settings.name || 'Ciamis Futsal League';
  const headerTitle = branding?.headerTitle?.trim() || settings.name || 'Ciamis Futsal League';
  const tagline = branding?.appShortTagline?.trim() || settings.subtitle || 'Official Tournament Schedule';
  const organizerName = branding?.organizerName?.trim() || appName;
  const headerShowLogo = branding?.headerShowLogo ?? true;
  const headerLogoSrc = headerShowLogo ? branding?.headerLogoUrl || branding?.footerLogoUrl || '' : '';

  const halfMins = settings.halfDurationMinutes ?? 20;
  const htMins = settings.halftimeMinutes ?? 5;

  // Preload header logo, focus team logo, and team logos safely
  const uniqueTeamLogoIds = Array.from(
    new Set(
      sortedMatches.flatMap((m) => [m.homeTeamId, m.awayTeamId]).filter((id) => Boolean(teamMap.get(id)?.logoUrl))
    )
  );
  const [headerLogoImg, focusTeamLogoImg, ...teamLogoEntries] = await Promise.all([
    loadSafeImage(headerLogoSrc),
    focusTeam?.logoUrl ? loadSafeImage(focusTeam.logoUrl) : Promise.resolve(null),
    ...uniqueTeamLogoIds.map(async (id) => [id, await loadSafeImage(teamMap.get(id)?.logoUrl)] as const),
  ]);
  const teamLogoImgMap = new Map<string, HTMLImageElement | null>(teamLogoEntries);

  // Group matches by date
  const dayMap = new Map<string, Match[]>();
  for (const m of sortedMatches) {
    const key = m.date || 'Belum Dijadwalkan';
    const arr = dayMap.get(key) ?? [];
    arr.push(m);
    dayMap.set(key, arr);
  }
  const dayGroups: DayGroup[] = Array.from(dayMap.entries()).map(([date, list]) => ({
    date,
    heading: formatDateHeading(date),
    matches: list,
  }));

  // Build pagination plan
  const PAGE1_HEADER_END_Y_MM = PAGE_TOP_MM + (focusTeam ? 36 : 32) + 3 + 12.5 + 4; // header + info strip + gap (~64.5mm)
  const CONT_HEADER_END_Y_MM = PAGE_TOP_MM + 16 + 4; // continuation header + gap (~29mm)

  const pages: PagePlan[] = [{ pageNumber: 1, blocks: [] }];
  let currentY = PAGE1_HEADER_END_Y_MM;
  let globalIndex = 1;

  const startNewPage = () => {
    const nextNum = pages.length + 1;
    pages.push({ pageNumber: nextNum, blocks: [] });
    currentY = CONT_HEADER_END_Y_MM;
  };

  for (let gIdx = 0; gIdx < dayGroups.length; gIdx++) {
    const group = dayGroups[gIdx];
    const minGroupBlockH = DAY_HEADER_H_MM + TABLE_HEADER_H_MM + MATCH_ROW_H_MM;
    if (currentY + minGroupBlockH > PAGE_MAX_Y_MM) {
      startNewPage();
    }

    pages[pages.length - 1].blocks.push({
      type: 'day_header',
      date: group.date,
      heading: group.heading,
      totalInDay: group.matches.length,
      continued: false,
    });
    currentY += DAY_HEADER_H_MM;

    pages[pages.length - 1].blocks.push({ type: 'table_header' });
    currentY += TABLE_HEADER_H_MM;

    for (let mIdx = 0; mIdx < group.matches.length; mIdx++) {
      if (currentY + MATCH_ROW_H_MM > PAGE_MAX_Y_MM) {
        startNewPage();
        pages[pages.length - 1].blocks.push({
          type: 'day_header',
          date: group.date,
          heading: group.heading,
          totalInDay: group.matches.length,
          continued: true,
        });
        currentY += DAY_HEADER_H_MM;

        pages[pages.length - 1].blocks.push({ type: 'table_header' });
        currentY += TABLE_HEADER_H_MM;
      }

      pages[pages.length - 1].blocks.push({
        type: 'match',
        match: group.matches[mIdx],
        indexNumber: globalIndex++,
        isAlt: mIdx % 2 === 1,
      });
      currentY += MATCH_ROW_H_MM;
    }

    currentY += DAY_GAP_MM;
  }

  const totalPages = pages.length;

  // Render pages via HTML5 Canvas -> jsPDF
  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const canvas = document.createElement('canvas');
  canvas.width = mm(A4_WIDTH_MM);
  canvas.height = mm(A4_HEIGHT_MM);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas PDF tidak didukung pada browser ini.');
  }

  const printedAtLabel = new Date().toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const finishedCount = sortedMatches.filter((m) => m.status === 'finished').length;
  const liveCount = sortedMatches.filter((m) => m.status === 'live').length;
  const scheduledCount = sortedMatches.filter((m) => m.status === 'scheduled').length;

  const drawTeamMiniBadge = (
    team: Team | undefined,
    cx: number,
    cy: number,
    sizeMm: number
  ) => {
    const s = mm(sizeMm);
    const x = cx - s / 2;
    const y = cy - s / 2;
    const img = team ? teamLogoImgMap.get(team.id) : null;

    ctx.save();
    drawRoundedRectPath(ctx, x, y, s, s, mm(1.1));
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    if (img) {
      ctx.clip();
      drawImageContain(ctx, img, x + mm(0.4), y + mm(0.4), s - mm(0.8), s - mm(0.8));
    } else {
      const primary = normalizeHex(team?.jerseys.home.primaryColor, accentHex);
      ctx.fillStyle = primary;
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = `700 ${mm(1.6)}px ${FONT_SANS}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const initials = (team?.shortName || 'TM').slice(0, 3).toUpperCase();
      ctx.fillText(initials, cx, cy + 0.5);
    }
    ctx.restore();
  };

  const drawPage1Header = (pageNumber: number): number => {
    const hx = mm(MARGIN_X_MM);
    const hy = mm(PAGE_TOP_MM);
    const hw = mm(CONTENT_W_MM);
    const headerH = mm(focusTeam ? 36 : 32);

    ctx.save();
    drawRoundedRectPath(ctx, hx, hy, hw, headerH, mm(3.5));
    ctx.clip();

    // Rich directional stadium gradient matching app accent color
    const grad = ctx.createLinearGradient(hx, hy, hx + hw, hy + headerH);
    grad.addColorStop(0, '#0f172a');
    grad.addColorStop(0.55, darkBrandHex);
    grad.addColorStop(1, accentHex);
    ctx.fillStyle = grad;
    ctx.fillRect(hx, hy, hw, headerH);

    // Futsal geometric pitch court lines motif on the right
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(hx + hw - mm(18), hy + headerH / 2, mm(22), 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(hx + hw - mm(18), hy + headerH / 2, mm(10), 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(hx + hw - mm(44), hy);
    ctx.lineTo(hx + hw - mm(26), hy + headerH);
    ctx.stroke();

    // Top accent bar
    ctx.fillStyle = mixHex(accentHex, '#ffffff', 0.35);
    ctx.fillRect(hx, hy, hw, mm(1.3));

    // Left Logo Badge
    const logoSize = mm(20);
    const logoX = hx + mm(5);
    const logoY = hy + (headerH - logoSize) / 2 + mm(0.4);
    drawRoundedRectPath(ctx, logoX, logoY, logoSize, logoSize, mm(3));
    ctx.fillStyle = '#ffffff';
    ctx.fill();

    if (headerLogoImg) {
      drawImageContain(ctx, headerLogoImg, logoX + mm(1.5), logoY + mm(1.5), logoSize - mm(3), logoSize - mm(3));
    } else {
      drawRoundedRectPath(ctx, logoX + mm(1.2), logoY + mm(1.2), logoSize - mm(2.4), logoSize - mm(2.4), mm(2));
      ctx.fillStyle = accentHex;
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = `800 ${mm(4.5)}px ${FONT_SANS}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const initials = headerTitle
        .split(/\s+/)
        .slice(0, 2)
        .map((w) => w[0]?.toUpperCase() || '')
        .join('') || 'FL';
      ctx.fillText(initials, logoX + logoSize / 2, logoY + logoSize / 2 + 1);
    }

    // Right Official Badge (and Team Logo if focusTeam)
    const rightBoxW = focusTeam ? mm(52) : mm(38);
    const rightBoxX = hx + hw - rightBoxW - mm(4.5);
    const rightBoxY = hy + mm(5);
    const rightBoxH = headerH - mm(9.5);

    drawRoundedRectPath(ctx, rightBoxX, rightBoxY, rightBoxW, rightBoxH, mm(2.4));
    ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    if (focusTeam) {
      const tLogoSize = mm(14);
      const tLogoX = rightBoxX + mm(3);
      const tLogoY = rightBoxY + (rightBoxH - tLogoSize) / 2;
      drawRoundedRectPath(ctx, tLogoX, tLogoY, tLogoSize, tLogoSize, mm(2.2));
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      if (focusTeamLogoImg) {
        drawImageContain(ctx, focusTeamLogoImg, tLogoX + mm(1), tLogoY + mm(1), tLogoSize - mm(2), tLogoSize - mm(2));
      } else {
        ctx.fillStyle = normalizeHex(focusTeam.jerseys.home.primaryColor, accentHex);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = `800 ${mm(3.4)}px ${FONT_SANS}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(focusTeam.shortName.slice(0, 4).toUpperCase(), tLogoX + tLogoSize / 2, tLogoY + tLogoSize / 2 + 1);
      }

      const infoX = tLogoX + tLogoSize + mm(2.6);
      const infoMaxW = rightBoxX + rightBoxW - infoX - mm(2.5);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.font = `700 ${mm(2.0)}px ${FONT_SANS}`;
      ctx.fillText('DOKUMEN TIM', infoX, rightBoxY + mm(3.2));
      ctx.fillStyle = '#ffffff';
      ctx.font = `800 ${mm(3.0)}px ${FONT_SANS}`;
      ctx.fillText(truncateText(ctx, focusTeam.shortName.toUpperCase(), infoMaxW), infoX, rightBoxY + mm(6.2));
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.font = `600 ${mm(2.2)}px ${FONT_SANS}`;
      ctx.fillText(truncateText(ctx, focusTeam.group, infoMaxW), infoX, rightBoxY + mm(10.3));
      ctx.fillStyle = mixHex(accentHex, '#ffffff', 0.72);
      ctx.font = `700 ${mm(2.1)}px ${FONT_MONO}`;
      ctx.fillText(`HAL ${pageNumber}/${totalPages}`, infoX, rightBoxY + mm(14.5));
    } else {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillStyle = 'rgba(255,255,255,0.78)';
      ctx.font = `700 ${mm(2.1)}px ${FONT_SANS}`;
      ctx.fillText('DOKUMEN RESMI', rightBoxX + rightBoxW / 2, rightBoxY + mm(3.2));
      ctx.fillStyle = '#ffffff';
      ctx.font = `800 ${mm(3.4)}px ${FONT_SANS}`;
      ctx.fillText('JADWAL A4', rightBoxX + rightBoxW / 2, rightBoxY + mm(6.5));
      ctx.fillStyle = 'rgba(255,255,255,0.86)';
      ctx.font = `600 ${mm(2.3)}px ${FONT_SANS}`;
      ctx.fillText(`Musim ${settings.season || '2026'}`, rightBoxX + rightBoxW / 2, rightBoxY + mm(11.3));
      ctx.fillStyle = mixHex(accentHex, '#ffffff', 0.75);
      ctx.font = `700 ${mm(2.2)}px ${FONT_MONO}`;
      ctx.fillText(`HAL ${pageNumber} / ${totalPages}`, rightBoxX + rightBoxW / 2, rightBoxY + mm(15.2));
    }

    // Center Header Text
    const textX = logoX + logoSize + mm(4.5);
    const textMaxW = rightBoxX - textX - mm(4.5);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';

    const kickerText = `${organizerName.toUpperCase()}  ·  JADWAL PERTANDINGAN`;
    ctx.fillStyle = mixHex(accentHex, '#ffffff', 0.72);
    ctx.font = `700 ${mm(2.25)}px ${FONT_SANS}`;
    ctx.fillText(truncateText(ctx, kickerText, textMaxW), textX, hy + mm(4.8));

    // Auto-scale main title slightly if very long
    let titleSizeMm = 5.4;
    ctx.font = `800 ${mm(titleSizeMm)}px ${FONT_SANS}`;
    while (titleSizeMm > 3.9 && ctx.measureText(headerTitle).width > textMaxW) {
      titleSizeMm -= 0.3;
      ctx.font = `800 ${mm(titleSizeMm)}px ${FONT_SANS}`;
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillText(truncateText(ctx, headerTitle, textMaxW), textX, hy + mm(8.7));

    ctx.fillStyle = 'rgba(241, 245, 249, 0.88)';
    ctx.font = `500 ${mm(2.6)}px ${FONT_SANS}`;
    ctx.fillText(truncateText(ctx, tagline, textMaxW), textX, hy + mm(16.2));

    if (focusTeam) {
      const focusLine = scopeLabel || `Jadwal Khusus Tim: ${focusTeam.name} (${focusTeam.group})`;
      const pillText = truncateText(ctx, focusLine, textMaxW - mm(5));
      ctx.font = `700 ${mm(2.35)}px ${FONT_SANS}`;
      const pillW = Math.min(textMaxW, ctx.measureText(pillText).width + mm(5));
      const pillY = hy + mm(22.2);
      drawRoundedRectPath(ctx, textX, pillY, pillW, mm(5.6), mm(1.4));
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.fillStyle = darkBrandHex;
      ctx.textBaseline = 'middle';
      ctx.fillText(pillText, textX + mm(2.5), pillY + mm(2.85));
    } else if (scopeLabel) {
      const pillText = truncateText(ctx, scopeLabel, textMaxW - mm(5));
      ctx.font = `700 ${mm(2.3)}px ${FONT_SANS}`;
      const pillW = Math.min(textMaxW, ctx.measureText(pillText).width + mm(5));
      const pillY = hy + mm(21.4);
      drawRoundedRectPath(ctx, textX, pillY, pillW, mm(5.2), mm(1.3));
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.textBaseline = 'middle';
      ctx.fillText(pillText, textX + mm(2.5), pillY + mm(2.65));
    }

    ctx.restore();

    // Info Metadata Strip directly under header
    const stripY = hy + headerH + mm(3);
    const stripH = mm(12.5);
    const gap = mm(2.5);
    const cardW = (hw - gap * 3) / 4;

    const statusSummary = [
      finishedCount > 0 ? `${finishedCount} Selesai` : '',
      liveCount > 0 ? `${liveCount} Live` : '',
      scheduledCount > 0 ? `${scheduledCount} Terjadwal` : '',
    ]
      .filter(Boolean)
      .join(' · ');

    const cards = [
      { label: 'VENUE UTAMA', value: settings.venue || 'Arena Futsal' },
      { label: 'FORMAT KOMPETISI', value: formatFormatLabel(settings.format, settings.groupLegMode) },
      { label: 'DURASI PERTANDINGAN', value: `2 × ${halfMins} mnt · Istirahat ${htMins} mnt` },
      {
        label: 'TOTAL PERTANDINGAN',
        value: `${sortedMatches.length} Laga${statusSummary ? ` (${statusSummary})` : ''}`,
      },
    ];

    cards.forEach((card, idx) => {
      const cx = hx + idx * (cardW + gap);
      ctx.save();
      drawRoundedRectPath(ctx, cx, stripY, cardW, stripH, mm(2));
      ctx.fillStyle = '#f8fafc';
      ctx.fill();
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1.3;
      ctx.stroke();

      ctx.clip();
      ctx.fillStyle = accentHex;
      ctx.fillRect(cx, stripY, mm(1.2), stripH);

      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#64748b';
      ctx.font = `700 ${mm(1.9)}px ${FONT_SANS}`;
      ctx.fillText(card.label, cx + mm(3), stripY + mm(2.4));

      ctx.fillStyle = '#0f172a';
      ctx.font = `700 ${mm(2.45)}px ${FONT_SANS}`;
      ctx.fillText(truncateText(ctx, card.value, cardW - mm(4.5)), cx + mm(3), stripY + mm(6.1));
      ctx.restore();
    });

    return PAGE_TOP_MM + (focusTeam ? 36 : 32) + 3 + 12.5 + 4;
  };

  const drawContinuationHeader = (pageNumber: number): number => {
    const hx = mm(MARGIN_X_MM);
    const hy = mm(PAGE_TOP_MM);
    const hw = mm(CONTENT_W_MM);
    const ch = mm(16);

    ctx.save();
    drawRoundedRectPath(ctx, hx, hy, hw, ch, mm(2.5));
    ctx.clip();

    const grad = ctx.createLinearGradient(hx, hy, hx + hw, hy + ch);
    grad.addColorStop(0, '#0f172a');
    grad.addColorStop(1, accentHex);
    ctx.fillStyle = grad;
    ctx.fillRect(hx, hy, hw, ch);

    const miniSize = mm(10);
    const miniX = hx + mm(3);
    const miniY = hy + (ch - miniSize) / 2;
    drawRoundedRectPath(ctx, miniX, miniY, miniSize, miniSize, mm(1.8));
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    if (headerLogoImg) {
      drawImageContain(ctx, headerLogoImg, miniX + mm(0.8), miniY + mm(0.8), miniSize - mm(1.6), miniSize - mm(1.6));
    } else {
      ctx.fillStyle = accentHex;
      ctx.fill();
    }

    const textX = miniX + miniSize + mm(3);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 ${mm(3.3)}px ${FONT_SANS}`;
    const mainTxt = `${headerTitle} — Jadwal Pertandingan Resmi`;
    ctx.fillText(truncateText(ctx, mainTxt, hw - mm(54)), textX, hy + mm(3.2));

    ctx.fillStyle = 'rgba(255,255,255,0.82)';
    ctx.font = `500 ${mm(2.2)}px ${FONT_SANS}`;
    const subTxt = focusTeam
      ? `Jadwal Tim: ${focusTeam.name} · ${settings.venue}`
      : `${organizerName} · ${settings.venue}`;
    ctx.fillText(truncateText(ctx, subTxt, hw - mm(54)), textX, hy + mm(8.7));

    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 ${mm(2.5)}px ${FONT_MONO}`;
    ctx.fillText(`HALAMAN ${pageNumber} / ${totalPages}`, hx + hw - mm(4), hy + ch / 2);

    ctx.restore();
    return PAGE_TOP_MM + 16 + 4;
  };

  const drawPageFooter = (pageNumber: number) => {
    const fx = mm(MARGIN_X_MM);
    const fw = mm(CONTENT_W_MM);
    const lineY = mm(A4_HEIGHT_MM - MARGIN_X_MM - 9);

    ctx.save();
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(fx, lineY);
    ctx.lineTo(fx + fw, lineY);
    ctx.stroke();

    const footerTitle = branding?.footerTitle?.trim() || `${settings.name} · ${settings.venue}`;
    const footerCopy = branding?.footerCopyright?.trim() || organizerName;
    const footerContact = [
      branding?.footerContactPhone ? `Telp/WA: ${branding.footerContactPhone}` : '',
      branding?.footerContactEmail ? branding.footerContactEmail : '',
      branding?.socialInstagram ? `IG: ${branding.socialInstagram}` : '',
    ]
      .filter(Boolean)
      .join(' · ');

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#334155';
    ctx.font = `700 ${mm(2.15)}px ${FONT_SANS}`;
    ctx.fillText(truncateText(ctx, footerTitle, fw * 0.62), fx, lineY + mm(2));

    ctx.fillStyle = '#64748b';
    ctx.font = `500 ${mm(1.9)}px ${FONT_SANS}`;
    const subFooter = [footerCopy, footerContact].filter(Boolean).join('  ·  ');
    ctx.fillText(truncateText(ctx, subFooter, fw * 0.62), fx, lineY + mm(5.3));

    ctx.textAlign = 'right';
    ctx.fillStyle = '#475569';
    ctx.font = `700 ${mm(2.1)}px ${FONT_MONO}`;
    ctx.fillText(`Halaman ${pageNumber} dari ${totalPages}`, fx + fw, lineY + mm(2));

    ctx.fillStyle = '#94a3b8';
    ctx.font = `500 ${mm(1.85)}px ${FONT_SANS}`;
    ctx.fillText(`Dicetak: ${printedAtLabel} WIB`, fx + fw, lineY + mm(5.3));
    ctx.restore();
  };

  // Column geometry (total 190mm)
  const colNoX = MARGIN_X_MM;
  const colNoW = 8;
  const colTimeX = colNoX + colNoW;
  const colTimeW = 24;
  const colRoundX = colTimeX + colTimeW;
  const colRoundW = 26;
  const colMatchX = colRoundX + colRoundW;
  const colMatchW = 82;
  const colVenueX = colMatchX + colMatchW;
  const colVenueW = 26;
  const colStatusX = colVenueX + colVenueW;
  const colStatusW = 24;

  for (let pIdx = 0; pIdx < pages.length; pIdx++) {
    const plan = pages[pIdx];

    // Pure white A4 background
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    let yMm =
      plan.pageNumber === 1
        ? drawPage1Header(plan.pageNumber)
        : drawContinuationHeader(plan.pageNumber);

    for (let bIdx = 0; bIdx < plan.blocks.length; bIdx++) {
      const block = plan.blocks[bIdx];

      if (block.type === 'day_header') {
        const bx = mm(MARGIN_X_MM);
        const by = mm(yMm);
        const bw = mm(CONTENT_W_MM);
        const bh = mm(DAY_HEADER_H_MM);

        ctx.save();
        drawRoundedRectPath(ctx, bx, by, bw, bh - mm(0.8), mm(1.6));
        ctx.fillStyle = mixHex(accentHex, '#ffffff', 0.9);
        ctx.fill();
        ctx.strokeStyle = mixHex(accentHex, '#ffffff', 0.65);
        ctx.lineWidth = 1.2;
        ctx.stroke();

        ctx.clip();
        ctx.fillStyle = accentHex;
        ctx.fillRect(bx, by, mm(1.6), bh);

        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = darkBrandHex;
        ctx.font = `800 ${mm(2.6)}px ${FONT_SANS}`;
        const label = block.continued ? `${block.heading} (Lanjutan)` : block.heading;
        ctx.fillText(truncateText(ctx, label, bw - mm(38)), bx + mm(3.8), by + (bh - mm(0.8)) / 2 + 0.5);

        // Right match count pill
        const badgeText = `${block.totalInDay} Laga`;
        ctx.font = `700 ${mm(2.1)}px ${FONT_SANS}`;
        const badgeW = ctx.measureText(badgeText).width + mm(4.2);
        const badgeX = bx + bw - badgeW - mm(2.5);
        const badgeY = by + mm(1.3);
        const badgeH = bh - mm(3.4);
        drawRoundedRectPath(ctx, badgeX, badgeY, badgeW, badgeH, mm(1.2));
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.fillStyle = darkBrandHex;
        ctx.textAlign = 'center';
        ctx.fillText(badgeText, badgeX + badgeW / 2, badgeY + badgeH / 2 + 0.4);
        ctx.restore();

        yMm += DAY_HEADER_H_MM;
      } else if (block.type === 'table_header') {
        const tx = mm(MARGIN_X_MM);
        const ty = mm(yMm);
        const tw = mm(CONTENT_W_MM);
        const th = mm(TABLE_HEADER_H_MM);

        ctx.save();
        drawRoundedRectPath(ctx, tx, ty, tw, th, mm(1.2));
        ctx.fillStyle = '#1e293b';
        ctx.fill();

        ctx.fillStyle = '#f8fafc';
        ctx.font = `700 ${mm(2.05)}px ${FONT_SANS}`;
        ctx.textBaseline = 'middle';
        const cy = ty + th / 2 + 0.4;

        ctx.textAlign = 'center';
        ctx.fillText('NO', mm(colNoX + colNoW / 2), cy);

        ctx.textAlign = 'left';
        ctx.fillText('WAKTU (WIB)', mm(colTimeX + 2), cy);
        ctx.fillText('BABAK / GRUP', mm(colRoundX + 1.5), cy);

        ctx.textAlign = 'center';
        ctx.fillText('PERTANDINGAN (HOME vs AWAY)', mm(colMatchX + colMatchW / 2), cy);

        ctx.textAlign = 'left';
        ctx.fillText('VENUE', mm(colVenueX + 2), cy);

        ctx.textAlign = 'center';
        ctx.fillText('STATUS / SKOR', mm(colStatusX + colStatusW / 2), cy);
        ctx.restore();

        yMm += TABLE_HEADER_H_MM;
      } else {
        const m = block.match;
        const rx = mm(MARGIN_X_MM);
        const ry = mm(yMm);
        const rw = mm(CONTENT_W_MM);
        const rh = mm(MATCH_ROW_H_MM);
        const cy = ry + rh / 2;

        const homeTeam = teamMap.get(m.homeTeamId);
        const awayTeam = teamMap.get(m.awayTeamId);
        const isFocusRow =
          Boolean(focusTeam) &&
          (m.homeTeamId === focusTeam?.id || m.awayTeamId === focusTeam?.id);

        ctx.save();
        ctx.fillStyle = isFocusRow
          ? mixHex(accentHex, '#ffffff', 0.93)
          : block.isAlt
          ? '#f8fafc'
          : '#ffffff';
        ctx.fillRect(rx, ry, rw, rh);

        if (isFocusRow) {
          ctx.fillStyle = accentHex;
          ctx.fillRect(rx, ry, mm(1), rh);
        }

        // Bottom hairline
        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(rx, ry + rh);
        ctx.lineTo(rx + rw, ry + rh);
        ctx.stroke();

        // 1. NO
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#64748b';
        ctx.font = `700 ${mm(2.25)}px ${FONT_MONO}`;
        ctx.fillText(String(block.indexNumber).padStart(2, '0'), mm(colNoX + colNoW / 2), cy + 0.5);

        // 2. WAKTU
        const endTime = m.endTime || computeMatchEndTime(m.time, halfMins, htMins);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillStyle = '#0f172a';
        ctx.font = `700 ${mm(2.4)}px ${FONT_MONO}`;
        ctx.fillText(`${m.time}–${endTime}`, mm(colTimeX + 2), ry + mm(2.6));
        ctx.fillStyle = '#64748b';
        ctx.font = `600 ${mm(1.85)}px ${FONT_SANS}`;
        ctx.fillText('WIB', mm(colTimeX + 2), ry + mm(6.4));

        // 3. BABAK / GRUP
        ctx.fillStyle = '#1e293b';
        ctx.font = `700 ${mm(2.25)}px ${FONT_SANS}`;
        ctx.fillText(truncateText(ctx, m.roundLabel || '-', mm(colRoundW - 3)), mm(colRoundX + 1.5), ry + mm(2.6));
        ctx.fillStyle = accentHex;
        ctx.font = `600 ${mm(1.9)}px ${FONT_SANS}`;
        ctx.fillText(
          truncateText(ctx, formatStageLabel(m.stage, m.group), mm(colRoundW - 3)),
          mm(colRoundX + 1.5),
          ry + mm(6.3)
        );

        // 4. PERTANDINGAN (Home [Logo] VS [Logo] Away)
        const centerMatchX = colMatchX + colMatchW / 2;
        const vsPillW = 7.2;
        const vsPillH = 4.6;

        // VS badge in center
        drawRoundedRectPath(
          ctx,
          mm(centerMatchX - vsPillW / 2),
          cy - mm(vsPillH / 2),
          mm(vsPillW),
          mm(vsPillH),
          mm(1.1)
        );
        ctx.fillStyle = m.status === 'live' ? '#fee2e2' : '#e2e8f0';
        ctx.fill();
        ctx.fillStyle = m.status === 'live' ? '#b91c1c' : '#475569';
        ctx.font = `800 ${mm(1.95)}px ${FONT_SANS}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('VS', mm(centerMatchX), cy + 0.4);

        // Home side (right-aligned toward VS, badge near VS)
        const badgeSizeMm = 4.8;
        const homeBadgeCenterX = centerMatchX - vsPillW / 2 - 3.8;
        drawTeamMiniBadge(homeTeam, mm(homeBadgeCenterX), cy, badgeSizeMm);

        const homeNameRightX = homeBadgeCenterX - badgeSizeMm / 2 - 1.6;
        const homeMaxW = mm(homeNameRightX - colMatchX - 1);
        const homeName = homeTeam?.name || m.homeTeamId;
        const isFocusHome = focusTeam?.id === m.homeTeamId;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = isFocusHome ? darkBrandHex : '#0f172a';
        ctx.font = `${isFocusHome ? '800' : '700'} ${mm(2.45)}px ${FONT_SANS}`;
        ctx.fillText(truncateText(ctx, homeName, homeMaxW), mm(homeNameRightX), cy + 0.5);

        // Away side (left-aligned from VS, badge near VS)
        const awayBadgeCenterX = centerMatchX + vsPillW / 2 + 3.8;
        drawTeamMiniBadge(awayTeam, mm(awayBadgeCenterX), cy, badgeSizeMm);

        const awayNameLeftX = awayBadgeCenterX + badgeSizeMm / 2 + 1.6;
        const awayMaxW = mm(colMatchX + colMatchW - awayNameLeftX - 1);
        const awayName = awayTeam?.name || m.awayTeamId;
        const isFocusAway = focusTeam?.id === m.awayTeamId;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = isFocusAway ? darkBrandHex : '#0f172a';
        ctx.font = `${isFocusAway ? '800' : '700'} ${mm(2.45)}px ${FONT_SANS}`;
        ctx.fillText(truncateText(ctx, awayName, awayMaxW), mm(awayNameLeftX), cy + 0.5);

        // 5. VENUE
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#475569';
        ctx.font = `500 ${mm(2.15)}px ${FONT_SANS}`;
        ctx.fillText(truncateText(ctx, m.venue || settings.venue || '-', mm(colVenueW - 3)), mm(colVenueX + 2), cy + 0.4);

        // 6. STATUS / SKOR
        const stCenterX = mm(colStatusX + colStatusW / 2);
        if (m.status === 'finished' || m.status === 'live') {
          const isLive = m.status === 'live';
          const pillW = mm(19);
          const pillH = mm(6.8);
          const pillX = stCenterX - pillW / 2;
          const pillY = cy - pillH / 2;
          drawRoundedRectPath(ctx, pillX, pillY, pillW, pillH, mm(1.4));
          ctx.fillStyle = isLive ? '#fef2f2' : '#ecfdf5';
          ctx.fill();
          ctx.strokeStyle = isLive ? '#fca5a5' : '#a7f3d0';
          ctx.lineWidth = 1.1;
          ctx.stroke();

          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          ctx.fillStyle = isLive ? '#b91c1c' : '#047857';
          ctx.font = `800 ${mm(1.55)}px ${FONT_SANS}`;
          ctx.fillText(isLive ? 'LIVE' : 'SELESAI', stCenterX, pillY + mm(0.9));

          ctx.fillStyle = '#0f172a';
          ctx.font = `800 ${mm(2.65)}px ${FONT_MONO}`;
          ctx.fillText(`${m.homeScore} : ${m.awayScore}`, stCenterX, pillY + mm(3.0));
        } else {
          const pillW = mm(19);
          const pillH = mm(5.6);
          const pillX = stCenterX - pillW / 2;
          const pillY = cy - pillH / 2;
          drawRoundedRectPath(ctx, pillX, pillY, pillW, pillH, mm(1.3));
          ctx.fillStyle = '#f1f5f9';
          ctx.fill();
          ctx.strokeStyle = '#cbd5e1';
          ctx.lineWidth = 1;
          ctx.stroke();

          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = '#475569';
          ctx.font = `700 ${mm(1.9)}px ${FONT_SANS}`;
          ctx.fillText('TERJADWAL', stCenterX, cy + 0.3);
        }

        ctx.restore();
        yMm += MATCH_ROW_H_MM;
      }

      const nextBlock = plan.blocks[bIdx + 1];
      if (block.type === 'match' && nextBlock?.type === 'day_header') {
        yMm += DAY_GAP_MM;
      }
    }

    drawPageFooter(plan.pageNumber);

    if (pIdx > 0) {
      pdf.addPage('a4', 'portrait');
    }
    const pageDataUrl = canvas.toDataURL('image/png');
    pdf.addImage(pageDataUrl, 'PNG', 0, 0, A4_WIDTH_MM, A4_HEIGHT_MM, undefined, 'FAST');
  }

  const safeBase = (headerTitle || 'Jadwal-Turnamen')
    .replace(/[^a-zA-Z0-9-_]+/g, '-')
    .replace(/^-|-$/g, '');
  const safeTeam = focusTeam
    ? `-${focusTeam.shortName.replace(/[^a-zA-Z0-9-_]+/g, '-')}`
    : '';
  pdf.save(fileName || `Jadwal-${safeBase}${safeTeam}-A4.pdf`);
}
