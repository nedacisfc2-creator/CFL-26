import { jsPDF } from 'jspdf';
import type { MatchAIAnalysis, TournamentSettings } from '../types';

export interface ExportTacticalAnalysisPdfOptions {
  analysis: MatchAIAnalysis;
  settings: TournamentSettings;
  matchLabel: string;
  focusTeamName: string;
  tacticalPrompt?: string;
  fileName?: string;
}

const A4_WIDTH_MM = 210;
const A4_HEIGHT_MM = 297;
const PX_PER_MM = 8; // 1680 x 2376 px (~203 DPI)

const MARGIN_X_MM = 12;
const CONTENT_W_MM = A4_WIDTH_MM - MARGIN_X_MM * 2; // 186mm
const PAGE_TOP_MM = 10;
const FOOTER_H_MM = 12;
const PAGE_MAX_Y_MM = A4_HEIGHT_MM - MARGIN_X_MM - FOOTER_H_MM; // 273mm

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

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  font: string
): string[] {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  ctx.font = font;
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      if (ctx.measureText(word).width <= maxWidth) {
        current = word;
      } else {
        // Hard break long token
        let part = '';
        for (const ch of word) {
          if (ctx.measureText(part + ch).width <= maxWidth) {
            part += ch;
          } else {
            if (part) lines.push(part);
            part = ch;
          }
        }
        current = part;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

export async function downloadTacticalAnalysisA4Pdf(
  options: ExportTacticalAnalysisPdfOptions
): Promise<void> {
  const { analysis, settings, matchLabel, focusTeamName, tacticalPrompt, fileName } = options;
  const branding = settings.branding;

  const accentHex = normalizeHex(branding?.headerAccentColor, '#4f46e5');
  const darkBrandHex = mixHex(accentHex, '#0f172a', 0.68);
  const appName = branding?.appName?.trim() || settings.name || 'Ciamis Futsal League';
  const headerTitle = branding?.headerTitle?.trim() || settings.name || 'Ciamis Futsal League';
  const organizerName = branding?.organizerName?.trim() || appName;
  const headerShowLogo = branding?.headerShowLogo ?? true;
  const headerLogoSrc = headerShowLogo ? branding?.headerLogoUrl || branding?.footerLogoUrl || '' : '';
  const headerLogoImg = await loadSafeImage(headerLogoSrc);

  const canvas = document.createElement('canvas');
  canvas.width = mm(A4_WIDTH_MM);
  canvas.height = mm(A4_HEIGHT_MM);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas PDF tidak didukung pada browser ini.');
  }

  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const printedAtLabel = new Date().toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  const analyzedAtLabel = analysis.analyzedAt
    ? new Date(analysis.analyzedAt).toLocaleString('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : printedAtLabel;

  const pageImages: string[] = [];
  let yMm = PAGE_TOP_MM;

  const initPage = (isFirst: boolean) => {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (isFirst) {
      yMm = drawPage1Header();
    } else {
      yMm = drawContinuationHeader();
    }
  };

  const drawPage1Header = (): number => {
    const hx = mm(MARGIN_X_MM);
    const hy = mm(PAGE_TOP_MM);
    const hw = mm(CONTENT_W_MM);
    const headerH = mm(32);

    ctx.save();
    drawRoundedRectPath(ctx, hx, hy, hw, headerH, mm(3.5));
    ctx.clip();

    const grad = ctx.createLinearGradient(hx, hy, hx + hw, hy + headerH);
    grad.addColorStop(0, '#0f172a');
    grad.addColorStop(0.55, darkBrandHex);
    grad.addColorStop(1, accentHex);
    ctx.fillStyle = grad;
    ctx.fillRect(hx, hy, hw, headerH);

    // Subtle court motif
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(hx + hw - mm(18), hy + headerH / 2, mm(20), 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = mixHex(accentHex, '#ffffff', 0.35);
    ctx.fillRect(hx, hy, hw, mm(1.3));

    // Left Logo Badge
    const logoSize = mm(19);
    const logoX = hx + mm(4.5);
    const logoY = hy + (headerH - logoSize) / 2 + mm(0.4);
    drawRoundedRectPath(ctx, logoX, logoY, logoSize, logoSize, mm(2.8));
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    if (headerLogoImg) {
      drawImageContain(ctx, headerLogoImg, logoX + mm(1.4), logoY + mm(1.4), logoSize - mm(2.8), logoSize - mm(2.8));
    } else {
      drawRoundedRectPath(ctx, logoX + mm(1.2), logoY + mm(1.2), logoSize - mm(2.4), logoSize - mm(2.4), mm(2));
      ctx.fillStyle = accentHex;
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = `800 ${mm(4.2)}px ${FONT_SANS}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('AI', logoX + logoSize / 2, logoY + logoSize / 2 + 1);
    }

    // Right Box
    const rightBoxW = mm(42);
    const rightBoxX = hx + hw - rightBoxW - mm(4.5);
    const rightBoxY = hy + mm(4.8);
    const rightBoxH = headerH - mm(9.2);
    drawRoundedRectPath(ctx, rightBoxX, rightBoxY, rightBoxW, rightBoxH, mm(2.2));
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = 'rgba(255,255,255,0.78)';
    ctx.font = `700 ${mm(1.9)}px ${FONT_SANS}`;
    ctx.fillText('LAPORAN TAKTIK AI', rightBoxX + rightBoxW / 2, rightBoxY + mm(3.2));
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 ${mm(3.1)}px ${FONT_SANS}`;
    ctx.fillText('ANALISIS LAGA', rightBoxX + rightBoxW / 2, rightBoxY + mm(6.8));
    ctx.fillStyle = mixHex(accentHex, '#ffffff', 0.78);
    ctx.font = `600 ${mm(2.0)}px ${FONT_MONO}`;
    ctx.fillText(truncateText(ctx, analyzedAtLabel, rightBoxW - mm(4)), rightBoxX + rightBoxW / 2, rightBoxY + mm(13.2));

    // Center Title
    const textX = logoX + logoSize + mm(4.2);
    const textMaxW = rightBoxX - textX - mm(4);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = mixHex(accentHex, '#ffffff', 0.76);
    ctx.font = `700 ${mm(2.1)}px ${FONT_SANS}`;
    ctx.fillText(truncateText(ctx, `${organizerName.toUpperCase()}  ·  RINGKASAN TAKTIK & EVENT AI`, textMaxW), textX, hy + mm(4.8));

    ctx.fillStyle = '#ffffff';
    ctx.font = `800 ${mm(4.4)}px ${FONT_SANS}`;
    ctx.fillText(truncateText(ctx, headerTitle, textMaxW), textX, hy + mm(8.8));

    ctx.fillStyle = 'rgba(241, 245, 249, 0.9)';
    ctx.font = `600 ${mm(2.55)}px ${FONT_SANS}`;
    ctx.fillText(truncateText(ctx, matchLabel || 'Pertandingan Custom', textMaxW), textX, hy + mm(15.6));

    ctx.fillStyle = 'rgba(226, 232, 240, 0.85)';
    ctx.font = `500 ${mm(2.15)}px ${FONT_SANS}`;
    ctx.fillText(truncateText(ctx, `Sumber: ${analysis.sourceLabel || 'Analisis AI Laga'}`, textMaxW), textX, hy + mm(21.4));

    ctx.restore();

    // Info strip cards (3 cards)
    const stripY = hy + headerH + mm(3);
    const stripH = mm(12.2);
    const gap = mm(2.5);
    const cardW = (hw - gap * 2) / 3;
    const cards = [
      { label: 'TIM FOKUS EVALUASI', value: focusTeamName || 'Umum' },
      { label: 'FOKUS UTAMA AI', value: analysis.recommendedFocus || 'Evaluasi Taktik Futsal' },
      { label: 'VENUE / MUSIM', value: `${settings.venue || 'Arena Futsal'} · ${settings.season || '2026'}` },
    ];

    cards.forEach((card, idx) => {
      const cx = hx + idx * (cardW + gap);
      ctx.save();
      drawRoundedRectPath(ctx, cx, stripY, cardW, stripH, mm(2));
      ctx.fillStyle = '#f8fafc';
      ctx.fill();
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.clip();
      ctx.fillStyle = accentHex;
      ctx.fillRect(cx, stripY, mm(1.2), stripH);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#64748b';
      ctx.font = `700 ${mm(1.85)}px ${FONT_SANS}`;
      ctx.fillText(card.label, cx + mm(3), stripY + mm(2.2));
      ctx.fillStyle = '#0f172a';
      ctx.font = `700 ${mm(2.4)}px ${FONT_SANS}`;
      ctx.fillText(truncateText(ctx, card.value, cardW - mm(4.5)), cx + mm(3), stripY + mm(5.9));
      ctx.restore();
    });

    return PAGE_TOP_MM + 32 + 3 + 12.2 + 5;
  };

  const drawContinuationHeader = (): number => {
    const hx = mm(MARGIN_X_MM);
    const hy = mm(PAGE_TOP_MM);
    const hw = mm(CONTENT_W_MM);
    const ch = mm(14.5);

    ctx.save();
    drawRoundedRectPath(ctx, hx, hy, hw, ch, mm(2.4));
    ctx.clip();

    const grad = ctx.createLinearGradient(hx, hy, hx + hw, hy + ch);
    grad.addColorStop(0, '#0f172a');
    grad.addColorStop(1, accentHex);
    ctx.fillStyle = grad;
    ctx.fillRect(hx, hy, hw, ch);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 ${mm(3.0)}px ${FONT_SANS}`;
    ctx.fillText(
      truncateText(ctx, `${headerTitle} — Laporan Taktik AI (${matchLabel})`, hw - mm(34)),
      hx + mm(4),
      hy + ch / 2 + 0.5
    );

    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.font = `700 ${mm(2.2)}px ${FONT_MONO}`;
    ctx.fillText('LANJUTAN', hx + hw - mm(4), hy + ch / 2 + 0.5);
    ctx.restore();

    return PAGE_TOP_MM + 14.5 + 5;
  };

  const finalizeCurrentPage = () => {
    pageImages.push(canvas.toDataURL('image/png'));
  };

  const ensureSpace = (neededMm: number) => {
    if (yMm + neededMm > PAGE_MAX_Y_MM) {
      finalizeCurrentPage();
      initPage(false);
    }
  };

  const drawSectionHeading = (title: string, badge?: string) => {
    ensureSpace(12);
    const sx = mm(MARGIN_X_MM);
    const sy = mm(yMm);
    const sw = mm(CONTENT_W_MM);
    const sh = mm(7.2);

    ctx.save();
    drawRoundedRectPath(ctx, sx, sy, sw, sh, mm(1.5));
    ctx.fillStyle = mixHex(accentHex, '#ffffff', 0.91);
    ctx.fill();
    ctx.strokeStyle = mixHex(accentHex, '#ffffff', 0.65);
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.clip();
    ctx.fillStyle = accentHex;
    ctx.fillRect(sx, sy, mm(1.4), sh);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = darkBrandHex;
    ctx.font = `800 ${mm(2.6)}px ${FONT_SANS}`;
    ctx.fillText(title, sx + mm(3.6), sy + sh / 2 + 0.4);

    if (badge) {
      ctx.textAlign = 'right';
      ctx.fillStyle = accentHex;
      ctx.font = `700 ${mm(2.1)}px ${FONT_MONO}`;
      ctx.fillText(badge, sx + sw - mm(3), sy + sh / 2 + 0.4);
    }
    ctx.restore();

    yMm += 9.2;
  };

  initPage(true);

  // 1. Ringkasan Taktik
  drawSectionHeading('RINGKASAN TAKTIK AI');
  const summaryFont = `400 ${mm(2.55)}px ${FONT_SANS}`;
  const summaryLines = wrapLines(ctx, analysis.summary || '-', mm(CONTENT_W_MM - 8), summaryFont);
  const promptFont = `500 ${mm(2.25)}px ${FONT_SANS}`;
  const promptLines = tacticalPrompt?.trim()
    ? wrapLines(ctx, `Fokus Pengamatan: ${tacticalPrompt.trim()}`, mm(CONTENT_W_MM - 8), promptFont)
    : [];

  const summaryBoxH =
    4.5 +
    Math.max(1, summaryLines.length) * 4.1 +
    (promptLines.length > 0 ? 3 + promptLines.length * 3.7 : 0) +
    3.5;
  ensureSpace(summaryBoxH + 3);

  ctx.save();
  drawRoundedRectPath(ctx, mm(MARGIN_X_MM), mm(yMm), mm(CONTENT_W_MM), mm(summaryBoxH), mm(2));
  ctx.fillStyle = '#f8fafc';
  ctx.fill();
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  let textY = yMm + 3.6;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#1e293b';
  ctx.font = summaryFont;
  for (const line of summaryLines) {
    ctx.fillText(line, mm(MARGIN_X_MM + 4), mm(textY));
    textY += 4.1;
  }
  if (promptLines.length > 0) {
    textY += 2.2;
    ctx.fillStyle = '#475569';
    ctx.font = promptFont;
    for (const line of promptLines) {
      ctx.fillText(line, mm(MARGIN_X_MM + 4), mm(textY));
      textY += 3.7;
    }
  }
  ctx.restore();
  yMm += summaryBoxH + 5;

  // 2. Temuan Taktik
  if (analysis.tacticalFindings?.length > 0) {
    drawSectionHeading('TEMUAN TAKTIK UTAMA', `${analysis.tacticalFindings.length} POIN`);
    const itemFont = `400 ${mm(2.45)}px ${FONT_SANS}`;
    for (let i = 0; i < analysis.tacticalFindings.length; i++) {
      const finding = analysis.tacticalFindings[i];
      const lines = wrapLines(ctx, finding, mm(CONTENT_W_MM - 12), itemFont);
      const itemH = Math.max(1, lines.length) * 3.9 + 3.4;
      ensureSpace(itemH + 1.8);

      ctx.save();
      drawRoundedRectPath(ctx, mm(MARGIN_X_MM), mm(yMm), mm(CONTENT_W_MM), mm(itemH), mm(1.6));
      ctx.fillStyle = i % 2 === 0 ? '#ffffff' : '#f8fafc';
      ctx.fill();
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = accentHex;
      ctx.font = `800 ${mm(2.35)}px ${FONT_MONO}`;
      ctx.fillText(`${String(i + 1).padStart(2, '0')}.`, mm(MARGIN_X_MM + 2.8), mm(yMm + 1.8));

      ctx.fillStyle = '#0f172a';
      ctx.font = itemFont;
      let ly = yMm + 1.8;
      for (const l of lines) {
        ctx.fillText(l, mm(MARGIN_X_MM + 9.5), mm(ly));
        ly += 3.9;
      }
      ctx.restore();
      yMm += itemH + 1.8;
    }
    yMm += 3.5;
  }

  // 3. Deteksi Event Kunci AI
  if (analysis.keyEventsDetected?.length > 0) {
    drawSectionHeading('DETEKSI EVENT KUNCI AI', `${analysis.keyEventsDetected.length} EVENT`);
    const detailFont = `400 ${mm(2.35)}px ${FONT_SANS}`;
    for (let i = 0; i < analysis.keyEventsDetected.length; i++) {
      const ev = analysis.keyEventsDetected[i];
      const detailLines = wrapLines(ctx, ev.detail || '-', mm(CONTENT_W_MM - 38), detailFont);
      const rowH = Math.max(8.5, 4.4 + detailLines.length * 3.7 + 2.4);
      ensureSpace(rowH + 1.8);

      ctx.save();
      drawRoundedRectPath(ctx, mm(MARGIN_X_MM), mm(yMm), mm(CONTENT_W_MM), mm(rowH), mm(1.6));
      ctx.fillStyle = i % 2 === 0 ? '#ffffff' : '#f8fafc';
      ctx.fill();
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Timestamp badge
      drawRoundedRectPath(ctx, mm(MARGIN_X_MM + 2.5), mm(yMm + 2.0), mm(24), mm(5.0), mm(1.2));
      ctx.fillStyle = mixHex(accentHex, '#ffffff', 0.88);
      ctx.fill();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = darkBrandHex;
      ctx.font = `700 ${mm(2.1)}px ${FONT_MONO}`;
      ctx.fillText(truncateText(ctx, ev.timestamp || '00:00', mm(22)), mm(MARGIN_X_MM + 14.5), mm(yMm + 4.5));

      // Event Type & Detail
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#0f172a';
      ctx.font = `700 ${mm(2.45)}px ${FONT_SANS}`;
      ctx.fillText(truncateText(ctx, ev.eventType || 'Event', mm(CONTENT_W_MM - 34)), mm(MARGIN_X_MM + 30), mm(yMm + 1.8));

      ctx.fillStyle = '#334155';
      ctx.font = detailFont;
      let dy = yMm + 5.6;
      for (const dl of detailLines) {
        ctx.fillText(dl, mm(MARGIN_X_MM + 30), mm(dy));
        dy += 3.7;
      }
      ctx.restore();
      yMm += rowH + 1.8;
    }
    yMm += 3.5;
  }

  // 4. Program Latihan Pelatih
  if (analysis.trainingProgram) {
    const tp = analysis.trainingProgram;
    drawSectionHeading(
      `PROGRAM LATIHAN: ${tp.sessionTitle}`,
      `${tp.totalDurationMinutes} MNT · ${tp.intensityLevel.toUpperCase()}`
    );

    const drillDescFont = `400 ${mm(2.3)}px ${FONT_SANS}`;
    for (const drill of tp.drills ?? []) {
      const descLines = wrapLines(ctx, drill.description || '-', mm(CONTENT_W_MM - 8), drillDescFont);
      const targetLines = wrapLines(ctx, `Target: ${drill.targetMetric || '-'}`, mm(CONTENT_W_MM - 8), `600 ${mm(2.2)}px ${FONT_SANS}`);
      const cardH = 8.5 + descLines.length * 3.6 + targetLines.length * 3.5 + 3.2;
      ensureSpace(cardH + 2.2);

      ctx.save();
      drawRoundedRectPath(ctx, mm(MARGIN_X_MM), mm(yMm), mm(CONTENT_W_MM), mm(cardH), mm(1.8));
      ctx.fillStyle = '#f8fafc';
      ctx.fill();
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1.1;
      ctx.stroke();

      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#0f172a';
      ctx.font = `700 ${mm(2.5)}px ${FONT_SANS}`;
      ctx.fillText(truncateText(ctx, drill.title, mm(CONTENT_W_MM - 36)), mm(MARGIN_X_MM + 3.5), mm(yMm + 2.2));

      ctx.textAlign = 'right';
      ctx.fillStyle = '#047857';
      ctx.font = `700 ${mm(2.25)}px ${FONT_MONO}`;
      ctx.fillText(`${drill.durationMinutes} mnt`, mm(MARGIN_X_MM + CONTENT_W_MM - 3.5), mm(yMm + 2.3));

      ctx.textAlign = 'left';
      ctx.fillStyle = accentHex;
      ctx.font = `600 ${mm(2.05)}px ${FONT_SANS}`;
      ctx.fillText(truncateText(ctx, drill.focusArea || '', mm(CONTENT_W_MM - 8)), mm(MARGIN_X_MM + 3.5), mm(yMm + 5.7));

      let cy = yMm + 9.2;
      ctx.fillStyle = '#334155';
      ctx.font = drillDescFont;
      for (const l of descLines) {
        ctx.fillText(l, mm(MARGIN_X_MM + 3.5), mm(cy));
        cy += 3.6;
      }
      cy += 0.6;
      ctx.fillStyle = '#0f172a';
      ctx.font = `600 ${mm(2.2)}px ${FONT_SANS}`;
      for (const tl of targetLines) {
        ctx.fillText(tl, mm(MARGIN_X_MM + 3.5), mm(cy));
        cy += 3.5;
      }
      ctx.restore();
      yMm += cardH + 2.2;
    }

    if (tp.nextMatchTarget) {
      const targetFont = `500 ${mm(2.3)}px ${FONT_SANS}`;
      const nextLines = wrapLines(ctx, `Target Evaluasi Laga Berikutnya: ${tp.nextMatchTarget}`, mm(CONTENT_W_MM - 8), targetFont);
      const boxH = 4.2 + nextLines.length * 3.8 + 2.8;
      ensureSpace(boxH + 3.5);

      ctx.save();
      drawRoundedRectPath(ctx, mm(MARGIN_X_MM), mm(yMm), mm(CONTENT_W_MM), mm(boxH), mm(1.8));
      ctx.fillStyle = '#ecfdf5';
      ctx.fill();
      ctx.strokeStyle = '#a7f3d0';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#064e3b';
      ctx.font = targetFont;
      let ny = yMm + 2.8;
      for (const nl of nextLines) {
        ctx.fillText(nl, mm(MARGIN_X_MM + 3.5), mm(ny));
        ny += 3.8;
      }
      ctx.restore();
      yMm += boxH + 4.5;
    }
  }

  // 5. Saran Penyesuaian OVR FUT Pemain
  if (analysis.playerAttributeSuggestions?.length > 0) {
    drawSectionHeading('REKOMENDASI ATRIBUT FUT PEMAIN', `${analysis.playerAttributeSuggestions.length} PEMAIN`);
    const noteFont = `400 ${mm(2.25)}px ${FONT_SANS}`;
    for (const sug of analysis.playerAttributeSuggestions) {
      const noteLines = wrapLines(ctx, sug.highlightNote || '-', mm(CONTENT_W_MM - 10), noteFont);
      const cardH = 7.2 + noteLines.length * 3.6 + 2.4;
      ensureSpace(cardH + 1.8);

      ctx.save();
      drawRoundedRectPath(ctx, mm(MARGIN_X_MM), mm(yMm), mm(CONTENT_W_MM), mm(cardH), mm(1.6));
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1.1;
      ctx.stroke();

      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#0f172a';
      ctx.font = `700 ${mm(2.45)}px ${FONT_SANS}`;
      ctx.fillText(truncateText(ctx, sug.playerName, mm(CONTENT_W_MM - 34)), mm(MARGIN_X_MM + 3.5), mm(yMm + 2.0));

      ctx.textAlign = 'right';
      ctx.fillStyle = sug.suggestedOvrDelta >= 0 ? '#047857' : '#b91c1c';
      ctx.font = `800 ${mm(2.35)}px ${FONT_MONO}`;
      ctx.fillText(
        `${sug.suggestedOvrDelta >= 0 ? `+${sug.suggestedOvrDelta}` : sug.suggestedOvrDelta} OVR`,
        mm(MARGIN_X_MM + CONTENT_W_MM - 3.5),
        mm(yMm + 2.0)
      );

      ctx.textAlign = 'left';
      ctx.fillStyle = '#475569';
      ctx.font = noteFont;
      let sy = yMm + 6.0;
      for (const nl of noteLines) {
        ctx.fillText(nl, mm(MARGIN_X_MM + 3.5), mm(sy));
        sy += 3.6;
      }
      ctx.restore();
      yMm += cardH + 1.8;
    }
  }

  finalizeCurrentPage();

  const totalPages = pageImages.length;
  const footerCanvas = document.createElement('canvas');
  footerCanvas.width = mm(A4_WIDTH_MM);
  footerCanvas.height = mm(A4_HEIGHT_MM);
  const fctx = footerCanvas.getContext('2d')!;

  const footerTitle = branding?.footerTitle?.trim() || `${settings.name} · ${settings.venue}`;
  const footerCopy = branding?.footerCopyright?.trim() || organizerName;

  for (let pIdx = 0; pIdx < totalPages; pIdx++) {
    const img = await loadSafeImage(pageImages[pIdx]);
    fctx.fillStyle = '#ffffff';
    fctx.fillRect(0, 0, footerCanvas.width, footerCanvas.height);
    if (img) {
      fctx.drawImage(img, 0, 0);
    }

    const fx = mm(MARGIN_X_MM);
    const fw = mm(CONTENT_W_MM);
    const lineY = mm(A4_HEIGHT_MM - MARGIN_X_MM - 9);

    fctx.strokeStyle = '#cbd5e1';
    fctx.lineWidth = 1.2;
    fctx.beginPath();
    fctx.moveTo(fx, lineY);
    fctx.lineTo(fx + fw, lineY);
    fctx.stroke();

    fctx.textAlign = 'left';
    fctx.textBaseline = 'top';
    fctx.fillStyle = '#334155';
    fctx.font = `700 ${mm(2.1)}px ${FONT_SANS}`;
    fctx.fillText(truncateText(fctx, footerTitle, fw * 0.62), fx, lineY + mm(2));

    fctx.fillStyle = '#64748b';
    fctx.font = `500 ${mm(1.85)}px ${FONT_SANS}`;
    fctx.fillText(truncateText(fctx, footerCopy, fw * 0.62), fx, lineY + mm(5.2));

    fctx.textAlign = 'right';
    fctx.fillStyle = '#475569';
    fctx.font = `700 ${mm(2.05)}px ${FONT_MONO}`;
    fctx.fillText(`Halaman ${pIdx + 1} dari ${totalPages}`, fx + fw, lineY + mm(2));

    fctx.fillStyle = '#94a3b8';
    fctx.font = `500 ${mm(1.8)}px ${FONT_SANS}`;
    fctx.fillText(`Dicetak: ${printedAtLabel} WIB`, fx + fw, lineY + mm(5.2));

    if (pIdx > 0) {
      pdf.addPage('a4', 'portrait');
    }
    pdf.addImage(footerCanvas.toDataURL('image/png'), 'PNG', 0, 0, A4_WIDTH_MM, A4_HEIGHT_MM, undefined, 'FAST');
  }

  const safeBase = (matchLabel || 'Laporan-Taktik-AI')
    .replace(/[^a-zA-Z0-9-_]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  pdf.save(fileName || `Analisis-Taktik-${safeBase || 'CFL'}-A4.pdf`);
}
