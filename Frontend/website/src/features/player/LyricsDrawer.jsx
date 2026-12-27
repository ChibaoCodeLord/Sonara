import React, { useEffect, useRef } from 'react';
import { X, Mic2, Maximize2, Sparkles } from 'lucide-react';
import { usePlayerStore } from '../../context/usePlayerStore';
import { useOverlayFocus } from '../../hooks/useOverlayFocus';

export function LyricsDrawer() {
  const isLyricsOpen = usePlayerStore(s => s.isLyricsOpen);
  const toggleLyrics = usePlayerStore(s => s.toggleLyrics);
  const currentSong = usePlayerStore(s => s.currentSong);
  const currentTime = usePlayerStore(s => s.currentTime);
  const seekTo = usePlayerStore(s => s.seekTo);
  const isKaraokeMode = usePlayerStore(s => s.isKaraokeMode);
  const toggleKaraokeMode = usePlayerStore(s => s.toggleKaraokeMode);
  const toggleFullscreenPlayer = usePlayerStore(s => s.toggleFullscreenPlayer);
  const panelRef = useOverlayFocus(isLyricsOpen, () => toggleLyrics(false));
  const activeLineRef = useRef(null);
  const lyricsList = currentSong?.lyrics || [];

  let activeIndex = -1;
  for (let i = lyricsList.length - 1; i >= 0; i--) {
    if (currentTime >= lyricsList[i].timeSeconds) { activeIndex = i; break; }
  }

  useEffect(() => {
    activeLineRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [activeIndex, isLyricsOpen]);

  if (!isLyricsOpen) return null;

  return (
    <div ref={panelRef} role="dialog" aria-label="Lời bài hát" tabIndex={-1} className="player-drawer fixed top-0 right-0 z-40 bg-sonara-surface flex flex-col">
      <div className="flex items-center justify-between gap-2 px-4 py-3.5 border-b border-sonara-border shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <Mic2 size={18} strokeWidth={1.5} className="text-[#E5383B] shrink-0" />
          <div className="min-w-0">
            <h3 className="font-bold text-[15px] truncate">Lời bài hát</h3>
            <p className="text-[12px] text-sonara-secondary truncate">{currentSong?.title}</p>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={toggleKaraokeMode}
            className={`px-2.5 py-1.5 rounded-[8px] text-[12px] font-medium inline-flex items-center gap-1 border transition-colors ${
              isKaraokeMode ? 'bg-[#E5383B] text-white border-[#E5383B]' : 'bg-sonara-elevated text-sonara-secondary border-sonara-border'
            }`}
          >
            <Sparkles size={13} /> Karaoke
          </button>
          <button
            type="button"
            onClick={() => { toggleLyrics(false); toggleFullscreenPlayer(true); }}
            className="ui-icon-button"
            aria-label="Mở toàn màn hình"
          >
            <Maximize2 size={15} strokeWidth={1.5} />
          </button>
          <button type="button" aria-label="Đóng lời bài hát" onClick={() => toggleLyrics(false)} className="ui-icon-button">
            <X size={17} strokeWidth={1.5} />
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-5 space-y-3">
        {lyricsList.length > 0 ? (
          lyricsList.map((line, idx) => {
            const isActive = idx === activeIndex;
            return (
              <button
                key={idx}
                type="button"
                ref={isActive ? activeLineRef : null}
                onClick={() => seekTo(line.timeSeconds)}
                className={`block w-full text-left px-3 py-2 rounded-[8px] transition-colors ${
                  isActive
                    ? 'text-sonara-text text-[18px] font-bold bg-sonara-elevated border-l-2 border-[#E5383B]'
                    : 'text-sonara-subtext hover:text-sonara-secondary text-[14px]'
                }`}
              >
                {line.text}
              </button>
            );
          })
        ) : (
          <div className="flex flex-col items-center justify-center h-full text-center py-16 text-sonara-subtext">
            <Mic2 size={32} strokeWidth={1.5} className="mb-3" />
            <p className="text-[13px]">Chưa có lời đồng bộ cho bài hát này.</p>
          </div>
        )}
      </div>
    </div>
  );
}
