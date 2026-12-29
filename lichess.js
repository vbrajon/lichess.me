// 100% client-side Lichess API module for lichess.me
// - OAuth 2.0 PKCE (no backend / no secret)
// - User games history (NDJSON)
// - Live Event Stream (/api/stream/event)
// - Board Play API (seek, challenge friend, challenge AI, live game stream, moves, resign/draw/abort)

const CLIENT_ID = 'lichess.me';
const STORAGE_TOKEN = 'lichess_oauth_token_v2';
const STORAGE_USER = 'lichess_oauth_user_v2';
const SESSION_VERIFIER = 'lichess_pkce_verifier';
const SESSION_STATE = 'lichess_pkce_state';

function base64UrlEncode(bytes) {
  let str = '';
  for (let i = 0; i < bytes.length; i++) str += String.fromCharCode(bytes[i]);
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function randomString(len = 48) {
  const arr = new Uint8Array(len);
  crypto.getRandomValues(arr);
  return base64UrlEncode(arr);
}

async function sha256Base64Url(input) {
  const data = new TextEncoder().encode(input);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return base64UrlEncode(new Uint8Array(hash));
}

export function getRedirectUri() {
  return `${window.location.origin}/`;
}

export function getSavedLichessAuth() {
  const token = localStorage.getItem(STORAGE_TOKEN);
  const rawUser = localStorage.getItem(STORAGE_USER);
  if (!token) return null;
  try {
    return { token, user: rawUser ? JSON.parse(rawUser) : null };
  } catch {
    return { token, user: null };
  }
}

export async function startLichessLogin() {
  const verifier = randomString(48);
  const state = randomString(16);
  const challenge = await sha256Base64Url(verifier);

  sessionStorage.setItem(SESSION_VERIFIER, verifier);
  sessionStorage.setItem(SESSION_STATE, state);

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: CLIENT_ID,
    redirect_uri: getRedirectUri(),
    code_challenge_method: 'S256',
    code_challenge: challenge,
    scope: 'board:play challenge:write follow:read',
    state,
  });

  window.location.href = `https://lichess.org/oauth?${params.toString()}`;
}

export async function handleLichessOAuthCallback() {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('code');
  const returnedState = params.get('state');
  const error = params.get('error');

  if (error) {
    window.history.replaceState({}, '', getRedirectUri());
    throw new Error(`Lichess OAuth denied: ${error}`);
  }
  if (!code) return null;

  const verifier = sessionStorage.getItem(SESSION_VERIFIER);
  const expectedState = sessionStorage.getItem(SESSION_STATE);
  sessionStorage.removeItem(SESSION_VERIFIER);
  sessionStorage.removeItem(SESSION_STATE);
  window.history.replaceState({}, '', getRedirectUri());

  if (!verifier || (expectedState && returnedState !== expectedState)) {
    throw new Error('Invalid OAuth PKCE state. Please try signing in again.');
  }

  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: CLIENT_ID,
    redirect_uri: getRedirectUri(),
    code,
    code_verifier: verifier,
  });

  const tokenRes = await fetch('https://lichess.org/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  if (!tokenRes.ok) {
    const txt = await tokenRes.text().catch(() => '');
    throw new Error(`Lichess token exchange failed (${tokenRes.status}) ${txt}`);
  }

  const tokenData = await tokenRes.json();
  const token = tokenData.access_token;
  localStorage.setItem(STORAGE_TOKEN, token);

  const user = await fetchLichessAccount(token);
  localStorage.setItem(STORAGE_USER, JSON.stringify(user));
  return { token, user };
}

export async function fetchLichessAccount(token) {
  const res = await fetch('https://lichess.org/api/account', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    if (res.status === 401) {
      localStorage.removeItem(STORAGE_TOKEN);
      localStorage.removeItem(STORAGE_USER);
    }
    throw new Error(`Lichess /api/account HTTP ${res.status}`);
  }
  return await res.json();
}

