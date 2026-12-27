import React, { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { Home, Search, Mic, Library, User, Play, Pause } from 'lucide-react';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';
import { BottomPlayer } from './BottomPlayer';
import { LyricsDrawer } from '../features/player/LyricsDrawer';
import { QueueDrawer } from '../features/player/QueueDrawer';
import { FullscreenPlayer } from '../features/player/FullscreenPlayer';
import { HumModal } from '../features/hum/HumModal';
import { Toast } from '../components/ui/Toast';
import { useAudioEngine } from '../hooks/useAudioEngine';
import { usePlayerStore } from '../context/usePlayerStore';
import { AppDialogs } from '../components/ui/AppDialogs';
import { LoadingState, NetworkState, ScreenErrorBoundary } from '../components/ui/Screen';
import { useAppStore } from '../context/useAppStore';
import { useMediaImportSync } from '../hooks/useMediaImportSync';
import { AudioPreparation } from '../features/player/AudioPreparation';
import { useTestLibrary } from '../hooks/useTestLibrary';

function MobileBottomNavAndMiniPlayer() {
  const currentSong = usePlayerStore(s => s.currentSong);
  const isPlaying = usePlayerStore(s => s.isPlaying);
  const togglePlay = usePlayerStore(s => s.togglePlay);
  const toggleFullscreen = usePlayerStore(s => s.toggleFullscreenPlayer);
  const toggleHumModal = usePlayerStore(s => s.toggleHumModal);
  const currentTime = usePlayerStore(s => s.currentTime);
  const duration = usePlayerStore(s => s.duration);
  const touchStartY = useRef(null);

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <div className="md:hidden shrink-0 bg-sonara-surface border-t border-sonara-border z-30">
      {/* Mini Player sitting above mobile tab bar; swipe up opens FullscreenPlayer */}
      {currentSong && (
        <div
          onTouchStart={e => { touchStartY.current = e.touches[0].clientY; }}
          onTouchEnd={e => {
            if (touchStartY.current !== null && touchStartY.current - e.changedTouches[0].clientY > 36) {
              toggleFullscreen(true);
            }
            touchStartY.current = null;
          }}
          className="relative flex items-center gap-3 px-3 h-14 border-b border-sonara-border bg-sonara-elevated"
        >
          <div className="absolute top-0 left-0 right-0 h-[2px] bg-sonara-track">
            <div className="h-full bg-[#E5383B]" style={{ width: `${progressPct}%` }} />
          </div>
          <button
            type="button"
            onClick={() => toggleFullscreen(true)}
            className="flex items-center gap-2.5 flex-1 min-w-0 text-left"
            aria-label="Mở trình phát toàn màn hình"
          >
            <img src={currentSong.coverUrl || '/images/catalog-placeholder.svg'} alt="" className="w-10 h-10 rounded-[6px] object-cover shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-semibold truncate">{currentSong.title}</p>
              <p className="text-[11px] text-sonara-secondary truncate">{currentSong.artist}</p>
            </div>
          </button>
          <button
            type="button"
            onClick={togglePlay}
            aria-label={isPlaying ? 'Tạm dừng' : 'Phát'}
            className="w-10 h-10 rounded-full bg-[#E5383B] text-white flex items-center justify-center shrink-0"
          >
            {isPlaying ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" className="ml-0.5" />}
          </button>
        </div>
      )}

      {/* 5-Tab Bottom Bar */}
      <nav aria-label="Điều hướng di động" className="grid grid-cols-5 items-center h-[60px] px-1">
        <NavLink to="/" end className={({ isActive }) => `flex flex-col items-center justify-center gap-1 text-[10px] font-medium ${isActive ? 'text-[#E5383B]' : 'text-sonara-secondary'}`}>
          <Home size={19} strokeWidth={1.5} />
          <span>Trang chủ</span>
        </NavLink>
        <NavLink to="/search" className={({ isActive }) => `flex flex-col items-center justify-center gap-1 text-[10px] font-medium ${isActive ? 'text-[#E5383B]' : 'text-sonara-secondary'}`}>
          <Search size={19} strokeWidth={1.5} />
          <span>Tìm kiếm</span>
        </NavLink>
        <div className="flex items-center justify-center">
          <button
            type="button"
            onClick={() => toggleHumModal(true)}
            aria-label="Mở Hum to Search"
            className="w-12 h-12 rounded-full bg-[#E5383B] hover:bg-[#F04F52] text-white flex items-center justify-center -mt-3 border-2 border-sonara-base"
          >
            <Mic size={20} strokeWidth={1.75} />
          </button>
        </div>
        <NavLink to="/library" className={({ isActive }) => `flex flex-col items-center justify-center gap-1 text-[10px] font-medium ${isActive ? 'text-[#E5383B]' : 'text-sonara-secondary'}`}>
          <Library size={19} strokeWidth={1.5} />
          <span>Thư viện</span>
        </NavLink>
        <NavLink to="/profile" className={({ isActive }) => `flex flex-col items-center justify-center gap-1 text-[10px] font-medium ${isActive ? 'text-[#E5383B]' : 'text-sonara-secondary'}`}>
          <User size={19} strokeWidth={1.5} />
          <span>Tôi</span>
        </NavLink>
      </nav>
    </div>
  );
}

export function MainLayout() {
  const { seek } = useAudioEngine();
  useMediaImportSync();
  useTestLibrary();
  const isHumModalOpen = usePlayerStore(s => s.isHumModalOpen);
  const [isNavOpen, setIsNavOpen] = useState(false);
  const mainRef = useRef(null);
  const { pathname } = useLocation();
  const session = useAppStore(s => s.session);

  useLayoutEffect(() => { mainRef.current?.scrollTo(0, 0); }, [pathname]);
  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 1024px)');
    const closeNav = event => { if (event.matches) setIsNavOpen(false); };
    desktop.addEventListener('change', closeNav);
    return () => desktop.removeEventListener('change', closeNav);
  }, []);

  return (
    <div className="app-shell bg-sonara-base text-sonara-text">
      <div className="flex flex-1 min-h-0 overflow-hidden">
        <Sidebar isOpen={isNavOpen} onClose={() => setIsNavOpen(false)} />

        <div className="flex flex-col flex-1 min-w-0 h-full overflow-hidden relative">
          <Topbar isNavOpen={isNavOpen} onOpenNav={() => setIsNavOpen(true)} />
          <NetworkState />

          <main id="main-content" ref={mainRef} tabIndex={-1} className="page-viewport flex-1 min-h-0 overflow-y-auto p-4 sm:p-6">
            <ScreenErrorBoundary key={pathname}>
              <Suspense fallback={<LoadingState />}><Outlet key={pathname} /></Suspense>
            </ScreenErrorBoundary>

            {!session && (
              <div className="ui-guest-banner max-w-[1320px] mx-auto mt-8">
                <div>
                  <p className="font-semibold text-[14px]">Lưu lại những giai điệu bạn yêu thích</p>
                  <p className="ui-muted mt-0.5">Tạo tài khoản để đồng bộ playlist, lịch sử Hum và theo dõi nghệ sĩ Việt.</p>
                </div>
                <Link className="ui-button" to="/signup">Đăng ký miễn phí</Link>
              </div>
            )}

            <footer className="ui-footer-links max-w-[1320px] mx-auto">
              <Link to="/help">Trợ giúp</Link>
              <Link to="/legal/privacy">Quyền riêng tư</Link>
              <Link to="/legal/terms">Điều khoản sử dụng</Link>
              <Link to="/creator/onboarding">Dành cho nghệ sĩ</Link>
              <span>© 2026 Sonara</span>
            </footer>
          </main>
        </div>
      </div>

      <BottomPlayer onSeek={seek} />
      <MobileBottomNavAndMiniPlayer />
      <AudioPreparation />

      <LyricsDrawer />
      <QueueDrawer />
      <FullscreenPlayer onSeek={seek} />
      {isHumModalOpen && <HumModal />}
      <Toast />
      <AppDialogs />
    </div>
  );
}
