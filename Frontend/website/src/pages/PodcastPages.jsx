import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Play, Pause, Bookmark, Check, Headphones, RotateCcw } from 'lucide-react';
import { podcastsData } from '../data/catalog';
import { viPodcastShows } from '../data/viSeedData';
import { useAppStore } from '../context/useAppStore';
import { PageHeading, ContentCard, SectionHeading, NotFound } from '../components/ui/Screen';
import { formatTime } from '../utils/formatters';

const allShows = [...viPodcastShows, ...podcastsData];

function findShowEpisode(epId) {
  for (const show of allShows) {
    const ep = show.episodes.find(e => e.id === epId);
    if (ep) return { ...ep, show };
  }
  return null;
}

export function PodcastsPage() {
  const progressMap = useAppStore(s => s.episodeProgress);
  return (
    <div className="ui-page max-w-[1320px] mx-auto">
      <PageHeading eyebrow="PODCAST ÂM NHẠC" title="Podcast trên Sonara" description="Câu chuyện hậu trường sáng tác, phỏng vấn nghệ sĩ và văn hóa nghe nhạc Việt." />
      <div className="ui-grid">
        {allShows.map(show => (
          <ContentCard key={show.id} to={`/show/${show.id}`} title={show.title} subtitle={show.author} image={show.coverUrl} badge="PODCAST" />
        ))}
      </div>
      <section className="ui-panel space-y-2">
        <SectionHeading title="Tập mới phát hành" />
        <div className="divide-y divide-sonara-border">
          {allShows.flatMap(show =>
            show.episodes.map(episode => {
              const watched = progressMap[episode.id] || 0;
              const pct = Math.min(100, Math.round((watched / Math.max(1, episode.duration)) * 100));
              return (
                <Link className="flex items-center gap-3 py-3 hover:bg-sonara-elevated px-2 rounded-[8px] transition-colors" to={`/episode/${episode.id}`} key={episode.id}>
                  <img src={show.coverUrl} alt="" className="w-12 h-12 rounded-[6px] object-cover shrink-0" />
                  <div className="min-w-0 flex-1 space-y-1">
                    <h3 className="text-[14px] font-semibold truncate">{episode.title}</h3>
                    <p className="text-[12px] text-sonara-secondary">{show.title} · {episode.date} · {Math.round(episode.duration / 60)} phút</p>
                    {pct > 0 && (
                      <div className="w-40 h-1 rounded-full bg-sonara-track overflow-hidden">
                        <div className="h-full bg-[#E5383B]" style={{ width: `${pct}%` }} />
                      </div>
                    )}
                  </div>
                  <Play size={16} strokeWidth={1.5} className="text-sonara-secondary shrink-0" />
                </Link>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}

export function ShowPage() {
  const { id } = useParams();
  const show = allShows.find(item => item.id === id);
  const followed = useAppStore(s => s.followedShowIds);
  const toggle = useAppStore(s => s.toggleSaved);
  const progressMap = useAppStore(s => s.episodeProgress);
  if (!show) return <NotFound title="Không tìm thấy podcast" />;

  return (
    <div className="ui-page max-w-[1320px] mx-auto">
      <div className="ui-split-hero">
        <img src={show.coverUrl} alt={show.title} />
        <div className="min-w-0">
          <p className="ui-eyebrow">PODCAST · {show.category}</p>
          <h1>{show.title}</h1>
          <p className="ui-description">{show.description}</p>
          <p className="font-mono text-[12px] text-sonara-subtext mt-3">{show.author} · {show.episodes.length} tập</p>
        </div>
      </div>

      <div className="ui-actions">
        <button type="button" className="ui-button ui-button-secondary" aria-pressed={followed.includes(id)} onClick={() => toggle('followedShowIds', id)}>
          {followed.includes(id) ? <Check size={16} /> : <Headphones size={16} />}
          {followed.includes(id) ? 'Đang theo dõi' : 'Theo dõi podcast'}
        </button>
      </div>

      <section className="ui-panel space-y-2">
        <SectionHeading title="Tất cả các tập" />
        <div className="divide-y divide-sonara-border">
          {show.episodes.map(episode => {
            const watched = progressMap[episode.id] || 0;
            const pct = Math.min(100, Math.round((watched / Math.max(1, episode.duration)) * 100));
            return (
              <Link className="flex items-center gap-3 py-3 hover:bg-sonara-elevated px-2 rounded-[8px] transition-colors" key={episode.id} to={`/episode/${episode.id}`}>
                <img src={show.coverUrl} alt="" className="w-12 h-12 rounded-[6px] object-cover shrink-0" />
                <div className="min-w-0 flex-1 space-y-1">
                  <h3 className="text-[14px] font-semibold">{episode.title}</h3>
                  <p className="text-[13px] text-sonara-secondary line-clamp-1">{episode.description}</p>
                  <p className="font-mono text-[11px] text-sonara-subtext">{episode.date} · {Math.round(episode.duration / 60)} phút</p>
                  {pct > 0 && (
                    <div className="w-44 h-1 rounded-full bg-sonara-track overflow-hidden">
                      <div className="h-full bg-[#E5383B]" style={{ width: `${pct}%` }} />
                    </div>
                  )}
                </div>
                <Play size={17} strokeWidth={1.5} className="text-sonara-secondary shrink-0" />
              </Link>
            );
          })}
        </div>
      </section>
    </div>
  );
}

export function EpisodePage() {
  const { id } = useParams();
  const episode = findShowEpisode(id);
  const duration = episode?.duration;
  const progress = useAppStore(s => s.episodeProgress[id] || 0);
  const setProgress = useAppStore(s => s.setEpisodeProgress);
  const saved = useAppStore(s => s.savedEpisodeIds);
  const toggle = useAppStore(s => s.toggleSaved);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);

  useEffect(() => {
    if (!playing || !duration) return;
    const timer = setInterval(() => {
      const current = useAppStore.getState().episodeProgress[id] || 0;
      const next = Math.min(duration, current + speed);
      setProgress(id, next);
      if (next >= duration) setPlaying(false);
    }, 1000);
    return () => clearInterval(timer);
  }, [playing, duration, id, setProgress, speed]);

  if (!episode) return <NotFound title="Không tìm thấy tập podcast" />;

  return (
    <div className="ui-page max-w-[1320px] mx-auto">
      <div className="ui-split-hero">
        <img src={episode.show.coverUrl} alt={episode.show.title} />
        <div className="min-w-0">
          <Link className="ui-eyebrow block hover:underline" to={`/show/${episode.show.id}`}>{episode.show.title}</Link>
          <h1>{episode.title}</h1>
          <p className="ui-description">{episode.description}</p>
          <p className="font-mono text-[12px] text-sonara-subtext mt-3">{episode.date} · {Math.round(episode.duration / 60)} phút</p>
        </div>
      </div>

      <section className="ui-panel space-y-5">
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="ui-button" onClick={() => setPlaying(!playing)}>
            {playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
            {playing ? 'Tạm dừng' : progress > 0 ? 'Nghe tiếp' : 'Phát tập này'}
          </button>
          <button type="button" className="ui-icon-button border border-sonara-border" aria-label="Lùi 15 giây" onClick={() => setProgress(id, Math.max(0, progress - 15))}>
            <RotateCcw size={17} />
          </button>
          <label className="inline-flex items-center gap-2 text-[13px] text-sonara-secondary">
            <span>Tốc độ</span>
            <select aria-label="Tốc độ phát" className="ui-field w-auto py-2 font-mono" value={speed} onChange={e => setSpeed(Number(e.target.value))}>
              {[0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map(value => <option key={value} value={value}>{value}×</option>)}
            </select>
          </label>
          <button type="button" className="ui-button ui-button-secondary ml-auto" aria-pressed={saved.includes(id)} onClick={() => toggle('savedEpisodeIds', id)}>
            <Bookmark size={16} />
            {saved.includes(id) ? 'Đã lưu tập' : 'Lưu tập'}
          </button>
        </div>

        <div className="space-y-2">
          <input type="range" aria-label="Tiến trình tập podcast" min={0} max={episode.duration} value={progress} onChange={e => setProgress(id, Number(e.target.value))} className="w-full accent-[#E5383B]" />
          <div className="flex justify-between font-mono text-[12px] text-sonara-secondary">
            <span>{formatTime(progress)}</span>
            <span>{formatTime(episode.duration)}</span>
          </div>
        </div>
      </section>
    </div>
  );
}
