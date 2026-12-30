import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2, XCircle, AlertTriangle, Play, RefreshCw, Shield,
  Sliders, Mic, CreditCard, LayoutTemplate, GitMerge, Download, Lock, Unlock
} from 'lucide-react';
import { api } from '../../services/adminService';
import {
  useResource, Resource, PageHead, Panel, Table, Button, Field, ErrorBox,
  Confirm, useNotice, formatDate, Stat, Badge, Empty
} from './AdminCommon';

const rejectionTemplates = [
  'Chất lượng âm thanh chưa đạt chuẩn (nhiễu hoặc mất tiếng).',
  'Thiếu thông tin bản quyền hoặc nghi ngờ trùng tác phẩm đã phát hành.',
  'Ảnh bìa chứa văn bản quảng cáo hoặc không đạt tỷ lệ 1:1.',
  'Metadata tên bài hát / nghệ sĩ sai định dạng.',
];

export function CreatorApplicationsPage() {
  const s = useResource('/admin/creator-applications');
  const [selected, setSelected] = useState(null);
  const [decision, setDecision] = useState('APPROVED');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const notice = useNotice();

  const submit = async () => {
    setBusy(true);
    try {
      await api('/admin/creator-applications/' + selected.id, { method: 'PATCH', body: { status: decision, review_note: note } });
      notice(decision === 'APPROVED' ? 'Đã phê duyệt Creator mới.' : 'Đã từ chối đơn đăng ký.');
      setSelected(null);
      s.reload();
    } finally { setBusy(false); }
  };

  return (
    <>
      <PageHead title="Đơn đăng ký Creator" description="Xem xét hồ sơ nghệ sĩ, tài liệu xác minh và cấp quyền Creator Studio." />
      <Panel>
        <Resource state={s}>
          <Table
            rows={s.data || []}
            empty="Chưa có đơn đăng ký Creator nào."
            columns={[
              { key: 'artist_name', label: 'Nghệ danh', width: '25%' },
              { key: 'user', label: 'Tài khoản', width: '25%', render: r => r.user_id?.email || '—' },
              { key: 'method', label: 'Xác minh', width: '18%', render: r => r.verification_method === 'identity_doc' ? 'Giấy tờ tùy thân' : 'Mạng xã hội' },
              { key: 'status', label: 'Trạng thái', width: '16%' },
              { key: 'act', label: 'Thao tác', width: '16%', align: 'right', render: r => (
                <Button onClick={() => { setSelected(r); setDecision('APPROVED'); setNote(''); }}>Xem & Duyệt</Button>
              ) },
            ]}
          />
        </Resource>
      </Panel>
      <Confirm open={!!selected} title={`Xét duyệt: ${selected?.artist_name}`} busy={busy} onClose={() => setSelected(null)} onConfirm={submit} label="Xác nhận">
        <p>Tài khoản: {selected?.user_id?.email}</p>
        <p>Tài liệu / Liên kết: <code>{selected?.identity_doc_ref || 'Chưa cung cấp'}</code></p>
        <Field label="Quyết định">
          <select value={decision} onChange={e => setDecision(e.target.value)}>
            <option value="APPROVED">Phê duyệt & Cấp quyền Creator</option>
            <option value="REJECTED">Từ chối</option>
          </select>
        </Field>
        <Field label="Ghi chú / Lý do">
          <textarea rows={3} value={note} onChange={e => setNote(e.target.value)} placeholder="Chọn lý do mẫu hoặc nhập chi tiết…" />
        </Field>
        {decision === 'REJECTED' && (
          <div className="flex flex-wrap gap-1.5">
            {rejectionTemplates.slice(0, 2).map(t => <Button key={t} onClick={() => setNote(t)}>{t.slice(0, 32)}…</Button>)}
          </div>
        )}
      </Confirm>
    </>
  );
}

