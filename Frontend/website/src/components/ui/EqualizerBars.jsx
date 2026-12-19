import React from 'react';

export function EqualizerBars({ isPlaying = true, className = '' }) {
  return (
    <div className={`flex items-end gap-[2.5px] h-3.5 w-3.5 ${className}`} aria-label="Đang phát nhạc">
      <span className={`w-[2.5px] bg-[#E5383B] rounded-full ${isPlaying ? 'animate-wave-1' : 'h-1'}`} />
      <span className={`w-[2.5px] bg-[#E5383B] rounded-full ${isPlaying ? 'animate-wave-2' : 'h-2'}`} />
      <span className={`w-[2.5px] bg-[#E5383B] rounded-full ${isPlaying ? 'animate-wave-3' : 'h-3'}`} />
    </div>
  );
}
