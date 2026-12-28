import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Search, Mic, Bell, Menu } from 'lucide-react';
import { usePlayerStore } from '../context/usePlayerStore';
import { useAppStore } from '../context/useAppStore';
import { AccountMenu } from './AccountMenu';
import { useCatalogEntities } from '../hooks/useCatalogEntities';
import { ThemeToggle } from '../components/ui/ThemeControl';

export function Topbar({ isNavOpen, onOpenNav }) {
  const { tracks: songsData, artists: artistsData } = useCatalogEntities();
  const navigate = useNavigate();
  const toggleHumModal = usePlayerStore(s => s.toggleHumModal);
  const openDialog = useAppStore(s => s.openDialog);
  const notifications = useAppStore(s => s.notifications);
  const addSearchHistory = useAppStore(s => s.addSearchHistory);
  const [searchTerm, setSearchTerm] = useState('');
  const [focused, setFocused] = useState(false);

  const suggestions = searchTerm.trim()
    ? [
        ...songsData
          .filter(s => `${s.title} ${s.artist}`.toLowerCase().includes(searchTerm.trim().toLowerCase()))
          .slice(0, 4)
          .map(s => ({ label: s.title, sub: s.artist, query: s.title })),
        ...artistsData
          .filter(a => a.name.toLowerCase().includes(searchTerm.trim().toLowerCase()))
          .slice(0, 2)
          .map(a => ({ label: a.name, sub: 'Nghệ sĩ', query: a.name })),
      ]
    : [];

  const handleSearchSubmit = e => {
    e.preventDefault();
    setFocused(false);
    if (searchTerm.trim()) {
      addSearchHistory(searchTerm.trim());
      navigate(`/search?q=${encodeURIComponent(searchTerm.trim())}`);
    } else {
      navigate('/search');
    }
  };

  return (
    <header className="h-16 gap-3 px-4 sm:px-6 bg-sonara-base border-b border-sonara-border flex items-center justify-between shrink-0 z-20">
      {/* Left: Navigation & Search + Prominent Hum Button */}
      <div className="flex min-w-0 items-center gap-2.5 flex-1 max-w-2xl">
        <button
          type="button"
          onClick={onOpenNav}
          aria-label="Mở menu"
          aria-expanded={isNavOpen}
          aria-controls="main-navigation"
          className="ui-icon-button lg:hidden"
        >
          <Menu size={20} strokeWidth={1.5} />
        </button>

        <div className="hidden md:flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => navigate(-1)}
            className="w-9 h-9 rounded-[10px] bg-sonara-surface hover:bg-sonara-elevated text-sonara-secondary hover:text-sonara-text flex items-center justify-center border border-sonara-border transition-colors"
            title="Quay lại"
            aria-label="Quay lại"
          >
            <ChevronLeft size={18} strokeWidth={1.5} />
          </button>
          <button
            type="button"
            onClick={() => navigate(1)}
            className="w-9 h-9 rounded-[10px] bg-sonara-surface hover:bg-sonara-elevated text-sonara-secondary hover:text-sonara-text flex items-center justify-center border border-sonara-border transition-colors"
            title="Đi tiếp"
            aria-label="Đi tiếp"
          >
            <ChevronRight size={18} strokeWidth={1.5} />
          </button>
        </div>

        <form onSubmit={handleSearchSubmit} className="relative flex-1 min-w-0" role="search">
          <Search size={16} strokeWidth={1.5} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sonara-subtext pointer-events-none" />
          <input
            type="text"
            aria-label="Tìm bài hát, nghệ sĩ, lời bài hát"
            value={searchTerm}
            onFocus={() => setFocused(true)}
            onBlur={() => setTimeout(() => setFocused(false), 150)}
            onChange={e => setSearchTerm(e.target.value)}
            placeholder="Tìm bài hát, nghệ sĩ hoặc lời…"
            className="w-full h-11 pl-10 pr-24 rounded-[10px] bg-sonara-surface border border-sonara-border focus:border-[#E5383B] focus:outline-none text-[14px] text-sonara-text placeholder:text-sonara-subtext transition-colors"
          />

          <button
            type="button"
            onClick={() => toggleHumModal(true)}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 h-8 px-2.5 rounded-[8px] bg-[#E5383B] hover:bg-[#F04F52] active:bg-[#C92C30] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 transition-colors"
            title="Ngân nga một đoạn, tìm ra bài hát"
          >
            <Mic size={14} strokeWidth={1.75} />
            <span className="hidden sm:inline">Hum</span>
          </button>

          {focused && suggestions.length > 0 && (
            <div className="absolute left-0 right-0 top-[calc(100%+6px)] rounded-[10px] bg-sonara-elevated border border-sonara-border p-1.5 z-50">
              {suggestions.map((item, idx) => (
                <button
                  key={`${item.label}-${idx}`}
                  type="button"
                  onMouseDown={() => {
                    setSearchTerm(item.query);
                    addSearchHistory(item.query);
                    navigate(`/search?q=${encodeURIComponent(item.query)}`);
                  }}
                  className="w-full flex items-center justify-between gap-3 px-3 py-2 rounded-[8px] text-left hover:bg-sonara-surface transition-colors"
                >
                  <span className="text-[13px] font-medium truncate">{item.label}</span>
                  <span className="text-[11px] text-sonara-subtext shrink-0">{item.sub}</span>
                </button>
              ))}
            </div>
          )}
        </form>
      </div>

      {/* Right: Theme, Notifications, Account */}
      <div className="flex items-center gap-1.5 shrink-0">
        <ThemeToggle />
        <button
          type="button"
          onClick={() => openDialog('notifications')}
          className="ui-icon-button relative"
          title="Thông báo"
          aria-label="Thông báo"
        >
          <Bell size={18} strokeWidth={1.5} />
          {notifications.some(item => !item.read) && (
            <span className="absolute top-2.5 right-2.5 w-2 h-2 rounded-full bg-[#E5383B]" aria-hidden="true" />
          )}
        </button>
        <AccountMenu />
      </div>
    </header>
  );
}
