#!/usr/bin/env node
/**
 * Automated API Integration & Contract Test Suite for Sonara
 * Covers:
 *   1. Backend REST API (default http://127.0.0.1:5000, override via --api-url or API_URL)
 *   2. Media Import Server (default http://127.0.0.1:5001, override via --media-url or MEDIA_URL)
 *   3. Python QBH AI Engine (default http://127.0.0.1:7860, override via --qbh-url or QBH_URL)
 *
 * Usage examples:
 *   node scripts/test-api.mjs
 *   node scripts/test-api.mjs --target qbh --qbh-url http://127.0.0.1:8001
 *   node scripts/test-api.mjs --api-url http://127.0.0.1:5001 --qbh-url http://127.0.0.1:8001 --strict
 *   node scripts/test-api.mjs --json-out api_test_report.json
 */

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

function parseArgs(argv) {
  const opts = {
    apiUrl: process.env.API_URL || 'http://127.0.0.1:5000',
    mediaUrl: process.env.MEDIA_URL || 'http://127.0.0.1:5001',
    qbhUrl: process.env.QBH_URL || process.env.QBH_SERVICE_URL || 'http://127.0.0.1:7860',
    adminOrigin: process.env.ADMIN_ORIGIN || 'http://127.0.0.1:5173',
    target: 'all',
    strict: false,
    jsonOut: null,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--strict') opts.strict = true;
    else if (arg === '--api-url') opts.apiUrl = argv[++i];
    else if (arg === '--media-url') opts.mediaUrl = argv[++i];
    else if (arg === '--qbh-url') opts.qbhUrl = argv[++i];
    else if (arg === '--admin-origin') opts.adminOrigin = argv[++i];
    else if (arg === '--target') opts.target = argv[++i];
    else if (arg === '--json-out') opts.jsonOut = argv[++i];
    else throw new Error(`Tham số không hợp lệ: ${arg}`);
  }
  if (!['all', 'backend', 'media', 'qbh'].includes(opts.target)) {
    throw new Error(`--target phải là all | backend | media | qbh (nhận: ${opts.target})`);
  }
  for (const k of ['apiUrl', 'mediaUrl', 'qbhUrl', 'adminOrigin']) {
    opts[k] = String(opts[k]).replace(/\/+$/, '');
  }
  return opts;
}

function printHelp() {
  console.log(`Sonara Automated API Test Script
Flags:
  --target <all|backend|media|qbh>  Nhóm dịch vụ cần kiểm thử (mặc định: all)
  --api-url <url>                   URL Backend Node/Express (mặc định: http://127.0.0.1:5000)
  --media-url <url>                 URL Media Import Server (mặc định: http://127.0.0.1:5001)
  --qbh-url <url>                   URL Python QBH AI Engine (mặc định: http://127.0.0.1:7860)
  --admin-origin <origin>           Origin giả lập cho Admin UI (mặc định: http://127.0.0.1:5173)
  --strict                          Trả về exit code 1 nếu có dịch vụ mục tiêu đang offline
  --json-out <file>                 Xuất báo cáo chi tiết ra file JSON
  --help                            Hiển thị trợ giúp

Env overrides:
  API_URL, MEDIA_URL, QBH_URL, ADMIN_ORIGIN
  TEST_USER_EMAIL, TEST_USER_PASSWORD
  TEST_CREATOR_EMAIL, TEST_CREATOR_PASSWORD
  TEST_ADMIN_EMAIL, TEST_ADMIN_PASSWORD`);
}

function makeSineWav(seconds = 5.0, sampleRate = 16000, freq = 440) {
  const numSamples = Math.max(1, Math.round(seconds * sampleRate));
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); // PCM chunk size
  buf.writeUInt16LE(1, 20);  // PCM format
  buf.writeUInt16LE(1, 22);  // Mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < numSamples; i++) {
    const sample = Math.round(0.35 * 32767 * Math.sin((2 * Math.PI * freq * i) / sampleRate));
    buf.writeInt16LE(sample, 44 + i * 2);
  }
  return buf;
}

