import React, { useEffect, useState } from 'react';
import { ThemePicker } from '../components/ui/ThemeControl';
import { Link, useSearchParams, useNavigate, useParams } from 'react-router-dom';
import {
  Check, Crown, ArrowRight, ShieldCheck, User, Bell, Headphones,
  CreditCard, LogOut, Sun, CheckCircle2, XCircle, Monitor, Search, AlertTriangle
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { PageHeading, EmptyState, SectionHeading } from '../components/ui/Screen';
import { StatusNotice } from '../components/ui/DesignPrimitives';
import { apiRequest } from '../utils/apiClient';
import { useDataMode } from '../utils/dataMode';
import { fetchPlansApi, fetchBillingHistoryApi } from '../services/coreApi';

const plans = [
  { id: 'free', name: 'Miễn phí', price: 0, label: 'Nghe nhạc cơ bản mỗi ngày', features: ['Nghe toàn bộ catalog công khai', 'Tạo và chia sẻ playlist', 'Hum to Search 15 lượt / ngày'] },
  { id: 'individual', name: 'Cá nhân', price: 59000, label: 'Trải nghiệm trọn vẹn cho một người', features: ['Âm thanh Lossless chuẩn phòng thu', 'Không quảng cáo', 'Hum to Search không giới hạn', 'Lưu nghe ngoại tuyến 3 thiết bị'], featured: true },
  { id: 'family', name: 'Gia đình', price: 89000, label: 'Tối đa 6 tài khoản trong một gói', features: ['Toàn bộ quyền lợi Cá nhân cho 6 người', 'Playlist chung cho cả nhà', 'Kiểm soát nội dung nhạy cảm'] },
  { id: 'student', name: 'Sinh viên', price: 29000, label: 'Ưu đãi xác thực thẻ sinh viên', features: ['Toàn bộ quyền lợi gói Cá nhân', 'Tiết kiệm 50% mỗi tháng'] },
];
const money = value => value.toLocaleString('vi-VN') + 'đ';

function SettingSwitch({ label, description, settingKey }) {
  const value = useAppStore(s => s.settings[settingKey]);
  const update = useAppStore(s => s.updateSettings);
  return (
    <div className="ui-setting-row">
      <div>
        <h3 className="text-[14px] font-semibold">{label}</h3>
        <p>{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-label={label}
        aria-checked={!!value}
        onClick={() => update({ [settingKey]: !value })}
        className={`w-12 h-7 rounded-full p-1 shrink-0 flex transition-colors ${value ? 'bg-[#E5383B] justify-end' : 'bg-sonara-track justify-start'}`}
      >
        <span className="w-5 h-5 rounded-full bg-white" />
      </button>
    </div>
  );
}

export function SettingsPage() {
  const [params, setParams] = useSearchParams();
  const tab = ['account', 'playback', 'appearance', 'privacy', 'devices', 'notifications', 'billing'].includes(params.get('tab')) ? params.get('tab') : 'account';
  const app = useAppStore();
  const profile = app.profile;
  const currentPlan = plans.find(item => item.id === app.demoPlan) || plans[0];
  const { mode: dataMode, isFullApi, setMode: setDataMode } = useDataMode();
  const [billingRows, setBillingRows] = useState([]);

  useEffect(() => {
    if (!isFullApi || tab !== 'billing' || !app.session || app.session.demo) {
      setBillingRows([]);
      return;
    }
    fetchBillingHistoryApi().then(setBillingRows).catch(() => setBillingRows([]));
  }, [isFullApi, tab, app.session?.id, app.session?.demo]);

  const tabs = [
    { id: 'account', name: 'Tài khoản', icon: User },
    { id: 'playback', name: 'Phát nhạc', icon: Headphones },
    { id: 'appearance', name: 'Giao diện', icon: Sun },
    { id: 'privacy', name: 'Quyền riêng tư & Giọng nói', icon: ShieldCheck },
    { id: 'devices', name: 'Thiết bị', icon: Monitor },
    { id: 'notifications', name: 'Thông báo', icon: Bell },
    { id: 'billing', name: 'Gói & Thanh toán', icon: CreditCard },
  ];

  return (
    <div className="ui-page max-w-[1320px] mx-auto">
      <PageHeading eyebrow="CÀI ĐẶT" title="Thiết lập tài khoản" description="Quản lý phát nhạc, quyền riêng tư dữ liệu giọng nói và gói dịch vụ." />

      <div className="ui-actions" aria-label="Nhóm cài đặt">
        {tabs.map(item => (
          <button key={item.id} type="button" className="ui-chip" aria-pressed={tab === item.id} onClick={() => setParams({ tab: item.id })}>
            <item.icon size={14} />{item.name}
          </button>
        ))}
      </div>

      <div className="ui-two-column">
        <section className="ui-panel space-y-4">
          {tab === 'account' && (
            <>
              <SectionHeading title="Thông tin cá nhân" />
              <div className="flex items-center gap-4">
                <img src={profile.avatar} alt="" className="w-16 h-16 rounded-full object-cover border border-sonara-border" />
                <div>
                  <h3 className="font-semibold text-[16px]">{profile.name}</h3>
                  <p className="text-[13px] text-sonara-secondary">{app.session?.email || 'Chưa đăng nhập'}</p>
                </div>
              </div>
              <div className="ui-actions">
                <button type="button" className="ui-button ui-button-secondary" onClick={() => app.openDialog('edit-profile')}>Chỉnh sửa hồ sơ</button>
                <Link className="ui-text-link" to="/reset-password">Đổi mật khẩu</Link>
              </div>
              <label className="ui-label pt-2">
                Ngôn ngữ hiển thị
                <select className="ui-field" value={app.settings.language} onChange={e => app.updateSettings({ language: e.target.value })}>
                  <option value="vi">Tiếng Việt</option>
                </select>
              </label>
              <div className="p-4 rounded-[10px] border border-sonara-border bg-sonara-elevated space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-[14px] font-semibold">Chế độ dữ liệu Frontend</h4>
                  <span className={`font-mono text-[11px] px-2 py-0.5 rounded-[6px] border ${isFullApi ? 'border-sonara-success text-sonara-success' : 'border-sonara-border text-sonara-secondary'}`}>
                    {dataMode}
                  </span>
                </div>
                <p className="text-[12px] text-sonara-secondary">
                  <code>half-mock</code> (mặc định): giữ nguyên lưu localStorage. <code>full-api</code>: đồng bộ toàn bộ Thư viện, Playlist, Lượt nghe, BXH, Tìm kiếm & Thanh toán với Backend MongoDB.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="ui-chip" aria-pressed={dataMode === 'half-mock'} onClick={() => setDataMode('half-mock')}>
                    half-mock (Mặc định)
                  </button>
                  <button type="button" className="ui-chip" aria-pressed={dataMode === 'full-api'} onClick={() => { setDataMode('full-api'); app.syncFullApiData(); }}>
                    full-api (Kết nối BE thật)
                  </button>
                </div>
              </div>
              {app.session ? (
                <button type="button" className="ui-menu-item text-sonara-error" onClick={() => app.openDialog('logout')}><LogOut />Đăng xuất</button>
              ) : (
                <Link className="ui-button" to="/login">Đăng nhập</Link>
              )}
            </>
          )}

          {tab === 'playback' && (
            <>
              <SectionHeading title="Chất lượng & Trải nghiệm phát" />
              <label className="ui-label">
                Chất lượng âm thanh
                <select className="ui-field" value={app.settings.streamingQuality || 'high'} onChange={e => app.updateSettings({ streamingQuality: e.target.value })}>
                  <option value="standard">Tiêu chuẩn (128 kbps — tiết kiệm dữ liệu)</option>
                  <option value="high">Chất lượng cao (320 kbps AAC/MP3)</option>
                  <option value="lossless">Lossless (FLAC 16/24-bit · yêu cầu gói Cá nhân)</option>
                </select>
              </label>
              <label className="ui-label pt-2">
                <span>Chuyển tiếp mượt (Crossfade): <strong className="font-mono">{app.settings.crossfadeSeconds ?? 4} giây</strong></span>
                <input type="range" min={0} max={12} value={app.settings.crossfadeSeconds ?? 4} onChange={e => app.updateSettings({ crossfadeSeconds: Number(e.target.value) })} className="w-full accent-[#E5383B]" />
              </label>
              <SettingSwitch label="Chuẩn hóa âm lượng" description="Giữ mức âm lượng đồng đều giữa các bài hát." settingKey="normalizeVolume" />
              <SettingSwitch label="Tự động phát bài gợi ý" description="Tiếp tục phát nhạc tương tự khi hết hàng đợi." settingKey="autoplay" />
              <SettingSwitch label="Hiển thị nội dung nhạy cảm (E)" description="Cho phép phát bài hát có nhãn Explicit." settingKey="explicit" />
            </>
          )}

          {tab === 'appearance' && <ThemePicker />}

          {tab === 'privacy' && (
            <>
              <SectionHeading title="Quyền riêng tư & Dữ liệu giọng nói" />
              <SettingSwitch label="Công khai hồ sơ & playlist" description="Cho phép người khác tìm thấy hồ sơ và playlist công khai của bạn." settingKey="publicProfile" />
              <SettingSwitch label="Lưu bản thu Hum to Search" description="Cho phép lưu đoạn ngân nga để nghe lại trong Lịch sử Hum và cải thiện độ chính xác." settingKey="saveHumAudio" />
              <div className="pt-3 flex flex-wrap gap-3">
                <button type="button" className="ui-button ui-button-danger" onClick={() => app.clearHumHistory()}>
                  Xóa toàn bộ dữ liệu Hum đã lưu
                </button>
                <Link className="ui-button ui-button-secondary" to="/legal/privacy">Đọc chính sách dữ liệu giọng nói</Link>
              </div>
            </>
          )}

          {tab === 'devices' && (
            <>
              <SectionHeading title="Thiết bị đang kết nối" />
              <div className="p-3 rounded-[10px] border border-sonara-border bg-sonara-elevated flex items-center gap-3">
                <Monitor size={18} />
                <div className="flex-1">
                  <p className="text-[14px] font-semibold">Trình duyệt web hiện tại</p>
                  <p className="text-[12px] text-sonara-secondary">Đang hoạt động · Phiên bản web</p>
                </div>
                <span className="ui-status-pill">Đang dùng</span>
              </div>
            </>
          )}

          {tab === 'notifications' && (
            <>
              <SectionHeading title="Thông báo" />
              <SettingSwitch label="Thông báo nghệ sĩ ra nhạc mới" description="Nhận thông báo khi nghệ sĩ bạn theo dõi phát hành bài hát mới." settingKey="emailNotifications" />
              <Link className="ui-button ui-button-secondary" to="/notifications">Mở trung tâm thông báo</Link>
            </>
          )}

          {tab === 'billing' && (
            <>
              <SectionHeading title="Gói hiện tại" />
              <div className="p-4 rounded-[10px] border border-sonara-border bg-sonara-elevated space-y-2">
                <Crown size={20} className="text-[#E5383B]" />
                <h3 className="text-[18px] font-bold">Sonara {currentPlan.name}</h3>
                <p className="text-[13px] text-sonara-secondary">{currentPlan.label}</p>
              </div>
              <div className="ui-actions">
                <Link className="ui-button" to="/premium">Đổi hoặc nâng cấp gói</Link>
              </div>
              {isFullApi && (
                <div className="pt-4 space-y-2">
                  <h4 className="text-[14px] font-semibold">Lịch sử thanh toán (API thật)</h4>
                  {billingRows.length ? (
                    <div className="divide-y divide-sonara-border rounded-[10px] border border-sonara-border overflow-hidden">
                      {billingRows.map(tx => (
                        <div key={tx.id} className="p-3 flex items-center justify-between gap-3 text-[13px] bg-sonara-elevated/40">
                          <div>
                            <p className="font-semibold">{tx.plan_code?.toUpperCase()} · <span className="font-mono text-[12px]">{tx.reference}</span></p>
                            <p className="text-[12px] text-sonara-secondary">{tx.method?.toUpperCase()} · {tx.created_at ? new Date(tx.created_at).toLocaleString('vi-VN') : ''}</p>
                          </div>
                          <div className="text-right">
                            <p className="font-mono font-semibold">{money(Number(tx.amount_vnd || 0))}</p>
                            <span className={`text-[11px] font-mono ${tx.status === 'PAID' ? 'text-sonara-success' : 'text-sonara-error'}`}>{tx.status}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[12px] text-sonara-secondary">Chưa có giao dịch nào được ghi nhận trên tài khoản này.</p>
                  )}
                </div>
              )}
            </>
          )}
        </section>

        <aside className="space-y-4">
          <div className="ui-panel space-y-2">
            <h3 className="text-[15px] font-bold">Cần hỗ trợ?</h3>
            <p className="text-[13px] text-sonara-secondary">Tìm hiểu về Hum Search, bản quyền Creator hoặc quản lý thanh toán.</p>
            <Link className="ui-text-link" to="/help">Mở trung tâm trợ giúp <ArrowRight size={14} /></Link>
          </div>
        </aside>
      </div>
    </div>
  );
}

export function PremiumPage() {
  const { isFullApi } = useDataMode();
  const [remotePlans, setRemotePlans] = useState(null);

  useEffect(() => {
    if (!isFullApi) {
      setRemotePlans(null);
      return;
    }
    fetchPlansApi()
      .then(rows => {
        if (!rows.length) return;
        const mapped = [
          plans[0],
          ...rows.map(r => ({
            id: r.code,
            name: r.name || r.code,
            price: Number(r.price_vnd || 0),
            label: r.description || 'Gói đăng ký Sonara',
            features: Array.isArray(r.features) && r.features.length ? r.features : ['Âm thanh chất lượng cao', 'Không quảng cáo', 'Hum to Search không giới hạn'],
            featured: r.code === 'individual',
          })),
        ];
        setRemotePlans(mapped);
      })
      .catch(() => setRemotePlans(null));
  }, [isFullApi]);

  const activePlans = remotePlans || plans;

  return (
    <div className="ui-page max-w-[1320px] mx-auto">
      <PageHeading eyebrow={isFullApi && remotePlans ? 'SONARA PREMIUM · LIVE API' : 'SONARA PREMIUM'} title="Chọn gói nghe nhạc phù hợp" description="Âm thanh Lossless, không quảng cáo và Hum to Search không giới hạn." />

      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {activePlans.map(plan => (
          <article key={plan.id} className={`ui-panel flex flex-col ${plan.featured ? 'border-[#E5383B]' : ''}`}>
            <div className="flex items-center justify-between gap-2 mb-3">
              <h2 className="text-[18px] font-bold">{plan.name}</h2>
              {plan.featured && <span className="text-[11px] font-semibold px-2 py-0.5 rounded-[6px] bg-[#E5383B] text-white">Phổ biến</span>}
            </div>
            <p className="ui-price">
              {plan.price ? money(plan.price) : '0đ'}
              {plan.price > 0 && <span className="font-sans text-[12px] text-sonara-secondary font-normal"> / tháng</span>}
            </p>
            <p className="text-[13px] text-sonara-secondary mt-2 mb-5">{plan.label}</p>
            <ul className="space-y-2.5 text-[13px] mb-6 flex-1">
              {plan.features.map(f => (
                <li key={f} className="flex gap-2"><Check size={16} className="text-sonara-success shrink-0 mt-0.5" /><span>{f}</span></li>
              ))}
            </ul>
            <Link className={`ui-button w-full ${plan.featured ? '' : 'ui-button-secondary'}`} to={plan.id === 'free' ? '/' : `/checkout?plan=${plan.id}`}>
              {plan.id === 'free' ? 'Tiếp tục dùng miễn phí' : 'Chọn gói này'}
            </Link>
          </article>
        ))}
      </div>
    </div>
  );
}

export function CheckoutPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const app = useAppStore();
  const plan = plans.find(item => item.id === params.get('plan') && item.price > 0);
  const [method, setMethod] = useState('vnpay');
  const [promo, setPromo] = useState('');
  const [simulateFail, setSimulateFail] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!plan) {
    return (
      <EmptyState title="Hãy chọn một gói Premium trước" description="Quay lại bảng giá để chọn gói Cá nhân, Gia đình hoặc Sinh viên.">
        <Link className="ui-button" to="/premium">Xem các gói</Link>
      </EmptyState>
    );
  }

  const submit = async e => {
    e.preventDefault();
    setBusy(true);
    try {
      let resultStatus = simulateFail ? 'failed' : 'success';
      let ref = 'SNR-LOCAL';
      try {
        const order = await apiRequest('/checkout/orders', {
          method: 'POST',
          body: { plan_code: plan.id, method, promo_code: promo.trim(), simulate_status: simulateFail ? 'failed' : 'paid' },
        });
        resultStatus = order.status === 'PAID' ? 'success' : 'failed';
        ref = order.reference;
      } catch {}
      if (resultStatus === 'success') app.setDemoPlan(plan.id);
      navigate(`/checkout/result?status=${resultStatus}&plan=${plan.id}&ref=${encodeURIComponent(ref)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ui-page max-w-4xl mx-auto">
      <PageHeading eyebrow="THANH TOÁN" title={`Đăng ký gói ${plan.name}`} description="Chọn phương thức thanh toán và kiểm tra tóm tắt đơn hàng." />
      <div className="ui-two-column">
        <form className="ui-panel ui-form" onSubmit={submit}>
          <h2 className="text-[16px] font-bold">Phương thức thanh toán</h2>
          {[
            { id: 'vnpay', label: 'VNPay QR', desc: 'Quét mã qua ứng dụng ngân hàng Việt Nam' },
            { id: 'momo', label: 'Ví MoMo', desc: 'Xác nhận nhanh trên điện thoại' },
            { id: 'card', label: 'Thẻ Visa / Mastercard / Napas', desc: 'Thanh toán trực tiếp bằng thẻ' },
          ].map(item => (
            <label key={item.id} className="p-3 rounded-[10px] border border-sonara-border flex items-center gap-3 cursor-pointer hover:bg-sonara-elevated">
              <input type="radio" name="payment" value={item.id} checked={method === item.id} onChange={() => setMethod(item.id)} className="accent-[#E5383B]" />
              <div>
                <span className="font-semibold text-[14px]">{item.label}</span>
                <p className="text-[12px] text-sonara-secondary">{item.desc}</p>
              </div>
              <CreditCard className="ml-auto text-sonara-secondary" size={18} />
            </label>
          ))}

          <label className="ui-label">
            Mã giảm giá (nếu có)
            <input className="ui-field font-mono uppercase" value={promo} onChange={e => setPromo(e.target.value)} placeholder="VD: SONARA20" />
          </label>

          <label className="flex items-center gap-2 text-[12px] text-sonara-secondary">
            <input type="checkbox" checked={simulateFail} onChange={e => setSimulateFail(e.target.checked)} className="accent-[#E5383B]" />
            Kiểm thử trường hợp giao dịch thất bại
          </label>

          <button type="submit" disabled={busy} className="ui-button w-full">
            {busy ? 'Đang xử lý thanh toán…' : `Thanh toán ${money(plan.price)}`}
          </button>
        </form>

        <aside className="ui-panel space-y-4">
          <h2 className="text-[16px] font-bold">Tóm tắt đơn hàng</h2>
          <div className="space-y-2 text-[13px]">
            <div className="flex justify-between">
              <span className="text-sonara-secondary">Gói dịch vụ</span>
              <span className="font-semibold">Sonara {plan.name}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-sonara-secondary">Chu kỳ</span>
              <span>Hàng tháng</span>
            </div>
            <div className="flex justify-between pt-3 border-t border-sonara-border text-[16px] font-bold">
              <span>Tổng thanh toán</span>
              <span className="font-mono">{money(plan.price)}</span>
            </div>
          </div>
          <StatusNotice variant="info">Có thể hủy gia hạn bất cứ lúc nào trong Cài đặt → Gói & Thanh toán.</StatusNotice>
        </aside>
      </div>
    </div>
  );
}

export function CheckoutResultPage() {
  const [params] = useSearchParams();
  const success = params.get('status') === 'success';
  const ref = params.get('ref') || 'SNR-2026';
  const Icon = success ? CheckCircle2 : XCircle;
  return (
    <div className="ui-page max-w-xl mx-auto py-10">
      <div className="ui-panel text-center py-10 space-y-4">
        <Icon size={52} className={`mx-auto ${success ? 'text-sonara-success' : 'text-sonara-error'}`} />
        <h1 className="text-[26px] font-bold">{success ? 'Thanh toán thành công' : 'Giao dịch chưa hoàn tất'}</h1>
        <p className="text-[14px] text-sonara-secondary">
          {success
            ? `Gói Premium của bạn đã được kích hoạt (Mã tham chiếu: ${ref}).`
            : 'Chưa có khoản tiền nào được trừ. Vui lòng kiểm tra lại phương thức thanh toán và thử lại.'}
        </p>
        <div className="ui-actions justify-center pt-2">
          <Link className="ui-button" to={success ? '/settings?tab=billing' : `/checkout?plan=${encodeURIComponent(params.get('plan') || 'individual')}`}>
            {success ? 'Xem gói của tôi' : 'Thử thanh toán lại'}
          </Link>
          <Link className="ui-button ui-button-secondary" to="/">Về trang chủ</Link>
        </div>
      </div>
    </div>
  );
}

const faqItems = [
  { group: 'Hum to Search', q: 'Ngân nga bao lâu thì Sonara nhận diện chính xác?', a: 'Khoảng 5 đến 15 giây, ưu tiên đoạn điệp khúc có giai điệu rõ và hạn chế tạp âm xung quanh.' },
  { group: 'Hum to Search', q: 'Bản ghi giọng hát của tôi có bị lưu lại không?', a: 'Bạn toàn quyền bật hoặc tắt lưu bản hum trong Cài đặt → Quyền riêng tư & Giọng nói.' },
  { group: 'Tài khoản & Playlist', q: 'Làm sao để chia sẻ playlist bằng mã QR?', a: 'Mở playlist bất kỳ → nhấn nút … → chọn Chia sẻ & mã QR.' },
  { group: 'Nghệ sĩ & Creator', q: 'Tôi muốn đăng bài hát của mình lên Sonara thì làm thế nào?', a: 'Vào Menu tài khoản → Trở thành nghệ sĩ để đăng ký Creator mới hoặc nhận quyền hồ sơ nghệ sĩ có sẵn.' },
];

export function HelpPage() {
  const [query, setQuery] = useState('');
  const [sent, setSent] = useState(false);
  const filtered = faqItems.filter(i => `${i.group} ${i.q} ${i.a}`.toLowerCase().includes(query.toLowerCase()));

  return (
    <div className="ui-page max-w-4xl mx-auto">
      <PageHeading eyebrow="TRỢ GIÚP" title="Sonara có thể giúp gì cho bạn?" description="Tìm nhanh câu trả lời hoặc gửi yêu cầu hỗ trợ trực tiếp." />

      <label className="relative block">
        <Search size={16} className="absolute left-3.5 top-3.5 text-sonara-subtext" />
        <input className="ui-field pl-10" placeholder="Tìm câu hỏi thường gặp (Hum, Playlist, Creator…)" value={query} onChange={e => setQuery(e.target.value)} />
      </label>

      <section className="ui-panel divide-y divide-sonara-border">
        {filtered.length ? filtered.map(item => (
          <details key={item.q} className="py-3.5">
            <summary className="text-[14px] font-semibold cursor-pointer flex items-center justify-between">
              <span><span className="text-[11px] font-mono text-sonara-subtext mr-2">[{item.group}]</span>{item.q}</span>
            </summary>
            <p className="text-[13px] text-sonara-secondary mt-2 leading-relaxed">{item.a}</p>
          </details>
        )) : (
          <p className="text-[13px] text-sonara-secondary py-4">Không thấy câu hỏi phù hợp. Hãy gửi tin nhắn bên dưới.</p>
        )}
      </section>

      <section className="ui-panel space-y-4">
        <h2 className="text-[16px] font-bold">Liên hệ đội ngũ hỗ trợ</h2>
        {sent ? (
          <StatusNotice variant="success">Đã ghi nhận yêu cầu hỗ trợ. Chúng tôi sẽ phản hồi qua email trong vòng 24 giờ.</StatusNotice>
        ) : (
          <form className="ui-form" onSubmit={e => { e.preventDefault(); setSent(true); }}>
            <label className="ui-label">Email liên hệ<input type="email" required className="ui-field" placeholder="ban@example.com" /></label>
            <label className="ui-label">Nội dung cần hỗ trợ<textarea required className="ui-field" placeholder="Mô tả vấn đề bạn gặp phải…" /></label>
            <button type="submit" className="ui-button self-start">Gửi yêu cầu</button>
          </form>
        )}
      </section>
    </div>
  );
}

export function LegalPage() {
  const { type } = useParams();
  const isTerms = type === 'terms';
  return (
    <div className="ui-page max-w-5xl mx-auto">
      <PageHeading eyebrow="PHÁP LÝ" title={isTerms ? 'Điều khoản sử dụng Sonara' : 'Chính sách quyền riêng tư & Dữ liệu giọng nói'} />
      <div className="grid lg:grid-cols-12 gap-6 items-start">
        <aside className="lg:col-span-4 ui-panel sticky top-4 space-y-2 text-[13px]">
          <p className="font-semibold text-[12px] uppercase tracking-[0.06em] text-sonara-subtext mb-2">Mục lục</p>
          <a href="#sec-1" className="block py-1 hover:underline">1. Phạm vi áp dụng</a>
          <a href="#sec-2" className="block py-1 hover:underline">2. Dữ liệu giọng nói Hum Search</a>
          <a href="#sec-3" className="block py-1 hover:underline">3. Bản quyền & Creator</a>
        </aside>
        <article className="lg:col-span-8 ui-panel space-y-6 text-[14px] leading-relaxed text-sonara-secondary">
          <section id="sec-1" className="space-y-2">
            <h2 className="text-[18px] font-bold text-sonara-text">1. Phạm vi áp dụng</h2>
            <p>Văn bản này quy định quyền và trách nhiệm khi sử dụng nền tảng nghe nhạc trực tuyến Sonara trên web và thiết bị di động tại thị trường Việt Nam.</p>
          </section>
          <section id="sec-2" className="space-y-2">
            <h2 className="text-[18px] font-bold text-sonara-text">2. Dữ liệu giọng nói Hum to Search</h2>
            <p>Âm thanh thu từ micro chỉ được dùng để trích xuất đặc trưng giai điệu nhằm tìm bài hát khớp nhất. Nếu bạn tắt tùy chọn lưu bản hum trong Cài đặt, đoạn âm thanh sẽ bị hủy ngay sau khi trả kết quả.</p>
          </section>
          <section id="sec-3" className="space-y-2">
            <h2 className="text-[18px] font-bold text-sonara-text">3. Bản quyền & Quyền nghệ sĩ</h2>
            <p>Creator cam kết sở hữu hoặc được ủy quyền hợp pháp đối với bản thu âm tải lên. Mọi khiếu nại bản quyền DMCA được tiếp nhận và xử lý minh bạch giữa chủ sở hữu và Creator.</p>
          </section>
        </article>
      </div>
    </div>
  );
}
