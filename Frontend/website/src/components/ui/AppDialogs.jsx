import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  X, Plus, Play, ListPlus, Heart, Disc3, User, Share2, Info, Pencil, Trash2,
  Lock, Globe, Copy, Monitor, Speaker, Check, Bell, FolderPlus, ArrowUp, ArrowDown,
  Flag, Mic2, AlertTriangle
} from 'lucide-react';
import { useAppStore } from '../../context/useAppStore';
import { usePlayerStore } from '../../context/usePlayerStore';
import { useOverlayFocus } from '../../hooks/useOverlayFocus';
import { useCatalog } from '../../hooks/useCatalog';
import { useCatalogEntities } from '../../hooks/useCatalogEntities';
import { Notice, EmptyState } from './Screen';
import { QrCodeSvg, StatusNotice } from './DesignPrimitives';
import { playableTrack } from '../../utils/catalogEntities';
import { apiRequest } from '../../lib/apiClient';

export function Modal({ title, description, onClose, children }) {
  const ref = useOverlayFocus(true, onClose);
  const titleId = React.useId();
  return (
    <div className="ui-modal-backdrop" onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={ref} className="ui-modal" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <div className="ui-modal-header">
          <div>
            <h2 id={titleId}>{title}</h2>
            {description && <p className="ui-muted mt-1">{description}</p>}
          </div>
          <button type="button" className="ui-icon-button" onClick={onClose} aria-label="Đóng hộp thoại">
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function ImageField({ value, onChange, label = 'Ảnh bìa' }) {
  const [error, setError] = useState('');
  return (
    <div className="flex flex-wrap items-center gap-4">
      <img src={value || '/images/catalog-placeholder.svg'} alt={label} className="w-20 h-20 rounded-[6px] object-cover border border-sonara-border" />
      <div className="flex-1 min-w-0">
        <label className="ui-label">
          {label}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="text-[12px] text-sonara-secondary max-w-full"
            onChange={event => {
              const file = event.target.files?.[0];
              if (!file) return;
              if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 300000) {
                setError('Chọn ảnh PNG, JPG hoặc WebP dưới 300 KB.');
                return;
              }
              const reader = new FileReader();
              reader.onload = () => { onChange(reader.result); setError(''); };
              reader.onerror = () => setError('Không đọc được ảnh. Hãy chọn lại.');
              reader.readAsDataURL(file);
            }}
          />
        </label>
        <p className="text-[12px] text-sonara-subtext mt-1">JPG, PNG, WebP · tối đa 300 KB</p>
        {error && <p role="alert" className="ui-error mt-2"><AlertTriangle size={14} /><span>{error}</span></p>}
      </div>
    </div>
  );
}

function PlaylistEditor({ dialog, onClose }) {
  const navigate = useNavigate();
  const playlists = useAppStore(s => s.playlists);
  const source = playlists.find(item => item.id === dialog.playlistId);
  const [title, setTitle] = useState(source?.title || '');
  const [description, setDescription] = useState(source?.description || '');
  const [coverUrl, setCoverUrl] = useState(source?.coverUrl || '/images/catalog-placeholder.svg');
  const [error, setError] = useState('');
  const create = useAppStore(s => s.createPlaylist), update = useAppStore(s => s.updatePlaylist);

  return (
    <Modal title={source ? 'Chỉnh sửa playlist' : 'Tạo playlist mới'} description="Đặt tên, chọn ảnh bìa và gom những giai điệu yêu thích." onClose={onClose}>
      <form
        className="ui-form"
        onSubmit={event => {
          event.preventDefault();
          if (!title.trim()) { setError('Hãy nhập tên playlist.'); return; }
          const values = { title: title.trim(), description: description.trim(), coverUrl };
          const id = source ? (update(source.id, values), source.id) : create({ ...values, folderId: dialog.folderId || null });
          onClose();
          navigate(`/playlist/${id}`);
        }}
      >
        <ImageField value={coverUrl} onChange={setCoverUrl} />
        <label className="ui-label">
          Tên playlist
          <input className="ui-field" required maxLength={100} value={title} onChange={e => setTitle(e.target.value)} placeholder="Nhạc cho một chiều bình yên" />
        </label>
        <label className="ui-label">
          Mô tả
          <textarea className="ui-field" maxLength={500} value={description} onChange={e => setDescription(e.target.value)} placeholder="Kể một chút về tuyển tập này..." />
        </label>
        {error && <p role="alert" className="ui-error"><AlertTriangle size={15} /><span>{error}</span></p>}
        <div className="ui-actions justify-end">
          <button type="button" className="ui-button ui-button-secondary" onClick={onClose}>Hủy</button>
          <button className="ui-button" type="submit">{source ? 'Lưu thay đổi' : 'Tạo playlist'}</button>
        </div>
      </form>
    </Modal>
  );
}

function AddToPlaylist({ dialog, onClose }) {
  const songsData = useCatalog();
  const playlists = useAppStore(s => s.playlists), addTrack = useAppStore(s => s.addTrack), createPlaylist = useAppStore(s => s.createPlaylist);
  const [query, setQuery] = useState('');
  const [quickTitle, setQuickTitle] = useState('');
  const [showQuick, setShowQuick] = useState(false);
  const toast = usePlayerStore(s => s.setToast);
  const song = songsData.find(item => item.id === dialog.songId);
  const items = playlists.filter(item => item.owned && item.title.toLowerCase().includes(query.toLowerCase()));

  return (
    <Modal title="Thêm vào playlist" description={song?.title} onClose={onClose}>
      <input className="ui-field mb-3" aria-label="Tìm playlist" value={query} onChange={e => setQuery(e.target.value)} placeholder="Tìm playlist của bạn…" />
      {!showQuick ? (
        <button type="button" className="ui-menu-item mb-2" onClick={() => setShowQuick(true)}>
          <Plus /> Tạo playlist mới ngay tại đây
        </button>
      ) : (
        <form
          className="flex gap-2 mb-3"
          onSubmit={e => {
            e.preventDefault();
            if (!quickTitle.trim()) return;
            const id = createPlaylist({ title: quickTitle.trim(), songIds: [dialog.songId] });
            toast(`Đã tạo "${quickTitle.trim()}" và thêm bài hát`);
            if (id) onClose();
          }}
        >
          <input className="ui-field flex-1" value={quickTitle} onChange={e => setQuickTitle(e.target.value)} placeholder="Tên playlist mới…" autoFocus />
          <button className="ui-button" type="submit">Tạo & Thêm</button>
        </form>
      )}
      {!items.length && <p className="ui-muted py-4">Chưa có playlist phù hợp.</p>}
      <div className="divide-y divide-sonara-border">
        {items.map(item => (
          <button
            key={item.id}
            type="button"
            className="ui-list-item w-full text-left hover:bg-sonara-elevated px-2 rounded-[6px]"
            onClick={() => {
              const added = addTrack(item.id, dialog.songId);
              toast(added ? `Đã thêm vào ${item.title}` : 'Bài hát đã có trong playlist');
              onClose();
            }}
          >
            <img src={item.coverUrl} alt="" />
            <div className="min-w-0 flex-1">
              <h3 className="truncate">{item.title}</h3>
              <p className="font-mono">{item.songIds.length} bài</p>
            </div>
            {item.songIds.includes(dialog.songId) ? <Check size={18} className="text-sonara-success" /> : <Plus size={18} />}
          </button>
        ))}
      </div>
    </Modal>
  );
}

function ShareDialog({ dialog, onClose }) {
  const player = usePlayerStore();
  const fullUrl = typeof window !== 'undefined' ? new URL(dialog.href || '/', window.location.origin).href : dialog.href;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(fullUrl);
      player.setToast('Đã sao chép liên kết');
    } catch {
      player.setToast('Hãy sao chép liên kết từ ô địa chỉ.');
    }
  };
  return (
    <Modal title={dialog.title || 'Chia sẻ'} description="Quét mã QR hoặc sao chép liên kết để gửi cho bạn bè." onClose={onClose}>
      <div className="flex flex-col items-center gap-4 py-2">
        <QrCodeSvg value={fullUrl} size={160} />
        <div className="w-full flex gap-2">
          <input readOnly value={fullUrl} aria-label="Liên kết chia sẻ" className="ui-field font-mono text-[12px] flex-1" />
          <button type="button" className="ui-button" onClick={copy}><Copy size={15} /> Sao chép</button>
        </div>
      </div>
    </Modal>
  );
}

