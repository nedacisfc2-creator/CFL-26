import React, { useMemo } from 'react';
import QRCode from 'qrcode';

interface QrCodeSvgProps {
  value: string;
  size?: number;
  className?: string;
  label?: string;
}

export const QrCodeSvg: React.FC<QrCodeSvgProps> = ({
  value,
  size = 56,
  className = '',
  label,
}) => {
  const { viewSize, pathData } = useMemo(() => {
    const safeValue = (value || 'CFL26').trim();
    const qr = QRCode.create(safeValue, { errorCorrectionLevel: 'M' });
    const modules = qr.modules;
    const count = modules.size;
    const margin = 2;
    const total = count + margin * 2;
    const segments: string[] = [];

    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (modules.get(r, c)) {
          segments.push(`M${c + margin},${r + margin}h1v1h-1z`);
        }
      }
    }

    return {
      viewSize: total,
      pathData: segments.join(''),
    };
  }, [value]);

  return (
    <div className={`inline-flex flex-col items-center justify-center ${className}`}>
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${viewSize} ${viewSize}`}
        shapeRendering="crispEdges"
        className="bg-white rounded-sm shrink-0 max-w-full"
        role="img"
        aria-label={`QR Code ${value}`}
      >
        <rect x="0" y="0" width={viewSize} height={viewSize} fill="#ffffff" />
        <path d={pathData} fill="#0f172a" />
      </svg>
      {label !== undefined && (
        <span className="font-mono text-[9px] font-bold text-slate-900 tracking-wider mt-0.5 leading-none">
          {label}
        </span>
      )}
    </div>
  );
};
