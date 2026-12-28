import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { browserStorage } from '../lib/browserStorage.js';
import { addListening } from '../utils/listeningActivity.js';
import { usePlayerStore } from './usePlayerStore.js';
import { emptyLibrary, libraryFields, libraryIdentity, snapshotLibrary } from '../utils/localLibrary.js';
import { normalizeEmail, testLibraryEmail, testLibraryVersion } from '../utils/testLibrary.js';
import { apiRequest, setStoredTokens } from '../lib/apiClient.js';
import { logout as adminLogout } from '../services/adminService.js';

const defaultProfile = { name: 'Người nghe', bio: '', avatar: '/images/catalog-placeholder.svg' };
const union = (left, right) => [...new Set([...left, ...right])];
const appendMissing = (left, right, key = 'id') => [...left, ...right.filter(item => !left.some(existing => existing[key] === item[key]))];

function changeSession(set, get, session, name) {
  const state = get(), previous = libraryIdentity(state.session), next = libraryIdentity(session);
  if (previous === next) {
    set({
      session,
      dialog: null,
      profile: {
        ...state.profile,
        ...(name ? { name } : {}),
        ...(session?.avatar ? { avatar: session.avatar } : {}),
        ...(session?.bio !== undefined ? { bio: session.bio } : {}),
      },
    });
    return;
  }
  const accountLibraries = { ...state.accountLibraries, [previous]: snapshotLibrary(state, usePlayerStore.getState()) };
  const incoming = { ...emptyLibrary(), ...(Object.hasOwn(accountLibraries, next) ? accountLibraries[next] : {}) };
  const workspace = Object.fromEntries(libraryFields.map(key => [key, incoming[key]]));
  workspace.playlists = appendMissing(incoming.playlists, state.playlists.filter(item => !item.owned));
  workspace.profile = {
    ...incoming.profile,
    ...(name ? { name } : {}),
    ...(session?.avatar ? { avatar: session.avatar } : {}),
    ...(session?.bio !== undefined ? { bio: session.bio } : {}),
  };
  usePlayerStore.setState({
    likedSongIds: incoming.likedSongIds,
    followedArtistIds: incoming.followedArtistIds,
    isPlaying: false,
    currentSong: null,
    queue: [],
    queueIndex: 0,
    currentTime: 0,
    duration: 0,
  });
  set({ ...workspace, accountLibraries, session, dialog: null });
}

