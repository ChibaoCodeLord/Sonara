import React, { useState, useEffect, useRef, useCallback } from 'react';
import { X, Mic, AlertTriangle, Square, History, Search, Upload } from 'lucide-react';
import { Link } from 'react-router-dom';
import { usePlayerStore } from '../../context/usePlayerStore';
import { useMicrophoneVisualizer } from '../../hooks/useMicrophoneVisualizer';
import { VisualizerCanvas } from './VisualizerCanvas';
import { HumResultView } from './HumResultView';
import { formatTime } from '../../utils/formatters';
import { useOverlayFocus } from '../../hooks/useOverlayFocus';
import { apiRequest } from '../../lib/apiClient';

const hints = [
  'Hát gần micro, nơi ít ồn để bắt nhịp rõ nhất.',
  'Ngân nga khoảng 1 đến 2 câu điệp khúc quen thuộc.',
  'Không cần hát đúng lời — chỉ cần giữ đúng giai điệu.',
];

export function HumModal() {
  const isHumModalOpen = usePlayerStore(s => s.isHumModalOpen);
  const toggleHumModal = usePlayerStore(s => s.toggleHumModal);

  const [viewState, setViewState] = useState('intro'); // 'intro' | 'recording' | 'analyzing' | 'result' | 'no-sound' | 'no-match' | 'error'
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [searchMode, setSearchMode] = useState('hum'); // 'hum' | 'ambient'
  const [hintIndex, setHintIndex] = useState(0);
  const [result, setResult] = useState(null);
  const [humError, setHumError] = useState('');
  const [micRetryCount, setMicRetryCount] = useState(0);
  const [systemModel, setSystemModel] = useState(null);
  const [recordedAudioUrl, setRecordedAudioUrl] = useState('');
  const recordedUrlRef = useRef('');

  const replaceRecordedUrl = useCallback((nextUrl = '') => {
    if (recordedUrlRef.current) {
      URL.revokeObjectURL(recordedUrlRef.current);
      recordedUrlRef.current = '';
    }
    if (nextUrl) recordedUrlRef.current = nextUrl;
    setRecordedAudioUrl(nextUrl);
  }, []);

  useEffect(() => () => {
    if (recordedUrlRef.current) {
      URL.revokeObjectURL(recordedUrlRef.current);
      recordedUrlRef.current = '';
    }
  }, []);

  useEffect(() => {
    if (!isHumModalOpen) return;
    let active = true;
    apiRequest('/hum/health').then(info => {
      if (active && info) setSystemModel(info);
    }).catch(() => {});
    return () => { active = false; };
  }, [isHumModalOpen]);

  const [engine, setEngine] = useState(null);
  const [retryAudio, setRetryAudio] = useState(null);
  const checking = isHumModalOpen && (viewState === 'intro' || viewState === 'error');
  useEffect(() => {
    if (!checking) return;
    const controller = new AbortController();
    let timer;
    async function poll() {
      const status = await apiRequest('/hum/status', { signal: controller.signal })
        .catch(() => ({ online: false }));
      if (controller.signal.aborted) return;
      setEngine(status);
      const ready = status?.online && !status.active && !status.failed;
      timer = setTimeout(poll, ready ? 10000 : 3000);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [checking]);
  const notice = engine?.online === false ? 'Chưa kết nối được dịch vụ nhận diện. Đang thử lại…'
    : engine?.failed ? 'Lỗi nạp thư viện nhạc. Vui lòng thử lại sau.'
    : engine?.active ? (engine.total ? `Đang nạp thư viện nhạc (${engine.done}/${engine.total} bài)…` : 'Đang chuẩn bị thư viện nhạc…')
    : '';

  const timerRef = useRef(null);
  const hintTimerRef = useRef(null);
  const analyzingRef = useRef(false);
  const fileInputRef = useRef(null);
  const panelRef = useOverlayFocus(isHumModalOpen, () => toggleHumModal(false));

  const {
    frequencies,
    volumeLevel,
    isTooQuiet,
    isLiveMic,
    micError,
    hasSignal,
    stopRecordingBlob,
    clearMicError,
  } = useMicrophoneVisualizer(isHumModalOpen && viewState === 'recording', 19, micRetryCount);

  const signalRef = useRef(false);
  useEffect(() => { signalRef.current = hasSignal; }, [hasSignal]);

  const analyzeAudioInput = useCallback(async (audioBlob, filename, elapsedSeconds) => {
    if (analyzingRef.current) return;
    analyzingRef.current = true;
    setRetryAudio(null);
    setHumError('');
    if (audioBlob) {
      replaceRecordedUrl(URL.createObjectURL(audioBlob));
    } else {
      replaceRecordedUrl('');
    }
    setViewState('analyzing');

    try {
      const form = new FormData();
      if (audioBlob) {
        form.append('audio', audioBlob, filename);
      }
      form.append('mode', searchMode);
      form.append('duration_ms', String(Math.max(1000, Math.round(elapsedSeconds * 1000))));
      const data = await apiRequest('/hum/search', { method: 'POST', body: form });
      setResult(data);
      setViewState(data?.status === 'matched' && data?.best_match ? 'result' : 'no-match');
    } catch (err) {
      setResult(null);
      if (audioBlob && (!err?.status || [409, 503, 504].includes(err.status))) {
        setRetryAudio([audioBlob, filename, elapsedSeconds]);
      }
      setHumError(err?.isApiResponse ? err.message : 'Không thể kết nối dịch vụ nhận diện giai điệu. Vui lòng thử lại.');
      setViewState('error');
    } finally {
      analyzingRef.current = false;
    }
  }, [replaceRecordedUrl, searchMode]);

  const runAnalysis = useCallback(async (elapsedSeconds) => {
    const blob = await stopRecordingBlob();
    const ext = blob?.type?.includes('wav') ? 'wav' : 'webm';
    await analyzeAudioInput(blob, `hum.${ext}`, elapsedSeconds);
  }, [stopRecordingBlob, analyzeAudioInput]);

  const handleFileUpload = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      setHumError('File âm thanh vượt quá giới hạn 15 MB. Hãy cắt đoạn ngắn 5–20 giây để tìm chính xác nhất.');
      setViewState('error');
      return;
    }
    let estSec = 10;
    try {
      const tmpUrl = URL.createObjectURL(file);
      estSec = await new Promise((resolve) => {
        const el = new Audio(tmpUrl);
        const done = (v) => { URL.revokeObjectURL(tmpUrl); resolve(v); };
        el.onloadedmetadata = () => done(Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 10);
        el.onerror = () => done(10);
      });
    } catch {}
    await analyzeAudioInput(file, file.name || 'upload.wav', estSec);
  };

  useEffect(() => {
    if (isHumModalOpen && viewState === 'recording' && isLiveMic) {
      let elapsed = 0;
      timerRef.current = setInterval(() => {
        elapsed += 1;
        setRecordingSeconds(elapsed);
        if (elapsed >= 15) {
          clearInterval(timerRef.current);
          if (signalRef.current) void runAnalysis(elapsed);
          else setViewState('no-sound');
        }
      }, 1000);
      hintTimerRef.current = setInterval(() => {
        setHintIndex(prev => (prev + 1) % hints.length);
      }, 4000);
    } else {
      clearInterval(timerRef.current);
      clearInterval(hintTimerRef.current);
    }
    return () => {
      clearInterval(timerRef.current);
      clearInterval(hintTimerRef.current);
    };
  }, [isHumModalOpen, viewState, isLiveMic, runAnalysis]);

  const handleStopAndAnalyze = () => {
    if (!signalRef.current || recordingSeconds < 3) {
      setViewState('no-sound');
      return;
    }
    void runAnalysis(recordingSeconds);
  };

  const handleReRecord = () => {
    setRetryAudio(null);
    clearMicError();
    analyzingRef.current = false;
    setHumError('');
    setResult(null);
    replaceRecordedUrl('');
    setRecordingSeconds(0);
    setMicRetryCount(c => c + 1);
    setViewState('recording');
  };

  if (!isHumModalOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/75 flex items-center justify-center p-3 sm:p-6"
      onClick={e => { if (e.target === e.currentTarget) toggleHumModal(false); }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="hum-title"
        tabIndex={-1}
        className="relative w-full max-w-lg max-h-[92dvh] rounded-[10px] bg-sonara-surface border border-sonara-border overflow-y-auto p-5 sm:p-6 text-sonara-text"
      >
        {/* Header */}
        <div className="flex items-center justify-between pb-4 border-b border-sonara-border">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-[10px] bg-sonara-elevated border border-sonara-border flex items-center justify-center relative">
              <Mic size={18} strokeWidth={1.5} />
              <span className="w-2 h-2 rounded-full bg-[#E5383B] absolute top-2 right-2" aria-hidden="true" />
            </div>
            <div>
              <h2 id="hum-title" className="text-[16px] font-bold">Hum to Search</h2>
              <p className="text-[12px] text-sonara-secondary">
                {viewState === 'recording'
                  ? micError ? 'Không truy cập được micro' : isLiveMic ? 'Đang thu âm trực tiếp' : 'Đang xin quyền micro…'
                  : 'Ngân nga một đoạn, Sonara tìm ra bài hát'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1">
            <Link
              to="/library?tab=hum"
              onClick={() => toggleHumModal(false)}
              className="ui-icon-button"
              title="Lịch sử Hum"
              aria-label="Mở lịch sử Hum"
            >
              <History size={17} strokeWidth={1.5} />
            </Link>
            <button
              type="button"
              aria-label="Đóng tìm kiếm giai điệu"
              onClick={() => toggleHumModal(false)}
              className="ui-icon-button"
            >
              <X size={18} strokeWidth={1.5} />
            </button>
          </div>
        </div>

        {checking && notice && <p role="status" className="text-center text-sm">{notice}</p>}
        {/* 1. Waiting / Intro State */}
        {viewState === 'intro' && (
          <div className="py-8 flex flex-col items-center text-center space-y-6">
            <div className="flex items-center p-1 rounded-[10px] bg-sonara-elevated border border-sonara-border">
              {[
                { id: 'hum', label: 'Ngân nga / Hát' },
                { id: 'ambient', label: 'Nhạc đang phát quanh đây' },
              ].map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSearchMode(tab.id)}
                  className={`px-3 py-1.5 rounded-[8px] text-[12px] font-medium transition-colors ${
                    searchMode === tab.id ? 'bg-sonara-surface text-sonara-text border border-sonara-border' : 'text-sonara-secondary'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={Boolean(notice)} onClick={() => { clearMicError(); setRecordingSeconds(0); setViewState('recording'); }}
              aria-label="Bắt đầu thu âm giai điệu"
              className="relative w-24 h-24 rounded-full bg-[#E5383B] hover:bg-[#F04F52] active:bg-[#C92C30] text-white flex items-center justify-center transition-transform hover:scale-[1.03]"
            >
              <Mic size={34} strokeWidth={1.5} />
            </button>

            <div className="space-y-1.5">
              <p className="text-[16px] font-semibold">Ngân nga hoặc hát nhép 5–15 giây</p>
              <p className="text-[13px] text-sonara-secondary">Hát gần micro, nơi ít ồn.</p>
              {systemModel?.model_name && (
                <p className="text-[11px] font-mono text-sonara-subtext pt-1">
                  Model hệ thống: {systemModel.model_name}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                disabled={Boolean(notice)} onClick={() => { clearMicError(); setRecordingSeconds(0); setViewState('recording'); }}
                className="ui-button"
              >
                <Mic size={16} strokeWidth={1.5} /> Bắt đầu nghe giai điệu
              </button>
              <button
                type="button"
                disabled={Boolean(notice)} onClick={() => fileInputRef.current?.click()}
                className="ui-button ui-button-secondary"
              >
                <Upload size={16} strokeWidth={1.5} /> Tải file audio lên
              </button>
            </div>
            <p className="text-[11px] text-sonara-subtext">
              Hỗ trợ WAV, MP3, M4A, OGG, FLAC, WebM (tối đa 15 MB)
            </p>
          </div>
        )}

        {/* 2. Listening State */}
        {viewState === 'recording' && !micError && (
          <div className="py-6 flex flex-col items-center space-y-5">
            <div className="relative flex items-center justify-center my-2">
              <span className="absolute w-28 h-28 rounded-full border border-[#E5383B]/45 animate-hum-ripple" aria-hidden="true" />
              <div className="relative z-10 w-20 h-20 rounded-full bg-[#E5383B] text-white flex items-center justify-center">
                <Mic size={28} strokeWidth={1.5} />
              </div>
            </div>

            <VisualizerCanvas frequencies={frequencies} isRecording={true} />

            {/* Timer & Volume Level Meter */}
            <div className="w-full max-w-xs space-y-2.5 text-center">
              <div className="font-mono text-[20px] font-semibold">
                <span className="text-[#E5383B]">{formatTime(recordingSeconds)}</span>
                <span className="text-sonara-subtext"> / 00:15</span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-sonara-elevated overflow-hidden" aria-label="Mức âm lượng micro">
                <div
                  className="h-full bg-[#E5383B] transition-all duration-100"
                  style={{ width: `${Math.max(4, volumeLevel)}%` }}
                />
              </div>
              <p className="text-[12px] text-sonara-secondary">{hints[hintIndex]}</p>
            </div>

            {isTooQuiet && (
              <div role="status" className="w-full flex items-center gap-2 px-3 py-2 rounded-[10px] border border-sonara-warning/40 bg-sonara-warning/10 text-sonara-warning text-[13px]">
                <AlertTriangle size={16} className="shrink-0" />
                <span>Hơi nhỏ, hãy hát to hơn hoặc đưa micro lại gần.</span>
              </div>
            )}

            <div className="w-full flex items-center gap-3 pt-1">
              <button
                type="button"
                onClick={handleStopAndAnalyze}
                disabled={!isLiveMic}
                className="ui-button flex-1"
              >
                <Square size={14} fill="currentColor" /> Dừng & Tìm bài hát
              </button>
              <button
                type="button"
                onClick={() => toggleHumModal(false)}
                className="ui-button ui-button-secondary"
              >
                Hủy
              </button>
            </div>
          </div>
        )}

        {/* 3. Mic Permission Denied / Hardware Errors */}
        {viewState === 'recording' && micError && (
          <div role="alert" className="py-6 space-y-5">
            <div className="ui-error">
              <AlertTriangle size={18} className="shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold">
                  {micError === 'denied'
                    ? 'Trình duyệt chưa cấp quyền micro'
                    : micError === 'missing'
                    ? 'Không tìm thấy thiết bị micro'
                    : 'Không thể khởi tạo luồng thu âm'}
                </p>
                <p className="text-[13px]">
                  {micError === 'denied'
                    ? 'Nhấn vào biểu tượng ổ khóa trên thanh địa chỉ trình duyệt → chọn Cho phép Micro → tải lại trang hoặc bấm Thử lại.'
                    : 'Kiểm tra kết nối tai nghe/micro của thiết bị, đảm bảo không có ứng dụng khác đang chiếm micro.'}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-3">
              <button type="button" className="ui-button" onClick={handleReRecord}>Thử lại</button>
              <Link to="/search" onClick={() => toggleHumModal(false)} className="ui-button ui-button-secondary">
                <Search size={15} /> Tìm bằng tên / lời bài hát
              </Link>
            </div>
          </div>
        )}

        {/* 4. Too quiet / no sound captured */}
        {viewState === 'no-sound' && (
          <div role="status" className="py-6 space-y-5 text-center">
            <div className="ui-error text-left">
              <AlertTriangle size={18} className="shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold">Chưa nghe rõ giai điệu</p>
                <p className="text-[13px]">Âm thanh thu được quá nhỏ hoặc chưa đủ 3 giây. Hãy giữ nhịp đều và thử lại.</p>
              </div>
            </div>
            <div className="flex justify-center gap-3">
              <button type="button" className="ui-button" onClick={handleReRecord}>Thu lại</button>
              <Link to="/search" onClick={() => toggleHumModal(false)} className="ui-button ui-button-secondary">Tìm bằng chữ</Link>
            </div>
          </div>
        )}

        {/* 4b. API validation / engine busy error */}
        {viewState === 'error' && (
          <div role="alert" className="py-6 space-y-5 text-center">
            <div className="ui-error text-left">
              <AlertTriangle size={18} className="shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold">Không thể phân tích đoạn thu</p>
                <p className="text-[13px]">{retryAudio && notice ? 'Đoạn thu được giữ lại để bạn gửi lại khi dịch vụ sẵn sàng.' : humError}</p>
              </div>
            </div>
            {retryAudio && (
              <button type="button" className="ui-button" disabled={Boolean(notice)}
                onClick={() => analyzeAudioInput(...retryAudio)}>Gửi lại đoạn thu</button>
            )}
            <div className="flex justify-center gap-3">
              <button type="button" className="ui-button" onClick={handleReRecord}>Thu lại</button>
              <Link to="/search" onClick={() => toggleHumModal(false)} className="ui-button ui-button-secondary">Tìm bằng chữ</Link>
            </div>
          </div>
        )}

        {/* 5. Analyzing State (clean bar wave, no generic spinner) */}
        {viewState === 'analyzing' && (
          <div className="py-14 flex flex-col items-center justify-center space-y-5 text-center">
            <div className="flex items-end gap-1.5 h-10" aria-hidden="true">
              <span className="w-1.5 bg-[#E5383B] rounded-full animate-wave-1" />
              <span className="w-1.5 bg-[#E5383B] rounded-full animate-wave-2" />
              <span className="w-1.5 bg-[#E5383B] rounded-full animate-wave-3" />
              <span className="w-1.5 bg-[#E5383B] rounded-full animate-wave-4" />
            </div>
            <div className="space-y-1">
              <h3 className="text-[18px] font-bold">
                Đang tìm trong {systemModel?.indexed_tracks || '1.000'} bài hát
              </h3>
              <p className="text-[13px] text-sonara-secondary">Lọc nhiễu &amp; đối chiếu giai điệu V8 (Mix + Vocal)…</p>
            </div>
          </div>
        )}

        {/* 6. Result or No Match */}
        <input
          ref={fileInputRef}
          type="file"
          accept="audio/*,.mp3,.wav,.m4a,.ogg,.flac,.webm,.aac"
          className="hidden"
          onChange={handleFileUpload}
        />
        {viewState === 'result' && (
          <HumResultView
            result={result}
            recordedAudioUrl={recordedAudioUrl}
            onReRecord={handleReRecord}
            onUploadFile={() => fileInputRef.current?.click()}
            onNoMatch={() => setViewState('no-match')}
          />
        )}

        {viewState === 'no-match' && (
          <HumResultView
            result={null}
            recordedAudioUrl={recordedAudioUrl}
            onReRecord={handleReRecord}
            onUploadFile={() => fileInputRef.current?.click()}
          />
        )}
      </div>
    </div>
  );
}
