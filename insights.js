import {
  IS_IOS, analyzeGame, isValidFen, uciListToPgn, ensureOpeningBook,
  getGameCacheKey, getCachedAnalysis, saveCachedAnalysis, getCachedAccuracy,
  getRecentCachedIndex, extractGameInsights, loadAllCachedInsights,
  saveCachedInsightsBatch, loadCachedUserGames, saveCachedUserGames, hydrateAccIndexFromDb,
} from '/analyzer.js';
import { fetchLichessUserGames, fetchLichessGamePgn } from '/lichess.js';
import { loadBotGamesHistory } from '/play.js';

const STAR_BTN_SVG = `<svg width="18" height="18" viewBox="0 0 24 24" fill="#fff"><circle cx="12" cy="12" r="9.5" fill="rgba(255,255,255,0.22)"/><path d="M12 5.4l1.95 4.05 4.45.6-3.25 3.1.8 4.4L12 15.4l-3.95 2.15.8-4.4-3.25-3.1 4.45-.6L12 5.4z"/></svg>`;
const BOT_ICON_SVG = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#a8da67" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="8" width="16" height="11" rx="3"/><path d="M12 4v4M9 13h.01M15 13h.01M9.5 16.5h5"/></svg>`;
const LOCAL_ICON_SVG = `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#9a968f" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`;
const PAUSE_SVG = `<svg width="10" height="10" viewBox="0 0 16 16" fill="currentColor"><rect x="3" y="2.5" width="3.6" height="11" rx="1"/><rect x="9.4" y="2.5" width="3.6" height="11" rx="1"/></svg>`;
const PLAY_SVG = `<svg width="10" height="10" viewBox="0 0 16 16" fill="currentColor"><path d="M4.2 2.6a.9.9 0 0 1 1.35-.77l8.2 5.4a.9.9 0 0 1 0 1.54l-8.2 5.4A.9.9 0 0 1 4.2 13.4V2.6z"/></svg>`;
const INS_CHEV_SVG = `<svg class="ins-chev" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>`;
const CHEV_SVG = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>`;
const PAWN_W_SVG = `<svg viewBox="0 0 45 45"><path d="M22.5 9c-2.21 0-4 1.79-4 4 0 .89.29 1.71.78 2.38C17.33 16.5 16 18.59 16 21c0 2.03.94 3.84 2.41 5.03-3 1.06-7.41 5.55-7.41 13.47h23c0-7.92-4.41-12.41-7.41-13.47 1.47-1.19 2.41-3 2.41-5.03 0-2.41-1.33-4.5-3.28-5.62.49-.67.78-1.49.78-2.38 0-2.21-1.79-4-4-4z" fill="#ffffff" stroke="#e4e1db" stroke-width="2.4" stroke-linecap="round"/></svg>`;
const PAWN_B_SVG = `<svg viewBox="0 0 45 45"><path d="M22.5 9c-2.21 0-4 1.79-4 4 0 .89.29 1.71.78 2.38C17.33 16.5 16 18.59 16 21c0 2.03.94 3.84 2.41 5.03-3 1.06-7.41 5.55-7.41 13.47h23c0-7.92-4.41-12.41-7.41-13.47 1.47-1.19 2.41-3 2.41-5.03 0-2.41-1.33-4.5-3.28-5.62.49-.67.78-1.49.78-2.38 0-2.21-1.79-4-4-4z" fill="#23211e" stroke="#e4e1db" stroke-width="2.4" stroke-linecap="round"/></svg>`;

const KEEP_FULL_OPENING = new Set([
  'Center Game', 'Indian Defense', "Bishop's Opening", 'Global Opening',
  'English Defense', 'Polish Defense', 'Barnes Defense', 'Ware Defense', 'Zukertort Defense',
]);

export function shortOpeningName(name) {
  if (!name || KEEP_FULL_OPENING.has(name) || /,\s*with\s+/i.test(name)) return name || '';
  let s = name.replace(/\s+(Defense|Defence|Game|Opening)$/i, '').trim();
  if (/^[A-Za-zÀ-ÿ-]+'s$/.test(s)) s = s.slice(0, -2);
  return s || name;
}

const GENERIC_OPENING_SUBS = new Set([
  'open', 'closed', 'main', 'main line', 'normal', 'classical', 'modern',
  'morphy', 'morphy defense', 'lasker-pelikan', "king's english",
  'orthodox', 'orthodox defense', 'accepted', 'declined',
]);

export function compactOpeningName(full) {
  if (!full) return '';
  const m = full.match(/^([A-E]\d{2}\s*·\s*)?(.+)$/);
  const eco = m ? (m[1] || '') : '';
  const [rawBase, ...rest] = (m ? m[2] : full).trim().split(':');
  const base = shortOpeningName(rawBase.trim());
  if (!rest.length) return `${eco}${base}`;
  const cleanPart = (s) => s.trim().replace(/\s+(Variation|Line)$/i, '').trim();
  const parts = rest.join(':').split(',').map(cleanPart).filter(Boolean);
  let sub = parts[0] || '';
  if (parts.length > 1 && GENERIC_OPENING_SUBS.has(sub.toLowerCase()) && !/^(with\b|delayed\b|main\b|normal\b)/i.test(parts[1])) {
    sub = parts[1];
  }
  return sub ? `${eco}${base}: ${sub}` : `${eco}${base}`;
}

export function lichessOpeningUrl(full) {
  if (!full) return '';
  const slug = full.replace(/^[A-E]\d{2}\s*·\s*/, '').replace(/[:,'’.]/g, '').trim().replace(/\s+/g, '_');
  return slug ? `https://lichess.org/opening/${encodeURIComponent(slug)}` : '';
}
const sameOpeningName = (a, b) => shortOpeningName(a).toLowerCase() === shortOpeningName(b).toLowerCase();

const isLocalDevHost = () => {
  const h = window.location.hostname;
  return h === 'localhost' || h === '127.0.0.1' || h.startsWith('192.168.') || h.startsWith('10.');
};

const countPgnMoves = (pgn) => {
  const nums = (pgn || '').replace(/\[[^\]]*\]/g, ' ').replace(/\{[^}]*\}/g, ' ').match(/\b(\d+)\.(?!\.)/g);
  return nums?.length ? (Number(nums[nums.length - 1].replace('.', '')) || 0) : 0;
};

export function chesscomRefFromUrl(urlStr) {
  const m = (urlStr || '').match(/game\/(live|daily)\/(\d+)/i);
  return m ? { type: 'chesscom', ref: m[1].toLowerCase() === 'daily' ? `daily/${m[2]}` : m[2] } : { type: 'pgn' };
}

function speedIconSvg(speed) {
  const s = (speed || '').toLowerCase();
  if (s.includes('bullet') || s.includes('ultra')) return `<svg width="18" height="18" viewBox="0 0 24 24" fill="#e5a93c"><path d="M5 17l7-11 7 11H5z"/></svg>`;
  if (s.includes('blitz')) return `<svg width="18" height="18" viewBox="0 0 24 24" fill="#f7c631"><path d="M13 2L4.5 13.5H11L10 22l8.5-11.5H12.5L13 2z"/></svg>`;
  if (s.includes('rapid')) return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#81b64c" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="13" r="7.5"/><path d="M12 13l3-3M9.5 3h5"/></svg>`;
  return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#c49a6c" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="5"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>`;
}

const normalizeSpeedBucket = (g, src) => {
  const raw = ((src === 'lichess' ? g.speed : g.timeClass) || '').toLowerCase();
  if (raw.includes('bullet') || raw.includes('ultra')) return 'bullet';
  if (raw.includes('blitz')) return 'blitz';
  if (raw.includes('rapid') || raw.includes('classical')) return 'rapid';
  return 'other';
};

function getGameSideAndOutcome(g, focusLow, src) {
  const playedBlack = Boolean(focusLow && g.black?.username?.toLowerCase() === focusLow);
  const mySide = playedBlack ? 'b' : 'w';
  let outcome = 'draw';
  if (src === 'chesscom') {
    if (g.white?.result === 'win') outcome = playedBlack ? 'loss' : 'win';
    else if (g.black?.result === 'win') outcome = playedBlack ? 'win' : 'loss';
  } else {
    if (g.result === '1–0') outcome = playedBlack ? 'loss' : 'win';
    else if (g.result === '0–1') outcome = playedBlack ? 'win' : 'loss';
  }
  return { playedBlack, mySide, outcome };
}

function annotateTiltFlags(games, focusLow, src) {
  const outcomes = games.map((g) => getGameSideAndOutcome(g, focusLow, src).outcome);
  let streak = 0, prevEnd = 0;
  for (let i = games.length - 1; i >= 0; i--) {
    const t = games[i].endTime || 0;
    streak = t && prevEnd && t >= prevEnd && (t - prevEnd) <= 1800 ? streak + 1 : 1;
    games[i]._longSession = streak >= 6;
    prevEnd = t;
  }
  for (let i = 0; i < games.length; i++) {
    let after2L = false;
    if (i + 2 < games.length && outcomes[i + 1] === 'loss' && outcomes[i + 2] === 'loss') {
      const t0 = games[i].endTime || 0, t2 = games[i + 2].endTime || 0;
      if (!t0 || !t2 || Math.abs(t0 - t2) <= 7200) after2L = true;
    }
    games[i]._after2L = after2L;
  }
}

// --- Declarative 21-Signal Impact Engine (SINGLE source of truth for BOTH stats & click filter!) ---
const accFor = (g, src) => {
  const ck = getGameCacheKey(src === 'lichess' ? { type: 'lichess', id: g.id } : chesscomRefFromUrl(g.url), g.pgn);
  return ck ? getCachedAccuracy(ck) : null;
};