export async function logoutLichess(token) {
  localStorage.removeItem(STORAGE_TOKEN);
  localStorage.removeItem(STORAGE_USER);
  if (token) {
    try {
      await fetch('https://lichess.org/api/token', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch (_) {}
  }
}

export async function fetchLichessGamePgn(gameId, token = null) {
  const cleanId = gameId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8);
  const headers = { Accept: 'application/x-chess-pgn' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`https://lichess.org/game/export/${cleanId}?evals=0&clocks=1`, { headers });
  if (!res.ok) throw new Error(`Lichess export HTTP ${res.status}`);
  return await res.text();
}

export async function fetchLichessFollowing(token) {
  if (!token) return { ok: false, needReauth: false, users: [] };
  try {
    const res = await fetch('https://lichess.org/api/rel/following', {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/x-ndjson' },
    });
    if (res.status === 401 || res.status === 403) {
      return { ok: false, needReauth: true, users: [] };
    }
    if (!res.ok) return { ok: false, needReauth: false, users: [] };
    const text = await res.text();
    const users = [];
    for (const line of text.split('\n')) {
      const t = line.trim();
      if (!t) continue;
      try {
        const u = JSON.parse(t);
        if (u.username) {
          users.push({
            id: u.id || u.username.toLowerCase(),
            username: u.username,
            online: Boolean(u.online),
            rating: u.perfs?.rapid?.rating || u.perfs?.blitz?.rating || 0,
          });
        }
      } catch (_) {}
    }
    return { ok: true, needReauth: false, users };
  } catch {
    return { ok: false, needReauth: false, users: [] };
  }
}

export async function fetchLichessUserGames(username, { max = 15, until = null, since = null, token = null } = {}) {
  const clean = username.trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (!clean) throw new Error('Enter a Lichess username');

  const headers = { Accept: 'application/x-ndjson' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const untilQs = until ? `&until=${Math.floor(until)}` : '';
  const sinceQs = since ? `&since=${Math.floor(since)}` : '';
  const url = `https://lichess.org/api/games/user/${encodeURIComponent(clean)}?max=${max}${untilQs}${sinceQs}&pgnInJson=true&opening=true&clocks=true&evals=false`;
  let res = await fetch(url, { headers });
  const h = window.location.hostname;
  if (!res.ok && (h === 'localhost' || h === '127.0.0.1' || h.startsWith('192.168.'))) {
    try {
      const localRes = await fetch(`/lichess/user/${encodeURIComponent(clean)}?max=${max}${untilQs}${sinceQs}`, { headers });
      if (localRes.ok) res = localRes;
    } catch (_) {}
  }
  if (!res.ok) {
    throw new Error(res.status === 404 ? `Lichess user "${clean}" not found` : `Lichess HTTP ${res.status}`);
  }

  const text = await res.text();
  const games = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const g = JSON.parse(trimmed);
      if (!g.pgn) continue;
      const wName = g.players?.white?.user?.name || (g.players?.white?.aiLevel ? `Stockfish Lv.${g.players.white.aiLevel}` : 'White');
      const bName = g.players?.black?.user?.name || (g.players?.black?.aiLevel ? `Stockfish Lv.${g.players.black.aiLevel}` : 'Black');
      const result = g.winner === 'white' ? '1–0' : g.winner === 'black' ? '0–1' : '½–½';
      const plies = g.moves ? g.moves.trim().split(/\s+/).filter(Boolean).length : 0;
      games.push({
        id: g.id,
        url: `https://lichess.org/${g.id}`,
        endTime: Math.floor((g.lastMoveAt || g.createdAt || Date.now()) / 1000),
        speed: g.speed || g.perf || 'standard',
        opening: g.opening?.name || '',
        status: g.status || '',
        moves: Math.ceil(plies / 2),
        result,
        white: { username: wName, rating: g.players?.white?.rating || 0 },
        black: { username: bName, rating: g.players?.black?.rating || 0 },
        pgn: g.pgn,
      });
    } catch (_) {}
  }

  return games;
}

function extractLichessError(j, fallback) {
  if (!j || typeof j !== 'object') return fallback;
  if (typeof j.error === 'string') return j.error;
  if (j.error && typeof j.error === 'object') return extractLichessError(j.error, fallback);
  const parts = Object.entries(j).map(([k, v]) => {
    const val = Array.isArray(v) ? v.join(', ') : (typeof v === 'string' ? v : JSON.stringify(v));
    return `${k}: ${val}`;
  });
  return parts.length ? parts.join(' · ') : fallback;
}

