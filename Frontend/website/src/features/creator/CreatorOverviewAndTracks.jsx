import React, { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Play, Users, Mic, UserPlus, Upload, AlertTriangle, CheckCircle2,
  Search, ArrowLeft, Edit3, Clock, Plus, Trash2, Save
} from 'lucide-react';
import { apiRequest } from '../../lib/apiClient';
import { useCreatorCtx } from './CreatorApp';
import { makeTypoCover, formatVnNumber } from '../../data/viSeedData';

const statusMeta = {
  DRAFT: { label: 'Bản nháp', cls: 'bg-sonara-elevated text-sonara-secondary border-sonara-border' },
  PENDING_REVIEW: { label: 'Chờ duyệt', cls: 'bg-sonara-warning/15 text-sonara-warning border-sonara-warning/30' },
  PUBLISHED: { label: 'Đã phát hành', cls: 'bg-sonara-success/15 text-sonara-success border-sonara-success/30' },
  REJECTED: { label: 'Bị từ chối', cls: 'bg-sonara-error/15 text-sonara-error border-sonara-error/30' },
  TAKEDOWN: { label: 'Đã gỡ', cls: 'bg-sonara-error/15 text-sonara-error border-sonara-error/30' },
};

const fallbackTracks = [
  {
    id: 'cr_1',
    title: 'Nắng Có Mang Em Về (Acoustic)',
    coverUrl: makeTypoCover('Nắng Có Mang Em Về', 'Acoustic', '#253D4B'),
    review_status: 'PUBLISHED',
    play_count: 14820,
    released_at: '2026-11-24',
    hum_index_opt_in: true,
    synced_lyrics: [{ time_ms: 0, text: 'Chiều buông nghiêng qua mái ngói cũ' }],
  },
  {
    id: 'cr_2',
    title: 'Tín Hiệu Từ Tầng Thượng',
    coverUrl: makeTypoCover('Tín Hiệu', 'Single', '#332C46'),
    review_status: 'PENDING_REVIEW',
    play_count: 0,
    released_at: '2026-12-12',
    hum_index_opt_in: true,
    synced_lyrics: [],
  },
  {
    id: 'cr_3',
    title: 'Mưa Tháng Mười (Demo)',
    coverUrl: makeTypoCover('Mưa Tháng 10', 'Demo', '#3C3227'),
    review_status: 'REJECTED',
    rejection_reason: 'File audio có đoạn nhiễu ở 01:42 và thiếu ảnh bìa đạt chuẩn 3000×3000px.',
    play_count: 0,
    released_at: '2026-12-08',
    hum_index_opt_in: false,
    synced_lyrics: [],
  },
];