const SIGNAL_DEFS = [
  { k: 'zeitnot', lbl: 'Zeitnot (<30s)', chip: 'Zeitnot', fam: 'clock', needsIns: 1, minN: 4, w: 1.12, match: (c) => Boolean(c.ins?.zeitnot) },
  { k: 'oppCastle', lbl: 'Opposite castling', chip: 'Opposite castling', fam: 'castle', needsIns: 1, minN: 4, w: 1.08, match: (c) => Boolean(c.ins?.oppCastle) },
  { k: 'castledQSide', lbl: 'Queenside castling', chip: 'O-O-O castling', fam: 'castle', needsIns: 1, minN: 5, w: 0.95, match: (c) => Boolean(c.ins?.castledQSide) },
  { k: 'uncastled', lbl: 'Uncastled (m16)', chip: 'Uncastled', fam: 'castle', needsIns: 1, minN: 5, onlyNeg: 1, w: 0.95, match: (c) => Boolean(c.ins?.uncastled) },
  { k: 'phaseEarly', lbl: 'Early finish (<20m)', chip: 'Early finish (<20m)', fam: 'phase', needsIns: 1, minN: 5, w: 1.02, match: (c) => c.ins?.decidedIn === 'early' },
  { k: 'phaseMid', lbl: 'Middlegame finish', chip: 'Middlegame finish', fam: 'phase', needsIns: 1, minN: 6, w: 0.85, match: (c) => c.ins?.decidedIn === 'mid' },
  { k: 'phaseEndgame', lbl: 'Endgames (40+m)', chip: 'Endgames (40+m)', fam: 'phase', needsIns: 1, minN: 5, w: 1.05, match: (c) => c.ins?.decidedIn === 'endgame' },
  { k: 'earlyQ', lbl: 'Early Q-trade', chip: 'Early Q-trade', fam: 'style', needsIns: 1, minN: 4, w: 1.05, match: (c) => Boolean(c.ins?.earlyQueenTrade) },
  { k: 'closed', lbl: 'Closed center', chip: 'Closed center', fam: 'style', needsIns: 1, minN: 5, w: 0.95, match: (c) => c.ins?.structure === 'closed' },
  { k: 'open', lbl: 'Open center', chip: 'Open center', fam: 'style', needsIns: 1, minN: 4, w: 0.95, match: (c) => c.ins?.structure === 'open' },
  { k: 'egRook', lbl: 'Rook endgames', chip: 'Rook endgame', fam: 'endgame', needsIns: 1, minN: 5, w: 1.02, match: (c) => c.ins?.endgameKind === 'rook' },
  { k: 'egQueen', lbl: 'Queen endgames', chip: 'Queen endgame', fam: 'endgame', needsIns: 1, minN: 4, w: 1.02, match: (c) => c.ins?.endgameKind === 'queen' },
  { k: 'egMinor', lbl: 'Minor endgames', chip: 'Minor endgame', fam: 'endgame', needsIns: 1, minN: 4, w: 1.02, match: (c) => c.ins?.endgameKind === 'minor' },
  { k: 'tilt', lbl: 'After 2 losses (Tilt)', chip: 'Tilt (2L)', fam: 'mental', minN: 4, onlyNeg: 1, w: 1.1, match: (c) => Boolean(c.g._after2L) },
  { k: 'lateNight', lbl: 'Late night (23h–4h)', chip: 'Late night (23h–4h)', fam: 'session', minN: 5, w: 1.08, match: (c) => { if (!c.g.endTime) return false; const h = new Date(c.g.endTime * 1000).getHours(); return h >= 23 || h < 4; } },
  { k: 'longSession', lbl: 'Long session (6+)', chip: 'Long session (6+)', fam: 'session', minN: 5, onlyNeg: 1, w: 1.05, match: (c) => Boolean(c.g._longSession) },
  { k: 'offBook', lbl: 'Off-book (≤2 moves)', chip: 'Off-book (≤2m)', fam: 'opening', needsIns: 1, minN: 6, w: 0.98, match: (c) => c.ins && c.ins.bookPlies <= 4 },
  { k: 'deepBook', lbl: 'Deep theory (5+m)', chip: 'Deep theory (5+m)', fam: 'opening', needsIns: 1, minN: 5, w: 1.02, match: (c) => c.ins && c.ins.bookPlies >= 10 },
  // Custom-scored signals (same match predicate used for filtering!)
  { k: 'conversion', lbl: 'Conversion (+3)', chip: 'Conversion (+3)', fam: 'conversion', custom: 1, match: (c) => (c.acc && typeof c.acc.hadWinW === 'boolean') ? (c.mySide === 'w' ? c.acc.hadWinW : c.acc.hadWinB) : Boolean(c.ins && c.ins.maxMyLead >= 5) },
  { k: 'impulse', lbl: 'Impulse blunders (<3s)', chip: 'Impulse blunders (<3s)', fam: 'tactics', custom: 1, match: (c) => (c.acc && typeof c.acc.impW === 'boolean') ? (c.mySide === 'w' ? c.acc.impW : c.acc.impB) : false },
  { k: 'timeout', lbl: 'Lost on time', chip: 'Lost on time', fam: 'clock', custom: 1, match: (c) => c.outcome === 'loss' && (c.src === 'chesscom' ? (c.mySide === 'w' ? c.g.white?.result : c.g.black?.result) === 'timeout' : (c.g.status === 'outoftime' || c.g.status === 'timeout')) },
  { k: 'slowOpen', lbl: 'Slow opening (>25% clk)', chip: 'Slow opening', fam: 'clock', needsIns: 1, custom: 1, match: (c) => c.ins && c.ins.earlyClockPct !== null && c.ins.earlyClockPct >= 25 },
  { k: 'vsHigher', lbl: 'Vs higher rated (+30)', chip: 'Vs +30 Elo', fam: 'mental', custom: 1, match: (c) => { const my = c.mySide === 'b' ? c.g.black?.rating : c.g.white?.rating, op = c.mySide === 'b' ? c.g.white?.rating : c.g.black?.rating; return Boolean(my && op && op >= my + 30); } },
  { k: 'collapse', lbl: 'Lost winning pos.', chip: 'Collapse', fam: 'mental', custom: 1, match: (c) => c.outcome === 'loss' && ((c.acc && typeof c.acc.evColW === 'boolean') ? (c.mySide === 'w' ? c.acc.evColW : c.acc.evColB) : Boolean(c.ins?.collapse)) },
  { k: 'comeback', lbl: 'Won losing pos.', chip: 'Comeback', fam: 'mental', custom: 1, match: (c) => c.outcome === 'win' && ((c.acc && typeof c.acc.evComW === 'boolean') ? (c.mySide === 'w' ? c.acc.evComW : c.acc.evComB) : Boolean(c.ins?.comeback)) },
];
const SIGNAL_MAP = new Map(SIGNAL_DEFS.map((d) => [d.k, d]));

// --- Chess.com Public API Direct Fetcher ---
const mapChessComGame = (g) => ({
  url: g.url, id: g.url?.split('/').pop() || '', endTime: g.end_time,
  timeClass: g.time_class, timeControl: g.time_control, moves: countPgnMoves(g.pgn),
  white: { username: g.white?.username || 'White', rating: g.white?.rating || 0, result: g.white?.result || '' },
  black: { username: g.black?.username || 'Black', rating: g.black?.rating || 0, result: g.black?.result || '' },
  pgn: g.pgn,
});

async function pullChessComBatch(pager, batchSize = 50, onProgress = null) {
  const out = [];
  while (out.length < batchSize) {
    if (pager.buffer.length) { out.push(mapChessComGame(pager.buffer.shift())); continue; }
    if (pager.archiveIdx < 0) { pager.exhausted = true; break; }
    const urls = [];
    for (let k = 0; k < (batchSize >= 500 ? 4 : 2) && pager.archiveIdx >= 0; k++) urls.push(pager.archives[pager.archiveIdx--]);
    const resps = await Promise.all(urls.map((u) => fetch(u).then((r) => (r.ok ? r.json() : null)).catch(() => null)));
    for (const d of resps) if (d?.games) pager.buffer.push(...d.games.filter((g) => g.pgn && g.rules === 'chess').reverse());
    if (onProgress) onProgress(out.length + Math.min(pager.buffer.length, batchSize - out.length));
  }
  if (!pager.buffer.length && pager.archiveIdx < 0) pager.exhausted = true;
  return out;
}

async function fetchChessComPlayerDirect(username, initialCount = 100) {
  const clean = username.toLowerCase().replace(/[^a-z0-9_-]/g, '');
  const [pRes, aRes] = await Promise.all([
    fetch(`https://api.chess.com/pub/player/${encodeURIComponent(clean)}`),
    fetch(`https://api.chess.com/pub/player/${encodeURIComponent(clean)}/games/archives`),
  ]);
  if (!aRes.ok) throw new Error(aRes.status === 404 ? `Chess.com user "${username}" not found` : `Chess.com HTTP ${aRes.status}`);
  const profile = pRes.ok ? await pRes.json() : { username: clean };
  const { archives = [] } = await aRes.json();
  const pager = { user: username, archives, archiveIdx: archives.length - 1, buffer: [], loading: false, exhausted: !archives.length };
  const games = await pullChessComBatch(pager, initialCount);
  return { player: { username: profile.username || username, avatar: profile.avatar || null }, games, pager };
}

