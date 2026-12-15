import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Play, Check, X, RotateCcw, Search, ThumbsUp, ThumbsDown } from 'lucide-react';
import { usePlayerStore } from '../../store/usePlayerStore';
import { useAppStore } from '../../store/useAppStore';
import { apiRequest } from '../../utils/apiClient';
import { playableTrack } from '../../utils/catalogEntities';
import { formatTime } from '../../utils/formatters';

export function HumResultView({ result, onReRecord, onNoMatch }) {
  const playSong = usePlayerStore(s => s.playSong);
  const seekTo = usePlayerStore(s => s.seekTo);
  const toggleHumModal = usePlayerStore(s => s.toggleHumModal);
  const setToast = usePlayerStore(s => s.setToast);
  const addHumEntry = useAppStore(s => s.addHumHistory);
  const [feedback, setFeedback] = useState(null);
  const [busyFeedback, setBusyFeedback] = useState(false);

  const best = result?.best_match;
  const alternatives = result?.alternatives || [];

  useEffect(() => {
    if (best) {
      addHumEntry?.({
        id: result.log_id || `hum_${Date.now()}`,
        trackId: best.id,
        title: best.title,
        artist: best.artist,
        coverUrl: best.coverUrl,
        confidence: best.confidence || 92,
        matchOffsetMs: best.match_offset_ms ?? 0,
        at: Date.now(),
      });
    }
  }, [best, result?.log_id, addHumEntry]);

  if (!best) {
    return (
      <div className="py-6 space-y-5 text-center" role="status">
        <div className="w-12 h-12 rounded-[10px] bg-sonara-elevated border border-sonara-border mx-auto grid place-items-center text-sonara-secondary">
          <Search size={22} strokeWidth={1.5} />
        </div>
        <div className="space-y-2">
          <h3 className="text-[20px] font-bold">Chưa tìm được bài phù hợp</h3>
          <p className="text-[14px] text-sonara-secondary max-w-sm mx-auto">
            Thử ngân nga lại đoạn điệp khúc rõ nhịp hơn hoặc tìm theo tên bài hát, lời bài hát.
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-3">
          <button type="button" className="ui-button" onClick={onReRecord}>
            <RotateCcw size={16} strokeWidth={1.5} /> Hum lại
          </button>
          <Link className="ui-button ui-button-secondary" to="/search" onClick={() => toggleHumModal(false)}>
            Tìm bằng chữ / lời bài hát
          </Link>
        </div>
      </div>
    );
  }

  const playFromMatchedSegment = (track) => {
    if (!playableTrack(track)) {
      setToast('Bài này chỉ có thông tin metadata trong catalog.');
      return;
    }
    playSong(track);
    const offsetSec = Math.max(0, Math.round((track.match_offset_ms ?? 0) / 1000));
    if (offsetSec > 0) {
      setTimeout(() => seekTo(offsetSec), 250);
    }
    toggleHumModal(false);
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
    <div className="space-y-5 py-2">
      {result?.engine_used === false && (
        <div className="px-3 py-2 rounded-[8px] border border-amber-500/40 bg-amber-500/10 text-[12px] text-amber-200">
          Đang hiển thị gợi ý dự phòng (AI QBH Engine chưa sẵn sàng{result?.fallback_reason ? `: ${result.fallback_reason}` : ''}) — không phải kết quả đối sánh giai điệu thực tế.
        </div>
      )}
      {/* Best Match Card */}
      <div className="p-4 rounded-[10px] bg-sonara-elevated border border-sonara-border space-y-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[12px] font-semibold uppercase tracking-[0.06em] text-sonara-secondary">
            Khớp nhất với giai điệu của bạn
          </span>
          <span className="font-mono text-[12px] font-semibold px-2 py-0.5 rounded-[6px] bg-[#E5383B] text-white">
            Độ khớp {best.confidence || 92}%
          </span>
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
            Phát từ đoạn khớp ({formatTime(Math.round((best.match_offset_ms ?? 0) / 1000))})
          </button>
          <button type="button" className="ui-button ui-button-secondary" onClick={onReRecord}>
            <RotateCcw size={15} strokeWidth={1.5} /> Hum lại
          </button>
        </div>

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

      {/* 4 Alternative Candidates */}
      {alternatives.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-[12px] font-semibold uppercase tracking-[0.06em] text-sonara-subtext">
            4 gợi ý gần giống khác
          </h4>
          <div className="rounded-[10px] border border-sonara-border divide-y divide-sonara-border bg-sonara-surface">
            {alternatives.slice(0, 4).map(item => (
              <div key={item.id} className="flex items-center gap-3 p-2.5 hover:bg-sonara-elevated transition-colors">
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
                  <p className="text-[12px] text-sonara-secondary truncate">{item.artist}</p>
                </div>
                <span className="font-mono text-[12px] text-sonara-secondary shrink-0">
                  {item.confidence || 75}%
                </span>
                <button
                  type="button"
                  aria-label={`Phát ${item.title}`}
                  onClick={() => playFromMatchedSegment(item)}
                  className="ui-icon-button"
                >
                  <Play size={15} strokeWidth={1.5} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
