import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Mic, Check, ArrowRight, ArrowLeft } from 'lucide-react';
import { useCatalogEntities } from '../hooks/useCatalogEntities';
import { useAppStore } from '../context/useAppStore';
import { usePlayerStore } from '../context/usePlayerStore';
import { apiRequest } from '../lib/apiClient';
import { SonaraWordmark } from '../components/brand/SonaraLogo';
import { makeTypoCover } from '../data/viSeedData';

const genreChoices = [
  'V-Pop', 'Indie Việt', 'Ballad', 'Rap / Hip-Hop', 'R&B / Soul',
  'Acoustic', 'Lo-Fi & Chill', 'Rock Việt', 'EDM', 'Nhạc Phim', 'Jazz', 'Classical',
];

const fallbackArtists = [
  { id: 'art_1', name: 'Trần Minh Khôi', avatarUrl: makeTypoCover('TMK', 'Indie', '#283B4A') },
  { id: 'art_2', name: 'Lâm Bảo Ngọc', avatarUrl: makeTypoCover('LBN', 'V-Pop', '#3A3248') },
  { id: 'art_3', name: 'Hải Đăng', avatarUrl: makeTypoCover('HD', 'Pop', '#264238') },
  { id: 'art_4', name: 'Vũ Thảo My', avatarUrl: makeTypoCover('VTM', 'R&B', '#3E3629') },
  { id: 'art_5', name: 'Nhóm Gió Bắc', avatarUrl: makeTypoCover('GB', 'Ambient', '#2C3F37') },
  { id: 'art_6', name: 'DatKaa', avatarUrl: makeTypoCover('DK', 'Hip-Hop', '#3A2E2E') },
];

