import React, { useEffect, useState } from 'react';
import {
  Routes, Route, Outlet, Navigate, NavLink, Link, useLocation, useNavigate
} from 'react-router-dom';
import {
  LayoutDashboard, Music2, Users, Disc3, Tags, Flag, History, UserRound,
  Download, Activity, Settings, Menu, X, LogOut, ArrowUpRight, Sun, Moon,
  UserCheck, ListChecks, ShieldAlert, Mic, CreditCard, ToggleLeft,
  LayoutTemplate, Shield, Search
} from 'lucide-react';
import { SessionProvider, NoticeProvider, useSession, Loading, Button, ErrorBox, Field, api } from './AdminCommon';
import { api as apiCall, login, logout } from '../../services/adminService';
import { Dashboard, Tracks, TrackDetail, TrackForm, Reports, ReportDetail, AuditLogs, Account } from './MusicPages';
import { Entities, EntityDetail, Genres, UsersPage, UserDetail, Ingestion, AudioHealth, System } from './ManagementPages';
import {
  CreatorApplicationsPage, ReviewQueuePage, CreatorsDirectoryPage, DmcaPage,
  BusinessPage, FeatureFlagsPage, HomeLayoutPage, AdminMembersPage
} from './PlatformPages';
import { HumWorkbenchPage } from './HumWorkbenchPage';
import { SonaraWordmark } from '../../components/brand/SonaraLogo';
import { useThemeStore } from '../../context/useThemeStore';
import '../../styles/admin.css';

const groups = [
  ['TỔNG QUAN', [['', 'Tổng quan', LayoutDashboard]]],
  ['NỘI DUNG', [['tracks', 'Bài hát', Music2], ['artists', 'Nghệ sĩ', Users], ['albums', 'Album', Disc3], ['genres', 'Thể loại', Tags], ['home-layout', 'Trang chủ & Banner', LayoutTemplate]]],
  ['CREATOR', [['creator-applications', 'Đơn đăng ký', UserCheck, 'pending_applications'], ['review-queue', 'Hàng đợi duyệt', ListChecks, 'review_queue'], ['creators', 'Danh sách Creator', Users]]],
  ['KIỂM DUYỆT', [['reports', 'Báo cáo nội dung', Flag, 'pending_reports'], ['dmca', 'Khiếu nại DMCA', ShieldAlert, 'open_dmca']]],
  ['NGƯỜI DÙNG', [['users', 'Người dùng', UserRound]]],
  ['AI & DỮ LIỆU', [['hum', 'Hum Search', Mic], ['ingestion', 'Nguồn dữ liệu', Download], ['audio-health', 'Chất lượng audio', Activity]]],
  ['KINH DOANH', [['business', 'Premium & Giao dịch', CreditCard]]],
  ['HỆ THỐNG', [['audit-logs', 'Nhật ký thao tác', History], ['feature-flags', 'Cờ tính năng', ToggleLeft], ['admins', 'Quản trị viên (RBAC)', Shield], ['system', 'Trạng thái hệ thống', Settings]]],
];

