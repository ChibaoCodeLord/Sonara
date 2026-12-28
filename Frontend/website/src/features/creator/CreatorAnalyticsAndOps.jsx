import React, { useEffect, useState } from 'react';
import { Download, Mic, BadgeCheck, Plus, CheckCircle2, AlertTriangle } from 'lucide-react';
import { apiRequest } from '../../lib/apiClient';
import { useCreatorCtx } from './CreatorApp';
import { formatVnNumber, makeTypoCover } from '../../data/viSeedData';

const fallbackAnalytics = {
  range_days: 28,
  kpis: { plays_28d: 14820, unique_listeners: 6230, new_followers: 142, hum_matches: 319 },
  completion_rate: 76.4,
  sources: [
    { label: 'Tìm kiếm & Gợi ý', percent: 41, count: 6076 },
    { label: 'Playlist người nghe', percent: 29, count: 4298 },
    { label: 'Hum to Search', percent: 18, count: 2668 },
    { label: 'Bảng xếp hạng & Trang nghệ sĩ', percent: 12, count: 1778 },
  ],
  geo_breakdown: [
    { region: 'TP. Hồ Chí Minh', country: 'Việt Nam', listeners: 2243, share: 36 },
    { region: 'Hà Nội', country: 'Việt Nam', listeners: 1682, share: 27 },
    { region: 'Đà Nẵng', country: 'Việt Nam', listeners: 685, share: 11 },
    { region: 'Cần Thơ & Miền Tây', country: 'Việt Nam', listeners: 561, share: 9 },
    { region: 'Hải ngoại', country: 'Quốc tế', listeners: 1059, share: 17 },
  ],
  demographics: {
    age_groups: [{ label: '18–24', percent: 44 }, { label: '25–34', percent: 35 }, { label: '35–44', percent: 14 }, { label: '45+', percent: 7 }],
    gender: [{ label: 'Nữ', percent: 52 }, { label: 'Nam', percent: 45 }, { label: 'Khác / Không nêu', percent: 3 }],
  },
  hum_analytics: {
    total_hum_searches: 319,
    match_accuracy_percent: 91.8,
    top_hummed_segments: [
      { track_id: '1', title: 'Nắng Có Mang Em Về', segment_label: '0:44 – 0:59 (Điệp khúc)', hum_count: 184, accuracy: 94.2 },
      { track_id: '2', title: 'Cà Phê Đá Không Đường', segment_label: '0:52 – 1:07 (Đoạn cầu)', hum_count: 91, accuracy: 89.6 },
    ],
  },
  top_playlists: [
    { id: 'pl_1', title: 'Đêm Sài Gòn Không Ngủ', curator: 'Sonara Editorial', saves: 14280 },
    { id: 'pl_2', title: 'Indie Việt Cuối Tuần', curator: 'Cộng đồng', saves: 8940 },
  ],
};

