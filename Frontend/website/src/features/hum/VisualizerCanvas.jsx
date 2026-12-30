import React from 'react';

export function VisualizerCanvas({ frequencies = [], isRecording = true }) {
  return (
    <div className="flex items-center justify-center gap-1.5 h-20 w-full max-w-sm px-4" aria-hidden="true">
      {frequencies.map((heightPercent, index) => {
        const centerOffset = Math.abs(index - Math.floor(frequencies.length / 2));
        const isCore = centerOffset < 4;
        return (
          <div key={index} className="flex items-center justify-center h-full w-1.5">
            <div
              className={`w-1.5 rounded-full transition-all duration-75 ${
                isRecording
                  ? isCore
                    ? 'bg-[#E5383B]'
                    : 'bg-sonara-text/45'
                  : 'bg-sonara-track h-2'
              }`}
              style={{ height: `${Math.max(12, Math.min(100, heightPercent))}%` }}
            />
          </div>
        );
      })}
    </div>
  );
}
