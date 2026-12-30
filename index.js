import {
  IS_IOS, detectWebGPU, createSession, getAnalysisCacheStats, clearAnalysisCache, hydrateAccIndexFromDb,
} from '/analyzer.js';
import { getSavedLichessAuth, handleLichessOAuthCallback, fetchLichessAccount } from '/lichess.js';
import { bindBoardEvents, renderBoard } from '/board.js';
import { initPlay } from '/play.js';
import { initReview } from '/review.js';
import { initInsights, shortOpeningName } from '/insights.js';
import { initPuzzles } from '/puzzles.js';

const $ = (id) => document.getElementById(id);
const escapeHtml = (s) => String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Mobile anti-zoom guards (blocks pinch & double-tap zoom on iOS Safari PWA)
for (const ev of ['gesturestart', 'gesturechange']) document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
document.addEventListener('touchstart', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
document.addEventListener('dblclick', (e) => { if (!['INPUT', 'TEXTAREA'].includes(e.target?.tagName)) e.preventDefault(); }, { passive: false });
let lastTapEnd = 0;
document.addEventListener('touchend', (e) => {
  const now = Date.now();
  if (now - lastTapEnd <= 320 && !e.target?.closest?.('button, a, input, select, textarea, .sq, .chart-wrap, .game-row, .m-tk-mv, .bd-row')) e.preventDefault();
  lastTapEnd = now;
}, { passive: false });

// Preferences
const PREFS_KEY = 'lichess_me_prefs_v1';
const loadPrefs = () => { try { return JSON.parse(localStorage.getItem(PREFS_KEY) || '{}'); } catch { return {}; } };
const savePrefs = (patch) => {
  const next = { ...loadPrefs(), ...patch };
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(next)); } catch (_) {}
  return next;
};
const recordRecentList = (key, username, max = 12) => {
  const clean = (username || '').trim();
  if (!clean) return;
  const cur = Array.isArray(loadPrefs()[key]) ? loadPrefs()[key] : [];
  savePrefs({ [key]: [clean, ...cur.filter((u) => u.toLowerCase() !== clean.toLowerCase())].slice(0, max) });
};

