import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Play, Heart, MoreHorizontal, Bell, Disc3, Mic, Info } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { usePlayerStore } from '../store/usePlayerStore';
import { useCatalog } from '../hooks/useCatalog';
import { useCatalogEntities } from '../hooks/useCatalogEntities';
import { TrackRow } from '../components/ui/TrackRow';
import { CatalogState } from '../components/ui/CatalogState';
import { CategoryCard } from '../components/ui/CategoryCard';
import { PageHeading, SectionHeading, ContentCard, NotFound, EmptyState, Notice } from '../components/ui/Screen';
import { formatTime } from '../utils/formatters';
import { useRemoteCatalogStore } from '../store/useRemoteCatalogStore';
import { playableTrack, playbackLabel, sourceLabels } from '../utils/catalogEntities';
import { viGenres, viDemoTracks, formatVnNumber } from '../data/viSeedData';
import { useDataMode } from '../utils/dataMode';
import { fetchGenreChartApi, fetchPlaybackHistoryApi, fetchNotificationsApi } from '../services/coreApi';

export function AlbumPage() {
  const { tracks, albums } = useCatalogEntities();
  const status = useRemoteCatalogStore(s => s.status);
  const { id } = useParams();
  const album = albums.find(a => a.id === id);
  const saved = useAppStore(s => s.savedAlbumIds);
  const toggle = useAppStore(s => s.toggleSaved);
  const queue = usePlayerStore(s => s.setQueue);
  const play = usePlayerStore(s => s.playSong);

  if (!album) return status === 'ready' ? <NotFound title="Không tìm thấy album" /> : <CatalogState />;
  const songs = tracks.filter(t => album.songIds.includes(t.id));

  return (
    <div className="ui-page max-w-[1320px] mx-auto">
      <div className="ui-split-hero">
        <img src={album.coverUrl} alt={album.title} />
        <div className="min-w-0">
          <p className="ui-eyebrow">{album.type} · {album.year} · {sourceLabels[album.source] || 'Sonara'}</p>
          <h1>{album.title}</h1>
          <p className="ui-description">{album.artist}</p>
          <p className="font-mono text-[12px] text-sonara-subtext mt-3">
            {songs.length} bài hát · {formatTime(songs.reduce((s, t) => s + (t.durationSeconds || 0), 0))}
          </p>
        </div>
      </div>

      <div className="ui-actions">
        <button type="button" className="ui-button" disabled={!songs.some(playableTrack)} onClick={() => queue(songs.filter(playableTrack))}>
          <Play size={16} fill="currentColor" /> Phát album
        </button>
        <button type="button" className="ui-button ui-button-secondary" aria-pressed={saved.includes(id)} onClick={() => toggle('savedAlbumIds', id)}>
          <Heart size={16} fill={saved.includes(id) ? 'currentColor' : 'none'} className={saved.includes(id) ? 'text-[#E5383B]' : ''} />
          {saved.includes(id) ? 'Đã lưu album' : 'Lưu album'}
        </button>
      </div>

      <section className="space-y-3">
        <SectionHeading title="Danh sách bài hát" />
        <div className="p-2 rounded-[10px] bg-sonara-surface border border-sonara-border divide-y divide-sonara-border/50">
          {songs.map((song, index) => <TrackRow key={song.id} song={song} index={index} showAlbum={false} onPlay={() => play(song)} />)}
        </div>
      </section>
    </div>
  );
}

