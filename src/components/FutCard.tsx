import React from 'react';
import { Download } from 'lucide-react';
import type { Player, Team } from '../types';

interface FutCardProps {
  player: Player;
  team?: Team;
  compact?: boolean;
  showDownload?: boolean;
  onClick?: () => void;
}

const TIER_STYLES: Record<Player['fut']['cardTier'], { bg: string; border: string; text: string; accent: string; label: string }> = {
  gold: {
    bg: 'from-amber-200 via-yellow-100 to-amber-300',
    border: 'border-amber-500/60',
    text: 'text-amber-950',
    accent: 'text-amber-800',
    label: 'RARE GOLD',
  },
  emerald: {
    bg: 'from-emerald-900 via-emerald-800 to-slate-900',
    border: 'border-emerald-400/70',
    text: 'text-white',
    accent: 'text-emerald-300',
    label: 'CFL EMERALD',
  },
  totw: {
    bg: 'from-slate-900 via-slate-800 to-amber-950',
    border: 'border-amber-400/80',
    text: 'text-amber-100',
    accent: 'text-amber-400',
    label: 'TEAM OF THE WEEK',
  },
  icon: {
    bg: 'from-stone-100 via-white to-amber-100',
    border: 'border-amber-400',
    text: 'text-slate-900',
    accent: 'text-amber-700',
    label: 'CFL ICON',
  },
};

