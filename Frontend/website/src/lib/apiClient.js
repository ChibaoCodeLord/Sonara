const TOKEN_KEY = 'sonara-auth-tokens-v1';

export function getStoredTokens() {
  try {
    const raw = localStorage.getItem(TOKEN_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function setStoredTokens(tokens) {
  try {
    if (!tokens) localStorage.removeItem(TOKEN_KEY);
    else localStorage.setItem(TOKEN_KEY, JSON.stringify(tokens));
  } catch {}
}

let refreshPromise = null;

async function tryRefresh() {
  const tokens = getStoredTokens();
  if (!tokens?.refresh_token) return null;
  if (!refreshPromise) {
    refreshPromise = fetch('/api/v1/auth/refresh-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: tokens.refresh_token }),
    })
      .then(async res => {
        if (!res.ok) {
          setStoredTokens(null);
          return null;
        }
        const json = await res.json();
        const data = json.data;
        if (data?.token) {
          setStoredTokens({ token: data.token, refresh_token: data.refresh_token });
          return data;
        }
        return null;
      })
      .catch(() => null)
      .finally(() => { refreshPromise = null; });
  }
  return refreshPromise;
}

export async function apiRequest(path, options = {}, retry = true) {
  const tokens = getStoredTokens();
  const isForm = options.body instanceof FormData;
  const headers = {
    ...(options.body && !isForm ? { 'Content-Type': 'application/json' } : {}),
    ...(tokens?.token ? { Authorization: `Bearer ${tokens.token}` } : {}),
    ...options.headers,
  };
  const body = options.body === undefined || isForm || typeof options.body === 'string'
    ? options.body
    : JSON.stringify(options.body);

  const response = await fetch(`/api/v1${path}`, { ...options, headers, body });

  if (response.status === 401 && retry && tokens?.refresh_token) {
    const refreshed = await tryRefresh();
    if (refreshed?.token) return apiRequest(path, options, false);
  }

  let json = null;
  try { json = await response.json(); } catch {}
  if (!response.ok) {
    const err = new Error(json?.message || json?.error || 'Không hoàn thành được yêu cầu.');
    err.status = response.status;
    err.isApiResponse = Boolean(json && (json.message || json.error));
    throw err;
  }
  return json?.data !== undefined ? json.data : json;
}
