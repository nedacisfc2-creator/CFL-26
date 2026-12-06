import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import emeraldCourtBgUrl from '../assets/images/ticket_bg_template_1796537834658.jpg';
import type { Ticket, TicketShape, TicketShapeStyle } from '../types';
import { formatRupiah } from './tournament';

export interface ExportTicketsPdfOptions {
  pages: Ticket[][];
  ticketShape: TicketShape;
  design: TicketShapeStyle;
  organizerLabel: string;
  tournamentName: string;
  showPriceOnTicket: boolean;
  fileName?: string;
}

const A4_WIDTH_MM = 210;
const A4_HEIGHT_MM = 297;
const PX_PER_MM = 8; // 1680 x 2376 px (~203 DPI)

function mm(val: number): number {
  return val * PX_PER_MM;
}

function shortCategoryBadge(cat: string): string {
  const upper = cat.toUpperCase();
  if (upper.includes('VIP')) return 'VIP';
  if (upper.includes('TERUSAN') || upper.includes('ALL')) return 'PASS';
  if (upper === 'REGULER') return 'REG';
  return upper.slice(0, 6);
}

function loadHtmlImage(src: string): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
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

function drawImageCover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  w: number,
  h: number
) {
  const imgRatio = img.naturalWidth / Math.max(1, img.naturalHeight);
  const boxRatio = w / Math.max(1, h);
  let drawW = w;
  let drawH = h;
  let offsetX = x;
  let offsetY = y;

  if (imgRatio > boxRatio) {
    drawH = h;
    drawW = h * imgRatio;
    offsetX = x - (drawW - w) / 2;
  } else {
    drawW = w;
    drawH = w / imgRatio;
    offsetY = y - (drawH - h) / 2;
  }
  ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
}

function fillTicketBackground(
  ctx: CanvasRenderingContext2D,
  design: TicketShapeStyle,
  bgImage: HTMLImageElement | null,
  x: number,
  y: number,
  w: number,
  h: number
) {
  if ((design.bgTemplate === 'custom' || design.bgTemplate === 'emerald_court') && bgImage) {
    drawImageCover(ctx, bgImage, x, y, w, h);
    return;
  }

  const grad = ctx.createLinearGradient(x, y, x + w, y + h);
  if (design.bgTemplate === 'amber_gold') {
    grad.addColorStop(0, '#451a03');
    grad.addColorStop(0.55, '#b45309');
    grad.addColorStop(1, '#1c1917');
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, w, h);
  } else if (design.bgTemplate === 'crimson_arena') {
    grad.addColorStop(0, '#450a0a');
    grad.addColorStop(0.55, '#b91c1c');
    grad.addColorStop(1, '#0f172a');
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, w, h);
  } else if (design.bgTemplate === 'royal_indigo') {
    grad.addColorStop(0, '#0f172a');
    grad.addColorStop(0.55, '#3730a3');
    grad.addColorStop(1, '#0369a1');
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, w, h);
  } else if (design.bgTemplate === 'futsal_pattern') {
    grad.addColorStop(0, '#022c22');
    grad.addColorStop(0.6, '#065f46');
    grad.addColorStop(1, '#0f172a');
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, w, h);

    ctx.save();
    ctx.strokeStyle = 'rgba(16, 185, 129, 0.18)';
    ctx.lineWidth = 2;
    const step = mm(3.5);
    for (let d = -h; d < w + h; d += step) {
      ctx.beginPath();
      ctx.moveTo(x + d, y);
      ctx.lineTo(x + d + h, y + h);
      ctx.stroke();
    }
    ctx.restore();
  } else {
    grad.addColorStop(0, '#0f172a');
    grad.addColorStop(1, '#1e293b');
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, w, h);
  }
}

function truncateText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let clipped = text;
  while (clipped.length > 1 && ctx.measureText(`${clipped}...`).width > maxWidth) {
    clipped = clipped.slice(0, -1);
  }
  return `${clipped}...`;
}

