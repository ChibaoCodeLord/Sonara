import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Plus, FolderPlus, Grid2X2, List, Heart, Play, Folder, Search,
  Music2, Import, History, Flame, Mic, Trash2
} from 'lucide-react';
import { useAppStore } from '../context/useAppStore';
import { usePlayerStore } from '../context/usePlayerStore';
import { useCatalogEntities } from '../hooks/useCatalogEntities';
import { podcastsData, findEpisode } from '../data/catalog';
import { viPodcastShows } from '../data/viSeedData';
import { TrackRow } from '../components/ui/TrackRow';
import { PageHeading, SectionHeading, ContentCard, EmptyState } from '../components/ui/Screen';
import { apiRequest } from '../lib/apiClient';
import { formatTime } from '../utils/formatters';

const allShows = [...viPodcastShows, ...podcastsData];

export function LibraryPage() {
  const [params, setParams] = useSearchParams();
  const { tracks: songsData, artists: artistsData, albums: albumsData } = useCatalogEntities();
  const app = useAppStore();
  const navigate = useNavigate();
  const likedIds = usePlayerStore(s => s.likedSongIds);
  const artistIds = usePlayerStore(s => s.followedArtistIds);
  const play = usePlayerStore(s => s.playSong);
  const setQueue = usePlayerStore(s => s.setQueue);
  const toggleHumModal = usePlayerStore(s => s.toggleHumModal);

  const initialTab = params.get('tab') || 'all';
  const [filter, setFilter] = useState(initialTab);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('recent');
  const [view, setView] = useState('grid');
  const [folderId, setFolderId] = useState('');
  const [serverHumLogs, setServerHumLogs] = useState(null);
  const isApiSession = Boolean(app.session && !app.session.demo);

  useEffect(() => {
    const t = params.get('tab');
    if (t) setFilter(t);
  }, [params]);

  useEffect(() => {
    setServerHumLogs(null);
    if (filter !== 'hum' || !isApiSession) return;
    let active = true;
    apiRequest('/hum/history')
      .then(rows => {
        if (active && Array.isArray(rows)) setServerHumLogs(rows);
      })
      .catch(() => {
        if (active) setServerHumLogs([]);
      });
    return () => { active = false; };
  }, [filter, isApiSession, app.session?.id, app.session?.email]);

  const liked = songsData.filter(song => likedIds.includes(song.id));
  const normalize = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').toLowerCase();
  const match = value => normalize(value).includes(normalize(query));

  const playlists = app.playlists.filter(item =>
    item.id !== 'playlist_liked_songs' &&
    ((item.owned && app.session) || (app.savedPlaylistIds.includes(item.id) && (!item.owned || item.isPublic))) &&
    (!folderId || item.folderId === folderId) &&
    match(item.title)
  );
  if (sort === 'name') playlists.sort((a, b) => a.title.localeCompare(b.title, 'vi'));
  if (sort === 'tracks') playlists.sort((a, b) => b.songIds.length - a.songIds.length);

  const albums = albumsData.filter(item => app.savedAlbumIds.includes(item.id) && match(`${item.title} ${item.artist}`));
  const artists = artistsData.filter(item => artistIds.includes(item.id) && match(item.name));
  const shows = allShows.filter(item => app.followedShowIds.includes(item.id) && match(item.title));

  const chips = [
    { id: 'all', label: 'Tất cả' },
    { id: 'playlists', label: 'Playlist' },
    { id: 'liked', label: `Bài đã thích (${liked.length})` },
    { id: 'artists', label: 'Nghệ sĩ' },
    { id: 'albums', label: 'Album' },
    { id: 'podcasts', label: 'Podcast' },
    { id: 'hum', label: 'Lịch sử Hum' },
  ];

  const openCreate = () => app.openDialog(app.session ? 'playlist-editor' : 'signin', { folderId: folderId || null });
  const combinedHum = isApiSession
    ? (serverHumLogs || []).map(l => ({
        id: l.id,
        trackId: l.track?.id,
        title: l.track?.title || 'Chưa nhận diện rõ',
        artist: l.track?.artist || '',
        coverUrl: l.track?.cover_url,
        confidence: l.confidence,
        matchOffsetMs: l.match_offset_ms,
        at: l.created_at,
        audioSaved: l.audio_saved,
      }))
    : app.humHistory;

  return (
    <div className="ui-page max-w-[1320px] mx-auto">
      <PageHeading eyebrow="THƯ VIỆN CÁ NHÂN" title="Thư viện của bạn" description="Playlist, bài hát yêu thích, nghệ sĩ theo dõi và lịch sử nhận diện giai điệu.">
        <Link className="ui-button ui-button-secondary" to="/import"><Import size={16} />Nhập từ YouTube</Link>
        <button type="button" className="ui-button" onClick={openCreate}><Plus size={16} />Tạo playlist</button>
        <button type="button" className="ui-icon-button border border-sonara-border" aria-label="Tạo thư mục" onClick={() => app.openDialog(app.session ? 'folder' : 'signin')}>
          <FolderPlus size={17} />
        </button>
      </PageHeading>

      <nav className="ui-actions gap-5" aria-label="Hoạt động thư viện">
        <Link className="ui-text-link" to="/history"><History size={15} />Nghe gần đây</Link>
        <Link className="ui-text-link" to="/activity"><Flame size={15} />Thống kê nghe nhạc</Link>
      </nav>

      <div className="ui-actions" aria-label="Bộ lọc thư viện">
        {chips.map(chip => (
          <button
            type="button"
            className="ui-chip"
            key={chip.id}
            aria-pressed={filter === chip.id}
            onClick={() => {
              setFilter(chip.id);
              setFolderId('');
              setParams(chip.id === 'all' ? {} : { tab: chip.id }, { replace: true });
            }}
          >
            {chip.label}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap gap-3 items-center">
        <label className="relative flex-1 min-w-[200px]">
          <Search size={16} className="absolute left-3 top-3.5 text-sonara-subtext" />
          <input className="ui-field pl-9" aria-label="Tìm trong thư viện" placeholder="Tìm trong thư viện của bạn…" value={query} onChange={e => setQuery(e.target.value)} />
        </label>
        <select id="library-sort" aria-label="Sắp xếp" className="ui-field w-auto" value={sort} onChange={e => setSort(e.target.value)}>
          <option value="recent">Gần đây</option>
          <option value="name">Tên A–Z</option>
          <option value="tracks">Số bài hát</option>
        </select>
        <div className="ui-actions gap-1">
          <button type="button" aria-label="Dạng lưới" aria-pressed={view === 'grid'} className={`ui-icon-button ${view === 'grid' ? 'bg-sonara-elevated text-sonara-text' : ''}`} onClick={() => setView('grid')}>
            <Grid2X2 size={17} />
          </button>
          <button type="button" aria-label="Dạng danh sách" aria-pressed={view === 'list'} className={`ui-icon-button ${view === 'list' ? 'bg-sonara-elevated text-sonara-text' : ''}`} onClick={() => setView('list')}>
            <List size={17} />
          </button>
        </div>
      </div>

      {(filter === 'all' || filter === 'playlists') && app.folders.length > 0 && (
        <div className="ui-actions">
          <button type="button" className="ui-chip" aria-pressed={!folderId} onClick={() => setFolderId('')}>Tất cả thư mục</button>
          {app.folders.map(folder => (
            <button type="button" key={folder.id} className="ui-chip" aria-pressed={folderId === folder.id} onClick={() => setFolderId(folder.id)}>
              <Folder size={14} />{folder.title}
            </button>
          ))}
        </div>
      )}

      {(filter === 'all' || filter === 'liked') && !folderId && (
        <section>
          <div className="ui-panel ui-liked-hero">
            <div className="w-14 h-14 rounded-[10px] bg-[#E5383B] flex items-center justify-center text-white shrink-0">
              <Heart fill="currentColor" size={24} />
            </div>
            <div className="flex-1 min-w-0">
              <Link to="/playlist/playlist_liked_songs"><h2 className="hover:underline">Bài hát yêu thích</h2></Link>
              <p className="font-mono text-[13px] text-sonara-secondary mt-1">{liked.length} bài hát</p>
            </div>
            <button type="button" className="ui-button" disabled={!liked.length} onClick={() => setQueue(liked)}>
              <Play size={16} fill="currentColor" /> Phát tất cả
            </button>
          </div>
          {filter === 'liked' && (
            <div className="p-2 mt-4 rounded-[10px] bg-sonara-surface border border-sonara-border divide-y divide-sonara-border/50">
              {liked.filter(item => match(`${item.title} ${item.artist}`)).map((song, index) => (
                <TrackRow song={song} index={index} key={song.id} onPlay={() => play(song)} />
              ))}
              {!liked.length && <EmptyState title="Chưa có bài hát yêu thích" description="Nhấn trái tim bên cạnh bài hát để lưu vào đây." />}
            </div>
          )}
        </section>
      )}

      {(filter === 'all' || filter === 'playlists') && (
        <section className="space-y-3">
          <SectionHeading title="Playlist"><span className="font-mono text-[12px] text-sonara-subtext">{playlists.length} playlist</span></SectionHeading>
          {playlists.length ? (
            view === 'grid' ? (
              <div className="ui-grid">
                {playlists.map(item => (
                  <ContentCard key={item.id} to={`/playlist/${item.id}`} title={item.title} image={item.coverUrl} subtitle={`${item.songIds.length} bài · ${item.owned ? 'Của bạn' : item.owner}`} />
                ))}
              </div>
            ) : (
              <div className="ui-panel p-2 divide-y divide-sonara-border">
                {playlists.map(item => (
                  <Link key={item.id} to={`/playlist/${item.id}`} className="ui-list-item px-2">
                    <img src={item.coverUrl} alt="" />
                    <div><h3>{item.title}</h3><p>{item.songIds.length} bài · {item.owner}</p></div>
                  </Link>
                ))}
              </div>
            )
          ) : (
            <EmptyState title="Chưa có playlist nào" description="Tạo playlist đầu tiên để gom những bài hát hợp gu.">
              <button type="button" className="ui-button" onClick={openCreate}>Tạo playlist</button>
            </EmptyState>
          )}
        </section>
      )}

      {(filter === 'all' || filter === 'albums') && (
        <section className="space-y-3">
          <SectionHeading title="Album đã lưu" to="/collection/albums" />
          {albums.length ? (
            <div className="ui-grid">{albums.map(item => <ContentCard key={item.id} to={`/album/${item.id}`} title={item.title} subtitle={item.artist} image={item.coverUrl} />)}</div>
          ) : filter === 'albums' && (
            <EmptyState title="Chưa có album đã lưu" description="Mở một album và chọn Lưu album.">
              <Link className="ui-button" to="/collection/albums">Khám phá album</Link>
            </EmptyState>
          )}
        </section>
      )}

      {(filter === 'all' || filter === 'artists') && (
        <section className="space-y-3">
          <SectionHeading title="Nghệ sĩ đang theo dõi" to="/collection/artists" />
          {artists.length ? (
            <div className="ui-grid">
              {artists.map(item => (
                <button key={item.id} type="button" className="ui-content-card text-left" onClick={() => navigate(`/artist/${item.id}`)}>
                  <div className="ui-card-art rounded-full"><img src={item.avatarUrl} alt="" /></div>
                  <h3>{item.name}</h3>
                  <p>Nghệ sĩ</p>
                </button>
              ))}
            </div>
          ) : (
            <EmptyState title="Chưa theo dõi nghệ sĩ nào" />
          )}
        </section>
      )}

      {(filter === 'all' || filter === 'podcasts') && (
        <section className="space-y-3">
          <SectionHeading title="Podcast của bạn" to="/podcasts" />
          {shows.length ? (
            <div className="ui-grid">{shows.map(show => <ContentCard key={show.id} to={`/show/${show.id}`} title={show.title} subtitle={show.author} image={show.coverUrl} />)}</div>
          ) : filter === 'podcasts' && (
            <EmptyState title="Chưa theo dõi podcast nào"><Link className="ui-button" to="/podcasts">Khám phá podcast</Link></EmptyState>
          )}
          {app.savedEpisodeIds.length > 0 && (
            <div className="ui-panel p-3 divide-y divide-sonara-border">
              <SectionHeading title="Tập đã lưu" />
              {app.savedEpisodeIds.map(id => {
                const episode = findEpisode(id);
                return episode && (
                  <Link key={id} className="ui-list-item" to={`/episode/${id}`}>
                    <Music2 size={18} />
                    <div><h3>{episode.title}</h3><p>{episode.show.title}</p></div>
                  </Link>
                );
              })}
            </div>
          )}
        </section>
      )}

      {filter === 'hum' && (
        <section className="space-y-4">
          <SectionHeading title="Lịch sử Hum to Search">
            <div className="ui-actions">
              {combinedHum.length > 0 && (
                <button type="button" onClick={() => { app.clearHumHistory(); setServerHumLogs([]); }} className="ui-button ui-button-secondary">
                  Xóa tất cả
                </button>
              )}
              <button type="button" onClick={() => toggleHumModal(true)} className="ui-button">
                <Mic size={15} /> Hum ngay
              </button>
            </div>
          </SectionHeading>

          {combinedHum.length ? (
            <div className="ui-panel p-2 divide-y divide-sonara-border">
              {combinedHum.map(entry => {
                const track = songsData.find(t => t.id === entry.trackId);
                return (
                  <div key={entry.id} className="flex items-center gap-3 p-2.5">
                    <img src={entry.coverUrl || '/images/catalog-placeholder.svg'} alt="" className="w-11 h-11 rounded-[6px] object-cover shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="text-[14px] font-semibold truncate">{entry.title}</p>
                      <p className="text-[12px] text-sonara-secondary truncate">
                        {entry.artist}
                        {Number.isFinite(entry.confidence) && <span className="font-mono"> · Điểm tương đồng {entry.confidence}/100</span>}
                        {entry.matchOffsetMs ? ` · Đoạn ${formatTime(Math.round(entry.matchOffsetMs / 1000))}` : ''}
                      </p>
                    </div>
                    {track && (
                      <button type="button" onClick={() => play(track)} className="ui-icon-button" aria-label={`Phát ${entry.title}`}>
                        <Play size={16} fill="currentColor" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => { app.removeHumHistory(entry.id); setServerHumLogs(s => Array.isArray(s) ? s.filter(x => x.id !== entry.id) : s); }}
                      className="ui-icon-button hover:text-sonara-error"
                      aria-label="Xóa lần hum này"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            <EmptyState title="Chưa có lịch sử nhận diện giai điệu" description="Thử ngân nga một đoạn điệp khúc — kết quả tìm kiếm sẽ lưu tại đây nếu bạn cho phép." icon={Mic}>
              <button type="button" className="ui-button" onClick={() => toggleHumModal(true)}>Thử Hum to Search</button>
            </EmptyState>
          )}
        </section>
      )}
    </div>
  );
}
