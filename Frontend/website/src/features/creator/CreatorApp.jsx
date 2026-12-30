import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  Routes, Route, Outlet, NavLink, Link, Navigate, useLocation, useNavigate
} from 'react-router-dom';
import {
  LayoutDashboard, Music2, Disc3, Upload, BarChart3, UserRound,
  ShieldAlert, Wallet, Settings, ArrowLeft, CheckCircle2, Clock,
  Menu, X, Search, ChevronDown, Sun, Moon, AlertTriangle
} from 'lucide-react';
import { SonaraWordmark } from '../../components/brand/SonaraLogo';
import { useAppStore } from '../../context/useAppStore';
import { useThemeStore } from '../../context/useThemeStore';
import { apiRequest } from '../../lib/apiClient';
import {
  CreatorOverview, CreatorTracks, CreatorTrackDetail
} from './CreatorOverviewAndTracks';
import { CreatorUpload, CreatorAlbums } from './CreatorUploadAndAlbums';
import {
  CreatorAnalytics, CreatorProfilePage, CreatorReports,
  CreatorRevenue, CreatorSettings
} from './CreatorAnalyticsAndOps';

const CreatorCtx = createContext(null);
export const useCreatorCtx = () => useContext(CreatorCtx);

const navItems = [
  { to: '/creator', label: 'Tổng quan', icon: LayoutDashboard, end: true },
  { to: '/creator/tracks', label: 'Bài hát', icon: Music2 },
  { to: '/creator/albums', label: 'Album', icon: Disc3 },
  { to: '/creator/upload', label: 'Tải lên', icon: Upload },
  { to: '/creator/analytics', label: 'Thống kê', icon: BarChart3 },
  { to: '/creator/profile', label: 'Hồ sơ nghệ sĩ', icon: UserRound },
  { to: '/creator/reports', label: 'Báo cáo & Khiếu nại', icon: ShieldAlert },
  { to: '/creator/revenue', label: 'Doanh thu', icon: Wallet },
  { to: '/creator/settings', label: 'Cài đặt', icon: Settings },
];