async function http(url, options = {}) {
  const { timeoutMs = 15000, ...fetchOpts } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = performance.now();
  try {
    const res = await fetch(url, { ...fetchOpts, signal: controller.signal });
    const raw = Buffer.from(await res.arrayBuffer());
    const ms = Math.round(performance.now() - started);
    const ct = res.headers.get('content-type') || '';
    let json = null;
    if (ct.includes('application/json')) {
      try {
        json = JSON.parse(raw.toString('utf8'));
      } catch {
        json = null;
      }
    }
    return { status: res.status, headers: res.headers, raw, json, ms };
  } finally {
    clearTimeout(timer);
  }
}

async function isReachable(url) {
  try {
    await http(url, { timeoutMs: 2500 });
    return true;
  } catch {
    return false;
  }
}

function createRunner() {
  const records = [];
  const colors = {
    reset: '\x1b[0m',
    green: '\x1b[32m',
    red: '\x1b[31m',
    yellow: '\x1b[33m',
    cyan: '\x1b[36m',
    dim: '\x1b[2m',
  };

  async function test(group, id, name, fn) {
    const started = performance.now();
    try {
      const detail = await fn();
      const ms = Math.round(performance.now() - started);
      records.push({ group, id, name, status: 'PASS', ms, detail: detail || '' });
      console.log(`${colors.green}[PASS]${colors.reset} ${id} - ${name} ${colors.dim}(${ms} ms)${colors.reset}${detail ? ` -> ${detail}` : ''}`);
    } catch (err) {
      if (err?.skipReason) {
        records.push({ group, id, name, status: 'SKIP', ms: 0, detail: err.skipReason });
        console.log(`${colors.yellow}[SKIP]${colors.reset} ${id} - ${name} -> ${err.skipReason}`);
      } else {
        const ms = Math.round(performance.now() - started);
        const msg = err?.message || String(err);
        records.push({ group, id, name, status: 'FAIL', ms, error: msg });
        console.log(`${colors.red}[FAIL]${colors.reset} ${id} - ${name} ${colors.dim}(${ms} ms)${colors.reset} -> ${msg}`);
      }
    }
  }

  function skip(reason) {
    const e = new Error(reason);
    e.skipReason = reason;
    throw e;
  }

  function section(title) {
    console.log(`\n${colors.cyan}=== ${title} ===${colors.reset}`);
  }

  return { records, test, skip, section };
}

