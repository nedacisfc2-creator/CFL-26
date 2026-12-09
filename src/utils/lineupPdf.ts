import { jsPDF } from 'jspdf';
import type { JerseyConfig, Match, Player, PublicTournamentState, Team } from '../types';
import { computeMatchEndTime } from './tournament';

export interface ExportLineupPdfOptions {
  state: PublicTournamentState;
  match: Match;
  fileName?: string;
}

const A4_WIDTH_MM = 210;
const A4_HEIGHT_MM = 297;
const PX_PER_MM = 8; // 1680 x 2376 px (~203 DPI)

const MARGIN_X_MM = 10;
const CONTENT_W_MM = A4_WIDTH_MM - MARGIN_X_MM * 2; // 190mm
const PAGE_TOP_MM = 9;

const FONT_SANS = '"Inter", "Segoe UI", system-ui, -apple-system, sans-serif';
const FONT_MONO = '"JetBrains Mono", "SFMono-Regular", ui-monospace, Menlo, monospace';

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
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let clipped = text;
  while (clipped.length > 1 && ctx.measureText(`${clipped}…`).width > maxWidth) {
    clipped = clipped.slice(0, -1);
  }
  return `${clipped}…`;
}

function drawJerseySwatch(
  ctx: CanvasRenderingContext2D,
  jersey: JerseyConfig,
  cx: number,
  cy: number,
  sizeMm: number
) {
  const s = mm(sizeMm);
  const x = cx - s / 2;
  const y = cy - s / 2;
  const primary = normalizeHex(jersey.primaryColor, '#059669');
  const secondary = normalizeHex(jersey.secondaryColor, '#0f172a');
  const accent = normalizeHex(jersey.accentColor, '#ffffff');

  ctx.save();
  // Jersey silhouette polygon
  ctx.beginPath();
  ctx.moveTo(x + s * 0.25, y + s * 0.12);
  ctx.lineTo(x + s * 0.38, y + s * 0.12);
  ctx.quadraticCurveTo(x + s * 0.5, y + s * 0.22, x + s * 0.62, y + s * 0.12);
  ctx.lineTo(x + s * 0.75, y + s * 0.12);
  ctx.lineTo(x + s * 0.96, y + s * 0.32);
  ctx.lineTo(x + s * 0.84, y + s * 0.48);
  ctx.lineTo(x + s * 0.74, y + s * 0.41);
  ctx.lineTo(x + s * 0.74, y + s * 0.9);
  ctx.lineTo(x + s * 0.26, y + s * 0.9);
  ctx.lineTo(x + s * 0.26, y + s * 0.41);
  ctx.lineTo(x + s * 0.16, y + s * 0.48);
  ctx.lineTo(x + s * 0.04, y + s * 0.32);
  ctx.closePath();

  ctx.save();
  ctx.clip();
  ctx.fillStyle = primary;
  ctx.fillRect(x, y, s, s);

  if (jersey.template === 'stripes') {
    ctx.fillStyle = secondary;
    ctx.fillRect(x + s * 0.36, y, s * 0.1, s);
    ctx.fillRect(x + s * 0.54, y, s * 0.1, s);
  } else if (jersey.template === 'hoops') {
    ctx.fillStyle = secondary;
    ctx.fillRect(x, y + s * 0.42, s, s * 0.14);
    ctx.fillRect(x, y + s * 0.66, s, s * 0.14);
  } else if (jersey.template === 'sash') {
    ctx.fillStyle = secondary;
    ctx.beginPath();
    ctx.moveTo(x + s * 0.2, y);
    ctx.lineTo(x + s * 0.4, y);
    ctx.lineTo(x + s * 0.85, y + s);
    ctx.lineTo(x + s * 0.65, y + s);
    ctx.closePath();
    ctx.fill();
  } else if (jersey.template === 'chevron') {
    ctx.fillStyle = secondary;
    ctx.beginPath();
    ctx.moveTo(x + s * 0.2, y + s * 0.36);
    ctx.lineTo(x + s * 0.5, y + s * 0.54);
    ctx.lineTo(x + s * 0.8, y + s * 0.36);
    ctx.lineTo(x + s * 0.8, y + s * 0.5);
    ctx.lineTo(x + s * 0.5, y + s * 0.68);
    ctx.lineTo(x + s * 0.2, y + s * 0.5);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  ctx.strokeStyle = accent === '#ffffff' ? '#94a3b8' : accent;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();
}

export async function downloadMatchLineupA4Pdf(options: ExportLineupPdfOptions): Promise<void> {
  const { state, match, fileName } = options;
  const settings = state.settings;
  const branding = settings.branding;

  const teamMap = new Map<string, Team>(state.teams.map((t) => [t.id, t]));
  const playerMap = new Map<string, Player>(state.players.map((p) => [p.id, p]));

  const homeTeam = teamMap.get(match.homeTeamId);
  const awayTeam = teamMap.get(match.awayTeamId);
  if (!homeTeam || !awayTeam) {
    throw new Error('Data tim pada pertandingan ini belum lengkap.');
  }

  const accentHex = normalizeHex(branding?.headerAccentColor, '#047857');
  const darkBrandHex = mixHex(accentHex, '#0f172a', 0.65);

  const appName = branding?.appName?.trim() || settings.name || 'Ciamis Futsal League';
  const headerTitle = branding?.headerTitle?.trim() || settings.name || 'Ciamis Futsal League';
  const organizerName = branding?.organizerName?.trim() || appName;
  const headerShowLogo = branding?.headerShowLogo ?? true;
  const headerLogoSrc = headerShowLogo ? branding?.headerLogoUrl || branding?.footerLogoUrl || '' : '';

  const halfMins = settings.halfDurationMinutes ?? 20;
  const htMins = settings.halftimeMinutes ?? 5;
  const endTime = match.endTime || computeMatchEndTime(match.time, halfMins, htMins);

  const [headerLogoImg, homeLogoImg, awayLogoImg] = await Promise.all([
    loadSafeImage(headerLogoSrc),
    loadSafeImage(homeTeam.logoUrl),
    loadSafeImage(awayTeam.logoUrl),
  ]);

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

  // White A4 background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // 1. Official Header Banner
  const hx = mm(MARGIN_X_MM);
  const hy = mm(PAGE_TOP_MM);
  const hw = mm(CONTENT_W_MM);
  const hh = mm(29);

  ctx.save();
  drawRoundedRectPath(ctx, hx, hy, hw, hh, mm(3.2));
  ctx.clip();

  const grad = ctx.createLinearGradient(hx, hy, hx + hw, hy + hh);
  grad.addColorStop(0, '#0f172a');
  grad.addColorStop(0.55, darkBrandHex);
  grad.addColorStop(1, accentHex);
  ctx.fillStyle = grad;
  ctx.fillRect(hx, hy, hw, hh);

  // Subtle court circle motif
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(hx + hw - mm(18), hy + hh / 2, mm(20), 0, Math.PI * 2);
  ctx.stroke();

  // Top strip
  ctx.fillStyle = mixHex(accentHex, '#ffffff', 0.35);
  ctx.fillRect(hx, hy, hw, mm(1.2));

  // Header Logo
  const logoSize = mm(18);
  const logoX = hx + mm(4.5);
  const logoY = hy + (hh - logoSize) / 2 + mm(0.3);
  drawRoundedRectPath(ctx, logoX, logoY, logoSize, logoSize, mm(2.8));
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  if (headerLogoImg) {
    drawImageContain(ctx, headerLogoImg, logoX + mm(1.2), logoY + mm(1.2), logoSize - mm(2.4), logoSize - mm(2.4));
  } else {
    drawRoundedRectPath(ctx, logoX + mm(1), logoY + mm(1), logoSize - mm(2), logoSize - mm(2), mm(2));
    ctx.fillStyle = accentHex;
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 ${mm(4.2)}px ${FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      headerTitle
        .split(/\s+/)
        .slice(0, 2)
        .map((w) => w[0]?.toUpperCase() || '')
        .join('') || 'FL',
      logoX + logoSize / 2,
      logoY + logoSize / 2 + 1
    );
  }

  // Right Official Match ID Box
  const idBoxW = mm(44);
  const idBoxX = hx + hw - idBoxW - mm(4.5);
  const idBoxY = hy + mm(4.5);
  const idBoxH = hh - mm(8.5);
  drawRoundedRectPath(ctx, idBoxX, idBoxY, idBoxW, idBoxH, mm(2.2));
  ctx.fillStyle = 'rgba(255,255,255,0.13)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.26)';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.font = `700 ${mm(2.0)}px ${FONT_SANS}`;
  ctx.fillText('LINEUP SHEET · A4', idBoxX + idBoxW / 2, idBoxY + mm(2.6));
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 ${mm(2.8)}px ${FONT_MONO}`;
  ctx.fillText(truncateText(ctx, `ID: ${match.id.toUpperCase()}`, idBoxW - mm(4)), idBoxX + idBoxW / 2, idBoxY + mm(6.2));
  ctx.fillStyle = mixHex(accentHex, '#ffffff', 0.72);
  ctx.font = `700 ${mm(2.2)}px ${FONT_SANS}`;
  ctx.fillText(truncateText(ctx, match.roundLabel || 'RESMI', idBoxW - mm(4)), idBoxX + idBoxW / 2, idBoxY + mm(10.8));
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.font = `600 ${mm(2.0)}px ${FONT_MONO}`;
  ctx.fillText(`${match.date} · ${match.time}`, idBoxX + idBoxW / 2, idBoxY + mm(14.6));

  // Center Title
  const textX = logoX + logoSize + mm(4.2);
  const textMaxW = idBoxX - textX - mm(4);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = mixHex(accentHex, '#ffffff', 0.72);
  ctx.font = `700 ${mm(2.2)}px ${FONT_SANS}`;
  ctx.fillText(truncateText(ctx, `${organizerName.toUpperCase()} · DOKUMEN WASIT & PENGAWAS`, textMaxW), textX, hy + mm(4.8));

  ctx.fillStyle = '#ffffff';
  ctx.font = `800 ${mm(4.8)}px ${FONT_SANS}`;
  ctx.fillText('DAFTAR SUSUNAN PEMAIN (DSP)', textX, hy + mm(9.0));

  ctx.fillStyle = 'rgba(241,245,249,0.9)';
  ctx.font = `600 ${mm(2.55)}px ${FONT_SANS}`;
  ctx.fillText(truncateText(ctx, `${headerTitle} · Musim ${settings.season || '2026'}`, textMaxW), textX, hy + mm(16.4));

  ctx.fillStyle = 'rgba(226,232,240,0.82)';
  ctx.font = `500 ${mm(2.15)}px ${FONT_SANS}`;
  ctx.fillText(
    truncateText(ctx, `${match.venue || settings.venue} · Durasi 2×${halfMins} mnt (Istirahat ${htMins} mnt)`, textMaxW),
    textX,
    hy + mm(21.0)
  );
  ctx.restore();

  // 2. Match Banner Strip
  const stripY = hy + hh + mm(3);
  const stripH = mm(11);
  const stripCards = [
    { label: 'PERTANDINGAN', value: `${homeTeam.shortName} vs ${awayTeam.shortName}` },
    { label: 'JADWAL KICK-OFF', value: `${match.date} · ${match.time}–${endTime} WIB` },
    { label: 'VENUE / LAPANGAN', value: match.venue || settings.venue || 'Arena Futsal' },
  ];
  const sGap = mm(2.5);
  const sCardW = (hw - sGap * 2) / 3;
  stripCards.forEach((c, idx) => {
    const cx = hx + idx * (sCardW + sGap);
    ctx.save();
    drawRoundedRectPath(ctx, cx, stripY, sCardW, stripH, mm(1.8));
    ctx.fillStyle = '#f8fafc';
    ctx.fill();
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.clip();
    ctx.fillStyle = accentHex;
    ctx.fillRect(cx, stripY, mm(1.1), stripH);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#64748b';
    ctx.font = `700 ${mm(1.85)}px ${FONT_SANS}`;
    ctx.fillText(c.label, cx + mm(2.8), stripY + mm(2.1));
    ctx.fillStyle = '#0f172a';
    ctx.font = `700 ${mm(2.4)}px ${FONT_SANS}`;
    ctx.fillText(truncateText(ctx, c.value, sCardW - mm(4.2)), cx + mm(2.8), stripY + mm(5.6));
    ctx.restore();
  });

  // 3. Two-Column Lineup Cards (Home & Away)
  const cardsY = stripY + stripH + mm(3.5);
  const sigTopY = mm(252);
  const cardsH = sigTopY - cardsY - mm(4);
  const colGap = mm(4);
  const colW = (hw - colGap) / 2;

  const sides: Array<{
    side: 'home' | 'away';
    team: Team;
    logoImg: HTMLImageElement | null;
    lineup: Match['homeLineup'];
    jerseyChoice: 'home' | 'away';
  }> = [
    {
      side: 'home',
      team: homeTeam,
      logoImg: homeLogoImg,
      lineup: match.homeLineup,
      jerseyChoice: match.homeJerseyChoice,
    },
    {
      side: 'away',
      team: awayTeam,
      logoImg: awayLogoImg,
      lineup: match.awayLineup,
      jerseyChoice: match.awayJerseyChoice,
    },
  ];

  sides.forEach((entry, sIdx) => {
    const cx = hx + sIdx * (colW + colGap);
    const cy = cardsY;
    const { team, lineup, jerseyChoice, side, logoImg } = entry;
    const starters = lineup.starters.map((id) => playerMap.get(id)).filter((p): p is Player => Boolean(p));
    const subs = lineup.subs.map((id) => playerMap.get(id)).filter((p): p is Player => Boolean(p));

    ctx.save();
    drawRoundedRectPath(ctx, cx, cy, colW, cardsH, mm(2.6));
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Card Top Header Strip
    ctx.save();
    ctx.clip();
    ctx.fillStyle = side === 'home' ? mixHex(accentHex, '#ffffff', 0.91) : '#f1f5f9';
    ctx.fillRect(cx, cy, colW, mm(25));
    ctx.fillStyle = side === 'home' ? accentHex : '#334155';
    ctx.fillRect(cx, cy, colW, mm(1.4));
    ctx.restore();

    // Team Logo + Info + Jersey Swatch
    const tLogoSize = mm(12);
    const tLogoX = cx + mm(3.5);
    const tLogoY = cy + mm(4.5);
    ctx.save();
    drawRoundedRectPath(ctx, tLogoX, tLogoY, tLogoSize, tLogoSize, mm(2));
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    if (logoImg) {
      ctx.clip();
      drawImageContain(ctx, logoImg, tLogoX + mm(1), tLogoY + mm(1), tLogoSize - mm(2), tLogoSize - mm(2));
    } else {
      ctx.fillStyle = normalizeHex(team.jerseys.home.primaryColor, accentHex);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = `800 ${mm(3)}px ${FONT_SANS}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(team.shortName.slice(0, 3).toUpperCase(), tLogoX + tLogoSize / 2, tLogoY + tLogoSize / 2 + 0.5);
    }
    ctx.restore();

    // Jersey Swatch on Right
    const jCenterX = cx + colW - mm(9.5);
    drawJerseySwatch(ctx, team.jerseys[jerseyChoice], jCenterX, cy + mm(10.2), 9);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#475569';
    ctx.font = `700 ${mm(1.75)}px ${FONT_SANS}`;
    ctx.fillText(`JERSEY ${jerseyChoice.toUpperCase()}`, jCenterX, cy + mm(15.5));

    // Team Header Texts
    const tInfoX = tLogoX + tLogoSize + mm(3);
    const tInfoMaxW = jCenterX - mm(6.5) - tInfoX;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = side === 'home' ? darkBrandHex : '#475569';
    ctx.font = `800 ${mm(1.9)}px ${FONT_SANS}`;
    ctx.fillText(side === 'home' ? 'TIM TUAN RUMAH (HOME)' : 'TIM TAMU (AWAY)', tInfoX, cy + mm(3.8));

    ctx.fillStyle = '#0f172a';
    ctx.font = `800 ${mm(3.2)}px ${FONT_SANS}`;
    ctx.fillText(truncateText(ctx, team.name, tInfoMaxW), tInfoX, cy + mm(7.2));

    ctx.fillStyle = '#475569';
    ctx.font = `600 ${mm(2.05)}px ${FONT_SANS}`;
    ctx.fillText(
      truncateText(ctx, `Pelatih: ${lineup.coachOfficial || team.coachName}`, tInfoMaxW),
      tInfoX,
      cy + mm(12.2)
    );
    ctx.fillStyle = '#64748b';
    ctx.font = `600 ${mm(1.95)}px ${FONT_SANS}`;
    ctx.fillText(
      truncateText(ctx, `${team.group} · Formasi ${team.formation}`, tInfoMaxW),
      tInfoX,
      cy + mm(15.8)
    );

    // Divider below Team Header
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(cx, cy + mm(25));
    ctx.lineTo(cx + colW, cy + mm(25));
    ctx.stroke();

    // STARTERS SECTION
    let curY = cy + mm(28);
    const innerX = cx + mm(3.5);
    const innerW = colW - mm(7);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#0f172a';
    ctx.font = `800 ${mm(2.25)}px ${FONT_SANS}`;
    ctx.fillText(`5 PEMAIN UTAMA (STARTERS) · ${starters.length}/5`, innerX, curY);
    curY += mm(4.8);

    // Table Header
    const thH = mm(6.2);
    drawRoundedRectPath(ctx, innerX, curY, innerW, thH, mm(1.1));
    ctx.fillStyle = '#1e293b';
    ctx.fill();

    ctx.fillStyle = '#f8fafc';
    ctx.font = `700 ${mm(1.85)}px ${FONT_SANS}`;
    ctx.textBaseline = 'middle';
    const thMidY = curY + thH / 2 + 0.3;
    const cNoX = innerX + mm(2);
    const cNameX = innerX + mm(11);
    const cPosX = innerX + innerW - mm(34);
    const cNisnX = innerX + innerW - mm(2);

    ctx.textAlign = 'left';
    ctx.fillText('NO', cNoX, thMidY);
    ctx.fillText('NAMA PEMAIN', cNameX, thMidY);
    ctx.fillText('POS', cPosX, thMidY);
    ctx.textAlign = 'right';
    ctx.fillText('NISN', cNisnX, thMidY);
    curY += thH;

    const starterRowH = mm(8.2);
    if (starters.length === 0) {
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(innerX, curY, innerW, starterRowH * 2);
      ctx.strokeStyle = '#e2e8f0';
      ctx.strokeRect(innerX, curY, innerW, starterRowH * 2);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#94a3b8';
      ctx.font = `600 ${mm(2.15)}px ${FONT_SANS}`;
      ctx.fillText('Belum ada susunan starters yang disubmit tim', innerX + innerW / 2, curY + starterRowH);
      curY += starterRowH * 2 + mm(4);
    } else {
      for (let i = 0; i < 5; i++) {
        const p = starters[i];
        const rowY = curY + i * starterRowH;
        const rowMidY = rowY + starterRowH / 2 + 0.3;
        ctx.fillStyle = i % 2 === 1 ? '#f8fafc' : '#ffffff';
        ctx.fillRect(innerX, rowY, innerW, starterRowH);
        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(innerX, rowY + starterRowH);
        ctx.lineTo(innerX + innerW, rowY + starterRowH);
        ctx.stroke();

        if (p) {
          const isCap = lineup.captainId === p.id;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = darkBrandHex;
          ctx.font = `800 ${mm(2.25)}px ${FONT_MONO}`;
          ctx.fillText(`#${p.jerseyNumber}`, cNoX, rowMidY);

          const nameMaxW = cPosX - cNameX - mm(2);
          ctx.fillStyle = '#0f172a';
          ctx.font = `700 ${mm(2.2)}px ${FONT_SANS}`;
          ctx.fillText(truncateText(ctx, `${p.fullName}${isCap ? ' (C)' : ''}`, nameMaxW), cNameX, rowMidY);

          ctx.fillStyle = '#475569';
          ctx.font = `600 ${mm(2.0)}px ${FONT_SANS}`;
          ctx.fillText(p.position, cPosX, rowMidY);

          ctx.textAlign = 'right';
          ctx.fillStyle = '#64748b';
          ctx.font = `600 ${mm(1.95)}px ${FONT_MONO}`;
          ctx.fillText(p.nisn || '-', cNisnX, rowMidY);
        } else {
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = '#cbd5e1';
          ctx.font = `500 ${mm(2.0)}px ${FONT_SANS}`;
          ctx.fillText('-', cNoX, rowMidY);
        }
      }
      curY += 5 * starterRowH + mm(5);
    }

    // SUBSTITUTES SECTION
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#0f172a';
    ctx.font = `800 ${mm(2.25)}px ${FONT_SANS}`;
    ctx.fillText(`PEMAIN CADANGAN (SUBSTITUTES) · ${subs.length}`, innerX, curY);
    curY += mm(4.8);

    const availSubH = cy + cardsH - mm(4) - curY;
    const subRowH = subs.length > 9 ? Math.max(mm(5.4), availSubH / subs.length) : mm(7.2);

    if (subs.length === 0) {
      drawRoundedRectPath(ctx, innerX, curY, innerW, mm(10), mm(1.4));
      ctx.fillStyle = '#f8fafc';
      ctx.fill();
      ctx.strokeStyle = '#e2e8f0';
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#94a3b8';
      ctx.font = `500 ${mm(2.1)}px ${FONT_SANS}`;
      ctx.fillText('Tidak ada pemain cadangan tercatat', innerX + innerW / 2, curY + mm(5));
    } else {
      const subFontSize = subs.length > 10 ? 1.95 : 2.15;
      subs.forEach((p, idx) => {
        const sy = curY + idx * subRowH;
        if (sy + subRowH > cy + cardsH - mm(2)) return;
        const sMidY = sy + subRowH / 2 + 0.3;

        ctx.fillStyle = idx % 2 === 0 ? '#f8fafc' : '#ffffff';
        ctx.fillRect(innerX, sy, innerW, subRowH);
        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.moveTo(innerX, sy + subRowH);
        ctx.lineTo(innerX + innerW, sy + subRowH);
        ctx.stroke();

        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#334155';
        ctx.font = `800 ${mm(subFontSize)}px ${FONT_MONO}`;
        ctx.fillText(`#${p.jerseyNumber}`, cNoX, sMidY);

        ctx.fillStyle = '#0f172a';
        ctx.font = `600 ${mm(subFontSize)}px ${FONT_SANS}`;
        ctx.fillText(truncateText(ctx, `${p.fullName} (${p.position})`, cNisnX - cNameX - mm(18)), cNameX, sMidY);

        ctx.textAlign = 'right';
        ctx.fillStyle = '#64748b';
        ctx.font = `500 ${mm(1.85)}px ${FONT_MONO}`;
        ctx.fillText(p.nisn || '-', cNisnX, sMidY);
      });
    }

    ctx.restore();
  });

  // 4. Official Signatures Block
  const sigBoxW = (hw - mm(8)) / 3;
  const sigCols = [
    { title: 'Ofisial Tim Tuan Rumah', sub: homeTeam.shortName },
    { title: 'Pengawas Pertandingan', sub: organizerName },
    { title: 'Ofisial Tim Tamu', sub: awayTeam.shortName },
  ];
  sigCols.forEach((sig, idx) => {
    const sx = hx + idx * (sigBoxW + mm(4));
    ctx.save();
    drawRoundedRectPath(ctx, sx, sigTopY, sigBoxW, mm(25), mm(2));
    ctx.fillStyle = '#f8fafc';
    ctx.fill();
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#0f172a';
    ctx.font = `700 ${mm(2.15)}px ${FONT_SANS}`;
    ctx.fillText(sig.title, sx + sigBoxW / 2, sigTopY + mm(2.6));

    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(sx + mm(6), sigTopY + mm(18.5));
    ctx.lineTo(sx + sigBoxW - mm(6), sigTopY + mm(18.5));
    ctx.stroke();

    ctx.fillStyle = '#64748b';
    ctx.font = `600 ${mm(1.85)}px ${FONT_SANS}`;
    ctx.fillText(truncateText(ctx, sig.sub, sigBoxW - mm(8)), sx + sigBoxW / 2, sigTopY + mm(20.0));
    ctx.restore();
  });

  // 5. Official Footer
  const footerLineY = mm(A4_HEIGHT_MM - MARGIN_X_MM - 8.5);
  ctx.save();
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(hx, footerLineY);
  ctx.lineTo(hx + hw, footerLineY);
  ctx.stroke();

  const footerTitle = branding?.footerTitle?.trim() || `${settings.name} · ${settings.venue}`;
  const footerCopy = branding?.footerCopyright?.trim() || organizerName;
  const printedAt = new Date().toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#334155';
  ctx.font = `700 ${mm(2.1)}px ${FONT_SANS}`;
  ctx.fillText(truncateText(ctx, footerTitle, hw * 0.65), hx, footerLineY + mm(1.8));
  ctx.fillStyle = '#64748b';
  ctx.font = `500 ${mm(1.85)}px ${FONT_SANS}`;
  ctx.fillText(truncateText(ctx, footerCopy, hw * 0.65), hx, footerLineY + mm(5.0));

  ctx.textAlign = 'right';
  ctx.fillStyle = '#475569';
  ctx.font = `700 ${mm(2.05)}px ${FONT_MONO}`;
  ctx.fillText('DSP RESMI · FORMAT A4', hx + hw, footerLineY + mm(1.8));
  ctx.fillStyle = '#94a3b8';
  ctx.font = `500 ${mm(1.8)}px ${FONT_SANS}`;
  ctx.fillText(`Dicetak: ${printedAt} WIB`, hx + hw, footerLineY + mm(5.0));
  ctx.restore();

  const pageDataUrl = canvas.toDataURL('image/png');
  pdf.addImage(pageDataUrl, 'PNG', 0, 0, A4_WIDTH_MM, A4_HEIGHT_MM, undefined, 'FAST');

  const safeHome = homeTeam.shortName.replace(/[^a-zA-Z0-9-_]+/g, '-');
  const safeAway = awayTeam.shortName.replace(/[^a-zA-Z0-9-_]+/g, '-');
  pdf.save(fileName || `DSP-${safeHome}-vs-${safeAway}-A4.pdf`);
}