export function CreatorOnboarding() {
  const navigate = useNavigate();
  const app = useAppStore();
  const [step, setStep] = useState(1);
  const [artistName, setArtistName] = useState(app.profile?.name || '');
  const [genres, setGenres] = useState(['V-Pop', 'Indie Việt']);
  const [bio, setBio] = useState('');
  const [socialUrl, setSocialUrl] = useState('');
  const [verifyMethod, setVerifyMethod] = useState('identity_doc');
  const [docRef, setDocRef] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [copyrightDeclared, setCopyrightDeclared] = useState(false);
  const [submittedApp, setSubmittedApp] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const genrePool = ['V-Pop', 'Indie Việt', 'Ballad', 'Rap / Hip-Hop', 'R&B', 'Acoustic', 'Rock', 'EDM', 'Lo-Fi'];
  const toggleGenre = g => setGenres(prev => prev.includes(g) ? prev.filter(x => x !== g) : [...prev, g]);

  const submit = async e => {
    e.preventDefault();
    if (!acceptedTerms || !copyrightDeclared) {
      setError('Vui lòng đồng ý điều khoản Creator và cam kết bản quyền.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      if (!app.session || app.session.demo) {
        setError('Hãy đăng nhập tài khoản thật trước khi gửi đơn đăng ký Creator.');
        return;
      }
      const data = await apiRequest('/creator/applications', {
        method: 'POST',
        body: {
          artist_name: artistName.trim(),
          genres,
          bio: bio.trim(),
          social_links: socialUrl.trim() ? { primary: socialUrl.trim() } : {},
          verification_method: verifyMethod,
          identity_doc_ref: (docRef || socialUrl).trim(),
          accepted_terms: true,
          copyright_declared: true,
        },
      });
      setSubmittedApp(data);
    } catch (err) {
      setError(
        err?.status === 401
          ? 'Hãy đăng nhập tài khoản trước khi gửi đơn đăng ký Creator.'
          : err?.message || 'Không thể gửi đơn đăng ký lúc này. Vui lòng thử lại.',
      );
    } finally {
      setBusy(false);
    }
  };

  if (submittedApp) {
    return (
      <div className="h-dvh overflow-y-auto bg-sonara-base text-sonara-text flex items-center justify-center p-4">
        <div className="ui-panel max-w-lg w-full text-center space-y-5 py-8">
          <Clock size={44} className="mx-auto text-[#E5383B]" />
          <div className="space-y-2">
            <h1 className="text-[24px] font-bold">Hồ sơ đang chờ xét duyệt</h1>
            <p className="text-[14px] text-sonara-secondary">
              Đơn đăng ký nghệ sĩ <strong>{submittedApp.artist_name}</strong> đã được ghi nhận. Thời gian ước tính: <strong>24–48 giờ làm việc</strong>.
            </p>
          </div>
          <div className="ui-actions justify-center pt-2">
            <Link to="/" className="ui-button ui-button-secondary">Về trang nghe nhạc</Link>
            {(app.session?.role === 'creator' || app.session?.role === 'admin') && (
              <button type="button" onClick={() => navigate('/creator')} className="ui-button">
                Mở Creator Studio
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-dvh overflow-y-auto bg-sonara-base text-sonara-text py-8 px-4">
      <div className="max-w-2xl mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <Link to="/" className="inline-flex items-center gap-2 text-[13px] text-sonara-secondary hover:text-sonara-text">
            <ArrowLeft size={16} /> Về trang nghe nhạc
          </Link>
          <SonaraWordmark size="sm" suffix="CREATOR" />
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between text-[12px] text-sonara-secondary font-mono">
            <span>Bước {step} / 4</span>
            <Link to="/creator/claim" className="ui-text-link">Đã có hồ sơ nghệ sĩ trên catalog? Nhận quyền tại đây</Link>
          </div>
          <div className="grid grid-cols-4 gap-2">
            {[1, 2, 3, 4].map(n => <div key={n} className={`h-1.5 rounded-full ${n <= step ? 'bg-[#E5383B]' : 'bg-sonara-elevated'}`} />)}
          </div>
        </div>

        <form onSubmit={submit} className="ui-panel space-y-5">
          {step === 1 && (
            <>
              <h1 className="text-[24px] font-bold">Phát hành âm nhạc trên Sonara</h1>
              <p className="text-[14px] text-sonara-secondary leading-relaxed">
                Đưa ca khúc của bạn đến hàng trăm nghìn người nghe Việt, gắn lời đồng bộ Karaoke và xuất hiện trong kết quả tìm kiếm bằng giai điệu Hum to Search.
              </p>
              <ul className="space-y-2.5 text-[14px]">
                <li className="flex items-center gap-2"><CheckCircle2 size={16} className="text-sonara-success" /> Chủ động tải lên WAV, FLAC, MP3 và lên lịch phát hành.</li>
                <li className="flex items-center gap-2"><CheckCircle2 size={16} className="text-sonara-success" /> Thống kê lượt nghe, nguồn khám phá và đoạn giai điệu được hum nhiều nhất.</li>
                <li className="flex items-center gap-2"><CheckCircle2 size={16} className="text-sonara-success" /> Quản lý nhiều hồ sơ nghệ sĩ và phân quyền nhóm cộng tác.</li>
              </ul>
              <button type="button" onClick={() => setStep(2)} className="ui-button">Bắt đầu đăng ký</button>
            </>
          )}

          {step === 2 && (
            <>
              <h2 className="text-[20px] font-bold">Thông tin nghệ sĩ</h2>
              <label className="ui-label">Nghệ danh / Tên nhóm nhạc<input required className="ui-field" value={artistName} onChange={e => setArtistName(e.target.value)} placeholder="VD: Trần Minh Khôi" /></label>
              <div className="space-y-2">
                <span className="text-[13px] font-medium text-sonara-secondary">Thể loại chính</span>
                <div className="flex flex-wrap gap-2">
                  {genrePool.map(g => (
                    <button key={g} type="button" aria-pressed={genres.includes(g)} onClick={() => toggleGenre(g)} className="ui-chip text-[12px]">{g}</button>
                  ))}
                </div>
              </div>
              <label className="ui-label">Giới thiệu ngắn<textarea className="ui-field" value={bio} onChange={e => setBio(e.target.value)} placeholder="Phong cách âm nhạc, thành phố hoạt động…" /></label>
              <label className="ui-label">Liên kết mạng xã hội / YouTube / Spotify<input type="url" className="ui-field" value={socialUrl} onChange={e => setSocialUrl(e.target.value)} placeholder="https://…" /></label>
              <div className="flex justify-between">
                <button type="button" onClick={() => setStep(1)} className="ui-button ui-button-secondary">Quay lại</button>
                <button type="button" disabled={!artistName.trim()} onClick={() => setStep(3)} className="ui-button">Tiếp tục</button>
              </div>
            </>
          )}

          {step === 3 && (
            <>
              <h2 className="text-[20px] font-bold">Xác minh danh tính</h2>
              <div className="grid sm:grid-cols-2 gap-3">
                {[
                  { id: 'identity_doc', label: 'Giấy tờ tùy thân (CCCD / Hộ chiếu)' },
                  { id: 'social_link', label: 'Xác nhận qua kênh mạng xã hội chính chủ' },
                ].map(m => (
                  <label key={m.id} className="p-3 rounded-[10px] border border-sonara-border flex items-center gap-2.5 cursor-pointer">
                    <input type="radio" name="verify" checked={verifyMethod === m.id} onChange={() => setVerifyMethod(m.id)} className="accent-[#E5383B]" />
                    <span className="text-[13px] font-medium">{m.label}</span>
                  </label>
                ))}
              </div>
              <label className="ui-label">
                {verifyMethod === 'identity_doc' ? 'Tải ảnh CCCD (mặt trước che số) hoặc mã tài liệu' : 'Đường dẫn bài đăng xác nhận chính chủ'}
                <input className="ui-field" value={docRef} onChange={e => setDocRef(e.target.value)} placeholder={verifyMethod === 'identity_doc' ? 'VD: CCCD_MinhKhoi_2026.jpg' : 'https://facebook.com/...'} />
              </label>
              <div className="flex justify-between">
                <button type="button" onClick={() => setStep(2)} className="ui-button ui-button-secondary">Quay lại</button>
                <button type="button" onClick={() => setStep(4)} className="ui-button">Tiếp tục</button>
              </div>
            </>
          )}

          {step === 4 && (
            <>
              <h2 className="text-[20px] font-bold">Điều khoản & Khai báo bản quyền</h2>
              <label className="flex items-start gap-2.5 text-[13px] text-sonara-secondary cursor-pointer">
                <input type="checkbox" checked={acceptedTerms} onChange={e => setAcceptedTerms(e.target.checked)} className="accent-[#E5383B] mt-1" />
                <span>Tôi đồng ý với Điều khoản dành cho Nhà sáng tạo âm nhạc Sonara.</span>
              </label>
              <label className="flex items-start gap-2.5 text-[13px] text-sonara-secondary cursor-pointer">
                <input type="checkbox" checked={copyrightDeclared} onChange={e => setCopyrightDeclared(e.target.checked)} className="accent-[#E5383B] mt-1" />
                <span>Tôi cam kết sở hữu bản quyền gốc hoặc có giấy phép phát hành hợp pháp cho toàn bộ âm thanh tải lên.</span>
              </label>
              {error && <div className="ui-error"><AlertTriangle size={16} /><span>{error}</span></div>}
              <div className="flex justify-between">
                <button type="button" onClick={() => setStep(3)} className="ui-button ui-button-secondary">Quay lại</button>
                <button type="submit" disabled={busy} className="ui-button">{busy ? 'Đang gửi đơn…' : 'Gửi hồ sơ xét duyệt'}</button>
              </div>
            </>
          )}
        </form>
      </div>
    </div>
  );
}

export function ArtistClaimPage() {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [selected, setSelected] = useState(null);
  const [evidence, setEvidence] = useState('');
  const [evidenceUrl, setEvidenceUrl] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const search = async e => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const rows = await apiRequest(`/creator/claims/search?q=${encodeURIComponent(query)}`);
      setResults(Array.isArray(rows) ? rows : []);
    } catch (err) {
      setResults([]);
      setError(err?.message || 'Không tra cứu được danh sách nghệ sĩ. Hãy đăng nhập và thử lại.');
    } finally {
      setBusy(false);
    }
  };

  const submitClaim = async e => {
    e.preventDefault();
    if (!selected || busy) return;
    setError('');
    setBusy(true);
    try {
      await apiRequest('/creator/claims', {
        method: 'POST',
        body: { artist_id: selected.id, evidence_note: evidence.trim(), evidence_url: evidenceUrl.trim() },
      });
      setSubmitted(true);
    } catch (err) {
      setError(err?.message || 'Không thể gửi yêu cầu nhận quyền hồ sơ.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="h-dvh overflow-y-auto bg-sonara-base text-sonara-text py-8 px-4">
      <div className="max-w-2xl mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <Link to="/" className="ui-text-link"><ArrowLeft size={16} /> Về trang nghe nhạc</Link>
          <SonaraWordmark size="sm" suffix="CLAIM" />
        </div>
        <h1 className="text-[26px] font-bold">Nhận quyền hồ sơ nghệ sĩ có sẵn</h1>

        {submitted ? (
          <div className="ui-panel space-y-4">
            <CheckCircle2 size={32} className="text-sonara-success" />
            <h2 className="text-[18px] font-bold">Đã gửi yêu cầu nhận quyền</h2>
            <p className="text-[14px] text-sonara-secondary">Đội ngũ kiểm duyệt sẽ đối chiếu bằng chứng sở hữu của bạn cho hồ sơ <strong>{selected?.name}</strong>.</p>
            <Link to="/creator/onboarding" className="ui-button">Quay lại trang đăng ký Creator</Link>
          </div>
        ) : (
          <div className="ui-panel space-y-5">
            <form onSubmit={search} className="flex gap-2">
              <div className="relative flex-1">
                <Search size={16} className="absolute left-3 top-3.5 text-sonara-subtext" />
                <input className="ui-field pl-9" value={query} onChange={e => setQuery(e.target.value)} placeholder="Tìm tên nghệ sĩ trong catalog Sonara…" />
              </div>
              <button type="submit" disabled={busy} className="ui-button">{busy ? 'Đang tìm…' : 'Tìm'}</button>
            </form>
            {error && <div className="ui-error"><AlertTriangle size={16} /><span>{error}</span></div>}

            {results.length > 0 && (
              <div className="divide-y divide-sonara-border border border-sonara-border rounded-[10px]">
                {results.map(a => (
                  <div key={a.id} className="flex items-center justify-between p-3">
                    <div>
                      <p className="font-semibold text-[14px]">{a.name}</p>
                      <p className="text-[12px] text-sonara-secondary">{a.claimed ? 'Đã có chủ sở hữu' : 'Chưa có người quản lý'}</p>
                    </div>
                    <button type="button" disabled={a.claimed} onClick={() => setSelected(a)} className="ui-button ui-button-secondary text-[12px]">
                      {selected?.id === a.id ? 'Đang chọn' : 'Chọn hồ sơ'}
                    </button>
                  </div>
                ))}
              </div>
            )}

            {selected && (
              <form onSubmit={submitClaim} className="space-y-4 pt-3 border-t border-sonara-border">
                <h3 className="font-bold text-[15px]">Xác nhận quyền sở hữu cho: {selected.name}</h3>
                <label className="ui-label">Liên kết bằng chứng (kênh YouTube/Spotify/Distributor chính thức)<input type="url" required className="ui-field" value={evidenceUrl} onChange={e => setEvidenceUrl(e.target.value)} placeholder="https://…" /></label>
                <label className="ui-label">Ghi chú đối chiếu<textarea required className="ui-field" value={evidence} onChange={e => setEvidence(e.target.value)} placeholder="Mô tả quyền quản lý bản phát hành hoặc email nhà phân phối…" /></label>
                <button type="submit" disabled={busy} className="ui-button">{busy ? 'Đang gửi…' : 'Gửi yêu cầu nhận quyền'}</button>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function CreatorLayout() {
  const app = useAppStore();
  const light = useThemeStore(s => s.resolved === 'light');
  const toggleTheme = useThemeStore(s => s.toggle);
  const location = useLocation();
  const [navOpen, setNavOpen] = useState(false);
  const [artists, setArtists] = useState([]);
  const [activeArtistId, setActiveArtistId] = useState('');
  const hasCreatorAccess = Boolean(
    app.session && !app.session.demo && ['creator', 'admin'].includes(app.session.role),
  );

  useEffect(() => {
    if (!hasCreatorAccess) return;
    apiRequest('/creator/artists')
      .then(list => {
        if (Array.isArray(list)) {
          setArtists(list);
          if (list.length) setActiveArtistId(prev => (list.some(a => a.id === prev) ? prev : list[0].id));
        }
      })
      .catch(() => {});
  }, [hasCreatorAccess]);

  if (!app.session || app.session.demo) {
    return <Navigate to={`/login?next=${encodeURIComponent(location.pathname)}`} replace />;
  }

  if (!hasCreatorAccess) {
    return (
      <div className="h-dvh overflow-y-auto bg-sonara-base text-sonara-text flex items-center justify-center p-4">
        <div className="ui-panel max-w-lg w-full text-center space-y-4 py-8">
          <ShieldAlert size={40} className="mx-auto text-[#E5383B]" />
          <h1 className="text-[22px] font-bold">Chưa kích hoạt quyền Nhà sáng tạo</h1>
          <p className="text-[14px] text-sonara-secondary">
            Khu vực Creator Studio chỉ dành cho tài khoản Nhà sáng tạo đã được duyệt hoặc Quản trị viên. Bạn có thể gửi đơn đăng ký mới hoặc nhận quyền hồ sơ nghệ sĩ có sẵn.
          </p>
          <div className="ui-actions justify-center pt-2">
            <Link to="/creator/onboarding" className="ui-button">Đăng ký làm Creator</Link>
            <Link to="/creator/claim" className="ui-button ui-button-secondary">Nhận quyền hồ sơ</Link>
            <Link to="/" className="ui-button ui-button-secondary">Về trang nghe nhạc</Link>
          </div>
        </div>
      </div>
    );
  }

  const activeArtist = artists.find(a => a.id === activeArtistId) || artists[0] || { id: '', name: app.profile?.name || 'Creator', my_role: 'owner' };

  return (
    <CreatorCtx.Provider value={{ artists, activeArtist, setActiveArtistId }}>
      <div className="h-screen w-full flex bg-sonara-base text-sonara-text overflow-hidden">
        {navOpen && <button type="button" className="fixed inset-0 bg-black/60 z-40 lg:hidden" onClick={() => setNavOpen(false)} aria-label="Đóng menu" />}

        <aside className={`w-60 shrink-0 bg-sonara-surface border-r border-sonara-border flex flex-col justify-between z-50 fixed inset-y-0 left-0 lg:static transition-transform ${navOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}`}>
          <div className="flex flex-col flex-1 min-h-0 p-3 space-y-4">
            <div className="flex items-center justify-between px-2 pt-1">
              <Link to="/creator"><SonaraWordmark size="sm" suffix="STUDIO" /></Link>
              <button type="button" className="lg:hidden p-1.5" onClick={() => setNavOpen(false)}><X size={18} /></button>
            </div>

            {/* Artist Profile Switcher */}
            <div className="px-1">
              <label className="text-[11px] font-semibold uppercase tracking-[0.06em] text-sonara-subtext block mb-1">Hồ sơ đang quản lý</label>
              <div className="relative">
                <select
                  aria-label="Chọn hồ sơ nghệ sĩ"
                  value={activeArtistId}
                  onChange={e => setActiveArtistId(e.target.value)}
                  className="ui-field py-2 pr-8 text-[13px] font-medium appearance-none"
                >
                  {artists.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
                <ChevronDown size={14} className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none text-sonara-subtext" />
              </div>
            </div>

            <nav aria-label="Điều hướng Creator Studio" className="flex-1 overflow-y-auto space-y-0.5">
              {navItems.map(item => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  onClick={() => setNavOpen(false)}
                  className={({ isActive }) =>
                    `flex items-center gap-3 px-3 min-h-[42px] rounded-[10px] text-[13px] font-medium transition-colors ${
                      isActive ? 'bg-sonara-elevated text-sonara-text font-semibold' : 'text-sonara-secondary hover:text-sonara-text hover:bg-sonara-elevated/60'
                    }`
                  }
                >
                  {({ isActive }) => (
                    <>
                      <item.icon size={17} strokeWidth={1.5} className={isActive ? 'text-[#E5383B]' : ''} />
                      <span>{item.label}</span>
                    </>
                  )}
                </NavLink>
              ))}
            </nav>
          </div>

          <div className="p-3 border-t border-sonara-border">
            <Link to="/" className="ui-button ui-button-secondary w-full text-[13px]">
              <ArrowLeft size={15} /> Về trang nghe nhạc
            </Link>
          </div>
        </aside>

        <div className="flex-1 min-w-0 flex flex-col h-full overflow-hidden">
          <header className="h-14 px-4 sm:px-6 border-b border-sonara-border bg-sonara-base flex items-center justify-between shrink-0">
            <div className="flex items-center gap-3">
              <button type="button" onClick={() => setNavOpen(true)} className="lg:hidden p-2 rounded-[8px] hover:bg-sonara-elevated" aria-label="Mở menu">
                <Menu size={19} />
              </button>
              <span className="text-[13px] text-sonara-secondary">Creator Studio · <strong className="text-sonara-text">{activeArtist?.name}</strong></span>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={toggleTheme} className="ui-icon-button" aria-label="Đổi giao diện sáng tối">
                {light ? <Moon size={17} /> : <Sun size={17} />}
              </button>
              <Link to="/creator/upload" className="ui-button min-h-[38px] py-1.5 px-3.5 text-[13px]">
                <Upload size={14} /> Tải bài hát mới
              </Link>
            </div>
          </header>

          <main className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6">
            <Outlet />
          </main>
        </div>
      </div>
    </CreatorCtx.Provider>
  );
}

export default function CreatorApp() {
  return (
    <Routes>
      <Route path="onboarding" element={<CreatorOnboarding />} />
      <Route path="claim" element={<ArtistClaimPage />} />
      <Route element={<CreatorLayout />}>
        <Route index element={<CreatorOverview />} />
        <Route path="tracks" element={<CreatorTracks />} />
        <Route path="tracks/:id" element={<CreatorTrackDetail />} />
        <Route path="albums" element={<CreatorAlbums />} />
        <Route path="upload" element={<CreatorUpload />} />
        <Route path="analytics" element={<CreatorAnalytics />} />
        <Route path="profile" element={<CreatorProfilePage />} />
        <Route path="reports" element={<CreatorReports />} />
        <Route path="revenue" element={<CreatorRevenue />} />
        <Route path="settings" element={<CreatorSettings />} />
        <Route path="*" element={<Navigate to="/creator" replace />} />
      </Route>
    </Routes>
  );
}
