import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  SquarePlay, Link2, Download, Trash2, RefreshCw, CheckCircle2, AlertTriangle,
  Loader2, Layers, Database, ArrowRight, X, Music2
} from 'lucide-react';
import {
  PageHead, Panel, Stat, Button, Field, Confirm, Loading, ErrorBox, useNotice, formatDate, api
} from './AdminCommon';

const STATUS_LABELS = {
  metadata: 'Đang đọc thông tin video',
  downloading: 'Đang tải âm thanh',
  converting: 'Đang chuyển sang MP3',
  ready: 'MP3 sẵn sàng',
  failed: 'Chuyển đổi thất bại',
  cancelled: 'Đã hủy',
};

const isActiveStatus = (s) => ['metadata', 'downloading', 'converting'].includes(s);

function formatSec(sec) {
  const n = Math.max(0, Math.floor(Number(sec) || 0));
  return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
}

function validYoutubeUrl(raw) {
  try {
    const u = new URL(raw.trim());
    const host = u.hostname.toLowerCase();
    if (u.protocol !== 'https:' || u.port || u.username || u.password) return false;
    if (!['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'].includes(host)) return false;
    const id = host === 'youtu.be'
      ? u.pathname.slice(1)
      : u.pathname === '/watch'
        ? u.searchParams.get('v')
        : /^\/(shorts|live|embed)\//.test(u.pathname)
          ? u.pathname.split('/')[2]
          : '';
    return /^[\w-]{11}$/.test(id || '');
  } catch {
    return false;
  }
}

