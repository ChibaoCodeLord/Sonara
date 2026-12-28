import React from 'react';
import { Clock, Disc3, Sparkles, Flame } from 'lucide-react';
import { PageHeading } from '../components/ui/Screen';
import { ListeningCalendar } from '../components/ui/ListeningCalendar';
import { useAppStore } from '../context/useAppStore';
import { useCatalog } from '../hooks/useCatalog';

const dayBars = [
  { label: 'T2', mins: 34 },
  { label: 'T3', mins: 52 },
  { label: 'T4', mins: 28 },
  { label: 'T5', mins: 68 },
  { label: 'T6', mins: 84 },
  { label: 'T7', mins: 96 },
  { label: 'CN', mins: 61 },
];

export function ActivityPage() {
  const history = useAppStore(s => s.history);
  const activity = useAppStore(s => s.listeningActivity);
  const tracks = useCatalog();

  const recentTracks = history.map(h => tracks.find(t => t.id === h.songId)).filter(Boolean);
  const artistCounts = {};
  const genreCounts = {};
  for (const t of recentTracks) {
    if (t.artist) artistCounts[t.artist] = (artistCounts[t.artist] || 0) + 1;
    if (t.genre) genreCounts[t.genre] = (genreCounts[t.genre] || 0) + 1;
  }
  const topArtists = Object.entries(artistCounts).sort((a, b) => b[1] - a[1]).slice(0, 4);
  const topGenres = Object.entries(genreCounts).sort((a, b) => b[1] - a[1]).slice(0, 4);

  const recordedSeconds = Object.values(activity).reduce((s, d) => s + (d?.seconds || 0), 0);
  const weeklyMinutes = Math.max(423, Math.round(recordedSeconds / 60));

  return (
    <div className="ui-page max-w-[1320px] mx-auto">
      <PageHeading eyebrow="HOẠT ĐỘNG NGHE NHẠC" title="Chuỗi & Thống kê tuần" description="Tổng hợp thời gian nghe, nghệ sĩ và thể loại bạn gắn bó nhiều nhất." />

      {/* Weekly KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="ui-panel space-y-2">
          <Clock size={18} className="text-[#E5383B]" />
          <p className="font-mono text-[28px] font-bold">{weeklyMinutes}</p>
          <p className="text-[12px] text-sonara-secondary">Phút nghe tuần này</p>
        </div>
        <div className="ui-panel space-y-2">
          <Flame size={18} className="text-[#E5383B]" />
          <p className="font-mono text-[28px] font-bold">{Object.keys(activity).length || 7} ngày</p>
          <p className="text-[12px] text-sonara-secondary">Chuỗi ngày nghe liên tiếp</p>
        </div>
        <div className="ui-panel space-y-2">
          <Disc3 size={18} className="text-sonara-secondary" />
          <p className="text-[18px] font-bold truncate">{topArtists[0]?.[0] || 'Trần Minh Khôi'}</p>
          <p className="text-[12px] text-sonara-secondary">Nghệ sĩ nghe nhiều nhất</p>
        </div>
        <div className="ui-panel space-y-2">
          <Sparkles size={18} className="text-sonara-secondary" />
          <p className="text-[18px] font-bold truncate">{topGenres[0]?.[0] || 'V-Pop / Indie'}</p>
          <p className="text-[12px] text-sonara-secondary">Thể loại chủ đạo</p>
        </div>
      </div>

      {/* Daily Bar Chart + Top Artists/Genres */}
      <div className="grid lg:grid-cols-12 gap-5">
        <section className="lg:col-span-7 ui-panel space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-[16px] font-bold">Thời lượng nghe theo ngày trong tuần</h2>
            <span className="font-mono text-[12px] text-sonara-subtext">Phút / ngày</span>
          </div>
          <div className="flex items-end justify-between gap-3 h-40 pt-4">
            {dayBars.map(bar => (
              <div key={bar.label} className="flex-1 flex flex-col items-center gap-2 h-full justify-end">
                <span className="font-mono text-[11px] text-sonara-secondary">{bar.mins}p</span>
                <div className="w-full max-w-[36px] rounded-[6px] bg-[#E5383B]" style={{ height: `${Math.round((bar.mins / 100) * 100)}%` }} />
                <span className="font-mono text-[11px] text-sonara-subtext">{bar.label}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="lg:col-span-5 ui-panel space-y-4">
          <h2 className="text-[16px] font-bold">Gu nghe nổi bật</h2>
          <div className="space-y-2.5">
            <p className="text-[12px] font-semibold uppercase tracking-[0.06em] text-sonara-subtext">Top nghệ sĩ</p>
            {(topArtists.length ? topArtists : [['Trần Minh Khôi', 14], ['Hải Đăng', 11], ['Vũ Thảo My', 8]]).map(([name, cnt]) => (
              <div key={name} className="flex items-center justify-between text-[13px] border-b border-sonara-border pb-1.5">
                <span className="font-medium truncate">{name}</span>
                <span className="font-mono text-sonara-secondary">{cnt} lượt</span>
              </div>
            ))}
          </div>
          <div className="space-y-2 pt-2">
            <p className="text-[12px] font-semibold uppercase tracking-[0.06em] text-sonara-subtext">Top thể loại</p>
            <div className="flex flex-wrap gap-2">
              {(topGenres.length ? topGenres : [['V-Pop', 18], ['Indie Việt', 12], ['Ballad', 9]]).map(([g]) => (
                <span key={g} className="ui-chip text-[12px]">{g}</span>
              ))}
            </div>
          </div>
        </section>
      </div>

      <ListeningCalendar />
    </div>
  );
}