let toastTimer = null;
function showToast(msg, color = '#f5f4f0') {
  const el = $('toast');
  el.textContent = msg; el.style.color = color; el.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

const prefs = loadPrefs();
const state = {
  webgpuSupported: false, session: null, sessionPromise: null, modelKey: 'maia3-5m',
  analysis: null, activeGameRef: null, fenEval: null, fenHistory: [], fenMoves: [],
  fenReturnTo: 'picker', fenSelectedSq: null, stepSelectedSq: null, puzzleSession: null,
  branchFens: [], branchMoves: [], branchEval: null,
  mode: 'play', analyseSub: 'picker', sourceTab: prefs.sourceTab || 'lichess',
  ply: 0, flipped: false, autoPlayTimer: null,
  focusUsername: '', playerAvatar: null, gameAvatars: null,
  cachedGames: [], cachedLichessGames: [], displayedGames: [], displayedLichessGames: [],
  filter: {
    count: [100, 500, 5000].includes(prefs.analyzeCount) ? prefs.analyzeCount : 100,
    tcs: new Set(), side: 'all', open: false, moreOps: false, moreSigs: false,
    scanning: false, scanDone: 0, scanTotal: 0,
    opening: null, phase: null, tag: null, scanToken: 0, domLimit: 60,
  },
  lichessPager: { user: '', loading: false, exhausted: false },
  chesscomPager: { user: '', archives: [], archiveIdx: -1, buffer: [], loading: false, exhausted: false },
  bgQueueToken: 0, bgAccPaused: false, bgAccRunning: false,
  lichessFriends: [], needFollowReauth: false, lichessAuth: null,
  stopLichessStream: null, cancelSeek: null, incomingChallenge: null, liveGame: null,
  showCoords: prefs.showCoords !== undefined ? Boolean(prefs.showCoords) : true,
  autoFlip: prefs.autoFlip !== undefined ? Boolean(prefs.autoFlip) : true,
  autoArrow: prefs.autoArrow !== undefined ? Boolean(prefs.autoArrow) : true,
  soundEnabled: prefs.soundEnabled !== undefined ? Boolean(prefs.soundEnabled) : true,
  botOnline: Boolean(prefs.botOnline),
  botColor: ['w', 'b', 'random'].includes(prefs.botColor) ? prefs.botColor : 'random',
  botCenterElo: Number(prefs.botCenterElo) || 1400,
  aiCenterLv: Number(prefs.aiCenterLv) || 3,
  aiLevel: Number(prefs.aiLevel) || 3,
  challengeTc: ['180,2', '300,3', '600,5'].includes(prefs.challengeTc) ? prefs.challengeTc : '300,3',
  challengeRated: prefs.challengeRated !== undefined ? Boolean(prefs.challengeRated) : true,
  onlineSpeed: prefs.onlineSpeed === 'classical' ? 'classical' : 'rapid',
  seekRated: prefs.seekRated !== undefined ? Boolean(prefs.seekRated) : true,
  playSelection: prefs.playSelection || { kind: 'bot', elo: 1400 },
};

// Restore saved form controls synchronously
$('lichessUserInput').value = prefs.lichessUser || '';
$('chesscomUserInput').value = prefs.chesscomUser || '';
$('challengeUserInput').value = prefs.challengeUser || '';
$('optSound').checked = state.soundEnabled;
$('optShowCoords').checked = state.showCoords;
$('optAutoFlip').checked = state.autoFlip;
$('optAutoArrow').checked = state.autoArrow;

// Engine (deduped single in-flight promise, non-blocking GPU detection)
const gpuReady = detectWebGPU().then((g) => { state.webgpuSupported = g.supported; return g; }).catch(() => ({ supported: false }));
async function ensureSession() {
  if (state.session) return state.session;
  await gpuReady;
  if (!state.sessionPromise) {
    state.sessionPromise = createSession(state.modelKey, state.webgpuSupported)
      .then((r) => { state.session = r.session; return state.session; })
      .catch((e) => { state.sessionPromise = null; throw e; });
  }
  return await state.sessionPromise;
}

const cancelBgAccuracyQueue = () => { state.bgQueueToken++; state.bgAccRunning = false; };

// Pretty URL Synchronization (Proposition B + full filter state)
function appendFilterParams(p) {
  const f = state.filter;
  if (f.count === 500) p.set('n', '500'); else if (f.count >= 5000) p.set('n', 'all');
  if (f.tcs.size) p.set('tc', [...f.tcs].sort().join(','));
  if (f.side && f.side !== 'all') p.set('side', f.side);
  if (f.open) p.set('ins', '1');
  if (f.opening) {
    const shortOp = shortOpeningName(f.opening.family);
    p.set('op', f.side === f.opening.side ? shortOp : `${f.opening.side}:${shortOp}`);
  }
  if (f.tag) p.set('tag', f.tag);
  if (f.phase) p.set('ph', f.phase);
}

function applyFilterParamsFromUrl(p) {
  const f = state.filter;
  let touched = false;
  const n = (p.get('n') || '').toLowerCase();
  if (n === '500') { f.count = 500; touched = true; }
  else if (n === 'all' || n === '5000') { f.count = 5000; touched = true; }
  else if (n === '100') { f.count = 100; touched = true; }
  const tc = (p.get('tc') || '').toLowerCase();
  if (tc) {
    f.tcs.clear();
    for (const t of tc.split(',')) if (['bullet', 'blitz', 'rapid'].includes(t)) f.tcs.add(t);
    if (f.tcs.size === 3) f.tcs.clear();
    touched = true;
  }
  const side = (p.get('side') || '').toLowerCase();
  if (side === 'w' || side === 'b') { f.side = side; touched = true; }
  if (p.get('ins') === '1') { f.open = true; touched = true; }
  const op = (p.get('op') || '').trim();
  if (op) {
    if (/^[wb]:.+/.test(op)) { f.opening = { side: op[0], family: shortOpeningName(op.slice(2)) }; touched = true; }
    else if (f.side === 'w' || f.side === 'b') { f.opening = { side: f.side, family: shortOpeningName(op) }; touched = true; }
  }
  if (p.get('tag')) { f.tag = p.get('tag'); touched = true; }
  const ph = p.get('ph');
  if (['early', 'mid', 'endgame'].includes(ph)) { f.phase = ph; touched = true; }
  return touched;
}

let _inPopState = false;
let _isBooting = true;

function syncUrl({ replace = false } = {}) {
  if (state.mode === 'analyse' && state.analyseSub === 'loading') return;
  const p = new URLSearchParams();
  let pathname = '/', hash = '';
  if (state.mode === 'play') {
    pathname = '/';
  } else if (state.analyseSub === 'picker') {
    if (state.sourceTab === 'lichess') {
      const u = $('lichessUserInput').value.trim();
      pathname = u ? `/@${encodeURIComponent(u)}` : '/analyze';
      if (u) appendFilterParams(p);
    } else if (state.sourceTab === 'chesscom') {
      const u = $('chesscomUserInput').value.trim();
      pathname = u ? `/c/${encodeURIComponent(u)}` : '/c';
      if (u) appendFilterParams(p);
    } else pathname = '/local';
  } else if (state.analyseSub === 'puzzle' && state.puzzleSession) {
    if (state.puzzleSession.returnTo === 'summary' && state.activeGameRef) {
      const base = state.activeGameRef.type === 'lichess' ? `/${state.activeGameRef.id}`
        : state.activeGameRef.type === 'chesscom' ? `/c/${state.activeGameRef.ref}` : '/pgn';
      pathname = `${base}/puzzles`;
    } else if (state.sourceTab === 'lichess') {
      const u = $('lichessUserInput').value.trim();
      pathname = u ? `/@${encodeURIComponent(u)}/puzzles` : '/analyze';
      if (u) appendFilterParams(p);
    } else if (state.sourceTab === 'chesscom') {
      const u = $('chesscomUserInput').value.trim();
      pathname = u ? `/c/${encodeURIComponent(u)}/puzzles` : '/c';
      if (u) appendFilterParams(p);
    } else pathname = '/local';
  } else if (state.analyseSub === 'fen' && state.fenEval) {
    if (state.fenReturnTo === 'step' && state.activeGameRef) {
      pathname = state.activeGameRef.type === 'lichess' ? `/${state.activeGameRef.id}` : state.activeGameRef.type === 'chesscom' ? `/c/${state.activeGameRef.ref}` : '/pgn';
      if (state.ply > 0) hash = `#${state.ply}`;
      p.set('explore', state.fenEval.fen);
    } else { pathname = '/fen'; p.set('fen', state.fenEval.fen); }
  } else if ((state.analyseSub === 'summary' || state.analyseSub === 'step') && state.activeGameRef) {
    pathname = state.activeGameRef.type === 'lichess' ? `/${state.activeGameRef.id}` : state.activeGameRef.type === 'chesscom' ? `/c/${state.activeGameRef.ref}` : '/pgn';
    if (state.analyseSub === 'step' && state.ply > 0) hash = `#${state.ply}`;
  } else pathname = '/analyze';

  const qs = p.toString().replace(/%2F/gi, '/').replace(/%3A/gi, ':').replace(/%2C/gi, ',');
  const target = `${pathname}${qs ? `?${qs}` : ''}${hash}`;
  const current = `${location.pathname}${location.search}${location.hash}`;
  clearTimeout(syncUrl._t);
  if (current === target) return;

  const curPath = location.pathname.replace(/\/+$/, '') || '/';
  const nextPath = pathname.replace(/\/+$/, '') || '/';
  const curHasPly = /^#\d+$/.test(location.hash) && Number(location.hash.slice(1)) > 0;
  const nextHasPly = /^#\d+$/.test(hash) && Number(hash.slice(1)) > 0;
  const shouldPush = !_inPopState && !_isBooting && !replace && (curPath !== nextPath || curHasPly !== nextHasPly);

  if (shouldPush) {
    try { history.pushState({}, '', target); } catch (_) {}
  } else {
    syncUrl._t = setTimeout(() => { try { history.replaceState({}, '', target); } catch (_) {} }, 120);
  }
}

// Settings Sheet
const closeAllSheets = () => $('userSheet').classList.add('hidden');
async function openUserSheet() {
  $('userSheet').classList.remove('hidden');
  $('sheetEngineLabel').textContent = IS_IOS ? 'WASM · Maia-3 3M' : `${state.webgpuSupported ? 'WebGPU' : 'WASM'} · Maia-3 5M`;
  const s = await getAnalysisCacheStats();
  const parts = [];
  if (s.count) {
    const mb = s.approxKB / 1024;
    parts.push(`${s.count} / ${s.maxGames} games (${mb >= 10 ? `${Math.round(mb)} MB` : `${Math.max(0.1, mb).toFixed(1)} MB`})`);
  } else parts.push('0 games cached');
  if (s.insightsCount) parts.push(`${s.insightsCount} insights`);
  $('sheetCacheStats').textContent = parts.join(' · ');
}
$('userBtn').addEventListener('click', openUserSheet);
document.querySelectorAll('[data-close-sheet]').forEach((b) => b.addEventListener('click', closeAllSheets));
$('userSheet').addEventListener('click', (e) => { if (e.target === $('userSheet')) closeAllSheets(); });

// Wire modules
let playApi, reviewApi, insightsApi, puzzlesApi;

function syncViews() {
  reviewApi.stopAutoPlay();
  document.querySelectorAll('.mode-btn').forEach((b) => b.classList.toggle('active', b.dataset.mode === state.mode));

  const isPlay = state.mode === 'play', hasLive = isPlay && !!state.liveGame;
  const isLoad = !isPlay && state.analyseSub === 'loading', isPick = !isPlay && state.analyseSub === 'picker';
  const isSum = !isPlay && state.analyseSub === 'summary' && !!state.analysis;
  const isStep = !isPlay && state.analyseSub === 'step' && !!state.analysis;
  const isFen = !isPlay && state.analyseSub === 'fen' && !!state.fenEval;
  const isPuzzle = !isPlay && state.analyseSub === 'puzzle' && !!state.puzzleSession;

  $('appRoot').classList.toggle('mobile-hide-board', !(hasLive || isStep || isFen || isPuzzle));
  $('boardStage').classList.toggle('idle-board', !(hasLive || isSum || isStep || isFen || isPuzzle));

  const showBack = (isSum || isStep || isFen || isPuzzle);
  $('appTopbar').classList.toggle('show-back', showBack);

  const showChart = isSum || isStep;
  $('chartBar').classList.toggle('hidden', !showChart);
  $('mobileTopSlot').classList.toggle('has-chart-above', isStep);
  $('mTopPlayer').classList.toggle('hidden', !hasLive);
  $('mBottomPlayer').classList.toggle('hidden', !hasLive);
  $('mTopReview').classList.toggle('hidden', !(isStep || isFen));
  $('mTopPuzzle').classList.toggle('hidden', !isPuzzle);

  $('playView').classList.toggle('hidden', !isPlay);
  $('loadingView').classList.toggle('hidden', !isLoad);
  $('pickerView').classList.toggle('hidden', !isPick);
  $('summaryView').classList.toggle('hidden', !isSum);
  $('stepView').classList.toggle('hidden', !isStep);
  $('fenView').classList.toggle('hidden', !isFen);
  $('puzzleView').classList.toggle('hidden', !isPuzzle);
  $('playLobbyFooter').classList.toggle('hidden', !(isPlay && !hasLive));
  $('summaryFooter').classList.toggle('hidden', !isSum);
  $('stepFooter').classList.toggle('hidden', !isStep);
  $('puzzleFooter').classList.toggle('hidden', !(isPuzzle && state.puzzleSession.idx < state.puzzleSession.items.length));
  $('fenFooter').classList.toggle('hidden', !isFen);
  $('playFooter').classList.toggle('hidden', !hasLive);
  $('evalBar').style.visibility = hasLive ? 'hidden' : '';

  if (isPlay && state.lichessAuth?.token) {
    if (!state.stopLichessStream) playApi.connectLichessLiveStream();
  } else if (state.stopLichessStream) {
    state.stopLichessStream();
    state.stopLichessStream = null;
  }

  if (hasLive) playApi.renderPlayBoardAndBars();
  else if (isPuzzle) { puzzlesApi.renderPuzzleBoard(); puzzlesApi.renderPuzzlePanel(); }
  else if (isFen) reviewApi.renderFenBoard();
  else if (isSum || isStep) { reviewApi.renderBoardAndBars(); reviewApi.renderCharts(); }
  else renderBoard($, state);
  syncUrl();
}

function setSourceTab(src, { autoLoad = true } = {}) {
  const prev = state.sourceTab;
  state.sourceTab = src; savePrefs({ sourceTab: src });
  document.querySelectorAll('.source-tab').forEach((t) => t.classList.toggle('active', t.dataset.src === src));
  const isProf = src === 'lichess' || src === 'chesscom';
  $('srcLichess').classList.toggle('hidden', src !== 'lichess');
  $('srcChesscom').classList.toggle('hidden', src !== 'chesscom');
  $('srcProfileBody').classList.toggle('hidden', !isProf);
  $('srcPgn').classList.toggle('hidden', src !== 'pgn');

  if (prev !== src) {
    cancelBgAccuracyQueue();
    Object.assign(state.filter, { scanToken: state.filter.scanToken + 1, scanning: false, moreOps: false, moreSigs: false, domLimit: 60 });
    if (autoLoad) Object.assign(state.filter, { opening: null, phase: null, tag: null });
  }
  if (isProf) {
    const u = (src === 'lichess' ? $('lichessUserInput') : $('chesscomUserInput')).value.trim();
    const cached = src === 'lichess' ? state.cachedLichessGames : state.cachedGames;
    if (u && cached.length) {
      $('analyzeUserStatus').textContent = '';
      insightsApi.rerenderVisibleGamesList({ source: src });
      if (insightsApi.getSourceBaseGames(src).length < state.filter.count) insightsApi.ensureGamesCountLoaded(src, state.filter.count);
      else if (state.filter.open) insightsApi.ensureInsightsScanned(src);
      insightsApi.scheduleVisibleAccuracyQueue(src);
    } else if (autoLoad && u) insightsApi.loadProfileGames(src, u, false);
    else {
      for (const id of ['analyzeFilterBar', 'analyzeInsightsDrawer', 'analyzeListHead', 'analyzeLoadMore']) $(id).classList.add('hidden');
      $('analyzeGamesList').innerHTML = '';
      $('analyzeUserStatus').textContent = u ? '' : `Enter a ${src === 'lichess' ? 'Lichess' : 'Chess.com'} username to load recent games.`;
    }
  } else if (src === 'pgn') insightsApi.renderLocalHistoryList();
  if (state.mode === 'analyse' && state.analyseSub === 'picker') syncUrl();
}

const ctx = {
  $, state, escapeHtml, showToast, loadPrefs, savePrefs, recordRecentList, closeAllSheets,
  ensureSession, syncViews, syncUrl, cancelBgAccuracyQueue,
  getPlay: () => playApi, getReview: () => reviewApi, getInsights: () => insightsApi, getPuzzles: () => puzzlesApi,
};
playApi = initPlay(ctx);
reviewApi = initReview(ctx);
insightsApi = initInsights(ctx);
puzzlesApi = initPuzzles(ctx);

// Shared Navigation, Flip, Settings & Keyboard/Swipe Events
function toggleFlip() {
  state.flipped = !state.flipped;
  if (state.mode === 'play' && state.liveGame) playApi.renderPlayBoardAndBars();
  else if (state.analyseSub === 'puzzle' && state.puzzleSession) puzzlesApi.renderPuzzleBoard();
  else if (state.analyseSub === 'fen' && state.fenEval) reviewApi.renderFenBoard();
  else reviewApi.renderBoardAndBars();
}
$('sheetFlipBtn').addEventListener('click', () => { toggleFlip(); closeAllSheets(); });
$('optSound').addEventListener('change', () => { state.soundEnabled = $('optSound').checked; savePrefs({ soundEnabled: state.soundEnabled }); });
$('optShowCoords').addEventListener('change', () => { state.showCoords = $('optShowCoords').checked; savePrefs({ showCoords: state.showCoords }); syncViews(); });
$('optAutoFlip').addEventListener('change', () => { state.autoFlip = $('optAutoFlip').checked; savePrefs({ autoFlip: state.autoFlip }); });
$('optAutoArrow').addEventListener('change', () => { state.autoArrow = $('optAutoArrow').checked; savePrefs({ autoArrow: state.autoArrow }); if (state.analyseSub === 'step') reviewApi.renderBoardAndBars(); });
$('sheetClearCacheBtn').addEventListener('click', async () => {
  await clearAnalysisCache();
  $('sheetCacheStats').textContent = '0 games cached';
  insightsApi.rerenderVisibleGamesList(); insightsApi.renderLocalHistoryList();
  showToast('Local cache cleared');
});

document.querySelectorAll('.mode-btn').forEach((b) => b.addEventListener('click', () => {
  state.mode = b.dataset.mode;
  if (state.mode === 'analyse') { state.analyseSub = 'picker'; setSourceTab(state.sourceTab); }
  syncViews();
}));
document.querySelectorAll('.source-tab').forEach((t) => t.addEventListener('click', () => setSourceTab(t.dataset.src)));
$('startReviewBtn').addEventListener('click', () => { state.analyseSub = 'step'; syncViews(); reviewApi.selectPly(1); });
$('backToSummaryBtn').addEventListener('click', () => { state.ply = 0; state.analyseSub = 'summary'; syncViews(); });
const backToPicker = () => { state.analyseSub = 'picker'; setSourceTab(state.sourceTab); syncViews(); };
$('backToListBtn').addEventListener('click', backToPicker);
$('stepBackToListBtn').addEventListener('click', backToPicker);
$('fenBackBtn').addEventListener('click', () => {
  if (state.fenReturnTo === 'step' && state.analysis) { state.analyseSub = 'step'; syncViews(); reviewApi.selectPly(Math.max(1, state.ply)); }
  else backToPicker();
});
$('mobileBackBtn').addEventListener('click', () => {
  if (state.analyseSub === 'step') { state.ply = 0; state.analyseSub = 'summary'; syncViews(); }
  else if (state.analyseSub === 'puzzle') puzzlesApi.exitPuzzles();
  else if (state.analyseSub === 'fen') $('fenBackBtn').click();
  else backToPicker();
});

bindBoardEvents($, (dir) => {
  if (state.mode !== 'play' && state.analyseSub === 'step' && state.analysis && !state.branchMoves.length) {
    reviewApi.selectPly(state.ply + dir);
  }
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { closeAllSheets(); return; }
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
  if (e.key === 'f' || e.key === 'F') { toggleFlip(); return; }
  if (state.mode !== 'analyse') return;
  if (state.analyseSub === 'puzzle') { puzzlesApi.handleKey(e); return; }
  if (state.analyseSub === 'fen') { if (e.key === 'ArrowLeft') reviewApi.undoFenExplorer(); return; }
  if (e.key === 'ArrowRight') {
    if (state.analyseSub === 'summary' && state.analysis) { state.analyseSub = 'step'; syncViews(); reviewApi.selectPly(1); }
    else if (state.analyseSub === 'step') reviewApi.selectPly(state.ply + 1);
  } else if (e.key === 'ArrowLeft' && state.analyseSub === 'step') {
    state.branchMoves.length ? reviewApi.undoInlineBranch() : reviewApi.selectPly(state.ply - 1);
  } else if (e.key === 'ArrowDown' && (state.analyseSub === 'step' || state.analyseSub === 'summary')) {
    e.preventDefault();
    if (state.analyseSub === 'summary' && state.analysis) { state.analyseSub = 'step'; syncViews(); reviewApi.selectPly(1); }
    else $('mNextBtn').click();
  } else if (e.key === 'ArrowUp' && state.analyseSub === 'step') {
    e.preventDefault();
    $('mPrevBtn').click();
  } else if (e.key === ' ') { e.preventDefault(); if (state.analyseSub === 'step') $('mNextBtn').click(); }
});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

// --- Boot (Zero-CLS) ---
hydrateAccIndexFromDb().catch(() => {});
const savedAuth = getSavedLichessAuth();
if (savedAuth?.token) state.lichessAuth = savedAuth;
playApi.updateLichessAuthUI();

const bootParams = new URLSearchParams(location.search);
if (bootParams.get('code') || bootParams.get('error')) {
  try { const cb = await handleLichessOAuthCallback(); if (cb) { state.lichessAuth = cb; playApi.updateLichessAuthUI(); } }
  catch (err) { showToast(err.message, '#f7c631'); }
} else if (state.lichessAuth?.token) {
  fetchLichessAccount(state.lichessAuth.token).then((u) => { state.lichessAuth.user = u; playApi.updateLichessAuthUI(); }).catch(() => { state.lichessAuth = null; playApi.updateLichessAuthUI(); });
}
if (state.lichessAuth?.token) playApi.syncLichessFollowing();

async function bootProfileRoute(src, username, { startPuzzles = false, params = new URLSearchParams(location.search) } = {}) {
  const f = state.filter;
  Object.assign(f, { count: 100, side: 'all', open: false, opening: null, phase: null, tag: null });
  f.tcs.clear();
  const hasFilters = applyFilterParamsFromUrl(params);
  const saved = { count: f.count, tcs: new Set(f.tcs), side: f.side, open: f.open, opening: f.opening, tag: f.tag, phase: f.phase };
  const inputEl = src === 'lichess' ? $('lichessUserInput') : $('chesscomUserInput');
  const prevUser = inputEl.value.trim().toLowerCase();
  const cached = src === 'lichess' ? state.cachedLichessGames : state.cachedGames;
  const alreadyLoaded = Boolean(username && prevUser === username.toLowerCase() && cached.length);
  if (username) inputEl.value = username;
  state.mode = 'analyse'; state.analyseSub = startPuzzles ? 'loading' : 'picker';
  setSourceTab(src, { autoLoad: false });
  if (alreadyLoaded) {
    Object.assign(f, saved);
    insightsApi.rerenderVisibleGamesList({ source: src });
    if (insightsApi.getSourceBaseGames(src).length < f.count) insightsApi.ensureGamesCountLoaded(src, f.count);
    else if (f.open) insightsApi.ensureInsightsScanned(src);
    if (startPuzzles) {
      const games = src === 'lichess' ? state.displayedLichessGames : state.displayedGames;
      await puzzlesApi.startFromProfile(src, games, username);
      return;
    }
    syncViews();
    return;
  }
  syncViews();
  if (username) {
    await insightsApi.loadProfileGames(src, username, false);
    if (hasFilters) { Object.assign(f, saved); await insightsApi.ensureGamesCountLoaded(src, f.count); }
    if (startPuzzles) {
      const games = src === 'lichess' ? state.displayedLichessGames : state.displayedGames;
      await puzzlesApi.startFromProfile(src, games, username);
      return;
    }
  }
  syncUrl({ replace: true });
}

async function applyRouteFromLocation({ isInitial = false } = {}) {
  const rawPath = location.pathname.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(location.search);
  const plyParam = params.get('ply') ? Number(params.get('ply')) : (/^#\d+$/.test(location.hash) ? Number(location.hash.slice(1)) : null);
  const exploreParam = params.get('explore') || null;

  const isPuzzlesRoute = /\/puzzles$/i.test(rawPath);
  const basePath = isPuzzlesRoute ? (rawPath.replace(/\/puzzles$/i, '') || '/') : rawPath;
  const mLiProf = basePath.match(/^\/@([^/]+)$/);
  const mCcGame = basePath.match(/^\/c\/((?:(?:live|daily)\/)?\d+)$/i);
  const mCcProf = !mCcGame && basePath.match(/^\/c\/([^/]+)$/);
  const mLiGame = !mLiProf && !mCcGame && !mCcProf && !['/analyze', '/local', '/c', '/fen', '/pgn'].includes(basePath) && basePath.match(/^\/([a-zA-Z0-9]{8,12})$/);

  const sameGameLoaded = (type, id) => Boolean(
    state.analysis && state.activeGameRef && state.activeGameRef.type === type
    && (type === 'lichess' ? state.activeGameRef.id === id : state.activeGameRef.ref === id)
  );
  const showLoadedGame = () => {
    state.mode = 'analyse';
    if (isPuzzlesRoute) { puzzlesApi.startFromCurrentAnalysis(); return; }
    if (plyParam && plyParam > 0) { state.analyseSub = 'step'; syncViews(); reviewApi.selectPly(plyParam); }
    else { state.ply = 0; state.analyseSub = 'summary'; syncViews(); }
  };

  if (mLiGame) {
    if (!isInitial && !exploreParam && sameGameLoaded('lichess', mLiGame[1])) showLoadedGame();
    else { await insightsApi.loadLichessUrl(mLiGame[1], plyParam, exploreParam); if (isPuzzlesRoute && state.analysis) puzzlesApi.startFromCurrentAnalysis(); }
  } else if (mCcGame) {
    if (!isInitial && !exploreParam && sameGameLoaded('chesscom', mCcGame[1])) showLoadedGame();
    else { await insightsApi.loadChessComGameUrl(mCcGame[1], plyParam, exploreParam); if (isPuzzlesRoute && state.analysis) puzzlesApi.startFromCurrentAnalysis(); }
  } else if (mLiProf) await bootProfileRoute('lichess', decodeURIComponent(mLiProf[1]), { startPuzzles: isPuzzlesRoute, params });
  else if (mCcProf) await bootProfileRoute('chesscom', decodeURIComponent(mCcProf[1]), { startPuzzles: isPuzzlesRoute, params });
  else if (rawPath === '/c') await bootProfileRoute('chesscom', '', { params });
  else if (rawPath === '/local') { state.mode = 'analyse'; state.analyseSub = 'picker'; setSourceTab('pgn'); syncViews(); }
  else if (rawPath === '/analyze') { state.mode = 'analyse'; state.analyseSub = 'picker'; setSourceTab('lichess'); syncViews(); }
  else if (rawPath === '/fen' && params.get('fen')) await reviewApi.openFenAnalysis(params.get('fen'), { returnTo: 'picker' });
  else if (rawPath === '/pgn' || params.get('pgn') === 'session') {
    const sp = sessionStorage.getItem('lichess_me_last_pgn');
    if (sp) await reviewApi.reviewPgn(sp, { focusUser: '', autoFlip: false, jumpPly: plyParam, exploreFen: exploreParam, gameRef: { type: 'pgn' } });
    else { state.mode = 'analyse'; state.analyseSub = 'picker'; setSourceTab('pgn'); syncViews(); }
  } else if (params.get('lichess')) await insightsApi.loadLichessUrl(params.get('lichess'), plyParam, exploreParam);
  else if (params.get('chesscomGame')) await insightsApi.loadChessComGameUrl(params.get('chesscomGame'), plyParam, exploreParam);
  else if (params.get('chesscom') && /^(?:(live|daily)\/)?\d+$/i.test(params.get('chesscom'))) await insightsApi.loadChessComGameUrl(params.get('chesscom'), plyParam, exploreParam);
  else if (params.get('fen')) await reviewApi.openFenAnalysis(params.get('fen'), { returnTo: 'picker' });
  else if (params.get('tab') === 'analyze') {
    const src = params.get('src') || state.sourceTab || 'lichess';
    if (src === 'pgn') { state.mode = 'analyse'; state.analyseSub = 'picker'; setSourceTab('pgn'); syncViews(); }
    else await bootProfileRoute(src, params.get('user') || '', { params });
  } else if (params.get('lichessUser')) await bootProfileRoute('lichess', params.get('lichessUser'), { params });
  else if (params.get('chesscom')) await bootProfileRoute('chesscom', params.get('chesscom'), { params });
  else if (isInitial && params.get('autoplay') === '1') {
    playApi.startAutoPlayGame({
      elo: Number(params.get('elo')) || 1400,
      delayMs: params.has('delay') ? Number(params.get('delay')) : 240,
      maxPlies: Number(params.get('maxPlies')) || 0,
    });
  } else {
    state.mode = 'play'; state.analyseSub = 'picker'; syncViews();
    if (isInitial && !IS_IOS) {
      const warm = () => { if (!state.session && !state.sessionPromise) ensureSession().catch(() => {}); };
      if (typeof requestIdleCallback === 'function') requestIdleCallback(warm, { timeout: 1800 });
      else setTimeout(warm, 900);
    }
  }
}

window.addEventListener('popstate', async () => {
  _inPopState = true;
  if (state.puzzleSession) { puzzlesApi.stopTimers?.(); state.puzzleSession = null; }
  try { await applyRouteFromLocation({ isInitial: false }); }
  finally { _inPopState = false; }
});

await applyRouteFromLocation({ isInitial: true });
_isBooting = false;