function CommandPalette({ open, onClose }) {
  const [query, setQuery] = useState('');
  const navigate = useNavigate();
  if (!open) return null;

  const flat = groups.flatMap(([g, items]) => items.map(([path, label]) => ({ group: g, to: '/admin' + (path ? '/' + path : ''), label })));
  const matches = flat.filter(item => `${item.group} ${item.label}`.toLowerCase().includes(query.toLowerCase()));

  return (
    <div className="ad-cmd-backdrop" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="ad-cmd-modal" role="dialog" aria-modal="true" aria-label="Tìm kiếm nhanh quản trị">
        <div className="ad-cmd-input-row">
          <Search size={17} />
          <input
            autoFocus
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Đi tới màn hình quản trị hoặc gõ từ khóa… (ESC để đóng)"
          />
          <button type="button" onClick={onClose} aria-label="Đóng"><X size={16} /></button>
        </div>
        <div className="ad-cmd-list">
          {matches.map(m => (
            <button
              key={m.to}
              type="button"
              onClick={() => { navigate(m.to); onClose(); }}
              className="ad-cmd-item"
            >
              <span>{m.label}</span>
              <small>{m.group}</small>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function Login() {
  const { user, loading } = useSession();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [needs2fa, setNeeds2fa] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  if (loading) return <Loading />;
  if (user?.role === 'admin') return <Navigate to="/admin" replace />;

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await login(email, password, needs2fa ? otp : undefined);
      if (res?.requires_2fa) {
        setNeeds2fa(true);
      } else {
        navigate('/admin', { replace: true });
      }
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="ad-login">
      <div className="ad-login-art">
        <Link to="/" className="ad-brand"><SonaraWordmark size="md" suffix="ADMIN" /></Link>
        <div>
          <p className="ad-eyebrow">CỔNG QUẢN TRỊ SONARA</p>
          <h1>Vận hành hệ thống.<br />Kiểm soát chất lượng.</h1>
          <p>Quản lý thư viện âm nhạc, xét duyệt Creator, giám sát AI Hum Search và bảo vệ bản quyền.</p>
        </div>
        <small>Sonara · Hệ thống quản trị nội bộ</small>
      </div>
      <div className="ad-login-form">
        <form onSubmit={submit}>
          <p className="ad-eyebrow">SONARA ADMIN</p>
          <h2>{needs2fa ? 'Xác thực 2 lớp (2FA)' : 'Đăng nhập quản trị'}</h2>
          <p>{needs2fa ? 'Nhập mã xác thực 6 chữ số từ ứng dụng bảo mật của bạn.' : 'Dùng tài khoản quản trị đã được cấp quyền.'}</p>
          <ErrorBox error={error} />
          {!needs2fa ? (
            <>
              <Field label="Email"><input type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} /></Field>
              <Field label="Mật khẩu"><input type="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} /></Field>
            </>
          ) : (
            <Field label="Mã 2FA (6 số)"><input inputMode="numeric" pattern="\d{6}" maxLength={6} required value={otp} onChange={e => setOtp(e.target.value)} placeholder="000000" /></Field>
          )}
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? 'Đang xác minh…' : needs2fa ? 'Xác nhận mã 2FA' : 'Đăng nhập quản trị'}
          </Button>
          <Link className="ad-text-link" to="/">Quay lại trang nghe nhạc <ArrowUpRight size={14} /></Link>
        </form>
      </div>
    </main>
  );
}

function Layout() {
  const { user, loading } = useSession();
  const [open, setOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [badges, setBadges] = useState({});
  const [error, setError] = useState(null);
  const light = useThemeStore(s => s.resolved === 'light');
  const toggleTheme = useThemeStore(s => s.toggle);
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    const onKey = e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen(v => !v);
      } else if (e.key === 'Escape') {
        setCmdOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (user?.role === 'admin') {
      Promise.all([
        apiCall('/admin/dashboard-stats').catch(() => ({})),
        apiCall('/admin/overview?dataset=current').catch(() => ({})),
      ]).then(([d, ov]) => {
        setBadges({ ...d, pending_reports: ov?.pending_reports || 0 });
      });
    }
  }, [user?.role, location.pathname]);

  if (loading) return <Loading />;
  if (!user) return <Navigate to="/admin/login" replace state={{ from: location.pathname }} />;
  if (user.role !== 'admin') return <div className="ad-content"><h1>Không có quyền quản trị</h1><Link to="/">Về trang nghe nhạc</Link></div>;

  const title = groups.flatMap(g => g[1]).find(([p]) => p && location.pathname.startsWith('/admin/' + p))?.[1] || 'Tổng quan';

  return (
    <div className={'ad-shell ' + (light ? 'ad-light' : '')}>
      <a href="#admin-content" className="ad-skip">Đến nội dung chính</a>
      {open && <button className="ad-nav-backdrop" aria-label="Đóng menu" onClick={() => setOpen(false)} />}

      <aside className={'ad-sidebar ' + (open ? 'open' : '')}>
        <Link to="/admin" className="ad-brand"><SonaraWordmark size="sm" suffix="ADMIN" /></Link>
        <Button className="ad-mobile-close" aria-label="Đóng menu" onClick={() => setOpen(false)}><X /></Button>

        <nav aria-label="Điều hướng quản trị">
          {groups.map(([label, links]) => (
            <div className="ad-nav-group" key={label}>
              <p>{label}</p>
              {links.map(([path, text, Icon, badgeKey]) => {
                const count = badgeKey ? Number(badges[badgeKey] || 0) : 0;
                return (
                  <NavLink end={!path} key={path} to={'/admin' + (path ? '/' + path : '')} onClick={() => setOpen(false)}>
                    <Icon size={17} />
                    <span className="flex-1 truncate">{text}</span>
                    {count > 0 && <span className="ad-nav-badge">{count}</span>}
                  </NavLink>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="ad-sidebar-bottom">
          <Link to="/" className="ad-text-link">Mở trang nghe nhạc <ArrowUpRight size={15} /></Link>
          <Link to="/admin/account" className="ad-profile">
            <span>{(user.name || 'A')[0].toUpperCase()}</span>
            <div><strong>{user.name || 'Quản trị viên'}</strong><small>{user.admin_tier || 'super_admin'}</small></div>
          </Link>
        </div>
      </aside>

      <div className="ad-workspace">
        <header className="ad-topbar">
          <div>
            <Button className="ad-menu" aria-label="Mở menu" onClick={() => setOpen(true)}><Menu size={20} /></Button>
            <span>Quản trị</span><span className="ad-divider">/</span><strong>{title}</strong>
          </div>
          <div>
            <Button onClick={() => setCmdOpen(true)} title="Tìm nhanh (Ctrl+K)"><Search size={15} /><span>Tìm nhanh (Ctrl+K)</span></Button>
            <Button aria-label="Đổi giao diện sáng tối" onClick={toggleTheme}>{light ? <Moon size={17} /> : <Sun size={17} />}</Button>
            <Button onClick={async () => { try { await logout(); navigate('/admin/login', { replace: true }); } catch (e) { setError(e); } }}><LogOut size={15} /><span>Đăng xuất</span></Button>
          </div>
        </header>
        <main id="admin-content" className="ad-content" tabIndex={-1}>
          <ErrorBox error={error} />
          <Outlet />
        </main>
        <footer className="ad-footer">Sonara Admin <span>Cổng điều hành nền tảng âm nhạc</span></footer>
      </div>

      <CommandPalette open={cmdOpen} onClose={() => setCmdOpen(false)} />
    </div>
  );
}

export default function AdminApp() {
  return (
    <div className="ad-root">
      <SessionProvider>
        <NoticeProvider>
          <Routes>
            <Route path="login" element={<Login />} />
            <Route element={<Layout />}>
              <Route index element={<Dashboard />} />
              <Route path="tracks" element={<Tracks />} />
              <Route path="tracks/new" element={<TrackForm />} />
              <Route path="tracks/:id" element={<TrackDetail />} />
              <Route path="tracks/:id/edit" element={<TrackForm />} />
              <Route path="artists" element={<Entities kind="artists" />} />
              <Route path="artists/:id" element={<EntityDetail key="artists" kind="artists" />} />
              <Route path="albums" element={<Entities kind="albums" />} />
              <Route path="albums/:id" element={<EntityDetail key="albums" kind="albums" />} />
              <Route path="genres" element={<Genres />} />
              <Route path="home-layout" element={<HomeLayoutPage />} />
              <Route path="creator-applications" element={<CreatorApplicationsPage />} />
              <Route path="review-queue" element={<ReviewQueuePage />} />
              <Route path="creators" element={<CreatorsDirectoryPage />} />
              <Route path="reports" element={<Reports />} />
              <Route path="reports/:id" element={<ReportDetail />} />
              <Route path="dmca" element={<DmcaPage />} />
              <Route path="users" element={<UsersPage />} />
              <Route path="users/:id" element={<UserDetail />} />
              <Route path="hum" element={<HumWorkbenchPage />} />
              <Route path="ingestion" element={<Ingestion />} />
              <Route path="audio-health" element={<AudioHealth />} />
              <Route path="business" element={<BusinessPage />} />
              <Route path="audit-logs" element={<AuditLogs />} />
              <Route path="feature-flags" element={<FeatureFlagsPage />} />
              <Route path="admins" element={<AdminMembersPage />} />
              <Route path="system" element={<System />} />
              <Route path="account" element={<Account />} />
              <Route path="*" element={<div><h1>Không tìm thấy màn hình</h1><Link to="/admin">Về tổng quan</Link></div>} />
            </Route>
          </Routes>
        </NoticeProvider>
      </SessionProvider>
    </div>
  );
}