export function OnboardingPage() {
  const navigate = useNavigate();
  const { artists } = useCatalogEntities();
  const toggleFollow = usePlayerStore(s => s.toggleFollow);
  const toggleHumModal = usePlayerStore(s => s.toggleHumModal);
  const app = useAppStore();

  const [step, setStep] = useState(1);
  const [selectedGenres, setSelectedGenres] = useState([]);
  const [selectedArtists, setSelectedArtists] = useState([]);
  const [micGranted, setMicGranted] = useState('idle'); // 'idle' | 'granted' | 'denied'
  const [busy, setBusy] = useState(false);

  const artistList = (artists.length >= 6 ? artists : fallbackArtists).slice(0, 12);

  const toggleGenre = g => {
    setSelectedGenres(prev => prev.includes(g) ? prev.filter(x => x !== g) : [...prev, g]);
  };

  const toggleArtist = id => {
    setSelectedArtists(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  };

  const requestMic = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach(t => t.stop());
      setMicGranted('granted');
    } catch {
      setMicGranted('denied');
    }
  };

  const finish = async () => {
    setBusy(true);
    selectedArtists.forEach(id => toggleFollow(id));
    app.updateSettings({ favoriteGenres: selectedGenres });
    try {
      await apiRequest('/auth/onboarding', {
        method: 'POST',
        body: { favorite_genres: selectedGenres, favorite_artists: selectedArtists },
      }).catch(() => {});
    } finally {
      setBusy(false);
      navigate('/', { replace: true });
    }
  };

  return (
    <div className="h-dvh overflow-y-auto bg-sonara-base text-sonara-text flex flex-col items-center justify-start sm:justify-center p-4 sm:p-8">
      <div className="w-full max-w-2xl space-y-8">
        <div className="flex items-center justify-between">
          <SonaraWordmark size="md" />
          <span className="font-mono text-[12px] text-sonara-secondary">Bước {step} / 3</span>
        </div>

        {/* Step Progress Bar */}
        <div className="grid grid-cols-3 gap-2">
          {[1, 2, 3].map(n => (
            <div key={n} className={`h-1.5 rounded-full ${n <= step ? 'bg-[#E5383B]' : 'bg-sonara-elevated'}`} />
          ))}
        </div>

        {step === 1 && (
          <div className="ui-panel space-y-6">
            <div>
              <h1 className="text-[24px] font-bold tracking-[-0.02em]">Bạn thường nghe thể loại nào?</h1>
              <p className="text-[14px] text-sonara-secondary mt-1">
                Chọn ít nhất 3 thể loại để Sonara gợi ý danh sách phát phù hợp ngay từ đầu.
              </p>
            </div>
            <div className="flex flex-wrap gap-2.5">
              {genreChoices.map(genre => {
                const active = selectedGenres.includes(genre);
                return (
                  <button
                    key={genre}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleGenre(genre)}
                    className="ui-chip"
                  >
                    {active && <Check size={14} />}
                    {genre}
                  </button>
                );
              })}
            </div>
            <div className="flex items-center justify-between pt-2">
              <span className="font-mono text-[12px] text-sonara-secondary">Đã chọn {selectedGenres.length} / tối thiểu 3</span>
              <button
                type="button"
                disabled={selectedGenres.length < 3}
                onClick={() => setStep(2)}
                className="ui-button"
              >
                Tiếp tục <ArrowRight size={16} />
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="ui-panel space-y-6">
            <div>
              <h1 className="text-[24px] font-bold tracking-[-0.02em]">Chọn nghệ sĩ bạn yêu thích</h1>
              <p className="text-[14px] text-sonara-secondary mt-1">Theo dõi để nhận thông báo khi có sản phẩm mới.</p>
            </div>
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-4">
              {artistList.map(a => {
                const active = selectedArtists.includes(a.id);
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => toggleArtist(a.id)}
                    className="flex flex-col items-center gap-2 p-2 rounded-[10px] hover:bg-sonara-elevated transition-colors relative"
                  >
                    <div className={`relative w-20 h-20 rounded-full overflow-hidden border-2 ${active ? 'border-[#E5383B]' : 'border-sonara-border'}`}>
                      <img src={a.avatarUrl || '/images/catalog-placeholder.svg'} alt="" className="w-full h-full object-cover" />
                      {active && (
                        <span className="absolute inset-0 bg-[#E5383B]/45 flex items-center justify-center text-white">
                          <Check size={22} />
                        </span>
                      )}
                    </div>
                    <span className="text-[12px] font-medium text-center line-clamp-1">{a.name}</span>
                  </button>
                );
              })}
            </div>
            <div className="flex items-center justify-between pt-2">
              <button type="button" onClick={() => setStep(1)} className="ui-button ui-button-secondary">
                <ArrowLeft size={16} /> Quay lại
              </button>
              <button type="button" onClick={() => setStep(3)} className="ui-button">
                Tiếp tục <ArrowRight size={16} />
              </button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="ui-panel space-y-6">
            <div>
              <h1 className="text-[24px] font-bold tracking-[-0.02em]">Thử tính năng Hum to Search</h1>
              <p className="text-[14px] text-sonara-secondary mt-1">
                Chỉ cần ngân nga 5–15 giây giai điệu bạn nhớ, Sonara sẽ tìm đúng bài hát.
              </p>
            </div>

            <div className="p-5 rounded-[10px] bg-sonara-elevated border border-sonara-border flex flex-col sm:flex-row items-center gap-5">
              <div className="w-16 h-16 rounded-full bg-[#E5383B] text-white flex items-center justify-center shrink-0">
                <Mic size={26} strokeWidth={1.5} />
              </div>
              <div className="flex-1 text-center sm:text-left space-y-1">
                <p className="font-semibold text-[15px]">Ví dụ: “Ừm ừm… nắng có mang em về…”</p>
                <p className="text-[13px] text-sonara-secondary">
                  Sonara khớp giai điệu trực tiếp trên micro, không lưu bản ghi nếu bạn tắt trong Cài đặt.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button type="button" onClick={requestMic} className="ui-button ui-button-secondary">
                <Mic size={16} />
                {micGranted === 'granted' ? 'Đã cấp quyền micro' : micGranted === 'denied' ? 'Trình duyệt từ chối mic' : 'Cấp quyền micro ngay'}
              </button>
              <button type="button" onClick={() => toggleHumModal(true)} className="ui-button ui-button-ghost">
                Mở thử Hum Search
              </button>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-sonara-border">
              <button type="button" onClick={() => setStep(2)} className="ui-button ui-button-secondary">
                <ArrowLeft size={16} /> Quay lại
              </button>
              <button type="button" onClick={finish} disabled={busy} className="ui-button">
                {busy ? 'Đang hoàn tất…' : 'Vào trang nghe nhạc'} <ArrowRight size={16} />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