export function YoutubeConverterPage() {
  const notice = useNotice();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const [url, setUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  const [embedTarget, setEmbedTarget] = useState(null);
  const [embedCorpus, setEmbedCorpus] = useState('catalog');
  const [embedTitle, setEmbedTitle] = useState('');
  const [embedArtist, setEmbedArtist] = useState('');
  const [embedGenre, setEmbedGenre] = useState('V-Pop');
  const [embedBusy, setEmbedBusy] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const pollingRef = useRef(false);

  const fetchStatus = useCallback(async ({ silent = false } = {}) => {
    if (pollingRef.current) return;
    pollingRef.current = true;
    if (!silent) setLoading(true);
    try {
      const res = await api('/admin/youtube/status');
      setData(res);
      setLoadError(null);
    } catch (err) {
      if (!silent) setLoadError(err);
    } finally {
      pollingRef.current = false;
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchStatus();
  }, [fetchStatus]);

  const hasActive = Boolean(data?.active_count > 0);
  useEffect(() => {
    if (!hasActive) return undefined;
    const id = setInterval(() => {
      void fetchStatus({ silent: true });
    }, 1500);
    return () => clearInterval(id);
  }, [hasActive, fetchStatus]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    const clean = url.trim();
    if (!validYoutubeUrl(clean)) {
      setFormError('Vui lòng dán liên kết HTTPS của một video YouTube (không hỗ trợ playlist hoặc livestream).');
      return;
    }
    setSubmitting(true);
    try {
      await api('/admin/youtube/jobs', { method: 'POST', body: { url: clean } });
      setUrl('');
      notice('Đã tạo tác vụ chuyển đổi YouTube → MP3.');
      await fetchStatus({ silent: true });
    } catch (err) {
      setFormError(err?.message || 'Không thể bắt đầu chuyển đổi.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelJob = async (job) => {
    try {
      await api(`/admin/youtube/jobs/${job.id}`, { method: 'DELETE' });
      notice('Đã hủy tác vụ chuyển đổi.');
      await fetchStatus({ silent: true });
    } catch (err) {
      notice(err?.message || 'Không hủy được tác vụ.', 'error');
    }
  };

  const openEmbedModal = (job) => {
    setEmbedTarget(job);
    setEmbedCorpus('catalog');
    setEmbedTitle(job.title || '');
    setEmbedArtist(job.artist || '');
    setEmbedGenre('V-Pop');
  };

  const confirmSendToEmbedding = async () => {
    if (!embedTarget || embedBusy) return;
    setEmbedBusy(true);
    try {
      const res = await api(`/admin/youtube/jobs/${embedTarget.id}/send-to-embedding`, {
        method: 'POST',
        body: {
          target_corpus: embedCorpus,
          title: embedTitle.trim(),
          artist: embedArtist.trim(),
          genre: embedGenre,
        },
      });
      notice(
        `Đã đẩy "${embedTitle.trim() || embedTarget.title}" sang ${embedCorpus === 'catalog' ? 'Catalog DB MongoDB' : 'Thư viện Demo'} · ${res.engine_synced ? 'đã lập chỉ mục.' : 'engine chưa xác nhận embedding.'}`
      );
      setEmbedTarget(null);
      await fetchStatus({ silent: true });
    } catch (err) {
      notice(err?.message || 'Không thể đẩy bài sang embedding.', 'error');
    } finally {
      setEmbedBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget || deleteBusy) return;
    setDeleteBusy(true);
    try {
      await api(`/admin/youtube/jobs/${deleteTarget.id}`, { method: 'DELETE' });
      notice('Đã xóa tệp MP3 khỏi danh sách chuyển đổi.');
      setDeleteTarget(null);
      await fetchStatus({ silent: true });
    } catch (err) {
      notice(err?.message || 'Không xóa được tệp.', 'error');
    } finally {
      setDeleteBusy(false);
    }
  };

  const health = data?.health;
  const jobs = data?.jobs || [];

  return (
    <>
      <PageHead
        title="YouTube → MP3"
        description="Chuyển liên kết video YouTube thành tệp MP3 192 kbps để nghe thử, tải về hoặc đẩy thẳng sang embedding Hum Search."
        actions={
          <div className="ad-actions">
            <Link to="/admin/hum" className="ad-button">
              <Layers size={15} /> Sang Hum Search
            </Link>
            <Button onClick={() => fetchStatus()} disabled={loading}>
              <RefreshCw size={15} /> Làm mới
            </Button>
          </div>
        }
      />

      {data && (
        <div className="ad-stats">
          <Stat
            label="Trạng thái công cụ"
            value={health?.ready ? 'Sẵn sàng' : 'Chưa sẵn sàng'}
            icon={SquarePlay}
            detail={health?.ready ? `yt-dlp ${health.version} · FFmpeg OK` : health?.message || 'Kiểm tra yt-dlp / FFmpeg'}
          />
          <Stat label="Tệp MP3 đã chuyển" value={`${data.ready_count} / ${health?.max_files || 50}`} icon={Music2} />
          <Stat label="Đang xử lý" value={data.active_count} detail={`Tối đa ${health?.max_concurrent || 2} tác vụ song song`} />
          <Stat label="Chất lượng đầu ra" value="MP3 192 kbps" detail="Giới hạn tối đa 30 phút / video" />
        </div>
      )}

      <Panel
        title="Chuyển liên kết YouTube mới"
        subtitle="Hỗ trợ youtube.com, youtu.be, music.youtube.com và YouTube Shorts (1 video mỗi lần)."
      >
        <form className="ad-form-body" onSubmit={handleSubmit}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
            <div className="ad-hum-result-search-input" style={{ flex: '1 1 360px', height: 42 }}>
              <Link2 size={16} />
              <input
                type="url"
                value={url}
                onChange={e => { setUrl(e.target.value); if (formError) setFormError(''); }}
                placeholder="https://www.youtube.com/watch?v=…"
                disabled={submitting || !health?.ready}
                aria-label="Liên kết YouTube"
                maxLength={2048}
                autoComplete="off"
              />
              {url && (
                <button type="button" className="ad-hum-search-clear" onClick={() => setUrl('')} aria-label="Xóa đường dẫn">
                  <X size={14} />
                </button>
              )}
            </div>
            <Button type="submit" variant="primary" disabled={submitting || !health?.ready}>
              {submitting ? <Loader2 size={15} className="ad-hum-spin" /> : <SquarePlay size={15} />}
              {submitting ? 'Đang tạo tác vụ…' : 'Chuyển sang MP3'}
            </Button>
          </div>

          {!health?.ready && data && (
            <div className="ad-hum-status is-error" role="alert">
              <AlertTriangle size={15} style={{ display: 'inline', marginRight: 6, verticalAlign: 'text-bottom' }} />
              {health?.message || 'Chưa tìm thấy yt-dlp hoặc FFmpeg trên máy chủ.'}
            </div>
          )}

          {formError && (
            <div className="ad-hum-status is-error" role="alert">
              <AlertTriangle size={15} style={{ display: 'inline', marginRight: 6, verticalAlign: 'text-bottom' }} />
              {formError}
            </div>
          )}

          <small style={{ opacity: 0.72 }}>
            Lưu ý bản quyền: Chỉ chuyển đổi nội dung bạn có quyền sử dụng hoặc phục vụ nghiên cứu / kiểm thử nội bộ.
          </small>
        </form>
      </Panel>

      <Panel
        title={`Danh sách tác vụ & MP3 (${jobs.length})`}
        subtitle="Nghe thử trực tiếp, tải file MP3 về máy hoặc đẩy thẳng sang kho embedding Hum Search."
      >
        {loading && !data ? (
          <Loading />
        ) : loadError ? (
          <ErrorBox error={loadError} retry={() => fetchStatus()} />
        ) : jobs.length === 0 ? (
          <div className="ad-hum-empty-results" style={{ minHeight: 180 }}>
            <SquarePlay size={28} />
            <h3>Chưa có tệp chuyển đổi nào</h3>
            <p>Dán một liên kết YouTube ở phía trên rồi nhấn <strong>Chuyển sang MP3</strong> để bắt đầu.</p>
          </div>
        ) : (
          <div className="ad-form-body ad-hum-match-list">
            {jobs.map(job => {
              const active = isActiveStatus(job.status);
              const ready = job.status === 'ready';
              const failed = job.status === 'failed' || job.status === 'cancelled';
              return (
                <article key={job.id} className="ad-hum-match-card" style={{ alignItems: 'flex-start' }}>
                  <img
                    src={job.cover_url || '/images/catalog-placeholder.svg'}
                    alt=""
                    style={{ width: 56, height: 56, borderRadius: 6, objectFit: 'cover', flexShrink: 0 }}
                  />
                  <div className="ad-hum-match-main" style={{ gap: 8 }}>
                    <div className="ad-hum-match-title-row">
                      <strong>{job.title || job.url}</strong>
                      <span className={`ad-badge ${ready ? 'published' : failed ? 'banned' : 'unreleased'}`}>
                        {STATUS_LABELS[job.status] || job.status}
                      </span>
                    </div>
                    <small>
                      {job.artist || 'YouTube'}
                      {job.duration > 0 ? ` · ${formatSec(job.duration)}` : ''}
                      {job.created_at ? ` · ${formatDate(job.created_at)}` : ''}
                    </small>

                    {active && (
                      <div style={{ display: 'grid', gap: 6 }}>
                        <div className="ad-hum-progress-track">
                          <div
                            className="ad-hum-progress-fill is-animated"
                            style={{ width: `${Math.max(4, job.progress || 0)}%` }}
                          />
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
                          <span><code>{job.progress || 0}%</code> · {STATUS_LABELS[job.status]}</span>
                          <Button onClick={() => handleCancelJob(job)}>
                            <X size={13} /> Hủy
                          </Button>
                        </div>
                      </div>
                    )}

                    {failed && (
                      <div className="ad-hum-status is-error" role="alert" style={{ padding: '7px 10px', fontSize: 12 }}>
                        <AlertTriangle size={13} style={{ display: 'inline', marginRight: 5, verticalAlign: 'text-bottom' }} />
                        {job.error || 'Chuyển đổi không thành công.'}
                      </div>
                    )}

                    {ready && job.audio_url && (
                      <audio controls preload="metadata" src={job.audio_url} className="ad-hum-excerpt-audio" />
                    )}

                    <div className="ad-actions" style={{ marginTop: 2 }}>
                      {ready && (
                        <>
                          <a className="ad-button" href={job.download_url} download>
                            <Download size={14} /> Tải MP3
                          </a>
                          <Button variant="primary" onClick={() => openEmbedModal(job)}>
                            <Layers size={14} /> {job.embedded_track_id ? 'Đẩy lại vào Embedding' : 'Đẩy vào Embedding'}
                          </Button>
                          {job.embedded_track_id && (
                            <Link className="ad-text-link" to="/admin/hum">
                              <CheckCircle2 size={14} /> Đã gửi ({job.embedded_corpus === 'demo_library' ? 'Demo' : 'Catalog'}) <ArrowRight size={13} />
                            </Link>
                          )}
                        </>
                      )}
                      {!active && (
                        <Button className="ad-hum-remove-btn" onClick={() => setDeleteTarget(job)}>
                          <Trash2 size={14} /> Xóa
                        </Button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </Panel>

      {/* Modal đẩy MP3 sang Embedding */}
      <Confirm
        open={Boolean(embedTarget)}
        title="Đẩy MP3 vào chỉ mục Hum Embedding"
        onClose={() => { if (!embedBusy) setEmbedTarget(null); }}
        onConfirm={confirmSendToEmbedding}
        busy={embedBusy}
        label="Thêm & Bắt đầu Embedding"
      >
        <div className="ad-hum-modal-form">
          <div className="ad-hum-source-tabs" style={{ margin: 0 }}>
            <button
              type="button"
              className={embedCorpus === 'catalog' ? 'is-active' : ''}
              disabled={embedBusy}
              onClick={() => setEmbedCorpus('catalog')}
            >
              <Database size={14} /> Catalog DB MongoDB
            </button>
            <button
              type="button"
              className={embedCorpus === 'demo_library' ? 'is-active' : ''}
              disabled={embedBusy}
              onClick={() => setEmbedCorpus('demo_library')}
            >
              <Layers size={14} /> Thư viện MP3 Demo
            </button>
          </div>
          <Field label="Tên bài hát">
            <input value={embedTitle} disabled={embedBusy} onChange={e => setEmbedTitle(e.target.value)} />
          </Field>
          <Field label="Nghệ sĩ">
            <input value={embedArtist} disabled={embedBusy} onChange={e => setEmbedArtist(e.target.value)} />
          </Field>
          <Field label="Thể loại">
            <select value={embedGenre} disabled={embedBusy} onChange={e => setEmbedGenre(e.target.value)}>
              <option value="V-Pop">V-Pop</option>
              <option value="Indie Việt">Indie Việt</option>
              <option value="Ballad">Ballad</option>
              <option value="Rap / Hip-Hop">Rap / Hip-Hop</option>
              <option value="R&B">R&amp;B</option>
              <option value="Acoustic">Acoustic</option>
              <option value="Quốc tế">Quốc tế</option>
              <option value="Khác">Khác</option>
            </select>
          </Field>
        </div>
      </Confirm>

      {/* Confirm delete */}
      <Confirm
        open={Boolean(deleteTarget)}
        title="Xác nhận xóa tệp MP3?"
        onClose={() => { if (!deleteBusy) setDeleteTarget(null); }}
        onConfirm={confirmDelete}
        busy={deleteBusy}
        danger
        label="Xóa tệp MP3"
      >
        <p style={{ margin: 0 }}>
          Bạn có chắc muốn xóa tệp <strong>{deleteTarget?.title || deleteTarget?.url}</strong> khỏi danh sách chuyển đổi YouTube → MP3 không?
        </p>
      </Confirm>
    </>
  );
}
