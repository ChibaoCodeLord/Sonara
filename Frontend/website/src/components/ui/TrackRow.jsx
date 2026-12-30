import React, { useState } from 'react';
import {
  Play, Pause, Heart, Plus, MoreHorizontal, ListPlus, User, Share2, Flag, Trash2
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { playableTrack, playbackLabel } from '../../utils/catalogEntities';
import { useAppStore } from '../../context/useAppStore';
import { usePlayerStore } from '../../context/usePlayerStore';
import { EqualizerBars } from './EqualizerBars';
import { FloatingContextMenu } from './DesignPrimitives';
import { formatTime } from '../../utils/formatters';

export function TrackRow({
  song,
  index,
  rank,
  rankChange,
  rankChangeType,
  showRank = false,
  showAlbum = true,
  plays,
  onPlay,
  playlistId,
  className = '',
}) {
  const currentSong = usePlayerStore(s => s.currentSong);
  const isPlaying = usePlayerStore(s => s.isPlaying);
  const likedSongIds = usePlayerStore(s => s.likedSongIds);
  const toggleFavorite = usePlayerStore(s => s.toggleFavorite);
  const addToQueue = usePlayerStore(s => s.addToQueue);
  const togglePlay = usePlayerStore(s => s.togglePlay);
  const openDialog = useAppStore(s => s.openDialog);
  const session = useAppStore(s => s.session);
  const playlists = useAppStore(s => s.playlists);
  const removeTrack = useAppStore(s => s.removeTrack);
  const navigate = useNavigate();
  const [ctxPos, setCtxPos] = useState(null);

  const canPlay = playableTrack(song);
  const isCurrentActive = currentSong?.id === song?.id;
  const isFavorite = likedSongIds.includes(song?.id);
  const external = song?.embedCheck?.status === 'blocked';
  const currentPlaylist = playlists.find(p => p.id === playlistId);

  const handlePlayClick = e => {
    e.stopPropagation();
    if (!canPlay) { navigate(`/track/${song.id}`); return; }
    if (external) { window.open(song.sourceUrl, '_blank', 'noopener,noreferrer'); return; }
    if (isCurrentActive) togglePlay();
    else if (onPlay) onPlay(song);
  };

  const openContext = e => {
    e.preventDefault();
    e.stopPropagation();
    setCtxPos({ x: e.clientX, y: e.clientY });
  };

  return (
    <>
      <div
        onClick={handlePlayClick}
        onContextMenu={openContext}
        className={`track-row group flex min-w-0 items-center gap-3 px-3 py-2 rounded-[10px] hover:bg-sonara-elevated transition-colors cursor-pointer ${
          isCurrentActive ? 'bg-sonara-elevated' : ''
        } ${className}`}
      >
        {showRank ? (
          <div className="flex flex-col items-center justify-center w-8 shrink-0 font-mono">
            <span className={`text-[14px] font-semibold ${rank === '01' || index === 0 ? 'text-[#E5383B]' : 'text-sonara-secondary'}`}>
              {rank || (index !== undefined ? String(index + 1).padStart(2, '0') : '')}
            </span>
            {rankChange && (
              <span
                className={`text-[10px] leading-none mt-0.5 ${
                  rankChangeType === 'up'
                    ? 'text-sonara-success'
                    : rankChangeType === 'down'
                    ? 'text-sonara-error'
                    : 'text-sonara-subtext'
                }`}
              >
                {rankChange}
              </span>
            )}
          </div>
        ) : (
          <div className="track-index w-6 text-center font-mono text-[12px] text-sonara-subtext group-hover:hidden group-focus-within:hidden shrink-0">
            {isCurrentActive && isPlaying ? <EqualizerBars isPlaying={isPlaying} /> : (index !== undefined ? index + 1 : '')}
          </div>
        )}

        {!showRank && (
          <button
            type="button"
            aria-label={!canPlay ? `Thông tin ${song.title}` : isCurrentActive && isPlaying ? `Tạm dừng ${song.title}` : `Phát ${song.title}`}
            onClick={handlePlayClick}
            className="track-play hidden group-hover:flex group-focus-within:flex items-center justify-center w-6 h-6 text-sonara-text shrink-0"
          >
            {isCurrentActive && isPlaying ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
          </button>
        )}

        <img
          src={song.coverUrl || '/images/catalog-placeholder.svg'}
          alt=""
          className="w-10 h-10 rounded-[6px] object-cover shrink-0 bg-sonara-elevated"
          loading="lazy"
        />

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            {isCurrentActive && <span className="w-1.5 h-1.5 rounded-full bg-[#E5383B] shrink-0" aria-hidden="true" />}
            <span className={`text-[14px] font-medium truncate ${isCurrentActive ? 'text-sonara-link font-semibold' : 'text-sonara-text'}`}>
              {song.title}
            </span>
            {song.isExplicit && (
              <span className="px-1 py-0.5 rounded-[4px] text-[10px] font-mono bg-sonara-elevated text-sonara-secondary border border-sonara-border shrink-0">
                E
              </span>
            )}
          </div>
          <p className="text-[12px] text-sonara-secondary truncate mt-0.5">{song.artist}</p>
        </div>

        {showAlbum && song.album && (
          <span className="hidden md:block w-44 text-[12px] text-sonara-subtext truncate">{song.album}</span>
        )}

        {plays !== undefined && (
          <span className="hidden sm:block w-24 text-right font-mono text-[12px] text-sonara-secondary">
            {Number(plays).toLocaleString('vi-VN')}
          </span>
        )}

        <div className="track-badges hidden lg:flex items-center gap-1.5 shrink-0">
          {!canPlay && (
            <span className="text-[11px] px-2 py-0.5 rounded-[6px] border border-sonara-border text-sonara-subtext">
              {playbackLabel(song)}
            </span>
          )}
        </div>

        <div className="track-actions flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={e => { e.stopPropagation(); toggleFavorite(song.id); }}
            aria-label={isFavorite ? `Bỏ thích ${song.title}` : `Thích ${song.title}`}
            className={`p-2 rounded-[8px] transition-colors ${isFavorite ? 'text-[#E5383B]' : 'text-sonara-subtext opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 hover:text-sonara-text'}`}
          >
            <Heart size={15} fill={isFavorite ? 'currentColor' : 'none'} strokeWidth={1.5} />
          </button>

          <button
            type="button"
            onClick={e => { e.stopPropagation(); openDialog('song-menu', { songId: song.id, playlistId }); }}
            onContextMenu={openContext}
            aria-label={`Tùy chọn cho ${song.title}`}
            className="p-2 rounded-[8px] text-sonara-subtext hover:text-sonara-text transition-colors"
          >
            <MoreHorizontal size={16} strokeWidth={1.5} />
          </button>
        </div>

        <span className="track-duration w-11 text-right font-mono text-[12px] text-sonara-subtext shrink-0">
          {song.durationSeconds ? formatTime(song.durationSeconds) : '--:--'}
        </span>
      </div>

      <FloatingContextMenu position={ctxPos} onClose={() => setCtxPos(null)}>
        <button type="button" className="ui-menu-item" onClick={() => { setCtxPos(null); openDialog(session ? 'add-to-playlist' : 'signin', { songId: song.id }); }}>
          <Plus size={15} /> Thêm vào playlist
        </button>
        {canPlay && (
          <button type="button" className="ui-menu-item" onClick={() => { setCtxPos(null); addToQueue(song); }}>
            <ListPlus size={15} /> Thêm vào hàng đợi
          </button>
        )}
        <button type="button" className="ui-menu-item" onClick={() => { setCtxPos(null); navigate(`/track/${song.id}`); }}>
          <User size={15} /> Chi tiết & nghệ sĩ
        </button>
        <button type="button" className="ui-menu-item" onClick={() => { setCtxPos(null); openDialog('share', { title: song.title, href: `/track/${song.id}` }); }}>
          <Share2 size={15} /> Chia sẻ
        </button>
        <button type="button" className="ui-menu-item" onClick={() => { setCtxPos(null); openDialog('report-song', { songId: song.id, songTitle: song.title }); }}>
          <Flag size={15} /> Báo cáo
        </button>
        {currentPlaylist?.owned && (
          <button type="button" className="ui-menu-item text-sonara-error" onClick={() => { setCtxPos(null); removeTrack(playlistId, song.id); }}>
            <Trash2 size={15} /> Xóa khỏi playlist
          </button>
        )}
      </FloatingContextMenu>
    </>
  );
}
