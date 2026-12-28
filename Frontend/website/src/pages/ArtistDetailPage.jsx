import React from 'react';
import { useParams } from 'react-router-dom';
import { Play, UserPlus, UserCheck, BadgeCheck } from 'lucide-react';
import { useCatalogEntities } from '../hooks/useCatalogEntities';
import { usePlayerStore } from '../context/usePlayerStore';
import { useRemoteCatalogStore } from '../context/useRemoteCatalogStore';
import { TrackRow } from '../components/ui/TrackRow';
import { CatalogState } from '../components/ui/CatalogState';
import { SectionHeading, ContentCard, NotFound } from '../components/ui/Screen';
import { playableTrack } from '../utils/catalogEntities';
import { formatCompactCount } from '../data/viSeedData';

export function ArtistDetailPage() {
  const { id } = useParams();
  const { tracks, artists, albums } = useCatalogEntities();
  const status = useRemoteCatalogStore(s => s.status);
  const followed = usePlayerStore(s => s.followedArtistIds);
  const follow = usePlayerStore(s => s.toggleFollow);
  const queue = usePlayerStore(s => s.setQueue);
  const play = usePlayerStore(s => s.playSong);

  const artist = artists.find(a => a.id === id);
  if (!artist) return status !== 'ready' ? <CatalogState /> : <NotFound title="Không tìm thấy nghệ sĩ" />;

  const songs = tracks.filter(t => artist.topTrackIds.includes(t.id));
  const releases = albums.filter(a => artist.albumIds?.includes(a.id) || a.songIds.some(key => artist.topTrackIds.includes(key)));
  const similarArtists = artists.filter(a => a.id !== artist.id).slice(0, 6);
  const followersCount = (artist.followersCount || 12400) + (followed.includes(id) ? 1 : 0);

  return (
    <div className="ui-page max-w-[1320px] mx-auto">
      {/* Wide Banner Hero */}
      <section className="relative rounded-[10px] overflow-hidden border border-sonara-border bg-sonara-surface">
        <div className="h-44 sm:h-56 w-full bg-sonara-elevated relative overflow-hidden">
          <img src={artist.bannerUrl || artist.avatarUrl || '/images/catalog-placeholder.svg'} alt="" className="w-full h-full object-cover opacity-50" />
          <div className="absolute inset-0 bg-gradient-to-t from-sonara-surface via-sonara-surface/40 to-transparent" />
        </div>
        <div className="px-6 pb-6 -mt-12 relative flex flex-col sm:flex-row sm:items-end gap-5">
          <img
            src={artist.avatarUrl || '/images/catalog-placeholder.svg'}
            alt={artist.name}
            className="w-28 h-28 rounded-full object-cover border-4 border-sonara-surface shrink-0 bg-sonara-elevated"
          />
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center gap-2 text-[12px] text-sonara-secondary">
              <BadgeCheck size={16} className="text-[#E5383B]" />
              <span>Nghệ sĩ đã xác minh</span>
            </div>
            <h1 className="text-[28px] sm:text-[40px] font-bold tracking-[-0.03em] leading-tight truncate">{artist.name}</h1>
            <p className="font-mono text-[13px] text-sonara-secondary">
              {formatCompactCount(followersCount)} người theo dõi · {songs.length} bài hát
            </p>
          </div>
          <div className="ui-actions shrink-0">
            <button type="button" className="ui-button" disabled={!songs.some(playableTrack)} onClick={() => queue(songs.filter(playableTrack))}>
              <Play size={16} fill="currentColor" /> Phát tất cả
            </button>
            <button type="button" className="ui-button ui-button-secondary" aria-pressed={followed.includes(id)} onClick={() => follow(id)}>
              {followed.includes(id) ? <UserCheck size={16} /> : <UserPlus size={16} />}
              {followed.includes(id) ? 'Đang theo dõi' : 'Theo dõi'}
            </button>
          </div>
        </div>
      </section>

      <section className="space-y-3">
        <SectionHeading title="Bài hát phổ biến" />
        <div className="p-2 rounded-[10px] bg-sonara-surface border border-sonara-border divide-y divide-sonara-border/50">
          {songs.slice(0, 10).map((song, index) => <TrackRow key={song.id} song={song} index={index} onPlay={() => play(song)} />)}
        </div>
      </section>

      {releases.length > 0 && (
        <section className="space-y-3">
          <SectionHeading title="Đĩa nhạc & Bản phát hành" />
          <div className="ui-grid">
            {releases.map(a => <ContentCard key={a.id} to={`/album/${a.id}`} title={a.title} subtitle={a.year} image={a.coverUrl} />)}
          </div>
        </section>
      )}

      <section className="ui-panel space-y-2">
        <SectionHeading title="Giới thiệu" />
        <p className="text-[14px] text-sonara-secondary leading-relaxed max-w-3xl">
          {artist.biography || `${artist.name} là nghệ sĩ đang phát hành tác phẩm trên nền tảng âm nhạc Sonara.`}
        </p>
      </section>

      {similarArtists.length > 0 && (
        <section className="space-y-3">
          <SectionHeading title="Fan cũng nghe" />
          <div className="ui-grid">
            {similarArtists.map(a => <ContentCard key={a.id} to={`/artist/${a.id}`} title={a.name} subtitle="Nghệ sĩ" image={a.avatarUrl} round />)}
          </div>
        </section>
      )}
    </div>
  );
}