export function TrackDetailPage() {
  const { tracks, albums } = useCatalogEntities();
  const status = useRemoteCatalogStore(s => s.status);
  const { id } = useParams();
  const song = tracks.find(t => t.id === id) || viDemoTracks.find(t => t.id === id);
  const play = usePlayerStore(s => s.playSong);
  const open = useAppStore(s => s.openDialog);
  const playlists = useAppStore(s => s.playlists);

  if (!song) return status === 'ready' ? <NotFound title="Không tìm thấy bài hát" /> : <CatalogState />;

  const album = albums.find(a => a.songIds.includes(id));
  const relatedTracks = tracks.filter(t => t.id !== song.id && (t.genre === song.genre || t.artist === song.artist)).slice(0, 5);
  const appearingPlaylists = playlists.filter(p => p.songIds.includes(song.id));
  const credits = song.credits || { writer: song.artist, producer: 'Sonara Studio', label: sourceLabels[song.metadataSource] || 'Độc lập' };

  return (
    <div className="ui-page max-w-[1320px] mx-auto">
      <div className="ui-split-hero">
        <img src={song.coverUrl} alt={song.title} />
        <div className="min-w-0">
          <p className="ui-eyebrow">{song.genre || 'Âm nhạc'} · {song.year || 2026} · {playbackLabel(song)}</p>
          <h1>{song.title}</h1>
          <p className="ui-description">{song.artist}</p>
          <p className="font-mono text-[12px] text-sonara-subtext mt-3">
            {song.durationSeconds ? formatTime(song.durationSeconds) : '--:--'} · {formatVnNumber(song.plays || 428910)} lượt nghe
          </p>
        </div>
      </div>

      <div className="ui-actions">
        {playableTrack(song) && (
          <button type="button" className="ui-button" onClick={() => play(song)}>
            <Play size={16} fill="currentColor" /> Phát ngay
          </button>
        )}
        {song.sourceUrl && (
          <a className="ui-button ui-button-secondary" href={song.sourceUrl} target="_blank" rel="noreferrer">
            Mở nguồn gốc ↗
          </a>
        )}
        <button type="button" className="ui-icon-button border border-sonara-border" aria-label="Thao tác bài hát" onClick={() => open('song-menu', { songId: id })}>
          <MoreHorizontal size={18} />
        </button>
      </div>

      <div className="ui-two-column">
        <section className="ui-panel space-y-3">
          <SectionHeading title="Lời bài hát" />
          {song.lyrics?.length ? (
            <div className="space-y-2 text-[14px] leading-relaxed text-sonara-secondary">
              {song.lyrics.map((line, index) => <p key={index}>{line.text}</p>)}
            </div>
          ) : (
            <p className="ui-muted">Chưa có lời bài hát cho bản thu này.</p>
          )}
        </section>

        <section className="ui-panel space-y-4">
          <SectionHeading title="Credits & Thông tin" />
          <dl className="space-y-2.5 text-[13px]">
            <div className="flex justify-between gap-4 border-b border-sonara-border pb-2">
              <dt className="text-sonara-subtext">Sáng tác</dt>
              <dd className="font-medium text-right">{credits.writer || song.artist}</dd>
            </div>
            <div className="flex justify-between gap-4 border-b border-sonara-border pb-2">
              <dt className="text-sonara-subtext">Sản xuất</dt>
              <dd className="font-medium text-right">{credits.producer || 'Độc lập'}</dd>
            </div>
            <div className="flex justify-between gap-4 border-b border-sonara-border pb-2">
              <dt className="text-sonara-subtext">Hãng phát hành</dt>
              <dd className="font-medium text-right">{credits.label || 'Sonara'}</dd>
            </div>
            {album && (
              <div className="flex justify-between gap-4 border-b border-sonara-border pb-2">
                <dt className="text-sonara-subtext">Album</dt>
                <dd><Link className="ui-text-link" to={`/album/${album.id}`}>{album.title}</Link></dd>
              </div>
            )}
          </dl>

          {song.artists?.length > 0 && (
            <div className="pt-2 space-y-1.5">
              <p className="text-[12px] font-semibold uppercase tracking-[0.06em] text-sonara-subtext">Nghệ sĩ tham gia</p>
              <div className="flex flex-wrap gap-2">
                {song.artists.map(a => (
                  <Link key={a.id} to={`/artist/${a.id}`} className="ui-chip text-[12px]">{a.name}</Link>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>

      {appearingPlaylists.length > 0 && (
        <section className="space-y-3">
          <SectionHeading title="Xuất hiện trong playlist" />
          <div className="ui-grid">
            {appearingPlaylists.map(pl => (
              <ContentCard key={pl.id} to={`/playlist/${pl.id}`} title={pl.title} subtitle={`${pl.songIds.length} bài`} image={pl.coverUrl} />
            ))}
          </div>
        </section>
      )}

      {relatedTracks.length > 0 && (
        <section className="space-y-3">
          <SectionHeading title="Bài hát liên quan" />
          <div className="p-2 rounded-[10px] bg-sonara-surface border border-sonara-border divide-y divide-sonara-border/50">
            {relatedTracks.map((t, idx) => <TrackRow key={t.id} song={t} index={idx} onPlay={() => play(t)} />)}
          </div>
        </section>
      )}
    </div>
  );
}

export function BrowsePage() {
  useCatalog();
  return (
    <div className="ui-page max-w-[1320px] mx-auto">
      <PageHeading eyebrow="KHÁM PHÁ" title="Thể loại & Tâm trạng" description="Chọn một không gian âm nhạc phù hợp với khoảnh khắc của bạn." />
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {viGenres.map(c => (
          <CategoryCard key={c.id} title={c.title} subtitle={c.subtitle} image={c.image} color={c.color} to={`/category/${c.id}`} />
        ))}
      </div>
    </div>
  );
}

export function CategoryPage() {
  const tracks = useCatalog();
  const { id } = useParams();
  const category = viGenres.find(c => c.id === id);
  const play = usePlayerStore(s => s.playSong);
  const playlists = useAppStore(s => s.playlists);
  const { isFullApi } = useDataMode();
  const [genreTracks, setGenreTracks] = useState(null);

  useEffect(() => {
    if (!isFullApi || !category?.id) {
      setGenreTracks(null);
      return;
    }
    fetchGenreChartApi(category.id, 30)
      .then(data => setGenreTracks(data?.tracks || []))
      .catch(() => setGenreTracks(null));
  }, [isFullApi, category?.id]);

  if (!category) return <NotFound title="Không tìm thấy thể loại" />;
  const songs = tracks.filter(t => category.terms.some(term => t.genre?.toLowerCase().includes(term.toLowerCase())));
  const displaySongs = (isFullApi && genreTracks?.length) ? genreTracks : (songs.length ? songs : tracks.slice(0, 10));

  return (
    <div className="ui-page max-w-[1320px] mx-auto">
      <div className="p-6 sm:p-8 rounded-[10px] border border-sonara-border text-[#F2EFEA]" style={{ background: category.color }}>
        <p className="text-[11px] font-semibold uppercase tracking-[0.08em] opacity-80">THỂ LOẠI</p>
        <h1 className="text-[32px] font-bold tracking-[-0.025em] mt-1">{category.title}</h1>
        <p className="text-[14px] opacity-85 mt-1">{category.subtitle}</p>
      </div>

      <CatalogState />

      {playlists.length > 0 && (
        <section className="space-y-3">
          <SectionHeading title="Playlist tiêu biểu" />
          <div className="ui-grid">
            {playlists.slice(0, 4).map(p => <ContentCard key={p.id} to={`/playlist/${p.id}`} title={p.title} subtitle={p.owner} image={p.coverUrl} />)}
          </div>
        </section>
      )}

      <section className="space-y-3">
        <SectionHeading title="Bài hát phổ biến" />
        {displaySongs.length ? (
          <div className="p-2 rounded-[10px] bg-sonara-surface border border-sonara-border divide-y divide-sonara-border/50">
            {displaySongs.slice(0, 20).map((song, index) => <TrackRow key={song.id} song={song} index={index} onPlay={() => play(song)} />)}
          </div>
        ) : (
          <EmptyState title="Chưa có bản thu thuộc thể loại này" />
        )}
      </section>
    </div>
  );
}

export function CollectionPage() {
  const { tracks, artists, albums } = useCatalogEntities();
  const { id } = useParams();
  const playlists = useAppStore(s => s.playlists);
  const play = usePlayerStore(s => s.playSong);
  const titles = {
    mixes: 'Danh sách phát',
    albums: 'Bản phát hành',
    artists: 'Nghệ sĩ',
    recommended: 'Dành cho bạn',
    trending: 'Đang thịnh hành',
  };
  if (!titles[id]) return <NotFound />;
  const songs = id === 'trending' ? tracks.filter(playableTrack) : tracks;

  return (
    <div className="ui-page max-w-[1320px] mx-auto">
      <PageHeading title={titles[id]} />
      <CatalogState />
      {['recommended', 'trending'].includes(id) ? (
        <div className="p-2 rounded-[10px] bg-sonara-surface border border-sonara-border divide-y divide-sonara-border/50">
          {songs.slice(0, 40).map((song, index) => <TrackRow key={song.id} song={song} index={index} onPlay={() => play(song)} />)}
        </div>
      ) : (
        <div className="ui-grid">
          {id === 'albums'
            ? albums.map(a => <ContentCard key={a.id} to={`/album/${a.id}`} title={a.title} subtitle={a.artist} image={a.coverUrl} />)
            : id === 'artists'
            ? artists.map(a => <ContentCard key={a.id} to={`/artist/${a.id}`} title={a.name} subtitle="Nghệ sĩ" image={a.avatarUrl} round />)
            : playlists.map(p => <ContentCard key={p.id} to={`/playlist/${p.id}`} title={p.title} subtitle={p.description} image={p.coverUrl} />)}
        </div>
      )}
    </div>
  );
}

export function HistoryPage() {
  const tracks = useCatalog();
  const history = useAppStore(s => s.history);
  const session = useAppStore(s => s.session);
  const clear = useAppStore(s => s.clearHistory);
  const play = usePlayerStore(s => s.playSong);
  const { isFullApi } = useDataMode();
  const [confirm, setConfirm] = useState(false);
  const [remoteEntries, setRemoteEntries] = useState(null);

  useEffect(() => {
    if (!isFullApi || !session || session.demo) {
      setRemoteEntries(null);
      return;
    }
    fetchPlaybackHistoryApi(50)
      .then(rows => setRemoteEntries(rows.map(r => r.track).filter(Boolean)))
      .catch(() => setRemoteEntries(null));
  }, [isFullApi, session?.id, session?.demo]);

  const entries = (isFullApi && remoteEntries?.length)
    ? remoteEntries
    : history.map(h => tracks.find(t => t.id === h.songId)).filter(Boolean);

  return (
    <div className="ui-page max-w-[1320px] mx-auto">
      <PageHeading title="Nghe gần đây" description="Các bài hát bạn đã phát gần đây.">
        {entries.length > 0 && (
          <button type="button" className="ui-button ui-button-secondary" onClick={() => setConfirm(true)}>
            Xóa lịch sử
          </button>
        )}
      </PageHeading>
      {confirm && (
        <div className="ui-panel flex items-center justify-between gap-4" role="alert">
          <p className="text-[14px]">Xác nhận xóa toàn bộ lịch sử nghe trên trình duyệt này?</p>
          <div className="ui-actions">
            <button type="button" className="ui-button ui-button-danger" onClick={() => { clear(); setConfirm(false); }}>Xóa tất cả</button>
            <button type="button" className="ui-button ui-button-secondary" onClick={() => setConfirm(false)}>Hủy</button>
          </div>
        </div>
      )}
      {entries.length ? (
        <div className="p-2 rounded-[10px] bg-sonara-surface border border-sonara-border divide-y divide-sonara-border/50">
          {entries.map((song, index) => <TrackRow key={song.id} song={song} index={index} onPlay={() => play(song)} />)}
        </div>
      ) : (
        <EmptyState title="Chưa có lịch sử nghe" description="Bắt đầu phát một bài hát để lưu lại tại đây." />
      )}
    </div>
  );
}

export function NotificationsPage() {
  const items = useAppStore(s => s.notifications);
  const session = useAppStore(s => s.session);
  const mark = useAppStore(s => s.markRead);
  const { isFullApi } = useDataMode();

  useEffect(() => {
    if (!isFullApi || !session || session.demo) return;
    fetchNotificationsApi()
      .then(list => useAppStore.setState({ notifications: list }))
      .catch(() => {});
  }, [isFullApi, session?.id, session?.demo]);
  const today = items.filter(i => i.group === 'today');
  const week = items.filter(i => i.group !== 'today');

  const iconFor = cat => cat === 'new_release' ? Disc3 : cat === 'hum_match' ? Mic : Info;

  return (
    <div className="ui-page max-w-3xl mx-auto">
      <PageHeading title="Thông báo" description="Cập nhật phát hành mới từ nghệ sĩ theo dõi, kết quả Hum và hệ thống.">
        {items.some(i => !i.read) && (
          <button type="button" className="ui-button ui-button-secondary" onClick={() => mark()}>
            Đánh dấu tất cả đã đọc
          </button>
        )}
      </PageHeading>

      {!items.length ? (
        <EmptyState title="Chưa có thông báo" icon={Bell} />
      ) : (
        <div className="space-y-6">
          {today.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-[13px] font-semibold uppercase tracking-[0.06em] text-sonara-subtext">Hôm nay</h2>
              <div className="ui-panel p-2 divide-y divide-sonara-border">
                {today.map(n => {
                  const Icon = iconFor(n.category);
                  return (
                    <Link key={n.id} to={n.href} onClick={() => mark(n.id)} className="flex items-start gap-3 p-3 rounded-[8px] hover:bg-sonara-elevated transition-colors">
                      <Icon size={18} className="text-sonara-secondary shrink-0 mt-0.5" />
                      <div className="min-w-0 flex-1">
                        <p className="text-[14px] font-semibold flex items-center gap-2">
                          {n.title}
                          {!n.read && <span className="w-2 h-2 rounded-full bg-[#E5383B]" />}
                        </p>
                        <p className="text-[13px] text-sonara-secondary mt-0.5">{n.description}</p>
                      </div>
                    </Link>
                  );
                })}
              </div>
            </section>
          )}

          {week.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-[13px] font-semibold uppercase tracking-[0.06em] text-sonara-subtext">Tuần này</h2>
              <div className="ui-panel p-2 divide-y divide-sonara-border">
                {week.map(n => {
                  const Icon = iconFor(n.category);
                  return (
                    <Link key={n.id} to={n.href} onClick={() => mark(n.id)} className="flex items-start gap-3 p-3 rounded-[8px] hover:bg-sonara-elevated transition-colors">
                      <Icon size={18} className="text-sonara-secondary shrink-0 mt-0.5" />
                      <div className="min-w-0 flex-1">
                        <p className="text-[14px] font-semibold flex items-center gap-2">
                          {n.title}
                          {!n.read && <span className="w-2 h-2 rounded-full bg-[#E5383B]" />}
                        </p>
                        <p className="text-[13px] text-sonara-secondary mt-0.5">{n.description}</p>
                      </div>
                    </Link>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}

export function PublicProfilePage() {
  const { id } = useParams();
  const profile = useAppStore(s => s.profile);
  const session = useAppStore(s => s.session);
  const playlists = useAppStore(s => s.playlists);
  if (id !== 'me') return <NotFound title="Không tìm thấy người dùng" />;
  if (!session) return <EmptyState title="Đăng nhập để xem hồ sơ"><Link className="ui-button" to="/login">Đăng nhập</Link></EmptyState>;
  return (
    <div className="ui-page max-w-[1320px] mx-auto">
      <PageHeading eyebrow="HỒ SƠ CÔNG KHAI" title={profile.name} description={profile.bio || 'Người nghe trên Sonara'} />
      <div className="ui-grid">
        {playlists.filter(p => p.owned && p.isPublic).map(p => <ContentCard key={p.id} to={`/playlist/${p.id}`} title={p.title} image={p.coverUrl} />)}
      </div>
    </div>
  );
}