export const FutCard: React.FC<FutCardProps> = ({
  player,
  team,
  compact = false,
  showDownload = false,
  onClick,
}) => {
  const tier = TIER_STYLES[player.fut.cardTier] || TIER_STYLES.gold;
  const isGk = player.position === 'GK';
  const labels = isGk
    ? ['DIV', 'HAN', 'KIC', 'REF', 'SPD', 'POS']
    : ['PAC', 'SHO', 'PAS', 'DRI', 'DEF', 'PHY'];
  const vals = [
    player.fut.attributes.pac,
    player.fut.attributes.sho,
    player.fut.attributes.pas,
    player.fut.attributes.dri,
    player.fut.attributes.def,
    player.fut.attributes.phy,
  ];

  const handleDownloadCard = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const canvas = document.createElement('canvas');
    canvas.width = 600;
    canvas.height = 840;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Background gradient
    const grad = ctx.createLinearGradient(0, 0, 600, 840);
    if (player.fut.cardTier === 'emerald') {
      grad.addColorStop(0, '#064e3b');
      grad.addColorStop(1, '#0f172a');
    } else if (player.fut.cardTier === 'totw') {
      grad.addColorStop(0, '#0f172a');
      grad.addColorStop(1, '#451a03');
    } else if (player.fut.cardTier === 'icon') {
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(1, '#fde68a');
    } else {
      grad.addColorStop(0, '#fde68a');
      grad.addColorStop(1, '#d97706');
    }
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.roundRect(24, 24, 552, 792, 42);
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = player.fut.cardTier === 'emerald' ? '#34d399' : '#f59e0b';
    ctx.stroke();

    const isDark = player.fut.cardTier === 'emerald' || player.fut.cardTier === 'totw';
    const fg = isDark ? '#ffffff' : '#0f172a';
    const sub = isDark ? '#a7f3d0' : '#78350f';

    // Header OVR + Pos
    ctx.fillStyle = fg;
    ctx.font = '800 92px Outfit, sans-serif';
    ctx.fillText(String(player.fut.ovr), 70, 145);
    ctx.font = '700 32px Outfit, sans-serif';
    ctx.fillStyle = sub;
    ctx.fillText(player.position.toUpperCase(), 70, 190);
    ctx.font = '700 24px JetBrains Mono, monospace';
    ctx.fillText(`#${player.jerseyNumber} ${team?.shortName ?? 'CFL'}`, 70, 232);

    // Portrait circle or photo
    if (player.photoUrl) {
      await new Promise<void>((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          ctx.save();
          ctx.beginPath();
          ctx.arc(365, 225, 130, 0, Math.PI * 2);
          ctx.clip();
          ctx.drawImage(img, 235, 95, 260, 260);
          ctx.restore();
          resolve();
        };
        img.onerror = () => resolve();
        img.src = player.photoUrl;
      });
    } else {
      ctx.fillStyle = isDark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.08)';
      ctx.beginPath();
      ctx.arc(365, 225, 118, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = fg;
      ctx.font = '800 84px Outfit, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(String(player.jerseyNumber), 365, 255);
      ctx.textAlign = 'left';
    }

    // Name plate
    ctx.fillStyle = fg;
    ctx.font = '800 38px Outfit, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(player.fullName.toUpperCase().slice(0, 22), 300, 445);
    ctx.font = '600 22px Plus Jakarta Sans, sans-serif';
    ctx.fillStyle = sub;
    ctx.fillText(`${team?.name ?? 'Ciamis Futsal League'} · ${tier.label}`, 300, 485);

    // Divider
    ctx.strokeStyle = isDark ? 'rgba(255,255,255,0.22)' : 'rgba(15,23,42,0.18)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(80, 512);
    ctx.lineTo(520, 512);
    ctx.stroke();

    // 6 Attributes
    ctx.textAlign = 'left';
    for (let i = 0; i < 6; i++) {
      const col = i < 3 ? 0 : 1;
      const row = i % 3;
      const x = col === 0 ? 115 : 345;
      const y = 585 + row * 68;
      ctx.fillStyle = fg;
      ctx.font = '800 36px JetBrains Mono, monospace';
      ctx.fillText(String(vals[i]), x, y);
      ctx.fillStyle = sub;
      ctx.font = '700 26px Outfit, sans-serif';
      ctx.fillText(labels[i], x + 64, y - 2);
    }

    ctx.textAlign = 'center';
    ctx.font = '600 18px JetBrains Mono, monospace';
    ctx.fillStyle = sub;
    ctx.fillText('CIAMIS FUTSAL LEAGUE 2026', 300, 780);

    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `FUT_${player.fullName.replace(/\s+/g, '_')}.png`;
    a.click();
  };

  return (
    <div
      onClick={onClick}
      className={`relative select-none rounded-2xl border-2 bg-gradient-to-br ${tier.bg} ${tier.border} ${
        compact ? 'p-3 w-44' : 'p-4 w-56'
      } ${onClick ? 'cursor-pointer hover:-translate-y-1 transition-transform' : ''}`}
    >
      {/* Top section */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex flex-col items-center leading-none">
          <span className={`font-display font-extrabold tracking-tight tabular-nums ${compact ? 'text-2xl' : 'text-3xl'} ${tier.text}`}>
            {player.fut.ovr}
          </span>
          <span className={`text-[11px] font-bold uppercase mt-0.5 ${tier.accent}`}>
            {player.position}
          </span>
          <span className={`font-mono text-[10px] font-bold mt-1 ${tier.accent}`}>
            #{player.jerseyNumber}
          </span>
          {team && (
            <span className={`text-[10px] font-semibold mt-0.5 ${tier.text} opacity-80`}>
              {team.shortName}
            </span>
          )}
        </div>

        {/* Player Portrait */}
        <div className={`${compact ? 'w-20 h-20' : 'w-24 h-24'} rounded-xl overflow-hidden border border-black/15 bg-black/10 flex items-center justify-center shrink-0`}>
          {player.photoUrl ? (
            <img
              src={player.photoUrl}
              alt={player.fullName}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          ) : (
            <span className={`font-display font-extrabold text-2xl ${tier.text} opacity-75`}>
              {player.fullName
                .split(' ')
                .slice(0, 2)
                .map((s) => s[0])
                .join('')}
            </span>
          )}
        </div>
      </div>

      {/* Nameplate */}
      <div className="mt-2.5 pt-2 border-t border-current/15 text-center">
        <p className={`font-display font-bold truncate ${compact ? 'text-xs' : 'text-sm'} ${tier.text}`}>
          {player.fullName}
        </p>
        <p className={`text-[10px] font-medium truncate ${tier.accent}`}>
          {team?.name ?? 'CFL 2026'}
        </p>
      </div>

      {/* 6 Attributes */}
      <div className={`mt-2.5 pt-2 border-t border-current/15 grid grid-cols-2 gap-x-3 gap-y-1 ${compact ? 'text-[11px]' : 'text-xs'}`}>
        {labels.map((lbl, idx) => (
          <div key={lbl} className="flex items-center justify-between">
            <span className={`font-mono font-bold tabular-nums ${tier.text}`}>{vals[idx]}</span>
            <span className={`font-semibold tracking-wide ${tier.accent}`}>{lbl}</span>
          </div>
        ))}
      </div>

      {showDownload && (
        <button
          type="button"
          onClick={handleDownloadCard}
          className="mt-3 w-full py-1.5 px-2 rounded-lg bg-black/15 hover:bg-black/25 text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          style={{ color: player.fut.cardTier === 'emerald' || player.fut.cardTier === 'totw' ? '#ffffff' : '#0f172a' }}
        >
          <Download className="w-3.5 h-3.5" />
          Unduh Kartu PNG
        </button>
      )}
    </div>
  );
};
