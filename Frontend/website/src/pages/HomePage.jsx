import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Play, Pause, Mic, ArrowRight } from 'lucide-react';
import { useCatalogEntities } from '../hooks/useCatalogEntities';
import { useRemoteCatalogStore } from '../context/useRemoteCatalogStore';
import { useAppStore } from '../context/useAppStore';
import { usePlayerStore } from '../context/usePlayerStore';
import { SectionHeading, ContentCard } from '../components/ui/Screen';
import { CatalogState } from '../components/ui/CatalogState';
import { YouTubeTrackCard } from '../components/ui/YouTubeTrackCard';
import { SkeletonCard } from '../components/ui/DesignPrimitives';
import { playableTrack } from '../utils/catalogEntities';
import { viDemoTracks, viEditorialFeatured } from '../data/viSeedData';
import { apiRequest } from '../lib/apiClient';

function greetingByHour() {
  const h = new Date().getHours();
  if (h < 12) return 'Chào buổi sáng';
  if (h < 18) return 'Chào buổi chiều';
  return 'Chào buổi tối';
}

export function HomePage() {
  const { tracks, albums, artists } = useCatalogEntities();
  const status = useRemoteCatalogStore(s => s.status);
  const app = useAppStore();
  const currentSong = usePlayerStore(s => s.currentSong);
  const isPlaying = usePlayerStore(s => s.isPlaying);
  const playSong = usePlayerStore(s => s.playSong);
  const setQueue = usePlayerStore(s => s.setQueue);
  const togglePlay = usePlayerStore(s => s.togglePlay);
  const toggleHumModal = usePlayerStore(s => s.toggleHumModal);

  const [homeBanner, setHomeBanner] = useState(viEditorialFeatured);

  useEffect(() => {
    apiRequest('/home-layout')
      .then(data => {
        if (data?.featured_banner?.title) {
          setHomeBanner(prev => ({
            ...prev,
            eyebrow: data.featured_banner.eyebrow || prev.eyebrow,
            title: data.featured_banner.title,
            description: data.featured_banner.description || prev.description,
          }));
        }
      })
      .catch(() => {});
  }, []);

  const audio = React.useMemo(() => {
    const playable = tracks.filter(playableTrack);
    return playable.length ? playable : viDemoTracks;
  }, [tracks]);

  // "Nghe tiếp": prioritize recent history, fallback to top tracks (6 compact horizontal tiles)
  const continueTracks = React.useMemo(() => {
    const fromHistory = app.history.map(h => audio.find(t => t.id === h.songId)).filter(Boolean);
    const merged = [...fromHistory, ...audio.filter(t => !fromHistory.some(x => x.id === t.id))];
    return merged.slice(0, 6);
  }, [app.history, audio]);

  const forYouTracks = React.useMemo(() => audio.slice(0, 8), [audio]);
  const newReleaseTracks = React.useMemo(() => [...audio].reverse().slice(0, 8), [audio]);
  const vnChartTracks = React.useMemo(() => {
    const vn = audio.filter(t => t.region === 'VN');
    return (vn.length >= 5 ? vn : audio).slice(0, 8);
  }, [audio]);
  const featuredArtists = React.useMemo(() => {
    return artists.filter(a => a.avatarUrl && !a.avatarUrl.includes('placeholder')).slice(0, 10);
  }, [artists]);

  const isLoading = status === 'loading' && tracks.length === 0;

  return (
    <div className="ui-page max-w-[1320px] mx-auto space-y-8">
      {/* Greeting + Quick Hum Entry */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[28px] sm:text-[32px] font-bold tracking-[-0.025em]">
            {greetingByHour()}{app.session ? `, ${app.profile.name}` : ''}
          </h1>
          <p className="text-[14px] text-sonara-secondary mt-1">
            Ngân nga một đoạn, Sonara tìm ra bài hát — hoặc chọn ngay một giai điệu quen thuộc.
          </p>
        </div>
        <button type="button" onClick={() => toggleHumModal(true)} className="ui-button">
          <Mic size={16} strokeWidth={1.75} /> Tìm bằng tiếng ngân nga
        </button>
      </div>

      <CatalogState />

      {/* 1. "Nghe tiếp" — 6 compact horizontal cards, click to play immediately */}
      <section aria-label="Nghe tiếp" className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {continueTracks.map((track, idx) => {
            const active = currentSong?.id === track.id;
            return (
              <button
                key={track.id}
                type="button"
                onClick={() => (active ? togglePlay() : setQueue(continueTracks, idx))}
                className={`group flex items-center gap-3 p-2 rounded-[10px] border text-left transition-colors ${
                  active
                    ? 'bg-sonara-elevated border-sonara-borderLight'
                    : 'bg-sonara-surface border-sonara-border hover:bg-sonara-elevated'
                }`}
              >
                <img src={track.coverUrl || '/images/catalog-placeholder.svg'} alt="" className="w-12 h-12 rounded-[6px] object-cover shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className={`text-[14px] font-semibold truncate ${active ? 'text-sonara-link' : 'text-sonara-text'}`}>
                    {track.title}
                  </p>
                  <p className="text-[12px] text-sonara-secondary truncate">{track.artist}</p>
                </div>
                <span className="w-9 h-9 rounded-full bg-sonara-elevated group-hover:bg-[#E5383B] group-hover:text-white flex items-center justify-center shrink-0 transition-colors">
                  {active && isPlaying ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" className="ml-0.5" />}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* 2. Asymmetric Large Editorial Featured Block */}
      <section className="grid lg:grid-cols-12 gap-4 items-stretch">
        <div className="lg:col-span-7 p-6 rounded-[10px] bg-sonara-surface border border-sonara-border flex flex-col sm:flex-row gap-6 items-start sm:items-center">
          <img
            src={homeBanner.coverUrl}
            alt={homeBanner.title}
            className="w-36 h-36 sm:w-44 sm:h-44 rounded-[6px] object-cover shrink-0 border border-sonara-border"
          />
          <div className="min-w-0 flex-1 space-y-3">
            <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-sonara-subtext">
              {homeBanner.eyebrow}
            </span>
            <h2 className="text-[24px] font-bold tracking-[-0.02em] leading-tight">{homeBanner.title}</h2>
            <p className="text-[14px] text-sonara-secondary leading-relaxed">{homeBanner.description}</p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button type="button" onClick={() => setQueue(audio.slice(0, 12), 0)} className="ui-button-secondary px-4 min-h-[40px] rounded-[10px] border text-[13px] font-semibold inline-flex items-center gap-2">
                <Play size={15} fill="currentColor" /> Nghe danh sách này
              </button>
              <span className="font-mono text-[12px] text-sonara-subtext">
                {homeBanner.trackCount} bài · {homeBanner.totalMinutes} phút
              </span>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5 p-6 rounded-[10px] bg-sonara-surface border border-sonara-border flex flex-col justify-between gap-4">
          <div className="space-y-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-sonara-subtext">Kho nhạc trực tuyến</span>
            <h3 className="text-[20px] font-bold">
              {tracks.length ? `${tracks.length.toLocaleString('vi-VN')} bản thu đang sẵn sàng` : 'Khám phá catalog đa nguồn'}
            </h3>
            <p className="text-[13px] text-sonara-secondary">
              Tổng hợp bài hát Việt Nam, Indie và quốc tế từ các nghệ sĩ độc lập & catalog đã kiểm duyệt.
            </p>
          </div>
          <div className="flex items-center justify-between pt-2 border-t border-sonara-border">
            <span className="font-mono text-[12px] text-sonara-subtext">
              {albums.length} album · {artists.length} nghệ sĩ
            </span>
            <Link to="/youtube" className="ui-text-link">
              Mở toàn bộ kho nhạc <ArrowRight size={15} />
            </Link>
          </div>
        </div>
      </section>

      {isLoading ? (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-4">
          {[1, 2, 3, 4, 5].map(i => <SkeletonCard key={i} />)}
        </div>
      ) : (
        <div className="space-y-9">
          {/* 3. Horizontal Row: Dành cho bạn */}
          <section>
            <SectionHeading title="Dành cho bạn" to="/collection/recommended" />
            <div className="flex gap-4 overflow-x-auto pb-2 snap-x">
              {forYouTracks.map((track, idx) => (
                <div key={track.id} className="w-[176px] sm:w-[192px] shrink-0 snap-start">
                  <YouTubeTrackCard track={track} tracks={forYouTracks} index={idx} />
                </div>
              ))}
            </div>
          </section>

          {/* 4. Horizontal Row: Mới phát hành */}
          <section>
            <SectionHeading title="Mới phát hành" to="/youtube?kind=full" />
            <div className="flex gap-4 overflow-x-auto pb-2 snap-x">
              {newReleaseTracks.map((track, idx) => (
                <div key={track.id} className="w-[176px] sm:w-[192px] shrink-0 snap-start">
                  <YouTubeTrackCard track={track} tracks={newReleaseTracks} index={idx} />
                </div>
              ))}
            </div>
          </section>

          {/* 5. Horizontal Row: Bảng xếp hạng Việt Nam */}
          <section>
            <SectionHeading title="Bảng xếp hạng Việt Nam" to="/charts" />
            <div className="flex gap-4 overflow-x-auto pb-2 snap-x">
              {vnChartTracks.map((track, idx) => (
                <div key={track.id} className="w-[176px] sm:w-[192px] shrink-0 snap-start">
                  <YouTubeTrackCard track={track} tracks={vnChartTracks} index={idx} />
                </div>
              ))}
            </div>
          </section>

          {/* 6. Horizontal Row: Nghệ sĩ bạn có thể thích */}
          {featuredArtists.length > 0 && (
            <section>
              <SectionHeading title="Nghệ sĩ bạn có thể thích" to="/collection/artists" />
              <div className="flex gap-4 overflow-x-auto pb-2 snap-x">
                {featuredArtists.map(a => (
                  <div key={a.id} className="w-[156px] sm:w-[172px] shrink-0 snap-start">
                    <ContentCard
                      to={`/artist/${a.id}`}
                      title={a.name}
                      subtitle="Nghệ sĩ"
                      image={a.avatarUrl}
                      round
                    />
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