async function runBackendSuite(opts, runner) {
  runner.section(`Backend REST API (${opts.apiUrl})`);
  const reachable = await isReachable(`${opts.apiUrl}/api/v1/live`);
  if (!reachable) {
    console.log(`[OFFLINE] Backend chưa chạy tại ${opts.apiUrl} (gợi ý: npm --prefix Backend run dev)`);
    return { skippedService: true };
  }

  const creds = {
    userEmail: process.env.TEST_USER_EMAIL || 'user@sonara.vn',
    userPass: process.env.TEST_USER_PASSWORD || 'Sonara@123',
    creatorEmail: process.env.TEST_CREATOR_EMAIL || 'creator@sonara.vn',
    creatorPass: process.env.TEST_CREATOR_PASSWORD || 'Sonara@123',
    adminEmail: process.env.TEST_ADMIN_EMAIL || 'admin@sonara.vn',
    adminPass: process.env.TEST_ADMIN_PASSWORD || 'Admin@123456',
  };

  let firstSongId = null;
  let userToken = null;
  let userRefresh = null;
  let creatorToken = null;
  let adminToken = null;
  let createdHumLogId = null;

  await runner.test('backend', 'A01', 'GET /api/v1/live trả về 200 OK', async () => {
    const r = await http(`${opts.apiUrl}/api/v1/live`);
    assert.equal(r.status, 200);
    assert.equal(r.json?.status, 'OK');
    return `status=${r.json.status}`;
  });

  await runner.test('backend', 'A02', 'GET /api/v1/health & /ready kiểm tra kết nối MongoDB', async () => {
    const h = await http(`${opts.apiUrl}/api/v1/health`);
    assert.equal(h.status, 200, `DB chưa sẵn sàng (HTTP ${h.status})`);
    assert.equal(h.json?.db_status, 'connected');
    const rd = await http(`${opts.apiUrl}/api/v1/ready`);
    assert.equal(rd.status, 200);
    return `db_status=${h.json.db_status}`;
  });

  await runner.test('backend', 'A03', 'GET endpoint không tồn tại trả về 404 JSON chuẩn', async () => {
    const r = await http(`${opts.apiUrl}/api/v1/does-not-exist-${Date.now()}`);
    assert.equal(r.status, 404);
    assert.equal(r.json?.success, false);
  });

  await runner.test('backend', 'A04', 'Catalog public (capabilities, home-layout, genres, charts/vn)', async () => {
    for (const ep of ['/api/v1/capabilities', '/api/v1/home-layout', '/api/v1/genres', '/api/v1/charts/vn']) {
      const r = await http(`${opts.apiUrl}${ep}`);
      assert.equal(r.status, 200, `${ep} trả HTTP ${r.status}`);
      assert.equal(r.json?.success, true, `${ep} thiếu success=true`);
    }
    return '4/4 public endpoints 200 OK';
  });

  await runner.test('backend', 'A05', 'GET /api/v1/songs, chi tiết bài hát & synced lyrics', async () => {
    const list = await http(`${opts.apiUrl}/api/v1/songs?limit=5`);
    assert.equal(list.status, 200);
    const songs = list.json?.data?.songs || [];
    assert.ok(Array.isArray(songs), 'data.songs phải là mảng');
    if (songs.length === 0) runner.skip('Database chưa có bài hát nào để kiểm tra chi tiết/stream');
    firstSongId = songs[0].id || songs[0]._id;
    const detail = await http(`${opts.apiUrl}/api/v1/songs/${firstSongId}`);
    assert.equal(detail.status, 200);
    const lyr = await http(`${opts.apiUrl}/api/v1/songs/${firstSongId}/lyrics`);
    assert.equal(lyr.status, 200);
    assert.ok(Array.isArray(lyr.json?.data?.lines));
    return `songs=${songs.length}, sample=${songs[0].title || firstSongId}`;
  });

  await runner.test('backend', 'A06', 'Streaming audio hỗ trợ HTTP Range (206 / redirect CDN)', async () => {
    if (!firstSongId) runner.skip('Không có songId từ A05');
    const r = await http(`${opts.apiUrl}/api/v1/songs/${firstSongId}/stream`, {
      headers: { Range: 'bytes=0-1023' },
      redirect: 'manual',
    });
    assert.ok([200, 206, 302].includes(r.status), `Kỳ vọng 200/206/302 nhưng nhận ${r.status}`);
    if (r.status === 206) {
      assert.ok(r.headers.get('content-range')?.startsWith('bytes 0-'), 'Thiếu Content-Range hợp lệ');
    }
    return `HTTP ${r.status}`;
  });

  await runner.test('backend', 'A07', 'Chặn truy cập khi thiếu JWT (401 Unauthorized)', async () => {
    for (const ep of ['/api/v1/auth/me', '/api/v1/hum/history', '/api/v1/library/overview']) {
      const r = await http(`${opts.apiUrl}${ep}`);
      assert.equal(r.status, 401, `${ep} không chặn 401 (nhận ${r.status})`);
    }
    return '3/3 protected routes trả 401';
  });

  await runner.test('backend', 'A08', 'Đăng nhập Listener & lấy hồ sơ /auth/me', async () => {
    const r = await http(`${opts.apiUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: creds.userEmail, password: creds.userPass }),
    });
    assert.equal(r.status, 200, `Login thất bại (${r.status}: ${r.json?.message || ''})`);
    userToken = r.json?.data?.token;
    userRefresh = r.json?.data?.refresh_token;
    assert.ok(userToken && userRefresh, 'Thiếu token hoặc refresh_token');
    const me = await http(`${opts.apiUrl}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${userToken}` },
    });
    assert.equal(me.status, 200);
    assert.equal(me.json?.data?.email, creds.userEmail);
    return `email=${creds.userEmail}`;
  });

  await runner.test('backend', 'A09', 'RBAC: Listener bị chặn 403 trên API Creator & Admin', async () => {
    if (!userToken) runner.skip('Chưa có userToken từ A08');
    const c = await http(`${opts.apiUrl}/api/v1/creator/overview`, {
      headers: { Authorization: `Bearer ${userToken}` },
    });
    assert.equal(c.status, 403, `Listener gọi /creator/overview trả ${c.status}`);
    const a = await http(`${opts.apiUrl}/api/v1/admin/overview`, {
      headers: { Authorization: `Bearer ${userToken}` },
    });
    assert.equal(a.status, 403, `Listener gọi /admin/overview trả ${a.status}`);
    return 'creator=403, admin=403';
  });

  await runner.test('backend', 'A10', 'Playlist CRUD (Tạo 201 -> Đọc 200 -> Xóa sạch 200)', async () => {
    if (!userToken) runner.skip('Chưa có userToken từ A08');
    const title = `__api_test_pl_${Date.now()}`;
    const cr = await http(`${opts.apiUrl}/api/v1/playlists`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({ title, description: 'Automated API test', is_public: false }),
    });
    assert.equal(cr.status, 201, `Tạo playlist thất bại (${cr.status})`);
    const pid = cr.json?.data?.id || cr.json?.data?._id;
    assert.ok(pid, 'Thiếu playlist id');
    try {
      const rd = await http(`${opts.apiUrl}/api/v1/playlists/${pid}`, {
        headers: { Authorization: `Bearer ${userToken}` },
      });
      assert.equal(rd.status, 200);
      assert.equal(rd.json?.data?.title, title);
    } finally {
      const del = await http(`${opts.apiUrl}/api/v1/playlists/${pid}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${userToken}` },
      });
      assert.equal(del.status, 200, `Cleanup playlist thất bại (${del.status})`);
    }
    return `created & deleted ${pid}`;
  });

  await runner.test('backend', 'A11', 'Creator Studio API & chặn leo quyền Admin (403)', async () => {
    const login = await http(`${opts.apiUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: creds.creatorEmail, password: creds.creatorPass }),
    });
    assert.equal(login.status, 200, `Creator login thất bại (${login.status})`);
    creatorToken = login.json?.data?.token;
    const ov = await http(`${opts.apiUrl}/api/v1/creator/overview`, {
      headers: { Authorization: `Bearer ${creatorToken}` },
    });
    assert.equal(ov.status, 200);
    const tr = await http(`${opts.apiUrl}/api/v1/creator/tracks`, {
      headers: { Authorization: `Bearer ${creatorToken}` },
    });
    assert.equal(tr.status, 200);
    const adm = await http(`${opts.apiUrl}/api/v1/admin/overview`, {
      headers: { Authorization: `Bearer ${creatorToken}` },
    });
    assert.equal(adm.status, 403);
    return 'creator endpoints 200, admin 403';
  });

  await runner.test('backend', 'A12', 'Admin Session Security (403 thiếu header -> 200 login -> 401 proxy sig -> logout)', async () => {
    const blocked = await http(`${opts.apiUrl}/api/v1/admin/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: creds.adminEmail, password: creds.adminPass }),
    });
    assert.equal(blocked.status, 403, `Thiếu X-Sonara-Admin phải trả 403 (nhận ${blocked.status})`);

    const login = await http(`${opts.apiUrl}/api/v1/admin/session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sonara-Admin': 'website',
        Origin: opts.adminOrigin,
      },
      body: JSON.stringify({ email: creds.adminEmail, password: creds.adminPass }),
    });
    assert.equal(login.status, 200, `Admin login thất bại (${login.status}: ${login.json?.message || ''})`);
    adminToken = login.json?.data?.token;
    assert.ok(adminToken, 'Thiếu admin access token');
    const cookie = login.headers.get('set-cookie') || '';
    assert.ok(cookie.includes('sonara_admin_refresh='), 'Thiếu cookie sonara_admin_refresh');

    for (const ep of ['/api/v1/admin/overview', '/api/v1/admin/hum/status', '/api/v1/admin/hum/models']) {
      const r = await http(`${opts.apiUrl}${ep}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(r.status, 200, `${ep} trả ${r.status}`);
    }

    const badSig = await http(`${opts.apiUrl}/api/v1/admin/hum/proxy-audio?path=x&exp=1&sig=bad`);
    assert.equal(badSig.status, 401);

    const out = await http(`${opts.apiUrl}/api/v1/admin/session/logout`, {
      method: 'POST',
      headers: {
        'X-Sonara-Admin': 'website',
        Origin: opts.adminOrigin,
        Cookie: cookie.split(';')[0],
      },
    });
    assert.equal(out.status, 200);
    return 'admin guard & endpoints OK';
  });

  await runner.test('backend', 'A13', 'QBH Gateway (/api/v1/hum/health, chặn MIME sai 400, search WAV + dọn history)', async () => {
    const h = await http(`${opts.apiUrl}/api/v1/hum/health`);
    assert.equal(h.status, 200);
    assert.equal(h.json?.data?.default_search_mode, 'v8_sota');

    const badForm = new FormData();
    badForm.append('audio', new Blob(['not-an-audio'], { type: 'image/png' }), 'fake.png');
    const badRes = await http(`${opts.apiUrl}/api/v1/hum/search`, {
      method: 'POST',
      headers: userToken ? { Authorization: `Bearer ${userToken}` } : {},
      body: badForm,
    });
    assert.equal(badRes.status, 400, `Upload sai MIME phải trả 400 (nhận ${badRes.status})`);

    const wav = makeSineWav(5.0, 16000, 440);
    const form = new FormData();
    form.append('audio', new Blob([wav], { type: 'audio/wav' }), 'probe_5s.wav');
    form.append('mode', 'hum');
    form.append('duration_ms', '5000');
    const sr = await http(`${opts.apiUrl}/api/v1/hum/search`, {
      method: 'POST',
      headers: userToken ? { Authorization: `Bearer ${userToken}` } : {},
      body: form,
      timeoutMs: 60000,
    });
    assert.equal(sr.status, 200, `POST /api/v1/hum/search thất bại (${sr.status}: ${sr.json?.message || ''})`);
    const d = sr.json?.data;
    assert.ok(d?.log_id && d?.search_mode === 'v8_sota', 'Thiếu log_id hoặc search_mode');
    createdHumLogId = d.log_id;

    if (userToken) {
      const hist = await http(`${opts.apiUrl}/api/v1/hum/history`, {
        headers: { Authorization: `Bearer ${userToken}` },
      });
      assert.equal(hist.status, 200);
      assert.ok(Array.isArray(hist.json?.data) && hist.json.data.some(x => x.id === createdHumLogId), 'HumLog vừa tạo chưa xuất hiện trong history');
      const del = await http(`${opts.apiUrl}/api/v1/hum/history/${createdHumLogId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${userToken}` },
      });
      assert.equal(del.status, 200);
    }
    return `engine_used=${d.engine_used}, qbh_online=${h.json.data.online}, latency=${d.latency_ms}ms`;
  });

  await runner.test('backend', 'A14', 'Refresh token (200) -> Logout (200) -> Token cũ bị thu hồi (401)', async () => {
    if (!userToken || !userRefresh) runner.skip('Chưa có token từ A08');
    const ref = await http(`${opts.apiUrl}/api/v1/auth/refresh-token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: userRefresh }),
    });
    assert.equal(ref.status, 200, `Refresh thất bại (${ref.status})`);
    const newAccess = ref.json?.data?.token || userToken;

    const lo = await http(`${opts.apiUrl}/api/v1/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${newAccess}` },
    });
    assert.equal(lo.status, 200);

    const after = await http(`${opts.apiUrl}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${newAccess}` },
    });
    assert.equal(after.status, 401, 'Token sau logout phải trả 401');
    return 'session rotated & revoked OK';
  });

  return { skippedService: false };
}