export function initInsights(ctx) {
  const { $, state, escapeHtml, showToast, loadPrefs, savePrefs, recordRecentList, ensureSession, syncUrl, cancelBgAccuracyQueue, getReview, getPlay, getPuzzles } = ctx;

  const getCachedList = (src) => (src === 'lichess' ? state.cachedLichessGames : state.cachedGames);
  const getUserInput = (src) => (src === 'lichess' ? $('lichessUserInput') : $('chesscomUserInput')).value.trim();
  const getSourceTcGames = (src) => {
    const all = getCachedList(src), tcs = state.filter.tcs;
    return tcs.size ? all.filter((g) => tcs.has(normalizeSpeedBucket(g, src))) : all;
  };
  const getSourceBaseGames = (src) => getSourceTcGames(src).slice(0, state.filter.count);

  function getSourceFilteredGames(src) {
    const base = getSourceBaseGames(src), f = state.filter;
    const hasSide = f.side && f.side !== 'all';
    if (!hasSide && !f.opening && !f.phase && !f.tag) return base;
    const focusLow = getUserInput(src).toLowerCase();
    if (f.tag === 'tilt' || f.tag === 'longSession') annotateTiltFlags(getCachedList(src), focusLow, src);
    const sigDef = f.tag ? SIGNAL_MAP.get(f.tag) : null;
    return base.filter((g) => {
      const { mySide, outcome } = getGameSideAndOutcome(g, focusLow, src);
      if (hasSide && mySide !== f.side) return false;
      if (!f.opening && !f.phase && !sigDef) return true;
      const ins = g._ins;
      if ((f.opening || f.phase || sigDef?.needsIns) && !ins) return false;
      if (f.opening && (mySide !== f.opening.side || !sameOpeningName(ins.openingFamily, f.opening.family))) return false;
      if (f.phase && ins.decidedIn !== f.phase) return false;
      if (sigDef && !sigDef.match({ g, ins, acc: accFor(g, src), mySide, outcome, src })) return false;
      return true;
    });
  }

  function updateInsightsBtnStatus(source = state.sourceTab) {
    if (source !== state.sourceTab || (source !== 'lichess' && source !== 'chesscom')) return;
    const f = state.filter, btn = $('analyzeInsightsBtn'), barWrap = $('analyzeInsightsBarWrap'), barFill = $('analyzeInsightsBar'), slot = $('analyzeInsightsSlot');
    const setChev = () => {
      if (slot.dataset.pauseToggle) { delete slot.dataset.pauseToggle; slot.classList.remove('paused'); slot.title = ''; slot.innerHTML = INS_CHEV_SVG; }
    };
    if (f.scanning && f.scanTotal > 0) {
      const pct = Math.max(2, Math.min(99, Math.floor((f.scanDone / f.scanTotal) * 100)));
      barWrap.classList.remove('hidden'); barFill.className = 'ins-btn-bar-fill scanning'; barFill.style.width = `${pct}%`;
      btn.title = `Scanning ${f.scanDone} / ${f.scanTotal} games (${pct}%)`; setChev(); return;
    }
    const games = getSourceFilteredGames(source);
    let tot = 0, done = 0;
    for (const g of games) {
      if (g._unscorable) continue;
      const ck = getGameCacheKey(source === 'lichess' ? { type: 'lichess', id: g.id } : chesscomRefFromUrl(g.url), g.pgn);
      if (!ck) continue;
      tot++; if (getCachedAccuracy(ck)) done++;
    }
    if (tot > 0 && done < tot && (state.bgAccRunning || state.bgAccPaused)) {
      const pct = Math.max(2, Math.min(99, Math.floor((done / tot) * 100)));
      barWrap.classList.remove('hidden'); barFill.className = `ins-btn-bar-fill${state.bgAccPaused ? ' paused' : ''}`; barFill.style.width = `${pct}%`;
      btn.title = `${state.bgAccPaused ? 'Paused' : 'Scoring'} ${done} / ${tot} games (${pct}%)`;
      const wantMode = state.bgAccPaused ? 'play' : 'pause';
      if (slot.dataset.pauseToggle !== '1' || slot.dataset.iconMode !== wantMode) {
        slot.dataset.pauseToggle = '1';
        slot.dataset.iconMode = wantMode;
        slot.classList.toggle('paused', state.bgAccPaused);
        slot.innerHTML = state.bgAccPaused ? PLAY_SVG : PAUSE_SVG;
      }
      slot.title = state.bgAccPaused ? `Resume scoring (${done}/${tot})` : `Pause scoring (${done}/${tot})`;
      return;
    }
    barWrap.classList.add('hidden'); barFill.style.width = '0%'; btn.title = 'Toggle Insights'; setChev();
  }

  function syncFilterToolbarUI(source = state.sourceTab) {
    if (source !== state.sourceTab || (source !== 'lichess' && source !== 'chesscom')) return;
    const f = state.filter, hasGames = getCachedList(source).length > 0;
    $('analyzeFilterBar').classList.toggle('hidden', !hasGames);
    document.querySelectorAll('#analyzeCountSeg .count-seg-btn').forEach((b) => b.classList.toggle('active', Number(b.dataset.count) === f.count));
    document.querySelectorAll('#analyzeTcPills .tc-pill').forEach((b) => b.classList.toggle('active', f.tcs.has(b.dataset.tc)));
    document.querySelectorAll('#analyzeSidePills .side-pill').forEach((b) => b.classList.toggle('active', f.side === b.dataset.side));
    $('analyzeInsightsBtn').classList.toggle('open', f.open);
    $('analyzeInsightsDrawer').classList.toggle('hidden', !hasGames || !f.open);

    const badge = $('analyzeActiveFilterBtn'), parts = [];
    if (f.opening) parts.push(`${f.opening.side === 'w' ? 'W' : 'B'} · ${shortOpeningName(f.opening.family)}`);
    if (f.phase) parts.push(f.phase === 'early' ? 'Opening' : f.phase === 'mid' ? 'Middlegame' : 'Endgame');
    if (f.tag) parts.push(SIGNAL_MAP.get(f.tag)?.chip || f.tag);
    badge.classList.toggle('hidden', !parts.length);
    if (parts.length) badge.innerHTML = `<span>${escapeHtml(parts.join(' + '))}</span><b>×</b>`;
    updateInsightsBtnStatus(source);
  }

  async function ensureInsightsScanned(source = state.sourceTab) {
    if (source !== state.sourceTab || (source !== 'lichess' && source !== 'chesscom')) return;
    const f = state.filter, base = getSourceBaseGames(source), focusLow = getUserInput(source).toLowerCase();
    await Promise.all([hydrateAccIndexFromDb(), ensureOpeningBook()]);
    const cachedMap = await loadAllCachedInsights();
    const missing = [];
    for (const g of base) {
      if (g._ins && g._insUser === focusLow) continue;
      const ck = getGameCacheKey(source === 'lichess' ? { type: 'lichess', id: g.id } : chesscomRefFromUrl(g.url), g.pgn);
      const insKey = ck ? `${ck}:${focusLow}` : null;
      const hit = insKey ? cachedMap.get(insKey) : null;
      if (hit) { g._ins = hit; g._insUser = focusLow; }
      else missing.push({ g, insKey });
    }
    if (!missing.length) {
      f.scanning = false; f.scanDone = 0; f.scanTotal = 0;
      updateInsightsBtnStatus(source); renderInsightsDrawer(source);
      if (f.opening || f.phase || f.tag) rerenderVisibleGamesList({ source });
      return;
    }
    const token = ++f.scanToken;
    f.scanning = true; f.scanTotal = base.length; f.scanDone = base.length - missing.length;
    updateInsightsBtnStatus(source);
    if (f.open) renderInsightsDrawer(source);
    const toPersist = [];
    let lastBtn = performance.now(), lastDraw = lastBtn;
    try {
      for (let i = 0; i < missing.length; i += 32) {
        if (f.scanToken !== token) return;
        const end = Math.min(i + 32, missing.length);
        for (let j = i; j < end; j++) {
          const { g, insKey } = missing[j];
          const { mySide, outcome } = getGameSideAndOutcome(g, focusLow, source);
          g._ins = extractGameInsights(g.pgn, mySide, outcome) || { eco: '', openingName: '', openingFamily: 'Other', bookPlies: 0, fullMoves: g.moves || 0, decidedIn: 'mid', structure: 'semi-open', maxMyLead: 0, maxOppLead: 0 };
          g._insUser = focusLow;
          if (insKey) toPersist.push({ key: insKey, data: g._ins });
        }
        f.scanDone = base.length - missing.length + end;
        const now = performance.now();
        if (now - lastBtn >= 90) { lastBtn = now; updateInsightsBtnStatus(source); }
        if (f.open && end < missing.length && now - lastDraw >= 850) { lastDraw = now; renderInsightsDrawer(source); }
        await new Promise((r) => setTimeout(r, 0));
      }
      if (f.scanToken === token && toPersist.length) saveCachedInsightsBatch(toPersist).catch(() => {});
    } finally {
      if (f.scanToken === token) {
        f.scanning = false; f.scanDone = 0; f.scanTotal = 0;
        updateInsightsBtnStatus(source); renderInsightsDrawer(source);
        if (f.opening || f.phase || f.tag) rerenderVisibleGamesList({ source });
      }
    }
  }

  function renderInsightsDrawer(source = state.sourceTab) {
    if (source !== state.sourceTab || (source !== 'lichess' && source !== 'chesscom')) return;
    const f = state.filter, drawer = $('analyzeInsightsDrawer');
    if (!f.open) return;
    const base = getSourceBaseGames(source), focusLow = getUserInput(source).toLowerCase();
    if (!base.length) { drawer.innerHTML = `<div class="ins-score-sub">No games match the selected filter.</div>`; return; }

    annotateTiltFlags(getCachedList(source), focusLow, source);
    let allWN = 0, allWPts = 0, allBN = 0, allBPts = 0;
    const scoped = [];
    for (const g of base) {
      const m = getGameSideAndOutcome(g, focusLow, source);
      const pts = m.outcome === 'win' ? 1 : m.outcome === 'draw' ? 0.5 : 0;
      if (m.mySide === 'w') { allWN++; allWPts += pts; } else { allBN++; allBPts += pts; }
      if (!f.side || f.side === 'all' || m.mySide === f.side) scoped.push({ g, ...m, pts });
    }
    if (!scoped.length) { drawer.innerHTML = `<div class="ins-score-sub">No ${f.side === 'w' ? 'White' : 'Black'} games in this window.</div>`; return; }

    let wins = 0, losses = 0, draws = 0, accSum = 0, accCount = 0, impulseScoredN = 0;
    const opMap = new Map();
    const buckets = Object.fromEntries(SIGNAL_DEFS.map((d) => [d.k, { n: 0, pts: 0 }]));

    for (const it of scoped) {
      if (it.outcome === 'win') wins++; else if (it.outcome === 'loss') losses++; else draws++;
      const acc = accFor(it.g, source), myAcc = acc ? (it.mySide === 'b' ? acc.bAcc : acc.wAcc) : null;
      if (myAcc !== null && Number.isFinite(myAcc)) { accSum += myAcc; accCount++; }
      if (acc && typeof acc.impW === 'boolean') impulseScoredN++;
      const c = { g: it.g, ins: it.g._ins, acc, mySide: it.mySide, outcome: it.outcome, src: source };
      if (c.ins) {
        const fam = c.ins.openingFamily || 'Other', k = `${it.mySide}|${fam}`;
        let op = opMap.get(k); if (!op) { op = { side: it.mySide, family: fam, n: 0, pts: 0, accSum: 0, accN: 0 }; opMap.set(k, op); }
        op.n++; op.pts += it.pts; if (myAcc !== null && Number.isFinite(myAcc)) { op.accSum += myAcc; op.accN++; }
      }
      for (const d of SIGNAL_DEFS) {
        if (d.needsIns && !c.ins) continue;
        if (d.match(c)) { buckets[d.k].n++; buckets[d.k].pts += it.pts; }
      }
    }

    const N = scoped.length, overallPct = ((wins + draws * 0.5) / N) * 100;
    const fmtShare = (n) => (!N || !n ? '0%' : (n / N) * 100 < 1 ? '<1%' : `${Math.round((n / N) * 100)}%`);
    const fmtDelta = (v) => `${v >= 0 ? '+' : '−'}${Math.abs(Math.round(v))} pts`;
    const avgAcc = accCount ? (accSum / accCount).toFixed(1) : '—';
    const wPctStr = allWN ? `${Math.round((allWPts / allWN) * 100)}%` : '—';
    const bPctStr = allBN ? `${Math.round((allBPts / allBN) * 100)}%` : '—';

    // Openings
    const allOps = [...opMap.values()].filter((o) => o.n >= 2).sort((a, b) => b.n - a.n);
    const shownOps = f.moreOps ? allOps : allOps.slice(0, 4);
    const hasMoreOps = allOps.length > 4;
    const opWinCol = (p) => (p >= 55 ? 'var(--green)' : p <= 46 ? '#e86254' : 'var(--text)');
    const openingsHtml = shownOps.map((r) => {
      const pct = Math.round((r.pts / r.n) * 100), accTxt = r.accN ? Math.round(r.accSum / r.accN) : '—';
      const isAct = f.opening && f.opening.side === r.side && sameOpeningName(f.opening.family, r.family);
      const shareTxt = fmtShare(r.n);
      return `<button type="button" class="ins-op-row ${isAct ? 'active' : ''}" data-ins-op-side="${r.side}" data-ins-op-fam="${escapeHtml(r.family)}" title="${escapeHtml(r.family)} (${r.side === 'w' ? 'White' : 'Black'}) · ${shareTxt} (${r.n} games) · ${pct}% win">
        <span class="ins-op-title"><span class="ins-side-pawn">${r.side === 'w' ? PAWN_W_SVG : PAWN_B_SVG}</span><span class="ins-op-title-txt trunc">${escapeHtml(shortOpeningName(r.family))}</span></span>
        <span class="ins-op-n">${shareTxt}</span><span class="ins-op-win" style="color:${opWinCol(pct)}">${pct}%</span><span class="ins-op-acc">${accTxt}</span>
      </button>`;
    }).join('') || `<div class="ins-score-sub" style="padding:4px 0;">—</div>`;

    // Signals (Z-score + family-diverse Top 4)
    const baseP = Math.max(0.15, Math.min(0.85, overallPct / 100)), baseVar = baseP * (1 - baseP), signals = [];
    for (const d of SIGNAL_DEFS) {
      const b = buckets[d.k];
      if (!d.custom) {
        if (b.n < d.minN) continue;
        const delta = (b.pts / b.n) * 100 - overallPct;
        const minAbs = b.n >= 120 ? 3 : b.n >= 40 ? 4.5 : 6;
        if (d.onlyNeg ? delta > -minAbs : Math.abs(delta) < minAbs) continue;
        const z = Math.abs(delta / 100) / Math.sqrt(baseVar / b.n);
        if (z < 0.75) continue;
        signals.push({ k: d.k, lbl: d.lbl, family: d.fam, rawN: b.n, meta: fmtShare(b.n), val: fmtDelta(delta), tone: delta >= 4 ? 'var(--green)' : delta <= -4 ? '#e06c5e' : '#e5b84b', prio: z * (1 + Math.min(20, Math.abs(delta)) / 25) * d.w });
      }
    }
    const pushCustom = (k, rawN, val, tone, prio) => {
      const d = SIGNAL_MAP.get(k);
      signals.push({ k, lbl: d.lbl, family: d.fam, rawN, meta: fmtShare(rawN), val, tone, prio });
    };
    if (buckets.conversion.n >= 6) {
      const cp = Math.round((buckets.conversion.pts / buckets.conversion.n) * 100);
      const zC = Math.abs(cp / 100 - 0.84) / Math.sqrt(0.14 / buckets.conversion.n);
      if ((cp <= 72 || (cp >= 92 && buckets.conversion.n >= 10)) && zC >= 1.1) pushCustom('conversion', buckets.conversion.n, `${cp}% won`, cp >= 92 ? 'var(--green)' : '#e06c5e', zC * 1.05);
    }
    if (impulseScoredN >= 8 && buckets.impulse.n >= 3) {
      const rate = Math.round((buckets.impulse.n / impulseScoredN) * 100);
      if (rate >= 22) pushCustom('impulse', buckets.impulse.n, `${rate}% of g`, rate >= 35 ? '#e06c5e' : '#e5b84b', ((rate - 14) / 10) * Math.min(2, Math.sqrt(impulseScoredN / 15)));
    }
    if (buckets.timeout.n >= 4 && losses > 0) {
      const sh = Math.round((buckets.timeout.n / losses) * 100);
      if (sh >= 28) pushCustom('timeout', buckets.timeout.n, `${sh}% of L`, sh >= 35 ? '#e06c5e' : '#e5b84b', ((sh - 20) / 12) * Math.min(2.2, Math.sqrt(losses / 12)));
    }
    if (buckets.slowOpen.n >= 4) {
      const sh = Math.round((buckets.slowOpen.n / N) * 100), delta = (buckets.slowOpen.pts / buckets.slowOpen.n) * 100 - overallPct;
      const z = Math.abs(delta / 100) / Math.sqrt(baseVar / buckets.slowOpen.n);
      if (sh >= 32 || (Math.abs(delta) >= 6 && z >= 0.85)) pushCustom('slowOpen', buckets.slowOpen.n, fmtDelta(delta), delta <= -5 ? '#e06c5e' : delta >= 5 ? 'var(--green)' : '#e5b84b', Math.max(z * 1.05, sh >= 32 ? (sh - 22) / 10 : 0));
    }
    if (buckets.vsHigher.n >= 5) {
      const hp = Math.round((buckets.vsHigher.pts / buckets.vsHigher.n) * 100);
      const zH = Math.abs(hp / 100 - 0.42) / Math.sqrt(0.24 / buckets.vsHigher.n);
      if (zH >= 1 && (hp >= 52 || hp <= 26)) pushCustom('vsHigher', buckets.vsHigher.n, `${hp}% win`, hp >= 52 ? 'var(--green)' : '#e06c5e', zH * 1.05);
    }
    if (buckets.collapse.n >= 4 && losses >= 8) {
      const sh = Math.round((buckets.collapse.n / losses) * 100);
      if (sh >= 38) pushCustom('collapse', buckets.collapse.n, `${sh}% of L`, '#e06c5e', ((sh - 30) / 14) * Math.min(2, Math.sqrt(losses / 15)));
    }
    if (buckets.comeback.n >= 4 && wins >= 8) {
      const sh = Math.round((buckets.comeback.n / wins) * 100);
      if (sh >= 38) pushCustom('comeback', buckets.comeback.n, `${sh}% of W`, 'var(--green)', ((sh - 30) / 16) * Math.min(1.8, Math.sqrt(wins / 15)));
    }

    signals.sort((a, b) => b.prio - a.prio);
    const top4 = [], rest = [], seenFam = new Set();
    for (const s of signals) { if (top4.length < 4 && !seenFam.has(s.family)) { seenFam.add(s.family); top4.push(s); } else rest.push(s); }
    while (top4.length < 4 && rest.length) top4.push(rest.shift());
    const orderedSigs = top4.concat(rest), hasMoreSigs = orderedSigs.length > 4, shownSigs = f.moreSigs ? orderedSigs : orderedSigs.slice(0, 4);

    // Elo sparkline
    const bySpeed = new Map();
    for (let i = scoped.length - 1; i >= 0; i--) {
      const it = scoped[i], elo = it.mySide === 'b' ? it.g.black?.rating : it.g.white?.rating;
      if (!Number.isFinite(elo) || elo <= 0) continue;
      const sp = normalizeSpeedBucket(it.g, source);
      if (!bySpeed.has(sp)) bySpeed.set(sp, []);
      bySpeed.get(sp).push({ elo, ts: it.g.endTime || 0 });
    }
    let sparkSp = '', sparkSer = [];
    for (const [sp, arr] of bySpeed) if (arr.length > sparkSer.length) { sparkSer = arr; sparkSp = sp; }
    let sparkHtml = '';
    if (sparkSer.length >= 3) {
      const col = { bullet: '#e5a93c', blitz: '#f7c631', rapid: '#81b64c' }[sparkSp] || '#9a968f';
      const pts = sparkSer.length > 56 ? Array.from({ length: 56 }, (_, i) => sparkSer[Math.round((i / 55) * (sparkSer.length - 1))]) : sparkSer;
      const e0 = sparkSer[0].elo, e1 = sparkSer[sparkSer.length - 1].elo, t0 = sparkSer[0].ts, t1 = sparkSer[sparkSer.length - 1].ts;
      const diff = e1 - e0, minE = Math.min(...pts.map((p) => p.elo)), span = Math.max(10, Math.max(...pts.map((p) => p.elo)) - minE);
      const W = 132, H = 22, pad = 2;
      const coords = pts.map((p, i) => `${(pad + (i / (pts.length - 1)) * (W - pad * 2)).toFixed(1)},${(H - pad - ((p.elo - minE) / span) * (H - pad * 2)).toFixed(1)}`);
      let ticks = '';
      if (t0 && t1 && t1 > t0) {
        const useY = (t1 - t0) / (30 * 86400) > 14;
        let prevK = null;
        for (let i = 0; i < pts.length; i++) {
          if (!pts[i].ts) continue;
          const d = new Date(pts[i].ts * 1000), k = useY ? d.getFullYear() : (d.getFullYear() * 12 + d.getMonth());
          if (prevK !== null && k !== prevK) {
            const x = (pad + (i / (pts.length - 1)) * (W - pad * 2)).toFixed(1);
            ticks += `<line x1="${x}" y1="1" x2="${x}" y2="${H - 1}" stroke="rgba(255,255,255,${useY ? '0.2' : '0.14'})" stroke-width="1" stroke-dasharray="2 2"/>`;
          }
          prevK = k;
        }
      }
      const days = t0 && t1 && t1 > t0 ? Math.max(1, Math.round((t1 - t0) / 86400)) : 0;
      const period = days >= 365 ? `${(days / 365).toFixed(1).replace(/\.0$/, '')}y` : days >= 45 ? `${Math.round(days / 30)}mo` : days >= 14 ? `${Math.round(days / 7)}w` : days ? `${days}d` : '';
      const dTxt = diff > 0 ? `+${diff}` : diff < 0 ? `−${Math.abs(diff)}` : '±0';
      const dCol = diff > 0 ? 'var(--green)' : diff < 0 ? '#e06c5e' : 'var(--text-muted)';
      sparkHtml = `<div class="ins-spark-box" title="${sparkSp} Elo: ${e0} → ${e1} (${dTxt})">
        <svg viewBox="0 0 ${W} ${H}" class="ins-spark-svg" preserveAspectRatio="none">${ticks}<polyline fill="none" stroke="${col}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" points="${coords.join(' ')}"/></svg>
        <span class="ins-spark-lbl"><b style="color:${col}">${e1}</b> <span style="color:${dCol}">${dTxt}</span>${period ? ` · ${period}` : ''}</span>
      </div>`;
    }

    drawer.innerHTML = `
      <div class="ins-c2-header">
        <div class="ins-c2-top">
          <div class="ins-hero-left">
            <div class="ins-c2-kpis"><span class="ins-kpi-main">${overallPct.toFixed(1)}%</span><span class="ins-kpi-acc">${avgAcc}<small>acc</small></span></div>
            <div class="ins-hero-sub"><span>${wins}W · ${losses}L${draws ? ` · ${draws}D` : ''}</span><span class="ins-hero-dot">·</span><span class="ins-wb-inline"><span class="ins-wb-line${f.side === 'b' ? ' dim' : ''}">W<b>${wPctStr}</b></span><span class="ins-wb-line${f.side === 'w' ? ' dim' : ''}">B<b>${bPctStr}</b></span></span></div>
          </div>
          ${sparkHtml}
        </div>
        <div class="ins-wdl"><div class="ins-wdl-w" style="width:${((wins / N) * 100).toFixed(1)}%"></div><div class="ins-wdl-d" style="width:${((draws / N) * 100).toFixed(1)}%"></div><div class="ins-wdl-l" style="width:${((losses / N) * 100).toFixed(1)}%"></div></div>
      </div>
      <div class="ins-sec">
        <button type="button" class="ins-table-head ops ${hasMoreOps ? `clickable ${f.moreOps ? 'open' : ''}` : ''}" ${hasMoreOps ? 'data-ins-more-ops="1"' : 'disabled'}>
          <span class="ins-th-left"><span class="ins-th-title">Openings</span><span class="ins-th-count">${shownOps.length}/${allOps.length}</span><span class="ins-th-chev ${hasMoreOps ? '' : 'hidden-slot'}">${CHEV_SVG}</span></span>
          <span class="ins-th-col">Games</span><span class="ins-th-col">Win</span><span class="ins-th-col">Acc</span>
        </button>
        <div class="ins-op-list">${openingsHtml}</div>
      </div>
      <div class="ins-sec">
        <button type="button" class="ins-table-head sigs ${hasMoreSigs ? `clickable ${f.moreSigs ? 'open' : ''}` : ''}" ${hasMoreSigs ? 'data-ins-more-sigs="1"' : 'disabled'}>
          <span class="ins-th-left"><span class="ins-th-title">Impact</span><span class="ins-th-count">${shownSigs.length}/${orderedSigs.length}</span><span class="ins-th-chev ${hasMoreSigs ? '' : 'hidden-slot'}">${CHEV_SVG}</span></span>
          <span class="ins-th-col">Games</span><span class="ins-th-col">vs avg</span>
        </button>
        <div class="ins-sig-list">${shownSigs.length ? shownSigs.map((r) => `
          <button type="button" class="ins-sig-row ${f.tag === r.k ? 'active' : ''}" data-ins-tag="${r.k}" title="${escapeHtml(r.lbl)} · ${r.meta} (${r.rawN} games) · ${escapeHtml(r.val)}">
            <span class="ins-sig-left"><span class="ins-sig-dot" style="background:${r.tone}"></span><span class="ins-sig-lbl trunc">${r.lbl}</span></span>
            <span class="ins-sig-meta">${r.meta}</span><span class="ins-sig-delta" style="color:${r.tone}">${r.val}</span>
          </button>`).join('') : `<div class="ins-score-sub" style="padding:4px 0;">No strong outliers yet</div>`}</div>
      </div>`;

    drawer.querySelector('[data-ins-more-ops]')?.addEventListener('click', () => { f.moreOps = !f.moreOps; renderInsightsDrawer(source); });
    drawer.querySelector('[data-ins-more-sigs]')?.addEventListener('click', () => { f.moreSigs = !f.moreSigs; renderInsightsDrawer(source); });
    drawer.querySelectorAll('[data-ins-op-fam]').forEach((b) => b.addEventListener('click', () => {
      const s = b.dataset.insOpSide, fam = b.dataset.insOpFam;
      f.opening = f.opening && f.opening.side === s && sameOpeningName(f.opening.family, fam) ? null : { side: s, family: shortOpeningName(fam) };
      applyFiltersAndRender(source);
    }));
    drawer.querySelectorAll('[data-ins-tag]').forEach((b) => b.addEventListener('click', () => {
      f.tag = f.tag === b.dataset.insTag ? null : b.dataset.insTag;
      applyFiltersAndRender(source);
    }));
    updateInsightsBtnStatus(source);
  }

  function buildGameRowHtml(g, idx, focusLow, src) {
    const { playedBlack, mySide, outcome } = getGameSideAndOutcome(g, focusLow, src);
    const opp = playedBlack ? g.white : g.black;
    const dt = new Date(g.endTime * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const ck = getGameCacheKey(src === 'lichess' ? { type: 'lichess', id: g.id } : chesscomRefFromUrl(g.url), g.pgn);
    const acc = getCachedAccuracy(ck), dispAcc = acc ? (playedBlack ? acc.bAcc : acc.wAcc) : null;
    return `<button class="game-row" data-idx="${idx}">
      <span class="game-speed">${speedIconSvg(src === 'lichess' ? g.speed : g.timeClass)}</span>
      <span class="game-avatar">${escapeHtml((opp.username?.[0] || '?').toUpperCase())}<span class="game-side-dot ${mySide}"></span></span>
      <span class="game-info">
        <span class="game-opp-line"><span class="game-opp-name trunc">${escapeHtml(opp.username)}</span><span class="game-opp-elo">${opp.rating ? `(${opp.rating})` : ''}</span></span>
        <span class="game-meta-line trunc">${g.moves ? `${g.moves} moves · ` : ''}${dt}</span>
      </span>
      <span class="game-res-badge ${outcome}">${outcome === 'win' ? '+' : outcome === 'loss' ? '−' : '='}</span>
      <span class="game-acc-col">${dispAcc !== null ? `<span class="game-acc-num">${Number(dispAcc).toFixed(1)}</span>` : `<span class="game-star-btn">${STAR_BTN_SVG}</span>`}</span>
    </button>`;
  }

  function rerenderVisibleGamesList(appendInfo = null) {
    const src = state.sourceTab;
    if ((src !== 'lichess' && src !== 'chesscom') || (appendInfo?.source && appendInfo.source !== src)) return;
    if (!getCachedList(src).length) return;
    const filtered = getSourceFilteredGames(src), focusLow = getUserInput(src).toLowerCase(), domLim = state.filter.domLimit || 60;
    if (src === 'lichess') state.displayedLichessGames = filtered; else state.displayedGames = filtered;
    syncFilterToolbarUI(src);
    const listEl = $('analyzeGamesList'), headEl = $('analyzeListHead');
    if (!filtered.length) { headEl.classList.add('hidden'); listEl.innerHTML = ''; $('analyzeLoadMore').classList.add('hidden'); return; }
    headEl.classList.remove('hidden'); $('analyzeListCount').textContent = String(filtered.length);
    const targetLen = Math.min(filtered.length, domLim), from = appendInfo?.source === src ? (appendInfo.fromIdx || 0) : 0;
    let html = '';
    for (let i = from > 0 && listEl.children.length === from ? from : 0; i < targetLen; i++) html += buildGameRowHtml(filtered[i], i, focusLow, src);
    if (from > 0 && listEl.children.length === from) { if (html) listEl.insertAdjacentHTML('beforeend', html); }
    else listEl.innerHTML = html;
    $('analyzeLoadMore').classList.toggle('hidden', filtered.length <= domLim);
    $('analyzeLoadMore').textContent = filtered.length > domLim ? `Scroll for more (${domLim}/${filtered.length})` : '';
  }

  // --- Background Maia-3 Auto-Accuracy Queue ---
  async function queueBackgroundAccuracies(games, focusUser, source, startIdx = 0) {
    if (state.bgAccPaused) return;
    const myToken = ++state.bgQueueToken, listEl = $('analyzeGamesList'), focusLow = (focusUser || '').toLowerCase();
    const pending = [], seen = new Set();
    const add = (i) => {
      if (i < 0 || i >= games.length || seen.has(i)) return;
      seen.add(i);
      const g = games[i]; if (g._unscorable) return;
      const ck = getGameCacheKey(source === 'lichess' ? { type: 'lichess', id: g.id } : chesscomRefFromUrl(g.url), g.pgn);
      if (!ck || getCachedAccuracy(ck)) return;
      pending.push({ idx: i, g, ck });
    };
    for (let i = startIdx; i < games.length; i++) add(i);
    for (let i = 0; i < startIdx; i++) add(i);
    if (!pending.length) {
      state.bgAccRunning = false; updateInsightsBtnStatus(source);
      if (state.filter.open && !state.filter.scanning) renderInsightsDrawer(source);
      return;
    }
    state.bgAccRunning = true; updateInsightsBtnStatus(source);
    const firstCol = listEl.querySelector(`.game-row[data-idx="${pending[0].idx}"] .game-acc-col`);
    if (firstCol) firstCol.innerHTML = `<span class="acc-spin"></span>`;
    let session;
    try { session = await ensureSession(); } catch {
      state.bgAccRunning = false;
      if (firstCol) firstCol.innerHTML = `<span class="game-star-btn">${STAR_BTN_SVG}</span>`;
      updateInsightsBtnStatus(source); return;
    }
    let lastDraw = performance.now(), lastBtn = 0;
    try {
      for (const it of pending) {
        if (state.bgQueueToken !== myToken || state.bgAccPaused || state.mode !== 'analyse' || state.analyseSub !== 'picker' || state.sourceTab !== source) return;
        const accCol = listEl.querySelector(`.game-row[data-idx="${it.idx}"] .game-acc-col`);
        if (accCol) accCol.innerHTML = `<span class="acc-spin"></span>`;
        try {
          const avgElo = Math.max(600, Math.min(2600, Math.round(((it.g.white?.rating || 1200) + (it.g.black?.rating || 1200)) / 2)));
          const an = await analyzeGame(session, it.g.pgn, avgElo, { shouldAbort: () => state.bgQueueToken !== myToken || state.bgAccPaused });
          await saveCachedAnalysis(it.ck, an);
          if (state.bgQueueToken !== myToken || state.bgAccPaused) return;
          const accVal = (focusLow && it.g.black.username.toLowerCase() === focusLow) ? an.summary.blackAccuracy : an.summary.whiteAccuracy;
          if (accCol) accCol.innerHTML = `<span class="game-acc-num">${accVal.toFixed(1)}</span>`;
          const now = performance.now();
          if (now - lastBtn >= 120) { lastBtn = now; updateInsightsBtnStatus(source); }
          if (state.filter.open && !state.filter.scanning && now - lastDraw >= 800) { lastDraw = now; renderInsightsDrawer(source); }
        } catch (err) {
          if (accCol) accCol.innerHTML = `<span class="game-star-btn">${STAR_BTN_SVG}</span>`;
          if (err?.name === 'AbortError') return;
          it.g._unscorable = true;
        }
        await new Promise((r) => setTimeout(r, IS_IOS ? 45 : 15));
      }
    } finally {
      if (state.bgQueueToken === myToken) {
        state.bgAccRunning = false; updateInsightsBtnStatus(source);
        if (state.filter.open && !state.filter.scanning) renderInsightsDrawer(source);
      }
    }
  }

  let scrollDeb = null;
  function scheduleVisibleAccuracyQueue(source) {
    clearTimeout(scrollDeb);
    scrollDeb = setTimeout(() => {
      if (state.mode !== 'analyse' || state.analyseSub !== 'picker' || state.sourceTab !== source) return;
      const games = source === 'lichess' ? state.displayedLichessGames : state.displayedGames;
      if (!games.length) return;
      const top = $('pickerView').getBoundingClientRect().top;
      let firstIdx = 0;
      for (const row of $('analyzeGamesList').children) {
        if (row.getBoundingClientRect().bottom >= top - 40) { firstIdx = Number(row.dataset.idx) || 0; break; }
      }
      queueBackgroundAccuracies(games, getUserInput(source), source, firstIdx);
    }, 280);
  }

  function applyFiltersAndRender(source = state.sourceTab) {
    if (source !== 'lichess' && source !== 'chesscom') return;
    state.filter.domLimit = 60;
    syncFilterToolbarUI(source);
    if (state.filter.open) renderInsightsDrawer(source);
    rerenderVisibleGamesList({ source });
    cancelBgAccuracyQueue();
    scheduleVisibleAccuracyQueue(source);
    syncUrl();
  }

  async function ensureGamesCountLoaded(source, targetCount) {
    const f = state.filter;
    f.count = targetCount; f.domLimit = 60; savePrefs({ analyzeCount: targetCount }); syncFilterToolbarUI(source);
    const countLbl = targetCount >= 5000 ? 'all' : String(targetCount);
    const maxRawCap = 5000;
    const setSt = (m) => { if (state.sourceTab === source) $('analyzeUserStatus').textContent = m; };

    if (source === 'lichess') {
      const pg = state.lichessPager;
      if (!pg.user) return;
      if (!pg.loading) {
        pg.loading = true;
        try {
          while (getSourceBaseGames(source).length < targetCount && state.cachedLichessGames.length < maxRawCap && !pg.exhausted) {
            const curLen = state.cachedLichessGames.length;
            const wantRaw = targetCount >= 5000 ? maxRawCap : Math.min(maxRawCap, f.tcs.size ? curLen + Math.max(250, targetCount * 2) : targetCount);
            const needed = Math.round(wantRaw - curLen);
            if (needed <= 0) break;
            setSt(`Loading ${countLbl} games (${getSourceBaseGames(source).length}/${countLbl})...`);
            const oldest = state.cachedLichessGames[state.cachedLichessGames.length - 1];
            const more = await fetchLichessUserGames(pg.user, { max: needed, until: oldest ? oldest.endTime * 1000 - 1000 : null, token: state.lichessAuth?.token || null });
            const ids = new Set(state.cachedLichessGames.map((g) => g.id));
            const fresh = more.filter((g) => !ids.has(g.id));
            state.cachedLichessGames = state.cachedLichessGames.concat(fresh);
            pg.exhausted = fresh.length < needed || fresh.length === 0;
            saveCachedUserGames('lichess', pg.user, { games: state.cachedLichessGames, exhausted: pg.exhausted }).catch(() => {});
          }
        } catch (_) {} finally { pg.loading = false; setSt(''); }
      }
    } else {
      const pg = state.chesscomPager;
      if (!pg?.user) return;
      if (!pg.loading) {
        pg.loading = true;
        try {
          while (getSourceBaseGames(source).length < targetCount && state.cachedGames.length < maxRawCap && !state.chesscomPager.exhausted) {
            const p = state.chesscomPager;
            const curLen = state.cachedGames.length;
            const step = targetCount >= 5000 ? (maxRawCap - curLen) : (f.tcs.size ? Math.max(250, targetCount * 2) : Math.max(0, targetCount - curLen));
            const fetchMax = Math.min(maxRawCap, curLen + step);
            if (fetchMax <= curLen) break;
            setSt(`Loading ${countLbl} games (${getSourceBaseGames(source).length}/${countLbl})...`);
            const prevLen = curLen;
            if (p.viaLocalProxy && isLocalDevHost()) {
              const res = await fetch(`/chesscom/player/${encodeURIComponent(p.user.toLowerCase())}?max=${fetchMax}`), data = await res.json();
              if (res.ok && data.games?.length) { state.cachedGames = data.games; p.exhausted = !data.hasMore; }
              else p.exhausted = true;
            } else if (!p.archives?.length) {
              try {
                const data = await fetchChessComPlayerDirect(p.user, fetchMax);
                state.cachedGames = data.games; state.chesscomPager = data.pager;
              } catch {
                if (isLocalDevHost()) {
                  const res = await fetch(`/chesscom/player/${encodeURIComponent(p.user.toLowerCase())}?max=${fetchMax}`), data = await res.json();
                  if (res.ok && data.games?.length) { state.cachedGames = data.games; p.exhausted = !data.hasMore; p.viaLocalProxy = true; }
                  else p.exhausted = true;
                } else p.exhausted = true;
              }
            } else {
              const more = await pullChessComBatch(p, fetchMax - curLen, (n) => setSt(`Loading ${curLen + n} games...`));
              const ids = new Set(state.cachedGames.map((g) => g.id));
              state.cachedGames = state.cachedGames.concat(more.filter((g) => !ids.has(g.id)));
            }
            if (state.cachedGames.length <= prevLen) state.chesscomPager.exhausted = true;
            saveCachedUserGames('chesscom', state.chesscomPager.user, { games: state.cachedGames, exhausted: state.chesscomPager.exhausted, avatar: state.playerAvatar }).catch(() => {});
          }
        } catch (_) {} finally { if (state.chesscomPager) state.chesscomPager.loading = false; setSt(''); }
      }
    }

    applyFiltersAndRender(source);
    if (f.open || f.opening || f.phase || f.tag) await ensureInsightsScanned(source);
  }

  // --- Unified Profile Loader (Lichess & Chess.com share 1 pipeline!) ---
  const loadSeq = { lichess: 0, chesscom: 0 };
  async function loadProfileGames(source, username, autoAnalyzeLatest = false) {
    const clean = (username || '').trim(), mySeq = ++loadSeq[source], isActive = () => state.sourceTab === source;
    closeComboMenus(); cancelBgAccuracyQueue();
    if (!clean) {
      if (isActive()) {
        for (const id of ['analyzeFilterBar', 'analyzeInsightsDrawer', 'analyzeListHead', 'analyzeLoadMore']) $(id).classList.add('hidden');
        $('analyzeGamesList').innerHTML = '';
        $('analyzeUserStatus').textContent = `Enter a ${source === 'lichess' ? 'Lichess' : 'Chess.com'} username to load recent games.`;
      }
      return false;
    }
    savePrefs(source === 'lichess' ? { lichessUser: clean } : { chesscomUser: clean });
    recordRecentList(source === 'lichess' ? 'recentLichessUsers' : 'recentChesscomUsers', clean, 10);
    if (source === 'chesscom') state.focusUsername = clean;
    Object.assign(state.filter, { scanToken: state.filter.scanToken + 1, scanning: false, moreOps: false, moreSigs: false, opening: null, phase: null, tag: null, domLimit: 60 });
    const targetMax = state.filter.count || 100, countLbl = targetMax >= 5000 ? 'all' : String(targetMax);
    if (isActive()) $('analyzeLoadMore').classList.add('hidden');

    const finishRender = async (games) => {
      if (isActive()) $('analyzeUserStatus').textContent = '';
      rerenderVisibleGamesList({ source });
      if (isActive() && state.filter.open) ensureInsightsScanned(source);
      if (isActive() && state.mode === 'analyse' && state.analyseSub === 'picker') syncUrl();
      if (autoAnalyzeLatest && games[0]) {
        const g0 = games[0], ref = source === 'lichess' ? { type: 'lichess', id: g0.id } : chesscomRefFromUrl(g0.url);
        if (source === 'lichess') { state.focusUsername = clean; state.playerAvatar = null; }
        await getReview().reviewPgn(g0.pgn, { focusUser: clean, autoFlip: true, gameRef: ref });
      } else if (isActive()) {
        queueBackgroundAccuracies(source === 'lichess' ? state.displayedLichessGames : state.displayedGames, clean, source, 0);
      }
    };

    // 1. Instant render from IndexedDB cache + silent background delta sync
    const cached = await loadCachedUserGames(source, clean);
    if (mySeq !== loadSeq[source]) return false;
    if (cached?.games?.length) {
      if (source === 'lichess') {
        state.cachedLichessGames = cached.games;
        state.lichessPager = { user: clean, loading: false, exhausted: Boolean(cached.exhausted) };
      } else {
        state.playerAvatar = cached.avatar || null;
        state.cachedGames = cached.games;
        state.chesscomPager = { user: clean, archives: [], archiveIdx: -1, buffer: [], loading: false, exhausted: Boolean(cached.exhausted), viaLocalProxy: false };
      }
      await finishRender(cached.games);

      (async () => {
        try {
          let changed = false;
          if (source === 'lichess') {
            const newest = state.cachedLichessGames[0];
            if (newest?.endTime) {
              const newer = await fetchLichessUserGames(clean, { max: 100, since: newest.endTime * 1000 + 1000, token: state.lichessAuth?.token || null });
              if (mySeq !== loadSeq.lichess) return;
              const ids = new Set(state.cachedLichessGames.map((g) => g.id)), fresh = newer.filter((g) => !ids.has(g.id));
              if (fresh.length) { state.cachedLichessGames = fresh.concat(state.cachedLichessGames); changed = true; }
            }
            if (state.cachedLichessGames.length < targetMax && !state.lichessPager.exhausted) {
              const need = targetMax - state.cachedLichessGames.length, oldest = state.cachedLichessGames[state.cachedLichessGames.length - 1];
              const older = await fetchLichessUserGames(clean, { max: need, until: oldest ? oldest.endTime * 1000 - 1000 : null, token: state.lichessAuth?.token || null });
              if (mySeq !== loadSeq.lichess) return;
              const ids = new Set(state.cachedLichessGames.map((g) => g.id)), fresh = older.filter((g) => !ids.has(g.id));
              if (fresh.length) { state.cachedLichessGames = state.cachedLichessGames.concat(fresh); changed = true; }
              if (fresh.length < need) { state.lichessPager.exhausted = true; changed = true; }
            }
            if (changed) saveCachedUserGames('lichess', clean, { games: state.cachedLichessGames, exhausted: state.lichessPager.exhausted }).catch(() => {});
          } else {
            const fetchMax = state.cachedGames.length < targetMax && !state.chesscomPager.exhausted ? targetMax : 30;
            let data;
            try { data = await fetchChessComPlayerDirect(clean, fetchMax); }
            catch {
              if (!isLocalDevHost()) return;
              const r = await fetch(`/chesscom/player/${encodeURIComponent(clean.toLowerCase())}?max=${fetchMax}`);
              data = await r.json(); if (!r.ok) return; state.chesscomPager.viaLocalProxy = true;
            }
            if (mySeq !== loadSeq.chesscom || !data?.games?.length) return;
            if (data.player?.avatar) state.playerAvatar = data.player.avatar;
            if (fetchMax > 30) { state.cachedGames = data.games; state.chesscomPager = data.pager || { ...state.chesscomPager, exhausted: !data.hasMore }; changed = true; }
            else {
              const ids = new Set(state.cachedGames.map((g) => g.id)), fresh = data.games.filter((g) => !ids.has(g.id));
              if (fresh.length) { state.cachedGames = fresh.concat(state.cachedGames); changed = true; }
            }
            if (changed) saveCachedUserGames('chesscom', clean, { games: state.cachedGames, exhausted: state.chesscomPager.exhausted, avatar: state.playerAvatar }).catch(() => {});
          }
          if (changed) {
            rerenderVisibleGamesList({ source });
            if (isActive() && state.filter.open) ensureInsightsScanned(source);
            if (state.mode === 'analyse' && state.analyseSub === 'picker' && isActive()) scheduleVisibleAccuracyQueue(source);
          }
        } catch (_) {}
      })();
      return true;
    }

    // 2. Cold fetch
    if (isActive()) {
      for (const id of ['analyzeFilterBar', 'analyzeInsightsDrawer', 'analyzeListHead']) $(id).classList.add('hidden');
      $('analyzeGamesList').innerHTML = ''; $('analyzeUserStatus').textContent = `Loading ${countLbl} games...`;
    }
    try {
      let games;
      if (source === 'lichess') {
        games = await fetchLichessUserGames(clean, { max: targetMax, token: state.lichessAuth?.token || null });
        if (mySeq !== loadSeq.lichess) return false;
        state.cachedLichessGames = games;
        state.lichessPager = { user: clean, loading: false, exhausted: games.length < targetMax };
        if (games.length) saveCachedUserGames('lichess', clean, { games, exhausted: state.lichessPager.exhausted }).catch(() => {});
      } else {
        let data, viaLocalProxy = false;
        try { data = await fetchChessComPlayerDirect(clean, targetMax); }
        catch (err) {
          if (!isLocalDevHost()) throw err;
          viaLocalProxy = true;
          const r = await fetch(`/chesscom/player/${encodeURIComponent(clean.toLowerCase())}?max=${targetMax}`);
          data = await r.json(); if (!r.ok) throw new Error(data.error || `Chess.com HTTP ${r.status}`);
        }
        if (mySeq !== loadSeq.chesscom) return false;
        games = data.games || [];
        state.playerAvatar = data.player?.avatar || null; state.cachedGames = games;
        state.chesscomPager = data.pager || { user: clean, archives: [], archiveIdx: -1, buffer: [], loading: false, exhausted: !data.hasMore, viaLocalProxy };
        if (games.length) saveCachedUserGames('chesscom', clean, { games, exhausted: state.chesscomPager.exhausted, avatar: state.playerAvatar }).catch(() => {});
      }
      if (!games.length) {
        if (isActive()) { $('analyzeListHead').classList.add('hidden'); $('analyzeFilterBar').classList.add('hidden'); $('analyzeUserStatus').textContent = 'No games found.'; $('analyzeGamesList').innerHTML = ''; }
        return false;
      }
      await finishRender(games);
      return true;
    } catch (err) {
      if (source === 'lichess') state.lichessPager.loading = false;
      if (isActive()) { $('analyzeListHead').classList.add('hidden'); $('analyzeUserStatus').textContent = err.message; }
      return false;
    }
  }

  // --- Direct URL Importers & Local History ---
  async function loadChessComGameUrl(raw, explicitPly = null, exploreFen = null) {
    const m = raw.match(/(?:chess\.com\/(?:analysis\/)?game\/)?(?:(live|daily)\/)?(\d+)/i);
    if (!m) throw new Error('Invalid Chess.com game URL');
    const kind = (m[1] || 'live').toLowerCase(), id = m[2];
    const savedUser = raw.match(/[?&]username=([a-zA-Z0-9_-]+)/i)?.[1] || loadPrefs().chesscomUser || '';
    const gameRef = { type: 'chesscom', ref: kind === 'daily' ? `daily/${id}` : id }, ck = getGameCacheKey(gameRef);
    const cached = await getCachedAnalysis(ck);
    if (cached) { await getReview().openCachedReview(cached, { focusUser: savedUser, autoFlip: Boolean(savedUser), jumpPly: explicitPly, exploreFen, gameRef, cacheKey: ck }); return; }
    const hit = state.cachedGames.find((g) => g.id === id);
    if (hit?.pgn) { await getReview().reviewPgn(hit.pgn, { focusUser: savedUser, autoFlip: Boolean(savedUser), jumpPly: explicitPly, exploreFen, gameRef }); return; }
    if (isLocalDevHost()) {
      try {
        const r = await fetch(`/chesscom/game/${kind}/${id}?v=2`), d = await r.json();
        if (r.ok && d.uciMoves) {
          await getReview().reviewPgn(uciListToPgn(d.headers, d.uciMoves, d.initialFen, d.moveTimestamps || null), { focusUser: savedUser, autoFlip: Boolean(savedUser), jumpPly: explicitPly, exploreFen, gameRef, avatars: d.avatars || null });
          return;
        }
      } catch (_) {}
    }
    if (savedUser) {
      const fetched = await fetchChessComPlayerDirect(savedUser), found = fetched.games.find((g) => g.id === id);
      if (found?.pgn) { state.cachedGames = fetched.games; await getReview().reviewPgn(found.pgn, { focusUser: savedUser, autoFlip: true, jumpPly: explicitPly, exploreFen, gameRef }); return; }
    }
    throw new Error('Load the player username in Chess.com tab or paste the PGN.');
  }

  async function loadLichessUrl(raw, explicitPly = null, exploreFen = null) {
    const ply = explicitPly !== null ? explicitPly : (raw.match(/#(\d+)/) ? Number(raw.match(/#(\d+)/)[1]) : null);
    const idMatch = raw.match(/lichess\.org\/(?:game\/(?:export\/)?)?([a-zA-Z0-9]{8,12})/) || raw.match(/^([a-zA-Z0-9]{8,12})$/);
    if (!idMatch) throw new Error('Invalid Lichess URL');
    const id = idMatch[1].slice(0, 8), savedUser = state.lichessAuth?.user?.username || loadPrefs().lichessUser || '';
    const gameRef = { type: 'lichess', id }, ck = getGameCacheKey(gameRef);
    const cached = await getCachedAnalysis(ck);
    if (cached) { await getReview().openCachedReview(cached, { focusUser: savedUser, autoFlip: Boolean(savedUser), jumpPly: ply, exploreFen, gameRef, cacheKey: ck }); return; }
    const pgn = await fetchLichessGamePgn(id, state.lichessAuth?.token || null);
    await getReview().reviewPgn(pgn, { focusUser: savedUser, jumpPly: ply, exploreFen, autoFlip: Boolean(savedUser), gameRef });
  }

  function renderLocalHistoryList() {
    const items = [], seen = new Set();
    for (const bg of loadBotGamesHistory()) {
      const ck = getGameCacheKey({ type: 'pgn' }, bg.pgn); seen.add(ck);
      const playedB = bg.myColor === 'b', acc = getCachedAccuracy(ck);
      const outcome = bg.result === '1-0' ? (playedB ? 'loss' : 'win') : bg.result === '0-1' ? (playedB ? 'win' : 'loss') : 'draw';
      items.push({ kind: 'bot', ts: bg.endTime * 1000, title: (playedB ? bg.white : bg.black)?.name || `Maia ${bg.botElo}`, elo: bg.botElo ? `(${bg.botElo})` : '', mySide: bg.myColor || 'w', outcome, moves: bg.moves || 0, acc: acc ? (playedB ? acc.bAcc : acc.wAcc) : null, pgn: bg.pgn, focusUser: playedB ? bg.black?.name : bg.white?.name, cacheKey: ck });
    }
    for (const c of getRecentCachedIndex(30)) {
      if (seen.has(c.key)) continue; seen.add(c.key);
      const isL = c.key.startsWith('lichess:'), isC = c.key.startsWith('chesscom:');
      items.push({ kind: 'cached', ts: c.ts || 0, title: `${c.white || 'White'} vs ${c.black || 'Black'}`, elo: '', tag: isL ? 'Lichess' : isC ? 'Chess.com' : 'PGN', mySide: 'w', outcome: c.result === '1-0' ? 'win' : c.result === '0-1' ? 'loss' : 'draw', moves: c.moves || 0, acc: c.wAcc, cacheKey: c.key, gameRef: isL ? { type: 'lichess', id: c.key.slice(8) } : isC ? { type: 'chesscom', ref: c.key.slice(9) } : { type: 'pgn' } });
    }
    items.sort((a, b) => (b.ts || 0) - (a.ts || 0));
    $('localHistoryHead').classList.toggle('hidden', !items.length);
    $('localHistoryEmpty').classList.toggle('hidden', Boolean(items.length));
    $('localHistoryCount').textContent = String(items.length);
    $('localHistoryList').innerHTML = items.map((it, i) => {
      const dt = it.ts ? new Date(it.ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '';
      const meta = [it.kind === 'bot' ? 'Bot' : it.tag, it.moves ? `${it.moves} moves` : '', dt].filter(Boolean).join(' · ');
      return `<button class="game-row" data-local-idx="${i}">
        <span class="game-speed">${it.kind === 'bot' ? BOT_ICON_SVG : LOCAL_ICON_SVG}</span>
        <span class="game-avatar">${escapeHtml((it.title?.[0] || '?').toUpperCase())}<span class="game-side-dot ${it.mySide}"></span></span>
        <span class="game-info"><span class="game-opp-line"><span class="game-opp-name trunc">${escapeHtml(it.title)}</span><span class="game-opp-elo">${it.elo}</span></span><span class="game-meta-line trunc">${escapeHtml(meta)}</span></span>
        <span class="game-res-badge ${it.outcome}">${it.outcome === 'win' ? '+' : it.outcome === 'loss' ? '−' : '='}</span>
        <span class="game-acc-col">${it.acc !== null && it.acc !== undefined ? `<span class="game-acc-num">${Number(it.acc).toFixed(1)}</span>` : `<span class="game-star-btn">${STAR_BTN_SVG}</span>`}</span>
      </button>`;
    }).join('');
    $('localHistoryList').querySelectorAll('.game-row').forEach((btn) => btn.addEventListener('click', async () => {
      const it = items[Number(btn.dataset.localIdx)]; if (!it) return;
      if (it.pgn) { await getReview().reviewPgn(it.pgn, { focusUser: it.focusUser || '', autoFlip: true, gameRef: { type: 'pgn' } }); return; }
      const cached = await getCachedAnalysis(it.cacheKey);
      if (cached) await getReview().openCachedReview(cached, { focusUser: '', autoFlip: false, gameRef: it.gameRef, cacheKey: it.cacheKey });
      else if (it.gameRef?.type === 'lichess') await loadLichessUrl(it.gameRef.id);
      else if (it.gameRef?.type === 'chesscom') await loadChessComGameUrl(it.gameRef.ref);
      else showToast('Game expired from cache', '#ffa459');
    }));
  }

  function getFrequentOpponents(source) {
    const curUser = getUserInput(source);
    const curLow = curUser.toLowerCase();
    const games = getCachedList(source);
    if (!curLow || !games.length) return [];
    const counts = new Map();
    for (const g of games) {
      const w = g.white?.username || '', b = g.black?.username || '';
      const opp = w.toLowerCase() === curLow ? b : (b.toLowerCase() === curLow ? w : '');
      if (!opp || opp.toLowerCase() === curLow || /^(?:anonymous|white|black|stockfish\b)/i.test(opp)) continue;
      const k = opp.toLowerCase();
      let e = counts.get(k);
      if (!e) { e = { username: opp, n: 0 }; counts.set(k, e); }
      e.n++;
    }
    return [...counts.values()].filter((e) => e.n >= 2).sort((a, b) => b.n - a.n).slice(0, 12);
  }

  // --- Username Combobox ---
  const closeComboMenus = () => { $('lichessComboMenu').classList.add('hidden'); $('chesscomComboMenu').classList.add('hidden'); };
  function renderComboMenu(source, filterText = '') {
    const menu = $(source === 'lichess' ? 'lichessComboMenu' : 'chesscomComboMenu'), q = (filterText || '').trim().toLowerCase(), p = loadPrefs(), secs = [], seen = new Set();
    const dedup = (arr) => arr.filter((x) => { const l = x.username.toLowerCase(); if (seen.has(l)) return false; seen.add(l); return !q || l.includes(q); });
    const curUser = getUserInput(source);
    if (source === 'lichess') {
      if (state.lichessAuth?.user?.username) { const me = dedup([{ username: state.lichessAuth.user.username, sub: 'You' }]); if (me.length) secs.push({ title: 'Your account', items: me }); }
      const fr = dedup(getPlay().getTopFriendsList().map((f) => ({ username: f.username, online: f.online, sub: f.online ? 'Online' : (f.rating ? `${f.rating}` : (f.tag || 'Friend')) })));
      if (fr.length) secs.push({ title: 'Friends', items: fr });
      const freq = dedup(getFrequentOpponents(source).map((o) => ({ username: o.username, sub: `${o.n} games` })));
      if (freq.length) secs.push({ title: `Frequent · ${curUser}`, items: freq });
      const rec = dedup((p.recentLichessUsers || []).map((u) => ({ username: u, sub: 'Recent' })));
      if (rec.length) secs.push({ title: 'Recent', items: rec });
    } else {
      const freq = dedup(getFrequentOpponents(source).map((o) => ({ username: o.username, sub: `${o.n} games` })));
      if (freq.length) secs.push({ title: `Frequent · ${curUser}`, items: freq });
      const rec = dedup((p.recentChesscomUsers || []).map((u) => ({ username: u, sub: 'Recent' })));
      if (rec.length) secs.push({ title: 'Recent players', items: rec });
    }
    if (!secs.length) { menu.classList.add('hidden'); return; }
    menu.innerHTML = secs.map((s) => `<div class="combo-sec">${s.title}</div>` + s.items.map((it) =>
      `<button type="button" class="combo-item" data-pick-user="${escapeHtml(it.username)}"><span>${escapeHtml(it.username)}</span><span class="combo-item-sub">${it.online ? '<span class="online-pip"></span>' : ''}${escapeHtml(it.sub || '')}</span></button>`
    ).join('')).join('');
    menu.classList.remove('hidden');
    menu.querySelectorAll('[data-pick-user]').forEach((b) => b.addEventListener('click', () => {
      const u = b.dataset.pickUser;
      (source === 'lichess' ? $('lichessUserInput') : $('chesscomUserInput')).value = u;
      closeComboMenus(); loadProfileGames(source, u, false);
    }));
  }

  for (const [src, inpId, togId, menuId] of [['lichess', 'lichessUserInput', 'lichessComboToggle', 'lichessComboMenu'], ['chesscom', 'chesscomUserInput', 'chesscomComboToggle', 'chesscomComboMenu']]) {
    $(inpId).addEventListener('focus', () => renderComboMenu(src, ''));
    $(inpId).addEventListener('input', () => renderComboMenu(src, $(inpId).value));
    $(togId).addEventListener('click', (e) => { e.stopPropagation(); if (!$(menuId).classList.contains('hidden')) closeComboMenus(); else { renderComboMenu(src, ''); $(inpId).focus(); } });
  }
  document.addEventListener('click', (e) => { if (!e.target.closest?.('.combo-wrap')) closeComboMenus(); });

  // --- Shared Toolbar, Games List Click & Infinite Scroll ---
  $('analyzeGamesList').addEventListener('click', (e) => {
    const btn = e.target.closest?.('.game-row'); if (!btn) return;
    const idx = Number(btn.dataset.idx);
    if (state.sourceTab === 'lichess') {
      const g = state.displayedLichessGames[idx]; if (!g) return;
      const u = $('lichessUserInput').value.trim(); state.focusUsername = u; state.playerAvatar = null;
      getReview().reviewPgn(g.pgn, { focusUser: u, autoFlip: true, gameRef: { type: 'lichess', id: g.id } });
    } else if (state.sourceTab === 'chesscom') {
      const g = state.displayedGames[idx]; if (!g) return;
      getReview().reviewPgn(g.pgn, { focusUser: $('chesscomUserInput').value.trim(), gameRef: chesscomRefFromUrl(g.url) });
    }
  });
  document.querySelectorAll('#analyzeCountSeg .count-seg-btn').forEach((b) => b.addEventListener('click', () => {
    if (state.sourceTab === 'lichess' || state.sourceTab === 'chesscom') ensureGamesCountLoaded(state.sourceTab, Number(b.dataset.count));
  }));
  document.querySelectorAll('#analyzeTcPills .tc-pill').forEach((b) => b.addEventListener('click', async () => {
    const src = state.sourceTab; if (src !== 'lichess' && src !== 'chesscom') return;
    const f = state.filter, tc = b.dataset.tc;
    if (f.tcs.has(tc)) f.tcs.delete(tc); else f.tcs.add(tc);
    if (f.tcs.size === 3) f.tcs.clear();
    applyFiltersAndRender(src);
    if (getSourceBaseGames(src).length < f.count) await ensureGamesCountLoaded(src, f.count);
    else if (f.open) ensureInsightsScanned(src);
  }));
  document.querySelectorAll('#analyzeSidePills .side-pill').forEach((b) => b.addEventListener('click', () => {
    const src = state.sourceTab; if (src !== 'lichess' && src !== 'chesscom') return;
    const f = state.filter, next = f.side === b.dataset.side ? 'all' : b.dataset.side;
    f.side = next; f.moreOps = false; f.moreSigs = false;
    if (f.opening && next !== 'all' && f.opening.side !== next) f.opening = null;
    applyFiltersAndRender(src);
  }));
  $('analyzeInsightsBtn').addEventListener('click', (e) => {
    const src = state.sourceTab; if (src !== 'lichess' && src !== 'chesscom') return;
    if (e.target.closest?.('#analyzeInsightsSlot[data-pause-toggle="1"]')) {
      state.bgAccPaused = !state.bgAccPaused;
      if (state.bgAccPaused) cancelBgAccuracyQueue();
      else scheduleVisibleAccuracyQueue(src);
      updateInsightsBtnStatus(src);
      return;
    }
    state.filter.open = !state.filter.open; syncFilterToolbarUI(src); syncUrl();
    if (state.filter.open) { ensureInsightsScanned(src); if (!state.bgAccPaused && !state.bgAccRunning) scheduleVisibleAccuracyQueue(src); }
  });
  $('analyzeActiveFilterBtn').addEventListener('click', () => {
    const src = state.sourceTab; if (src !== 'lichess' && src !== 'chesscom') return;
    state.filter.opening = null; state.filter.phase = null; state.filter.tag = null;
    if (!state.filter.open) state.filter.side = 'all';
    applyFiltersAndRender(src);
  });
  $('analyzePuzzlesBtn').addEventListener('click', () => {
    const src = state.sourceTab; if (src !== 'lichess' && src !== 'chesscom') return;
    const games = src === 'lichess' ? state.displayedLichessGames : state.displayedGames;
    getPuzzles().startFromProfile(src, games, getUserInput(src));
  });
  $('fetchLichessUserBtn').addEventListener('click', () => loadProfileGames('lichess', $('lichessUserInput').value, false));
  $('lichessUserInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') loadProfileGames('lichess', $('lichessUserInput').value, false); });
  $('fetchChesscomBtn').addEventListener('click', () => loadProfileGames('chesscom', $('chesscomUserInput').value, false));
  $('chesscomUserInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') loadProfileGames('chesscom', $('chesscomUserInput').value, false); });
  $('importAnyBtn').addEventListener('click', async () => {
    const text = $('importAnyInput').value.trim(); if (!text) return;
    try {
      if (/chess\.com\/(?:analysis\/)?game\/(live|daily)\/\d+/i.test(text)) await loadChessComGameUrl(text);
      else if (/lichess\.org\//i.test(text)) await loadLichessUrl(text);
      else if (isValidFen(text)) await getReview().openFenAnalysis(text, { returnTo: 'picker' });
      else await getReview().reviewPgn(text, { focusUser: '', autoFlip: false });
    } catch (err) { showToast(err.message, '#fa412d'); }
  });

  let lastMoreAt = 0;
  $('pickerView').addEventListener('scroll', () => {
    cancelBgAccuracyQueue();
    if (state.sourceTab === 'lichess' || state.sourceTab === 'chesscom') scheduleVisibleAccuracyQueue(state.sourceTab);
    const el = $('pickerView');
    if (el.scrollHeight - el.scrollTop - el.clientHeight > 220 || performance.now() - lastMoreAt < 200) return;
    lastMoreAt = performance.now();
    if (state.sourceTab === 'lichess' || state.sourceTab === 'chesscom') {
      const disp = state.sourceTab === 'lichess' ? state.displayedLichessGames : state.displayedGames;
      if (state.filter.domLimit < disp.length) {
        const prev = state.filter.domLimit;
        state.filter.domLimit = Math.min(disp.length, prev + 60);
        rerenderVisibleGamesList({ source: state.sourceTab, fromIdx: prev });
      }
    }
  }, { passive: true });

  return {
    getSourceBaseGames, loadProfileGames, ensureGamesCountLoaded, ensureInsightsScanned,
    rerenderVisibleGamesList, renderLocalHistoryList, scheduleVisibleAccuracyQueue,
    loadLichessUrl, loadChessComGameUrl,
  };
}
