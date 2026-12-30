import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Play, Check, X, RotateCcw, Search, ThumbsUp, ThumbsDown, Volume2, Sparkles, Upload } from 'lucide-react';
import { usePlayerStore } from '../../context/usePlayerStore';
import { useAppStore } from '../../context/useAppStore';
import { apiRequest } from '../../lib/apiClient';
import { playableTrack } from '../../utils/catalogEntities';
import { formatTime } from '../../utils/formatters';

function RecordedAudioPreview({ recordedAudioUrl, processedAudioUrl, queryProcessing }) {
  const hasFiltered = Boolean(processedAudioUrl);
  const hasRaw = Boolean(recordedAudioUrl);
  const [sourceKind, setSourceKind] = useState(hasFiltered ? 'filtered' : 'raw');

  useEffect(() => {
    setSourceKind(hasFiltered ? 'filtered' : 'raw');
  }, [hasFiltered, processedAudioUrl, recordedAudioUrl]);

  if (!hasFiltered && !hasRaw) return null;

  const activeUrl = sourceKind === 'filtered' && hasFiltered ? processedAudioUrl : recordedAudioUrl;
  const filters = queryProcessing?.applied_filters || [];

  return (
    <div className="p-3.5 rounded-[10px] bg-sonara-elevated/70 border border-sonara-border space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[12px] font-semibold text-sonara-text">
          <Volume2 size={14} className="text-[#E5383B] shrink-0" />
          <span>Nghe lại đoạn bạn vừa thu âm</span>
          {queryProcessing?.processed_seconds && (
            <span className="font-mono text-[11px] font-normal text-sonara-subtext">
              ({queryProcessing.processed_seconds}s sau xử lý)
            </span>
          )}
        </div>
        {hasFiltered && hasRaw && (
          <div className="flex items-center p-0.5 rounded-[8px] bg-sonara-surface border border-sonara-border text-[11px]">
            <button
              type="button"
              onClick={() => setSourceKind('filtered')}
              className={`px-2 py-1 rounded-[6px] inline-flex items-center gap-1 transition-colors ${
                sourceKind === 'filtered' ? 'bg-[#E5383B] text-white font-medium' : 'text-sonara-secondary hover:text-sonara-text'
              }`}
            >
              <Sparkles size={11} /> Đã lọc AI
            </button>
            <button
              type="button"
              onClick={() => setSourceKind('raw')}
              className={`px-2 py-1 rounded-[6px] transition-colors ${
                sourceKind === 'raw' ? 'bg-sonara-elevated text-sonara-text font-medium' : 'text-sonara-secondary hover:text-sonara-text'
              }`}
            >
              Bản gốc
            </button>
          </div>
        )}
      </div>

      {activeUrl && (
        <audio key={activeUrl} controls preload="metadata" src={activeUrl} className="w-full h-9" />
      )}

      {filters.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {filters.map(label => (
            <span
              key={label}
              className="px-2 py-0.5 rounded-[6px] bg-sonara-surface border border-sonara-border text-[11px] text-sonara-secondary"
            >
              {label}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function HumResultView({ result, recordedAudioUrl = '', onReRecord, onUploadFile, onNoMatch }) {
  const [preview, setPreview] = useState(null);
  const [previewFallback, setPreviewFallback] = useState(false);
  const toggleHumModal = usePlayerStore(s => s.toggleHumModal);
  const setToast = usePlayerStore(s => s.setToast);
  const addHumEntry = useAppStore(s => s.addHumHistory);
  const [feedback, setFeedback] = useState(null);
  const [busyFeedback, setBusyFeedback] = useState(false);
  const [topLimit, setTopLimit] = useState(5);

  const best = result?.best_match;
  const alternatives = result?.alternatives || [];
  const allCandidates = result?.top20_results?.length
    ? result.top20_results
    : best
    ? [best, ...alternatives]
    : [];
  const visibleAlternatives = allCandidates.slice(1, topLimit);
  const maxAvailable = allCandidates.length;

  useEffect(() => {
    setTopLimit(5);
    setFeedback(null);
  }, [result?.log_id]);

  useEffect(() => {
    if (result?.status === 'matched' && best) {
      addHumEntry?.({
        id: result.log_id || `hum_${Date.now()}`,
        trackId: best.id,
        title: best.title,
        artist: best.artist,
        coverUrl: best.coverUrl,
        confidence: best.confidence ?? null,
        matchOffsetMs: best.match_offset_ms ?? 0,
        at: Date.now(),
      });
    }
  }, [best, result?.status, result?.log_id, addHumEntry]);

  if (!best) {
    return (
      <div className="py-5 space-y-5 text-center" role="status">
        <div className="w-12 h-12 rounded-[10px] bg-sonara-elevated border border-sonara-border mx-auto grid place-items-center text-sonara-secondary">
          <Search size={22} strokeWidth={1.5} />
        </div>
        <div className="space-y-2">
          <h3 className="text-[20px] font-bold">Chưa tìm được bài phù hợp</h3>
          <p className="text-[14px] text-sonara-secondary max-w-sm mx-auto">
            Thử ngân nga lại đoạn điệp khúc rõ nhịp hơn hoặc tìm theo tên bài hát, lời bài hát.
          </p>
        </div>
        {recordedAudioUrl && (
          <div className="text-left">
            <RecordedAudioPreview recordedAudioUrl={recordedAudioUrl} processedAudioUrl="" queryProcessing={null} />
          </div>
        )}
        <div className="flex flex-wrap justify-center gap-3">
          <button type="button" className="ui-button" onClick={onReRecord}>
            <RotateCcw size={16} strokeWidth={1.5} /> Hum lại
          </button>
          {onUploadFile && (
            <button type="button" className="ui-button ui-button-secondary" onClick={onUploadFile}>
              <Upload size={16} strokeWidth={1.5} /> Tải file audio lên
            </button>
          )}
          <Link className="ui-button ui-button-secondary" to="/search" onClick={() => toggleHumModal(false)}>
            Tìm bằng chữ / lời bài hát
          </Link>
        </div>
      </div>
    );
  }

  const playFromMatchedSegment = (track) => {
    if (!track.excerpt_url && (!playableTrack(track) || !track.audioUrl)) {
      setToast('Chưa có âm thanh để nghe thử.');
      return;
    }
    setPreviewFallback(false);
    setPreview(current => current === track ? null : track);
  };

  const renderPreview = (track) => {
    if (preview !== track) return null;
    const start = Math.max(0, (track.match_offset_ms ?? 0) / 1000);
    const end = track.match_end_ms / 1000 > start ? track.match_end_ms / 1000 : start + 10;
    const fullUrl = track.audioUrl ? `${track.audioUrl}#t=${start},${end}` : '';
    const usingExcerpt = Boolean(track.excerpt_url) && !previewFallback;
    const url = usingExcerpt ? track.excerpt_url : fullUrl;
    if (!url) return null;
    return (
      <div className="w-full space-y-2 rounded-[10px] bg-sonara-elevated p-3">
        <p className="text-[13px] text-sonara-secondary">
          Đoạn khớp {formatTime(Math.round(start))} – {formatTime(Math.round(end))}
        </p>
        <audio
          key={url}
          autoPlay
          controls
          src={url}
          className="w-full h-9"
          aria-label={'Đoạn khớp của ' + track.title}
          onError={() => {
            if (usingExcerpt && fullUrl) {
              setPreviewFallback(true);
            } else {
              setToast('Không phát được đoạn khớp. Vui lòng thử lại.');
            }
          }}
        />
      </div>
    );
  };

  const sendFeedback = async (value) => {
    if (busyFeedback || feedback === value) return;
    setFeedback(value);
    if (!result?.log_id) return;
    setBusyFeedback(true);
    try {
      await apiRequest(`/hum/logs/${result.log_id}/feedback`, {
        method: 'POST',
        body: { feedback: value },
      });
    } catch {}
    finally {
      setBusyFeedback(false);
    }
  };

  return (
    <div className="space-y-4 py-2" onPlayCapture={event => {
      usePlayerStore.getState().pause();
      event.currentTarget.querySelectorAll('audio').forEach(audio => {
        if (audio !== event.target) audio.pause();
      });
    }}>
      {result?.engine_used === false && (
        <div className="px-3 py-2 rounded-[8px] border border-amber-500/40 bg-amber-500/10 text-[12px] text-amber-200">
          Đang hiển thị gợi ý dự phòng (AI QBH Engine chưa sẵn sàng{result?.fallback_reason ? `: ${result.fallback_reason}` : ''}) — không phải kết quả đối sánh giai điệu thực tế.
        </div>
      )}

      {/* Playback of Recorded & Filtered Audio */}
      <RecordedAudioPreview
        recordedAudioUrl={recordedAudioUrl}
        processedAudioUrl={result?.processed_audio_url}
        queryProcessing={result?.query_processing}
      />

      {/* Best Match Card */}
      <div className="p-4 rounded-[10px] bg-sonara-elevated border border-sonara-border space-y-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[12px] font-semibold uppercase tracking-[0.06em] text-sonara-secondary">
            Khớp nhất với giai điệu của bạn (#1)
          </span>
          {Number.isFinite(best.confidence) && (
            <span className="font-mono text-[12px] font-semibold px-2 py-0.5 rounded-[6px] bg-[#E5383B] text-white">
              Điểm tương đồng {best.confidence}/100
            </span>
          )}
        </div>

        <div className="flex items-center gap-4">
          <img
            src={best.coverUrl || '/images/catalog-placeholder.svg'}
            alt={best.title}
            className="w-20 h-20 rounded-[6px] object-cover shrink-0 border border-sonara-border"
          />
          <div className="min-w-0 flex-1 space-y-1">
            {best.isDemoTrack ? (
              <p className="block text-[18px] font-bold leading-snug truncate">{best.title}</p>
            ) : (
              <Link
                to={`/track/${best.id}`}
                onClick={() => toggleHumModal(false)}
                className="block text-[18px] font-bold leading-snug hover:underline truncate"
              >
                {best.title}
              </Link>
            )}
            <p className="text-[14px] text-sonara-secondary truncate">{best.artist}</p>
            <p className="text-[12px] text-sonara-subtext font-mono">
              Đoạn khớp tại {formatTime(Math.round((best.match_offset_ms ?? 0) / 1000))}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            className="ui-button flex-1 min-w-[180px]"
            onClick={() => playFromMatchedSegment(best)}
          >
            <Play size={16} strokeWidth={1.5} fill="currentColor" />
            {preview === best ? 'Đóng đoạn khớp' : 'Nghe đoạn khớp'}
          </button>
          <button type="button" className="ui-button ui-button-secondary" onClick={onReRecord}>
            <RotateCcw size={15} strokeWidth={1.5} /> Hum lại
          </button>
          {onUploadFile && (
            <button type="button" className="ui-button ui-button-secondary" onClick={onUploadFile} title="Tải file audio khác lên để tìm">
              <Upload size={15} strokeWidth={1.5} /> Tải file
            </button>
          )}
        </div>

        {renderPreview(best)}

        {/* Light, non-intrusive feedback */}
        <div className="flex items-center justify-between gap-2 pt-3 border-t border-sonara-border text-[12px] text-sonara-secondary">
          <span>Kết quả này có đúng bài bạn tìm?</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => sendFeedback('correct')}
              className={`px-2.5 py-1.5 rounded-[10px] border text-[12px] inline-flex items-center gap-1 transition-colors ${
                feedback === 'correct'
                  ? 'border-sonara-success text-sonara-success bg-sonara-success/10'
                  : 'border-sonara-border hover:bg-sonara-surface'
              }`}
            >
              {feedback === 'correct' ? <Check size={13} /> : <ThumbsUp size={13} />} Đúng bài này
            </button>
            <button
              type="button"
              onClick={() => { sendFeedback('incorrect'); onNoMatch?.(); }}
              className={`px-2.5 py-1.5 rounded-[10px] border text-[12px] inline-flex items-center gap-1 transition-colors ${
                feedback === 'incorrect'
                  ? 'border-sonara-error text-sonara-error bg-sonara-error/10'
                  : 'border-sonara-border hover:bg-sonara-surface'
              }`}
            >
              {feedback === 'incorrect' ? <X size={13} /> : <ThumbsDown size={13} />} Không phải
            </button>
          </div>
        </div>
      </div>

      {/* Top 5 / Top 10 / Top 20 Selector & Candidate List */}
      {allCandidates.length > 1 && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-[12px] font-semibold uppercase tracking-[0.06em] text-sonara-subtext">
              Gợi ý gần giống (Top {Math.min(topLimit, maxAvailable)})
            </h4>
            <div className="flex items-center p-0.5 rounded-[8px] bg-sonara-elevated border border-sonara-border text-[11px]">
              {[5, 10, 20].map(k => {
                const disabled = k > 5 && maxAvailable <= (k === 10 ? 5 : 10);
                return (
                  <button
                    key={k}
                    type="button"
                    disabled={disabled}
                    onClick={() => setTopLimit(k)}
                    className={`px-2.5 py-1 rounded-[6px] font-mono transition-colors ${
                      topLimit === k
                        ? 'bg-[#E5383B] text-white font-semibold'
                        : disabled
                        ? 'text-sonara-subtext/40 cursor-not-allowed'
                        : 'text-sonara-secondary hover:text-sonara-text'
                    }`}
                  >
                    Top {k}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="rounded-[10px] border border-sonara-border divide-y divide-sonara-border bg-sonara-surface max-h-80 overflow-y-auto">
            {visibleAlternatives.map((item, idx) => (
              <div key={`${item.id}_${idx}`} className="flex flex-wrap items-center gap-3 p-2.5 hover:bg-sonara-elevated transition-colors">
                <span className="w-6 text-center font-mono text-[11px] font-semibold text-sonara-subtext shrink-0">
                  #{idx + 2}
                </span>
                <img
                  src={item.coverUrl || '/images/catalog-placeholder.svg'}
                  alt=""
                  className="w-10 h-10 rounded-[6px] object-cover shrink-0"
                />
                <div className="min-w-0 flex-1">
                  {item.isDemoTrack ? (
                    <p className="block text-[14px] font-medium truncate">{item.title}</p>
                  ) : (
                    <Link
                      to={`/track/${item.id}`}
                      onClick={() => toggleHumModal(false)}
                      className="block text-[14px] font-medium truncate hover:underline"
                    >
                      {item.title}
                    </Link>
                  )}
                  <p className="text-[12px] text-sonara-secondary truncate">
                    {item.artist}
                    {Number.isFinite(item.match_offset_ms) && (
                      <span className="font-mono text-sonara-subtext">
                        {' '}· {formatTime(Math.round(item.match_offset_ms / 1000))}
                      </span>
                    )}
                  </p>
                </div>
                {Number.isFinite(item.confidence) && (
                  <span className="font-mono text-[12px] text-sonara-secondary shrink-0">
                    {item.confidence}/100
                  </span>
                )}
                <button
                  type="button"
                  aria-label={(preview === item ? 'Đóng đoạn khớp ' : 'Nghe đoạn khớp ') + item.title}
                  onClick={() => playFromMatchedSegment(item)}
                  className="ui-icon-button"
                >
                  {preview === item ? <X size={15} /> : <Play size={15} strokeWidth={1.5} />}
                </button>
                {renderPreview(item)}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
