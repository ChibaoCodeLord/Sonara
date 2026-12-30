import React, { useEffect, useRef, useState } from 'react';
import {
  Upload, CheckCircle2, AlertTriangle, Plus, Trash2, Play, Pause,
  Clock, GripVertical, Eye, Send
} from 'lucide-react';
import { apiRequest } from '../../lib/apiClient';
import { useCreatorCtx } from './CreatorApp';
import { makeTypoCover } from '../../data/viSeedData';

const DRAFT_KEY = 'sonara-creator-upload-draft-v1';

export function CreatorUpload() {
  const { activeArtist } = useCreatorCtx();
  const [step, setStep] = useState(1);
  const [audioFile, setAudioFile] = useState(null);
  const [audioUrlPreview, setAudioUrlPreview] = useState('');
  const [audioMeta, setAudioMeta] = useState(null);
  const [coverFile, setCoverFile] = useState(null);
  const [coverPreview, setCoverPreview] = useState('');
  const [coverDim, setCoverDim] = useState(null);
  const [uploadError, setUploadError] = useState('');
  const [draft, setDraft] = useState(() => {
    try {
      const saved = localStorage.getItem(DRAFT_KEY);
      if (saved) return JSON.parse(saved);
    } catch {}
    return {
      title: '',
      mainArtist: activeArtist?.name || '',
      featuredArtists: '',
      genre: 'V-Pop',
      language: 'vi',
      explicit: false,
      isrc: '',
      writer: '',
      producer: '',
      splits: [{ name: activeArtist?.name || 'Nghệ sĩ chính', percent: 100 }],
      lyricsText: 'Chiều buông nghiêng qua mái ngói cũ\nPhố vắng nghe tiếng lá rơi khẽ bên thềm\nNắng có mang em về qua ngõ nhỏ hôm nào',
      syncedLyrics: [],
      humOptIn: true,
      copyrightOwned: false,
      scheduledAt: '',
    };
  });

  const [uploadProgress, setUploadProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [playingSync, setPlayingSync] = useState(false);
  const [syncIndex, setSyncIndex] = useState(0);
  const audioRef = useRef(null);

  // Auto-save draft
  useEffect(() => {
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); } catch {}
  }, [draft]);

  const setField = (k, v) => setDraft(prev => ({ ...prev, [k]: v }));

  const handleAudioSelect = file => {
    if (!file) return;
    setAudioFile(file);
    const url = URL.createObjectURL(file);
    setAudioUrlPreview(url);
    setUploadProgress(100);
    const audioEl = new Audio(url);
    audioEl.onloadedmetadata = () => {
      setAudioMeta({
        durationSec: Math.round(audioEl.duration),
        sizeMb: (file.size / 1048576).toFixed(1),
        format: file.name.split('.').pop()?.toUpperCase() || 'AUDIO',
        qualityOk: file.size > 200000 && audioEl.duration >= 10,
      });
    };
  };

  const handleCoverSelect = file => {
    if (!file) return;
    setCoverFile(file);
    const url = URL.createObjectURL(file);
    setCoverPreview(url);
    const img = new Image();
    img.onload = () => setCoverDim({ width: img.width, height: img.height, ok: img.width >= 3000 && img.height >= 3000 });
    img.src = url;
  };

  const lyricLines = draft.lyricsText.split('\n').map(s => s.trim()).filter(Boolean);

  const stampCurrentLine = () => {
    const ms = Math.round((audioRef.current?.currentTime || syncIndex * 4) * 1000);
    const line = lyricLines[syncIndex];
    if (!line) return;
    setField('syncedLyrics', [...draft.syncedLyrics.filter(x => x.index !== syncIndex), { index: syncIndex, time_ms: ms, text: line }]);
    setSyncIndex(prev => Math.min(lyricLines.length - 1, prev + 1));
  };

  const totalSplit = draft.splits.reduce((s, r) => s + Number(r.percent || 0), 0);

  const submitTrack = async (asDraft = false) => {
    setBusy(true);
    setUploadError('');
    try {
      const form = new FormData();
      if (audioFile) form.append('audio', audioFile);
      if (coverFile) form.append('cover', coverFile);
      if (activeArtist?.id) form.append('artist_id', activeArtist.id);
      form.append('title', draft.title || 'Bản phát hành mới');
      form.append('genre', draft.genre);
      form.append('language', draft.language);
      form.append('explicit', String(draft.explicit));
      form.append('isrc', draft.isrc);
      form.append('hum_index_opt_in', String(draft.humOptIn));
      form.append('submit', String(!asDraft));
      if (draft.scheduledAt) form.append('scheduled_release_at', draft.scheduledAt);
      form.append('credits', JSON.stringify({ writer: draft.writer, producer: draft.producer }));
      form.append('royalty_splits', JSON.stringify(draft.splits));
      form.append('synced_lyrics', JSON.stringify(draft.syncedLyrics.map(({ time_ms, text }) => ({ time_ms, text }))));
      await apiRequest('/creator/tracks', { method: 'POST', body: form });
      if (!asDraft) localStorage.removeItem(DRAFT_KEY);
      setSubmitted(true);
    } catch (err) {
      setUploadError(err?.message || 'Không thể tải bài hát lên. Vui lòng kiểm tra file audio và thử lại.');
    } finally {
      setBusy(false);
    }
  };

  if (submitted) {
    return (
      <div className="max-w-xl mx-auto ui-panel text-center py-10 space-y-4">
        <CheckCircle2 size={44} className="mx-auto text-sonara-success" />
        <h1 className="text-[22px] font-bold">Đã gửi bài hát lên hàng đợi duyệt</h1>
        <p className="text-[14px] text-sonara-secondary">
          “{draft.title || 'Bài hát mới'}” sẽ được kiểm tra chất lượng âm thanh và xuất bản đúng lịch của bạn.
        </p>
        <button type="button" onClick={() => setSubmitted(false)} className="ui-button">Tải thêm bài khác</button>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-[24px] font-bold">Tải bài hát mới</h1>
          <p className="text-[12px] text-sonara-secondary">Bản nháp được tự động lưu cục bộ trong khi bạn nhập liệu.</p>
        </div>
        <span className="font-mono text-[12px] text-sonara-secondary">Bước {step} / 7</span>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {['1. File Audio', '2. Thông tin', '3. Ảnh bìa', '4. Credits & Chia tỷ lệ', '5. Lời đồng bộ', '6. Bản quyền & Hum', '7. Xem trước & Gửi'].map((label, i) => (
          <button key={label} type="button" onClick={() => setStep(i + 1)} className={`px-3 py-1.5 rounded-[8px] text-[12px] font-medium border ${step === i + 1 ? 'bg-[#E5383B] border-[#E5383B] text-white' : 'bg-sonara-surface border-sonara-border text-sonara-secondary'}`}>
            {label}
          </button>
        ))}
      </div>

      <div className="ui-panel space-y-5">
        {uploadError && (
          <div className="ui-error">
            <AlertTriangle size={18} className="shrink-0 mt-0.5" />
            <p className="text-[13px]">{uploadError}</p>
          </div>
        )}
        {step === 1 && (
          <div className="space-y-4">
            <h2 className="text-[18px] font-bold">Tải lên tệp âm thanh gốc</h2>
            <label className="block border border-dashed border-sonara-borderLight rounded-[10px] p-8 text-center cursor-pointer hover:bg-sonara-elevated transition-colors">
              <Upload size={28} className="mx-auto mb-2 text-[#E5383B]" />
              <p className="font-semibold text-[14px]">Kéo thả hoặc chọn file WAV / FLAC / MP3</p>
              <p className="text-[12px] text-sonara-secondary mt-1">Tối đa 100 MB · Khuyến nghị WAV/FLAC 16-bit 44.1kHz trở lên</p>
              <input type="file" accept="audio/*" className="sr-only" onChange={e => handleAudioSelect(e.target.files?.[0])} />
            </label>
            {audioFile && (
              <div className="p-4 rounded-[10px] bg-sonara-elevated border border-sonara-border space-y-2">
                <div className="flex justify-between text-[13px]">
                  <span className="font-semibold truncate">{audioFile.name}</span>
                  <span className="font-mono text-sonara-success">{uploadProgress}%</span>
                </div>
                <div className="h-1.5 rounded-full bg-sonara-track overflow-hidden"><div className="h-full bg-[#E5383B]" style={{ width: `${uploadProgress}%` }} /></div>
                {audioMeta && (
                  <p className="font-mono text-[12px] text-sonara-secondary">
                    {audioMeta.format} · {audioMeta.sizeMb} MB · {audioMeta.durationSec}s · {audioMeta.qualityOk ? 'Đạt chuẩn phát trực tuyến' : 'Thời lượng hơi ngắn'}
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {step === 2 && (
          <div className="grid sm:grid-cols-2 gap-4">
            <label className="ui-label sm:col-span-2">Tên bài hát<input className="ui-field" value={draft.title} onChange={e => setField('title', e.target.value)} placeholder="VD: Nắng Có Mang Em Về" /></label>
            <label className="ui-label">Nghệ sĩ chính<input className="ui-field" value={draft.mainArtist} onChange={e => setField('mainArtist', e.target.value)} /></label>
            <label className="ui-label">Nghệ sĩ góp giọng (feat.)<input className="ui-field" value={draft.featuredArtists} onChange={e => setField('featuredArtists', e.target.value)} placeholder="VD: Lâm Bảo Ngọc" /></label>
            <label className="ui-label">Thể loại<select className="ui-field" value={draft.genre} onChange={e => setField('genre', e.target.value)}>{['V-Pop', 'Indie Việt', 'Ballad', 'Rap / Hip-Hop', 'R&B', 'Acoustic', 'Rock', 'EDM'].map(g => <option key={g}>{g}</option>)}</select></label>
            <label className="ui-label">Ngôn ngữ lời<select className="ui-field" value={draft.language} onChange={e => setField('language', e.target.value)}><option value="vi">Tiếng Việt</option><option value="en">Tiếng Anh</option><option value="instrumental">Không lời</option></select></label>
            <label className="ui-label">Mã ISRC (tuỳ chọn)<input className="ui-field font-mono" value={draft.isrc} onChange={e => setField('isrc', e.target.value)} placeholder="VN-A01-26-00001" /></label>
            <label className="flex items-center gap-2 text-[13px] pt-6"><input type="checkbox" checked={draft.explicit} onChange={e => setField('explicit', e.target.checked)} className="accent-[#E5383B]" /> Nhãn nội dung nhạy cảm (Explicit)</label>
          </div>
        )}

        {step === 3 && (
          <div className="flex flex-col sm:flex-row gap-6 items-start">
            <img src={coverPreview || makeTypoCover(draft.title || 'Sonara Release', draft.mainArtist || 'Creator', '#264238')} alt="Xem trước ảnh bìa" className="w-44 h-44 rounded-[6px] object-cover border border-sonara-border shrink-0" />
            <div className="space-y-3 flex-1">
              <h2 className="text-[18px] font-bold">Ảnh bìa bài hát</h2>
              <p className="text-[13px] text-sonara-secondary">Tỷ lệ vuông 1:1, kích thước khuyến nghị tối thiểu <strong>3000 × 3000px</strong> (JPG/PNG).</p>
              <input type="file" accept="image/jpeg,image/png,image/webp" onChange={e => handleCoverSelect(e.target.files?.[0])} className="text-[13px]" />
              {coverDim && (
                <p className={`text-[12px] font-mono ${coverDim.ok ? 'text-sonara-success' : 'text-sonara-warning'}`}>
                  Kích thước ảnh: {coverDim.width} × {coverDim.height}px {coverDim.ok ? '· Đạt chuẩn 3000px' : '· Khuyên dùng ảnh từ 3000×3000px trở lên'}
                </p>
              )}
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="space-y-4">
            <h2 className="text-[18px] font-bold">Credits & Chia tỷ lệ đồng tác giả</h2>
            <div className="grid sm:grid-cols-2 gap-4">
              <label className="ui-label">Tác giả / Nhạc sĩ<input className="ui-field" value={draft.writer} onChange={e => setField('writer', e.target.value)} placeholder="Nguyễn Hải Đăng" /></label>
              <label className="ui-label">Nhà sản xuất / Hòa âm<input className="ui-field" value={draft.producer} onChange={e => setField('producer', e.target.value)} placeholder="Khang Minh Studio" /></label>
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-semibold">Tỷ lệ phân chia bản quyền (Tổng: <span className={`font-mono ${totalSplit === 100 ? 'text-sonara-success' : 'text-sonara-error'}`}>{totalSplit}%</span>)</span>
                <button type="button" onClick={() => setField('splits', [...draft.splits, { name: '', percent: 0 }])} className="ui-text-link text-[12px]"><Plus size={14} /> Thêm đồng tác giả</button>
              </div>
              {draft.splits.map((row, idx) => (
                <div key={idx} className="flex gap-2 items-center">
                  <input className="ui-field flex-1" value={row.name} onChange={e => { const next = [...draft.splits]; next[idx].name = e.target.value; setField('splits', next); }} placeholder="Tên tác giả / đơn vị" />
                  <input type="number" min={0} max={100} className="ui-field w-24 font-mono" value={row.percent} onChange={e => { const next = [...draft.splits]; next[idx].percent = Number(e.target.value); setField('splits', next); }} />
                  <span className="font-mono text-[13px]">%</span>
                  {draft.splits.length > 1 && <button type="button" onClick={() => setField('splits', draft.splits.filter((_, i) => i !== idx))} className="ui-icon-button"><Trash2 size={14} /></button>}
                </div>
              ))}
            </div>
          </div>
        )}

        {step === 5 && (
          <div className="space-y-4">
            <h2 className="text-[18px] font-bold">Trình soạn lời đồng bộ theo thời gian</h2>
            <div className="grid md:grid-cols-2 gap-4">
              <label className="ui-label">
                Dán lời bài hát (mỗi dòng một câu)
                <textarea rows={8} className="ui-field" value={draft.lyricsText} onChange={e => setField('lyricsText', e.target.value)} />
              </label>
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <audio ref={audioRef} src={audioUrlPreview || '/audio/bau_troi_moi.wav'} controls className="w-full h-10" onPlay={() => setPlayingSync(true)} onPause={() => setPlayingSync(false)} />
                </div>
                <button type="button" onClick={stampCurrentLine} className="ui-button w-full">
                  <Clock size={15} /> {playingSync ? 'Bấm để gắn mốc' : 'Gắn mốc thời gian'} cho dòng #{syncIndex + 1}
                </button>
                <div className="max-h-44 overflow-y-auto border border-sonara-border rounded-[10px] divide-y divide-sonara-border text-[12px]">
                  {lyricLines.map((line, i) => {
                    const stamped = draft.syncedLyrics.find(x => x.index === i);
                    return (
                      <button key={i} type="button" onClick={() => setSyncIndex(i)} className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-left ${syncIndex === i ? 'bg-sonara-elevated font-semibold' : ''}`}>
                        <span className="truncate">{line}</span>
                        <span className="font-mono text-sonara-subtext shrink-0">{stamped ? `${(stamped.time_ms / 1000).toFixed(1)}s` : '--'}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}

        {step === 6 && (
          <div className="space-y-4">
            <h2 className="text-[18px] font-bold">Quyền sở hữu & Chỉ mục Hum Search</h2>
            <label className="flex items-start gap-3 p-3.5 rounded-[10px] border border-sonara-border cursor-pointer">
              <input type="checkbox" checked={draft.humOptIn} onChange={e => setField('humOptIn', e.target.checked)} className="accent-[#E5383B] mt-1" />
              <div>
                <p className="text-[14px] font-semibold">Cho phép đưa bài hát vào chỉ mục Hum to Search</p>
                <p className="text-[12px] text-sonara-secondary mt-0.5">Người nghe ngân nga giai điệu bài hát này có thể tìm ra tác phẩm của bạn ngay lập tức.</p>
              </div>
            </label>
            <label className="flex items-start gap-3 p-3.5 rounded-[10px] border border-sonara-border cursor-pointer">
              <input type="checkbox" checked={draft.copyrightOwned} onChange={e => setField('copyrightOwned', e.target.checked)} className="accent-[#E5383B] mt-1" />
              <div>
                <p className="text-[14px] font-semibold">Khai báo bản quyền hợp pháp</p>
                <p className="text-[12px] text-sonara-secondary mt-0.5">Tôi xác nhận nắm toàn bộ quyền phát hành bản thu âm này và không vi phạm bản quyền bên thứ ba.</p>
              </div>
            </label>
          </div>
        )}

        {step === 7 && (
          <div className="space-y-5">
            <h2 className="text-[18px] font-bold flex items-center gap-2"><Eye size={18} /> Xem trước hiển thị với người nghe</h2>
            <div className="p-4 rounded-[10px] border border-sonara-border bg-sonara-elevated flex items-center gap-4">
              <img src={coverPreview || makeTypoCover(draft.title || 'Sonara Release', draft.mainArtist || 'Creator', '#264238')} alt="" className="w-20 h-20 rounded-[6px] object-cover" />
              <div className="min-w-0 flex-1">
                <p className="text-[18px] font-bold truncate">{draft.title || 'Chưa đặt tên bài hát'}</p>
                <p className="text-[14px] text-sonara-secondary">{draft.mainArtist}{draft.featuredArtists ? ` (feat. ${draft.featuredArtists})` : ''}</p>
                <p className="font-mono text-[12px] text-sonara-subtext mt-1">{draft.genre} · {draft.syncedLyrics.length} dòng lời đồng bộ · {draft.humOptIn ? 'Có chỉ mục Hum' : 'Không bật Hum'}</p>
              </div>
            </div>
            <label className="ui-label max-w-xs">
              Lên lịch phát hành (tuỳ chọn)
              <input type="datetime-local" className="ui-field font-mono" value={draft.scheduledAt} onChange={e => setField('scheduledAt', e.target.value)} />
            </label>
            {!draft.copyrightOwned && (
              <div className="ui-error"><AlertTriangle size={16} /><span>Hãy hoàn tất xác nhận bản quyền ở Bước 6 trước khi gửi duyệt.</span></div>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-sonara-border">
          <button type="button" disabled={step === 1} onClick={() => setStep(s => s - 1)} className="ui-button ui-button-secondary">Quay lại</button>
          <div className="flex items-center gap-2">
            <button type="button" disabled={busy} onClick={() => submitTrack(true)} className="ui-button ui-button-ghost">Lưu bản nháp</button>
            {step < 7 ? (
              <button type="button" onClick={() => setStep(s => s + 1)} className="ui-button">Bước tiếp theo</button>
            ) : (
              <button type="button" disabled={busy || !draft.copyrightOwned} onClick={() => submitTrack(false)} className="ui-button">
                <Send size={15} /> {busy ? 'Đang gửi…' : 'Gửi duyệt phát hành'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function CreatorAlbums() {
  const { activeArtist } = useCreatorCtx();
  const [albums, setAlbums] = useState([]);
  const [allTracks, setAllTracks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editingId, setEditingId] = useState(null);
  const [title, setTitle] = useState('');
  const [albumType, setAlbumType] = useState('single');
  const [releaseDate, setReleaseDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [albumTrackIds, setAlbumTrackIds] = useState([]);
  const [poolQuery, setPoolQuery] = useState('');
  const [dragPayload, setDragPayload] = useState(null);
  const [dropActive, setDropActive] = useState(false);
  const [dropIndex, setDropIndex] = useState(null);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const loadData = async () => {
    setLoading(true);
    try {
      const qs = activeArtist?.id ? `artist_id=${encodeURIComponent(activeArtist.id)}` : '';
      const [albumRows, trackRes] = await Promise.all([
        apiRequest(`/creator/albums${qs ? '?' + qs : ''}`).catch(() => []),
        apiRequest(`/creator/tracks?limit=100${qs ? '&' + qs : ''}`).catch(() => ({ tracks: [] })),
      ]);
      setAlbums(Array.isArray(albumRows) ? albumRows : []);
      setAllTracks(Array.isArray(trackRes?.tracks) ? trackRes.tracks : []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [activeArtist?.id]);

  const trackById = React.useMemo(() => new Map(allTracks.map(t => [t.id, t])), [allTracks]);
  const albumTracks = albumTrackIds.map(id => trackById.get(id)).filter(Boolean);
  const availableTracks = allTracks.filter(
    t => !albumTrackIds.includes(t.id) && t.title.toLowerCase().includes(poolQuery.trim().toLowerCase()),
  );

  const resetForm = () => {
    setEditingId(null);
    setTitle('');
    setAlbumType('single');
    setReleaseDate(new Date().toISOString().slice(0, 10));
    setAlbumTrackIds([]);
    setStatusMsg('');
    setErrorMsg('');
  };

  const selectAlbumToEdit = (album) => {
    setEditingId(album.id);
    setTitle(album.title || '');
    setAlbumType(album.album_type || 'album');
    setReleaseDate(album.release_date ? String(album.release_date).slice(0, 10) : new Date().toISOString().slice(0, 10));
    setAlbumTrackIds(Array.isArray(album.track_ids) ? album.track_ids : []);
    setStatusMsg('');
    setErrorMsg('');
  };

  const addTrackAt = (trackId, targetIdx = null) => {
    if (!trackId || albumTrackIds.includes(trackId)) return;
    setAlbumTrackIds(prev => {
      const next = [...prev];
      if (targetIdx === null || targetIdx < 0 || targetIdx >= next.length) next.push(trackId);
      else next.splice(targetIdx, 0, trackId);
      return next;
    });
  };

  const removeTrack = (trackId) => {
    setAlbumTrackIds(prev => prev.filter(id => id !== trackId));
  };

  const reorderTrack = (fromIdx, toIdx) => {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0) return;
    setAlbumTrackIds(prev => {
      if (fromIdx >= prev.length || toIdx >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return next;
    });
  };

  const parseDragData = (e) => {
    try {
      const raw = e.dataTransfer.getData('application/json') || e.dataTransfer.getData('text/plain');
      if (raw) return JSON.parse(raw);
    } catch {}
    return dragPayload;
  };

  const handleDropOnZone = (e, targetIdx = null) => {
    e.preventDefault();
    e.stopPropagation();
    const payload = parseDragData(e);
    setDropActive(false);
    setDropIndex(null);
    setDragPayload(null);
    if (!payload) return;
    if (payload.source === 'pool' && payload.trackId) {
      addTrackAt(payload.trackId, targetIdx);
    } else if (payload.source === 'album' && Number.isInteger(payload.index)) {
      const dest = targetIdx === null ? albumTrackIds.length - 1 : targetIdx;
      reorderTrack(payload.index, dest);
    }
  };

  const saveAlbum = async e => {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    setStatusMsg('');
    setErrorMsg('');
    try {
      const body = {
        title: title.trim(),
        album_type: albumType,
        release_date: releaseDate,
        track_ids: albumTrackIds,
        ...(activeArtist?.id ? { artist_id: activeArtist.id } : {}),
      };
      if (editingId) {
        await apiRequest(`/creator/albums/${editingId}`, { method: 'PATCH', body });
        setStatusMsg('Đã cập nhật bản phát hành.');
      } else {
        await apiRequest('/creator/albums', { method: 'POST', body });
        setStatusMsg('Đã tạo bản phát hành mới.');
        setTitle('');
        setAlbumTrackIds([]);
      }
      await loadData();
    } catch (err) {
      setErrorMsg(err?.message || 'Không thể lưu bản phát hành.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-[1320px] mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[24px] font-bold">Album, EP & Single</h1>
          <p className="text-[13px] text-sonara-secondary">Kéo thả các bài hát bạn quản lý vào bản phát hành và sắp xếp thứ tự phát.</p>
        </div>
        {editingId && (
          <button type="button" onClick={resetForm} className="ui-button ui-button-secondary">
            <Plus size={15} /> Tạo bản phát hành mới
          </button>
        )}
      </div>

      <div className="grid lg:grid-cols-12 gap-5 items-start">
        <form onSubmit={saveAlbum} className="lg:col-span-8 ui-panel space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="text-[16px] font-bold">
              {editingId ? 'Chỉnh sửa bản phát hành' : 'Tạo bản phát hành mới'}
            </h2>
            <span className="text-[12px] font-mono text-sonara-subtext">{albumTracks.length} bài đã chọn</span>
          </div>

          <div className="grid sm:grid-cols-3 gap-3">
            <label className="ui-label sm:col-span-3">
              Tên bản phát hành
              <input required className="ui-field" value={title} onChange={e => setTitle(e.target.value)} placeholder="VD: Đêm Sài Gòn" />
            </label>
            <label className="ui-label">
              Loại
              <select className="ui-field" value={albumType} onChange={e => setAlbumType(e.target.value)}>
                <option value="single">Single</option>
                <option value="ep">EP</option>
                <option value="album">Album</option>
              </select>
            </label>
            <label className="ui-label sm:col-span-2">
              Ngày phát hành
              <input type="date" className="ui-field font-mono" value={releaseDate} onChange={e => setReleaseDate(e.target.value)} />
            </label>
          </div>

          <div className="grid md:grid-cols-2 gap-4">
            {/* Left: Creator's real tracks pool */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-semibold text-sonara-text">
                  Kho bài hát của bạn ({availableTracks.length})
                </span>
                <span className="text-[11px] text-sonara-subtext">Kéo sang phải hoặc bấm +</span>
              </div>
              <input
                className="ui-field text-[13px]"
                value={poolQuery}
                onChange={e => setPoolQuery(e.target.value)}
                placeholder="Tìm bài hát của bạn…"
              />
              <div className="border border-sonara-border rounded-[10px] divide-y divide-sonara-border max-h-[320px] overflow-y-auto bg-sonara-surface/50">
                {loading ? (
                  <p className="p-4 text-[12px] text-sonara-subtext text-center">Đang tải danh sách bài hát…</p>
                ) : availableTracks.length ? (
                  availableTracks.map(t => (
                    <div
                      key={t.id}
                      draggable
                      onDragStart={e => {
                        const payload = { source: 'pool', trackId: t.id };
                        setDragPayload(payload);
                        e.dataTransfer.effectAllowed = 'copyMove';
                        e.dataTransfer.setData('application/json', JSON.stringify(payload));
                        e.dataTransfer.setData('text/plain', JSON.stringify(payload));
                      }}
                      onDragEnd={() => { setDragPayload(null); setDropActive(false); setDropIndex(null); }}
                      className="flex items-center gap-2.5 px-3 py-2 text-[13px] cursor-grab active:cursor-grabbing hover:bg-sonara-elevated transition"
                    >
                      <GripVertical size={14} className="text-sonara-subtext shrink-0" />
                      <img
                        src={t.coverUrl || t.cover_url || makeTypoCover(t.title, 'Single')}
                        onError={e => { e.currentTarget.onerror = null; e.currentTarget.src = makeTypoCover(t.title, 'Single'); }}
                        alt=""
                        className="w-8 h-8 rounded object-cover shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium">{t.title}</p>
                        <p className="text-[11px] text-sonara-subtext truncate">{t.genre || 'Chưa rõ thể loại'}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => addTrackAt(t.id)}
                        className="ui-icon-button shrink-0"
                        title="Thêm vào album"
                        aria-label={`Thêm ${t.title} vào album`}
                      >
                        <Plus size={14} />
                      </button>
                    </div>
                  ))
                ) : (
                  <p className="p-4 text-[12px] text-sonara-subtext text-center">
                    {allTracks.length === 0 ? 'Bạn chưa có bài hát nào. Hãy tải bài lên trước.' : 'Không còn bài hát phù hợp để thêm.'}
                  </p>
                )}
              </div>
            </div>

            {/* Right: Album tracklist dropzone */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-semibold text-sonara-text">
                  Danh sách bài trong bản phát hành ({albumTracks.length})
                </span>
                <span className="text-[11px] text-sonara-subtext">Thả vào đây & kéo để đổi thứ tự</span>
              </div>
              <div
                onDragOver={e => { e.preventDefault(); setDropActive(true); }}
                onDragLeave={e => { if (e.currentTarget === e.target) setDropActive(false); }}
                onDrop={e => handleDropOnZone(e, null)}
                className={`rounded-[10px] min-h-[364px] max-h-[364px] overflow-y-auto transition p-1.5 space-y-1.5 ${
                  dropActive
                    ? 'border-2 border-dashed border-[#E5383B] bg-[#E5383B]/10'
                    : 'border border-dashed border-sonara-border bg-sonara-elevated/30'
                }`}
              >
                {albumTracks.length ? (
                  albumTracks.map((t, idx) => (
                    <div
                      key={t.id}
                      draggable
                      onDragStart={e => {
                        const payload = { source: 'album', index: idx, trackId: t.id };
                        setDragPayload(payload);
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('application/json', JSON.stringify(payload));
                        e.dataTransfer.setData('text/plain', JSON.stringify(payload));
                      }}
                      onDragOver={e => { e.preventDefault(); e.stopPropagation(); setDropActive(true); setDropIndex(idx); }}
                      onDrop={e => handleDropOnZone(e, idx)}
                      onDragEnd={() => { setDragPayload(null); setDropActive(false); setDropIndex(null); }}
                      className={`flex items-center gap-2 px-2.5 py-2 rounded-[8px] text-[13px] cursor-grab active:cursor-grabbing bg-sonara-surface border transition ${
                        dropIndex === idx ? 'border-[#E5383B] ring-1 ring-[#E5383B]' : 'border-sonara-border hover:bg-sonara-elevated'
                      }`}
                    >
                      <GripVertical size={14} className="text-sonara-subtext shrink-0" />
                      <span className="font-mono text-[12px] text-sonara-subtext w-5 shrink-0">{idx + 1}.</span>
                      <img
                        src={t.coverUrl || t.cover_url || makeTypoCover(t.title, 'Single')}
                        onError={e => { e.currentTarget.onerror = null; e.currentTarget.src = makeTypoCover(t.title, 'Single'); }}
                        alt=""
                        className="w-8 h-8 rounded object-cover shrink-0"
                      />
                      <span className="truncate flex-1 font-medium">{t.title}</span>
                      <button
                        type="button"
                        onClick={() => removeTrack(t.id)}
                        className="ui-icon-button shrink-0 text-sonara-subtext hover:text-sonara-error"
                        title="Bỏ khỏi album"
                        aria-label={`Bỏ ${t.title} khỏi album`}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ))
                ) : (
                  <div className="h-[340px] flex flex-col items-center justify-center text-center px-4 text-sonara-subtext text-[13px] gap-1.5">
                    <Upload size={22} className="opacity-60" />
                    <p className="font-medium text-sonara-secondary">Kéo thả bài hát từ cột bên trái vào đây</p>
                    <p className="text-[12px]">Hoặc bấm nút + ở từng bài để thêm nhanh vào bản phát hành.</p>
                  </div>
                )}
              </div>
            </div>
          </div>

          {statusMsg && <p className="text-[13px] text-sonara-success">{statusMsg}</p>}
          {errorMsg && <p className="text-[13px] text-sonara-error">{errorMsg}</p>}

          <div className="flex flex-wrap gap-2.5">
            <button type="submit" disabled={saving} className="ui-button">
              <Plus size={15} /> {saving ? 'Đang lưu…' : editingId ? 'Lưu cập nhật' : 'Lưu bản phát hành'}
            </button>
            {editingId && (
              <button type="button" onClick={resetForm} className="ui-button ui-button-secondary">
                Hủy chỉnh sửa
              </button>
            )}
          </div>
        </form>

        <div className="lg:col-span-4 ui-panel space-y-3">
          <h2 className="text-[16px] font-bold">Danh sách đã tạo ({albums.length})</h2>
          {loading ? (
            <p className="text-[13px] text-sonara-subtext py-3">Đang tải…</p>
          ) : albums.length ? (
            <div className="divide-y divide-sonara-border">
              {albums.map(a => {
                const isEditing = editingId === a.id;
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => selectAlbumToEdit(a)}
                    className={`w-full text-left flex items-center justify-between gap-2 py-3 px-2 rounded-[8px] transition ${
                      isEditing ? 'bg-[#E5383B]/15 border border-[#E5383B]' : 'hover:bg-sonara-elevated/60'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-[14px] truncate">{a.title}</p>
                      <p className="text-[12px] text-sonara-secondary uppercase font-mono">
                        {a.album_type} · {a.total_tracks || 0} bài
                      </p>
                    </div>
                    <span className="font-mono text-[12px] text-sonara-subtext shrink-0">
                      {String(a.release_date || '').slice(0, 10)}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="text-[13px] text-sonara-subtext py-3">Chưa có bản phát hành nào. Hãy tạo bản đầu tiên ở bên trái.</p>
          )}
        </div>
      </div>
    </div>
  );
}
