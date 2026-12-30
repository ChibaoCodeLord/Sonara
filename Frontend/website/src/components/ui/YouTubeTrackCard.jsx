import React from 'react';
import { Link } from 'react-router-dom';
import { Play, Pause, MoreHorizontal } from 'lucide-react';
import { usePlayerStore } from '../../context/usePlayerStore';
import { useAppStore } from '../../context/useAppStore';
import { playableTrack, playbackLabel } from '../../utils/catalogEntities';

export function YouTubeTrackCard({ track, tracks = [track], index = 0 }) {
  const current = usePlayerStore(s => s.currentSong?.id === track.id);
  const playing = usePlayerStore(s => s.isPlaying);
  const openDialog = useAppStore(s => s.openDialog);
  const canPlay = playableTrack(track);
  const play = () => current ? usePlayerStore.getState().togglePlay() : usePlayerStore.getState().setQueue(tracks, Math.max(0, index));

  return (
    <article
      className="ui-content-card youtube-track-card group"
      onContextMenu={e => { e.preventDefault(); openDialog('song-menu', { songId: track.id }); }}
    >
      <div className="relative">
        <Link to={`/track/${track.id}`} aria-label={`Chi tiết ${track.title}`}>
          <img src={track.coverUrl || '/images/catalog-placeholder.svg'} alt="" loading="lazy" />
        </Link>
        {canPlay && (
          <button
            type="button"
            className="youtube-card-play"
            aria-label={`${current && playing ? 'Tạm dừng' : 'Phát'} ${track.title}`}
            onClick={play}
          >
            {current && playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
          </button>
        )}
      </div>
      <div className="flex items-start gap-1 mt-2.5">
        <div className="min-w-0 flex-1">
          <Link className="youtube-track-title mt-0 min-h-0 block" to={`/track/${track.id}`}>{track.title}</Link>
          <p className="mt-1 truncate">{track.artist}</p>
        </div>
        <button
          type="button"
          aria-label={`Tùy chọn ${track.title}`}
          onClick={() => openDialog('song-menu', { songId: track.id })}
          className="p-1.5 rounded-[8px] text-sonara-subtext hover:text-sonara-text shrink-0"
        >
          <MoreHorizontal size={15} strokeWidth={1.5} />
        </button>
      </div>
      {!canPlay && <span className="youtube-source">{playbackLabel(track)}</span>}
    </article>
  );
}