function ReportSongDialog({ dialog, onClose }) {
  const player = usePlayerStore();
  const [reason, setReason] = useState('BROKEN_AUDIO');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const submit = async e => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiRequest(`/songs/${dialog.songId}/reports`, { method: 'POST', body: { reason, description } }).catch(() => {});
      setDone(true);
      player.setToast('Đã gửi báo cáo tới đội ngũ kiểm duyệt');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Báo cáo bài hát" description={dialog.songTitle} onClose={onClose}>
      {done ? (
        <div className="space-y-4">
          <StatusNotice variant="success">Cảm ơn bạn đã phản hồi. Đội ngũ kiểm duyệt Sonara sẽ xem xét bài hát này.</StatusNotice>
          <button type="button" className="ui-button w-full" onClick={onClose}>Đóng</button>
        </div>
      ) : (
        <form className="ui-form" onSubmit={submit}>
          <label className="ui-label">
            Lý do báo cáo
            <select className="ui-field" value={reason} onChange={e => setReason(e.target.value)}>
              <option value="BROKEN_AUDIO">Lỗi âm thanh / Không phát được</option>
              <option value="WRONG_METADATA">Sai tên bài, nghệ sĩ hoặc lời bài hát</option>
              <option value="COPYRIGHT">Vi phạm bản quyền</option>
              <option value="INAPPROPRIATE">Nội dung không phù hợp</option>
              <option value="OTHER">Lý do khác</option>
            </select>
          </label>
          <label className="ui-label">
            Mô tả thêm (tuỳ chọn)
            <textarea className="ui-field" maxLength={1000} value={description} onChange={e => setDescription(e.target.value)} placeholder="Ghi rõ đoạn bị lỗi hoặc thông tin đúng…" />
          </label>
          <div className="ui-actions justify-end">
            <button type="button" className="ui-button ui-button-secondary" onClick={onClose}>Hủy</button>
            <button type="submit" disabled={busy} className="ui-button">{busy ? 'Đang gửi…' : 'Gửi báo cáo'}</button>
          </div>
        </form>
      )}
    </Modal>
  );
}