export function CreatorOverview() {
  const { activeArtist } = useCreatorCtx();
  const [data, setData] = useState(null);
  const [firstTimeGuide, setFirstTimeGuide] = useState(false);

  useEffect(() => {
    apiRequest(`/creator/overview?artist_id=${activeArtist?.id || ''}`)
      .then(res => {
        setData(res);
        setFirstTimeGuide(res.tracks_count === 0);
      })
      .catch(() => {
        setData({
          kpis: { plays_28d: 14820, unique_listeners: 6230, new_followers: 142, hum_matches: 319 },
          daily_series: Array.from({ length: 14 }).map((_, i) => ({
            date: `2026-12-${String(i + 1).padStart(2, '0')}`,
            plays: 420 + ((i * 89) % 240),
            prevPlays: 360 + ((i * 61) % 210),
          })),
          upcoming: [fallbackTracks[1]],
          action_required: [{ type: 'rejected_track', id: 'cr_3', title: 'Mưa Tháng Mười (Demo)', reason: fallbackTracks[2].rejection_reason }],
        });
      });
  }, [activeArtist?.id]);

  if (!data) return <div className="ui-panel animate-pulse h-48" />;

  if (firstTimeGuide) {
    return (
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="ui-panel space-y-5">
          <h1 className="text-[26px] font-bold">Chào mừng đến với Creator Studio</h1>
          <p className="text-[14px] text-sonara-secondary">Hoàn tất 3 bước dưới đây để đưa bài hát đầu tiên lên Sonara.</p>
          <div className="grid sm:grid-cols-3 gap-4">
            {[
              { step: '01', title: 'Hoàn thiện hồ sơ nghệ sĩ', desc: 'Cập nhật ảnh đại diện, ảnh bìa và tiểu sử.', to: '/creator/profile' },
              { step: '02', title: 'Tải bài hát & gắn lời', desc: 'Upload WAV/FLAC/MP3 và đồng bộ lời Karaoke.', to: '/creator/upload' },
              { step: '03', title: 'Bật chỉ mục Hum Search', desc: 'Để người nghe ngân nga giai điệu và tìm ra bài của bạn.', to: '/creator/upload' },
            ].map(item => (
              <Link key={item.step} to={item.to} className="p-4 rounded-[10px] border border-sonara-border bg-sonara-elevated hover:border-sonara-borderLight space-y-2">
                <span className="font-mono text-[12px] text-[#E5383B] font-semibold">BƯỚC {item.step}</span>
                <h2 className="text-[15px] font-bold">{item.title}</h2>
                <p className="text-[13px] text-sonara-secondary">{item.desc}</p>
              </Link>
            ))}
          </div>
          <Link to="/creator/upload" className="ui-button"><Upload size={16} /> Tải bài hát đầu tiên</Link>
        </div>
      </div>
    );
  }

  const maxPlay = Math.max(1, ...data.daily_series.map(d => Math.max(d.plays, d.prevPlays)));

  return (
    <div className="max-w-[1320px] mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[24px] font-bold">Tổng quan Creator</h1>
          <p className="text-[13px] text-sonara-secondary">Số liệu 28 ngày gần nhất cho {activeArtist?.name}</p>
        </div>
        <Link to="/creator/upload" className="ui-button">
          <Upload size={16} /> Tải bài hát mới
        </Link>
      </div>

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { label: 'Lượt nghe 28 ngày', value: formatVnNumber(data.kpis.plays_28d), icon: Play },
          { label: 'Người nghe duy nhất', value: formatVnNumber(data.kpis.unique_listeners), icon: Users },
          { label: 'Người theo dõi mới', value: `+${formatVnNumber(data.kpis.new_followers)}`, icon: UserPlus },
          { label: 'Tìm thấy qua Hum', value: formatVnNumber(data.kpis.hum_matches), icon: Mic },
        ].map(k => (
          <div key={k.label} className="ui-panel space-y-2">
            <k.icon size={17} className="text-[#E5383B]" strokeWidth={1.5} />
            <p className="font-mono text-[26px] font-bold">{k.value}</p>
            <p className="text-[12px] text-sonara-secondary">{k.label}</p>
          </div>
        ))}
      </div>

      {/* Daily Plays Line Chart vs Previous Period */}
      <section className="ui-panel space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[16px] font-bold">Lượt nghe theo ngày (So sánh kỳ trước)</h2>
          <div className="flex items-center gap-4 text-[12px] text-sonara-secondary">
            <span className="inline-flex items-center gap-1.5"><span className="w-3 h-0.5 bg-[#E5383B]" /> Kỳ này</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-3 h-0.5 bg-sonara-subtext" /> Kỳ trước</span>
          </div>
        </div>
        <svg viewBox="0 0 600 150" className="w-full h-40" role="img" aria-label="Biểu đồ lượt nghe theo ngày">
          <polyline
            fill="none"
            stroke="#6E6A63"
            strokeWidth="1.5"
            strokeDasharray="4 4"
            points={data.daily_series.map((d, i) => `${20 + (i * 560) / Math.max(1, data.daily_series.length - 1)},${130 - Math.round((d.prevPlays / maxPlay) * 105)}`).join(' ')}
          />
          <polyline
            fill="none"
            stroke="#E5383B"
            strokeWidth="2.5"
            points={data.daily_series.map((d, i) => `${20 + (i * 560) / Math.max(1, data.daily_series.length - 1)},${130 - Math.round((d.plays / maxPlay) * 105)}`).join(' ')}
          />
        </svg>
      </section>

      {/* Upcoming & Action Required */}
      <div className="grid lg:grid-cols-2 gap-5">
        <section className="ui-panel space-y-3">
          <h2 className="text-[16px] font-bold">Bài đang lên / Chờ duyệt</h2>
          {data.upcoming?.length ? (
            <div className="divide-y divide-sonara-border">
              {data.upcoming.map(t => (
                <Link key={t.id} to={`/creator/tracks/${t.id}`} className="flex items-center justify-between py-2.5 hover:bg-sonara-elevated px-2 rounded-[8px]">
                  <span className="text-[14px] font-medium truncate">{t.title}</span>
                  <span className="text-[11px] px-2 py-0.5 rounded-[6px] border border-sonara-warning/40 text-sonara-warning">Chờ duyệt</span>
                </Link>
              ))}
            </div>
          ) : (
            <p className="text-[13px] text-sonara-secondary">Không có bản phát hành nào đang chờ.</p>
          )}
        </section>

        <section className="ui-panel space-y-3">
          <h2 className="text-[16px] font-bold">Thông báo cần xử lý</h2>
          {data.action_required?.length ? (
            <div className="space-y-2.5">
              {data.action_required.map((item, idx) => (
                <div key={idx} className="ui-error">
                  <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-[13px]">{item.title}</p>
                    {item.reason && <p className="text-[12px] mt-0.5">{item.reason}</p>}
                    {item.id && <Link to={`/creator/tracks/${item.id}`} className="underline text-[12px] mt-1 inline-block">Sửa & gửi duyệt lại</Link>}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-[13px] text-sonara-secondary flex items-center gap-2"><CheckCircle2 size={15} className="text-sonara-success" /> Mọi bài hát đều hoạt động ổn định.</p>
          )}
        </section>
      </div>
    </div>
  );
}

export function CreatorTracks() {
  const { activeArtist } = useCreatorCtx();
  const [tracks, setTracks] = useState([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [query, setQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState([]);

  useEffect(() => {
    apiRequest(`/creator/tracks?artist_id=${activeArtist?.id || ''}`)
      .then(res => setTracks(res?.tracks?.length ? res.tracks : fallbackTracks))
      .catch(() => setTracks(fallbackTracks));
  }, [activeArtist?.id]);

  const filtered = tracks.filter(t =>
    (!statusFilter || t.review_status === statusFilter) &&
    t.title.toLowerCase().includes(query.toLowerCase())
  );

  const toggleSelect = id => setSelectedIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);

  const bulkSubmit = async () => {
    for (const id of selectedIds) {
      await apiRequest(`/creator/tracks/${id}`, { method: 'PATCH', body: { submit: true } }).catch(() => {});
    }
    setTracks(prev => prev.map(t => selectedIds.includes(t.id) ? { ...t, review_status: 'PENDING_REVIEW' } : t));
    setSelectedIds([]);
  };

  return (
    <div className="max-w-[1320px] mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[24px] font-bold">Danh sách bài hát</h1>
        <Link to="/creator/upload" className="ui-button"><Upload size={15} /> Tải bài mới</Link>
      </div>

      <div className="ui-panel space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search size={15} className="absolute left-3 top-3.5 text-sonara-subtext" />
            <input className="ui-field pl-9" value={query} onChange={e => setQuery(e.target.value)} placeholder="Tìm tên bài hát…" />
          </div>
          <select aria-label="Lọc trạng thái" className="ui-field w-auto" value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
            <option value="">Tất cả trạng thái</option>
            {Object.entries(statusMeta).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
          {selectedIds.length > 0 && (
            <button type="button" onClick={bulkSubmit} className="ui-button ui-button-secondary">
              Gửi duyệt hàng loạt ({selectedIds.length})
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-[13px]">
            <thead>
              <tr className="border-b border-sonara-border text-[11px] uppercase tracking-[0.06em] text-sonara-subtext">
                <th className="py-2.5 px-2 w-8"><span className="sr-only">Chọn</span></th>
                <th className="py-2.5 px-2">Bài hát</th>
                <th className="py-2.5 px-2">Trạng thái</th>
                <th className="py-2.5 px-2 text-right">Lượt nghe</th>
                <th className="py-2.5 px-2 text-right">Ngày phát hành</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-sonara-border">
              {filtered.map(t => {
                const st = statusMeta[t.review_status] || statusMeta.PUBLISHED;
                return (
                  <tr key={t.id} className="hover:bg-sonara-elevated/60">
                    <td className="py-2.5 px-2">
                      <input type="checkbox" checked={selectedIds.includes(t.id)} onChange={() => toggleSelect(t.id)} className="accent-[#E5383B]" aria-label={`Chọn ${t.title}`} />
                    </td>
                    <td className="py-2.5 px-2">
                      <Link to={`/creator/tracks/${t.id}`} className="flex items-center gap-3">
                        <img
                          src={t.coverUrl || t.cover_url || makeTypoCover(t.title, 'Single')}
                          onError={e => { e.currentTarget.onerror = null; e.currentTarget.src = makeTypoCover(t.title, 'Single'); }}
                          alt=""
                          className="w-10 h-10 rounded-[6px] object-cover shrink-0"
                        />
                        <span className="font-semibold hover:underline">{t.title}</span>
                      </Link>
                    </td>
                    <td className="py-2.5 px-2">
                      <span className={`inline-block px-2 py-0.5 rounded-[6px] text-[11px] font-semibold border ${st.cls}`}>{st.label}</span>
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono">{formatVnNumber(t.play_count)}</td>
                    <td className="py-2.5 px-2 text-right font-mono text-sonara-secondary">{t.released_at ? String(t.released_at).slice(0, 10) : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

const GENRE_OPTIONS = ['V-Pop', 'Indie Việt', 'Ballad', 'Rap / Hip-Hop', 'R&B', 'Acoustic', 'Rock', 'EDM', 'Pop'];

function formatMs(ms) {
  const safe = Math.max(0, Number(ms) || 0);
  const totalSec = safe / 1000;
  const mins = Math.floor(totalSec / 60);
  const secs = (totalSec % 60).toFixed(1).padStart(4, '0');
  return `${String(mins).padStart(2, '0')}:${secs}`;
}

export function CreatorTrackDetail() {
  const { id } = useParams();
  const [tab, setTab] = useState('info');
  const [track, setTrack] = useState(() => fallbackTracks.find(t => t.id === id) || null);
  const [loading, setLoading] = useState(() => !fallbackTracks.some(t => t.id === id));
  const [loadError, setLoadError] = useState('');

  // Editable metadata fields
  const [form, setForm] = useState({
    title: '',
    genre: 'V-Pop',
    language: 'vi',
    isrc: '',
    explicit: false,
    hum_index_opt_in: true,
    writer: '',
    producer: '',
    royalty_splits: [],
  });

  // Synced lyrics editor state
  const [lyrics, setLyrics] = useState([]);
  const [selectedLyricIdx, setSelectedLyricIdx] = useState(0);
  const [newLyricText, setNewLyricText] = useState('');
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const audioRef = useRef(null);

  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');
  const [saveError, setSaveError] = useState('');

  const hydrateFromTrack = (data) => {
    if (!data) return;
    setForm({
      title: data.title || '',
      genre: data.genre || 'V-Pop',
      language: data.language || data.lyric_language || 'vi',
      isrc: data.isrc || '',
      explicit: Boolean(data.explicit),
      hum_index_opt_in: data.hum_index_opt_in !== false,
      writer: data.credits?.writer || '',
      producer: data.credits?.producer || '',
      royalty_splits: Array.isArray(data.royalty_splits) ? data.royalty_splits : [],
    });
    const initialLyrics = Array.isArray(data.synced_lyrics)
      ? data.synced_lyrics.map(l => ({ time_ms: Number(l.time_ms) || 0, text: l.text || '' }))
      : [];
    setLyrics(initialLyrics);
    setSelectedLyricIdx(0);
  };

  useEffect(() => {
    const localMock = fallbackTracks.find(t => t.id === id);
    if (localMock) {
      setTrack(localMock);
      hydrateFromTrack(localMock);
      setLoading(false);
      setLoadError('');
      return;
    }
    let cancelled = false;
    setLoading(true);
    setLoadError('');
    setSavedMsg('');
    setSaveError('');
    apiRequest(`/creator/tracks/${id}`)
      .then(data => {
        if (cancelled) return;
        setTrack(data);
        hydrateFromTrack(data);
      })
      .catch(err => {
        if (cancelled) return;
        setTrack(null);
        setLoadError(err?.message || 'Không tải được thông tin bài hát.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [id]);

  const setField = (key, value) => setForm(prev => ({ ...prev, [key]: value }));

  const saveTrackInfo = async (submitForReview = false) => {
    if (!track) return;
    setSaving(true);
    setSavedMsg('');
    setSaveError('');
    try {
      const payload = {
        title: form.title.trim(),
        genre: form.genre,
        language: form.language,
        isrc: form.isrc.trim(),
        explicit: Boolean(form.explicit),
        hum_index_opt_in: Boolean(form.hum_index_opt_in),
        credits: { writer: form.writer.trim(), producer: form.producer.trim() },
        royalty_splits: form.royalty_splits.map(r => ({
          name: String(r.name || '').trim(),
          percent: Number(r.percent) || 0,
        })).filter(r => r.name),
        ...(submitForReview ? { submit: true } : {}),
      };
      await apiRequest(`/creator/tracks/${track.id}`, { method: 'PATCH', body: payload });
      setTrack(prev => ({
        ...prev,
        ...payload,
        ...(submitForReview ? { review_status: 'PENDING_REVIEW', rejection_reason: '' } : {}),
      }));
      setSavedMsg(submitForReview ? 'Đã cập nhật thông tin và gửi duyệt lại.' : 'Đã lưu thông tin bài hát.');
    } catch (err) {
      setSaveError(err?.message || 'Không thể lưu thay đổi.');
    } finally {
      setSaving(false);
    }
  };

  const stampSelectedLine = () => {
    if (!lyrics.length || selectedLyricIdx < 0 || selectedLyricIdx >= lyrics.length) return;
    const ms = Math.round((audioRef.current?.currentTime || 0) * 1000);
    setLyrics(prev => prev.map((line, i) => (i === selectedLyricIdx ? { ...line, time_ms: ms } : line)));
    setSavedMsg('');
  };

  const addLyricLine = () => {
    const text = newLyricText.trim();
    if (!text) return;
    const ms = Math.round((audioRef.current?.currentTime || 0) * 1000);
    setLyrics(prev => {
      const next = [...prev, { time_ms: ms, text }];
      setSelectedLyricIdx(next.length - 1);
      return next;
    });
    setNewLyricText('');
    setSavedMsg('');
  };

  const saveSyncedLyrics = async () => {
    if (!track) return;
    setSaving(true);
    setSavedMsg('');
    setSaveError('');
    try {
      const cleaned = lyrics
        .map(l => ({ time_ms: Math.max(0, Math.round(Number(l.time_ms) || 0)), text: String(l.text || '').trim() }))
        .filter(l => l.text);
      await apiRequest(`/creator/tracks/${track.id}`, {
        method: 'PATCH',
        body: { synced_lyrics: cleaned },
      });
      setLyrics(cleaned);
      setTrack(prev => ({ ...prev, synced_lyrics: cleaned }));
      setSavedMsg('Đã lưu lời đồng bộ thành công.');
    } catch (err) {
      setSaveError(err?.message || 'Không thể lưu lời đồng bộ.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-4xl mx-auto space-y-5">
        <Link to="/creator/tracks" className="ui-text-link"><ArrowLeft size={15} /> Quay lại danh sách bài hát</Link>
        <div className="ui-panel animate-pulse h-48" />
      </div>
    );
  }

  if (!track) {
    return (
      <div className="max-w-4xl mx-auto space-y-5">
        <Link to="/creator/tracks" className="ui-text-link"><ArrowLeft size={15} /> Quay lại danh sách bài hát</Link>
        <div className="ui-error">
          <AlertTriangle size={18} className="shrink-0 mt-0.5" />
          <p className="text-[13px]">{loadError || 'Không tìm thấy bài hát.'}</p>
        </div>
      </div>
    );
  }

  const coverSrc = track.coverUrl || track.cover_url || makeTypoCover(track.title, 'Single');
  const audioSrc = track.audioUrl || track.audio_url || '';
  const genreChoices = GENRE_OPTIONS.includes(form.genre) ? GENRE_OPTIONS : [form.genre, ...GENRE_OPTIONS];
  const totalSplit = form.royalty_splits.reduce((sum, r) => sum + (Number(r.percent) || 0), 0);

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      <Link to="/creator/tracks" className="ui-text-link"><ArrowLeft size={15} /> Quay lại danh sách bài hát</Link>

      <div className="ui-panel flex items-center gap-4">
        <img
          src={coverSrc}
          onError={e => { e.currentTarget.onerror = null; e.currentTarget.src = makeTypoCover(track.title, 'Single'); }}
          alt=""
          className="w-16 h-16 rounded-[6px] object-cover"
        />
        <div className="min-w-0 flex-1">
          <h1 className="text-[20px] font-bold truncate">{track.title}</h1>
          <span className={`inline-block mt-1 px-2 py-0.5 rounded-[6px] text-[11px] font-semibold border ${(statusMeta[track.review_status] || statusMeta.PUBLISHED).cls}`}>
            {(statusMeta[track.review_status] || statusMeta.PUBLISHED).label}
          </span>
        </div>
      </div>

      {track.review_status === 'REJECTED' && (
        <div className="ui-error">
          <AlertTriangle size={18} className="shrink-0 mt-0.5" />
          <div className="space-y-1 flex-1">
            <p className="font-semibold">Bài hát bị từ chối duyệt</p>
            <p className="text-[13px]">{track.rejection_reason}</p>
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {[
          { id: 'info', label: 'Thông tin' },
          { id: 'lyrics', label: 'Lời đồng bộ' },
          { id: 'stats', label: 'Thống kê' },
          { id: 'history', label: 'Lịch sử duyệt' },
        ].map(t => (
          <button
            key={t.id}
            type="button"
            aria-pressed={tab === t.id}
            onClick={() => { setTab(t.id); setSavedMsg(''); setSaveError(''); }}
            className="ui-chip"
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="ui-panel space-y-4">
        {tab === 'info' && (
          <form
            onSubmit={e => { e.preventDefault(); saveTrackInfo(false); }}
            className="space-y-4"
          >
            <div className="grid sm:grid-cols-2 gap-4">
              <label className="ui-label sm:col-span-2">
                Tên bài hát
                <input required className="ui-field" value={form.title} onChange={e => setField('title', e.target.value)} />
              </label>
              <label className="ui-label">
                Thể loại
                <select className="ui-field" value={form.genre} onChange={e => setField('genre', e.target.value)}>
                  {genreChoices.map(g => <option key={g} value={g}>{g}</option>)}
                </select>
              </label>
              <label className="ui-label">
                Ngôn ngữ lời
                <select className="ui-field" value={form.language} onChange={e => setField('language', e.target.value)}>
                  <option value="vi">Tiếng Việt</option>
                  <option value="en">Tiếng Anh</option>
                  <option value="instrumental">Không lời</option>
                </select>
              </label>
              <label className="ui-label">
                Mã ISRC
                <input className="ui-field font-mono" value={form.isrc} onChange={e => setField('isrc', e.target.value)} placeholder="VN-A01-26-00001" />
              </label>
              <div className="flex flex-col justify-end gap-2 pb-1">
                <label className="flex items-center gap-2 text-[13px]">
                  <input type="checkbox" checked={form.explicit} onChange={e => setField('explicit', e.target.checked)} className="accent-[#E5383B]" />
                  Nhãn nội dung nhạy cảm (Explicit)
                </label>
                <label className="flex items-center gap-2 text-[13px]">
                  <input type="checkbox" checked={form.hum_index_opt_in} onChange={e => setField('hum_index_opt_in', e.target.checked)} className="accent-[#E5383B]" />
                  Cho phép đưa vào chỉ mục Hum to Search
                </label>
              </div>
              <label className="ui-label">
                Tác giả / Nhạc sĩ
                <input className="ui-field" value={form.writer} onChange={e => setField('writer', e.target.value)} placeholder="Tên tác giả / nhạc sĩ" />
              </label>
              <label className="ui-label">
                Nhà sản xuất / Hòa âm
                <input className="ui-field" value={form.producer} onChange={e => setField('producer', e.target.value)} placeholder="Tên nhà sản xuất" />
              </label>
            </div>

            <div className="space-y-2 pt-2 border-t border-sonara-border">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-semibold">
                  Tỷ lệ chia bản quyền {form.royalty_splits.length > 0 && (
                    <span className={`font-mono ml-1 ${totalSplit === 100 ? 'text-sonara-success' : 'text-sonara-warning'}`}>({totalSplit}%)</span>
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => setField('royalty_splits', [...form.royalty_splits, { name: '', percent: 0 }])}
                  className="ui-text-link text-[12px]"
                >
                  <Plus size={14} /> Thêm đồng tác giả
                </button>
              </div>
              {form.royalty_splits.map((row, idx) => (
                <div key={idx} className="flex gap-2 items-center">
                  <input
                    className="ui-field flex-1"
                    value={row.name || ''}
                    onChange={e => {
                      const next = [...form.royalty_splits];
                      next[idx] = { ...next[idx], name: e.target.value };
                      setField('royalty_splits', next);
                    }}
                    placeholder="Tên tác giả / đơn vị"
                  />
                  <input
                    type="number"
                    min={0}
                    max={100}
                    className="ui-field w-24 font-mono"
                    value={row.percent ?? 0}
                    onChange={e => {
                      const next = [...form.royalty_splits];
                      next[idx] = { ...next[idx], percent: Number(e.target.value) };
                      setField('royalty_splits', next);
                    }}
                  />
                  <span className="font-mono text-[13px]">%</span>
                  <button
                    type="button"
                    onClick={() => setField('royalty_splits', form.royalty_splits.filter((_, i) => i !== idx))}
                    className="ui-icon-button"
                    aria-label="Xóa dòng chia bản quyền"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>

            {savedMsg && <p className="text-[13px] text-sonara-success">{savedMsg}</p>}
            {saveError && <p className="text-[13px] text-sonara-error">{saveError}</p>}

            <div className="flex flex-wrap gap-2.5 pt-1">
              <button type="submit" disabled={saving} className="ui-button">
                <Save size={15} /> {saving ? 'Đang lưu…' : 'Lưu thay đổi'}
              </button>
              {track.review_status !== 'PUBLISHED' && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => saveTrackInfo(true)}
                  className="ui-button ui-button-secondary"
                >
                  <Edit3 size={15} /> Lưu & Gửi duyệt lại
                </button>
              )}
            </div>
          </form>
        )}

        {tab === 'lyrics' && (
          <div className="space-y-4">
            {audioSrc ? (
              <div className="p-3.5 rounded-[10px] bg-sonara-elevated border border-sonara-border space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                  <span className="font-semibold text-sonara-text">Nghe bản nhạc & gắn mốc thời gian</span>
                  <span className="font-mono text-sonara-secondary">Vị trí hiện tại: {formatMs(currentTimeSec * 1000)}</span>
                </div>
                <audio
                  ref={audioRef}
                  controls
                  preload="metadata"
                  src={audioSrc}
                  onTimeUpdate={e => setCurrentTimeSec(e.currentTarget.currentTime || 0)}
                  className="w-full h-10"
                />
              </div>
            ) : (
              <p className="text-[13px] text-sonara-secondary">Bài hát chưa có file audio để nghe trực tiếp.</p>
            )}

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={!lyrics.length}
                onClick={stampSelectedLine}
                className="ui-button"
              >
                <Clock size={15} /> Đánh lại mốc thời gian cho câu #{lyrics.length ? selectedLyricIdx + 1 : 0} ({formatMs(currentTimeSec * 1000)})
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={saveSyncedLyrics}
                className="ui-button ui-button-secondary"
              >
                <Save size={15} /> {saving ? 'Đang lưu…' : 'Lưu lời đồng bộ'}
              </button>
            </div>

            <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
              {lyrics.length ? lyrics.map((l, i) => {
                const isSelected = i === selectedLyricIdx;
                return (
                  <div
                    key={i}
                    onClick={() => setSelectedLyricIdx(i)}
                    className={`flex items-center gap-2.5 px-3 py-2 rounded-[8px] cursor-pointer transition ${
                      isSelected
                        ? 'border-2 border-[#E5383B] bg-[#E5383B]/15 text-white'
                        : 'border border-sonara-border bg-sonara-elevated/40 text-sonara-secondary hover:bg-sonara-elevated'
                    }`}
                  >
                    <button
                      type="button"
                      title="Nhảy audio tới mốc này"
                      onClick={e => {
                        e.stopPropagation();
                        setSelectedLyricIdx(i);
                        if (audioRef.current) {
                          audioRef.current.currentTime = (Number(l.time_ms) || 0) / 1000;
                        }
                      }}
                      className={`font-mono text-[12px] px-2 py-0.5 rounded shrink-0 ${
                        isSelected ? 'bg-[#E5383B] text-white font-semibold' : 'bg-sonara-surface text-sonara-subtext'
                      }`}
                    >
                      {formatMs(l.time_ms)}
                    </button>
                    <input
                      value={l.text}
                      onFocus={() => setSelectedLyricIdx(i)}
                      onChange={e => {
                        const val = e.target.value;
                        setLyrics(prev => prev.map((item, idx) => (idx === i ? { ...item, text: val } : item)));
                      }}
                      className={`flex-1 bg-transparent outline-none text-[13px] ${
                        isSelected ? 'text-white font-medium placeholder:text-white/60' : 'text-sonara-text'
                      }`}
                      placeholder="Nhập nội dung câu hát…"
                    />
                    <button
                      type="button"
                      aria-label="Xóa câu lời"
                      onClick={e => {
                        e.stopPropagation();
                        setLyrics(prev => {
                          const next = prev.filter((_, idx) => idx !== i);
                          if (selectedLyricIdx >= next.length) setSelectedLyricIdx(Math.max(0, next.length - 1));
                          return next;
                        });
                      }}
                      className={`p-1 rounded hover:bg-black/20 ${isSelected ? 'text-white' : 'text-sonara-subtext'}`}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                );
              }) : (
                <p className="text-[13px] text-sonara-secondary py-2">Chưa có lời đồng bộ. Thêm câu hát bên dưới để bắt đầu gắn mốc.</p>
              )}
            </div>

            <div className="flex gap-2 pt-2 border-t border-sonara-border">
              <input
                className="ui-field flex-1"
                value={newLyricText}
                onChange={e => setNewLyricText(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addLyricLine(); } }}
                placeholder="Thêm câu lời mới rồi nhấn Enter hoặc nút Thêm…"
              />
              <button type="button" onClick={addLyricLine} className="ui-button ui-button-secondary">
                <Plus size={15} /> Thêm câu
              </button>
            </div>

            {savedMsg && <p className="text-[13px] text-sonara-success">{savedMsg}</p>}
            {saveError && <p className="text-[13px] text-sonara-error">{saveError}</p>}
          </div>
        )}

        {tab === 'stats' && (
          <div className="grid grid-cols-3 gap-4 font-mono">
            <div><p className="text-[11px] text-sonara-subtext">LƯỢT NGHE</p><p className="text-[22px] font-bold">{formatVnNumber(track.play_count)}</p></div>
            <div><p className="text-[11px] text-sonara-subtext">NGHE HẾT BÀI</p><p className="text-[22px] font-bold">78,4%</p></div>
            <div><p className="text-[11px] text-sonara-subtext">HUM MATCH</p><p className="text-[22px] font-bold">84</p></div>
          </div>
        )}
        {tab === 'history' && (
          <ul className="space-y-2 text-[13px] text-sonara-secondary">
            <li>• {track.released_at ? String(track.released_at).slice(0, 10) : '—'}: Tạo bản phát hành và tải lên audio.</li>
            <li>• Trạng thái hiện tại: <strong>{(statusMeta[track.review_status] || statusMeta.PUBLISHED).label}</strong></li>
          </ul>
        )}
      </div>
    </div>
  );
}