export function CreatorAnalytics() {
  const { activeArtist } = useCreatorCtx();
  const [days, setDays] = useState(28);
  const [data, setData] = useState(fallbackAnalytics);

  useEffect(() => {
    apiRequest(`/creator/analytics?days=${days}&artist_id=${activeArtist?.id || ''}`)
      .then(res => { if (res?.kpis) setData(res); })
      .catch(() => {});
  }, [days, activeArtist?.id]);

  const exportCsv = () => {
    const rows = [
      ['Chi so', 'Gia tri'],
      ['Luot nghe', data.kpis.plays_28d],
      ['Nguoi nghe duy nhat', data.kpis.unique_listeners],
      ['Ty le nghe het (%)', data.completion_rate],
      ['Tim thay qua Hum', data.hum_analytics.total_hum_searches],
      ...data.geo_breakdown.map(g => [`Khu vuc: ${g.region}`, g.listeners]),
    ];
    const csv = rows.map(r => r.join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sonara-analytics-${days}d.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="max-w-[1320px] mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[24px] font-bold">Thống kê chi tiết</h1>
        <div className="flex items-center gap-2">
          <select aria-label="Khoảng thời gian" className="ui-field w-auto" value={days} onChange={e => setDays(Number(e.target.value))}>
            <option value={7}>7 ngày qua</option>
            <option value={28}>28 ngày qua</option>
            <option value={90}>90 ngày qua</option>
          </select>
          <button type="button" onClick={exportCsv} className="ui-button ui-button-secondary">
            <Download size={15} /> Xuất CSV
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 font-mono">
        <div className="ui-panel"><p className="font-sans text-[12px] text-sonara-secondary">Lượt nghe</p><p className="text-[26px] font-bold mt-1">{formatVnNumber(data.kpis.plays_28d)}</p></div>
        <div className="ui-panel"><p className="font-sans text-[12px] text-sonara-secondary">Người nghe duy nhất</p><p className="text-[26px] font-bold mt-1">{formatVnNumber(data.kpis.unique_listeners)}</p></div>
        <div className="ui-panel"><p className="font-sans text-[12px] text-sonara-secondary">Tỷ lệ nghe hết bài</p><p className="text-[26px] font-bold mt-1">{data.completion_rate}%</p></div>
        <div className="ui-panel"><p className="font-sans text-[12px] text-sonara-secondary">Tìm thấy qua Hum</p><p className="text-[26px] font-bold mt-1 text-[#E5383B]">{formatVnNumber(data.hum_analytics.total_hum_searches)}</p></div>
      </div>

      <div className="grid lg:grid-cols-2 gap-5">
        <section className="ui-panel space-y-3">
          <h2 className="text-[16px] font-bold">Nguồn lượt nghe</h2>
          <div className="space-y-3">
            {data.sources.map(s => (
              <div key={s.label} className="space-y-1">
                <div className="flex justify-between text-[13px]">
                  <span>{s.label}</span>
                  <span className="font-mono">{s.percent}% ({formatVnNumber(s.count)})</span>
                </div>
                <div className="h-2 rounded-full bg-sonara-elevated overflow-hidden">
                  <div className="h-full bg-[#E5383B]" style={{ width: `${s.percent}%` }} />
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="ui-panel space-y-3">
          <h2 className="text-[16px] font-bold">Phân bố tỉnh thành & Quốc gia</h2>
          <table className="w-full text-[13px]">
            <thead><tr className="border-b border-sonara-border text-[11px] text-sonara-subtext text-left"><th className="py-1.5">Khu vực</th><th className="py-1.5 text-right">Người nghe</th><th className="py-1.5 text-right">Tỷ trọng</th></tr></thead>
            <tbody className="divide-y divide-sonara-border">
              {data.geo_breakdown.map(g => (
                <tr key={g.region}><td className="py-2">{g.region} <span className="text-sonara-subtext">({g.country})</span></td><td className="py-2 text-right font-mono">{formatVnNumber(g.listeners)}</td><td className="py-2 text-right font-mono">{g.share}%</td></tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>

      {/* Dedicated Hum Analytics Section */}
      <section className="ui-panel space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[16px] font-bold flex items-center gap-2"><Mic size={17} className="text-[#E5383B]" /> Thống kê riêng “Tìm thấy qua Hum”</h2>
          <span className="font-mono text-[12px] text-sonara-success">Tỷ lệ khớp đúng: {data.hum_analytics.match_accuracy_percent}%</span>
        </div>
        <div className="divide-y divide-sonara-border">
          {data.hum_analytics.top_hummed_segments.map(seg => (
            <div key={seg.track_id + seg.segment_label} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-[13px]">
              <div>
                <p className="font-semibold">{seg.title}</p>
                <p className="font-mono text-[12px] text-sonara-secondary">{seg.segment_label}</p>
              </div>
              <div className="font-mono text-right">
                <p className="font-semibold">{formatVnNumber(seg.hum_count)} lượt hum</p>
                <p className="text-[11px] text-sonara-success">Khớp {seg.accuracy}%</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Demographics & Top Playlists */}
      <div className="grid lg:grid-cols-2 gap-5">
        <section className="ui-panel space-y-3">
          <h2 className="text-[16px] font-bold">Độ tuổi & Giới tính (dạng gộp)</h2>
          <div className="grid grid-cols-2 gap-4 text-[13px]">
            <div className="space-y-1.5">
              <p className="text-[11px] uppercase text-sonara-subtext font-semibold">Độ tuổi</p>
              {data.demographics.age_groups.map(a => <div key={a.label} className="flex justify-between font-mono"><span>{a.label}</span><span>{a.percent}%</span></div>)}
            </div>
            <div className="space-y-1.5">
              <p className="text-[11px] uppercase text-sonara-subtext font-semibold">Giới tính</p>
              {data.demographics.gender.map(g => <div key={g.label} className="flex justify-between font-mono"><span>{g.label}</span><span>{g.percent}%</span></div>)}
            </div>
          </div>
        </section>

        <section className="ui-panel space-y-3">
          <h2 className="text-[16px] font-bold">Top playlist đang chứa nhạc của bạn</h2>
          <div className="divide-y divide-sonara-border text-[13px]">
            {data.top_playlists.map(p => (
              <div key={p.id} className="flex justify-between py-2">
                <div><p className="font-semibold">{p.title}</p><p className="text-[12px] text-sonara-secondary">{p.curator}</p></div>
                <span className="font-mono text-sonara-secondary">{formatVnNumber(p.saves)} lượt lưu</span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

export function CreatorProfilePage() {
  const { activeArtist } = useCreatorCtx();
  const [name, setName] = useState(activeArtist?.name || 'Trần Minh Khôi');
  const [bio, setBio] = useState('Nghệ sĩ Indie Pop hoạt động tại TP. Hồ Chí Minh.');
  const [avatar, setAvatar] = useState(makeTypoCover(name, 'Artist', '#243B4A'));
  const [social, setSocial] = useState('https://instagram.com/sonara.vn');
  const [saved, setSaved] = useState(false);

  const save = async e => {
    e.preventDefault();
    await apiRequest('/creator/profile', {
      method: 'PATCH',
      body: { artist_id: activeArtist?.id, name, biography: bio, image_url: avatar, social_links: { instagram: social } },
    }).catch(() => {});
    setSaved(true);
  };

  return (
    <div className="max-w-[1320px] mx-auto space-y-5">
      <h1 className="text-[24px] font-bold">Hồ sơ nghệ sĩ & Xem trước công khai</h1>
      <div className="grid lg:grid-cols-12 gap-5 items-start">
        <form onSubmit={save} className="lg:col-span-6 ui-panel ui-form">
          <label className="ui-label">Tên nghệ sĩ<input className="ui-field" value={name} onChange={e => setName(e.target.value)} /></label>
          <label className="ui-label">URL ảnh đại diện<input className="ui-field" value={avatar} onChange={e => setAvatar(e.target.value)} /></label>
          <label className="ui-label">Tiểu sử nghệ sĩ<textarea rows={4} className="ui-field" value={bio} onChange={e => setBio(e.target.value)} /></label>
          <label className="ui-label">Liên kết mạng xã hội<input className="ui-field" value={social} onChange={e => setSocial(e.target.value)} /></label>
          {saved && <p className="text-[13px] text-sonara-success flex items-center gap-1.5"><CheckCircle2 size={15} /> Đã lưu hồ sơ nghệ sĩ.</p>}
          <button type="submit" className="ui-button self-start">Lưu thay đổi</button>
        </form>

        <aside className="lg:col-span-6 ui-panel space-y-4">
          <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-sonara-subtext">Xem trước trang công khai</p>
          <div className="rounded-[10px] border border-sonara-border bg-sonara-elevated p-5 space-y-3">
            <div className="flex items-center gap-4">
              <img src={avatar} alt="" className="w-20 h-20 rounded-full object-cover border border-sonara-border" />
              <div>
                <p className="text-[12px] text-sonara-secondary flex items-center gap-1"><BadgeCheck size={15} className="text-[#E5383B]" /> Nghệ sĩ xác minh</p>
                <h2 className="text-[22px] font-bold">{name}</h2>
              </div>
            </div>
            <p className="text-[13px] text-sonara-secondary">{bio}</p>
          </div>
        </aside>
      </div>
    </div>
  );
}

export function CreatorReports() {
  const [dmcaList, setDmcaList] = useState([
    { id: 'dmca_1', track_id: { title: 'Tín Hiệu Từ Tầng Thượng' }, claimant_name: 'Hãng đĩa A', reason: 'Nghi ngờ trùng đoạn sample 0:22', status: 'OPEN', counter_notice: '' },
  ]);
  const [counterText, setCounterText] = useState('');
  const [activeId, setActiveId] = useState(null);

  useEffect(() => {
    apiRequest('/creator/reports').then(res => { if (res?.dmca?.length) setDmcaList(res.dmca); }).catch(() => {});
  }, []);

  const submitCounter = async e => {
    e.preventDefault();
    await apiRequest(`/creator/reports/${activeId}/counter-notice`, { method: 'POST', body: { counter_notice: counterText } }).catch(() => {});
    setDmcaList(prev => prev.map(d => d.id === activeId ? { ...d, status: 'COUNTER_FILED', counter_notice: counterText } : d));
    setActiveId(null);
    setCounterText('');
  };

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      <h1 className="text-[24px] font-bold">Báo cáo & Khiếu nại bản quyền</h1>
      <div className="ui-panel divide-y divide-sonara-border">
        {dmcaList.map(d => (
          <div key={d.id} className="py-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold text-[15px] flex items-center gap-2"><AlertTriangle size={16} className="text-sonara-warning" /> {d.track_id?.title}</p>
              <span className="font-mono text-[11px] px-2 py-0.5 rounded-[6px] border border-sonara-border">{d.status}</span>
            </div>
            <p className="text-[13px] text-sonara-secondary">Bên khiếu nại: {d.claimant_name} · {d.reason}</p>
            {d.status === 'OPEN' && (
              <button type="button" onClick={() => setActiveId(d.id)} className="ui-button ui-button-secondary text-[12px]">Gửi phản hồi (Counter-notice)</button>
            )}
            {d.counter_notice && <p className="text-[12px] text-sonara-success">Đã gửi phản hồi: {d.counter_notice}</p>}
          </div>
        ))}
      </div>

      {activeId && (
        <form onSubmit={submitCounter} className="ui-panel ui-form">
          <h2 className="text-[16px] font-bold">Gửi Counter-notice</h2>
          <textarea required className="ui-field" value={counterText} onChange={e => setCounterText(e.target.value)} placeholder="Trình bày bằng chứng sở hữu hoặc giấy phép sử dụng sample hợp lệ…" />
          <div className="ui-actions">
            <button type="button" onClick={() => setActiveId(null)} className="ui-button ui-button-secondary">Hủy</button>
            <button type="submit" className="ui-button">Gửi phản hồi</button>
          </div>
        </form>
      )}
    </div>
  );
}

export function CreatorRevenue() {
  const [data, setData] = useState({
    balance_vnd: 4850000,
    monthly_series: [
      { month: '07/2026', amount_vnd: 2100000 },
      { month: '08/2026', amount_vnd: 2740000 },
      { month: '09/2026', amount_vnd: 3180000 },
      { month: '10/2026', amount_vnd: 3920000 },
      { month: '11/2026', amount_vnd: 4410000 },
      { month: '12/2026', amount_vnd: 4850000 },
    ],
    payouts: [{ id: 'p1', bank_name: 'Vietcombank', account_number_masked: '•••• 4812', amount_vnd: 3500000, status: 'PROCESSED', created_at: '2026-11-30' }],
    tax_info: { rate_percent: 10, status: 'Đã khai báo mã số thuế cá nhân' },
  });
  const [bank, setBank] = useState('Techcombank');
  const [acc, setAcc] = useState('•••• 8821');
  const [amount, setAmount] = useState(500000);

  useEffect(() => {
    apiRequest('/creator/revenue').then(res => { if (res?.balance_vnd !== undefined) setData(res); }).catch(() => {});
  }, []);

  const withdraw = async e => {
    e.preventDefault();
    await apiRequest('/creator/payouts', { method: 'POST', body: { amount_vnd: amount, bank_name: bank, account_number_masked: acc, account_holder: 'Creator' } }).catch(() => {});
    setData(prev => ({
      ...prev,
      balance_vnd: Math.max(0, prev.balance_vnd - amount),
      payouts: [{ id: String(Date.now()), bank_name: bank, account_number_masked: acc, amount_vnd: amount, status: 'PENDING', created_at: new Date().toISOString() }, ...prev.payouts],
    }));
  };

  return (
    <div className="max-w-[1320px] mx-auto space-y-6">
      <h1 className="text-[24px] font-bold">Doanh thu & Thanh toán</h1>

      <div className="grid sm:grid-cols-3 gap-4">
        <div className="ui-panel"><p className="text-[12px] text-sonara-secondary">Số dư khả dụng</p><p className="font-mono text-[28px] font-bold text-[#E5383B] mt-1">{data.balance_vnd.toLocaleString('vi-VN')}đ</p></div>
        <div className="ui-panel"><p className="text-[12px] text-sonara-secondary">Thu nhập tháng 12/2026</p><p className="font-mono text-[28px] font-bold mt-1">{(data.monthly_series[5]?.amount_vnd || 0).toLocaleString('vi-VN')}đ</p></div>
        <div className="ui-panel"><p className="text-[12px] text-sonara-secondary">Khấu trừ thuế TNCN</p><p className="font-mono text-[20px] font-bold mt-1">{data.tax_info.rate_percent}%</p><p className="text-[11px] text-sonara-subtext">{data.tax_info.status}</p></div>
      </div>

      <div className="grid lg:grid-cols-12 gap-5">
        <form onSubmit={withdraw} className="lg:col-span-5 ui-panel ui-form">
          <h2 className="text-[16px] font-bold">Yêu cầu rút tiền</h2>
          <label className="ui-label">Ngân hàng<input className="ui-field" value={bank} onChange={e => setBank(e.target.value)} /></label>
          <label className="ui-label">Số tài khoản<input className="ui-field font-mono" value={acc} onChange={e => setAcc(e.target.value)} /></label>
          <label className="ui-label">Số tiền rút (tối thiểu 200.000đ)<input type="number" min={200000} step={50000} className="ui-field font-mono" value={amount} onChange={e => setAmount(Number(e.target.value))} /></label>
          <button type="submit" className="ui-button">Gửi yêu cầu rút</button>
        </form>

        <section className="lg:col-span-7 ui-panel space-y-3">
          <h2 className="text-[16px] font-bold">Lịch sử rút tiền</h2>
          <div className="divide-y divide-sonara-border text-[13px]">
            {data.payouts.map(p => (
              <div key={p.id} className="flex items-center justify-between py-2.5">
                <div><p className="font-semibold">{p.bank_name} · {p.account_number_masked}</p><p className="font-mono text-[11px] text-sonara-subtext">{String(p.created_at).slice(0, 10)}</p></div>
                <div className="text-right font-mono"><p className="font-semibold">{p.amount_vnd.toLocaleString('vi-VN')}đ</p><p className="text-[11px] text-sonara-secondary">{p.status}</p></div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

export function CreatorSettings() {
  const [members, setMembers] = useState([
    { email: 'khoi@sonara.vn', name: 'Trần Minh Khôi', role: 'owner' },
    { email: 'quanly@sonara.vn', name: 'Ngọc Anh (Quản lý)', role: 'editor' },
  ]);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('viewer');

  const addMember = async e => {
    e.preventDefault();
    if (!email.trim()) return;
    const next = [...members, { email: email.trim(), name: email.split('@')[0], role }];
    setMembers(next);
    setEmail('');
    await apiRequest('/creator/team', { method: 'PUT', body: { team_members: next } }).catch(() => {});
  };

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      <h1 className="text-[24px] font-bold">Cài đặt Creator & Phân quyền nhóm</h1>
      <section className="ui-panel space-y-4">
        <h2 className="text-[16px] font-bold">Thành viên quản lý hồ sơ</h2>
        <form onSubmit={addMember} className="flex flex-wrap gap-2">
          <input type="email" required className="ui-field flex-1 min-w-[200px]" value={email} onChange={e => setEmail(e.target.value)} placeholder="Email cộng tác viên…" />
          <select className="ui-field w-auto" value={role} onChange={e => setRole(e.target.value)}>
            <option value="owner">Chủ sở hữu</option>
            <option value="editor">Biên tập</option>
            <option value="viewer">Chỉ xem</option>
          </select>
          <button type="submit" className="ui-button"><Plus size={15} /> Mời</button>
        </form>
        <div className="divide-y divide-sonara-border text-[13px]">
          {members.map(m => (
            <div key={m.email} className="flex items-center justify-between py-2.5">
              <div><p className="font-semibold">{m.name}</p><p className="text-sonara-secondary">{m.email}</p></div>
              <span className="font-mono text-[12px] uppercase px-2 py-0.5 rounded-[6px] border border-sonara-border">{m.role}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
