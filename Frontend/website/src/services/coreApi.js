import { apiRequest } from '../utils/apiClient';

export const isMongoId = value => typeof value === 'string' && /^[0-9a-f]{24}$/i.test(value);

export function normalizeApiTrack(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || raw._id || '');
  if (!id) return null;
  const durationMs = Number(raw.duration_ms ?? raw.duration ?? 0);
  const durationSeconds = raw.durationSeconds
    ? Number(raw.durationSeconds)
    : (durationMs > 1000 ? Math.round(durationMs / 1000) : Math.round(durationMs));
  const artistName = typeof raw.artist === 'string'
    ? raw.artist
    : (raw.artist?.name || raw.artists?.[0]?.name || raw.catalog_metadata?.artists?.[0]?.name || 'Nghệ sĩ');
  return {
    ...raw,
    id,
    title: raw.title || 'Không rõ tên',
    artist: artistName,
    album: typeof raw.album === 'string' ? raw.album : (raw.album?.title || raw.catalog_metadata?.album?.title || ''),
    coverUrl: raw.coverUrl || raw.cover_url || '/images/catalog-placeholder.svg',
    audioUrl: raw.audioUrl || raw.audio_url || raw.stream_url || `/api/v1/tracks/${id}/stream`,
    durationSeconds: Number.isFinite(durationSeconds) ? durationSeconds : 0,
    plays: Number(raw.completed_listens ?? raw.plays ?? raw.popularity ?? 0),
    genre: raw.genre || raw.genres?.[0] || raw.catalog_metadata?.genre || '',
    region: raw.region || raw.catalog_metadata?.region || 'INTL',
    source: raw.source || 'sonara',
    provider: raw.provider || 'sonara',
  };
}

// --- Priority 1: Library, Likes, Follows, Playlists ---
export async function fetchLikedSongs(limit = 200) {
  const data = await apiRequest(`/library/liked-songs?limit=${limit}`);
  const rows = (data?.songs || data?.tracks || []).map(normalizeApiTrack).filter(Boolean);
  return { tracks: rows, ids: rows.map(t => t.id), pagination: data?.pagination };
}

export function setSongLikedApi(songId, liked) {
  if (!isMongoId(songId)) return Promise.resolve(null);
  return apiRequest(`/songs/${songId}/like`, { method: liked ? 'PUT' : 'DELETE' });
}

export async function fetchFollowingArtists(limit = 200) {
  const data = await apiRequest(`/library/following-artists?limit=${limit}`);
  const artists = data?.artists || [];
  return { artists, ids: artists.map(a => String(a.id || a._id)), pagination: data?.pagination };
}

export function setArtistFollowedApi(artistId, followed) {
  if (!isMongoId(artistId)) return Promise.resolve(null);
  return apiRequest(`/artists/${artistId}/follow`, { method: followed ? 'PUT' : 'DELETE' });
}

export async function fetchUserPlaylists(limit = 50) {
  const data = await apiRequest(`/library/playlists?limit=${limit}`);
  return data?.playlists || [];
}

export async function fetchPlaylistDetailApi(id) {
  if (!isMongoId(id)) return null;
  const data = await apiRequest(`/playlists/${id}?limit=200`);
  if (!data) return null;
  const tracks = (data.tracks || []).map(normalizeApiTrack).filter(Boolean);
  return {
    id: String(data.id || data._id),
    title: data.title || data.name || 'Playlist',
    description: data.description || '',
    coverUrl: data.coverUrl || data.image_url || '/images/catalog-placeholder.svg',
    isPublic: Boolean(data.is_public),
    songIds: tracks.map(t => t.id),
    tracks,
    owned: true,
    tag: 'CỦA BẠN',
    revision: data.revision || 0,
  };
}

export function createPlaylistApi(body) {
  return apiRequest('/playlists', {
    method: 'POST',
    body: {
      title: body.title?.trim(),
      description: body.description || '',
      is_public: Boolean(body.isPublic ?? body.is_public ?? false),
    },
  });
}

export function updatePlaylistApi(id, body) {
  if (!isMongoId(id)) return Promise.resolve(null);
  const payload = {};
  if (body.title !== undefined) payload.title = body.title;
  if (body.description !== undefined) payload.description = body.description;
  if (body.isPublic !== undefined) payload.is_public = Boolean(body.isPublic);
  if (!Object.keys(payload).length) return Promise.resolve(null);
  return apiRequest(`/playlists/${id}`, { method: 'PATCH', body: payload });
}

export function deletePlaylistApi(id) {
  if (!isMongoId(id)) return Promise.resolve(null);
  return apiRequest(`/playlists/${id}`, { method: 'DELETE' });
}

