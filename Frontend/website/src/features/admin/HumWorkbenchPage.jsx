import React, { useState, useEffect, useRef, useCallback, useMemo, useId } from 'react';
import { Link } from 'react-router-dom';
import {
  Mic, Square, Upload, RefreshCw, Play, Pause, Search, CheckCircle2, Plus, Trash2,
  Edit3, Sliders, Cpu, Layers, Database, Radio, ArrowRight, RotateCcw,
  Download, Volume2, Sparkles, Check, ChevronDown, X, ExternalLink
} from 'lucide-react';
import {
  PageHead, Panel, Stat, Table, Button, Field, Confirm, Pager,
  ErrorBox, Loading, useResource, useNotice, formatDate, formatBytes, duration as formatMs, api
} from './AdminCommon';
import { upload as uploadWithProgress } from '../../services/adminService';

const ALL_SEARCH_MODES = [
  { value: 'v8_sota', label: 'V8 SOTA (3 Tầng): FAISS K=200 → Mix+Vocal Diag Shingle → YIN F0-SDTW Top-20' },
  { value: 'cascade', label: '2 Phase: Model AI Top K → Giai điệu DTW' },
  { value: 'two_model_cnn', label: '2 Model: Phase 1 (Top K) → Phase 2 CNN Stage 5' },
  { value: 'embedding', label: '1 Phase: Đối chiếu trực tiếp Model AI (Nhanh nhất)' },
  { value: 'hybrid', label: 'Kết hợp song song: Model AI + DTW + Vocal (RRF)' },
  { value: 'neural_stage5', label: '2 Phase: Model v6.2 Top K → CNN Stage 5' },
  { value: 'neural_v7_stage4_rrf', label: '2 Phase: Model v7 MaxMean → CNN Stage 4 (RRF)' },
];

const MODE_HINTS = {
  v8_sota: 'Pipeline 3 tầng chuẩn của V8: (1) Lọc thô FAISS 256-D K=200 + Multi-Key TTA (-1, 0, +1); (2) Tái xếp hạng hai nhánh Mix+Vocal Diagonal Shingle L=(8,16); (3) Đối sánh cao độ Margin-gated YIN F0-SDTW trên Top-20.',
  cascade: 'Phase 1 dùng Model AI lọc Top K ứng viên, Phase 2 dùng DTW căn chỉnh giai điệu để chọn đoạn khớp chính xác.',
  two_model_cnn: 'Phase 1 dùng Model đang chọn (vd QBH v8) lọc Top K ứng viên, Phase 2 dùng Model thứ 2 (QBH v6.2 + CNN Stage 5) chấm lại bản đồ tương đồng để chọn bài chính xác nhất.',
  embedding: 'Tìm 1 phase trực tiếp bằng cosine embedding của Model AI — tốc độ nhanh nhất.',
  hybrid: 'Chạy song song Model AI và Giai điệu DTW rồi gộp thứ hạng RRF trên toàn thư viện.',
  neural_stage5: 'Phase 1 lọc Top K bằng QBH v6.2, Phase 2 chấm chi tiết 2 tầng đặc trưng bằng CNN Stage 5.',
  neural_v7_stage4_rrf: 'Phase 1 lọc Top K bằng QBH v7, Phase 2 kết hợp điểm v7 và CNN Stage 4 theo RRF.',
};

const formatSec = (s) => {
  const n = Math.max(0, Math.floor(Number(s) || 0));
  return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
};