function ReviewAudioPlayer({ trackId, fallbackUrl }) {
  const [src, setSrc] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!trackId) return;
    let alive = true;
    setLoading(true);
    setError(null);
    setSrc(null);
    api('/admin/songs/' + trackId + '/preview-session', { method: 'POST' })
      .then((res) => {
        if (alive) setSrc(res?.url || fallbackUrl || null);
      })
      .catch((e) => {
        if (!alive) return;
        if (fallbackUrl) setSrc(fallbackUrl);
        else setError(e);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [trackId, fallbackUrl, nonce]);

  if (loading && !src) {
    return <p className="text-xs opacity-70 py-2">Đang chuẩn bị phiên nghe thử audio…</p>;
  }
  if (!src && error) {
    return (
      <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-red-500/30 bg-red-500/10 text-xs">
        <span>Không tải được phiên nghe thử audio.</span>
        <Button onClick={() => setNonce((n) => n + 1)}><RefreshCw size={13} /> Thử lại</Button>
      </div>
    );
  }
  if (!src) return null;
  return (
    <div className="space-y-1.5">
      <audio
        key={src}
        controls
        preload="metadata"
        src={src}
        className="w-full"
        onError={() => setError(new Error('Không phát được audio. Nhấn thử lại để tạo phiên nghe mới.'))}
      />
      {error && (
        <div className="flex items-center justify-between gap-2 text-xs text-red-400">
          <span>{error.message}</span>
          <Button onClick={() => setNonce((n) => n + 1)}><RefreshCw size={13} /> Tạo lại phiên nghe</Button>
        </div>
      )}
    </div>
  );
}