async function runMediaSuite(opts, runner) {
  runner.section(`Media Import Server (${opts.mediaUrl})`);
  const reachable = await isReachable(`${opts.mediaUrl}/media-api/health`);
  if (!reachable) {
    console.log(`[OFFLINE] Media Server chưa chạy tại ${opts.mediaUrl} (gợi ý: npm --prefix Backend run media)`);
    return { skippedService: true };
  }

  await runner.test('media', 'B01', 'GET /media-api/health trả về 200', async () => {
    const r = await http(`${opts.mediaUrl}/media-api/health`);
    assert.equal(r.status, 200);
    return `keys=${Object.keys(r.json || {}).join(',')}`;
  });

  await runner.test('media', 'B02', 'POST /media-api/jobs thiếu X-Sonara-Client trả 403', async () => {
    const r = await http(`${opts.mediaUrl}/media-api/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://example.com/audio.mp3' }),
    });
    assert.equal(r.status, 403);
  });

  await runner.test('media', 'B03', 'POST /media-api/jobs có X-Sonara-Client nhưng thiếu JWT trả 401', async () => {
    const r = await http(`${opts.mediaUrl}/media-api/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Sonara-Client': 'website' },
      body: JSON.stringify({ url: 'https://example.com/audio.mp3' }),
    });
    assert.equal(r.status, 401);
  });

  await runner.test('media', 'B04', 'GET /media-api/jobs/:id không tồn tại trả 404', async () => {
    const r = await http(`${opts.mediaUrl}/media-api/jobs/nonexistent-${Date.now()}`);
    assert.equal(r.status, 404);
  });

  return { skippedService: false };
}