async function createQrCanvas(value: string, sizePx: number): Promise<HTMLCanvasElement> {
  const qrCanvas = document.createElement('canvas');
  await QRCode.toCanvas(qrCanvas, value, {
    width: sizePx,
    margin: 1,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#0f172a',
      light: '#ffffff',
    },
  });
  return qrCanvas;
}

async function drawStandardCard(
  ctx: CanvasRenderingContext2D,
  ticket: Ticket,
  design: TicketShapeStyle,
  bgImage: HTMLImageElement | null,
  organizer: string,
  showPriceOnTicket: boolean,
  x: number,
  y: number,
  w: number,
  h: number
) {
  const radius = mm(2.2);
  ctx.save();
  drawRoundedRectPath(ctx, x, y, w, h, radius);
  ctx.clip();

  fillTicketBackground(ctx, design, bgImage, x, y, w, h);

  // Dark contrast overlay
  ctx.fillStyle = 'rgba(2, 6, 23, 0.50)';
  ctx.fillRect(x, y, w, h);

  const pad = mm(2.2);
  const badgeText = shortCategoryBadge(ticket.category);

  // Category pill badge (top right)
  ctx.font = `800 ${mm(1.85)}px ui-sans-serif, system-ui, sans-serif`;
  const badgeTextW = ctx.measureText(badgeText).width;
  const badgePadX = mm(1.5);
  const badgeW = badgeTextW + badgePadX * 2;
  const badgeH = mm(3.6);
  const badgeX = x + w - pad - badgeW;
  const badgeY = y + pad;

  ctx.fillStyle = design.accentColor || '#10b981';
  drawRoundedRectPath(ctx, badgeX, badgeY, badgeW, badgeH, mm(0.9));
  ctx.fill();

  ctx.fillStyle = '#0f172a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(badgeText, badgeX + badgeW / 2, badgeY + badgeH / 2 + 1);

  // Header organizer + date & match label
  const textMaxW = badgeX - (x + pad) - mm(1.5);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = design.textColor || '#ffffff';
  ctx.globalAlpha = 0.88;
  ctx.font = `700 ${mm(1.75)}px ui-sans-serif, system-ui, sans-serif`;
  const subHeader = truncateText(
    ctx,
    `${organizer.toUpperCase()} · ${ticket.matchDate}`,
    textMaxW
  );
  ctx.fillText(subHeader, x + pad, y + pad);

  ctx.globalAlpha = 1;
  ctx.font = `800 ${mm(2.35)}px ui-sans-serif, system-ui, sans-serif`;
  const matchTitle = truncateText(ctx, ticket.matchLabel, textMaxW);
  ctx.fillText(matchTitle, x + pad, y + pad + mm(2.4));

  // White QR Box
  const qrBoxX = x + pad;
  const qrBoxY = y + pad + mm(6.4);
  const qrBoxW = w - pad * 2;
  const qrBoxH = y + h - pad - qrBoxY;

  ctx.fillStyle = '#ffffff';
  drawRoundedRectPath(ctx, qrBoxX, qrBoxY, qrBoxW, qrBoxH, mm(1.6));
  ctx.fill();

  // Footer strip inside white QR box
  const footerH = mm(5.0);
  const footerY = qrBoxY + qrBoxH - footerH;
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(qrBoxX + mm(1.5), footerY);
  ctx.lineTo(qrBoxX + qrBoxW - mm(1.5), footerY);
  ctx.stroke();

  // Crisp QR code centered inside upper area
  const qrAvailW = qrBoxW - mm(3.0);
  const qrAvailH = qrBoxH - footerH - mm(2.4);
  const qrSize = Math.floor(Math.min(qrAvailW, qrAvailH));
  const qrCanvas = await createQrCanvas(ticket.code, qrSize);
  const qrDrawX = Math.round(qrBoxX + (qrBoxW - qrSize) / 2);
  const qrDrawY = Math.round(qrBoxY + (qrBoxH - footerH - qrSize) / 2);
  const prevSmooth = ctx.imageSmoothingEnabled;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(qrCanvas, qrDrawX, qrDrawY, qrSize, qrSize);
  ctx.imageSmoothingEnabled = prevSmooth;

  // Ticket code + optional price
  ctx.textBaseline = 'middle';
  const codeCenterY = footerY + footerH / 2 + 1;
  if (showPriceOnTicket) {
    ctx.fillStyle = '#0f172a';
    ctx.textAlign = 'left';
    ctx.font = `800 ${mm(2.35)}px ui-monospace, SFMono-Regular, monospace`;
    ctx.fillText(ticket.code, qrBoxX + mm(1.8), codeCenterY);

    ctx.fillStyle = '#047857';
    ctx.textAlign = 'right';
    ctx.font = `700 ${mm(2.15)}px ui-monospace, SFMono-Regular, monospace`;
    ctx.fillText(
      ticket.price === 0 ? 'GRATIS' : formatRupiah(ticket.price),
      qrBoxX + qrBoxW - mm(1.8),
      codeCenterY
    );
  } else {
    ctx.fillStyle = '#0f172a';
    ctx.textAlign = 'center';
    ctx.font = `800 ${mm(2.45)}px ui-monospace, SFMono-Regular, monospace`;
    ctx.fillText(ticket.code, qrBoxX + qrBoxW / 2, codeCenterY);
  }

  ctx.restore();

  // Dashed cut border
  ctx.save();
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 1.8;
  ctx.setLineDash([mm(1.2), mm(0.9)]);
  drawRoundedRectPath(ctx, x, y, w, h, radius);
  ctx.stroke();
  ctx.restore();
}