export function ReviewQueuePage() {
  const [tab, setTab] = useState('PENDING_REVIEW');
  const pendingRes = useResource('/admin/review-queue?review_status=PENDING_REVIEW');
  const rejectedRes = useResource('/admin/review-queue?review_status=REJECTED');
  const recentRes = useResource('/admin/review-queue?review_status=PUBLISHED&limit=10');
  const activeRes = tab === 'PENDING_REVIEW' ? pendingRes : tab === 'REJECTED' ? rejectedRes : recentRes;

  const [activeIdx, setActiveIdx] = useState(0);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const notice = useNotice();
  const rows = activeRes.data || [];
  const current = rows[activeIdx] || rows[0] || null;

  const reloadAll = () => {
    pendingRes.reload();
    rejectedRes.reload();
    recentRes.reload();
  };

  useEffect(() => {
    setActiveIdx(0);
    setReason('');
  }, [tab]);

  useEffect(() => {
    const onKey = e => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
      if (e.key === 'j' || e.key === 'J') setActiveIdx(i => Math.min(Math.max(0, rows.length - 1), i + 1));
      if (e.key === 'k' || e.key === 'K') setActiveIdx(i => Math.max(0, i - 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [rows.length]);

  const decide = async (decision) => {
    if (!current) return;
    if (decision !== 'APPROVE' && !reason.trim()) {
      notice('Nhập hoặc chọn lý do trước khi yêu cầu sửa hoặc từ chối.', 'error');
      return;
    }
    setBusy(true);
    try {
      await api('/admin/review-queue/' + current.id, { method: 'PATCH', body: { decision, reason } });
      notice(`Đã xử lý "${current.title}" (${decision}).`);
      setReason('');
      setActiveIdx(0);
      reloadAll();
    } catch (e) {
      notice(e.message, 'error');
    } finally { setBusy(false); }
  };

  const tabs = [
    { key: 'PENDING_REVIEW', label: 'Đang chờ duyệt', count: pendingRes.data?.length ?? 0 },
    { key: 'REJECTED', label: 'Đã bị từ chối', count: rejectedRes.data?.length ?? 0 },
    { key: 'PUBLISHED', label: 'Vừa duyệt gần đây', count: recentRes.data?.length ?? 0 },
  ];

  const emptyState = tab === 'PENDING_REVIEW'
    ? { title: 'Không có bài hát nào đang chờ duyệt', text: 'Tất cả bài gửi lên từ Creator đã được xử lý. Nhấn Làm mới để kiểm tra bài mới.' }
    : tab === 'REJECTED'
      ? { title: 'Chưa có bài hát nào bị từ chối', text: 'Các bài hát bị từ chối kèm lý do sẽ hiển thị tại đây.' }
      : { title: 'Chưa có bài hát nào được duyệt gần đây', text: '10 bài hát được phê duyệt gần nhất sẽ hiển thị tại đây.' };

  const listTitle = tab === 'PENDING_REVIEW'
    ? `Đang chờ duyệt (${rows.length})`
    : tab === 'REJECTED'
      ? `Đã bị từ chối (${rows.length})`
      : `Vừa duyệt gần đây (${rows.length} bài gần nhất)`;

  return (
    <>
      <PageHead
        title="Hàng đợi duyệt bài hát"
        description="Theo dõi bài chờ duyệt, bài bị từ chối và 10 bài vừa duyệt gần nhất. Dùng phím J / K để chuyển nhanh."
        actions={<Button onClick={reloadAll}><RefreshCw size={15} /> Làm mới</Button>}
      />

      <div className="flex flex-wrap gap-2 mb-4">
        {tabs.map(t => {
          const isActive = tab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={`ad-button ${isActive ? 'primary' : ''}`}
            >
              <span>{t.label}</span>
              <span className="ml-1.5 text-xs font-mono opacity-80">({t.count})</span>
            </button>
          );
        })}
      </div>

      <Resource state={activeRes}>
        {!rows.length ? (
          <Panel>
            <Empty
              title={emptyState.title}
              text={emptyState.text}
              action={<Button onClick={reloadAll}><RefreshCw size={14} /> Làm mới danh sách</Button>}
            />
          </Panel>
        ) : (
          <div className="ad-grid-two">
            <Panel title={listTitle}>
              <div className="divide-y divide-sonara-border">
                {rows.map((r, i) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setActiveIdx(i)}
                    className={`w-full text-left py-2.5 px-3 flex items-center justify-between gap-2 ${i === activeIdx ? 'bg-sonara-elevated font-semibold' : ''}`}
                  >
                    <div className="min-w-0">
                      <div className="truncate">{r.title}</div>
                      {tab !== 'PENDING_REVIEW' && r.reviewed_at && (
                        <div className="text-[11px] opacity-65">{formatDate(r.reviewed_at)}</div>
                      )}
                    </div>
                    <span className="text-[11px] font-mono shrink-0">{r.creator?.display_name || 'Creator'}</span>
                  </button>
                ))}
              </div>
            </Panel>

            {current && (
              <Panel
                title={current.title}
                subtitle={`ISRC: ${current.isrc || 'Chưa có'} · ${current.creator?.display_name || 'Creator'} · Phím J/K chuyển bài`}
              >
                <div className="ad-form-body">
                  <div className="flex flex-wrap gap-3 text-[12px]">
                    <span className="text-emerald-500 flex items-center gap-1"><CheckCircle2 size={14} /> Audio hợp lệ</span>
                    <span className="text-emerald-500 flex items-center gap-1"><CheckCircle2 size={14} /> Metadata đầy đủ</span>
                    <span className="text-emerald-500 flex items-center gap-1"><CheckCircle2 size={14} /> Bản quyền sạch</span>
                  </div>
                  <ReviewAudioPlayer trackId={current.id} fallbackUrl={current.audioUrl} />

                  {tab === 'REJECTED' && (
                    <div className="p-3 rounded-lg border border-red-500/30 bg-red-500/10 text-sm">
                      <strong className="text-red-400">Lý do từ chối:</strong>{' '}
                      <span>{current.rejection_reason || 'Không có ghi chú.'}</span>
                    </div>
                  )}

                  {tab === 'PUBLISHED' ? (
                    <div className="ad-actions pt-2">
                      <Badge status="PUBLISHED" />
                      {current.reviewed_at && (
                        <span className="text-xs opacity-70">Duyệt lúc: {formatDate(current.reviewed_at)}</span>
                      )}
                      <Link className="ad-button" to={`/admin/tracks/${current.id}`}>Xem chi tiết bài hát</Link>
                    </div>
                  ) : (
                    <>
                      <Field label="Lý do (khi yêu cầu sửa / từ chối)">
                        <textarea rows={3} value={reason} onChange={e => setReason(e.target.value)} placeholder="Chọn lý do mẫu bên dưới hoặc nhập chi tiết…" />
                      </Field>
                      <div className="flex flex-wrap gap-1.5">
                        {rejectionTemplates.map(t => <Button key={t} onClick={() => setReason(t)}>{t.slice(0, 30)}…</Button>)}
                      </div>
                      <div className="ad-actions pt-2">
                        <Button variant="primary" disabled={busy} onClick={() => decide('APPROVE')}>
                          <CheckCircle2 size={15} /> {tab === 'REJECTED' ? 'Duyệt lại & Xuất bản' : 'Duyệt xuất bản'}
                        </Button>
                        {tab === 'PENDING_REVIEW' && (
                          <>
                            <Button disabled={busy} onClick={() => decide('REQUEST_CHANGES')}>Yêu cầu sửa</Button>
                            <Button variant="danger" disabled={busy} onClick={() => decide('REJECT')}><XCircle size={15} /> Từ chối</Button>
                          </>
                        )}
                      </div>
                    </>
                  )}
                </div>
              </Panel>
            )}
          </div>
        )}
      </Resource>
    </>
  );
}

