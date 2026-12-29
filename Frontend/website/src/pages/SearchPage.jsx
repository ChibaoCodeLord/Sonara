import React, { useEffect, useState } from 'react';
import { useSearchParams, useNavigate, Link } from 'react-router-dom';
import { Search, X, Mic, Clock, Play } from 'lucide-react';
import { usePlayerStore } from '../store/usePlayerStore';
import { useCatalogEntities } from '../hooks/useCatalogEntities';
import { TrackRow } from '../components/ui/TrackRow';
import { useAppStore } from '../store/useAppStore';
import { podcastsData, publicUsers } from '../data/catalog';
import { viGenres, viPodcastShows } from '../data/viSeedData';
import { CatalogState } from '../components/ui/CatalogState';
import { ContentCard } from '../components/ui/Screen';
import { CategoryCard } from '../components/ui/CategoryCard';
import { playableTrack } from '../utils/catalogEntities';
import { useDataMode } from '../utils/dataMode';
import { apiRequest } from '../utils/apiClient';
import { fetchSearchSuggestionsApi, fetchSearchHistoryApi } from '../services/coreApi';

const normalize = value =>
  value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();

export function SearchPage() {
  const [searchParams] = useSearchParams();
  const initialQuery = searchParams.get('q') || '';
  return <SearchPageContent key={initialQuery} initialQuery={initialQuery} />;
}

