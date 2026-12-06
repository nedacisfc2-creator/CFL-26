import React from 'react';
import type { Team } from '../types';
import { JerseySvg } from './JerseySvg';

interface TeamLogoProps {
  team: Team;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

export const TeamLogo: React.FC<TeamLogoProps> = ({ team, size = 'md', className = '' }) => {
  const dims =
    size === 'sm' ? 'w-8 h-8 rounded-lg' : size === 'lg' ? 'w-24 h-24 rounded-2xl' : 'w-14 h-14 rounded-xl';

  if (team.logoUrl && /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(team.logoUrl)) {
    return (
      <div
        className={`${dims} shrink-0 overflow-hidden border border-slate-200 bg-white flex items-center justify-center p-0.5 ${className}`}
      >
        <img
          src={team.logoUrl}
          alt={`Logo ${team.name}`}
          className="w-full h-full object-contain"
        />
      </div>
    );
  }

  return <JerseySvg jersey={team.jerseys.home} size={size} className={className} />;
};