async function runQbhSuite(opts, runner) {
  runner.section(`Python QBH AI Engine (${opts.qbhUrl})`);
  const reachable = await isReachable(`${opts.qbhUrl}/health`);
  if (!reachable) {
    console.log(`[OFFLINE] QBH Engine chưa chạy tại ${opts.qbhUrl} (gợi ý: node scripts/dev-all.mjs --only qbh)`);
    return { skippedService: true };
  }

  let firstSongId = null;
  let firstSongTitle = null;
  let firstSongDuration = 30;
  let sampleClipWav = null;

  await runner.test('qbh', 'C01', 'GET /health kiểm tra model, device và số lượng bài indexed', async () => {
    const r = await http(`${opts.qbhUrl}/health`);
    assert.equal(r.status, 200);
    assert.equal(r.json?.online, true);
    assert.ok((r.json?.indexed_tracks ?? 0) >= 1, 'indexed_tracks phải >= 1');
    return `model=${r.json.model?.label}, tracks=${r.json.indexed_tracks}, device=${r.json.model?.device}`;
  });

  await runner.test('qbh', 'C02', 'GET /api/state trả danh sách bài hát & checkpoints', async () => {
    const r = await http(`${opts.qbhUrl}/api/state`);
    assert.equal(r.status, 200);
    assert.ok(Array.isArray(r.json?.songs) && r.json.songs.length > 0, 'songs phải không rỗng');
    assert.ok(Array.isArray(r.json?.models) && r.json.models.length > 0, 'models phải không rỗng');
    firstSongId = r.json.songs[0].song_id;
    firstSongTitle = r.json.songs[0].title;
    firstSongDuration = Number(r.json.songs[0].duration) || 30;
    return `songs=${r.json.songs.length}, first=${firstSongTitle}`;
  });

  await runner.test('qbh', 'C03', 'GET /audio/:id hỗ trợ Range bytes=0-1023 -> 206 Partial Content', async () => {
    if (!firstSongId) runner.skip('Không có firstSongId');
    const r = await http(`${opts.qbhUrl}/audio/${firstSongId}`, {
      headers: { Range: 'bytes=0-1023' },
    });
    assert.equal(r.status, 206);
    assert.equal(r.headers.get('accept-ranges'), 'bytes');
    assert.ok(r.headers.get('content-range')?.startsWith('bytes 0-1023/'));
    assert.equal(r.raw.length, 1024);
    return `${r.headers.get('content-range')}`;
  });

  await runner.test('qbh', 'C04', 'GET /audio/:id với Range không hợp lệ trả 416', async () => {
    if (!firstSongId) runner.skip('Không có firstSongId');
    const r = await http(`${opts.qbhUrl}/audio/${firstSongId}`, {
      headers: { Range: 'bytes=999999999-' },
    });
    assert.equal(r.status, 416);
  });

  await runner.test('qbh', 'C05', 'GET /clip/:id trích đoạn 10s WAV hợp lệ (>44 bytes)', async () => {
    if (!firstSongId) runner.skip('Không có firstSongId');
    const dur = Math.min(10, Math.max(4, Math.floor(firstSongDuration)));
    const start = Math.max(0, Math.min(10, Math.floor(firstSongDuration - dur)));
    const r = await http(`${opts.qbhUrl}/clip/${firstSongId}?start=${start}&duration=${dur}`, { timeoutMs: 30000 });
    assert.equal(r.status, 200);
    assert.ok((r.headers.get('content-type') || '').includes('audio/wav'));
    assert.ok(r.raw.length > 44 && r.raw.subarray(0, 4).toString('ascii') === 'RIFF', 'Payload phải là WAV');
    sampleClipWav = r.raw;
    return `wav_bytes=${r.raw.length}`;
  });

  await runner.test('qbh', 'C06', 'POST /api/self-test trả Top-1 chính xác & latency', async () => {
    const r = await http(`${opts.qbhUrl}/api/self-test`, { method: 'POST', timeoutMs: 60000 });
    assert.equal(r.status, 200);
    assert.ok(Array.isArray(r.json?.results) && r.json.results.length >= 1);
    const top1 = r.json.results[0];
    assert.equal(top1.song_id, firstSongId, `Kỳ vọng ${firstSongId} nhưng Top-1 là ${top1.song_id}`);
    return `Top-1=${top1.title} (score=${Number(top1.rank_score).toFixed(4)}, search=${r.json.latency?.search_seconds}s)`;
  });

  await runner.test('qbh', 'C07', 'POST /api/search E2E (clip thật 10s + Bandpass + NR=0.5) -> Top-1', async () => {
    if (!sampleClipWav) runner.skip('Chưa có sampleClipWav từ C05');
    const r = await http(`${opts.qbhUrl}/api/search`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Search-Mode': 'v8_sota',
        'X-Query-Options': JSON.stringify({ trim_silence: false, bandpass: true, noise_reduction: 0.5 }),
      },
      body: sampleClipWav,
      timeoutMs: 60000,
    });
    assert.equal(r.status, 200, `Search thất bại (${r.status}: ${r.json?.error || ''})`);
    assert.ok(Array.isArray(r.json?.results) && r.json.results.length >= 1);
    assert.ok(Array.isArray(r.json?.top20_results));
    const top1 = r.json.results[0];
    assert.equal(top1.song_id, firstSongId, `Kỳ vọng ${firstSongTitle} nhưng Top-1 là ${top1.title}`);
    return `Top-1=${top1.title} (score=${Number(top1.rank_score).toFixed(4)}, encode=${r.json.latency?.encode_seconds}s, search=${r.json.latency?.search_seconds}s)`;
  });

  await runner.test('qbh', 'C08', 'Kiểm tra validation & bảo mật /api/search (400 / 403)', async () => {
    const shortWav = makeSineWav(1.0, 16000, 440);
    const rShort = await http(`${opts.qbhUrl}/api/search`, {
      method: 'POST',
      body: shortWav,
    });
    assert.equal(rShort.status, 400, `Audio < 3s phải trả 400 (nhận ${rShort.status})`);

    const validWav = makeSineWav(4.0, 16000, 440);
    const rBadJson = await http(`${opts.qbhUrl}/api/search`, {
      method: 'POST',
      headers: { 'X-Query-Options': '{bad-json' },
      body: validWav,
    });
    assert.equal(rBadJson.status, 400);

    const rBadNr = await http(`${opts.qbhUrl}/api/search`, {
      method: 'POST',
      headers: { 'X-Query-Options': JSON.stringify({ noise_reduction: true }) },
      body: validWav,
    });
    assert.equal(rBadNr.status, 400);

    const rBadK = await http(`${opts.qbhUrl}/api/search`, {
      method: 'POST',
      headers: { 'X-Cascade-K': 'abc' },
      body: validWav,
    });
    assert.equal(rBadK.status, 400);

    const rBadOrigin = await http(`${opts.qbhUrl}/api/search`, {
      method: 'POST',
      headers: { Origin: 'https://evil.example', 'Content-Length': '4' },
      body: Buffer.from('test'),
    });
    assert.equal(rBadOrigin.status, 403);
    return 'short_audio=400, bad_json=400, bool_nr=400, bad_k=400, bad_origin=403';
  });

  await runner.test('qbh', 'C09', 'POST /api/feedback với JSON lỗi trả 400', async () => {
    const r = await http(`${opts.qbhUrl}/api/feedback`, {
      method: 'POST',
      body: '{invalid',
    });
    assert.equal(r.status, 400);
  });

  return { skippedService: false };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  const runner = createRunner();
  const offlineTargets = [];

  if (opts.target === 'all' || opts.target === 'backend') {
    const res = await runBackendSuite(opts, runner);
    if (res.skippedService) offlineTargets.push(`backend (${opts.apiUrl})`);
  }
  if (opts.target === 'all' || opts.target === 'media') {
    const res = await runMediaSuite(opts, runner);
    if (res.skippedService) offlineTargets.push(`media (${opts.mediaUrl})`);
  }
  if (opts.target === 'all' || opts.target === 'qbh') {
    const res = await runQbhSuite(opts, runner);
    if (res.skippedService) offlineTargets.push(`qbh (${opts.qbhUrl})`);
  }

  const passed = runner.records.filter(r => r.status === 'PASS').length;
  const failed = runner.records.filter(r => r.status === 'FAIL').length;
  const skipped = runner.records.filter(r => r.status === 'SKIP').length;

  console.log('\n=== TỔNG KẾT KIỂM THỬ API ===');
  console.log(`PASS: ${passed} | FAIL: ${failed} | SKIP: ${skipped} | Dịch vụ offline: ${offlineTargets.length ? offlineTargets.join(', ') : 'Không có'}`);

  if (opts.jsonOut) {
    const outPath = path.resolve(opts.jsonOut);
    await fs.writeFile(
      outPath,
      JSON.stringify(
        {
          timestamp: new Date().toISOString(),
          targets: { apiUrl: opts.apiUrl, mediaUrl: opts.mediaUrl, qbhUrl: opts.qbhUrl },
          offlineTargets,
          summary: { passed, failed, skipped, total: runner.records.length },
          results: runner.records,
        },
        null,
        2,
      ),
      'utf8',
    );
    console.log(`Đã xuất báo cáo JSON: ${outPath}`);
  }

  if (failed > 0 || (opts.strict && offlineTargets.length > 0)) {
    process.exitCode = 1;
  }
}

main().catch(err => {
  console.error('Lỗi thực thi script kiểm thử:', err.message);
  process.exitCode = 1;
});