async function lichessPostForm(path, token, params = {}) {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') body.set(k, String(v));
  }
  const res = await fetch(`https://lichess.org${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try { msg = extractLichessError(await res.json(), msg); } catch (_) {}
    throw new Error(msg);
  }
  const ct = res.headers.get('content-type') || '';
  return ct.includes('json') ? await res.json() : await res.text();
}

export function startBoardSeek(token, { timeMin = 10, increment = 0, rated = true, color = 'random' }, { onError, onClosed } = {}) {
  const controller = new AbortController();
  const body = new URLSearchParams({
    rated: String(rated),
    time: String(timeMin),
    increment: String(increment),
    variant: 'standard',
  });
  if (color && color !== 'random') body.set('color', color);

  fetch('https://lichess.org/api/board/seek', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
    signal: controller.signal,
  })
    .then(async (res) => {
      if (!res.ok) {
        let msg = `Seek rejected (HTTP ${res.status})`;
        try { msg = extractLichessError(await res.json(), msg); } catch (_) {}
        onError?.(new Error(msg));
        return;
      }
      const reader = res.body?.getReader();
      if (reader) {
        while (true) {
          const { done } = await reader.read();
          if (done) break;
        }
      }
      onClosed?.();
    })
    .catch((err) => {
      if (err.name !== 'AbortError') onError?.(err);
    });

  return () => controller.abort();
}

export async function challengeAi(token, { level = 3, limitSec = 300, increment = 3, color = 'random' }) {
  return await lichessPostForm('/api/challenge/ai', token, {
    level,
    'clock.limit': limitSec,
    'clock.increment': increment,
    color,
    variant: 'standard',
  });
}

export async function challengeUser(token, username, { limitSec = 180, increment = 2, rated = false, color = 'random' }) {
  const clean = username.trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (!clean) throw new Error('Enter an opponent username');
  return await lichessPostForm(`/api/challenge/${encodeURIComponent(clean)}`, token, {
    rated: String(rated),
    'clock.limit': limitSec,
    'clock.increment': increment,
    color,
    variant: 'standard',
  });
}

export async function acceptChallenge(token, challengeId) {
  return await lichessPostForm(`/api/challenge/${challengeId}/accept`, token);
}

export async function declineChallenge(token, challengeId) {
  return await lichessPostForm(`/api/challenge/${challengeId}/decline`, token);
}

export async function sendBoardMove(token, gameId, uciMove) {
  return await lichessPostForm(`/api/board/game/${gameId}/move/${uciMove}`, token);
}

export async function resignBoardGame(token, gameId) {
  return await lichessPostForm(`/api/board/game/${gameId}/resign`, token);
}

export async function abortBoardGame(token, gameId) {
  return await lichessPostForm(`/api/board/game/${gameId}/abort`, token);
}

export async function offerDrawBoardGame(token, gameId, accept = true) {
  return await lichessPostForm(`/api/board/game/${gameId}/draw/${accept ? 'yes' : 'no'}`, token);
}

export function streamBoardGame(token, gameId, { onFull, onState, onError, onClose }) {
  const controller = new AbortController();
  let stopped = false;

  (async () => {
    try {
      const res = await fetch(`https://lichess.org/api/board/game/stream/${gameId}`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/x-ndjson' },
        signal: controller.signal,
      });
      if (!res.ok) {
        let msg = `Game stream HTTP ${res.status}`;
        try { msg = extractLichessError(await res.json(), msg); } catch (_) {}
        throw new Error(msg);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (!stopped) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, idx).trim();
          buffer = buffer.slice(idx + 1);
          if (!line) continue;
          try {
            const ev = JSON.parse(line);
            if (ev.type === 'gameFull') onFull?.(ev);
            else if (ev.type === 'gameState') onState?.(ev);
          } catch (_) {}
        }
      }
      onClose?.();
    } catch (err) {
      if (!stopped && err.name !== 'AbortError') onError?.(err);
    }
  })();

  return () => { stopped = true; controller.abort(); };
}

export function startLichessEventStream(token, { onGameStart, onGameFinish, onChallenge, onChallengeCanceled, onStatus }) {
  const controller = new AbortController();
  let stopped = false;

  const stop = () => {
    if (stopped) return;
    stopped = true;
    window.removeEventListener('pagehide', stop);
    controller.abort();
  };
  window.addEventListener('pagehide', stop);

  async function connect() {
    let backoffMs = 2000;
    while (!stopped) {
      let waitMs = backoffMs;
      try {
        onStatus?.('connecting', 'Connecting live stream...');
        const res = await fetch('https://lichess.org/api/stream/event', {
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/x-ndjson' },
          signal: controller.signal,
        });
        if (!res.ok) {
          if (res.status === 401) { onStatus?.('error', 'Token expired — please sign in again'); stop(); return; }
          if (res.status === 429) {
            const ra = Number(res.headers.get('Retry-After'));
            waitMs = Number.isFinite(ra) && ra > 0 ? (ra + 2) * 1000 : 65000;
            backoffMs = 65000;
          }
          throw new Error(`HTTP ${res.status}`);
        }
        backoffMs = 2000;
        onStatus?.('connected', 'Live stream connected');
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!stopped) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let idx;
          while ((idx = buffer.indexOf('\n')) !== -1) {
            const line = buffer.slice(0, idx).trim();
            buffer = buffer.slice(idx + 1);
            if (!line) continue;
            try {
              const ev = JSON.parse(line);
              if (ev.type === 'gameStart' && ev.game) onGameStart?.(ev.game);
              else if (ev.type === 'gameFinish' && ev.game) onGameFinish?.(ev.game);
              else if (ev.type === 'challenge' && ev.challenge) onChallenge?.(ev.challenge);
              else if ((ev.type === 'challengeCanceled' || ev.type === 'challengeDeclined') && ev.challenge) onChallengeCanceled?.(ev.challenge);
            } catch (_) {}
          }
        }
      } catch (err) {
        if (stopped || err.name === 'AbortError') return;
        onStatus?.('reconnecting', `Reconnecting in ${Math.round(waitMs / 1000)}s...`);
        await new Promise((r) => setTimeout(r, waitMs));
        backoffMs = Math.min(65000, Math.max(backoffMs * 2, 4000));
      }
    }
  }

  connect();
  return stop;
}