async function drawWristbandStrip(
  ctx: CanvasRenderingContext2D,
  ticket: Ticket,
  design: TicketShapeStyle,
  bgImage: HTMLImageElement | null,
  organizer: string,
  showPriceOnTicket: boolean,
  x: number,
  y: number,
  w: number,
  h: number
) {
  const radius = mm(1.6);
  const strapW = mm(26);

  ctx.save();
  drawRoundedRectPath(ctx, x, y, w, h, radius);
  ctx.clip();

  fillTicketBackground(ctx, design, bgImage, x, y, w, h);

  // Dark overlay
  ctx.fillStyle = 'rgba(2, 6, 23, 0.45)';
  ctx.fillRect(x, y, w, h);

  // End zone dark shading
  ctx.fillStyle = 'rgba(0, 0, 0, 0.25)';
  ctx.fillRect(x, y, strapW, h);
  ctx.fillRect(x + w - strapW, y, strapW, h);

  // Vertical dashed fold/adhesive lines
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
  ctx.lineWidth = 1.6;
  ctx.setLineDash([mm(1.0), mm(0.8)]);
  ctx.beginPath();
  ctx.moveTo(x + strapW, y);
  ctx.lineTo(x + strapW, y + h);
  ctx.moveTo(x + w - strapW, y);
  ctx.lineTo(x + w - strapW, y + h);
  ctx.stroke();
  ctx.restore();

  // Left Strap Adhesive Text
  ctx.fillStyle = design.textColor || '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.globalAlpha = 0.85;
  ctx.font = `700 ${mm(2.1)}px ui-monospace, SFMono-Regular, monospace`;
  ctx.fillText('AREA REKAT', x + strapW / 2, y + h / 2 - mm(1.8));
  ctx.globalAlpha = 0.68;
  ctx.font = `500 ${mm(1.7)}px ui-sans-serif, system-ui, sans-serif`;
  ctx.fillText('Tempel / Klip Gelang', x + strapW / 2, y + h / 2 + mm(1.8));

  // Right Strap Fold Text
  ctx.globalAlpha = 0.85;
  ctx.font = `700 ${mm(2.1)}px ui-monospace, SFMono-Regular, monospace`;
  ctx.fillText('LIPAT GELANG', x + w - strapW / 2, y + h / 2 - mm(1.8));
  ctx.globalAlpha = 0.92;
  ctx.font = `700 ${mm(2.2)}px ui-monospace, SFMono-Regular, monospace`;
  ctx.fillText(ticket.code, x + w - strapW / 2, y + h / 2 + mm(2.0));
  ctx.globalAlpha = 1;

  // Center Area: Info + White QR Box
  const centerX = x + strapW;
  const centerW = w - strapW * 2;
  const padX = mm(4);
  const qrBoxSize = mm(21.5);
  const qrBoxX = centerX + centerW - padX - qrBoxSize;
  const qrBoxY = y + (h - qrBoxSize) / 2;

  // White QR container
  ctx.fillStyle = '#ffffff';
  drawRoundedRectPath(ctx, qrBoxX, qrBoxY, qrBoxSize, qrBoxSize, mm(1.2));
  ctx.fill();

  const qrSize = Math.floor(qrBoxSize - mm(2.2));
  const qrCanvas = await createQrCanvas(ticket.code, qrSize);
  const prevSmooth = ctx.imageSmoothingEnabled;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(
    qrCanvas,
    Math.round(qrBoxX + (qrBoxSize - qrSize) / 2),
    Math.round(qrBoxY + (qrBoxSize - qrSize) / 2),
    qrSize,
    qrSize
  );
  ctx.imageSmoothingEnabled = prevSmooth;

  // Left Info inside Center Zone
  const infoX = centerX + padX;
  const infoMaxW = qrBoxX - infoX - mm(4);

  const badgeText = shortCategoryBadge(ticket.category);
  ctx.font = `800 ${mm(2.0)}px ui-sans-serif, system-ui, sans-serif`;
  const badgeW = ctx.measureText(badgeText).width + mm(2.8);
  const badgeH = mm(4.2);
  const row1Y = y + mm(4.0);

  ctx.fillStyle = design.accentColor || '#34d399';
  drawRoundedRectPath(ctx, infoX, row1Y, badgeW, badgeH, mm(0.9));
  ctx.fill();

  ctx.fillStyle = '#0f172a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(badgeText, infoX + badgeW / 2, row1Y + badgeH / 2 + 1);

  ctx.fillStyle = design.textColor || '#ffffff';
  ctx.textAlign = 'left';
  ctx.globalAlpha = 0.92;
  ctx.font = `700 ${mm(2.2)}px ui-sans-serif, system-ui, sans-serif`;
  const orgLabel = truncateText(
    ctx,
    organizer.toUpperCase(),
    Math.max(mm(20), infoMaxW - badgeW - mm(2.5))
  );
  ctx.fillText(orgLabel, infoX + badgeW + mm(2.5), row1Y + badgeH / 2 + 1);

  ctx.globalAlpha = 1;
  ctx.font = `800 ${mm(3.4)}px ui-sans-serif, system-ui, sans-serif`;
  ctx.textBaseline = 'top';
  ctx.fillText(truncateText(ctx, ticket.matchLabel, infoMaxW), infoX, y + mm(9.8));

  // Metadata row: date · code · optional price pill
  const row3Y = y + mm(16.2);
  ctx.font = `700 ${mm(2.4)}px ui-monospace, SFMono-Regular, monospace`;
  const metaBase = `${ticket.matchDate}  ·  ${ticket.code}`;
  ctx.fillText(metaBase, infoX, row3Y);

  if (showPriceOnTicket) {
    const metaW = ctx.measureText(metaBase).width;
    const priceLabel = ticket.price === 0 ? 'GRATIS' : formatRupiah(ticket.price);
    ctx.font = `700 ${mm(2.2)}px ui-monospace, SFMono-Regular, monospace`;
    const priceW = ctx.measureText(priceLabel).width + mm(3.2);
    const pillX = infoX + metaW + mm(3);
    const pillH = mm(4.2);

    if (pillX + priceW <= qrBoxX - mm(2)) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
      drawRoundedRectPath(ctx, pillX, row3Y - mm(0.8), priceW, pillH, mm(0.9));
      ctx.fill();

      ctx.fillStyle = '#065f46';
      ctx.textBaseline = 'middle';
      ctx.fillText(priceLabel, pillX + mm(1.6), row3Y - mm(0.8) + pillH / 2 + 1);
    }
  }

  ctx.restore();

  // Outer dashed cut border
  ctx.save();
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 1.8;
  ctx.setLineDash([mm(1.2), mm(0.9)]);
  drawRoundedRectPath(ctx, x, y, w, h, radius);
  ctx.stroke();
  ctx.restore();
}