function encodeWavBlob(frames, sampleRate) {
  const count = frames.reduce((acc, f) => acc + f.length, 0);
  const buffer = new ArrayBuffer(44 + count * 2);
  const view = new DataView(buffer);
  const writeStr = (off, str) => { for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i)); };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + count * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, count * 2, true);
  let offset = 44;
  for (const frame of frames) {
    for (const sample of frame) {
      const clamped = Math.max(-1, Math.min(1, sample));
      view.setInt16(offset, clamped < 0 ? clamped * 32768 : clamped * 32767, true);
      offset += 2;
    }
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

/* ============================================================================
 * TAB 1: PHÒNG LAB TEST HUMMING (GIAO DIỆN TỪ WEB DEMO ĐỒNG BỘ SONARA ADMIN)
 * ========================================================================== */
function HumDemoLab({ modelsData, statsData, onReloadAll, onGoIndexing }) {
  const notice = useNotice();
  const [queryBlob, setQueryBlob] = useState(null);
  const [queryUrl, setQueryUrl] = useState('');
  const [queryName, setQueryName] = useState('');
  const [canDownloadWav, setCanDownloadWav] = useState(false);

  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [statusError, setStatusError] = useState(false);

  const activeConfig = modelsData?.config;
  const models = modelsData?.models || [];
  const bestModelObj = useMemo(
    () => models.find(m => m.is_recommended_best || m.code === modelsData?.recommended_best_code) || models[0] || null,
    [models, modelsData?.recommended_best_code]
  );
  const [selectedModelCode, setSelectedModelCode] = useState('');
  const [corpusSource, setCorpusSource] = useState('catalog');
  const [searchMode, setSearchMode] = useState('v8_sota');
  const [trimSilence, setTrimSilence] = useState(true);
  const [bandpass, setBandpass] = useState(true);
  const [noiseReduction, setNoiseReduction] = useState('0.4');
  const [micNoiseSuppression, setMicNoiseSuppression] = useState(true);

  const [result, setResult] = useState(null);
  const [showTop20, setShowTop20] = useState(false);
  const [lastHeadersMeta, setLastHeadersMeta] = useState(null);

  // Feedback form state
  const [correctSongId, setCorrectSongId] = useState('');
  const [confirmWrong, setConfirmWrong] = useState(false);
  const [speaker, setSpeaker] = useState('');
  const [feedbackSplit, setFeedbackSplit] = useState('train');
  const [feedbackNote, setFeedbackNote] = useState('');
  const [feedbackSavedMsg, setFeedbackSavedMsg] = useState('');
  const [labCascadeK, setLabCascadeK] = useState(0);

  const recRef = useRef(null);
  const feedbackPanelRef = useRef(null);
  const labModelSelectId = useId();
  const corpusSelectId = useId();

  useEffect(() => {
    if (activeConfig && !selectedModelCode) {
      setSelectedModelCode(activeConfig.active_model_code || '');
      setSearchMode(activeConfig.default_search_mode || 'v8_sota');
    }
    if (activeConfig?.active_corpus) {
      setCorpusSource(activeConfig.active_corpus);
    }
  }, [activeConfig, selectedModelCode]);

  const switchLabCorpus = async (nextCorpus) => {
    setCorpusSource(nextCorpus);
    setStatusError(false);
    setStatusMsg(
      nextCorpus === 'catalog'
        ? 'Đang chuyển kho đối chiếu sang Catalog DB MongoDB…'
        : 'Đang chuyển kho đối chiếu sang Thư viện MP3 Demo…'
    );
    try {
      await api('/admin/hum/corpus', {
        method: 'POST',
        body: { corpus_source: nextCorpus },
      });
      setStatusMsg(
        nextCorpus === 'catalog'
          ? 'Đã chuyển sang tìm trên Catalog DB MongoDB.'
          : 'Đã chuyển sang tìm trên Thư viện MP3 Demo (257 bài).'
      );
      onReloadAll?.();
    } catch (err) {
      setStatusError(true);
      setStatusMsg(err?.message || 'Không đổi được kho bài hát.');
    }
  };

  useEffect(() => () => {
    if (queryUrl) URL.revokeObjectURL(queryUrl);
  }, [queryUrl]);

  const currentModelObj = useMemo(
    () => models.find(m => m.code === selectedModelCode) || models.find(m => m.is_system_default) || null,
    [models, selectedModelCode]
  );

  const supportedSet = useMemo(() => {
    const base = new Set(currentModelObj?.supported_modes || ['cascade', 'two_model_cnn', 'embedding', 'hybrid']);
    base.add('two_model_cnn');
    return base;
  }, [currentModelObj]);

  useEffect(() => {
    if (searchMode && !supportedSet.has(searchMode)) {
      setSearchMode(currentModelObj?.default_search_mode || 'cascade');
    }
  }, [supportedSet, searchMode, currentModelObj]);

  const setQuerySource = useCallback((blob, name, allowDownload = false) => {
    setQueryUrl(prev => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(blob);
    });
    setQueryBlob(blob);
    setQueryName(name);
    setCanDownloadWav(allowDownload);
    setResult(null);
    setShowTop20(false);
    setStatusError(false);
    setStatusMsg('Audio đã sẵn sàng. Nhấn “Tìm trong thư viện”.');
  }, []);

  const stopRecording = useCallback(async () => {
    const cur = recRef.current;
    if (!cur) return;
    recRef.current = null;
    clearInterval(cur.interval);
    clearTimeout(cur.timeout);
    try { cur.source?.disconnect(); } catch {}
    cur.stream?.getTracks().forEach(t => t.stop());
    if (cur.mode === 'worklet' && cur.node) {
      await new Promise(r => setTimeout(r, 80));
      cur.node.port.onmessage = null;
      try { cur.node.disconnect(); } catch {}
    }
    if (cur.mode === 'recorder' && cur.mediaRecorder?.state !== 'inactive') {
      await new Promise(resolve => {
        cur.mediaRecorder.onstop = resolve;
        cur.mediaRecorder.stop();
      });
    }
    if (cur.context) await cur.context.close().catch(() => {});
    setRecording(false);
    if (cur.mode === 'worklet') {
      const wav = encodeWavBlob(cur.frames, cur.sampleRate);
      setQuerySource(wav, `Bản humming vừa thu (${formatSec((performance.now() - cur.started) / 1000)})`, true);
    } else {
      const blob = new Blob(cur.chunks, { type: cur.mimeType || 'audio/webm' });
      setQuerySource(blob, 'Bản humming vừa thu', true);
    }
  }, [setQuerySource]);

  const startRecording = async () => {
    if (busy || recording) return;
    setStatusError(false);
    setStatusMsg('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatusError(true);
      setStatusMsg('Trình duyệt không hỗ trợ ghi âm trên ngữ cảnh này. Hãy dùng Chrome/Edge tại localhost.');
      return;
    }
    let context = null;
    let stream = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: micNoiseSuppression, autoGainControl: false, channelCount: 1 },
      });
      context = new AudioContext();
      await context.resume();

      let recObj = null;
      try {
        await context.audioWorklet.addModule('/recorder-worklet.js');
        const node = new AudioWorkletNode(context, 'sonara-recorder');
        const source = context.createMediaStreamSource(stream);
        const mute = context.createGain();
        mute.gain.value = 0;
        const frames = [];
        node.port.onmessage = ev => frames.push(new Float32Array(ev.data));
        source.connect(node);
        node.connect(mute);
        mute.connect(context.destination);
        recObj = { mode: 'worklet', context, stream, node, source, frames, sampleRate: context.sampleRate, started: performance.now() };
      } catch {
        const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : '';
        const chunks = [];
        const mr = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
        mr.ondataavailable = e => { if (e.data?.size) chunks.push(e.data); };
        mr.start(200);
        recObj = { mode: 'recorder', context, stream, mediaRecorder: mr, chunks, mimeType, started: performance.now() };
      }

      recRef.current = recObj;
      setRecording(true);
      setRecordSeconds(0);
      setStatusMsg('Hãy ngân nga giai điệu 8–15 giây, không cần nhạc nền.');
      recObj.interval = setInterval(() => {
        setRecordSeconds(Math.floor((performance.now() - recObj.started) / 1000));
      }, 250);
      recObj.timeout = setTimeout(() => { void stopRecording(); }, 30000);
    } catch (err) {
      stream?.getTracks().forEach(t => t.stop());
      if (context) await context.close().catch(() => {});
      setStatusError(true);
      setStatusMsg(err?.name === 'NotAllowedError'
        ? 'Chưa được cấp quyền micro. Vui lòng cho phép micro hoặc tải file audio để test.'
        : (err?.message || 'Không thể bắt đầu ghi âm.'));
    }
  };

  const runSearch = async (cascadeK = labCascadeK) => {
    if (!queryBlob || busy || recording) return;
    setBusy(true);
    setStatusError(false);
    setFeedbackSavedMsg('');
    setStatusMsg(cascadeK === 40 ? 'Đang tìm lại với K = 40…' : 'Đang phân tích giai điệu và đối chiếu thư viện…');
    try {
      const form = new FormData();
      form.append('audio', queryBlob, queryBlob.type.includes('wav') ? 'hum.wav' : 'hum.webm');
      form.append('model_code', selectedModelCode || activeConfig?.active_model_code || '');
      form.append('corpus_source', corpusSource);
      form.append('search_mode', searchMode);
      form.append('cascade_k', cascadeK > 0 ? String(cascadeK) : 'auto');
      form.append('query_options', JSON.stringify({
        trim_silence: trimSilence,
        bandpass,
        noise_reduction: Number(noiseReduction) || 0,
      }));
      const res = await api('/admin/hum/test-search', { method: 'POST', body: form });
      setResult(res);
      setShowTop20(false);
      setLastHeadersMeta({ cascadeK, searchMode, modelCode: selectedModelCode });
      setCorrectSongId('');
      setConfirmWrong(false);
      setStatusMsg('Đã so khớp xong. Nghe đoạn gợi ý để kiểm tra độ chính xác.');
      onReloadAll?.();
    } catch (err) {
      setStatusError(true);
      setStatusMsg(err?.message || 'Không thể thực hiện tìm kiếm.');
    } finally {
      setBusy(false);
    }
  };

  const runSelfTest = async () => {
    if (busy || recording) return;
    setBusy(true);
    setStatusError(false);
    setStatusMsg('Đang chạy Self-test pipeline bằng đoạn MP3 gốc…');
    try {
      const res = await api('/admin/hum/self-test', {
        method: 'POST',
        body: { corpus_source: corpusSource, model_code: selectedModelCode },
      });
      setResult(res);
      setShowTop20(false);
      setLastHeadersMeta(null);
      setStatusMsg('Pipeline kiểm tra hoàn tất. Bạn có thể thử thu giọng humming thật ngay bên trái.');
    } catch (err) {
      setStatusError(true);
      setStatusMsg(err?.message || 'Không chạy được Self-test.');
    } finally {
      setBusy(false);
    }
  };

  const saveFeedback = async () => {
    if (!result || !correctSongId || busy) return;
    setBusy(true);
    try {
      const res = await api('/admin/hum/feedback', {
        method: 'POST',
        body: {
          log_id: result.log_id,
          search_id: result.search_id,
          correct_song_id: correctSongId,
          confirm_others_wrong: confirmWrong,
          speaker,
          split: feedbackSplit,
          note: feedbackNote,
        },
      });
      setFeedbackSavedMsg(`Đã lưu bài đúng (${res.negative_count} mẫu đối chiếu âm tính).`);
      notice('Đã lưu phản hồi gán nhãn thành công.');
    } catch (err) {
      notice(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const displayedResults = result?.top20_results || result?.results || [];
  const visibleResults = showTop20 ? displayedResults : displayedResults.slice(0, 5);
  const canRetryK40 = result && lastHeadersMeta?.cascadeK === 20 && ['cascade', 'neural'].some(k => (result.search_mode || '').includes(k));

  return (
    <div className="ad-hum-lab-grid">
      {/* Cột trái: Thu âm / Tải file + Cấu hình Model & Bộ lọc giống Web Demo */}
      <Panel
        title="01 / Giai điệu truy vấn & Cấu hình Model"
        subtitle="Ghi âm WAV PCM 16-bit trực tiếp hoặc tải file humming có sẵn để test."
      >
        <div className="ad-form-body ad-hum-query-col">
          {/* Record Zone */}
          <div className={`ad-hum-rec-zone ${recording ? 'is-recording' : ''}`}>
            <button
              type="button"
              className={`ad-hum-mic-btn ${recording ? 'is-active' : ''}`}
              onClick={recording ? stopRecording : startRecording}
              disabled={busy}
              aria-label={recording ? 'Dừng ghi âm' : 'Bắt đầu ghi âm'}
            >
              {recording ? <Square size={22} /> : <Mic size={24} />}
            </button>
            <div className="ad-hum-rec-copy">
              <strong>{recording ? 'Đang ghi âm trực tiếp…' : queryBlob ? 'Nhấn để ghi âm lại' : 'Nhấn để bắt đầu ghi âm'}</strong>
              <span>
                {recording
                  ? `Thời lượng ${formatSec(recordSeconds)} · Tự dừng ở 00:30`
                  : 'Ngân nga 8–15 giây, ưu tiên nơi yên tĩnh, không cần nhạc nền'}
              </span>
            </div>
            {recording && (
              <span className="ad-hum-timer">{formatSec(recordSeconds)}</span>
            )}
          </div>

          {/* Upload File */}
          <label className="ad-hum-file-drop">
            <Upload size={17} />
            <div>
              <strong>Tải file humming từ máy</strong>
              <small>Hỗ trợ WAV, MP3, FLAC, OGG, M4A · Tối đa 120 giây</small>
            </div>
            <input
              type="file"
              accept="audio/*"
              disabled={busy || recording}
              onChange={e => {
                const file = e.target.files?.[0];
                if (file) setQuerySource(file, file.name, false);
                e.target.value = '';
              }}
            />
          </label>

          {/* Preview Recorded / Uploaded Audio */}
          {queryUrl && (
            <div className="ad-hum-audio-box">
              <div className="ad-hum-audio-head">
                <span className="truncate"><Volume2 size={14} /> {queryName}</span>
                {canDownloadWav && (
                  <a href={queryUrl} download="sonara-humming.wav" className="ad-text-link">
                    <Download size={13} /> Tải WAV
                  </a>
                )}
              </div>
              <audio controls src={queryUrl} preload="metadata" className="w-full" />
            </div>
          )}

          {/* Corpus + Model AI & Search Mode Selection */}
          <div className="ad-hum-select-stack">
            <div className="ad-field">
              <div className="ad-hum-field-head">
                <label htmlFor={corpusSelectId}>Kho bài hát tìm kiếm</label>
                {corpusSource === 'catalog' && (statsData?.catalog_indexed ?? 0) === 0 && (
                  <button
                    type="button"
                    className="ad-text-link"
                    onClick={() => onGoIndexing?.('catalog')}
                  >
                    Nạp bài từ DB ngay <ArrowRight size={13} />
                  </button>
                )}
              </div>
              <select
                id={corpusSelectId}
                value={corpusSource}
                onChange={e => switchLabCorpus(e.target.value)}
                disabled={busy || recording}
              >
                <option value="catalog">
                  Catalog DB MongoDB ({statsData?.catalog_indexed ?? 0} / {statsData?.catalog_total ?? 0} bài đã nạp audio)
                </option>
                <option value="demo_library">
                  Thư viện MP3 Demo ({statsData?.demo_indexed ?? 244} / {statsData?.demo_total ?? 257} bài)
                </option>
              </select>
              <small>
                {corpusSource === 'catalog'
                  ? 'Chỉ tìm trong các bài thuộc Catalog MongoDB của bạn đã được tải audio sang QBH.'
                  : 'Tìm trong thư viện 257 file MP3 mẫu đi kèm gói demo.'}
              </small>
            </div>
            <div className="ad-field">
              <div className="ad-hum-field-head">
                <label htmlFor={labModelSelectId}>Model AI dùng để test</label>
                {bestModelObj && (
                  <button
                    type="button"
                    disabled={busy || recording || selectedModelCode === bestModelObj.code}
                    onClick={() => {
                      setSelectedModelCode(bestModelObj.code);
                      setSearchMode(bestModelObj.default_search_mode || 'v8_sota');
                      setStatusError(false);
                      setStatusMsg(`Đã chọn model tốt nhất: ${bestModelObj.name} (${bestModelObj.default_search_mode || 'cascade'}).`);
                    }}
                    className={`ad-hum-best-btn ${selectedModelCode === bestModelObj.code ? 'is-selected' : ''}`}
                  >
                    <Sparkles size={13} />
                    {selectedModelCode === bestModelObj.code ? 'Đang chọn bản tốt nhất' : `Chọn bản tốt nhất (${bestModelObj.name.split('·')[0].trim()})`}
                  </button>
                )}
              </div>
              <select id={labModelSelectId} value={selectedModelCode} onChange={e => setSelectedModelCode(e.target.value)} disabled={busy || recording}>
                {models.filter(m => m.checkpoint_available !== false && m.status !== 'archived').map(m => {
                  const shortName = m.name.split('·')[0].trim();
                  const sub = m.name.includes('·') ? ` · ${m.name.split('·')[1].trim()}` : '';
                  return (
                    <option key={m.code} value={m.code}>
                      {shortName}{sub} (v{m.version}){m.is_system_default ? ' · Mặc định' : ''}
                    </option>
                  );
                })}
              </select>
              <small>Mặc định theo cấu hình hệ thống; bấm “Chọn bản tốt nhất” để chuyển nhanh sang model tốt nhất.</small>
            </div>
            <Field label="Cách so khớp" hint={MODE_HINTS[searchMode] || ''}>
              <select value={searchMode} onChange={e => setSearchMode(e.target.value)} disabled={busy || recording}>
                {ALL_SEARCH_MODES.filter(mode => supportedSet.has(mode.value)).map(mode => (
                  <option key={mode.value} value={mode.value}>
                    {mode.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Shortlist K (Chặng 1 → Chặng 2)" hint="Để Tự động hệ thống sẽ chọn K tối ưu theo số bài trong kho.">
              <select value={labCascadeK} onChange={e => setLabCascadeK(Number(e.target.value))} disabled={busy || recording}>
                <option value={0}>Tự động (Tối ưu theo kho · Khuyến nghị)</option>
                <option value={50}>Top 50 (Siêu nhanh)</option>
                <option value={80}>Top 80 (Tối ưu kho nhỏ)</option>
                <option value={100}>Top 100 (Nhanh · Cân bằng)</option>
                <option value={150}>Top 150 (Mở rộng)</option>
                <option value={200}>Top 200 (Tối đa độ phủ V8)</option>
              </select>
            </Field>
          </div>

          {/* Audio Preprocessing Customization (from Web Demo) */}
          <details className="ad-hum-details">
            <summary>
              <span><Sliders size={14} /> Tùy chỉnh xử lý audio humming</span>
              <ChevronDown size={15} />
            </summary>
            <div className="ad-hum-options">
              <label className="ad-check-row">
                <input type="checkbox" checked={trimSilence} onChange={e => setTrimSilence(e.target.checked)} disabled={busy} />
                <span>Cắt khoảng im lặng ở hai đầu bản thu</span>
              </label>
              <label className="ad-check-row">
                <input type="checkbox" checked={bandpass} onChange={e => setBandpass(e.target.checked)} disabled={busy} />
                <span>Lọc tiếng ù và nhiễu cao (65–3500 Hz)</span>
              </label>
              <label className="ad-check-row">
                <input type="checkbox" checked={micNoiseSuppression} onChange={e => setMicNoiseSuppression(e.target.checked)} disabled={busy} />
                <span>Giảm nhiễu micro trình duyệt (cho lần thu tiếp theo)</span>
              </label>
              <Field label="Giảm nhiễu nền đều">
                <select value={noiseReduction} onChange={e => setNoiseReduction(e.target.value)} disabled={busy}>
                  <option value="0.4">Nhẹ (0.4 · Khuyên dùng — giữ chuẩn hòa âm)</option>
                  <option value="0.65">Vừa (0.65 · Phòng có quạt / ồn nhẹ)</option>
                  <option value="0.85">Mạnh (0.85 · Môi trường ồn nhiều)</option>
                  <option value="0">Tắt — giữ nguyên tín hiệu gốc</option>
                </select>
              </Field>
            </div>
          </details>

          {/* Action Row */}
          <div className="ad-actions">
            <Button variant="primary" disabled={!queryBlob || busy || recording} onClick={() => runSearch()}>
              <Search size={15} /> {busy ? 'Đang đối chiếu…' : 'Tìm trong thư viện'}
            </Button>
            <Button disabled={busy || recording} onClick={runSelfTest}>
              <Play size={15} /> Self-test bằng MP3 gốc
            </Button>
          </div>

          {statusMsg && (
            <div className={`ad-hum-status ${statusError ? 'is-error' : ''}`} role="status">
              {statusMsg}
            </div>
          )}
        </div>
      </Panel>

      {/* Cột phải: Kết quả so khớp + Chẩn đoán kỹ thuật + Phản hồi */}
      <Panel
        title="02 / Kết quả đối chiếu & Chẩn đoán"
        subtitle={
          modelsData?.engine_online
            ? `Python QBH (${modelsData.engine_state?.model?.label || selectedModelCode}) · Kho ${corpusSource === 'catalog' ? 'Catalog DB MongoDB' : 'MP3 Demo'}`
            : `Chế độ dự phòng (Python QBH đang offline) · Kho ${corpusSource === 'catalog' ? 'Catalog DB MongoDB' : 'MP3 Demo'}`
        }
        actions={
          result?.latency && (
            <span className="ad-mono-pill">
              {(Number(result.latency.encode_seconds || 0) + Number(result.latency.search_seconds || 0)).toFixed(2)}s · {result.library_size} bài
            </span>
          )
        }
      >
        {modelsData?.engine_indexing?.active && (
          <div className="ad-hum-note-banner" style={{ marginBottom: 12 }}>
            Python QBH đang lập chỉ mục nền trên CPU ({modelsData.engine_indexing.done}/{modelsData.engine_indexing.total} · {modelsData.engine_indexing.current}).
          </div>
        )}
        {!result ? (
          <div className="ad-hum-empty-results">
            <Radio size={28} />
            <h3>Sẵn sàng kiểm thử giai điệu</h3>
            <p>
              Hãy thu âm hoặc tải lên một đoạn ngân nga bên trái rồi nhấn <strong>Tìm trong thư viện</strong>.
              Kết quả sẽ hiển thị danh sách khớp, đoạn nghe thử tại vị trí trùng, thông số chẩn đoán margin &amp; pitch coverage.
            </p>
            <div className="ad-hum-mini-specs">
              <div title={activeConfig?.active_model_code || ''}>
                <span>Model hệ thống</span>
                <strong>{currentModelObj?.name?.split('·')[0]?.trim() || activeConfig?.active_model_code || '—'}</strong>
              </div>
              <div title={activeConfig?.default_search_mode || ''}>
                <span>Mode mặc định</span>
                <strong>{activeConfig?.default_search_mode || 'cascade'} (K={activeConfig?.default_cascade_k || 20})</strong>
              </div>
              <div>
                <span>Checkpoints sẵn sàng</span>
                <strong>{modelsData?.available_checkpoints?.length || 0} backbone · {modelsData?.cnn_rerankers?.length || 0} CNN</strong>
              </div>
            </div>
          </div>
        ) : (
          <div className="ad-form-body ad-hum-results-col">
            {result.engine_offline_note && (
              <div className="ad-hum-note-banner">{result.engine_offline_note}</div>
            )}

            {/* Diagnostics & Processed Audio */}
            {(result.ranking_diagnostics || result.processed_audio_url) && (
              <details className="ad-hum-details" open>
                <summary>
                  <span><Sparkles size={14} /> Thông số chẩn đoán &amp; Audio đã xử lý</span>
                  <ChevronDown size={15} />
                </summary>
                <div className="ad-hum-diag-body">
                  {result.processed_audio_url && (
                    <div className="ad-hum-audio-box">
                      <div className="ad-hum-audio-head">
                        <span>
                          Audio dùng để tìm (đã lọc): {result.query_processing?.processed_seconds?.toFixed(2)}s
                          {result.query_processing ? ` / ${result.query_processing.original_seconds?.toFixed(2)}s (cắt đầu ${Number(result.query_processing.trim_start_seconds || 0).toFixed(2)}s · cuối ${Number(result.query_processing.trim_end_seconds || 0).toFixed(2)}s)` : ''}
                        </span>
                      </div>
                      {!!result.query_processing?.applied_filters?.length && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                          {result.query_processing.applied_filters.map(tag => (
                            <span key={tag} className="ad-mono-pill">{tag}</span>
                          ))}
                          {typeof result.query_processing.active_fraction === 'number' && (
                            <span className="ad-mono-pill">Giai điệu {Math.round(result.query_processing.active_fraction * 100)}%</span>
                          )}
                        </div>
                      )}
                      <audio controls src={result.processed_audio_url} preload="metadata" className="w-full" />
                      {queryUrl && (
                        <div style={{ marginTop: 8 }}>
                          <small style={{ display: 'block', marginBottom: 4, opacity: 0.78 }}>So sánh với bản gốc trước khi lọc:</small>
                          <audio controls src={queryUrl} preload="metadata" className="w-full" />
                        </div>
                      )}
                      {!!result.query_processing?.warnings?.length && (
                        <small style={{ display: 'block', marginTop: 6, color: '#f59e0b' }}>
                          {result.query_processing.warnings.join(' ')}
                        </small>
                      )}
                    </div>
                  )}
                  {result.ranking_diagnostics && (
                    <div className="ad-hum-diag-metrics">
                      <div>
                        <span>Chênh điểm Hạng 1–2</span>
                        <strong>{result.ranking_diagnostics.top1_top2_margin !== null ? result.ranking_diagnostics.top1_top2_margin.toFixed(5) : '—'}</strong>
                      </div>
                      <div>
                        <span>Cao độ rõ (Pitch)</span>
                        <strong>{result.ranking_diagnostics.pitch_coverage !== null ? `${Math.round(result.ranking_diagnostics.pitch_coverage * 100)}%` : '—'}</strong>
                      </div>
                      <div>
                        <span>Vocal Index</span>
                        <strong>{result.ranking_diagnostics.vocal_songs}/{result.library_size}</strong>
                      </div>
                      <div>
                        <span>Query Chunks</span>
                        <strong>{result.query_chunks} đoạn ({result.query_seconds}s)</strong>
                      </div>
                      <div>
                        <span>Nhánh 3-Stage</span>
                        <strong>{Array.isArray(result.active_branches) && result.active_branches.length ? result.active_branches.join(' · ') : (result.search_mode || 'v8_sota')}</strong>
                      </div>
                      <div>
                        <span>Tầng 3 F0-SDTW</span>
                        <strong>
                          {Array.isArray(result.active_branches) && result.active_branches.includes('f0_sdtw')
                            ? 'Bật (Top-20)'
                            : visibleResults.some(v => v.f0_score !== null && v.f0_score !== undefined)
                              ? 'Đã chấm'
                              : 'Không kích hoạt'}
                        </strong>
                      </div>
                    </div>
                  )}
                </div>
              </details>
            )}

            {/* Coarse Top 20 before DTW/CNN reranking */}
            {!!result.coarse_top20?.length && (
              <details className="ad-hum-details">
                <summary>
                  <span>Top {result.coarse_top20.length} trước khi xếp hạng lại (Recall Stage 1)</span>
                  <ChevronDown size={15} />
                </summary>
                <ol className="ad-hum-coarse-list">
                  {result.coarse_top20.map(item => (
                    <li key={item.song_id}>
                      <span>#{item.first_stage_rank} {item.title}</span>
                      <code>{Number(item.embedding_score).toFixed(4)}</code>
                    </li>
                  ))}
                </ol>
              </details>
            )}

            {/* Ranked Song Cards */}
            <div className="ad-hum-match-list">
              {visibleResults.map((item, idx) => {
                const finalRank = idx + 1;
                const s1Rank = item.first_stage_rank;
                const s2Rank = item.pre_f0_rank;
                const f0Delta = s2Rank != null ? s2Rank - finalRank : 0;
                return (
                  <article key={`${item.song_id}-${idx}`} className={`ad-hum-match-card ${idx === 0 ? 'is-top1' : ''}`}>
                    <div className="ad-hum-match-rank">{String(finalRank).padStart(2, '0')}</div>
                    <div className="ad-hum-match-main">
                      <div className="ad-hum-match-title-row">
                        <strong>{item.title}</strong>
                        <div className="ad-hum-score-group">
                          {item.confidence_score !== null && item.confidence_score !== undefined && (
                            <span className="ad-mono-pill is-confidence">{Number(item.confidence_score).toFixed(1)}%</span>
                          )}
                          <span className="ad-mono-score" title="Điểm xếp hạng cuối (rank_score)">
                            {Number(item.rank_score ?? item.local_score ?? 0).toFixed(4)}
                          </span>
                        </div>
                      </div>
                      <div className="ad-hum-stage-trace">
                        {s1Rank != null && <span className="ad-stage-badge">T1 FAISS #{s1Rank}</span>}
                        {s2Rank != null && <span className="ad-stage-badge">T2 Shingle #{s2Rank}</span>}
                        <span className={`ad-stage-badge ${f0Delta > 0 ? 'is-boosted' : f0Delta < 0 ? 'is-demoted' : ''}`}>
                          T3 Final #{finalRank}
                          {f0Delta !== 0 ? ` (${f0Delta > 0 ? `+${f0Delta}` : f0Delta})` : ''}
                        </span>
                        {item.diag_shingle_score !== null && item.diag_shingle_score !== undefined && (
                          <span className="ad-stage-metric">Shingle: {Number(item.diag_shingle_score).toFixed(3)}</span>
                        )}
                        {item.f0_score !== null && item.f0_score !== undefined && (
                          <span className="ad-stage-metric">F0: {Number(item.f0_score).toFixed(3)}</span>
                        )}
                        {item.vocal_available !== undefined && (
                          <span className="ad-stage-metric">{item.vocal_available ? 'Mix + Vocal' : 'Chỉ Mix'}</span>
                        )}
                      </div>
                      <small>
                        Đoạn khớp: {formatSec(item.match_start)} – {formatSec(item.match_end)}
                        {item.alignment ? ' · Căn chỉnh giai điệu DTW' : ''}
                      </small>
                      {item.excerpt_url && (
                        <audio controls preload="metadata" src={item.excerpt_url} className="ad-hum-excerpt-audio" />
                      )}
                    <button
                      type="button"
                      className="ad-text-link"
                      onClick={() => {
                        setCorrectSongId(String(item.song_id));
                        if (feedbackPanelRef.current) feedbackPanelRef.current.open = true;
                      }}
                    >
                      <Check size={13} /> Chọn đây là bài đúng
                    </button>
                  </div>
                </article>
                );
              })}
            </div>

            <div className="ad-actions">
              {displayedResults.length > 5 && (
                <Button onClick={() => setShowTop20(v => !v)}>
                  {showTop20 ? 'Thu gọn về Top 5' : `Xem tới Top ${displayedResults.length}`}
                </Button>
              )}
              {canRetryK40 && (
                <Button onClick={() => runSearch(40)} disabled={busy}>
                  <RotateCcw size={14} /> Chưa thấy bài đúng? Tìm lại với K = 40
                </Button>
              )}
            </div>

            {/* Feedback & Ground-Truth Labeling */}
            <details ref={feedbackPanelRef} className="ad-hum-details">
              <summary>
                <span>Gán nhãn &amp; Lưu phản hồi huấn luyện</span>
                <ChevronDown size={15} />
              </summary>
              <div className="ad-hum-options">
                <div className="ad-form-grid">
                  <Field label="Bài hát đúng">
                    <select value={correctSongId} onChange={e => setCorrectSongId(e.target.value)}>
                      <option value="">Chọn bài đúng…</option>
                      {(result.feedback_songs || displayedResults).map(s => (
                        <option key={s.song_id} value={s.song_id}>{s.title}</option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Tập dữ liệu">
                    <select value={feedbackSplit} onChange={e => setFeedbackSplit(e.target.value)}>
                      <option value="train">Huấn luyện / Phát triển (train)</option>
                      <option value="holdout">Đánh giá riêng (holdout)</option>
                    </select>
                  </Field>
                  <Field label="Mã người thu (tùy chọn)">
                    <input value={speaker} onChange={e => setSpeaker(e.target.value)} placeholder="VD: admin_test_01" />
                  </Field>
                  <Field label="Ghi chú (tùy chọn)">
                    <input value={feedbackNote} onChange={e => setFeedbackNote(e.target.value)} placeholder="Đoạn điệp khúc, có tiếng quạt…" />
                  </Field>
                </div>
                <label className="ad-check-row">
                  <input type="checkbox" checked={confirmWrong} onChange={e => setConfirmWrong(e.target.checked)} />
                  <span>Tôi đã kiểm tra: những bài khác hiển thị trong Top 5 đều không đúng</span>
                </label>
                <div className="ad-actions">
                  <Button variant="primary" disabled={!correctSongId || busy} onClick={saveFeedback}>
                    Lưu audio &amp; nhãn đúng
                  </Button>
                  {feedbackSavedMsg && <span className="ad-hum-saved-note">{feedbackSavedMsg}</span>}
                </div>
              </div>
            </details>
          </div>
        )}
      </Panel>
    </div>
  );
}

/* ============================================================================
 * TAB 2: NẠP BÀI HÁT HÀNG LOẠT & TÍCH CHỌN CHỈ MỤC (BATCH + OFFSET #301, #302)
 * ========================================================================== */
function HumBatchIndexing({ statsData, preferredSource, onReloadStats }) {
  const notice = useNotice();
  const [source, setSource] = useState(preferredSource || statsData?.active_corpus || 'catalog'); // 'catalog' | 'demo_library'
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'unindexed' | 'indexed'
  const [catalogFilter, setCatalogFilter] = useState('');
  const [genreFilter, setGenreFilter] = useState('');
  const [modelFilter, setModelFilter] = useState('');
  const [sortOrder, setSortOrder] = useState('seq_asc');

  useEffect(() => {
    if (preferredSource) setSource(preferredSource);
  }, [preferredSource]);
  const [searchTerm, setSearchTerm] = useState('');
  const [page, setPage] = useState(1);
  const [jumpSeqInput, setJumpSeqInput] = useState('');

  const [batchCount, setBatchCount] = useState(300);
  const [startSeqInput, setStartSeqInput] = useState(1);
  const [rangeFrom, setRangeFrom] = useState('');
  const [rangeTo, setRangeTo] = useState('');
  const [onlyUnindexed, setOnlyUnindexed] = useState(true);

  const [selectedMap, setSelectedMap] = useState({}); // id -> { id, seq, title }
  const lastClickedIdxRef = useRef(null);
  const [busyBatch, setBusyBatch] = useState(false);
  const [uploadPct, setUploadPct] = useState(null);
  const fileInputRef = useRef(null);

  const [playingRow, setPlayingRow] = useState(null);
  const [loadingPlayId, setLoadingPlayId] = useState('');
  const [playError, setPlayError] = useState('');

  const queryStr = useMemo(() => {
    const p = new URLSearchParams({ source, status: statusFilter, sort: sortOrder, page: String(page), limit: '50' });
    if (searchTerm.trim()) p.set('q', searchTerm.trim());
    if (catalogFilter) p.set('catalog_source', catalogFilter);
    if (genreFilter) p.set('genre', genreFilter);
    if (modelFilter) p.set('model', modelFilter);
    return p.toString();
  }, [source, statusFilter, catalogFilter, genreFilter, modelFilter, sortOrder, page, searchTerm]);

  const poolState = useResource(`/admin/hum/library-pool?${queryStr}`);
  const d = poolState.data;
  const items = d?.items || [];
  const summary = d?.summary;
  const facets = d?.facets || { sources: [], genres: [], models: [] };
  const hasActiveFilters = Boolean(searchTerm.trim() || statusFilter !== 'all' || catalogFilter || genreFilter || modelFilter || sortOrder !== 'seq_asc');

  const switchSourceTab = (nextSource) => {
    setSource(nextSource);
    setPage(1);
    setCatalogFilter('');
    setGenreFilter('');
    setModelFilter('');
    setSortOrder('seq_asc');
    clearSelection();
  };

  const resetFilters = () => {
    setSearchTerm('');
    setStatusFilter('all');
    setCatalogFilter('');
    setGenreFilter('');
    setModelFilter('');
    setSortOrder('seq_asc');
    setPage(1);
  };

  const handlePlayRow = async (row) => {
    if (playingRow?.id === row.id) {
      setPlayingRow(null);
      setPlayError('');
      return;
    }
    setPlayError('');
    setLoadingPlayId(row.id);
    try {
      let url = '';
      if (source === 'demo_library' || row.source_group === 'demo_library') {
        url = row.audio_url;
      } else {
        try {
          const r = await api(`/admin/songs/${row.id}/preview-session`, { method: 'POST' });
          url = r.url;
        } catch (err) {
          if (row.audio_url && /^https?:\/\//i.test(row.audio_url)) {
            url = row.audio_url;
          } else {
            throw err;
          }
        }
      }
      if (!url) throw new Error('Bài hát này chưa có nguồn audio để phát thử.');
      setPlayingRow({
        id: row.id,
        seq: row.seq,
        title: row.title,
        artist: row.artist,
        source: row.source,
        source_group: row.source_group || source,
        cover_url: row.cover_url,
        url,
      });
    } catch (err) {
      notice(err?.message || 'Không thể mở phiên nghe thử cho bài hát này.', 'error');
    } finally {
      setLoadingPlayId('');
    }
  };

  // Automatically keep startSeqInput pointed at the next unindexed song (#301 after 300 indexed)
  useEffect(() => {
    if (summary?.next_unindexed_seq) {
      const total = summary.total_all || summary.next_unindexed_seq;
      const from = Math.min(total, summary.next_unindexed_seq);
      setStartSeqInput(summary.next_unindexed_seq);
      setRangeFrom(String(from));
      setRangeTo(String(Math.min(total, from + 19)));
    }
  }, [summary?.next_unindexed_seq, summary?.total_all]);

  const clearSelection = () => {
    setSelectedMap({});
    lastClickedIdxRef.current = null;
  };

  const toggleRow = (row, idx, shiftKey) => {
    setSelectedMap(prev => {
      const next = { ...prev };
      if (shiftKey && lastClickedIdxRef.current !== null && items[lastClickedIdxRef.current]) {
        const start = Math.min(lastClickedIdxRef.current, idx);
        const end = Math.max(lastClickedIdxRef.current, idx);
        const shouldSelect = !next[row.id];
        for (let i = start; i <= end; i++) {
          const item = items[i];
          if (shouldSelect) next[item.id] = { id: item.id, seq: item.seq, title: item.title };
          else delete next[item.id];
        }
      } else {
        if (next[row.id]) delete next[row.id];
        else next[row.id] = { id: row.id, seq: row.seq, title: row.title };
      }
      return next;
    });
    lastClickedIdxRef.current = idx;
  };

  const selectAllOnPage = () => {
    setSelectedMap(prev => {
      const next = { ...prev };
      const allSelected = items.length > 0 && items.every(i => next[i.id]);
      if (allSelected) {
        for (const it of items) delete next[it.id];
      } else {
        for (const it of items) next[it.id] = { id: it.id, seq: it.seq, title: it.title };
      }
      return next;
    });
  };

  const runBatchIndex = async (payload, customLabel) => {
    setBusyBatch(true);
    try {
      const res = await api('/admin/hum/index-batch', {
        method: 'POST',
        body: { source, ...payload },
      });
      const rangeTxt = res.seq_range?.length ? `#${res.seq_range[0]}–#${res.seq_range[1]}` : '';
      const dlInfo = source === 'catalog' && res.downloaded_now !== undefined
        ? ` (tải mới ${res.downloaded_now}, giữ cache ${res.reused_cached || 0}${res.failed_count ? `, lỗi ${res.failed_count}` : ''})`
        : '';
      notice(
        `${customLabel || 'Đã nạp thành công'} ${res.indexed_now} bài ${rangeTxt}${dlInfo}. Bài chưa nạp tiếp theo: #${res.next_unindexed_seq}`
      );
      clearSelection();
      poolState.reload();
      onReloadStats?.();
    } catch (err) {
      notice(err.message, 'error');
    } finally {
      setBusyBatch(false);
    }
  };

  const handleJumpToSeq = async () => {
    const seq = Number(jumpSeqInput);
    if (!seq || seq < 1) return;
    const pageSize = 50;
    const targetPage = Math.max(1, Math.ceil(seq / pageSize));
    setStatusFilter('all');
    setSearchTerm('');
    setPage(targetPage);
  };

  const handleUploadFiles = async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    const form = new FormData();
    files.forEach(f => form.append('songs', f));
    form.append('add_to_catalog', 'true');
    setBusyBatch(true);
    setUploadPct(0);
    try {
      const res = await uploadWithProgress('/admin/hum/songs/upload', form, setUploadPct);
      notice(`Đã tải lên và lập chỉ mục ${res.uploaded?.length || files.length} bài hát mới.`);
      setSource('demo_library');
      poolState.reload();
      onReloadStats?.();
    } catch (err) {
      notice(err.message, 'error');
    } finally {
      setUploadPct(null);
      setBusyBatch(false);
      e.target.value = '';
    }
  };

  const selectedList = Object.values(selectedMap).sort((a, b) => a.seq - b.seq);
  const selectedCount = selectedList.length;

  return (
    <div className="ad-hum-indexing-wrap">
      {/* Source & Stats Summary */}
      <Panel
        title="Nạp chỉ mục Hum Search hàng loạt & Tích chọn"
        subtitle="Chọn số lượng nạp nhanh (vd: 300 bài) rồi tiếp tục tích chọn lẻ #301, #302 hoặc chọn dải bất kỳ."
        actions={
          <div className="ad-actions">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".mp3,.wav,.flac,.ogg,.m4a"
              hidden
              onChange={handleUploadFiles}
            />
            <Button onClick={() => fileInputRef.current?.click()} disabled={busyBatch}>
              <Upload size={15} /> {uploadPct !== null ? `Đang tải (${uploadPct}%)` : 'Upload audio mới vào Demo'}
            </Button>
            <Button onClick={() => poolState.reload()} disabled={busyBatch}>
              <RefreshCw size={15} /> Làm mới
            </Button>
          </div>
        }
      >
        <div className="ad-hum-source-tabs">
          <button
            type="button"
            className={source === 'catalog' ? 'is-active' : ''}
            onClick={() => switchSourceTab('catalog')}
          >
            <Database size={15} /> Catalog Sonara MongoDB ({statsData?.catalog_indexed ?? 0}/{statsData?.catalog_total ?? 531} bài)
          </button>
          <button
            type="button"
            className={source === 'demo_library' ? 'is-active' : ''}
            onClick={() => switchSourceTab('demo_library')}
          >
            <Layers size={15} /> Thư viện MP3 Demo ({statsData?.demo_indexed ?? 244}/{statsData?.demo_total ?? 257} bài)
          </button>
        </div>

        {/* Batch Control Bar */}
        <div className="ad-hum-batch-box">
          <div className="ad-hum-batch-summary">
            <div>
              <span>Tổng nguồn hiện tại</span>
              <strong>{summary?.total_all?.toLocaleString('vi-VN') ?? '—'} bài</strong>
            </div>
            <div>
              <span>Đã lập chỉ mục Hum</span>
              <strong className="ad-hum-stat-success">{summary?.total_indexed?.toLocaleString('vi-VN') ?? '—'} bài</strong>
            </div>
            <div>
              <span>Chưa lập chỉ mục</span>
              <strong>{summary?.total_unindexed?.toLocaleString('vi-VN') ?? '—'} bài</strong>
            </div>
            <div>
              <span>Vị trí chưa nạp tiếp theo</span>
              <strong className="ad-hum-seq-highlight">#{summary?.next_unindexed_seq ?? 1}</strong>
            </div>
          </div>

          {/* Preset quantity + offset batch loader */}
          <div className="ad-hum-batch-controls">
            <div className="ad-hum-presets">
              <span>Nạp nhanh số lượng:</span>
              {[50, 100, 200, 300].map(qty => (
                <button
                  key={qty}
                  type="button"
                  className={`ad-hum-chip ${Number(batchCount) === qty ? 'is-active' : ''}`}
                  onClick={() => setBatchCount(qty)}
                >
                  {qty} bài
                </button>
              ))}
            </div>

            <div className="ad-hum-batch-inputs">
              <label>
                Số lượng:
                <input
                  type="number"
                  min={1}
                  max={2000}
                  value={batchCount}
                  onChange={e => setBatchCount(Math.max(1, Number(e.target.value) || 1))}
                  className="ad-hum-num-input"
                />
              </label>
              <label>
                Bắt đầu từ bài #:
                <input
                  type="number"
                  min={1}
                  value={startSeqInput}
                  onChange={e => setStartSeqInput(Math.max(1, Number(e.target.value) || 1))}
                  className="ad-hum-num-input"
                />
              </label>
              <label className="ad-check-row">
                <input type="checkbox" checked={onlyUnindexed} onChange={e => setOnlyUnindexed(e.target.checked)} />
                <span>Chỉ lấy bài chưa nạp</span>
              </label>
              <Button
                variant="primary"
                disabled={busyBatch}
                onClick={() => runBatchIndex(
                  { mode: 'batch', count: Number(batchCount) || 50, start_seq: Number(startSeqInput) || 1, only_unindexed: onlyUnindexed },
                  'Đã nạp hàng loạt'
                )}
              >
                <Plus size={15} /> Nạp hàng loạt {batchCount} bài (từ #{startSeqInput})
              </Button>
            </div>

            {/* Range + Jump to #301 */}
            <div className="ad-hum-batch-inputs ad-hum-range-row">
              <label>
                Hoặc nạp theo dải từ #:
                <input type="number" min={1} value={rangeFrom} onChange={e => setRangeFrom(e.target.value)} className="ad-hum-num-input" placeholder="301" />
              </label>
              <label>
                đến #:
                <input type="number" min={1} value={rangeTo} onChange={e => setRangeTo(e.target.value)} className="ad-hum-num-input" placeholder="350" />
              </label>
              <Button
                disabled={busyBatch || !rangeFrom || !rangeTo}
                onClick={() => runBatchIndex(
                  { mode: 'range', from_seq: Number(rangeFrom), to_seq: Number(rangeTo) },
                  'Đã nạp theo dải'
                )}
              >
                Nạp dải #{rangeFrom || '?'}–#{rangeTo || '?'}
              </Button>

              <div className="ad-hum-jump-wrap">
                <input
                  type="number"
                  min={1}
                  placeholder="Tới #STT (vd: 301)"
                  value={jumpSeqInput}
                  onChange={e => setJumpSeqInput(e.target.value)}
                  className="ad-hum-jump-input"
                />
                <Button onClick={handleJumpToSeq}>Tới #STT</Button>
              </div>
            </div>
          </div>
        </div>

        {/* Filters & Selected Action Bar */}
        <div className="ad-toolbar">
          <div className="ad-search">
            <Search size={16} />
            <input
              value={searchTerm}
              onChange={e => { setSearchTerm(e.target.value); setPage(1); }}
              placeholder="Tìm theo tên bài hát, nghệ sĩ, thể loại hoặc #STT…"
            />
          </div>
          <label className="ad-filter">
            <span>Trạng thái chỉ mục</span>
            <select value={statusFilter} onChange={e => { setStatusFilter(e.target.value); setPage(1); }}>
              <option value="all">Tất cả bài hát</option>
              <option value="unindexed">Chưa lập chỉ mục</option>
              <option value="indexed">Đã lập chỉ mục</option>
            </select>
          </label>
          {facets.sources.length > 0 && (
            <label className="ad-filter">
              <span>{source === 'demo_library' ? 'Định dạng' : 'Nguồn'}</span>
              <select value={catalogFilter} onChange={e => { setCatalogFilter(e.target.value); setPage(1); }}>
                <option value="">Tất cả</option>
                {facets.sources.map(src => (
                  <option key={src} value={src}>{src}</option>
                ))}
              </select>
            </label>
          )}
          {facets.genres.length > 0 && (
            <label className="ad-filter">
              <span>Thể loại</span>
              <select value={genreFilter} onChange={e => { setGenreFilter(e.target.value); setPage(1); }}>
                <option value="">Tất cả</option>
                {facets.genres.map(g => (
                  <option key={g} value={g}>{g}</option>
                ))}
              </select>
            </label>
          )}
          {facets.models.length > 0 && (
            <label className="ad-filter">
              <span>Model đã nạp</span>
              <select value={modelFilter} onChange={e => { setModelFilter(e.target.value); setPage(1); }}>
                <option value="">Tất cả</option>
                {facets.models.map(mCode => (
                  <option key={mCode} value={mCode}>{mCode}</option>
                ))}
              </select>
            </label>
          )}
          <label className="ad-filter">
            <span>Sắp xếp</span>
            <select value={sortOrder} onChange={e => { setSortOrder(e.target.value); setPage(1); }}>
              <option value="seq_asc">#STT tăng dần</option>
              <option value="seq_desc">#STT giảm dần</option>
              <option value="title_asc">Tên bài (A–Z)</option>
              <option value="duration_desc">Thời lượng dài nhất</option>
              <option value="indexed_desc">Mới lập chỉ mục</option>
            </select>
          </label>
          {summary?.next_unindexed_seq <= (summary?.total_all || 0) && (
            <Button
              onClick={() => {
                resetFilters();
                setPage(Math.max(1, Math.ceil(summary.next_unindexed_seq / 50)));
              }}
            >
              Xem từ bài #{summary.next_unindexed_seq} <ArrowRight size={14} />
            </Button>
          )}
          {hasActiveFilters && (
            <Button onClick={resetFilters}>
              <RotateCcw size={14} /> Đặt lại lọc
            </Button>
          )}
        </div>

        {playingRow && (
          <div className="ad-hum-preview-bar" role="region" aria-label="Trình nghe thử bài hát">
            <div className="ad-hum-preview-info">
              {playingRow.cover_url && <img src={playingRow.cover_url} alt="" />}
              <div>
                <strong>#{String(playingRow.seq).padStart(3, '0')} · {playingRow.title}</strong>
                <small>{playingRow.artist} · {playingRow.source}</small>
              </div>
            </div>
            <div className="ad-hum-preview-controls">
              <audio
                key={playingRow.id}
                controls
                autoPlay
                preload="metadata"
                src={playingRow.url}
                onError={() => setPlayError('Không phát được audio. Liên kết có thể đã hết hạn hoặc bị chặn.')}
              />
              {playingRow.source_group !== 'demo_library' && (
                <Link className="ad-text-link" to={`/admin/tracks/${playingRow.id}`} title="Mở chi tiết bài hát">
                  <ExternalLink size={14} /> Chi tiết
                </Link>
              )}
              <button
                type="button"
                className="ad-hum-close-preview"
                aria-label="Đóng trình nghe thử"
                onClick={() => { setPlayingRow(null); setPlayError(''); }}
              >
                <X size={15} />
              </button>
            </div>
            {playError && <span className="ad-hum-preview-err">{playError}</span>}
          </div>
        )}

        {selectedCount > 0 && (
          <div className="ad-hum-selection-bar">
            <div>
              <strong>Đã tích chọn {selectedCount} bài:</strong>{' '}
              <code>
                {selectedList.slice(0, 8).map(s => `#${s.seq}`).join(', ')}
                {selectedCount > 8 ? ` … (+${selectedCount - 8})` : ''}
              </code>
            </div>
            <div className="ad-actions">
              <Button
                variant="primary"
                disabled={busyBatch}
                onClick={() => runBatchIndex(
                  { mode: 'selected', ids: selectedList.map(s => s.id) },
                  'Đã nạp bài tích chọn'
                )}
              >
                Nạp {selectedCount} bài đã chọn
              </Button>
              {source === 'catalog' && (
                <Button
                  disabled={busyBatch}
                  onClick={() => runBatchIndex(
                    { mode: 'unindex', ids: selectedList.map(s => s.id) },
                    'Đã gỡ khỏi chỉ mục'
                  )}
                >
                  Gỡ chỉ mục
                </Button>
              )}
              <Button onClick={clearSelection}>Bỏ chọn</Button>
            </div>
          </div>
        )}

        {/* Pool Table */}
        <ResourceTableWrapper state={poolState}>
          <div className="ad-table-wrap" tabIndex={0}>
            <table className="ad-table ad-hum-pool-table">
              <thead>
                <tr>
                  <th className="ad-hum-check-col">
                    <input
                      type="checkbox"
                      aria-label="Chọn tất cả trang này"
                      checked={items.length > 0 && items.every(i => Boolean(selectedMap[i.id]))}
                      onChange={selectAllOnPage}
                    />
                  </th>
                  <th style={{ width: '76px' }}>#STT</th>
                  <th style={{ width: '31%' }}>Bài hát &amp; Nghệ sĩ</th>
                  <th style={{ width: '13%' }}>Nguồn</th>
                  <th style={{ width: '11%' }}>Thời lượng</th>
                  <th style={{ width: '15%' }}>Trạng thái Hum</th>
                  <th style={{ width: '20%', textAlign: 'right' }}>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {items.map((row, idx) => {
                  const checked = Boolean(selectedMap[row.id]);
                  const isPlayingThis = playingRow?.id === row.id;
                  const isLoadingPlay = loadingPlayId === row.id;
                  return (
                    <tr key={row.id} className={`${checked ? 'is-selected-row' : ''} ${isPlayingThis ? 'is-playing-row' : ''}`}>
                      <td className="ad-hum-check-col">
                        <input
                          type="checkbox"
                          checked={checked}
                          aria-label={`Chọn bài #${row.seq} ${row.title}`}
                          onChange={e => toggleRow(row, idx, e.nativeEvent?.shiftKey)}
                        />
                      </td>
                      <td>
                        <code className="ad-hum-seq-code">#{String(row.seq).padStart(3, '0')}</code>
                      </td>
                      <td>
                        <div className="ad-hum-track-cell">
                          {row.cover_url && <img src={row.cover_url} alt="" loading="lazy" />}
                          <div>
                            <strong>{row.title}</strong>
                            <small>
                              {row.artist}
                              {row.genre ? ` · ${row.genre}` : ''}
                              {row.qbh_model_code ? ` · ${row.qbh_model_code}` : ''}
                            </small>
                          </div>
                        </div>
                      </td>
                      <td>
                        <span className="ad-badge archived">
                          {row.source_group === 'demo_library' ? `Demo ${row.ext}` : row.source}
                        </span>
                      </td>
                      <td>
                        <code>{row.duration_ms > 0 ? formatMs(row.duration_ms) : (row.size_bytes ? formatBytes(row.size_bytes) : '—')}</code>
                      </td>
                      <td>
                        {row.qbh_indexed
                          ? <span className="ad-badge published">Đã lập chỉ mục</span>
                          : <span className="ad-badge unreleased">Chưa nạp</span>}
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <div className="ad-hum-row-actions">
                          <Button
                            disabled={isLoadingPlay || !row.has_audio}
                            onClick={() => handlePlayRow(row)}
                            className={`ad-hum-play-btn ${isPlayingThis ? 'is-playing' : ''}`}
                            title={row.has_audio ? (isPlayingThis ? 'Dừng nghe thử' : 'Nghe thử bài hát') : 'Bài hát chưa có audio'}
                            aria-label={isPlayingThis ? `Dừng nghe ${row.title}` : `Nghe thử ${row.title}`}
                          >
                            {isPlayingThis ? <Pause size={13} /> : <Play size={13} />}
                          </Button>
                          <Button
                            disabled={busyBatch}
                            onClick={() => runBatchIndex({ mode: 'selected', ids: [row.id] }, `Đã nạp #${row.seq}`)}
                          >
                            {row.qbh_indexed ? 'Nạp lại' : `+ Nạp #${row.seq}`}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pager pagination={d?.pagination} onPage={setPage} />
        </ResourceTableWrapper>
      </Panel>
    </div>
  );
}

function ResourceTableWrapper({ state, children }) {
  if (state.loading && !state.data) return <Loading />;
  if (state.error) return <ErrorBox error={state.error} retry={state.reload} />;
  return children;
}

/* ============================================================================
 * TAB 3: QUẢN LÝ & CHỌN MODEL AI DÙNG CHUNG TOÀN HỆ THỐNG (CRUD)
 * ========================================================================== */
function HumModelsManager({ modelsData, onReload }) {
  const notice = useNotice();
  const cfg = modelsData?.config;
  const models = modelsData?.models || [];
  const cnnRerankers = modelsData?.cnn_rerankers || [];

  const [systemModelId, setSystemModelId] = useState('');
  const [systemCorpus, setSystemCorpus] = useState('catalog');
  const [systemSearchMode, setSystemSearchMode] = useState('v8_sota');
  const [systemCascadeK, setSystemCascadeK] = useState(200);
  const [savingSystem, setSavingSystem] = useState(false);

  // Add/Edit Model Modal State
  const [modalOpen, setModalOpen] = useState(false);
  const [editingModel, setEditingModel] = useState(null);
  const [formState, setFormState] = useState({
    name: '', code: '', version: '1.0', architecture: 'Conformer QBH',
    description: '', checkpoint_file: '', status: 'active',
    default_search_mode: 'v8_sota', default_cascade_k: 200,
    top1_accuracy: 88.5, top5_accuracy: 96.0, validation_mrr: 0.9,
    supported_modes: ['v8_sota', 'embedding', 'cascade', 'hybrid', 'melody'],
    activate: false,
  });
  const [checkpointUpload, setCheckpointUpload] = useState(null);
  const [savingModal, setSavingModal] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);

  useEffect(() => {
    const active = models.find(m => m.is_system_default || m.code === cfg?.active_model_code);
    if (active) setSystemModelId(active.id);
    if (cfg?.active_corpus) setSystemCorpus(cfg.active_corpus);
    if (cfg?.default_search_mode) setSystemSearchMode(cfg.default_search_mode);
    if (cfg?.default_cascade_k) setSystemCascadeK(cfg.default_cascade_k);
  }, [models, cfg]);

  const bestModel = useMemo(
    () => models.find(m => m.is_recommended_best || m.code === modelsData?.recommended_best_code) || models[0] || null,
    [models, modelsData?.recommended_best_code]
  );
  const isSystemUsingBest = Boolean(bestModel && cfg?.active_model_code === bestModel.code);

  const activateBest = async () => {
    setSavingSystem(true);
    try {
      const res = await api('/admin/hum/models/activate-best', { method: 'POST' });
      notice(`Đã chọn và áp dụng model tốt nhất (${res.active_model.name}) cho toàn hệ thống.`);
      onReload?.();
    } catch (err) {
      notice(err.message, 'error');
    } finally {
      setSavingSystem(false);
    }
  };

  const applySystemModel = async (targetId, overrides = {}) => {
    setSavingSystem(true);
    try {
      const res = await api(`/admin/hum/models/${targetId}/activate`, {
        method: 'POST',
        body: {
          active_corpus: overrides.active_corpus || systemCorpus,
          default_search_mode: overrides.default_search_mode || systemSearchMode,
          default_cascade_k: overrides.default_cascade_k || Number(systemCascadeK) || 20,
        },
      });
      notice(
        res.engine_synced
          ? `Đã áp dụng model ${res.active_model.name} cho toàn hệ thống và đồng bộ Python QBH.`
          : `Đã lưu model ${res.active_model.name} làm mặc định toàn hệ thống.`
      );
      onReload?.();
    } catch (err) {
      notice(err.message, 'error');
    } finally {
      setSavingSystem(false);
    }
  };

  const openCreateModal = () => {
    setEditingModel(null);
    setCheckpointUpload(null);
    setFormState({
      name: '', code: '', version: '1.0', architecture: 'Conformer QBH',
      description: '', checkpoint_file: '', status: 'active',
      default_search_mode: 'v8_sota', default_cascade_k: 200,
      top1_accuracy: 89.0, top5_accuracy: 96.2, validation_mrr: 0.905,
      supported_modes: ['v8_sota', 'embedding', 'cascade', 'hybrid', 'melody'],
      activate: false,
    });
    setModalOpen(true);
  };

  const openEditModal = (m) => {
    setEditingModel(m);
    setCheckpointUpload(null);
    setFormState({
      name: m.name || '',
      code: m.code || '',
      version: m.version || '1.0',
      architecture: m.architecture || 'Conformer QBH',
      description: m.description || '',
      checkpoint_file: m.checkpoint_file || '',
      status: m.status || 'active',
      default_search_mode: m.default_search_mode || 'cascade',
      default_cascade_k: m.default_cascade_k || 20,
      top1_accuracy: m.metrics?.top1_accuracy ?? 88.0,
      top5_accuracy: m.metrics?.top5_accuracy ?? 95.5,
      validation_mrr: m.metrics?.validation_mrr ?? 0.89,
      supported_modes: m.supported_modes?.length ? m.supported_modes : ['embedding', 'cascade', 'hybrid', 'melody'],
      activate: false,
    });
    setModalOpen(true);
  };

  const toggleModeChip = (val) => {
    setFormState(prev => {
      const has = prev.supported_modes.includes(val);
      const next = has ? prev.supported_modes.filter(v => v !== val) : [...prev.supported_modes, val];
      return { ...prev, supported_modes: next.length ? next : ['embedding'] };
    });
  };

  const submitModelForm = async () => {
    setSavingModal(true);
    try {
      if (editingModel) {
        await api(`/admin/hum/models/${editingModel.id}`, {
          method: 'PATCH',
          body: {
            name: formState.name,
            version: formState.version,
            architecture: formState.architecture,
            description: formState.description,
            checkpoint_file: formState.checkpoint_file,
            status: formState.status,
            default_search_mode: formState.default_search_mode,
            default_cascade_k: Number(formState.default_cascade_k) || 20,
            supported_modes: formState.supported_modes,
            metrics: {
              top1_accuracy: Number(formState.top1_accuracy),
              top5_accuracy: Number(formState.top5_accuracy),
              validation_mrr: Number(formState.validation_mrr),
            },
          },
        });
        notice(`Đã cập nhật thông tin model ${formState.name}.`);
      } else {
        const form = new FormData();
        Object.entries({
          name: formState.name,
          code: formState.code,
          version: formState.version,
          architecture: formState.architecture,
          description: formState.description,
          checkpoint_file: formState.checkpoint_file,
          status: formState.status,
          default_search_mode: formState.default_search_mode,
          default_cascade_k: String(formState.default_cascade_k || 20),
          top1_accuracy: String(formState.top1_accuracy),
          top5_accuracy: String(formState.top5_accuracy),
          validation_mrr: String(formState.validation_mrr),
          supported_modes: formState.supported_modes.join(','),
          activate: String(Boolean(formState.activate)),
        }).forEach(([k, v]) => form.append(k, v));
        if (checkpointUpload) form.append('checkpoint', checkpointUpload);
        await api('/admin/hum/models', { method: 'POST', body: form });
        notice(`Đã thêm model mới: ${formState.name}`);
      }
      setModalOpen(false);
      onReload?.();
    } catch (err) {
      notice(err.message, 'error');
    } finally {
      setSavingModal(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setSavingModal(true);
    try {
      await api(`/admin/hum/models/${deleteTarget.id}`, { method: 'DELETE' });
      notice(`Đã xóa model ${deleteTarget.name}.`);
      setDeleteTarget(null);
      onReload?.();
    } catch (err) {
      notice(err.message, 'error');
    } finally {
      setSavingModal(false);
    }
  };

  return (
    <div className="ad-hum-models-wrap">
      {/* System-wide Active Model Configuration */}
      <Panel
        title="Model AI dùng chung cho toàn hệ thống"
        subtitle="Cấu hình này áp dụng đồng thời cho tính năng Hum to Search của Người nghe (User) và Phòng Lab Test của Admin."
        actions={
          bestModel && (
            <Button
              disabled={savingSystem || isSystemUsingBest}
              onClick={activateBest}
              title={`Kích hoạt nhanh ${bestModel.name} với chế độ ${bestModel.default_search_mode}`}
            >
              <Sparkles size={14} />
              {isSystemUsingBest ? 'Đang dùng bản tốt nhất' : `Chọn model tốt nhất (${bestModel.name.split('·')[0].trim()})`}
            </Button>
          )
        }
      >
        <div className="ad-form-body">
          <div className="ad-hum-system-config-grid">
            <Field label="Model mặc định hệ thống">
              <select value={systemModelId} onChange={e => setSystemModelId(e.target.value)} disabled={savingSystem}>
                {models.filter(m => m.checkpoint_available !== false && m.status !== 'archived').map(m => (
                  <option key={m.id} value={m.id}>
                    {m.name} (v{m.version})
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Chế độ so khớp mặc định">
              <select value={systemSearchMode} onChange={e => setSystemSearchMode(e.target.value)} disabled={savingSystem}>
                {(() => {
                  const chosen = models.find(m => m.id === systemModelId);
                  const modes = chosen?.supported_modes?.length
                    ? ALL_SEARCH_MODES.filter(mode => chosen.supported_modes.includes(mode.value))
                    : ALL_SEARCH_MODES;
                  return modes.map(mode => (
                    <option key={mode.value} value={mode.value}>{mode.label}</option>
                  ));
                })()}
              </select>
            </Field>
            <Field label="Cascade Top K">
              <select value={systemCascadeK} onChange={e => setSystemCascadeK(Number(e.target.value))} disabled={savingSystem}>
                <option value={0}>Tự động (Tối ưu theo kho · Khuyến nghị)</option>
                <option value={20}>Top 20 (Cho chế độ DTW/CNN cũ)</option>
                <option value={40}>Top 40 (Mở rộng độ phủ)</option>
                <option value={50}>Top 50 (Siêu nhanh V8)</option>
                <option value={100}>Top 100 (Nhanh · Cân bằng V8)</option>
                <option value={150}>Top 150 (Mở rộng V8)</option>
                <option value={200}>Top 200 (Chuẩn V8 SOTA)</option>
              </select>
            </Field>
            <Field label="Kho bài hát mặc định">
              <select value={systemCorpus} onChange={e => setSystemCorpus(e.target.value)} disabled={savingSystem}>
                <option value="catalog">Catalog DB MongoDB (531 bài)</option>
                <option value="demo_library">Thư viện MP3 Demo (257 bài)</option>
              </select>
            </Field>
          </div>
          <div className="ad-actions" style={{ marginTop: 14 }}>
            <Button variant="primary" disabled={savingSystem || !systemModelId} onClick={() => applySystemModel(systemModelId)}>
              <Cpu size={15} /> {savingSystem ? 'Đang đồng bộ…' : 'Áp dụng cho toàn hệ thống'}
            </Button>
          </div>
        </div>
      </Panel>

      {/* Models Inventory & CRUD */}
      <Panel
        title="Danh sách & Quản lý thông tin Model AI"
        subtitle="Hiển thị các model đang có thực tế trong checkpoints/ (đã tự động lọc bỏ bản trùng & không tồn tại)."
        actions={
          <div className="ad-actions">
            <Button
              disabled={savingSystem}
              onClick={async () => {
                setSavingSystem(true);
                try {
                  const res = await api('/admin/hum/models/sync', { method: 'POST' });
                  const st = res.sync_stats || {};
                  notice(`Đã đồng bộ: thêm ${st.added || 0}, lọc bỏ ${st.removed_missing || 0} không tồn tại & ${st.removed_duplicates || 0} trùng.`);
                  onReload?.();
                } catch (err) {
                  notice(err.message, 'error');
                } finally {
                  setSavingSystem(false);
                }
              }}
            >
              <RefreshCw size={14} /> Đồng bộ &amp; Lọc trùng
            </Button>
            <Button variant="primary" onClick={openCreateModal}>
              <Plus size={15} /> Thêm Model mới
            </Button>
          </div>
        }
      >
        <Table
          rows={models}
          empty="Chưa có model AI nào."
          columns={[
            {
              key: 'name',
              label: 'Tên Model & Checkpoint',
              width: '28%',
              render: r => (
                <div className="ad-hum-model-cell">
                  <strong>
                    {r.name}
                    {r.is_system_default && <span className="ad-hum-active-pill">Đang dùng</span>}
                  </strong>
                  <small>{r.code} · {r.architecture} {r.file_size_bytes ? `(${formatBytes(r.file_size_bytes)})` : ''}</small>
                </div>
              ),
            },
            { key: 'version', label: 'Phiên bản', width: '9%', render: r => <code>v{r.version}</code> },
            {
              key: 'metrics',
              label: 'Top-1 / Top-5 / MRR',
              width: '17%',
              render: r => (
                <code>
                  {r.metrics?.top1_accuracy ?? '—'}% · {r.metrics?.top5_accuracy ?? '—'}% · {r.metrics?.validation_mrr ?? '—'}
                </code>
              ),
            },
            {
              key: 'default_search_mode',
              label: 'Mode mặc định',
              width: '13%',
              render: r => <small>{r.default_search_mode} (K={r.default_cascade_k || 20})</small>,
            },
            {
              key: 'status',
              label: 'Trạng thái',
              width: '12%',
              render: r => (
                <span className={`ad-badge ${r.status === 'active' ? 'published' : r.status === 'testing' ? 'unreleased' : 'archived'}`}>
                  {r.status === 'active' ? 'Sẵn sàng' : r.status === 'testing' ? 'Thử nghiệm' : 'Lưu trữ'}
                </span>
              ),
            },
            {
              key: 'act',
              label: 'Thao tác',
              width: '21%',
              align: 'right',
              render: r => (
                <div className="ad-hum-row-actions">
                  {!r.is_system_default && r.status !== 'archived' && (
                    <Button onClick={() => applySystemModel(r.id, { default_search_mode: r.default_search_mode, default_cascade_k: r.default_cascade_k })}>
                      Kích hoạt
                    </Button>
                  )}
                  <Button onClick={() => openEditModal(r)} aria-label={`Sửa ${r.name}`} title="Sửa thông tin"><Edit3 size={14} /></Button>
                  {!r.is_system_default && (
                    <Button onClick={() => setDeleteTarget(r)} aria-label={`Xóa ${r.name}`} title="Xóa model"><Trash2 size={14} /></Button>
                  )}
                </div>
              ),
            },
          ]}
        />
      </Panel>

      {/* CNN Reranker Checkpoints Available */}
      <Panel title="Module CNN Reranker đang có trong checkpoints/" subtitle="Các gói trọng số CNN Stage 2/4/5 đi kèm tự động kích hoạt khi chọn QBH v6.2 hoặc v7.">
        <Table
          rows={cnnRerankers}
          rowKey={r => r.filename}
          empty="Không tìm thấy gói cnn*.zip trong thư mục checkpoints/."
          columns={[
            { key: 'filename', label: 'Tên tệp CNN Reranker', width: '55%', render: r => <code>{r.filename}</code> },
            { key: 'size_bytes', label: 'Dung lượng', width: '25%', render: r => formatBytes(r.size_bytes) },
            { key: 'status', label: 'Tình trạng', width: '20%', render: () => <span className="ad-badge published">Sẵn sàng</span> },
          ]}
        />
      </Panel>

      {/* Add / Edit Model Modal */}
      <Confirm
        open={modalOpen}
        title={editingModel ? `Cập nhật Model: ${editingModel.name}` : 'Thêm Model AI QBH mới'}
        onClose={() => setModalOpen(false)}
        onConfirm={submitModelForm}
        busy={savingModal}
        label={editingModel ? 'Lưu thay đổi' : 'Thêm Model'}
      >
        <div className="ad-hum-modal-form">
          <div className="ad-form-grid">
            <Field label="Tên hiển thị Model *">
              <input value={formState.name} onChange={e => setFormState(s => ({ ...s, name: e.target.value }))} placeholder="VD: QBH v8 · Vietnamese Conformer" />
            </Field>
            <Field label="Mã định danh (Code)">
              <input value={formState.code} disabled={!!editingModel} onChange={e => setFormState(s => ({ ...s, code: e.target.value }))} placeholder="vd: qbh_v8_custom.pth" />
            </Field>
            <Field label="Phiên bản">
              <input value={formState.version} onChange={e => setFormState(s => ({ ...s, version: e.target.value }))} placeholder="8.0" />
            </Field>
            <Field label="Kiến trúc">
              <input value={formState.architecture} onChange={e => setFormState(s => ({ ...s, architecture: e.target.value }))} />
            </Field>
            <Field label="Trạng thái">
              <select value={formState.status} onChange={e => setFormState(s => ({ ...s, status: e.target.value }))}>
                <option value="active">Hoạt động (Active)</option>
                <option value="testing">Thử nghiệm (Testing)</option>
                <option value="archived">Lưu trữ (Archived)</option>
              </select>
            </Field>
            <Field label="Chế độ so khớp mặc định">
              <select value={formState.default_search_mode} onChange={e => setFormState(s => ({ ...s, default_search_mode: e.target.value }))}>
                {ALL_SEARCH_MODES.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
              </select>
            </Field>
            <Field label="Top-1 Accuracy (%)">
              <input type="number" step="0.1" value={formState.top1_accuracy} onChange={e => setFormState(s => ({ ...s, top1_accuracy: e.target.value }))} />
            </Field>
            <Field label="Top-5 Accuracy (%)">
              <input type="number" step="0.1" value={formState.top5_accuracy} onChange={e => setFormState(s => ({ ...s, top5_accuracy: e.target.value }))} />
            </Field>
            <Field label="Validation MRR">
              <input type="number" step="0.001" value={formState.validation_mrr} onChange={e => setFormState(s => ({ ...s, validation_mrr: e.target.value }))} />
            </Field>
            <Field label="Tên file checkpoint (.pt/.pth/.zip)">
              <input value={formState.checkpoint_file} onChange={e => setFormState(s => ({ ...s, checkpoint_file: e.target.value }))} placeholder="qbh_custom.pth" />
            </Field>
          </div>
          {!editingModel && (
            <Field label="Tải lên file checkpoint (tùy chọn — .pt, .pth, .zip, .onnx)">
              <input
                type="file"
                accept=".pt,.pth,.zip,.onnx,.bin"
                onChange={e => {
                  const f = e.target.files?.[0] || null;
                  setCheckpointUpload(f);
                  if (f && !formState.checkpoint_file) {
                    setFormState(s => ({ ...s, checkpoint_file: f.name, code: s.code || f.name }));
                  }
                }}
              />
            </Field>
          )}
          <Field label="Mô tả / Ghi chú kỹ thuật">
            <textarea rows={2} value={formState.description} onChange={e => setFormState(s => ({ ...s, description: e.target.value }))} />
          </Field>
          <div className="ad-field">
            <label>Các chế độ so khớp hỗ trợ</label>
            <div className="ad-hum-mode-chips">
              {ALL_SEARCH_MODES.map(m => (
                <button
                  key={m.value}
                  type="button"
                  className={`ad-hum-chip ${formState.supported_modes.includes(m.value) ? 'is-active' : ''}`}
                  onClick={() => toggleModeChip(m.value)}
                >
                  {m.value}
                </button>
              ))}
            </div>
          </div>
          {!editingModel && (
            <label className="ad-check-row">
              <input type="checkbox" checked={formState.activate} onChange={e => setFormState(s => ({ ...s, activate: e.target.checked }))} />
              <span>Đặt làm Model mặc định toàn hệ thống ngay sau khi thêm</span>
            </label>
          )}
        </div>
      </Confirm>

      {/* Delete Confirm */}
      <Confirm
        open={Boolean(deleteTarget)}
        title="Xác nhận xóa Model AI"
        onClose={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
        busy={savingModal}
        danger
        label="Xóa vĩnh viễn"
      >
        <p>Bạn có chắc muốn xóa model <strong>{deleteTarget?.name}</strong> (<code>{deleteTarget?.code}</code>) khỏi danh sách quản lý?</p>
      </Confirm>
    </div>
  );
}

/* ============================================================================
 * MAIN WORKBENCH SHELL (/admin/hum)
 * ========================================================================== */
export function HumWorkbenchPage() {
  const [tab, setTab] = useState('lab'); // 'lab' | 'indexing' | 'models' | 'monitoring'
  const [indexingSourceHint, setIndexingSourceHint] = useState(null);
  const statsState = useResource('/admin/hum/status');
  const modelsState = useResource('/admin/hum/models');
  const notice = useNotice();

  const d = statsState.data;
  const m = modelsState.data;

  const reloadAll = useCallback(() => {
    statsState.reload();
    modelsState.reload();
  }, [statsState, modelsState]);

  useEffect(() => {
    if (!m?.engine_indexing?.active) return undefined;
    const id = setInterval(() => {
      statsState.reload();
      modelsState.reload();
    }, 4500);
    return () => clearInterval(id);
  }, [m?.engine_indexing?.active, statsState, modelsState]);

  const triggerReindex = async () => {
    try {
      await api('/admin/hum/corpus', { method: 'POST', body: { corpus_source: d?.active_corpus || 'demo_library' } });
      notice('Đã gửi lệnh đồng bộ lại chỉ mục vector với Python QBH Engine.');
      reloadAll();
    } catch {
      notice('Đã ghi nhận làm mới trạng thái chỉ mục trên hệ thống.');
      reloadAll();
    }
  };

  return (
    <>
      <PageHead
        title="AI Hum Search · Phòng Lab, Nạp Chỉ Mục & Quản Lý Model"
        description="Test humming trực tiếp với pipeline 3 tầng V8 SOTA, chọn kho Catalog DB MongoDB hoặc Thư viện Demo MP3, tích chọn nạp hàng loạt (#301, #302…) và cấu hình model toàn hệ thống."
        actions={
          <Button onClick={triggerReindex}>
            <RefreshCw size={15} /> Đồng bộ chỉ mục QBH
          </Button>
        }
      />

      {d && (
        <div className="ad-stats">
          <Stat
            label={d.active_corpus === 'catalog' ? 'Chỉ mục DB MongoDB' : 'Chỉ mục MP3 Demo'}
            value={`${d.indexed_tracks} / ${d.total_tracks}`}
            icon={Mic}
            detail={`DB ${d.catalog_indexed ?? 0}/${d.catalog_total ?? 0} · Demo ${d.demo_indexed ?? 0}/${d.demo_total ?? 0}`}
          />
          <Stat
            label="Model toàn hệ thống"
            value={d.active_model_name?.split('·')[0]?.trim() || d.active_model}
            icon={Cpu}
            detail={`${d.default_search_mode} · ${d.active_model}`}
          />
          <Stat label="Top-1 / Top-5 Accuracy" value={`${d.metrics.top1_accuracy}% / ${d.metrics.top5_accuracy}%`} />
          <Stat
            label="Độ trễ & Trạng thái Engine"
            value={`${d.metrics.avg_latency_ms} ms`}
            detail={
              m?.engine_indexing?.active
                ? `Đang nạp ${m.engine_indexing.done}/${m.engine_indexing.total}`
                : (m?.engine_online ? 'Python QBH Online' : 'Catalog Fallback Ready')
            }
          />
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="ad-hum-tabs" role="tablist" aria-label="Phân hệ vận hành Hum Search">
        <button type="button" role="tab" aria-selected={tab === 'lab'} className={tab === 'lab' ? 'is-active' : ''} onClick={() => setTab('lab')}>
          <Mic size={15} /> Test Humming (Demo)
        </button>
        <button type="button" role="tab" aria-selected={tab === 'indexing'} className={tab === 'indexing' ? 'is-active' : ''} onClick={() => setTab('indexing')}>
          <Layers size={15} /> Nạp &amp; Tích chọn bài hát
        </button>
        <button type="button" role="tab" aria-selected={tab === 'models'} className={tab === 'models' ? 'is-active' : ''} onClick={() => setTab('models')}>
          <Cpu size={15} /> Model AI hệ thống ({m?.models?.length || 0})
        </button>
        <button type="button" role="tab" aria-selected={tab === 'monitoring'} className={tab === 'monitoring' ? 'is-active' : ''} onClick={() => setTab('monitoring')}>
          <CheckCircle2 size={15} /> Giám sát &amp; Lỗi
        </button>
      </div>

      {tab === 'lab' && (
        <HumDemoLab
          modelsData={m}
          statsData={d}
          onReloadAll={reloadAll}
          onGoIndexing={(src) => { setIndexingSourceHint(src); setTab('indexing'); }}
        />
      )}
      {tab === 'indexing' && (
        <HumBatchIndexing
          statsData={d}
          preferredSource={indexingSourceHint}
          onReloadStats={reloadAll}
        />
      )}
      {tab === 'models' && <HumModelsManager modelsData={m} onReload={reloadAll} />}
      {tab === 'monitoring' && (
        <Panel title="Truy vấn thất bại & Phản hồi sai gần đây" subtitle="Bao gồm truy vấn từ Người nghe và Phòng Lab Admin.">
          <Table
            rows={d?.failed_queries || []}
            empty="Chưa có truy vấn thất bại nào."
            columns={[
              { key: 'track_title', label: 'Bài gợi ý', width: '28%' },
              { key: 'source', label: 'Nguồn', width: '12%', render: r => r.is_admin_test ? 'Admin Lab' : 'Người nghe' },
              { key: 'mode', label: 'Chế độ', width: '14%' },
              { key: 'model_version', label: 'Model', width: '18%', render: r => <small>{r.model_version || '—'}</small> },
              { key: 'confidence', label: 'Độ khớp', width: '10%', render: r => <code>{r.confidence}%</code> },
              { key: 'created_at', label: 'Thời gian', width: '18%', align: 'right', render: r => formatDate(r.created_at) },
            ]}
          />
        </Panel>
      )}
    </>
  );
}