function BecomeCreatorDialog({ onClose }) {
  const navigate = useNavigate();
  return (
    <Modal title="Trở thành nghệ sĩ trên Sonara" description="Phát hành nhạc, gắn lời đồng bộ và theo dõi lượt tìm qua Hum Search." onClose={onClose}>
      <div className="space-y-4 text-[14px] text-sonara-secondary">
        <ul className="space-y-2.5">
          <li className="flex items-start gap-2"><Check size={16} className="text-sonara-success shrink-0 mt-0.5" /> Đăng tải Single, EP, Album chuẩn âm thanh phòng thu (WAV/FLAC/MP3).</li>
          <li className="flex items-start gap-2"><Check size={16} className="text-sonara-success shrink-0 mt-0.5" /> Theo dõi số liệu lượt nghe, nguồn khám phá và đoạn giai điệu hay được ngân nga nhất.</li>
          <li className="flex items-start gap-2"><Check size={16} className="text-sonara-success shrink-0 mt-0.5" /> Nhận quyền quản lý hồ sơ nghệ sĩ có sẵn trong catalog.</li>
        </ul>
        <div className="ui-actions pt-2">
          <button type="button" className="ui-button flex-1" onClick={() => { onClose(); navigate('/creator/onboarding'); }}>
            Đăng ký làm Creator
          </button>
          <button type="button" className="ui-button ui-button-secondary" onClick={() => { onClose(); navigate('/creator/claim'); }}>
            Nhận quyền hồ sơ có sẵn
          </button>
        </div>
      </div>
    </Modal>
  );
}

