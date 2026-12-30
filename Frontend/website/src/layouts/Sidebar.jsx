import React from 'react';
import { NavLink } from 'react-router-dom';
import {
  Home, Search, Compass, TrendingUp, Library, Plus, Heart, X,
  PanelLeftClose, PanelLeftOpen, Mic2, Sparkles
} from 'lucide-react';
import { useAppStore } from '../context/useAppStore';
import { useOverlayFocus } from '../hooks/useOverlayFocus';
import { SonaraWordmark, SonaraIconMark } from '../components/brand/SonaraLogo';

export function Sidebar({ isOpen, onClose }) {
  const panelRef = useOverlayFocus(isOpen, onClose);
  const app = useAppStore();
  const collapsed = app.isSidebarCollapsed;
  const isCreator = app.session?.role === 'creator' || app.session?.role === 'admin';

  const navLinks = [
    { to: '/', label: 'Trang chủ', icon: Home, end: true },
    { to: '/search', label: 'Tìm kiếm', icon: Search },
    { to: '/browse', label: 'Khám phá', icon: Compass },
    { to: '/charts', label: 'Bảng xếp hạng', icon: TrendingUp },
    { to: '/library', label: 'Thư viện', icon: Library },
  ];

  return (
    <>
      {isOpen && <button type="button" className="nav-backdrop lg:hidden" aria-label="Đóng điều hướng" onClick={onClose} />}
      <aside
        ref={panelRef}
        id="main-navigation"
        aria-label="Điều hướng chính"
        className={`sidebar bg-sonara-surface select-none ${isOpen ? 'sidebar-open' : ''} ${collapsed ? 'sidebar-collapsed' : ''}`}
      >
        <button type="button" onClick={onClose} aria-label="Đóng menu" className="absolute right-2 top-2 p-2 lg:hidden">
          <X size={18} strokeWidth={1.5} />
        </button>

        <div className="flex flex-col flex-1 min-h-0">
          {/* Header: Wordmark + Collapse toggle */}
          <div className={`flex items-center ${collapsed ? 'justify-center px-2' : 'justify-between px-4'} pt-4 pb-3 shrink-0`}>
            <NavLink to="/" onClick={onClose} aria-label="Sonara Trang chủ" className="py-1">
              {collapsed ? <SonaraIconMark size={34} /> : <SonaraWordmark size="md" />}
            </NavLink>
            <button
              type="button"
              onClick={app.toggleSidebarCollapsed}
              aria-label={collapsed ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên'}
              title={collapsed ? 'Mở rộng' : 'Thu gọn'}
              className="hidden lg:inline-flex p-2 rounded-[8px] text-sonara-subtext hover:text-sonara-text hover:bg-sonara-elevated transition-colors"
            >
              {collapsed ? <PanelLeftOpen size={17} strokeWidth={1.5} /> : <PanelLeftClose size={17} strokeWidth={1.5} />}
            </button>
          </div>

          {/* Primary Navigation */}
          <nav aria-label="Các mục chính" className="px-2.5 space-y-1 mb-3 shrink-0">
            {navLinks.map(item => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  onClick={onClose}
                  title={collapsed ? item.label : undefined}
                  className={({ isActive }) =>
                    `flex items-center ${collapsed ? 'justify-center px-0' : 'gap-3 px-3'} min-h-[44px] rounded-[10px] text-[14px] font-medium transition-colors ${
                      isActive
                        ? 'bg-sonara-elevated text-sonara-text font-semibold'
                        : 'text-sonara-secondary hover:text-sonara-text hover:bg-sonara-elevated/60'
                    }`
                  }
                >
                  {({ isActive }) => (
                    <>
                      <Icon size={19} strokeWidth={1.5} className={isActive ? 'text-[#E5383B]' : ''} aria-hidden="true" />
                      {!collapsed && <span className="truncate">{item.label}</span>}
                    </>
                  )}
                </NavLink>
              );
            })}
          </nav>

          {/* Playlists Section */}
          <div className="flex-1 min-h-0 flex flex-col px-2.5 py-3 border-t border-sonara-border">
            {!collapsed && (
              <div className="flex items-center justify-between px-2 mb-2 text-[11px] font-semibold text-sonara-subtext uppercase tracking-[0.08em] shrink-0">
                <span>Playlist của bạn</span>
                <button
                  type="button"
                  onClick={() => { onClose(); app.openDialog(app.session ? 'playlist-editor' : 'signin'); }}
                  className="p-1.5 hover:text-sonara-text rounded-[8px] hover:bg-sonara-elevated transition-colors"
                  title="Tạo playlist mới"
                  aria-label="Tạo playlist mới"
                >
                  <Plus size={15} strokeWidth={1.5} />
                </button>
              </div>
            )}

            <div className="flex-1 min-h-0 overflow-y-auto space-y-1">
              <NavLink
                to="/playlist/playlist_liked_songs"
                onClick={onClose}
                title={collapsed ? 'Bài hát yêu thích' : undefined}
                className={({ isActive }) =>
                  `flex items-center ${collapsed ? 'justify-center px-0' : 'gap-2.5 px-2.5'} min-h-[40px] rounded-[10px] text-[13px] transition-colors ${
                    isActive
                      ? 'bg-sonara-elevated text-sonara-text font-semibold'
                      : 'text-sonara-secondary hover:text-sonara-text hover:bg-sonara-elevated/60'
                  }`
                }
              >
                <span className="w-6 h-6 rounded-[6px] bg-[#E5383B] flex items-center justify-center text-white shrink-0">
                  <Heart size={13} fill="currentColor" strokeWidth={1.5} />
                </span>
                {!collapsed && <span className="truncate">Bài hát yêu thích</span>}
              </NavLink>

              {!collapsed && app.playlists
                .filter(pl => pl.id !== 'playlist_liked_songs' && (pl.owned || app.savedPlaylistIds.includes(pl.id)))
                .map(pl => (
                  <NavLink
                    key={pl.id}
                    to={`/playlist/${pl.id}`}
                    onClick={onClose}
                    className={({ isActive }) =>
                      `flex items-center gap-2.5 px-2.5 min-h-[38px] rounded-[10px] text-[13px] transition-colors truncate ${
                        isActive
                          ? 'bg-sonara-elevated text-sonara-text font-semibold'
                          : 'text-sonara-secondary hover:text-sonara-text hover:bg-sonara-elevated/60'
                      }`
                    }
                  >
                    <img src={pl.coverUrl || '/images/catalog-placeholder.svg'} alt="" className="w-6 h-6 rounded-[4px] object-cover shrink-0" />
                    <span className="truncate">{pl.title}</span>
                  </NavLink>
                ))}
            </div>
          </div>

          {/* Creator Portal Switcher */}
          <div className="p-2.5 border-t border-sonara-border shrink-0">
            {isCreator ? (
              <NavLink
                to="/creator"
                onClick={onClose}
                title={collapsed ? 'Creator Studio' : undefined}
                className={`flex items-center ${collapsed ? 'justify-center px-0' : 'gap-2.5 px-3'} min-h-[44px] rounded-[10px] text-[13px] font-medium bg-sonara-elevated text-sonara-text hover:border-sonara-borderLight border border-sonara-border transition-colors`}
              >
                <Mic2 size={17} strokeWidth={1.5} className="text-[#E5383B] shrink-0" />
                {!collapsed && <span className="truncate">Creator Studio</span>}
              </NavLink>
            ) : (
              <button
                type="button"
                onClick={() => { onClose(); app.openDialog('become-creator'); }}
                title={collapsed ? 'Trở thành nghệ sĩ' : undefined}
                className={`w-full flex items-center ${collapsed ? 'justify-center px-0' : 'gap-2.5 px-3'} min-h-[44px] rounded-[10px] text-[13px] font-medium text-sonara-secondary hover:text-sonara-text hover:bg-sonara-elevated transition-colors`}
              >
                <Sparkles size={16} strokeWidth={1.5} className="shrink-0" />
                {!collapsed && <span className="truncate">Trở thành nghệ sĩ</span>}
              </button>
            )}
          </div>
        </div>
      </aside>
    </>
  );
}
