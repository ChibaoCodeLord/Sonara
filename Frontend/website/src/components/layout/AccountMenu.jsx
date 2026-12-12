import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { User, Settings, Crown, LogOut, ExternalLink, HelpCircle, Mic2, ShieldCheck } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { useOverlayFocus } from '../../hooks/useOverlayFocus';
import { usePlayerStore } from '../../store/usePlayerStore';

export function AccountMenu() {
  const [open, setOpen] = useState(false);
  const app = useAppStore();
  const ref = useOverlayFocus(open, () => setOpen(false));
  const role = app.session?.role || 'user';

  if (!app.session) {
    return (
      <Link to="/login" className="ui-button py-2 px-4 min-h-[40px] text-[13px]">
        Đăng nhập
      </Link>
    );
  }

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        aria-label="Mở menu tài khoản"
        aria-expanded={open}
        className="flex items-center gap-2 min-h-[44px] px-1.5 rounded-[10px] hover:bg-sonara-surface transition-colors"
        onClick={() => {
          if (!open && usePlayerStore.getState().currentSong?.provider === 'youtube') {
            usePlayerStore.getState().pause();
          }
          setOpen(!open);
        }}
      >
        <img
          src={app.profile.avatar || '/images/catalog-placeholder.svg'}
          alt=""
          className="w-8 h-8 rounded-full object-cover border border-sonara-border"
        />
        <span className="hidden xl:inline text-[13px] font-medium max-w-24 truncate">
          {app.profile.name}
        </span>
      </button>

      {open && (
        <>
          <button type="button" className="fixed inset-0 z-40 cursor-default" aria-label="Đóng menu tài khoản" onClick={() => setOpen(false)} />
          <div ref={ref} className="ui-popover" role="dialog" aria-label="Tài khoản của bạn" tabIndex={-1}>
            <div className="px-3 py-2 border-b border-sonara-border mb-1.5">
              <p className="text-[13px] font-semibold truncate">{app.profile.name}</p>
              <p className="text-[11px] text-sonara-subtext truncate">{app.session.email}</p>
            </div>
            {[
              { to: '/profile', text: 'Hồ sơ của tôi', icon: User },
              { to: '/user/me', text: 'Hồ sơ công khai', icon: ExternalLink },
              { to: '/settings', text: 'Cài đặt', icon: Settings },
              { to: '/premium', text: 'Gói Sonara Premium', icon: Crown },
              { to: '/help', text: 'Trợ giúp', icon: HelpCircle },
            ].map(item => (
              <Link key={item.to} to={item.to} className="ui-menu-item" onClick={() => setOpen(false)}>
                <item.icon size={16} strokeWidth={1.5} />
                {item.text}
              </Link>
            ))}

            {(role === 'creator' || role === 'admin') ? (
              <Link to="/creator" className="ui-menu-item" onClick={() => setOpen(false)}>
                <Mic2 size={16} strokeWidth={1.5} /> Creator Studio
              </Link>
            ) : (
              <button type="button" className="ui-menu-item" onClick={() => { setOpen(false); app.openDialog('become-creator'); }}>
                <Mic2 size={16} strokeWidth={1.5} /> Trở thành nghệ sĩ
              </button>
            )}

            {role === 'admin' && (
              <Link to="/admin" className="ui-menu-item" onClick={() => setOpen(false)}>
                <ShieldCheck size={16} strokeWidth={1.5} /> Cổng quản trị
              </Link>
            )}

            <button
              type="button"
              className="ui-menu-item border-t border-sonara-border mt-1.5 pt-2.5 text-sonara-error"
              onClick={() => { setOpen(false); app.openDialog('logout'); }}
            >
              <LogOut size={16} strokeWidth={1.5} /> Đăng xuất
            </button>
          </div>
        </>
      )}
    </div>
  );
}
