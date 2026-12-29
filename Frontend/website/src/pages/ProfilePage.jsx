import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Sliders, User, Settings, Headphones, Heart, Mic, Pencil, Radio, Flame, Mic2 } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { usePlayerStore } from '../store/usePlayerStore';
import { PageHeading, SectionHeading } from '../components/ui/Screen';
import { ListeningCalendar } from '../components/ui/ListeningCalendar';
import { useDataMode } from '../utils/dataMode';
import { fetchUserStatsApi } from '../services/coreApi';

export function ProfilePage() {
  const app = useAppStore();
  const spatial = usePlayerStore(s => s.isSpatial3D);
  const karaoke = usePlayerStore(s => s.isKaraokeMode);
  const toggleSpatial = usePlayerStore(s => s.toggleSpatial3D);
  const toggleKaraoke = usePlayerStore(s => s.toggleKaraokeMode);
  const likes = usePlayerStore(s => s.likedSongIds);
  const { isFullApi } = useDataMode();
  const [sensitivity, setSensitivity] = useState(1);
  const [apiStats, setApiStats] = useState(null);

  useEffect(() => {
    if (!isFullApi || !app.session || app.session.demo) {
      setApiStats(null);
      return;
    }
    fetchUserStatsApi().then(setApiStats).catch(() => setApiStats(null));
  }, [isFullApi, app.session?.id, app.session?.demo]);

  return (
    <div className="ui-page max-w-5xl mx-auto">
      <PageHeading
        eyebrow="HỒ SƠ CÁ NHÂN"
        title={app.session ? app.profile.name : 'Tài khoản nghe nhạc'}
        description={app.session ? (app.profile.bio || 'Người nghe trên Sonara') : 'Đăng nhập để đồng bộ playlist, lịch sử Hum và theo dõi nghệ sĩ.'}
      >
        <Link className="ui-button ui-button-secondary" to="/activity"><Flame size={15} />Chuỗi nghe nhạc</Link>
        <Link className="ui-button ui-button-secondary" to="/settings"><Settings size={15} />Cài đặt</Link>
      </PageHeading>

      <div className="ui-panel flex flex-col sm:flex-row gap-5 items-center sm:items-start">
        <img className="w-24 h-24 rounded-full object-cover border border-sonara-border" src={app.profile.avatar} alt="Ảnh đại diện" />
        <div className="min-w-0 flex-1">
          <h2 className="text-[20px] font-bold">{app.session ? app.profile.name : 'Khách Sonara'}</h2>
          <p className="text-[13px] text-sonara-secondary mt-1">{app.session?.email || 'Đang dùng ở chế độ khách'}</p>
          <div className="ui-actions mt-4">
            {app.session ? (
              <>
                <button type="button" className="ui-button ui-button-secondary" onClick={() => app.openDialog('edit-profile')}><Pencil size={15} />Chỉnh sửa hồ sơ</button>
                <Link className="ui-text-link" to="/user/me">Hồ sơ công khai</Link>
                <button type="button" className="ui-button ui-button-ghost" onClick={() => app.openDialog('become-creator')}><Mic2 size={15} />Trở thành nghệ sĩ</button>
              </>
            ) : (
              <Link className="ui-button" to="/login"><User size={15} />Đăng nhập</Link>
            )}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { count: isFullApi && apiStats ? apiStats.completedListens : app.history.length, label: isFullApi && apiStats ? 'Lượt nghe hoàn tất (DB)' : 'Bài nghe gần đây', icon: Headphones },
          { count: likes.length, label: 'Bài hát yêu thích', icon: Heart },
          { count: isFullApi && apiStats ? apiStats.playlistsCount : app.playlists.filter(item => item.owned).length, label: 'Playlist của bạn', icon: Radio },
          { count: isFullApi && apiStats ? `${Number(apiStats.listeningHours || 0).toFixed(1)}h` : `${app.humHistory.length}`, label: isFullApi && apiStats ? 'Tổng giờ nghe (DB)' : 'Lượt Hum Search', icon: Mic },
        ].map(item => (
          <div className="ui-panel text-center p-4" key={item.label}>
            <item.icon size={18} className="text-[#E5383B] mx-auto mb-2" />
            <strong className="font-mono text-[26px] font-bold">{item.count}</strong>
            <p className="text-[12px] text-sonara-secondary mt-1">{item.label}</p>
          </div>
        ))}
      </div>

      <ListeningCalendar />

      <section className="ui-panel space-y-2">
        <SectionHeading title="Tùy chỉnh âm học & Micro"><Sliders size={18} className="text-sonara-secondary" /></SectionHeading>
        {[
          { label: 'Âm thanh không gian (Spatial)', description: 'Mở rộng trường âm khi nghe bằng tai nghe.', value: spatial, toggle: toggleSpatial },
          { label: 'Chế độ Karaoke', description: 'Làm nổi bật phần nhạc đệm khi xem lời đồng bộ.', value: karaoke, toggle: toggleKaraoke },
        ].map(item => (
          <div className="ui-setting-row" key={item.label}>
            <div>
              <h3 className="font-semibold text-[14px]">{item.label}</h3>
              <p>{item.description}</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-label={item.label}
              aria-checked={item.value}
              onClick={item.toggle}
              className={`w-12 h-7 rounded-full p-1 shrink-0 flex transition-colors ${item.value ? 'bg-[#E5383B] justify-end' : 'bg-sonara-track justify-start'}`}
            >
              <span className="w-5 h-5 rounded-full bg-white" />
            </button>
          </div>
        ))}

        <label className="ui-label pt-3">
          <span className="flex items-center gap-2"><Mic size={15} />Độ nhạy micro Hum Search</span>
          <input type="range" aria-label="Độ nhạy micro" min={0} max={2} value={sensitivity} onChange={e => setSensitivity(Number(e.target.value))} className="w-full accent-[#E5383B] my-2" />
          <span className="text-[12px] text-sonara-secondary">{['Tiết kiệm (lọc ồn mạnh)', 'Tiêu chuẩn', 'Nhạy cao'][sensitivity]}</span>
        </label>
      </section>
    </div>
  );
}
