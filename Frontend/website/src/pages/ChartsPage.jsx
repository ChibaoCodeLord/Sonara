import React, { useEffect, useState } from 'react';
import { ArrowUp, ArrowDown, Minus, Play } from 'lucide-react';
import { useCatalog } from '../hooks/useCatalog';
import { usePlayerStore } from '../store/usePlayerStore';
import { TrackRow } from '../components/ui/TrackRow';
import { PageHeading, EmptyState } from '../components/ui/Screen';
import { CatalogState } from '../components/ui/CatalogState';
import { playableTrack } from '../utils/catalogEntities';
import { viDemoTracks } from '../data/viSeedData';
import { useDataMode } from '../utils/dataMode';
import { fetchChartApi } from '../services/coreApi';

const chartTabs = [
  { id: 'vn', label: 'Việt Nam' },
  { id: 'global', label: 'Quốc tế' },
  { id: 'spotlight', label: 'Spotlight' },
];

const weekDays = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

export function ChartsPage() {
  const catalog = useCatalog();
  const playSong = usePlayerStore(s => s.playSong);
  const setQueue = usePlayerStore(s => s.setQueue);
  const { isFullApi } = useDataMode();
  const [tab, setTab] = useState('vn');
  const [timeframe, setTimeframe] = useState('week');
  const [apiRows, setApiRows] = useState(null);
  const [loadingApi, setLoadingApi] = useState(false);

  useEffect(() => {
    if (!isFullApi) {
      setApiRows(null);
      return;
    }
    let cancelled = false;
    setLoadingApi(true);
    fetchChartApi(tab, timeframe)
      .then(data => {
        if (!cancelled) setApiRows(data?.tracks || []);
      })
      .catch(() => {
        if (!cancelled) setApiRows([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingApi(false);
      });
    return () => { cancelled = true; };
  }, [isFullApi, tab, timeframe]);

  const playable = React.useMemo(() => {
    const list = catalog.filter(playableTrack);
    return list.length ? list : viDemoTracks;
  }, [catalog]);

  const rows = React.useMemo(() => {
    if (isFullApi && Array.isArray(apiRows) && apiRows.length > 0) {
      return apiRows.slice(0, 50).map((track, i) => ({
        track,
        rank: String(track.rank || i + 1).padStart(2, '0'),
        trend: i < 3 ? 'up' : 'same',
        delta: i < 3 ? '+1' : '0',
        plays: Number(track.completed_listens ?? track.plays ?? 0),
      }));
    }
    let base = playable;
    if (tab === 'vn') {
      const vn = playable.filter(t => t.region === 'VN');
      base = vn.length >= 10 ? vn : [...vn, ...playable.filter(t => t.region !== 'VN')];
    } else if (tab === 'spotlight') {
      base = [...playable].reverse();
    }
    return base.slice(0, 50).map((track, i) => {
      const mod = (i * 7 + (tab === 'vn' ? 3 : 5)) % 5;
      const trend = mod === 0 ? 'up' : mod === 1 ? 'down' : 'same';
      const delta = mod === 0 ? '+2' : mod === 1 ? '-1' : '0';
      const plays = track.plays || Math.max(42100, 1482093 - i * 26410 + (i % 3) * 1873);
      return { track, rank: String(i + 1).padStart(2, '0'), trend, delta, plays };
    });
  }, [isFullApi, apiRows, playable, tab]);

  const top5 = rows.slice(0, 5);

  return (
    <div className="ui-page max-w-[1320px] mx-auto">
      <PageHeading
        eyebrow="BẢNG XẾP HẠNG TUẦN · 12/12/2026"
        title="Bảng xếp hạng Sonara"
        description="50 ca khúc được nghe và tìm kiếm nhiều nhất theo tuần."
      >
        <button type="button" className="ui-button" disabled={!rows.length} onClick={() => setQueue(rows.map(r => r.track), 0)}>
          <Play size={16} fill="currentColor" /> Phát Top 50
        </button>
      </PageHeading>

      <CatalogState />

      {/* Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          {chartTabs.map(item => (
            <button key={item.id} type="button" aria-pressed={tab === item.id} onClick={() => setTab(item.id)} className="ui-chip">
              {item.label}
            </button>
          ))}
        </div>
        {isFullApi && tab !== 'spotlight' && (
          <div className="flex items-center gap-2">
            <span className="font-mono text-[11px] px-2 py-0.5 rounded-[6px] bg-sonara-elevated border border-sonara-border text-sonara-success">
              {loadingApi ? 'Đang tải API…' : `LIVE API · ${apiRows?.length || 0} bài`}
            </span>
            <button type="button" aria-pressed={timeframe === 'week'} onClick={() => setTimeframe('week')} className="ui-chip text-[12px]">Tuần</button>
            <button type="button" aria-pressed={timeframe === 'month'} onClick={() => setTimeframe('month')} className="ui-chip text-[12px]">Tháng</button>
          </div>
        )}
      </div>

      {/* Mini Weekly Trend Chart for Top 5 */}
      {top5.length > 0 && (
        <section className="ui-panel space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[16px] font-bold">Biến động Top 5 trong tuần</h2>
            <span className="font-mono text-[12px] text-sonara-subtext">Chỉ số lượt phát tương đối 7 ngày</span>
          </div>
          <div className="grid md:grid-cols-12 gap-5 items-center">
            <div className="md:col-span-7 overflow-x-auto">
              <svg viewBox="0 0 420 130" className="w-full h-32" role="img" aria-label="Biểu đồ Top 5 tuần">
                {[25, 55, 85, 110].map(y => (
                  <line key={y} x1="28" y1={y} x2="405" y2={y} stroke="rgba(255,255,255,0.08)" strokeDasharray="3 3" />
                ))}
                {top5.map((row, idx) => {
                  const color = idx === 0 ? '#E5383B' : idx === 1 ? '#F2EFEA' : idx === 2 ? '#3DB46D' : idx === 3 ? '#E8A317' : '#A8A39B';
                  const pts = weekDays.map((_, d) => {
                    const x = 35 + d * 60;
                    const y = 24 + idx * 16 + Math.sin(d * 0.9 + idx) * 9;
                    return `${x},${Math.round(y)}`;
                  }).join(' ');
                  return <polyline key={row.track.id} fill="none" stroke={color} strokeWidth={idx === 0 ? '2.5' : '1.5'} points={pts} />;
                })}
                {weekDays.map((day, d) => (
                  <text key={day} x={35 + d * 60} y="126" textAnchor="middle" fill="#6E6A63" fontSize="10" fontFamily="IBM Plex Mono">
                    {day}
                  </text>
                ))}
              </svg>
            </div>
            <div className="md:col-span-5 space-y-2">
              {top5.map((row, idx) => (
                <div key={row.track.id} className="flex items-center justify-between gap-2 text-[13px]">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`font-mono text-[12px] w-5 ${idx === 0 ? 'text-[#E5383B] font-bold' : 'text-sonara-subtext'}`}>#{idx + 1}</span>
                    <span className="truncate font-medium">{row.track.title}</span>
                  </div>
                  <span className="font-mono text-[12px] text-sonara-secondary shrink-0">{row.plays.toLocaleString('vi-VN')}</span>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* 50-Row Chart Table */}
      {rows.length ? (
        <section className="rounded-[10px] bg-sonara-surface border border-sonara-border overflow-hidden">
          <div className="hidden sm:grid grid-cols-[56px_minmax(0,1fr)_120px_72px] items-center gap-3 px-4 py-2.5 border-b border-sonara-border text-[11px] font-semibold uppercase tracking-[0.06em] text-sonara-subtext">
            <span>Hạng</span>
            <span>Bài hát & Nghệ sĩ</span>
            <span className="text-right">Lượt nghe</span>
            <span className="text-right">Thời lượng</span>
          </div>
          <div className="divide-y divide-sonara-border/50 p-1.5">
            {rows.map((row, idx) => (
              <div key={row.track.id} className="flex items-center gap-1">
                <div className="w-7 flex items-center justify-center shrink-0" title={row.trend === 'up' ? 'Tăng hạng' : row.trend === 'down' ? 'Giảm hạng' : 'Giữ hạng'}>
                  {row.trend === 'up' ? (
                    <ArrowUp size={13} className="text-sonara-success" />
                  ) : row.trend === 'down' ? (
                    <ArrowDown size={13} className="text-sonara-error" />
                  ) : (
                    <Minus size={12} className="text-sonara-subtext" />
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <TrackRow
                    song={row.track}
                    index={idx}
                    rank={row.rank}
                    showRank
                    showAlbum={false}
                    plays={row.plays}
                    onPlay={() => playSong(row.track)}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : (
        <EmptyState title="Chưa có dữ liệu bảng xếp hạng" />
      )}
    </div>
  );
}