function EditProfile({ onClose }) {
  const profile = useAppStore(s => s.profile), update = useAppStore(s => s.updateProfile);
  const [values, setValues] = useState(profile);
  return (
    <Modal title="Chỉnh sửa hồ sơ" description="Một chút cá tính cho không gian âm nhạc của bạn." onClose={onClose}>
      <form className="ui-form" onSubmit={e => { e.preventDefault(); if (!values.name.trim()) return; update({ ...values, name: values.name.trim() }); onClose(); }}>
        <ImageField label="Ảnh đại diện" value={values.avatar} onChange={avatar => setValues({ ...values, avatar })} />
        <label className="ui-label">Tên hiển thị<input className="ui-field" required maxLength={60} value={values.name} onChange={e => setValues({ ...values, name: e.target.value })} /></label>
        <label className="ui-label">Giới thiệu<textarea className="ui-field" maxLength={240} value={values.bio} onChange={e => setValues({ ...values, bio: e.target.value })} /></label>
        <button className="ui-button">Lưu hồ sơ</button>
      </form>
    </Modal>
  );
}

export function AppDialogs() {
  const dialog = useAppStore(s => s.dialog);
  if (!dialog) return null;
  return <DialogContent key={`${dialog.type}-${dialog.playlistId || dialog.songId || ''}`} dialog={dialog} />;
}

