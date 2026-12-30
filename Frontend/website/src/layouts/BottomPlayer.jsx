import React from 'react';
import {
  Play, Pause, SkipBack, SkipForward, Shuffle, Repeat, Heart,
  Mic2, ListMusic, Maximize2, Mic, Monitor, ChevronDown, ChevronUp, Music
} from 'lucide-react';
import { usePlayerStore } from '../context/usePlayerStore';
import { Scrubber } from '../features/player/Scrubber';
import { VolumeControl } from '../features/player/VolumeControl';
import { EqualizerBars } from '../components/ui/EqualizerBars';
import { useAppStore } from '../context/useAppStore';

export function BottomPlayer({ onSeek }) {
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
  const isLyricsOpen = usePlayerStore(s => s.isLyricsOpen);
  const toggleLyrics = usePlayerStore(s => s.toggleLyrics);
  const isQueueOpen = usePlayerStore(s => s.isQueueOpen);
  const toggleQueue = usePlayerStore(s => s.toggleQueue);
  const toggleFullscreen = usePlayerStore(s => s.toggleFullscreenPlayer);
  const toggleHumModal = usePlayerStore(s => s.toggleHumModal);
  const isPlayerCollapsed = usePlayerStore(s => s.isPlayerCollapsed);
  const togglePlayerCollapsed = usePlayerStore(s => s.togglePlayerCollapsed);
  const openDialog = useAppStore(s => s.openDialog);

  const isFavorite = likedSongIds.includes(currentSong?.id);
  const openPlayer = () => toggleFullscreen(true);

  if (isPlayerCollapsed) {
    return (
      <>
        <footer aria-label="Trình phát nhạc" className="bottom-player collapsed" />
        <button
          type="button"
          onClick={() => togglePlayerCollapsed(false)}
          aria-label="Mở thanh phát nhạc"
          className="hidden md:flex fixed bottom-4 right-4 z-40 bg-sonara-surface hover:bg-sonara-elevated border border-sonara-border text-sonara-text px-3.5 py-2 rounded-[10px] items-center gap-2.5 text-[12px] font-medium"
        >
          <ChevronUp size={15} className="text-[#E5383B] shrink-0" />
          {currentSong ? (
            <div className="flex items-center gap-2 max-w-[200px] min-w-0">
              <img src={currentSong.coverUrl || '/images/catalog-placeholder.svg'} alt="" className="w-5 h-5 rounded-[4px] object-cover shrink-0" />
              <span className="truncate">{currentSong.title}</span>
            </div>
          ) : (
            <span className="flex items-center gap-1.5"><Music size={14} /> Mở trình phát</span>
          )}
        </button>
      </>
    );
  }

  if (!currentSong) {
    return (
      <footer aria-label="Trình phát nhạc" className="bottom-player px-5 items-center justify-between">
        <div className="flex items-center gap-2.5 text-[13px] text-sonara-secondary min-w-0">
          <span className="w-2 h-2 rounded-full bg-sonara-track shrink-0" aria-hidden="true" />
          <span className="truncate">Chọn một bài hát để bắt đầu nghe, hoặc bấm Hum để tìm bằng giai điệu.</span>
        </div>
        <div />
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => toggleHumModal(true)}
            className="px-3 py-2 rounded-[10px] bg-sonara-elevated border border-sonara-border hover:border-sonara-borderLight text-[12px] font-medium inline-flex items-center gap-1.5"
          >
            <Mic size={14} className="text-[#E5383B]" strokeWidth={1.5} /> Hum Search
          </button>
          <button
            type="button"
            onClick={() => togglePlayerCollapsed(true)}
            className="ui-icon-button"
            title="Thu gọn thanh phát nhạc"
            aria-label="Thu gọn thanh phát nhạc"
          >
            <ChevronDown size={16} strokeWidth={1.5} />
          </button>
        </div>
      </footer>
    );
  }

  return (
    <footer aria-label="Trình phát nhạc" className="bottom-player px-5 items-center z-30 select-none">
      {/* Left: Cover + Title + Artist + Heart */}
      <div className="player-info flex items-center gap-3 min-w-0">
        <button
          type="button"
          aria-label="Mở trình phát toàn màn hình"
          onClick={openPlayer}
          className="player-cover relative w-12 h-12 rounded-[6px] overflow-hidden shrink-0 group bg-sonara-elevated"
        >
          <img src={currentSong.coverUrl || '/images/catalog-placeholder.svg'} alt={currentSong.title} className="w-full h-full object-cover" />
          <div className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
            <Maximize2 size={15} className="text-white" />
          </div>
        </button>

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={openPlayer}
              className="font-semibold text-[14px] text-sonara-text truncate hover:underline text-left"
            >
              {currentSong.title}
            </button>
            {isPlaying && <EqualizerBars isPlaying={isPlaying} className="shrink-0" />}
          </div>
          <p className="text-[12px] text-sonara-secondary truncate mt-0.5">{currentSong.artist}</p>
        </div>

        <button
          type="button"
          onClick={() => toggleFavorite(currentSong.id)}
          aria-label={isFavorite ? 'Bỏ yêu thích' : 'Yêu thích'}
          className={`ui-icon-button ${isFavorite ? 'text-[#E5383B]' : 'text-sonara-secondary hover:text-sonara-text'}`}
        >
          <Heart size={16} fill={isFavorite ? 'currentColor' : 'none'} strokeWidth={1.5} />
        </button>
      </div>

      {/* Center: Transport + Scrubber */}
      <div className="player-controls flex flex-col items-center justify-center px-2">
        <div className="player-buttons flex items-center gap-3 mb-1">
          <button
            type="button"
            onClick={toggleShuffle}
            aria-label="Xáo trộn"
            className={`p-2 rounded-[8px] transition-colors ${isShuffle ? 'text-[#E5383B]' : 'text-sonara-secondary hover:text-sonara-text'}`}
          >
            <Shuffle size={16} strokeWidth={1.5} />
          </button>

          <button type="button" onClick={prevSong} aria-label="Bài trước" className="p-2 text-sonara-text hover:text-sonara-secondary transition-colors">
            <SkipBack size={18} fill="currentColor" strokeWidth={1.5} />
          </button>

          <button
            type="button"
            onClick={togglePlay}
            aria-label={isPlaying ? 'Tạm dừng' : 'Phát'}
            className="w-10 h-10 rounded-full bg-[#E5383B] hover:bg-[#F04F52] active:bg-[#C92C30] text-white flex items-center justify-center transition-colors"
          >
            {isPlaying ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" className="ml-0.5" />}
          </button>

          <button type="button" onClick={nextSong} aria-label="Bài tiếp theo" className="p-2 text-sonara-text hover:text-sonara-secondary transition-colors">
            <SkipForward size={18} fill="currentColor" strokeWidth={1.5} />
          </button>

          <button
            type="button"
            onClick={cycleRepeat}
            aria-label={`Lặp lại: ${repeatMode}`}
            className={`p-2 rounded-[8px] transition-colors relative ${repeatMode !== 'off' ? 'text-[#E5383B]' : 'text-sonara-secondary hover:text-sonara-text'}`}
          >
            <Repeat size={16} strokeWidth={1.5} />
            {repeatMode === 'one' && <span className="font-mono absolute top-0.5 right-0.5 text-[9px] font-semibold">1</span>}
          </button>
        </div>

        <Scrubber onSeek={onSeek} />
      </div>

      {/* Right: Lyrics, Queue, Hum, Devices, Volume */}
      <div className="player-extras flex items-center gap-1">
        <button
          type="button"
          onClick={() => toggleHumModal(true)}
          className="p-2 rounded-[8px] text-sonara-secondary hover:text-sonara-text transition-colors"
          title="Tìm bằng giai điệu (Hum)"
          aria-label="Tìm bằng giai điệu (Hum)"
        >
          <Mic size={16} strokeWidth={1.5} />
        </button>

        <button
          type="button"
          onClick={() => toggleLyrics()}
          className={`p-2 rounded-[8px] transition-colors ${isLyricsOpen ? 'text-[#E5383B] bg-sonara-elevated' : 'text-sonara-secondary hover:text-sonara-text'}`}
          title="Lời bài hát"
          aria-label="Lời bài hát"
        >
          <Mic2 size={16} strokeWidth={1.5} />
        </button>

        <button
          type="button"
          onClick={() => toggleQueue()}
          className={`p-2 rounded-[8px] transition-colors ${isQueueOpen ? 'text-[#E5383B] bg-sonara-elevated' : 'text-sonara-secondary hover:text-sonara-text'}`}
          title="Hàng đợi"
          aria-label="Hàng đợi"
        >
          <ListMusic size={16} strokeWidth={1.5} />
        </button>

        <button
          type="button"
          onClick={() => openDialog('devices')}
          className="hidden xl:inline-flex p-2 rounded-[8px] text-sonara-secondary hover:text-sonara-text transition-colors"
          title="Thiết bị phát"
          aria-label="Thiết bị phát"
        >
          <Monitor size={16} strokeWidth={1.5} />
        </button>

        <VolumeControl />

        <button
          type="button"
          onClick={() => toggleFullscreen(true)}
          className="hidden xl:inline-flex p-2 rounded-[8px] text-sonara-secondary hover:text-sonara-text transition-colors"
          title="Mở toàn màn hình"
          aria-label="Mở toàn màn hình"
        >
          <Maximize2 size={15} strokeWidth={1.5} />
        </button>
      </div>
    </footer>
  );
}