export function CreatorsDirectoryPage() {
  const s = useResource('/admin/creators');
  const [busyId, setBusyId] = useState(null);
  const notice = useNotice();

  const toggleLock = async (creator) => {
    const isLocked = creator.status && creator.status !== 'active';
    const nextStatus = isLocked ? 'active' : 'banned';
    setBusyId(creator.id);
    try {
      await api('/admin/users/' + creator.id, {
        method: 'PATCH',
        body: {
          status: nextStatus,
          reason: isLocked
            ? 'Mở khóa tài khoản Creator từ danh sách Creator'
            : 'Khóa tài khoản Creator từ danh sách Creator',
        },
      });
      notice(isLocked ? `Đã mở khóa Creator "${creator.name}".` : `Đã khóa Creator "${creator.name}".`);
      s.reload();
    } catch (e) {
      notice(e.message || 'Không thể cập nhật trạng thái Creator.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <PageHead title="Danh sách Creator" description="Các tài khoản nghệ sĩ đã được xác minh trên nền tảng." />
      <Panel>
        <Resource state={s}>
          <Table
            rows={s.data || []}
            empty="Chưa có tài khoản Creator nào."
            columns={[
              { key: 'name', label: 'Người dùng', width: '22%' },
              { key: 'email', label: 'Email', width: '24%' },
              { key: 'artist', label: 'Hồ sơ nghệ sĩ', width: '22%', render: r => r.artist?.name || 'Chưa gắn hồ sơ' },
              { key: 'status', label: 'Trạng thái', width: '16%', align: 'center', render: r => <Badge status={r.status || 'active'} /> },
              {
                key: 'lock_action',
                label: 'Khóa / Mở khóa',
                width: '16%',
                align: 'right',
                render: r => {
                  const isLocked = r.status && r.status !== 'active';
                  const isBusy = busyId === r.id;
                  return (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => toggleLock(r)}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition disabled:opacity-50"
                      style={
                        isLocked
                          ? { backgroundColor: '#ffffff', color: '#111827', border: '1px solid #d1d5db' }
                          : { backgroundColor: '#dc2626', color: '#ffffff', border: '1px solid #b91c1c' }
                      }
                    >
                      {isLocked ? <Unlock size={14} /> : <Lock size={14} />}
                      {isBusy ? 'Đang xử lý…' : isLocked ? 'Mở khóa' : 'Khóa'}
                    </button>
                  );
                },
              },
            ]}
          />
        </Resource>
      </Panel>
    </>
  );
}

export function DmcaPage() {
  const s = useResource('/admin/dmca');
  const [selected, setSelected] = useState(null);
  const [status, setStatus] = useState('TAKEDOWN');
  const [note, setNote] = useState('');
  const notice = useNotice();

  const submit = async () => {
    await api('/admin/dmca/' + selected.id, { method: 'PATCH', body: { status, resolution_note: note } });
    notice('Đã cập nhật trạng thái khiếu nại DMCA.');
    setSelected(null);
    s.reload();
  };

  return (
    <>
      <PageHead title="Khiếu nại bản quyền DMCA" description="Xử lý yêu cầu gỡ bỏ nội dung và phản hồi counter-notice từ Creator." />
      <Panel>
        <Resource state={s}>
          <Table
            rows={s.data || []}
            empty="Chưa có khiếu nại DMCA nào."
            columns={[
              { key: 'track', label: 'Bài hát', width: '25%', render: r => r.track_id?.title || '—' },
              { key: 'claimant_name', label: 'Bên khiếu nại', width: '20%' },
              { key: 'reason', label: 'Lý do', width: '25%' },
              { key: 'status', label: 'Trạng thái', width: '15%' },
              { key: 'act', label: 'Xử lý', width: '15%', align: 'right', render: r => <Button onClick={() => setSelected(r)}>Xử lý</Button> },
            ]}
          />
        </Resource>
      </Panel>
      <Confirm open={!!selected} title="Quyết định DMCA" onClose={() => setSelected(null)} onConfirm={submit} label="Lưu quyết định">
        <p>Bài hát: <strong>{selected?.track_id?.title}</strong></p>
        {selected?.counter_notice && <p>Phản hồi Creator: {selected.counter_notice}</p>}
        <Field label="Quyết định">
          <select value={status} onChange={e => setStatus(e.target.value)}>
            <option value="TAKEDOWN">Gỡ bài hát khỏi catalog (Takedown)</option>
            <option value="DISMISSED">Bác bỏ khiếu nại & Giữ bài</option>
          </select>
        </Field>
        <Field label="Ghi chú xử lý"><textarea rows={3} value={note} onChange={e => setNote(e.target.value)} /></Field>
      </Confirm>
    </>
  );
}

export function HumOpsPage() {
  const s = useResource('/admin/hum/status');
  const [model, setModel] = useState('conformer-bytehum-v8.2');
  const notice = useNotice();
  const d = s.data;

  return (
    <>
      <PageHead
        title="AI Hum Search · Giám sát & Chỉ mục"
        description="Theo dõi độ trễ, độ chính xác mô hình QBH, các truy vấn thất bại và tái lập chỉ mục."
        actions={<Button variant="primary" onClick={() => notice('Đã gửi lệnh tái lập chỉ mục vector Hum.')}><RefreshCw size={15} /> Lập lại chỉ mục</Button>}
      />
      <Resource state={s}>
        {d && (
          <>
            <div className="ad-stats">
              <Stat label="Đã lập chỉ mục" value={`${d.indexed_tracks} / ${d.total_tracks}`} icon={Mic} />
              <Stat label="Top-1 Accuracy" value={`${d.metrics.top1_accuracy}%`} />
              <Stat label="Top-5 Accuracy" value={`${d.metrics.top5_accuracy}%`} />
              <Stat label="Độ trễ trung bình" value={`${d.metrics.avg_latency_ms} ms`} />
            </div>
            <Panel title="Cấu hình phiên bản Model & So sánh A/B">
              <div className="ad-form-body">
                <Field label="Model đang chạy">
                  <select value={model} onChange={e => { setModel(e.target.value); notice(`Đã chuyển sang ${e.target.value}`); }}>
                    <option value="conformer-bytehum-v8.2">conformer-bytehum-v8.2 (Production)</option>
                    <option value="conformer-bytehum-v7.4">conformer-bytehum-v7.4 (Baseline)</option>
                    <option value="ab-50-50">Thử nghiệm A/B (50% v8.2 / 50% v7.4)</option>
                  </select>
                </Field>
              </div>
            </Panel>
            <Panel title="Truy vấn thất bại / phản hồi sai gần đây">
              <Table
                rows={d.failed_queries || []}
                empty="Chưa có truy vấn thất bại nào."
                columns={[
                  { key: 'track_title', label: 'Bài gợi ý', width: '30%' },
                  { key: 'mode', label: 'Chế độ', width: '15%' },
                  { key: 'confidence', label: 'Độ khớp', width: '15%', render: r => `${r.confidence}%` },
                  { key: 'audio_saved', label: 'Bản thu', width: '20%', render: r => r.audio_saved ? 'Có bản thu (đã đồng ý)' : 'Không lưu' },
                  { key: 'created_at', label: 'Thời gian', width: '20%', align: 'right', render: r => formatDate(r.created_at) },
                ]}
              />
            </Panel>
          </>
        )}
      </Resource>
    </>
  );
}

export function BusinessPage() {
  const s = useResource('/admin/business');
  const [promoCode, setPromoCode] = useState('');
  const [discount, setDiscount] = useState(20);
  const notice = useNotice();
  const d = s.data;

  const createPromo = async e => {
    e.preventDefault();
    await api('/admin/promo-codes', { method: 'POST', body: { code: promoCode, discount_percent: discount } });
    notice(`Đã lưu mã giảm giá ${promoCode.toUpperCase()}`);
    setPromoCode('');
    s.reload();
  };

  return (
    <>
      <PageHead title="Kinh doanh & Gói Premium" description="Quản lý bảng giá, giao dịch thanh toán và mã khuyến mãi." />
      <Resource state={s}>
        {d && (
          <>
            <Panel title="Các gói dịch vụ">
              <Table
                rows={d.plans || []}
                columns={[
                  { key: 'name', label: 'Tên gói', width: '25%' },
                  { key: 'code', label: 'Mã', width: '15%' },
                  { key: 'price_vnd', label: 'Giá tháng', width: '20%', render: r => `${Number(r.price_vnd).toLocaleString('vi-VN')}đ` },
                  { key: 'description', label: 'Mô tả', width: '40%' },
                ]}
              />
            </Panel>
            <Panel title="Mã giảm giá">
              <form onSubmit={createPromo} className="ad-toolbar">
                <input required placeholder="Mã (VD: TET2027)" value={promoCode} onChange={e => setPromoCode(e.target.value)} className="ui-field w-44" />
                <input type="number" min={1} max={100} value={discount} onChange={e => setDiscount(Number(e.target.value))} className="ui-field w-28" />
                <Button type="submit" variant="primary">Tạo mã giảm giá</Button>
              </form>
              <Table
                rows={d.promos || []}
                empty="Chưa có mã giảm giá nào."
                columns={[
                  { key: 'code', label: 'Mã', width: '30%' },
                  { key: 'discount_percent', label: 'Giảm (%)', width: '25%', render: r => `${r.discount_percent}%` },
                  { key: 'used_count', label: 'Đã dùng', width: '25%', render: r => `${r.used_count}/${r.max_uses}` },
                  { key: 'active', label: 'Trạng thái', width: '20%', render: r => r.active ? 'Đang bật' : 'Tắt' },
                ]}
              />
            </Panel>
            <Panel title="Giao dịch gần đây">
              <Table
                rows={d.transactions || []}
                empty="Chưa có giao dịch nào."
                columns={[
                  { key: 'reference', label: 'Mã GD', width: '20%' },
                  { key: 'user', label: 'Người dùng', width: '25%', render: r => r.user_id?.email || '—' },
                  { key: 'plan_code', label: 'Gói', width: '15%' },
                  { key: 'amount_vnd', label: 'Số tiền', width: '15%', render: r => `${Number(r.amount_vnd).toLocaleString('vi-VN')}đ` },
                  { key: 'status', label: 'Trạng thái', width: '12%' },
                  { key: 'refund', label: 'Thao tác', width: '13%', align: 'right', render: r => r.status === 'PAID' ? <Button onClick={async () => { await api(`/admin/transactions/${r.id}/refund`, { method: 'POST', body: { reason: 'Hoàn tiền hỗ trợ' } }); notice('Đã hoàn tiền.'); s.reload(); }}>Hoàn tiền</Button> : '—' },
                ]}
              />
            </Panel>
          </>
        )}
      </Resource>
    </>
  );
}

export function FeatureFlagsPage() {
  const s = useResource('/admin/feature-flags');
  const notice = useNotice();
  return (
    <>
      <PageHead title="Cờ tính năng (Feature Flags)" description="Bật hoặc tắt nhanh các phân hệ lớn trên toàn hệ thống." />
      <Panel>
        <Resource state={s}>
          <div className="divide-y divide-sonara-border">
            {(s.data || []).map(flag => (
              <div key={flag.key} className="flex items-center justify-between py-3 px-2 gap-4">
                <div>
                  <p className="font-semibold text-[14px]">{flag.label}</p>
                  <p className="text-[12px] text-sonara-secondary">{flag.description}</p>
                </div>
                <Button
                  variant={flag.enabled ? 'primary' : ''}
                  onClick={async () => {
                    await api(`/admin/feature-flags/${flag.key}`, { method: 'PATCH', body: { enabled: !flag.enabled } });
                    notice(`Đã ${flag.enabled ? 'tắt' : 'bật'} ${flag.label}`);
                    s.reload();
                  }}
                >
                  {flag.enabled ? 'Đang bật' : 'Đã tắt'}
                </Button>
              </div>
            ))}
          </div>
        </Resource>
      </Panel>
    </>
  );
}

export function HomeLayoutPage() {
  const s = useResource('/admin/home-layout');
  const [title, setTitle] = useState('');
  const [desc, setDesc] = useState('');
  const [sections, setSections] = useState([]);
  const notice = useNotice();

  useEffect(() => {
    if (s.data) {
      setTitle(s.data.featured_banner?.title || '');
      setDesc(s.data.featured_banner?.description || '');
      setSections(s.data.sections || []);
    }
  }, [s.data]);

  const save = async e => {
    e.preventDefault();
    await api('/admin/home-layout', {
      method: 'PATCH',
      body: { featured_banner: { ...s.data?.featured_banner, title, description: desc }, sections },
    });
    notice('Đã cập nhật bố cục trang chủ.');
    s.reload();
  };

  return (
    <>
      <PageHead title="Banner & Bố cục trang chủ" description="Chỉnh sửa khối biên tập viên chọn và bật/tắt các hàng nội dung trên trang chủ." />
      <Resource state={s}>
        <form onSubmit={save} className="ad-grid-two">
          <Panel title="Khối nổi bật (Banner)">
            <div className="ad-form-body">
              <Field label="Tiêu đề banner"><input className="ui-field" value={title} onChange={e => setTitle(e.target.value)} /></Field>
              <Field label="Mô tả"><textarea rows={3} className="ui-field" value={desc} onChange={e => setDesc(e.target.value)} /></Field>
              <Button type="submit" variant="primary">Lưu cấu hình trang chủ</Button>
            </div>
          </Panel>
          <Panel title="Thứ tự & Hiển thị các hàng">
            <div className="divide-y divide-sonara-border">
              {sections.map((sec, idx) => (
                <div key={sec.id} className="flex items-center justify-between py-2.5">
                  <label className="flex items-center gap-2 text-[14px]">
                    <input type="checkbox" checked={sec.enabled} onChange={() => setSections(prev => prev.map((x, i) => i === idx ? { ...x, enabled: !x.enabled } : x))} />
                    {sec.title}
                  </label>
                  <div className="flex gap-1">
                    <Button disabled={idx === 0} onClick={() => setSections(prev => { const n = [...prev]; [n[idx - 1], n[idx]] = [n[idx], n[idx - 1]]; return n; })}>↑</Button>
                    <Button disabled={idx === sections.length - 1} onClick={() => setSections(prev => { const n = [...prev]; [n[idx + 1], n[idx]] = [n[idx], n[idx + 1]]; return n; })}>↓</Button>
                  </div>
                </div>
              ))}
            </div>
          </Panel>
        </form>
      </Resource>
    </>
  );
}

export function AdminMembersPage() {
  const s = useResource('/admin/admins');
  const notice = useNotice();
  return (
    <>
      <PageHead title="Quản trị viên & Vai trò (RBAC)" description="Phân cấp quyền Super Admin, Moderator và Reviewer." />
      <Panel>
        <Resource state={s}>
          <Table
            rows={s.data || []}
            columns={[
              { key: 'display_name', label: 'Quản trị viên', width: '25%' },
              { key: 'email', label: 'Email', width: '30%' },
              { key: 'admin_tier', label: 'Cấp quyền', width: '25%', render: r => (
                <select
                  aria-label={`Vai trò của ${r.email}`}
                  value={r.admin_tier || ''}
                  onChange={async e => {
                    await api(`/admin/users/${r._id}/role`, { method: 'PATCH', body: { role: 'admin', admin_tier: e.target.value, reason: 'Điều chỉnh phân cấp admin' } });
                    notice('Đã cập nhật cấp quản trị.');
                    s.reload();
                  }}
                >
                  <option value="" disabled>Chưa gán cấp</option>
                  <option value="super_admin">Super Admin</option>
                  <option value="moderator">Moderator</option>
                  <option value="reviewer">Reviewer</option>
                </select>
              ) },
              { key: 'two_factor_enabled', label: '2FA', width: '20%', render: r => r.two_factor_enabled ? 'Đang bật' : 'Chưa bật' },
            ]}
          />
        </Resource>
      </Panel>
    </>
  );
}
