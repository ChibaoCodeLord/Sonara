/**
 * Authentic Vietnamese music & podcast metadata for Sonara UI,
 * using flat/typographic covers in diverse non-red palettes so #E5383B accent stands apart.
 */

export function makeTypoCover(title, subtitle, bg = '#27323F', fg = '#F2EFEA') {
  const safeTitle = String(title || '').slice(0, 22).replace(/[<>&"]/g, '');
  const safeSub = String(subtitle || '').slice(0, 24).replace(/[<>&"]/g, '');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 400 400"><rect width="400" height="400" fill="${bg}"/><circle cx="330" cy="70" r="46" fill="${fg}" fill-opacity="0.08"/><rect x="32" y="250" width="56" height="4" rx="2" fill="${fg}" fill-opacity="0.45"/><text x="32" y="294" fill="${fg}" font-family="sans-serif" font-size="24" font-weight="700">${safeTitle}</text><text x="32" y="328" fill="${fg}" fill-opacity="0.72" font-family="sans-serif" font-size="16">${safeSub}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export const viGenres = [
  { id: 'vpop', title: 'V-Pop Thịnh Hành', subtitle: 'Giai điệu Việt nghe nhiều tuần này', color: '#243B4A', terms: ['V-Pop', 'Pop'], image: '/images/genres/vpop.webp' },
  { id: 'indie-viet', title: 'Indie Việt & Mộc', subtitle: 'Tâm sự nhẹ nhàng cuối ngày', color: '#2C4A3E', terms: ['Indie', 'Acoustic'], image: '/images/genres/acoustic.webp' },
  { id: 'ballad', title: 'Ballad Đêm Muộn', subtitle: 'Những bản tình ca lắng đọng', color: '#3E334B', terms: ['Ballad', 'R&B'], image: '/images/genres/mood.webp' },
  { id: 'rap-hiphop', title: 'Rap / Hip-Hop Việt', subtitle: 'Flow sắc bén, nhịp bass chắc', color: '#4A3828', terms: ['Rap', 'Hip-Hop'], image: '/images/genres/workout.webp' },
  { id: 'lofi-chill', title: 'Lo-Fi & Tập Trung', subtitle: 'Nhạc nền học tập và làm việc', color: '#2E3A48', terms: ['Lo-Fi', 'Ambient', 'Chill'], image: '/images/genres/relax.webp' },
  { id: 'nhac-phim', title: 'Nhạc Phim & Giao Hưởng', subtitle: 'Thanh âm điện ảnh và không lời', color: '#3F3A2C', terms: ['Soundtrack', 'Classical'], image: '/images/genres/cafe.webp' },
];

export const viEditorialFeatured = {
  id: 'editorial_dem_sai_gon',
  eyebrow: 'BIÊN TẬP VIÊN CHỌN',
  title: 'Đêm Sài Gòn Không Ngủ',
  description: '28 ca khúc Indie, R&B và Pop Việt cho những chuyến xe muộn qua cầu Thủ Thiêm.',
  curator: 'Ban biên tập Sonara Việt Nam',
  updatedAt: 'Cập nhật 12/12/2026',
  trackCount: 28,
  totalMinutes: 104,
  coverUrl: makeTypoCover('Đêm Sài Gòn', 'Sonara Tuyển Chọn', '#1E3442', '#F2EFEA'),
};

export const viDemoTracks = [
  {
    id: 'vi_demo_1',
    title: 'Nắng Có Mang Em Về (feat. Lâm Bảo Ngọc)',
    artist: 'Hải Đăng & Lâm Bảo Ngọc',
    album: 'Phố Cũ Tháng Mười',
    genre: 'V-Pop',
    year: 2025,
    durationSeconds: 227,
    plays: 1284093,
    isExplicit: false,
    coverUrl: makeTypoCover('Nắng Có Mang Em Về', 'Hải Đăng', '#253D4B', '#F2EFEA'),
    audioUrl: '/audio/bau_troi_moi.wav',
    provider: 'audio',
    playbackKind: 'full',
    region: 'VN',
    credits: { writer: 'Nguyễn Hải Đăng', producer: 'Khang Minh Studio', label: 'Sonara Indie Collective' },
    lyrics: [
      { timeSeconds: 0, text: 'Chiều buông nghiêng qua mái ngói cũ' },
      { timeSeconds: 6, text: 'Phố vắng nghe tiếng lá rơi khẽ bên thềm' },
      { timeSeconds: 14, text: 'Nắng có mang em về qua ngõ nhỏ hôm nào' },
      { timeSeconds: 22, text: 'Để khúc hát này thôi dang dở giữa cơn mưa' },
    ],
  },
  {
    id: 'vi_demo_2',
    title: 'Cà Phê Đá Không Đường (Acoustic Session)',
    artist: 'Trần Minh Khôi',
    album: 'Góc Quán Quen',
    genre: 'Indie',
    year: 2026,
    durationSeconds: 194,
    plays: 842310,
    isExplicit: false,
    coverUrl: makeTypoCover('Cà Phê Đá', 'Trần Minh Khôi', '#3C3227', '#F2EFEA'),
    audioUrl: '/audio/acoustic.wav',
    provider: 'audio',
    playbackKind: 'full',
    region: 'VN',
    credits: { writer: 'Trần Minh Khôi', producer: 'Trần Minh Khôi', label: 'Độc lập' },
    lyrics: [
      { timeSeconds: 0, text: 'Sáng thứ bảy ngồi bên cửa sổ kính mờ' },
      { timeSeconds: 7, text: 'Ly cà phê nhỏ giọt chậm rãi như lời hứa' },
    ],
  },
  {
    id: 'vi_demo_3',
    title: 'Tín Hiệu Từ Tầng Thượng (Midnight Remix)',
    artist: 'Vũ Thảo My (feat. DatKaa)',
    album: 'Tần Số 104',
    genre: 'R&B',
    year: 2026,
    durationSeconds: 218,
    plays: 619402,
    isExplicit: true,
    coverUrl: makeTypoCover('Tín Hiệu Tầng Thượng', 'Vũ Thảo My', '#332C46', '#F2EFEA'),
    audioUrl: '/audio/lofi.wav',
    provider: 'audio',
    playbackKind: 'full',
    region: 'VN',
    credits: { writer: 'Vũ Thảo My, DatKaa', producer: '2Pillz', label: 'Tần Số Records' },
    lyrics: [],
  },
  {
    id: 'vi_demo_4',
    title: 'Mây Trôi Qua Cầu Nhật Tân',
    artist: 'Nhóm Gió Bắc',
    album: 'Hà Nội Bốn Mùa',
    genre: 'Ambient',
    year: 2024,
    durationSeconds: 263,
    plays: 495128,
    isExplicit: false,
    coverUrl: makeTypoCover('Cầu Nhật Tân', 'Nhóm Gió Bắc', '#264238', '#F2EFEA'),
    audioUrl: '/audio/ambient.wav',
    provider: 'audio',
    playbackKind: 'full',
    region: 'VN',
    credits: { writer: 'Lê Hoàng Nam', producer: 'Nhóm Gió Bắc', label: 'Bắc Bộ Sound' },
    lyrics: [],
  },
];

export const viPodcastShows = [
  {
    id: 'pod_giai_dieu_dem',
    title: 'Chuyện Đằng Sau Giai Điệu',
    author: 'Minh Thư & Lê Quang',
    category: 'Âm nhạc & Sản xuất',
    description: 'Trò chuyện cùng nhạc sĩ, kỹ sư âm thanh Việt về cách một đoạn ngân nga trở thành bản hit.',
    coverUrl: makeTypoCover('Đằng Sau Giai Điệu', 'Podcast · Tập mới', '#283A4A', '#F2EFEA'),
    episodes: [
      {
        id: 'ep_1',
        title: 'Tập 14: Vì sao một đoạn điệp khúc 6 giây lại ở mãi trong đầu?',
        description: 'Phân tích cấu trúc hook trong V-Pop 2020–2026 cùng producer trẻ.',
        date: '09/12/2026',
        duration: 1842,
      },
      {
        id: 'ep_2',
        title: 'Tập 13: Thu âm vocal mộc tại phòng ngủ có gì khác phòng thu lớn?',
        description: 'Kinh nghiệm chọn micro, xử lý phòng và giữ cảm xúc tự nhiên.',
        date: '02/12/2026',
        duration: 2195,
      },
    ],
  },
  {
    id: 'pod_indie_ban_do',
    title: 'Bản Đồ Nhạc Độc Lập',
    author: 'Hà Linh',
    category: 'Văn hóa nghe nhạc',
    description: 'Đi qua các phòng trà, sân khấu nhỏ từ Đà Lạt, Hà Nội đến Sài Gòn.',
    coverUrl: makeTypoCover('Nhạc Độc Lập', 'Hà Linh', '#334232', '#F2EFEA'),
    episodes: [
      {
        id: 'ep_3',
        title: 'Tập 08: Những ban nhạc sinh viên đi lên từ sân khấu ký túc xá',
        description: 'Hành trình thu bản demo đầu tiên và tìm kiếm khán giả đầu tiên.',
        date: '05/12/2026',
        duration: 1620,
      },
    ],
  },
];

export function formatVnNumber(value) {
  return Number(value || 0).toLocaleString('vi-VN');
}

export function formatCompactCount(value) {
  const n = Number(value || 0);
  if (n >= 1000000) return `${(n / 1000000).toFixed(1).replace('.', ',')}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace('.', ',')}K`;
  return String(n);
}
