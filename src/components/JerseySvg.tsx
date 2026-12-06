import React from 'react';
import type { JerseyConfig } from '../types';

interface JerseySvgProps {
  jersey: JerseyConfig;
  number?: number | string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

export const JerseySvg: React.FC<JerseySvgProps> = ({
  jersey,
  number,
  size = 'md',
  className = '',
}) => {
  const dims = size === 'sm' ? 'w-10 h-10' : size === 'lg' ? 'w-24 h-24' : 'w-14 h-14';
  const clipId = React.useId();

  return (
    <svg
      viewBox="0 0 100 100"
      className={`${dims} shrink-0 ${className}`}
      aria-label="Jersey Tim"
    >
      <defs>
        <clipPath id={clipId}>
          <path d="M28 14 L38 14 Q50 24 62 14 L72 14 L92 28 L84 48 L74 43 L74 88 L26 88 L26 43 L16 48 L8 28 Z" />
        </clipPath>
      </defs>

      <g clipPath={`url(#${clipId})`}>
        {/* Base color */}
        <rect x="0" y="0" width="100" height="100" fill={jersey.primaryColor} />

        {/* Template pattern */}
        {jersey.template === 'stripes' && (
          <g fill={jersey.secondaryColor}>
            <rect x="28" y="10" width="8" height="82" />
            <rect x="46" y="10" width="8" height="82" />
            <rect x="64" y="10" width="8" height="82" />
          </g>
        )}

        {jersey.template === 'hoops' && (
          <g fill={jersey.secondaryColor}>
            <rect x="0" y="28" width="100" height="10" />
            <rect x="0" y="48" width="100" height="10" />
            <rect x="0" y="68" width="100" height="10" />
          </g>
        )}

        {jersey.template === 'sash' && (
          <polygon points="18,88 78,12 90,12 30,88" fill={jersey.secondaryColor} />
        )}

        {jersey.template === 'chevron' && (
          <polygon points="20,30 50,56 80,30 80,46 50,72 20,46" fill={jersey.secondaryColor} />
        )}

        {/* Sleeve cuffs */}
        <path d="M8 28 L16 48 L22 44 L14 24 Z" fill={jersey.accentColor} opacity="0.9" />
        <path d="M92 28 L84 48 L78 44 L86 24 Z" fill={jersey.accentColor} opacity="0.9" />
      </g>

      {/* Collar & Outline */}
      <path
        d="M28 14 L38 14 Q50 24 62 14 L72 14 L92 28 L84 48 L74 43 L74 88 L26 88 L26 43 L16 48 L8 28 Z"
        fill="none"
        stroke="#0f172a"
        strokeOpacity="0.22"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      <path
        d="M38 14 Q50 26 62 14"
        fill="none"
        stroke={jersey.accentColor}
        strokeWidth="3.5"
        strokeLinecap="round"
      />

      {number !== undefined && (
        <text
          x="50"
          y="63"
          textAnchor="middle"
          fill={jersey.accentColor}
          stroke="#0f172a"
          strokeOpacity="0.35"
          strokeWidth="0.8"
          fontFamily="Outfit, sans-serif"
          fontWeight="800"
          fontSize="24"
        >
          {number}
        </text>
      )}
    </svg>
  );
};