export function addPlaylistTrackApi(id, songId) {
  if (!isMongoId(id) || !isMongoId(songId)) return Promise.resolve(null);
  return apiRequest(`/playlists/${id}/tracks`, { method: 'POST', body: { song_id: songId } });
}

export function removePlaylistTrackApi(id, songId) {
  if (!isMongoId(id) || !isMongoId(songId)) return Promise.resolve(null);
  return apiRequest(`/playlists/${id}/tracks/${songId}`, { method: 'DELETE' });
}

export function reorderPlaylistApi(id, songIds) {
  if (!isMongoId(id) || !Array.isArray(songIds) || !songIds.every(isMongoId)) return Promise.resolve(null);
  const track_orders = songIds.map((song_id, track_order) => ({ song_id, track_order }));
  return apiRequest(`/playlists/${id}/reorder`, { method: 'PUT', body: { track_orders } });
}

// --- Priority 1: Playback & History ---
export function sendPlaybackEventApi(payload) {
  if (!isMongoId(payload?.song_id)) return Promise.resolve(null);
  return apiRequest('/playback/events', { method: 'POST', body: payload });
}

export async function fetchPlaybackHistoryApi(limit = 50) {
  const data = await apiRequest(`/playback/history?limit=${limit}`);
  return (data?.history || []).map(row => ({
    track: normalizeApiTrack(row.track),
    songId: String(row.track?.id || row.track?._id || ''),
    at: new Date(row.played_at).getTime() || Date.now(),
    listenedMs: Number(row.listened_ms || 0),
    completed: Boolean(row.completed),
  })).filter(r => r.songId);
}

// --- Priority 1: Notifications & Reports ---
export async function fetchNotificationsApi() {
  const rows = await apiRequest('/notifications');
  const list = Array.isArray(rows) ? rows : (rows?.notifications || []);
  const oneDayAgo = Date.now() - 24 * 3600 * 1000;
  return list.map(n => {
    const ts = new Date(n.created_at || Date.now()).getTime();
    return {
      id: String(n.id || n._id),
      category: n.category || 'system',
      title: n.title || 'Thông báo',
      description: n.description || '',
      href: n.href || '/notifications',
      read: Boolean(n.read),
      group: ts >= oneDayAgo ? 'today' : 'week',
      createdAt: n.created_at,
    };
  });
}

export function markNotificationReadApi(id) {
  const target = id ? encodeURIComponent(id) : 'all';
  return apiRequest(`/notifications/${target}/read`, { method: 'PATCH' });
}

export function submitSongReportApi(songId, body) {
  return apiRequest(`/songs/${songId}/reports`, { method: 'POST', body });
}

// --- Priority 2: Charts ---
export async function fetchChartApi(tab = 'vn', timeframe = 'week') {
  const path = tab === 'spotlight'
    ? '/charts/spotlight'
    : tab === 'global'
      ? `/charts/global?timeframe=${timeframe}`
      : `/charts/vn?timeframe=${timeframe}`;
  const data = await apiRequest(path);
  return {
    ...data,
    tracks: (data?.tracks || []).map(normalizeApiTrack).filter(Boolean),
  };
}

export async function fetchGenreChartApi(slug, limit = 30) {
  const data = await apiRequest(`/charts/genres/${encodeURIComponent(slug)}?limit=${limit}`);
  return {
    ...data,
    tracks: (data?.tracks || []).map(normalizeApiTrack).filter(Boolean),
  };
}

// --- Priority 2: Search Suggestions & History ---
export async function fetchSearchSuggestionsApi(q) {
  if (!String(q || '').trim()) return [];
  const data = await apiRequest(`/search/suggestions?q=${encodeURIComponent(q.trim())}`);
  if (Array.isArray(data)) return data.map(x => (typeof x === 'string' ? x : x.keyword || x.title || x.name)).filter(Boolean);
  const items = data?.suggestions || data?.keywords || [];
  return items.map(x => (typeof x === 'string' ? x : x.keyword || x.title || x.name)).filter(Boolean);
}

export async function fetchSearchHistoryApi() {
  const rows = await apiRequest('/search/history');
  return (Array.isArray(rows) ? rows : []).map(r => r.keyword).filter(Boolean);
}

export function deleteSearchHistoryApi(keyword) {
  const qs = keyword !== undefined ? `?keyword=${encodeURIComponent(keyword)}` : '';
  return apiRequest(`/search/history${qs}`, { method: 'DELETE' });
}

// --- Priority 2: Profile Stats, Plans & Billing History ---
export function fetchUserStatsApi() {
  return apiRequest('/users/stats');
}

export async function fetchPlansApi() {
  const rows = await apiRequest('/plans');
  return Array.isArray(rows) ? rows : (rows?.plans || []);
}

export async function fetchBillingHistoryApi() {
  const rows = await apiRequest('/billing/history');
  return Array.isArray(rows) ? rows : (rows?.transactions || []);
}