export const useAppStore = create(persist((set, get) => ({
  session: null,
  isSidebarCollapsed: false,
  toggleSidebarCollapsed: () => set(s => ({ isSidebarCollapsed: !s.isSidebarCollapsed })),
  accountLibraries: {},
  libraryTestSeed: null,
  profile: defaultProfile,
  playlists: [],
  savedAlbumIds: [],
  savedPlaylistIds: [],
  followedShowIds: [],
  savedEpisodeIds: [],
  followedUserIds: [],
  folders: [],
  history: [],
  humHistory: [],
  searchHistory: [],
  episodeProgress: {},
  listeningActivity: {},
  importedTracks: [],
  importJobs: [],
  pendingImportIds: [],
  audioVersions: {},
  settings: {
    language: 'vi',
    autoplay: true,
    explicit: true,
    publicProfile: true,
    emailNotifications: false,
    streamingQuality: 'high',
    crossfadeSeconds: 4,
    normalizeVolume: true,
    saveHumAudio: true,
  },
  notifications: [
    {
      id: 'notif_1',
      category: 'new_release',
      title: 'Trần Minh Khôi vừa phát hành "Cà Phê Đá Không Đường"',
      description: 'Bản thu Acoustic Session đã có mặt trong catalog.',
      href: '/youtube',
      group: 'today',
      read: false,
    },
    {
      id: 'notif_2',
      category: 'hum_match',
      title: 'Gợi ý từ lịch sử Hum của bạn',
      description: 'Xem lại các giai điệu bạn đã ngân nga gần đây.',
      href: '/library?tab=hum',
      group: 'week',
      read: false,
    },
    {
      id: 'notif_3',
      category: 'system',
      title: 'Chào mừng đến với Sonara',
      description: 'Thử nhấn nút Hum ở thanh tìm kiếm để tìm bài hát bằng tiếng ngân nga.',
      href: '/help',
      group: 'week',
      read: true,
    },
  ],
  demoPlan: 'free',
  setDemoPlan: plan => set({ demoPlan: ['free', 'individual', 'family', 'student'].includes(plan) ? plan : 'free' }),
  dialog: null,
  openDialog: (type, payload = {}) => set({ dialog: { type, ...payload } }),
  closeDialog: () => set({ dialog: null }),

  cacheAudio: (videoId, track) => set(state => ({ audioVersions: { ...state.audioVersions, [videoId]: track } })),
  recordListening: (start, end) => set(state => ({ listeningActivity: addListening(state.listeningActivity, start, end) })),
  saveImportedTrack: track => set(state => ({
    importedTracks: [track, ...state.importedTracks.filter(item => item.id !== track.id)],
    pendingImportIds: state.pendingImportIds.filter(id => id !== track.mediaJobId),
  })),
  rememberImport: id => set(state => ({
    importJobs: [id, ...state.importJobs.filter(item => item !== id)].slice(0, 30),
    pendingImportIds: [...new Set([...state.pendingImportIds, id])],
  })),
  finishImport: id => set(state => ({ pendingImportIds: state.pendingImportIds.filter(value => value !== id) })),

  addHumHistory: entry => set(state => ({
    humHistory: [entry, ...state.humHistory.filter(i => i.id !== entry.id)].slice(0, 30),
  })),
  removeHumHistory: id => {
    set(state => ({ humHistory: state.humHistory.filter(i => i.id !== id) }));
    if (get().session && !get().session.demo) {
      apiRequest(`/hum/history/${id}`, { method: 'DELETE' }).catch(() => {});
    }
  },
  clearHumHistory: () => {
    set({ humHistory: [] });
    if (get().session && !get().session.demo) {
      apiRequest('/hum/history', { method: 'DELETE' }).catch(() => {});
    }
  },

  addSearchHistory: term => {
    const clean = String(term || '').trim();
    if (!clean) return;
    set(state => ({
      searchHistory: [clean, ...state.searchHistory.filter(t => t.toLowerCase() !== clean.toLowerCase())].slice(0, 12),
    }));
  },
  removeSearchHistory: term => set(state => ({ searchHistory: state.searchHistory.filter(t => t !== term) })),
  clearSearchHistory: () => set({ searchHistory: [] }),

  signInDemo: (name, email, extra = {}) => changeSession(set, get, {
    id: extra.id || 'me',
    email: normalizeEmail(email),
    role: extra.role || 'user',
    plan: extra.plan || 'free',
    onboarding_completed: extra.onboarding_completed ?? true,
    demo: extra.demo !== false,
    avatar: extra.avatar,
    bio: extra.bio,
  }, name),

  signInWithApi: async (email, password, otpCode) => {
    const body = { email, password, device_name: 'Sonara Web' };
    if (otpCode) body.otp_code = otpCode;
    const data = await apiRequest('/auth/login', {
      method: 'POST',
      body,
    });
    if (data?.requires_2fa) {
      return { requires_2fa: true, email: data.email, role: data.role };
    }
    setStoredTokens({ token: data.token, refresh_token: data.refresh_token });
    changeSession(set, get, { ...data.user, demo: false }, data.user.name);
    set({ demoPlan: data.user.plan || 'free' });
    return data.user;
  },

  signUpWithApi: async (name, email, password) => {
    const data = await apiRequest('/auth/register', {
      method: 'POST',
      body: { name, email, password, device_name: 'Sonara Web' },
    });
    setStoredTokens({ token: data.token, refresh_token: data.refresh_token });
    changeSession(set, get, { ...data.user, demo: false }, data.user.name);
    return data.user;
  },

  refreshUserFromApi: async () => {
    try {
      const user = await apiRequest('/auth/me');
      if (user?.id) {
        set(state => ({
          session: { ...state.session, ...user, demo: false },
          demoPlan: user.plan || state.demoPlan,
          profile: { ...state.profile, name: user.name || state.profile.name, bio: user.bio ?? state.profile.bio },
        }));
      }
    } catch {}
  },

  signOut: (options = {}) => {
    const current = get().session;
    if (current && !current.demo) {
      apiRequest('/auth/logout', { method: 'POST' }).catch(() => {});
      if (!options?.skipAdminLogout && current.role === 'admin') {
        adminLogout().catch(() => {});
      }
    }
    setStoredTokens(null);
    changeSession(set, get, null);
  },

  seedTestLibrary: fixture => {
    const state = get();
    if (normalizeEmail(state.session?.email) !== testLibraryEmail || fixture?.marker?.version !== testLibraryVersion || state.libraryTestSeed?.version === testLibraryVersion) return false;
    const player = usePlayerStore.getState();
    usePlayerStore.setState({ likedSongIds: union(player.likedSongIds, fixture.likedSongIds), followedArtistIds: union(player.followedArtistIds, fixture.followedArtistIds) });
    set({
      playlists: appendMissing(state.playlists, fixture.playlists),
      folders: appendMissing(state.folders, fixture.folders),
      savedAlbumIds: union(state.savedAlbumIds, fixture.savedAlbumIds),
      history: appendMissing(state.history, fixture.history, 'songId').slice(0, 100),
      libraryTestSeed: fixture.marker,
    });
    return true;
  },

  updateProfile: values => {
    set(state => ({ profile: { ...state.profile, ...values } }));
    if (get().session && !get().session.demo) {
      apiRequest('/auth/profile', { method: 'PATCH', body: { name: values.name, bio: values.bio, avatar_url: values.avatar } }).catch(() => {});
    }
  },

  updateSettings: values => set(state => ({ settings: { ...state.settings, ...values } })),

  createPlaylist: values => {
    const id = `playlist_${globalThis.crypto.randomUUID()}`;
    set(state => ({
      playlists: [{
        ...values,
        id,
        title: values.title.trim(),
        description: values.description || '',
        coverUrl: values.coverUrl || '/images/catalog-placeholder.svg',
        songIds: values.songIds || [],
        owned: true,
        isPublic: values.isPublic ?? false,
        owner: state.profile.name,
        tag: 'CỦA BẠN',
      }, ...state.playlists],
    }));
    if (get().session && !get().session.demo) {
      apiRequest('/playlists', { method: 'POST', body: { title: values.title.trim(), description: values.description || '', is_public: values.isPublic ?? false } }).catch(() => {});
    }
    return id;
  },

  updatePlaylist: (id, values) => set(state => ({
    playlists: state.playlists.map(item => item.id === id && item.owned ? { ...item, ...values } : item),
  })),
  deletePlaylist: id => set(state => ({
    playlists: state.playlists.filter(item => item.id !== id || !item.owned),
    savedPlaylistIds: state.savedPlaylistIds.filter(item => item !== id),
  })),
  addTrack: (id, songId) => {
    const playlist = get().playlists.find(item => item.id === id && item.owned);
    if (!playlist || playlist.songIds.includes(songId)) return false;
    get().updatePlaylist(id, { songIds: [...playlist.songIds, songId] });
    return true;
  },
  removeTrack: (id, songId) => {
    const playlist = get().playlists.find(item => item.id === id && item.owned);
    if (playlist) get().updatePlaylist(id, { songIds: playlist.songIds.filter(item => item !== songId) });
  },
  moveTrack: (id, index, directionOrTarget) => {
    const playlist = get().playlists.find(item => item.id === id && item.owned);
    if (!playlist) return;
    const ids = [...playlist.songIds];
    const target = index + directionOrTarget;
    if (target < 0 || target >= ids.length) return;
    const [moved] = ids.splice(index, 1);
    ids.splice(target, 0, moved);
    get().updatePlaylist(id, { songIds: ids });
  },
  reorderTracks: (id, fromIndex, toIndex) => {
    const playlist = get().playlists.find(item => item.id === id && item.owned);
    if (!playlist || fromIndex === toIndex || fromIndex < 0 || toIndex < 0 || fromIndex >= playlist.songIds.length || toIndex >= playlist.songIds.length) return;
    const ids = [...playlist.songIds];
    const [moved] = ids.splice(fromIndex, 1);
    ids.splice(toIndex, 0, moved);
    get().updatePlaylist(id, { songIds: ids });
  },
  toggleSaved: (key, id) => {
    if (!['savedAlbumIds', 'savedPlaylistIds', 'followedShowIds', 'savedEpisodeIds', 'followedUserIds'].includes(key)) return;
    set(state => ({ [key]: state[key].includes(id) ? state[key].filter(item => item !== id) : [...state[key], id] }));
  },
  createFolder: title => set(state => ({ folders: [...state.folders, { id: globalThis.crypto.randomUUID(), title }] })),
  markRead: id => set(state => ({
    notifications: state.notifications.map(item => !id || item.id === id ? { ...item, read: true } : item),
  })),
  recordListen: songId => set(state => ({
    history: [{ songId, at: Date.now() }, ...state.history.filter(item => item.songId !== songId)].slice(0, 100),
  })),
  clearHistory: () => set({ history: [] }),
  setEpisodeProgress: (id, seconds) => set(state => ({ episodeProgress: { ...state.episodeProgress, [id]: seconds } })),
}), {
  name: 'sonara-workspace-v1',
  version: 4,
  migrate: (state, version) => {
    let nextState = state || {};
    if (version < 2) {
      nextState = {
        ...nextState,
        playlists: (nextState.playlists || []).filter(p => p.owned).map(p => ({ ...p, songIds: [] })),
        importedTracks: [], importJobs: [], pendingImportIds: [], audioVersions: {}, history: [],
        listeningActivity: {}, savedAlbumIds: [], savedPlaylistIds: [], followedShowIds: [],
        savedEpisodeIds: [], followedUserIds: [], notifications: [],
        profile: nextState.session ? nextState.profile : defaultProfile,
      };
    }
    if (version < 4) {
      // Drop pre-v4 humHistory/searchHistory because ownership per account was not tracked
      return {
        ...nextState,
        humHistory: [],
        searchHistory: [],
      };
    }
    return {
      ...nextState,
      humHistory: Array.isArray(nextState.humHistory) ? nextState.humHistory : [],
      searchHistory: Array.isArray(nextState.searchHistory) ? nextState.searchHistory : [],
    };
  },
  storage: createJSONStorage(() => browserStorage),
  merge: (persisted, current) => ({ ...current, ...persisted }),
  partialize: ({ dialog: _dialog, ...state }) => Object.fromEntries(Object.entries(state).filter(([, value]) => typeof value !== 'function')),
}));
