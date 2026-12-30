import React, { useRef } from 'react';
import {
  ChevronDown, Heart, Shuffle, SkipBack, Play, Pause, SkipForward,
  Repeat, Mic2, ListMusic, Headphones, Sparkles
} from 'lucide-react';
import { usePlayerStore } from '../../context/usePlayerStore';
import { Scrubber } from './Scrubber';
import { useOverlayFocus } from '../../hooks/useOverlayFocus';
import { useAppStore } from '../../context/useAppStore';

export function FullscreenPlayer({ onSeek }) {
  const isFullscreen = usePlayerStore(s => s.isFullscreenPlayer);
  const toggleFullscreen = usePlayerStore(s => s.toggleFullscreenPlayer);
  const currentSong = usePlayerStore(s => s.currentSong);
  const isPlaying = usePlayerStore(s => s.isPlaying);
  const togglePlay = usePlayerStore(s => s.togglePlay);
  const nextSong = usePlayerStore(s => s.nextSong);
  const prevSong = usePlayerStore(s => s.prevSong);
  const isShuffle = usePlayerStore(s => s.isShuffle);
  const toggleShuffle = usePlayerStore(s => s.toggleShuffle);
  const repeatMode = usePlayerStore(s => s.repeatMode);
  const cycleRepeat = usePlayerStore(s => s.cycleRepeat);
  const likedSongIds = usePlayerStore(s => s.likedSongIds);
  const toggleFavorite = usePlayerStore(s => s.toggleFavorite);
  const isKaraokeMode = usePlayerStore(s => s.isKaraokeMode);
  const toggleKaraokeMode = usePlayerStore(s => s.toggleKaraokeMode);
  const toggleQueue = usePlayerStore(s => s.toggleQueue);
  const currentTime = usePlayerStore(s => s.currentTime);
  const seekTo = usePlayerStore(s => s.seekTo);
  const panelRef = useOverlayFocus(isFullscreen, () => toggleFullscreen(false));
  const openDialog = useAppStore(s => s.openDialog);
  const touchStartY = useRef(null);

  if (!isFullscreen || !currentSong) return null;

  const isFavorite = likedSongIds.includes(currentSong.id);
  const lyrics = currentSong.lyrics || [];
  let activeIdx = -1;
  for (let i = lyrics.length - 1; i >= 0; i--) {
    if (currentTime >= lyrics[i].timeSeconds) { activeIdx = i; break; }
  }

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-modal="true"
      aria-label="Trình phát toàn màn hình"
      tabIndex={-1}
      onTouchStart={e => { touchStartY.current = e.touches[0].clientY; }}
      onTouchEnd={e => {
        if (touchStartY.current !== null && e.changedTouches[0].clientY - touchStartY.current > 60) {
          toggleFullscreen(false);
        }
        touchStartY.current = null;
      }}
      className="fixed inset-0 z-50 bg-sonara-base flex flex-col overflow-y-auto"
    >
      {/* Muted blurred album-art atmospheric backdrop */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden opacity-25" aria-hidden="true">
        <img src={currentSong.coverUrl || '/images/catalog-placeholder.svg'} alt="" className="w-full h-full object-cover blur-[72px] scale-110" />
        <div className="absolute inset-0 bg-sonara-base/75" />
      </div>

      <div className="relative z-10 flex flex-col flex-1 w-full max-w-5xl mx-auto p-4 sm:p-8 gap-6">
        {/* Top Bar */}
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => toggleFullscreen(false)}
            className="ui-icon-button bg-sonara-surface border border-sonara-border"
            title="Thu nhỏ"
            aria-label="Thu nhỏ trình phát"
          >
            <ChevronDown size={20} strokeWidth={1.5} />
          </button>

          <div className="text-center">
            <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-sonara-subtext">Đang phát</p>
            <p className="text-[13px] font-medium text-sonara-secondary truncate max-w-[220px]">{currentSong.album || 'Sonara Catalog'}</p>
          </div>

          <button
            type="button"
            onClick={() => { toggleFullscreen(false); toggleQueue(true); }}
            className="ui-icon-button bg-sonara-surface border border-sonara-border"
            title="Hàng đợi"
            aria-label="Mở hàng đợi"
          >
            <ListMusic size={18} strokeWidth={1.5} />
          </button>
        </div>

        {/* Main Content: Artwork + Controls | Synced Lyrics */}
        <div className="grid lg:grid-cols-2 gap-8 items-center my-auto py-2">
          <div className="flex flex-col items-center w-full max-w-sm mx-auto space-y-5">
            <div className="fullscreen-artwork aspect-square rounded-[6px] overflow-hidden border border-sonara-border bg-sonara-elevated">
              <img src={currentSong.coverUrl || '/images/catalog-placeholder.svg'} alt={currentSong.title} className="w-full h-full object-cover" />
            </div>

            <div className="flex items-center justify-between w-full gap-3">
              <div className="min-w-0 flex-1">
                <h2 className="text-[20px] font-bold truncate">{currentSong.title}</h2>
                <p className="text-[14px] text-sonara-secondary truncate mt-0.5">{currentSong.artist}</p>
              </div>
              <button
                type="button"
                aria-label={isFavorite ? 'Bỏ yêu thích' : 'Yêu thích'}
                onClick={() => toggleFavorite(currentSong.id)}
                className={`ui-icon-button ${isFavorite ? 'text-[#E5383B]' : 'text-sonara-secondary'}`}
              >
                <Heart size={20} fill={isFavorite ? 'currentColor' : 'none'} strokeWidth={1.5} />
              </button>
            </div>

            <div className="w-full">
              <Scrubber onSeek={onSeek} />
            </div>

            <div className="flex items-center justify-between w-full max-w-xs">
              <button type="button" onClick={toggleShuffle} aria-label="Xáo trộn" className={`p-2 ${isShuffle ? 'text-[#E5383B]' : 'text-sonara-secondary'}`}>
                <Shuffle size={19} strokeWidth={1.5} />
              </button>
              <button type="button" onClick={prevSong} aria-label="Bài trước" className="p-2 text-sonara-text">
                <SkipBack size={24} fill="currentColor" />
              </button>
              <button
                type="button"
                onClick={togglePlay}
                aria-label={isPlaying ? 'Tạm dừng' : 'Phát'}
                className="w-14 h-14 rounded-full bg-[#E5383B] hover:bg-[#F04F52] text-white flex items-center justify-center"
              >
                {isPlaying ? <Pause size={24} fill="currentColor" /> : <Play size={24} fill="currentColor" className="ml-0.5" />}
              </button>
              <button type="button" onClick={nextSong} aria-label="Bài tiếp" className="p-2 text-sonara-text">
                <SkipForward size={24} fill="currentColor" />
              </button>
              <button type="button" onClick={cycleRepeat} aria-label="Lặp lại" className={`p-2 ${repeatMode !== 'off' ? 'text-[#E5383B]' : 'text-sonara-secondary'}`}>
                <Repeat size={19} strokeWidth={1.5} />
              </button>
            </div>

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={toggleKaraokeMode}
                className={`px-3.5 py-2 rounded-[10px] text-[12px] font-medium border inline-flex items-center gap-1.5 transition-colors ${
                  isKaraokeMode ? 'bg-[#E5383B] border-[#E5383B] text-white' : 'bg-sonara-surface border-sonara-border text-sonara-secondary'
                }`}
              >
                <Sparkles size={14} /> Chế độ Karaoke
              </button>
              <button
                type="button"
                onClick={() => openDialog('devices')}
                className="px-3.5 py-2 rounded-[10px] text-[12px] font-medium border bg-sonara-surface border-sonara-border text-sonara-secondary inline-flex items-center gap-1.5"
              >
                <Headphones size={14} /> Thiết bị
              </button>
            </div>
          </div>

          {/* Synced Lyrics Column */}
          <div className="rounded-[10px] bg-sonara-surface/85 border border-sonara-border p-5 h-[360px] sm:h-[420px] flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-sonara-border">
              <span className="text-[13px] font-semibold flex items-center gap-2">
                <Mic2 size={16} strokeWidth={1.5} /> Lời bài hát đồng bộ
              </span>
              {isKaraokeMode && <span className="text-[11px] font-mono text-[#E5383B]">KARAOKE</span>}
            </div>

            <div className="flex-1 overflow-y-auto py-4 space-y-2">
              {lyrics.length > 0 ? (
                lyrics.map((line, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => seekTo(line.timeSeconds)}
                    className={`block w-full text-left px-3 py-2 rounded-[8px] transition-colors ${
                      idx === activeIdx
                        ? 'text-sonara-text text-[18px] font-bold bg-sonara-elevated border-l-2 border-[#E5383B]'
                        : 'text-sonara-subtext hover:text-sonara-secondary text-[15px]'
                    }`}
                  >
                    {line.text}
                  </button>
                ))
              ) : (
                <div className="h-full flex flex-col items-center justify-center text-center text-sonara-subtext">
                  <Mic2 size={28} strokeWidth={1.5} className="mb-2" />
                  <p className="text-[13px]">Chưa có lời đồng bộ cho bản thu này.</p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