export async function downloadTicketsA4Pdf(options: ExportTicketsPdfOptions): Promise<void> {
  const {
    pages,
    ticketShape,
    design,
    organizerLabel,
    tournamentName,
    showPriceOnTicket,
    fileName,
  } = options;

  if (pages.length === 0) {
    throw new Error('Tidak ada halaman tiket untuk diunduh.');
  }

  const bgImageSrc =
    design.bgTemplate === 'custom' && design.customBgDataUrl
      ? design.customBgDataUrl
      : design.bgTemplate === 'emerald_court'
      ? emeraldCourtBgUrl
      : '';
  const bgImage = await loadHtmlImage(bgImageSrc);
  const organizer = organizerLabel.trim() || tournamentName;

  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageCanvas = document.createElement('canvas');
  pageCanvas.width = mm(A4_WIDTH_MM);
  pageCanvas.height = mm(A4_HEIGHT_MM);
  const ctx = pageCanvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas PDF tidak didukung pada browser ini.');
  }

  for (let pageIdx = 0; pageIdx < pages.length; pageIdx++) {
    const pageTickets = pages[pageIdx];

    // Pure white A4 sheet
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, pageCanvas.width, pageCanvas.height);

    if (ticketShape === 'wristband') {
      const marginX = mm(8);
      const marginY = mm(12);
      const stripW = mm(194);
      const stripH = mm(25.5);
      const gapY = mm(2);

      for (let i = 0; i < pageTickets.length; i++) {
        await drawWristbandStrip(
          ctx,
          pageTickets[i],
          design,
          bgImage,
          organizer,
          showPriceOnTicket,
          marginX,
          marginY + i * (stripH + gapY),
          stripW,
          stripH
        );
      }
    } else {
      const marginX = mm(8);
      const marginY = mm(13.5);
      const cols = 4;
      const gapX = mm(2);
      const gapY = mm(2.5);
      const cardW = (mm(194) - gapX * (cols - 1)) / cols; // 47mm
      const cardH = mm(52);

      for (let i = 0; i < pageTickets.length; i++) {
        const col = i % cols;
        const row = Math.floor(i / cols);
        await drawStandardCard(
          ctx,
          pageTickets[i],
          design,
          bgImage,
          organizer,
          showPriceOnTicket,
          marginX + col * (cardW + gapX),
          marginY + row * (cardH + gapY),
          cardW,
          cardH
        );
      }
    }

    if (pageIdx > 0) {
      pdf.addPage('a4', 'portrait');
    }

    const pageDataUrl = pageCanvas.toDataURL('image/png');
    pdf.addImage(pageDataUrl, 'PNG', 0, 0, A4_WIDTH_MM, A4_HEIGHT_MM, undefined, 'FAST');
  }

  const shapeTag = ticketShape === 'wristband' ? 'Gelang' : 'Standar';
  const safeBase = (tournamentName || 'Tiket-A4')
    .replace(/[^a-zA-Z0-9-_]+/g, '-')
    .replace(/^-|-$/g, '');
  pdf.save(fileName || `${safeBase}-Tiket-${shapeTag}-A4.pdf`);
}