function SearchPageContent({ initialQuery }) {
  const { tracks: songsData, artists: artistsData, albums: albumsData } = useCatalogEntities();
  const [, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const playSong = usePlayerStore(s => s.playSong);
  const toggleHumModal = usePlayerStore(s => s.toggleHumModal);
  const playlists = useAppStore(s => s.playlists);
  const recentSearches = useAppStore(s => s.searchHistory);
  const addSearchHistory = useAppStore(s => s.addSearchHistory);
  const removeSearchHistory = useAppStore(s => s.removeSearchHistory);
  const clearSearchHistory = useAppStore(s => s.clearSearchHistory);

  const { isFullApi } = useDataMode();
  const session = useAppStore(s => s.session);
  const [query, setDraftQuery] = useState(initialQuery);
  const [activeFilter, setActiveFilter] = useState('all');
  const [remoteSuggestions, setRemoteSuggestions] = useState([]);

  useEffect(() => {
    if (!isFullApi || !session || session.demo) return;
    fetchSearchHistoryApi()
      .then(items => { if (items.length) useAppStore.setState({ searchHistory: items }); })
      .catch(() => {});
  }, [isFullApi, session?.id, session?.demo]);

  useEffect(() => {
    if (!isFullApi || !query.trim() || initialQuery) {
      setRemoteSuggestions([]);
      return;
    }
    const timer = window.setTimeout(() => {
      fetchSearchSuggestionsApi(query)
        .then(items => setRemoteSuggestions(items.slice(0, 6)))
        .catch(() => setRemoteSuggestions([]));
    }, 220);
    return () => window.clearTimeout(timer);
  }, [isFullApi, query, initialQuery]);

  const commitQuery = value => {
    setDraftQuery(value);
    if (value.trim()) {
      addSearchHistory(value.trim());
      if (isFullApi) {
        apiRequest(`/search?q=${encodeURIComponent(value.trim())}`).catch(() => {});
      }
    }
    setSearchParams(value ? { q: value } : {}, { replace: true });
  };

  const qNorm = normalize(query.trim());
  const matches = text => normalize(text || '').includes(qNorm);

  const filteredSongs = songsData.filter(song => matches(`${song.title} ${song.artist} ${song.genre || ''}`));
  const filteredArtists = artistsData.filter(artist => matches(artist.name));
  const filteredAlbums = albumsData.filter(item => matches(`${item.title} ${item.artist}`));
  const filteredPlaylists = playlists.filter(item => matches(`${item.title} ${item.description || ''}`));
  const filteredPodcasts = [...viPodcastShows, ...podcastsData].filter(item => matches(`${item.title} ${item.author}`));
  const filteredProfiles = publicUsers.filter(item => matches(item.name));

  const visible = type => activeFilter === 'all' || activeFilter === type;
  const hasResults =
    (visible('songs') && filteredSongs.length) ||
    (visible('artists') && filteredArtists.length) ||
    (visible('albums') && filteredAlbums.length) ||
    (visible('playlists') && filteredPlaylists.length) ||
    (visible('podcasts') && filteredPodcasts.length) ||
    (visible('profiles') && filteredProfiles.length);

  const topResult = filteredSongs[0] || null;
  const labels = { all: 'Tất cả', songs: 'Bài hát', artists: 'Nghệ sĩ', albums: 'Album', playlists: 'Playlist', podcasts: 'Podcast' };

  const liveSuggestions = query.trim() && !initialQuery
    ? (isFullApi && remoteSuggestions.length ? remoteSuggestions : filteredSongs.slice(0, 4).map(s => s.title))
    : [];

  return (
    <div className="ui-page max-w-[1320px] mx-auto pb-16">
      <CatalogState />

      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-[28px] font-bold tracking-[-0.025em]">Tìm kiếm</h1>
          <nav className="ui-actions" aria-label="Khám phá nhanh">
            <Link className="ui-text-link" to="/youtube">Kho nhạc</Link>
            <Link className="ui-text-link" to="/browse">Thể loại</Link>
            <Link className="ui-text-link" to="/charts">Bảng xếp hạng</Link>
            <Link className="ui-text-link" to="/podcasts">Podcast</Link>
          </nav>
        </div>

        <div className="relative max-w-2xl">
          <Search size={18} strokeWidth={1.5} className="absolute left-4 top-1/2 -translate-y-1/2 text-sonara-subtext" />
          <input
            type="text"
            aria-label="Từ khóa tìm kiếm"
            value={query}
            onChange={e => setDraftQuery(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') commitQuery(query); }}
            placeholder="Bạn muốn nghe bài hát, nghệ sĩ hay lời bài hát nào?"
            className="w-full h-12 pl-11 pr-28 rounded-[10px] bg-sonara-surface border border-sonara-border focus:border-[#E5383B] focus:outline-none text-[14px] text-sonara-text placeholder:text-sonara-subtext"
          />

          <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
            {query && (
              <button
                type="button"
                aria-label="Xóa từ khóa"
                onClick={() => commitQuery('')}
                className="p-2 text-sonara-secondary hover:text-sonara-text rounded-[8px]"
              >
                <X size={16} />
              </button>
            )}
            <button
              type="button"
              onClick={() => toggleHumModal(true)}
              className="h-8 px-2.5 rounded-[8px] bg-[#E5383B] hover:bg-[#F04F52] text-white text-[12px] font-semibold inline-flex items-center gap-1"
              title="Tìm bằng Hum Search"
            >
              <Mic size={14} /> Hum
            </button>
          </div>
        </div>

        {/* Live keyword chips when typing */}
        {liveSuggestions.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {liveSuggestions.map(item => (
              <button key={item} type="button" onClick={() => commitQuery(item)} className="ui-chip text-[12px]">
                <Search size={12} /> {item}
              </button>
            ))}
          </div>
        )}
      </div>

      {!query.trim() ? (
        <div className="space-y-8">
          {recentSearches.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-[14px] font-semibold text-sonara-secondary flex items-center gap-2">
                  <Clock size={15} /> Tìm kiếm gần đây
                </h2>
                <button type="button" onClick={clearSearchHistory} className="ui-text-link text-[12px]">
                  Xóa tất cả
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {recentSearches.map(term => (
                  <div key={term} className="inline-flex items-center gap-1.5 pl-3 pr-1.5 py-1.5 rounded-[10px] bg-sonara-surface border border-sonara-border text-[13px]">
                    <button type="button" onClick={() => commitQuery(term)} className="hover:underline">{term}</button>
                    <button type="button" aria-label={`Xóa ${term}`} onClick={() => removeSearchHistory(term)} className="p-1 text-sonara-subtext hover:text-sonara-text">
                      <X size={13} />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="space-y-4">
            <h2 className="text-[20px] font-bold tracking-[-0.02em]">Duyệt theo thể loại</h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
              {viGenres.map(cat => (
                <CategoryCard
                  key={cat.id}
                  title={cat.title}
                  subtitle={cat.subtitle}
                  image={cat.image}
                  color={cat.color}
                  to={`/category/${cat.id}`}
                />
              ))}
            </div>
          </section>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-2">
            {Object.keys(labels).map(f => (
              <button key={f} type="button" aria-pressed={activeFilter === f} onClick={() => setActiveFilter(f)} className="ui-chip">
                {labels[f]}
              </button>
            ))}
          </div>

          {/* Top Result Large Card + Top Songs */}
          {activeFilter === 'all' && topResult && (
            <div className="grid lg:grid-cols-12 gap-6">
              <div className="lg:col-span-4 space-y-3">
                <h2 className="text-[16px] font-bold">Kết quả hàng đầu</h2>
                <div className="p-5 rounded-[10px] bg-sonara-surface border border-sonara-border space-y-4">
                  <img src={topResult.coverUrl || '/images/catalog-placeholder.svg'} alt={topResult.title} className="w-24 h-24 rounded-[6px] object-cover" />
                  <div className="space-y-1">
                    <Link to={`/track/${topResult.id}`} className="text-[20px] font-bold hover:underline block truncate">
                      {topResult.title}
                    </Link>
                    <p className="text-[14px] text-sonara-secondary">{topResult.artist} · Bài hát</p>
                  </div>
                  {playableTrack(topResult) && (
                    <button type="button" onClick={() => playSong(topResult)} className="ui-button">
                      <Play size={16} fill="currentColor" /> Phát ngay
                    </button>
                  )}
                </div>
              </div>

              <div className="lg:col-span-8 space-y-3">
                <h2 className="text-[16px] font-bold">Bài hát phù hợp</h2>
                <div className="p-2 rounded-[10px] bg-sonara-surface border border-sonara-border divide-y divide-sonara-border/50">
                  {filteredSongs.slice(0, 4).map((song, idx) => (
                    <TrackRow key={song.id} song={song} index={idx} showAlbum={false} onPlay={() => playSong(song)} />
                  ))}
                </div>
              </div>
            </div>
          )}

          {visible('songs') && filteredSongs.length > 0 && (activeFilter !== 'all' || filteredSongs.length > 4) && (
            <section className="space-y-3">
              <h2 className="text-[16px] font-bold">Danh sách bài hát ({filteredSongs.length})</h2>
              <div className="p-2 rounded-[10px] bg-sonara-surface border border-sonara-border divide-y divide-sonara-border/50">
                {filteredSongs.slice(0, 30).map((song, idx) => (
                  <TrackRow key={song.id} song={song} index={idx} onPlay={() => playSong(song)} />
                ))}
              </div>
            </section>
          )}

          {visible('artists') && filteredArtists.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-[16px] font-bold">Nghệ sĩ ({filteredArtists.length})</h2>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {filteredArtists.slice(0, 12).map(artist => (
                  <button key={artist.id} type="button" onClick={() => navigate(`/artist/${artist.id}`)} className="flex items-center gap-3 p-3 rounded-[10px] bg-sonara-surface border border-sonara-border text-left hover:bg-sonara-elevated transition-colors">
                    <img src={artist.avatarUrl} alt="" className="w-12 h-12 rounded-full object-cover shrink-0" />
                    <div className="min-w-0">
                      <p className="font-semibold text-[14px] truncate">{artist.name}</p>
                      <p className="text-[12px] text-sonara-secondary">Nghệ sĩ</p>
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}

          {visible('albums') && filteredAlbums.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-[16px] font-bold">Album ({filteredAlbums.length})</h2>
              <div className="ui-grid">{filteredAlbums.slice(0, 10).map(item => <ContentCard key={item.id} to={`/album/${item.id}`} title={item.title} subtitle={item.artist} image={item.coverUrl} />)}</div>
            </section>
          )}

          {visible('playlists') && filteredPlaylists.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-[16px] font-bold">Playlist</h2>
              <div className="ui-grid">{filteredPlaylists.map(item => <ContentCard key={item.id} to={`/playlist/${item.id}`} title={item.title} subtitle={item.owner} image={item.coverUrl} />)}</div>
            </section>
          )}

          {visible('podcasts') && filteredPodcasts.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-[16px] font-bold">Podcast</h2>
              <div className="ui-grid">{filteredPodcasts.map(item => <ContentCard key={item.id} to={`/show/${item.id}`} title={item.title} subtitle={item.author} image={item.coverUrl} />)}</div>
            </section>
          )}

          {!hasResults && (
            <div role="status" className="py-16 text-center space-y-4">
              <p className="text-sonara-secondary">Không tìm thấy kết quả khớp với “{query}”.</p>
              <button type="button" onClick={() => toggleHumModal(true)} className="ui-button">
                <Mic size={16} /> Thử tìm bằng cách ngân nga giai điệu
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