function DialogContent({ dialog }) {
  const { tracks: songsData, artists: artistsData, albums } = useCatalogEntities();
  const app = useAppStore();
  const player = usePlayerStore();
  const navigate = useNavigate();
  const onClose = app.closeDialog;
  const [name, setName] = useState('');
  const [query, setQuery] = useState('');
  const [deviceState, setDeviceState] = useState('ready');
  const song = songsData.find(item => item.id === dialog.songId);
  const playlist = app.playlists.find(item => item.id === dialog.playlistId);

  if (dialog.type === 'playlist-editor') return <PlaylistEditor dialog={dialog} onClose={onClose} />;
  if (dialog.type === 'add-to-playlist') return <AddToPlaylist dialog={dialog} onClose={onClose} />;
  if (dialog.type === 'share') return <ShareDialog dialog={dialog} onClose={onClose} />;
  if (dialog.type === 'report-song') return <ReportSongDialog dialog={dialog} onClose={onClose} />;
  if (dialog.type === 'become-creator') return <BecomeCreatorDialog onClose={onClose} />;
  if (dialog.type === 'edit-profile') return <EditProfile onClose={onClose} />;
  if (dialog.type === 'logout') return <Modal title="Đăng xuất khỏi Sonara?" description="Dữ liệu đồng bộ trên tài khoản sẽ được giữ an toàn." onClose={onClose}><div className="ui-actions justify-end"><button className="ui-button ui-button-secondary" onClick={onClose}>Ở lại</button><button className="ui-button" onClick={() => { player.pause(); app.signOut(); navigate('/welcome'); }}>Đăng xuất</button></div></Modal>;
  if (dialog.type === 'clear-queue') return <Modal title="Xóa hàng đợi?" description="Bài đang phát được giữ lại; các bài xếp chờ sẽ bị xóa." onClose={onClose}><div className="ui-actions justify-end"><button className="ui-button ui-button-secondary" onClick={onClose}>Giữ lại</button><button className="ui-button ui-button-danger" onClick={() => { player.clearQueue(); onClose(); }}>Xóa hàng đợi</button></div></Modal>;
  if (dialog.type === 'signin') return <Modal title="Đăng nhập để lưu vào thư viện" description="Tạo playlist, lưu bài hát yêu thích và đồng bộ lịch sử Hum trên mọi thiết bị." onClose={onClose}><div className="ui-form"><Link className="ui-button" to={`/login?next=${encodeURIComponent(window.location.pathname)}`} onClick={onClose}>Đăng nhập</Link><Link className="ui-button ui-button-secondary" to="/signup" onClick={onClose}>Tạo tài khoản mới</Link></div></Modal>;

  if (dialog.type === 'song-menu' && song) {
    const album = albums.find(item => item.songIds.includes(song.id)), artist = artistsData.find(item => item.topTrackIds?.includes(song.id));
    return (
      <Modal title={song.title} description={song.artist} onClose={onClose}>
        {playableTrack(song) && <button className="ui-menu-item" onClick={() => { player.playSong(song); onClose(); }}><Play />Phát ngay</button>}
        <button className="ui-menu-item" onClick={() => { player.toggleFavorite(song.id); onClose(); }}><Heart />{player.likedSongIds.includes(song.id) ? 'Bỏ yêu thích' : 'Thêm vào bài hát yêu thích'}</button>
        {playableTrack(song) && <button className="ui-menu-item" onClick={() => { player.addToQueue(song); onClose(); }}><ListPlus />Thêm vào hàng đợi</button>}
        <button className="ui-menu-item" onClick={() => app.openDialog(app.session ? 'add-to-playlist' : 'signin', { songId: song.id })}><Plus />Thêm vào playlist</button>
        {album && <Link className="ui-menu-item" to={`/album/${album.id}`} onClick={onClose}><Disc3 />Đi đến album</Link>}
        {artist && <Link className="ui-menu-item" to={`/artist/${artist.id}`} onClick={onClose}><User />Đến trang nghệ sĩ</Link>}
        <Link className="ui-menu-item" to={`/track/${song.id}`} onClick={onClose}><Info />Chi tiết bài hát & credits</Link>
        <button className="ui-menu-item" onClick={() => app.openDialog('share', { title: song.title, href: `/track/${song.id}` })}><Share2 />Chia sẻ & mã QR</button>
        <button className="ui-menu-item" onClick={() => app.openDialog('report-song', { songId: song.id, songTitle: song.title })}><Flag />Báo cáo lỗi / bản quyền</button>
        {playlist?.owned && <button className="ui-menu-item text-sonara-error" onClick={() => { app.removeTrack(playlist.id, song.id); onClose(); }}><Trash2 />Xóa khỏi playlist này</button>}
      </Modal>
    );
  }

  if (dialog.type === 'playlist-menu' && playlist) return (
    <Modal title={playlist.title} onClose={onClose}>
      {playlist.owned ? <>
        <button className="ui-menu-item" onClick={() => app.openDialog('playlist-editor', { playlistId: playlist.id })}><Pencil />Chỉnh sửa thông tin</button>
        <button className="ui-menu-item" onClick={() => { app.updatePlaylist(playlist.id, { isPublic: !playlist.isPublic }); onClose(); }}>{playlist.isPublic ? <Lock /> : <Globe />}{playlist.isPublic ? 'Chuyển thành riêng tư' : 'Chuyển thành công khai'}</button>
        <button className="ui-menu-item text-sonara-error" onClick={() => app.openDialog('confirm-delete', { playlistId: playlist.id })}><Trash2 />Xóa playlist</button>
      </> : <button className="ui-menu-item" onClick={() => { if (!app.session) { app.openDialog('signin'); return; } const id = app.createPlaylist({ ...playlist, id: undefined, title: `${playlist.title} — Bản sao`, isPublic: false, owned: true, owner: app.profile.name }); onClose(); navigate(`/playlist/${id}`); }}><Copy />Tạo bản sao của bạn</button>}
      <button className="ui-menu-item" onClick={() => { app.toggleSaved('savedPlaylistIds', playlist.id); onClose(); }}><Heart />{app.savedPlaylistIds.includes(playlist.id) ? 'Bỏ lưu khỏi thư viện' : 'Lưu vào thư viện'}</button>
      <button className="ui-menu-item" onClick={() => app.openDialog('share', { title: playlist.title, href: `/playlist/${playlist.id}` })}><Share2 />Chia sẻ & mã QR</button>
      {playlist.owned && <label className="ui-label mt-4">Thư mục<select aria-label="Thư mục" className="ui-field" value={playlist.folderId || ''} onChange={e => app.updatePlaylist(playlist.id, { folderId: e.target.value || null })}><option value="">Không nằm trong thư mục</option>{app.folders.map(folder => <option key={folder.id} value={folder.id}>{folder.title}</option>)}</select></label>}
    </Modal>
  );

  if (dialog.type === 'confirm-delete' && playlist) return <Modal title="Xóa playlist?" description={`“${playlist.title}” sẽ bị xóa khỏi thư viện của bạn.`} onClose={onClose}><div className="ui-actions justify-end"><button className="ui-button ui-button-secondary" onClick={onClose}>Giữ lại</button><button className="ui-button ui-button-danger" onClick={() => { app.deletePlaylist(playlist.id); onClose(); navigate('/library'); }}>Xóa playlist</button></div></Modal>;
  if (dialog.type === 'folder') return <Modal title="Tạo thư mục playlist" onClose={onClose}><form className="ui-form" onSubmit={e => { e.preventDefault(); if (!name.trim()) return; app.createFolder(name.trim()); onClose(); }}><label className="ui-label">Tên thư mục<input className="ui-field" required maxLength={60} value={name} onChange={e => setName(e.target.value)} placeholder="Những ngày bình yên" /></label><button className="ui-button"><FolderPlus size={16} />Tạo thư mục</button></form></Modal>;
  if (dialog.type === 'add-tracks' && playlist?.owned) return <Modal title="Thêm nhạc cho playlist" description={playlist.title} onClose={onClose}><input className="ui-field mb-4" aria-label="Tìm bài để thêm" value={query} onChange={e => setQuery(e.target.value)} placeholder="Tìm bài hát hoặc nghệ sĩ" />{songsData.filter(item => `${item.title} ${item.artist}`.toLowerCase().includes(query.toLowerCase())).slice(0, 30).map(item => <div className="ui-list-item" key={item.id}><img src={item.coverUrl} alt="" /><div className="min-w-0 flex-1"><h3>{item.title}</h3><p>{item.artist}</p></div><button className="ui-icon-button" disabled={playlist.songIds.includes(item.id)} aria-label={`Thêm ${item.title}`} onClick={() => app.addTrack(playlist.id, item.id)}>{playlist.songIds.includes(item.id) ? <Check size={17} /> : <Plus size={17} />}</button></div>)}</Modal>;
  if (dialog.type === 'reorder' && playlist?.owned) return <Modal title="Sắp xếp bài hát" description="Dùng nút lên / xuống để đổi thứ tự." onClose={onClose}>{playlist.songIds.map((id, index) => { const item = songsData.find(track => track.id === id); return item && <div className="ui-list-item" key={id}><span className="font-mono text-[12px] text-sonara-muted">{index + 1}</span><h3 className="min-w-0 flex-1">{item.title}</h3><button className="ui-icon-button" disabled={index === 0} aria-label={`Chuyển ${item.title} lên`} onClick={() => app.moveTrack(playlist.id, index, -1)}><ArrowUp size={16} /></button><button className="ui-icon-button" disabled={index === playlist.songIds.length - 1} aria-label={`Chuyển ${item.title} xuống`} onClick={() => app.moveTrack(playlist.id, index, 1)}><ArrowDown size={16} /></button></div>; })}<button className="ui-button mt-5 w-full" onClick={onClose}>Xong</button></Modal>;
  if (dialog.type === 'devices') return <Modal title="Thiết bị phát" description="Âm thanh hiện được phát trên trình duyệt này." onClose={onClose}><div className="p-3 rounded-[10px] border border-sonara-border bg-sonara-elevated flex items-center gap-4 mb-4"><Monitor className="text-sonara-text" /><div className="flex-1"><h3 className="font-semibold text-sm">Trình duyệt này</h3><p className="text-[12px] text-sonara-secondary">Thiết bị đang phát</p></div><Check size={18} className="text-sonara-success" /></div><button className="ui-menu-item" onClick={() => setDeviceState('empty')}><Speaker />Tìm loa / thiết bị khác</button>{deviceState === 'empty' && <EmptyState title="Chưa tìm thấy thiết bị" description="Mở Sonara trên điện thoại hoặc loa hỗ trợ cùng mạng Wi-Fi để kết nối." />}</Modal>;
  if (dialog.type === 'notifications') return <Modal title="Thông báo" onClose={onClose}>{app.notifications.slice(0, 4).map(item => <Link key={item.id} to={item.href} className="ui-list-item" onClick={() => { app.markRead(item.id); onClose(); }}><Bell size={18} className="text-sonara-secondary shrink-0" /><div><h3>{item.title}{!item.read && <span className="inline-block w-2 h-2 rounded-full bg-[#E5383B] ml-2" />}</h3><p>{item.description}</p></div></Link>)}<Link className="ui-text-link mt-4" to="/notifications" onClick={onClose}>Xem tất cả thông báo</Link></Modal>;

  return <Modal title="Sonara" onClose={onClose}><Notice>Mục này đang được cập nhật.</Notice></Modal>;
}
