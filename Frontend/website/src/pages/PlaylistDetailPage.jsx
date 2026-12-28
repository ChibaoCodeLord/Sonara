import React, { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Play, Pause, Shuffle, Heart, MoreHorizontal, Plus, Lock, Globe, Mic, Search, GripVertical } from 'lucide-react';
import { useAppStore } from '../context/useAppStore';
import { usePlayerStore } from '../context/usePlayerStore';
import { useCatalog } from '../hooks/useCatalog';
import { TrackRow } from '../components/ui/TrackRow';
import { SectionHeading, EmptyState, NotFound } from '../components/ui/Screen';
import { formatTime } from '../utils/formatters';

export function PlaylistDetailPage() {
  const songsData = useCatalog();
  const { id } = useParams();
  const app = useAppStore();
  const currentSong = usePlayerStore(s => s.currentSong);
  const isPlaying = usePlayerStore(s => s.isPlaying);
  const play = usePlayerStore(s => s.playSong);
  const setQueue = usePlayerStore(s => s.setQueue);
  const togglePlay = usePlayerStore(s => s.togglePlay);
  const shuffleQueue = usePlayerStore(s => s.shuffleQueue);
  const likes = usePlayerStore(s => s.likedSongIds);
  const hum = usePlayerStore(s => s.toggleHumModal);
  const [query, setQuery] = useState('');

  const isLiked = id === 'playlist_liked_songs';
  const playlist = isLiked
    ? { id, title: 'Bài hát yêu thích', description: 'Những bài hát bạn đã đánh dấu yêu thích.', coverUrl: '/images/catalog-placeholder.svg', songIds: likes, owner: app.profile.name, isPublic: false }
    : app.playlists.find(item => item.id === id);

  if (!playlist) return <NotFound title="Không tìm thấy danh sách phát" />;
  if (playlist.owned && !playlist.isPublic && !app.session) {
    return (
      <EmptyState title="Playlist này đang riêng tư" description="Đăng nhập để mở playlist của bạn.">
        <Link className="ui-button" to={`/login?next=${encodeURIComponent(`/playlist/${id}`)}`}>Đăng nhập</Link>
      </EmptyState>
    );
  }

  const tracks = playlist.songIds.map(songId => songsData.find(song => song.id === songId)).filter(Boolean);
  const filtered = tracks.filter(song => `${song.title} ${song.artist}`.toLowerCase().includes(query.toLowerCase()));
  const active = tracks.some(song => song.id === currentSong?.id) && isPlaying;
  const recommended = songsData.filter(song => !playlist.songIds.includes(song.id)).slice(0, 5);
  const canDragReorder = playlist.owned && !query.trim();

  return (
    <div className="ui-page max-w-[1320px] mx-auto">
      <div className="ui-split-hero">
        <img src={playlist.coverUrl} alt={playlist.title} />
        <div className="min-w-0">
          <p className="ui-eyebrow">{isLiked ? 'THƯ VIỆN CÁ NHÂN' : playlist.owned ? 'PLAYLIST CỦA BẠN' : 'SONARA TUYỂN CHỌN'}</p>
          <h1>{playlist.title}</h1>
          <p className="ui-description">{playlist.description || 'Một tuyển tập được tạo từ những giai điệu yêu thích.'}</p>
          <div className="ui-actions mt-3 text-[13px] text-sonara-secondary">
            <Link className="text-sonara-text font-medium hover:underline" to={`/user/${playlist.owned || isLiked ? 'me' : 'sonara'}`}>{playlist.owner}</Link>
            <span className="font-mono">· {tracks.length} bài · {formatTime(tracks.reduce((sum, song) => sum + (song.durationSeconds || 0), 0))}</span>
            {playlist.owned && (
              <span className="inline-flex items-center gap-1">{playlist.isPublic ? <Globe size={13} /> : <Lock size={13} />}{playlist.isPublic ? 'Công khai' : 'Riêng tư'}</span>
            )}
          </div>
        </div>
      </div>

      <div className="ui-actions">
        <button type="button" disabled={!tracks.length} className="ui-button" onClick={() => active ? togglePlay() : setQueue(tracks)}>
          {active ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
          {active ? 'Tạm dừng' : 'Phát tất cả'}
        </button>
        <button type="button" className="ui-icon-button border border-sonara-border" title="Xáo trộn" disabled={!tracks.length} onClick={() => shuffleQueue(tracks)}>
          <Shuffle size={17} strokeWidth={1.5} />
        </button>
        {!isLiked && (
          <>
            <button type="button" className="ui-icon-button border border-sonara-border" title="Lưu playlist" aria-pressed={app.savedPlaylistIds.includes(id)} onClick={() => app.toggleSaved('savedPlaylistIds', id)}>
              <Heart size={17} fill={app.savedPlaylistIds.includes(id) ? 'currentColor' : 'none'} className={app.savedPlaylistIds.includes(id) ? 'text-[#E5383B]' : ''} />
            </button>
            <button type="button" className="ui-icon-button border border-sonara-border" aria-label="Tùy chọn playlist" onClick={() => app.openDialog('playlist-menu', { playlistId: id })}>
              <MoreHorizontal size={18} />
            </button>
          </>
        )}
        {playlist.owned && (
          <button type="button" className="ui-button ui-button-secondary" onClick={() => app.openDialog('add-tracks', { playlistId: id })}>
            <Plus size={16} /> Thêm bài hát
          </button>
        )}
        <button type="button" className="ui-button ui-button-ghost ml-auto" onClick={() => hum(true)}>
          <Mic size={15} /> Tìm bằng giai điệu
        </button>
      </div>

      <section className="space-y-3">
        <SectionHeading title="Danh sách bài hát">
          <label className="relative w-full sm:w-64">
            <Search size={15} className="absolute left-3 top-3 text-sonara-subtext" />
            <input className="ui-field pl-9 text-[13px]" aria-label="Tìm trong playlist" placeholder="Tìm trong playlist…" value={query} onChange={e => setQuery(e.target.value)} />
          </label>
        </SectionHeading>

        {canDragReorder && tracks.length > 1 && (
          <p className="text-[12px] text-sonara-subtext">Mẹo: kéo thả biểu tượng ⋮⋮ bên trái để đổi thứ tự bài hát.</p>
        )}

        <div className="p-2 rounded-[10px] bg-sonara-surface border border-sonara-border divide-y divide-sonara-border/50">
          {filtered.map((song, index) => (
            <div
              key={`${song.id}-${index}`}
              draggable={canDragReorder}
              onDragStart={e => e.dataTransfer.setData('text/plain', String(index))}
              onDragOver={e => { if (canDragReorder) e.preventDefault(); }}
              onDrop={e => {
                if (!canDragReorder) return;
                e.preventDefault();
                const from = Number(e.dataTransfer.getData('text/plain'));
                if (Number.isInteger(from)) app.reorderTracks(id, from, index);
              }}
              className="flex items-center gap-1"
            >
              {canDragReorder && <GripVertical size={15} className="text-sonara-subtext cursor-grab shrink-0 ml-1" />}
              <div className="flex-1 min-w-0">
                <TrackRow song={song} index={index} playlistId={id} onPlay={() => play(song)} />
              </div>
            </div>
          ))}
          {!filtered.length && (
            <EmptyState title={query ? 'Chưa tìm thấy bài phù hợp' : 'Playlist chưa có bài hát nào'} description={isLiked ? 'Nhấn biểu tượng trái tim bên cạnh bài hát để lưu vào đây.' : 'Tìm và thêm bài hát bạn yêu thích.'}>
              {playlist.owned && <button type="button" className="ui-button" onClick={() => app.openDialog('add-tracks', { playlistId: id })}>Tìm và thêm nhạc</button>}
            </EmptyState>
          )}
        </div>
      </section>

      {playlist.owned && recommended.length > 0 && (
        <section className="space-y-3">
          <SectionHeading title="Gợi ý thêm vào playlist" />
          <div className="ui-panel p-2 divide-y divide-sonara-border">
            {recommended.map(song => (
              <div key={song.id} className="ui-list-item px-2">
                <img src={song.coverUrl} alt="" />
                <div className="min-w-0 flex-1">
                  <h3>{song.title}</h3>
                  <p>{song.artist}</p>
                </div>
                <button type="button" className="ui-button ui-button-secondary" onClick={() => app.addTrack(id, song.id)}>
                  <Plus size={15} /> Thêm
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
