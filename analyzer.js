import { Chess } from 'https://cdn.jsdelivr.net/npm/chess.js@1.1.0/+esm';
import * as ort from 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.webgpu.min.mjs';

// Lazy-load 268 KB ECO opening book only when analyzing or scanning insights (0 KB on Play boot!)
let _lookupOpeningBook = null;
let _openingsPromise = null;
export async function ensureOpeningBook() {
  if (_lookupOpeningBook) return _lookupOpeningBook;
  if (!_openingsPromise) {
    _openingsPromise = import('./openings.js').then((m) => { _lookupOpeningBook = m.lookupOpeningBook; return _lookupOpeningBook; });
  }
  return _openingsPromise;
}

ort.env.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
ort.env.wasm.numThreads = 1;
ort.env.wasm.proxy = false;

export const IS_IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export const IS_MOBILE = IS_IOS || /Android|Mobile/i.test(navigator.userAgent);

export const MODELS = {
  'maia3-5m': {
    id: 'maia3-5m',
    label: 'Maia-3 5M · 10.8 MB',
    filename: 'maia3-5m.fp16.onnx',
    sizeMB: 10.8,
    hfUrl: 'https://huggingface.co/bqrio/maia3-onnx/resolve/main/maia3-5m.fp16.onnx',
  },
  'maia3-3m': {
    id: 'maia3-3m',
    label: 'Maia-3 3M · 6.7 MB',
    filename: 'maia3-3m-ablation.fp16.onnx',
    sizeMB: 6.7,
    hfUrl: 'https://huggingface.co/bqrio/maia3-onnx/resolve/main/maia3-3m-ablation.fp16.onnx',
  },
  'maia3-23m': {
    id: 'maia3-23m',
    label: 'Maia-3 23M · 45.8 MB',
    filename: 'maia3-23m.fp16.onnx',
    sizeMB: 45.8,
    hfUrl: 'https://huggingface.co/bqrio/maia3-onnx/resolve/main/maia3-23m.fp16.onnx',
  },
};

export const CLASSIFICATION_ORDER = [
  'brilliant',
  'great',
  'tricky',
  'book',
  'best',
  'excellent',
  'good',
  'inaccuracy',
  'mistake',
  'miss',
  'blunder',
];

export const CLASSIFICATIONS = {
  brilliant: {
    key: 'brilliant',
    label: 'Brilliant',
    color: '#26c2a3',
    bg: '#26c2a3',
    squareTint: 'rgba(38, 194, 163, 0.45)',
    iconSvg: `<svg viewBox="0 0 24 24" fill="#fff"><rect x="6.5" y="4.5" width="3.5" height="9.5" rx="1.2"/><circle cx="8.25" cy="17.8" r="1.9"/><rect x="14" y="4.5" width="3.5" height="9.5" rx="1.2"/><circle cx="15.75" cy="17.8" r="1.9"/></svg>`,
  },
  great: {
    key: 'great',
    label: 'Great',
    color: '#749bbf',
    bg: '#749bbf',
    squareTint: 'rgba(116, 155, 191, 0.45)',
    iconSvg: `<svg viewBox="0 0 24 24" fill="#fff"><rect x="10.1" y="4.5" width="3.8" height="9.8" rx="1.3"/><circle cx="12" cy="17.8" r="2.1"/></svg>`,
  },
  tricky: {
    key: 'tricky',
    label: 'Tricky',
    color: '#9b6bff',
    bg: '#9b6bff',
    squareTint: 'rgba(155, 107, 255, 0.42)',
    iconSvg: `<svg viewBox="0 0 24 24" fill="#fff"><rect x="5.4" y="4.8" width="3.2" height="9.2" rx="1.1"/><circle cx="7" cy="17.6" r="1.75"/><path d="M11.6 8.3c0-2.1 1.7-3.6 4.1-3.6 2.3 0 3.9 1.4 3.9 3.3 0 1.4-.7 2.2-2 3-.8.5-1.1.9-1.1 1.7v.6h-2.8v-.8c0-1.5.5-2.3 1.7-3 .8-.5 1.2-.9 1.2-1.5 0-.7-.5-1.2-1.3-1.2-.9 0-1.4.6-1.4 1.5h-2.3z"/><circle cx="15.1" cy="17.6" r="1.75"/></svg>`,
  },
  book: {
    key: 'book',
    label: 'Book',
    color: '#c49a6c',
    bg: '#c49a6c',
    squareTint: 'rgba(196, 154, 108, 0.40)',
    iconSvg: `<svg viewBox="0 0 24 24" fill="#fff"><path d="M4.5 6.5c2.4-.5 5.2-.2 7 1.2v10.2c-1.8-1.2-4.6-1.5-7-1V6.5zm15 0c-2.4-.5-5.2-.2-7 1.2v10.2c1.8-1.2 4.6-1.5 7-1V6.5z"/></svg>`,
  },
  best: {
    key: 'best',
    label: 'Best',
    color: '#81b64c',
    bg: '#81b64c',
    squareTint: 'rgba(129, 182, 76, 0.45)',
    iconSvg: `<svg viewBox="0 0 24 24" fill="#fff"><path d="M12 3.8l2.45 5.1 5.6.75-4.1 3.9 1.02 5.55L12 16.4l-4.97 2.7 1.02-5.55-4.1-3.9 5.6-.75L12 3.8z"/></svg>`,
  },
  excellent: {
    key: 'excellent',
    label: 'Excellent',
    color: '#96c459',
    bg: '#96c459',
    squareTint: 'rgba(150, 196, 89, 0.36)',
    iconSvg: `<svg viewBox="0 0 24 24" fill="#fff"><path d="M5.5 11h2.8v7.5H5.5V11zm4.5 7.5h6.2c.9 0 1.6-.5 1.9-1.3l1.3-3.5c.3-.9-.3-1.9-1.3-1.9h-3.6l.6-3.1c.1-.7-.2-1.5-.9-1.8l-.6-.3-3.6 4.4v7.5z"/></svg>`,
  },
  good: {
    key: 'good',
    label: 'Good',
    color: '#95b37c',
    bg: '#95b37c',
    squareTint: 'rgba(149, 179, 124, 0.32)',
    iconSvg: `<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5.8 12.6l4.2 4.2 8.4-8.8"/></svg>`,
  },
  inaccuracy: {
    key: 'inaccuracy',
    label: 'Inaccuracy',
    color: '#f7c631',
    bg: '#f7c631',
    squareTint: 'rgba(247, 198, 49, 0.42)',
    iconSvg: `<svg viewBox="0 0 24 24" fill="#fff"><path d="M4.6 8.3c0-2.1 1.7-3.6 4.1-3.6 2.3 0 3.9 1.4 3.9 3.3 0 1.4-.7 2.2-2 3-.8.5-1.1.9-1.1 1.7v.6H6.7v-.8c0-1.5.5-2.3 1.7-3 .8-.5 1.2-.9 1.2-1.5 0-.7-.5-1.2-1.3-1.2-.9 0-1.4.6-1.4 1.5H4.6z"/><circle cx="8.1" cy="17.6" r="1.75"/><rect x="15.3" y="4.8" width="3.2" height="9.2" rx="1.1"/><circle cx="16.9" cy="17.6" r="1.75"/></svg>`,
  },
  mistake: {
    key: 'mistake',
    label: 'Mistake',
    color: '#ffa459',
    bg: '#ffa459',
    squareTint: 'rgba(255, 164, 89, 0.48)',
    iconSvg: `<svg viewBox="0 0 24 24" fill="#fff"><path d="M7.6 8.6c0-2.3 1.9-4 4.6-4 2.5 0 4.3 1.5 4.3 3.6 0 1.5-.8 2.5-2.2 3.3-.9.5-1.2 1-1.2 1.9v.6h-3v-.8c0-1.6.6-2.5 1.9-3.3.9-.5 1.3-1 1.3-1.7 0-.8-.6-1.4-1.5-1.4-1 0-1.6.6-1.6 1.8H7.6z"/><circle cx="11.6" cy="17.9" r="1.95"/></svg>`,
  },
  miss: {
    key: 'miss',
    label: 'Miss',
    color: '#ff7769',
    bg: '#ff7769',
    squareTint: 'rgba(255, 119, 105, 0.48)',
    iconSvg: `<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round"><path d="M7 7l10 10M17 7L7 17"/></svg>`,
  },
  blunder: {
    key: 'blunder',
    label: 'Blunder',
    color: '#fa412d',
    bg: '#fa412d',
    squareTint: 'rgba(250, 65, 45, 0.52)',
    iconSvg: `<svg viewBox="0 0 24 24" fill="#fff"><path d="M3.6 8.4c0-2 1.6-3.5 3.8-3.5 2.1 0 3.6 1.3 3.6 3.1 0 1.3-.6 2.1-1.8 2.8-.7.4-1 .8-1 1.6v.5H5.7v-.7c0-1.4.5-2.1 1.5-2.8.7-.4 1.1-.8 1.1-1.4 0-.7-.5-1.1-1.2-1.1-.8 0-1.3.5-1.3 1.4H3.6z"/><circle cx="7" cy="17.6" r="1.65"/><path d="M12.6 8.4c0-2 1.6-3.5 3.8-3.5 2.1 0 3.6 1.3 3.6 3.1 0 1.3-.6 2.1-1.8 2.8-.7.4-1 .8-1 1.6v.5h-2.5v-.7c0-1.4.5-2.1 1.5-2.8.7-.4 1.1-.8 1.1-1.4 0-.7-.5-1.1-1.2-1.1-.8 0-1.3.5-1.3 1.4h-2.2z"/><circle cx="16" cy="17.6" r="1.65"/></svg>`,
  },
};

const FILES = 'abcdefgh';
const PROMOS = ['q', 'r', 'b', 'n'];

function buildMoveVocab() {
  const idxToMove = new Array(4352);
  const moveToIdx = new Map();
  let idx = 0;

  for (let r1 = 0; r1 < 8; r1++) {
    for (let f1 = 0; f1 < 8; f1++) {
      const from = FILES[f1] + (r1 + 1);
      for (let r2 = 0; r2 < 8; r2++) {
        for (let f2 = 0; f2 < 8; f2++) {
          const uci = from + FILES[f2] + (r2 + 1);
          idxToMove[idx] = uci;
          moveToIdx.set(uci, idx);
          idx++;
        }
      }
    }
  }

  for (let f1 = 0; f1 < 8; f1++) {
    for (let f2 = 0; f2 < 8; f2++) {
      for (let p = 0; p < 4; p++) {
        const uci = `${FILES[f1]}7${FILES[f2]}8${PROMOS[p]}`;
        idxToMove[idx] = uci;
        moveToIdx.set(uci, idx);
        idx++;
      }
    }
  }

  return { idxToMove, moveToIdx };
}

export const { idxToMove: IDX_TO_MOVE, moveToIdx: MOVE_TO_IDX } = buildMoveVocab();

const PIECE_TO_CHANNEL = { p: 0, n: 1, b: 2, r: 3, q: 4, k: 5 };
const PIECE_VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

// ======================================================
// Local Analysis Cache (IndexedDB LRU + sync Accuracy Index)
// ~15-20 KB per game, max 200 games (~3.5 MB)
// ======================================================
const CACHE_DB_NAME = 'lichess_me_analysis_cache';
const CACHE_STORE = 'analyses';
const INSIGHTS_STORE = 'insights';
const ACC_INDEX_STORE = 'acc_index';
const USER_GAMES_STORE = 'user_games';
const USER_GAMES_MAX_USERS = 50;
const CACHE_SCHEMA_VERSION = 9;
const INSIGHTS_SCHEMA_VERSION = 2;
const CACHE_MAX_GAMES = 5000;
const ACC_INDEX_MAX = 50000;
const ACC_LS_MIRROR_MAX = 2500;
const INSIGHTS_MAX = 50000;
const ACC_INDEX_KEY = 'lichess_me_acc_index_v9';
const MEM_CACHE_MAX = 60;
const MEM_CACHE = new Map();
let insightsMemMap = null;
let accDbHydrated = false;
let accDbHydratePromise = null;

function memCacheGet(key) {
  if (!key || !MEM_CACHE.has(key)) return null;
  const val = MEM_CACHE.get(key);
  MEM_CACHE.delete(key);
  MEM_CACHE.set(key, val);
  return val;
}

function memCacheSet(key, val) {
  if (!key || !val) return;
  if (MEM_CACHE.has(key)) MEM_CACHE.delete(key);
  MEM_CACHE.set(key, val);
  if (MEM_CACHE.size > MEM_CACHE_MAX) {
    const oldest = MEM_CACHE.keys().next().value;
    MEM_CACHE.delete(oldest);
  }
}

// Serialize all ONNX session.run() calls so foreground clicks never collide with background pre-scoring
let sessionRunChain = Promise.resolve();
function runSessionLocked(session, feeds) {
  const run = sessionRunChain.then(() => session.run(feeds));
  sessionRunChain = run.catch(() => {});
  return run;
}

function fnv1aHash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

export function getGameCacheKey(gameRef, pgnText = '') {
  if (gameRef?.type === 'lichess' && gameRef.id) return `lichess:${gameRef.id}`;
  if (gameRef?.type === 'chesscom' && gameRef.ref) return `chesscom:${gameRef.ref}`;
  const movesOnly = (pgnText || '').replace(/\[[^\]]*\]/g, '').replace(/\s+/g, ' ').trim();
  return movesOnly ? `pgn:${fnv1aHash(movesOnly)}` : null;
}

let accIndexCache = null;

function readAccIndex() {
  if (accIndexCache) return accIndexCache;
  try {
    const raw = JSON.parse(localStorage.getItem(ACC_INDEX_KEY) || '{}');
    accIndexCache = Object.fromEntries(Object.entries(raw).filter(([, v]) => v && v.v === CACHE_SCHEMA_VERSION));
  } catch {
    accIndexCache = {};
  }
  return accIndexCache;
}

function writeAccIndex(idx, updatedKey = null) {
  try {
    const entries = Object.entries(idx);
    if (entries.length > ACC_INDEX_MAX) {
      entries.sort((a, b) => (b[1].ts || 0) - (a[1].ts || 0));
      idx = Object.fromEntries(entries.slice(0, ACC_INDEX_MAX));
    }
    accIndexCache = idx;
    // Mirror the newest ACC_LS_MIRROR_MAX entries in localStorage for instant 0ms cold-boot reads (well under 5MB quota)
    const mirror = entries.length > ACC_LS_MIRROR_MAX
      ? Object.fromEntries([...entries].sort((a, b) => (b[1].ts || 0) - (a[1].ts || 0)).slice(0, ACC_LS_MIRROR_MAX))
      : idx;
    localStorage.setItem(ACC_INDEX_KEY, JSON.stringify(mirror));
  } catch (_) {}
  if (updatedKey && idx[updatedKey]) {
    persistAccIndexEntry(updatedKey, idx[updatedKey]).catch(() => {});
  }
}

async function persistAccIndexEntry(key, val) {
  const db = await openCacheDb();
  if (!db.objectStoreNames.contains(ACC_INDEX_STORE)) return;
  await new Promise((resolve, reject) => {
    const tx = db.transaction(ACC_INDEX_STORE, 'readwrite');
    const store = tx.objectStore(ACC_INDEX_STORE);
    store.put({ key, ts: val.ts || Date.now(), val });
    const countReq = store.count();
    countReq.onsuccess = () => {
      const overflow = countReq.result - ACC_INDEX_MAX;
      if (overflow > 0) {
        let toDelete = overflow;
        const curReq = store.index('ts').openCursor();
        curReq.onsuccess = () => {
          const cursor = curReq.result;
          if (cursor && toDelete > 0) {
            cursor.delete();
            toDelete--;
            cursor.continue();
          }
        };
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function hydrateAccIndexFromDb() {
  if (accDbHydrated) return readAccIndex();
  if (accDbHydratePromise) return accDbHydratePromise;
  accDbHydratePromise = (async () => {
    const idx = readAccIndex();
    try {
      const db = await openCacheDb();
      if (!db.objectStoreNames.contains(ACC_INDEX_STORE)) { accDbHydrated = true; return idx; }
      const all = await new Promise((resolve, reject) => {
        const tx = db.transaction(ACC_INDEX_STORE, 'readonly');
        const req = tx.objectStore(ACC_INDEX_STORE).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
      const staleKeys = [];
      for (const rec of all) {
        if (rec?.key && rec.val) {
          if (rec.val.v !== CACHE_SCHEMA_VERSION) {
            staleKeys.push(rec.key);
            continue;
          }
          const cur = idx[rec.key];
          if (!cur || (rec.val.ts || 0) > (cur.ts || 0)) idx[rec.key] = rec.val;
        }
      }
      if (staleKeys.length) {
        try {
          const dtx = db.transaction(ACC_INDEX_STORE, 'readwrite');
          const ds = dtx.objectStore(ACC_INDEX_STORE);
          for (const k of staleKeys) ds.delete(k);
        } catch (_) {}
      }
      accIndexCache = idx;
    } catch (_) {}
    accDbHydrated = true;
    return idx;
  })();
  return accDbHydratePromise;
}

export function getCachedAccuracy(cacheKey) {
  if (!cacheKey) return null;
  const idx = readAccIndex();
  return idx[cacheKey] || null;
}

export function getRecentCachedIndex(limit = 30) {
  const idx = readAccIndex();
  return Object.entries(idx)
    .filter(([, v]) => Boolean(v && v.opened))
    .map(([key, v]) => ({ key, ...v }))
    .sort((a, b) => (b.openedAt || b.ts || 0) - (a.openedAt || a.ts || 0))
    .slice(0, limit);
}

function computeEvalSwings(analysis) {
  const arr = analysis?.whiteWinPct;
  const res = analysis?.meta?.result;
  if (!arr || arr.length < 4 || !res) return {};
  let maxW = 50, minW = 50;
  for (let i = 0; i < arr.length; i++) {
    if (arr[i] > maxW) maxW = arr[i];
    if (arr[i] < minW) minW = arr[i];
  }
  // Impulse blunder: blunder (winDrop >= 18) played in <= 3s while having >= 60s left on the clock
  let impW = false, impB = false;
  const moves = analysis?.moves;
  const positions = analysis?.positions;
  if (Array.isArray(moves) && Array.isArray(positions)) {
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      if (!m || m.winDrop < 18) continue;
      const clkBefore = positions[i]?.clocks?.[m.side];
      const clkAfter = positions[i + 1]?.clocks?.[m.side];
      if (Number.isFinite(clkBefore) && Number.isFinite(clkAfter) && clkBefore >= 60) {
        const spent = clkBefore - clkAfter;
        if (spent >= 0 && spent <= 3.2) {
          if (m.side === 'w') impW = true; else impB = true;
        }
      }
    }
  }
  return {
    hadWinW: maxW >= 82,
    hadWinB: minW <= 18,
    evColW: res === '0-1' && maxW >= 82,
    evColB: res === '1-0' && minW <= 18,
    evComW: res === '1-0' && minW <= 18,
    evComB: res === '0-1' && maxW >= 82,
    impW,
    impB,
  };
}

export function markAnalysisOpened(cacheKey, analysis = null) {
  if (!cacheKey) return;
  const idx = readAccIndex();
  const prev = idx[cacheKey] || {};
  const now = Date.now();
  const ph = analysis?.summary?.phases;
  const phW = ph ? [ph.opening?.w ?? null, ph.middlegame?.w ?? null, ph.endgame?.w ?? null] : null;
  const phB = ph ? [ph.opening?.b ?? null, ph.middlegame?.b ?? null, ph.endgame?.b ?? null] : null;
  const sw = analysis ? computeEvalSwings(analysis) : {};
  idx[cacheKey] = {
    ...prev,
    v: CACHE_SCHEMA_VERSION,
    ...(analysis ? {
      wAcc: Math.round(analysis.summary.whiteAccuracy * 10) / 10,
      bAcc: Math.round(analysis.summary.blackAccuracy * 10) / 10,
      ...(phW ? { phW } : {}),
      ...(phB ? { phB } : {}),
      ...sw,
      white: analysis.meta.white || 'White',
      black: analysis.meta.black || 'Black',
      whiteElo: analysis.meta.whiteElo || 0,
      blackElo: analysis.meta.blackElo || 0,
      result: analysis.meta.result || '*',
      moves: Math.ceil((analysis.moves?.length || 0) / 2),
    } : {}),
    opened: true,
    openedAt: now,
    ts: prev.ts || now,
  };
  writeAccIndex(idx, cacheKey);
}

let sharedDbPromise = null;
function openCacheDb() {
  if (sharedDbPromise) return sharedDbPromise;
  sharedDbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) return reject(new Error('No IndexedDB'));
    const req = indexedDB.open(CACHE_DB_NAME, 4);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(CACHE_STORE)) {
        const store = db.createObjectStore(CACHE_STORE, { keyPath: 'key' });
        store.createIndex('lastAccessed', 'lastAccessed', { unique: false });
      }
      if (!db.objectStoreNames.contains(INSIGHTS_STORE)) {
        const iStore = db.createObjectStore(INSIGHTS_STORE, { keyPath: 'key' });
        iStore.createIndex('ts', 'ts', { unique: false });
      }
      if (!db.objectStoreNames.contains(ACC_INDEX_STORE)) {
        const aStore = db.createObjectStore(ACC_INDEX_STORE, { keyPath: 'key' });
        aStore.createIndex('ts', 'ts', { unique: false });
      }
      if (!db.objectStoreNames.contains(USER_GAMES_STORE)) {
        const uStore = db.createObjectStore(USER_GAMES_STORE, { keyPath: 'key' });
        uStore.createIndex('ts', 'ts', { unique: false });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => { sharedDbPromise = null; };
      db.onversionchange = () => { db.close(); sharedDbPromise = null; };
      resolve(db);
    };
    req.onerror = () => {
      sharedDbPromise = null;
      reject(req.error);
    };
  });
  return sharedDbPromise;
}

function dehydrateAnalysis(analysis) {
  return {
    meta: analysis.meta,
    sfRefined: Boolean(analysis.sfRefined),
    positions: analysis.positions.map((p) => ({
      ply: p.ply,
      fen: p.fen,
      turn: p.turn,
      isCheckmate: p.isCheckmate,
      isDraw: p.isDraw,
      material: p.material,
      clocks: p.clocks || null,
      topMoves: (p.topMoves || []).map((t) => ({
        san: t.san,
        uci: t.uci,
        prob: Math.round((t.prob || 0) * 1000) / 1000,
      })),
    })),
    whiteWinPct: Array.from(analysis.whiteWinPct, (v) => Math.round(v * 100) / 100),
    moves: analysis.moves.map((m) => ({
      ply: m.ply,
      moveNumber: m.moveNumber,
      side: m.side,
      san: m.san,
      uci: m.uci,
      from: m.from,
      to: m.to,
      piece: m.piece,
      fenBefore: m.fenBefore,
      fenAfter: m.fenAfter,
      whiteWinBefore: Math.round(m.whiteWinBefore * 100) / 100,
      whiteWinAfter: Math.round(m.whiteWinAfter * 100) / 100,
      evalText: m.evalText,
      winDrop: Math.round(m.winDrop * 100) / 100,
      clsKey: m.classification?.key || 'good',
      bestMoveUci: m.bestMoveUci,
      bestMoveSan: m.bestMoveSan,
      bestMoveProb: Math.round((m.bestMoveProb || 0) * 1000) / 1000,
      playedHumanProb: Math.round((m.playedHumanProb || 0) * 1000) / 1000,
      ...(m.pvSan?.length ? { pvSan: m.pvSan, pvUci: m.pvUci } : {}),
    })),
    summary: analysis.summary,
  };
}

function hydrateAnalysis(raw) {
  return {
    meta: raw.meta,
    sfRefined: Boolean(raw.sfRefined),
    positions: raw.positions,
    whiteWinPct: Float32Array.from(raw.whiteWinPct || []),
    moves: (raw.moves || []).map((m) => ({
      ...m,
      classification: CLASSIFICATIONS[m.clsKey] || CLASSIFICATIONS.good,
    })),
    summary: raw.summary,
  };
}

export async function getCachedAnalysis(cacheKey) {
  if (!cacheKey) return null;
  const memHit = memCacheGet(cacheKey);
  if (memHit) return memHit;
  try {
    const db = await openCacheDb();
    const record = await new Promise((resolve, reject) => {
      const tx = db.transaction(CACHE_STORE, 'readonly');
      const store = tx.objectStore(CACHE_STORE);
      const req = store.get(cacheKey);
      req.onsuccess = () => {
        const rec = req.result;
        if (rec && rec.schemaVersion === CACHE_SCHEMA_VERSION && rec.data) {
          resolve(rec);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => reject(req.error);
    });
    if (!record) return null;
    const hydrated = hydrateAnalysis(record.data);
    memCacheSet(cacheKey, hydrated);
    return hydrated;
  } catch {
    return null;
  }
}

export async function saveCachedAnalysis(cacheKey, analysis, { opened = false } = {}) {
  if (!cacheKey || !analysis) return;
  memCacheSet(cacheKey, analysis);
  const now = Date.now();
  const compact = dehydrateAnalysis(analysis);
  const approxBytes = new Blob([JSON.stringify(compact)]).size;

  const idx = readAccIndex();
  const prev = idx[cacheKey] || {};
  const wasOpened = Boolean(prev.opened || opened);
  const ph = analysis.summary.phases;
  const phW = ph ? [ph.opening?.w ?? null, ph.middlegame?.w ?? null, ph.endgame?.w ?? null] : null;
  const phB = ph ? [ph.opening?.b ?? null, ph.middlegame?.b ?? null, ph.endgame?.b ?? null] : null;
  const sw = computeEvalSwings(analysis);
  idx[cacheKey] = {
    v: CACHE_SCHEMA_VERSION,
    wAcc: Math.round(analysis.summary.whiteAccuracy * 10) / 10,
    bAcc: Math.round(analysis.summary.blackAccuracy * 10) / 10,
    ...(phW ? { phW } : {}),
    ...(phB ? { phB } : {}),
    ...sw,
    white: analysis.meta.white || 'White',
    black: analysis.meta.black || 'Black',
    whiteElo: analysis.meta.whiteElo || 0,
    blackElo: analysis.meta.blackElo || 0,
    result: analysis.meta.result || '*',
    moves: Math.ceil((analysis.moves?.length || 0) / 2),
    opened: wasOpened,
    openedAt: opened ? now : (prev.openedAt || 0),
    ts: now,
  };
  writeAccIndex(idx, cacheKey);

  try {
    const db = await openCacheDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(CACHE_STORE, 'readwrite');
      const store = tx.objectStore(CACHE_STORE);
      store.put({
        key: cacheKey,
        schemaVersion: CACHE_SCHEMA_VERSION,
        savedAt: now,
        lastAccessed: now,
        approxBytes,
        data: compact,
      });

      const countReq = store.count();
      countReq.onsuccess = () => {
        const overflow = countReq.result - CACHE_MAX_GAMES;
        if (overflow > 0) {
          let toDelete = overflow;
          const curReq = store.index('lastAccessed').openCursor();
          curReq.onsuccess = () => {
            const cursor = curReq.result;
            if (cursor && toDelete > 0) {
              cursor.delete();
              toDelete--;
              cursor.continue();
            }
          };
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (_) {}
}

export async function getAnalysisCacheStats() {
  try {
    const db = await openCacheDb();
    const hasIns = db.objectStoreNames.contains(INSIGHTS_STORE);
    const stores = hasIns ? [CACHE_STORE, INSIGHTS_STORE] : [CACHE_STORE];
    const stats = await new Promise((resolve, reject) => {
      const tx = db.transaction(stores, 'readonly');
      const store = tx.objectStore(CACHE_STORE);
      let count = 0;
      let bytes = 0;
      let insightsCount = 0;
      if (hasIns) {
        const insReq = tx.objectStore(INSIGHTS_STORE).count();
        insReq.onsuccess = () => { insightsCount = insReq.result || 0; };
      }
      const curReq = store.openCursor();
      curReq.onsuccess = () => {
        const cursor = curReq.result;
        if (cursor) {
          if (cursor.value?.schemaVersion === CACHE_SCHEMA_VERSION) {
            count++;
            bytes += cursor.value.approxBytes || 18000;
          }
          cursor.continue();
        }
      };
      curReq.onerror = () => reject(curReq.error);
      tx.oncomplete = () => resolve({ count, approxKB: Math.round(bytes / 1024), maxGames: CACHE_MAX_GAMES, insightsCount, maxInsights: INSIGHTS_MAX });
      tx.onerror = () => reject(tx.error);
    });
    return stats;
  } catch {
    const idx = readAccIndex();
    return { count: Object.keys(idx).length, approxKB: 0, maxGames: CACHE_MAX_GAMES, insightsCount: 0, maxInsights: INSIGHTS_MAX };
  }
}

export async function loadAllCachedInsights() {
  if (insightsMemMap) return insightsMemMap;
  insightsMemMap = new Map();
  try {
    const db = await openCacheDb();
    if (!db.objectStoreNames.contains(INSIGHTS_STORE)) return insightsMemMap;
    const all = await new Promise((resolve, reject) => {
      const tx = db.transaction(INSIGHTS_STORE, 'readonly');
      const req = tx.objectStore(INSIGHTS_STORE).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
    for (const rec of all) {
      if (rec?.key && rec.v === INSIGHTS_SCHEMA_VERSION && rec.data) {
        insightsMemMap.set(rec.key, rec.data);
      }
    }
  } catch (_) {}
  return insightsMemMap;
}

export async function saveCachedInsightsBatch(entries) {
  if (!entries?.length) return;
  const map = await loadAllCachedInsights();
  const now = Date.now();
  for (const { key, data } of entries) {
    if (key && data) map.set(key, data);
  }
  try {
    const db = await openCacheDb();
    if (!db.objectStoreNames.contains(INSIGHTS_STORE)) return;
    await new Promise((resolve, reject) => {
      const tx = db.transaction(INSIGHTS_STORE, 'readwrite');
      const store = tx.objectStore(INSIGHTS_STORE);
      for (const { key, data } of entries) {
        if (!key || !data) continue;
        store.put({ key, v: INSIGHTS_SCHEMA_VERSION, ts: now, data });
      }
      const countReq = store.count();
      countReq.onsuccess = () => {
        const overflow = countReq.result - INSIGHTS_MAX;
        if (overflow > 0) {
          let toDelete = overflow;
          const curReq = store.index('ts').openCursor();
          curReq.onsuccess = () => {
            const cursor = curReq.result;
            if (cursor && toDelete > 0) {
              cursor.delete();
              toDelete--;
              cursor.continue();
            }
          };
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (_) {}
}

export async function loadCachedUserGames(source, username) {
  const clean = String(username || '').trim().toLowerCase();
  if (!source || !clean) return null;
  const key = `${source}:${clean}`;
  try {
    const db = await openCacheDb();
    if (!db.objectStoreNames.contains(USER_GAMES_STORE)) return null;
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(USER_GAMES_STORE, 'readonly');
      const req = tx.objectStore(USER_GAMES_STORE).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function saveCachedUserGames(source, username, { games = [], exhausted = false, avatar = null } = {}) {
  const clean = String(username || '').trim().toLowerCase();
  if (!source || !clean || !Array.isArray(games) || !games.length) return;
  const key = `${source}:${clean}`;
  const cleanGames = games.slice(0, 5000).map((g) => {
    if (!g || (!('_ins' in g) && !('_insUser' in g))) return g;
    const { _ins, _insUser, ...rest } = g;
    return rest;
  });
  try {
    const db = await openCacheDb();
    if (!db.objectStoreNames.contains(USER_GAMES_STORE)) return;
    await new Promise((resolve, reject) => {
      const tx = db.transaction(USER_GAMES_STORE, 'readwrite');
      const store = tx.objectStore(USER_GAMES_STORE);
      store.put({ key, ts: Date.now(), exhausted: Boolean(exhausted), avatar: avatar || null, games: cleanGames });
      const countReq = store.count();
      countReq.onsuccess = () => {
        const overflow = countReq.result - USER_GAMES_MAX_USERS;
        if (overflow > 0) {
          let toDelete = overflow;
          const curReq = store.index('ts').openCursor();
          curReq.onsuccess = () => {
            const cursor = curReq.result;
            if (cursor && toDelete > 0) {
              cursor.delete();
              toDelete--;
              cursor.continue();
            }
          };
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (_) {}
}

export async function clearAnalysisCache() {
  MEM_CACHE.clear();
  accIndexCache = {};
  accDbHydrated = false;
  accDbHydratePromise = null;
  if (insightsMemMap) insightsMemMap.clear();
  try {
    localStorage.removeItem(ACC_INDEX_KEY);
    localStorage.removeItem('lichess_me_acc_index_v2');
  } catch (_) {}
  try {
    const db = await openCacheDb();
    const stores = [CACHE_STORE];
    if (db.objectStoreNames.contains(INSIGHTS_STORE)) stores.push(INSIGHTS_STORE);
    if (db.objectStoreNames.contains(ACC_INDEX_STORE)) stores.push(ACC_INDEX_STORE);
    if (db.objectStoreNames.contains(USER_GAMES_STORE)) stores.push(USER_GAMES_STORE);
    await new Promise((resolve, reject) => {
      const tx = db.transaction(stores, 'readwrite');
      for (const s of stores) tx.objectStore(s).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (_) {}
}

export function mirrorSquare(sq) {
  return sq[0] + String(9 - Number(sq[1]));
}

export function mirrorMoveUci(uci) {
  return mirrorSquare(uci.slice(0, 2)) + mirrorSquare(uci.slice(2, 4)) + uci.slice(4);
}

export function writeBoardTokens(chess, out, offset) {
  const board = chess.board();
  const isBlack = chess.turn() === 'b';

  for (let br = 0; br < 8; br++) {
    const rank = 7 - br;
    const mappedRank = isBlack ? 7 - rank : rank;
    for (let file = 0; file < 8; file++) {
      const piece = board[br][file];
      if (!piece) continue;
      const sq = mappedRank * 8 + file;
      const isFriendly = isBlack ? piece.color === 'b' : piece.color === 'w';
      const ch = PIECE_TO_CHANNEL[piece.type] + (isFriendly ? 0 : 6);
      out[offset + sq * 12 + ch] = 1.0;
    }
  }
}

export async function detectWebGPU() {
  // iOS Safari WebGPU/JSEP causes WebContent OOM crashes on ONNX fp16 models -> force stable WASM on iOS
  if (IS_IOS) return { supported: false, adapterName: 'WASM (iOS safe)' };
  if (!navigator.gpu) return { supported: false, adapterName: 'WASM' };
  try {
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) return { supported: false, adapterName: 'WASM' };
    const info = adapter.info || (adapter.requestAdapterInfo ? await adapter.requestAdapterInfo() : null);
    const label = [info?.vendor, info?.architecture].filter(Boolean).join(' · ') || 'WebGPU';
    return { supported: true, adapterName: label };
  } catch {
    return { supported: false, adapterName: 'WASM' };
  }
}

function isLocalDevHost() {
  const h = window.location.hostname;
  return h === 'localhost' || h === '127.0.0.1' || h.startsWith('192.168.') || h.startsWith('10.');
}

async function fetchModelBuffer(model) {
  const localUrl = `/models/${model.filename}`;
  const cacheName = 'lichess-me-models-v1';

  if ('caches' in window) {
    try {
      const cache = await caches.open(cacheName);
      const cached = await cache.match(model.hfUrl);
      if (cached) return await cached.arrayBuffer();
    } catch (_) {}
  }

  let response = null;
  if (isLocalDevHost()) {
    try {
      const r = await fetch(localUrl);
      if (r.ok && (r.headers.get('content-type') || '').includes('octet-stream')) response = r;
    } catch (_) {}
  }

  if (!response) {
    response = await fetch(model.hfUrl);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  }

  const buffer = await response.arrayBuffer();

  if ('caches' in window) {
    try {
      const cache = await caches.open(cacheName);
      await cache.put(
        model.hfUrl,
        new Response(buffer.slice(0), { headers: { 'content-type': 'application/octet-stream' } })
      );
    } catch (_) {}
  }

  return buffer;
}

function disposeTensors(obj) {
  if (!obj) return;
  for (const val of Object.values(obj)) {
    try { val?.dispose?.(); } catch (_) {}
  }
}

export async function createSession(modelKey, preferWebGPU) {
  // Use ultra-lightweight 3M model (6.7 MB) on iOS to stay well below Safari WebKit memory ceilings
  const effectiveKey = IS_IOS ? 'maia3-3m' : modelKey;
  const model = MODELS[effectiveKey] || MODELS['maia3-5m'];
  const buffer = await fetchModelBuffer(model);

  let backend = 'wasm';
  let session;
  const useWebGPU = preferWebGPU && !IS_IOS;

  if (useWebGPU) {
    try {
      session = await ort.InferenceSession.create(buffer, {
        graphOptimizationLevel: 'basic',
        executionProviders: ['webgpu'],
      });
      backend = 'webgpu';
    } catch (err) {
      console.warn('WebGPU fallback to WASM:', err);
      session = await ort.InferenceSession.create(buffer, {
        graphOptimizationLevel: 'basic',
        executionProviders: ['wasm'],
      });
    }
  } else {
    session = await ort.InferenceSession.create(buffer, {
      graphOptimizationLevel: 'basic',
      executionProviders: ['wasm'],
      enableMemPattern: !IS_IOS,
    });
  }

  const warmFeeds = {
    tokens: new ort.Tensor('float32', new Float32Array(64 * 12), [1, 64, 12]),
    elo_self: new ort.Tensor('float32', new Float32Array([1500]), [1]),
    elo_oppo: new ort.Tensor('float32', new Float32Array([1500]), [1]),
  };
  const warmOut = await session.run(warmFeeds);
  disposeTensors(warmFeeds);
  disposeTensors(warmOut);

  return { session, backend, model };
}

function softmax3(l0, l1, l2) {
  const m = Math.max(l0, l1, l2);
  const e0 = Math.exp(l0 - m);
  const e1 = Math.exp(l1 - m);
  const e2 = Math.exp(l2 - m);
  const s = e0 + e1 + e2;
  return [e0 / s, e1 / s, e2 / s];
}

export function winPctToPawns(winPct) {
  const clamped = Math.max(0.5, Math.min(99.5, winPct));
  const p = clamped / 100;
  return (-Math.log(1 / p - 1) / 0.00368208) / 100;
}

export function formatEval(winPct, isCheckmate, turn) {
  if (isCheckmate) return turn === 'w' ? '-M' : '+M';
  const pawns = Math.max(-15, Math.min(15, winPctToPawns(winPct)));
  if (Math.abs(pawns) < 0.05) return '0.00';
  return (pawns > 0 ? '+' : '') + pawns.toFixed(2);
}

function computeMaterial(chess) {
  let scoreW = 0;
  let scoreB = 0;
  let nonPawn = 0;
  for (const row of chess.board()) {
    for (const sq of row) {
      if (!sq || sq.type === 'k') continue;
      const v = PIECE_VAL[sq.type];
      if (sq.color === 'w') scoreW += v;
      else scoreB += v;
      if (sq.type !== 'p') nonPawn += v;
    }
  }
  return { diff: scoreW - scoreB, nonPawn };
}

function maskedTopMoves(logits, rowOffset, legalEntries, topK = 5) {
  let maxLogit = -Infinity;
  for (let i = 0; i < legalEntries.length; i++) {
    const v = logits[rowOffset + legalEntries[i].idx];
    if (v > maxLogit) maxLogit = v;
  }

  let sumExp = 0;
  const probs = new Float32Array(legalEntries.length);
  for (let i = 0; i < legalEntries.length; i++) {
    const e = Math.exp(logits[rowOffset + legalEntries[i].idx] - maxLogit);
    probs[i] = e;
    sumExp += e;
  }

  const ranked = [];
  const moveProbMap = new Map();
  for (let i = 0; i < legalEntries.length; i++) {
    const p = probs[i] / sumExp;
    moveProbMap.set(legalEntries[i].uci, p);
    ranked.push({ ...legalEntries[i], prob: p });
  }
  ranked.sort((a, b) => b.prob - a.prob);

  return {
    bestMove: ranked[0] || null,
    bestProb: ranked[0]?.prob || 0,
    secondProb: ranked[1]?.prob || 0,
    topMoves: ranked.slice(0, topK),
    moveProbMap,
  };
}

function formatPgnClk(decis) {
  const totalSec = Math.max(0, decis / 10);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = (totalSec % 60).toFixed(1).replace(/\.0$/, '');
  return `${h}:${String(m).padStart(2, '0')}:${s.padStart(s.includes('.') ? 4 : 2, '0')}`;
}

export function uciListToPgn(headers = {}, uciMoves = [], initialFen = '', moveTimestamps = null) {
  const chess = initialFen ? new Chess(initialFen) : new Chess();
  for (const [k, v] of Object.entries(headers)) {
    if (v !== undefined && v !== null && v !== '') chess.header(k, String(v));
  }
  const hasTs = Array.isArray(moveTimestamps) && moveTimestamps.length > 0;
  for (let i = 0; i < uciMoves.length; i++) {
    try {
      chess.move(uciMoves[i]);
      if (hasTs && Number.isFinite(moveTimestamps[i])) {
        chess.setComment(`[%clk ${formatPgnClk(moveTimestamps[i])}]`);
      }
    } catch { break; }
  }
  return chess.pgn();
}

function parseClkSeconds(str) {
  const parts = String(str || '').trim().split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return null;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] ?? null;
}

function extractPgnClocks(pgnText, moveCount) {
  const tcMatch = pgnText.match(/\[TimeControl "(\d+)/);
  const baseSec = tcMatch ? Number(tcMatch[1]) : null;
  const rawClks = [];
  const re = /\[%clk\s+([0-9:.]+)\]/g;
  let m;
  while ((m = re.exec(pgnText)) !== null) {
    rawClks.push(parseClkSeconds(m[1]));
  }
  if (!rawClks.length) return null;

  const initW = baseSec ?? rawClks[0] ?? null;
  const initB = baseSec ?? rawClks[1] ?? rawClks[0] ?? null;
  const out = new Array(moveCount + 1);
  let curW = initW;
  let curB = initB;
  out[0] = { w: curW, b: curB };
  for (let i = 0; i < moveCount; i++) {
    if (i < rawClks.length && rawClks[i] !== null) {
      if (i % 2 === 0) curW = rawClks[i];
      else curB = rawClks[i];
    }
    out[i + 1] = { w: curW, b: curB };
  }
  return out;
}

export function isValidFen(text) {
  const s = text.trim();
  if (!s || s.includes('\n') || s.split(/\s+/).length < 4) return false;
  if (s.split(' ')[0].split('/').length !== 8) return false;
  try {
    new Chess(s);
    return true;
  } catch {
    return false;
  }
}

export function extractPgnMeta(pgnText) {
  const get = (tag) => pgnText.match(new RegExp(`\\[${tag} "([^"]+)"\\]`))?.[1] || '';
  return {
    white: get('White') || 'White',
    black: get('Black') || 'Black',
    whiteElo: Number(get('WhiteElo')) || 0,
    blackElo: Number(get('BlackElo')) || 0,
    result: get('Result') || '*',
    opening: get('Opening') || get('ECO') || '',
    fen: get('FEN') || '',
  };
}

export function computeAccuracy(totalLoss, nonBookMoves) {
  if (!nonBookMoves || nonBookMoves <= 0) return 100;
  const avgDrop = totalLoss / nonBookMoves;
  return Math.max(5, Math.min(99.9, 103.1668 * Math.exp(-0.066 * avgDrop) - 3.1669));
}

export function classifyChessComStyle({
  isBook,
  winDrop,
  beforeForMover,
  afterForMover,
  isBest,
  bestProb,
  secondProb,
  playedProbHuman,
  isMaterialSacrifice,
  oppBlunderedNext,
}) {
  if (isBook) return CLASSIFICATIONS.book;
  if (isMaterialSacrifice && (isBest || winDrop <= 1.8) && afterForMover >= 52 && playedProbHuman < 0.28) {
    return CLASSIFICATIONS.brilliant;
  }
  if (isBest && playedProbHuman <= 0.32 && bestProb - Math.max(0, secondProb) >= 0.08 && beforeForMover >= 24 && beforeForMover <= 78 && afterForMover >= 52) {
    return CLASSIFICATIONS.great;
  }
  if (!isBest && winDrop > 1.2 && winDrop <= 7.5 && playedProbHuman < 0.14 && oppBlunderedNext) {
    return CLASSIFICATIONS.tricky;
  }
  if (isBest || winDrop <= 1.2) return CLASSIFICATIONS.best;
  if (winDrop <= 3.5) return CLASSIFICATIONS.excellent;
  if (winDrop <= 6.5) return CLASSIFICATIONS.good;
  if (winDrop <= 11.0) return CLASSIFICATIONS.inaccuracy;
  if (winDrop <= 20.0 && beforeForMover >= 72 && afterForMover >= 50) return CLASSIFICATIONS.miss;
  if (winDrop <= 19.0) return CLASSIFICATIONS.mistake;
  return CLASSIFICATIONS.blunder;
}

function valueLogitsToWhiteWin(logitsValue, rowOffset, turn) {
  const [loss, draw, win] = softmax3(
    logitsValue[rowOffset],
    logitsValue[rowOffset + 1],
    logitsValue[rowOffset + 2]
  );
  const stm = win + 0.5 * draw;
  return (turn === 'w' ? stm : 1 - stm) * 100;
}

function getLegalMoveEntries(chess) {
  const turn = chess.turn();
  return chess.moves({ verbose: true }).map((m) => {
    const uci = m.from + m.to + (m.promotion || '');
    const canonical = turn === 'w' ? uci : mirrorMoveUci(uci);
    return { uci, san: m.san, from: m.from, to: m.to, promotion: m.promotion || '', idx: MOVE_TO_IDX.get(canonical) ?? 0 };
  });
}

export async function analyzeFen(session, fenText) {
  const fen = fenText.trim();
  const chess = new Chess(fen);
  const turn = chess.turn();
  const isMate = chess.isCheckmate();
  const isDraw = chess.isDraw();
  const legalMoves = getLegalMoveEntries(chess);

  const tokensData = new Float32Array(64 * 12);
  writeBoardTokens(chess, tokensData, 0);

  const feeds = {
    tokens: new ort.Tensor('float32', tokensData, [1, 64, 12]),
    elo_self: new ort.Tensor('float32', new Float32Array([2600]), [1]),
    elo_oppo: new ort.Tensor('float32', new Float32Array([2600]), [1]),
  };
  const outputs = await runSessionLocked(session, feeds);
  const logitsMove = new Float32Array(outputs.logits_move.data);
  const logitsValue = new Float32Array(outputs.logits_value.data);
  disposeTensors(feeds);
  disposeTensors(outputs);

  let whiteWinPct = 50;
  if (isMate) whiteWinPct = turn === 'w' ? 0 : 100;
  else if (isDraw) whiteWinPct = 50;
  else whiteWinPct = valueLogitsToWhiteWin(logitsValue, 0, turn);

  const candLimit = IS_IOS ? 4 : 6;
  const policy = legalMoves.length
    ? maskedTopMoves(logitsMove, 0, legalMoves, candLimit)
    : { bestMove: null, topMoves: [] };

  let rankedMoves = policy.topMoves.map((m) => ({
    ...m,
    whiteWinPct,
    moverWinPct: turn === 'w' ? whiteWinPct : 100 - whiteWinPct,
    isMate: false,
    evalText: formatEval(whiteWinPct, false, turn),
  }));

  // Batched 1-ply (iOS) / 2-ply minimax (Desktop & Android) over top policy candidates
  // Catches hanging pieces & blunders in ~10-15ms WebGPU and eliminates half-move eval oscillation!
  if (rankedMoves.length > 0 && !isMate && !isDraw) {
    const pass2Items = [];
    for (const cand of rankedMoves) {
      const c1 = new Chess(fen);
      c1.move({ from: cand.from, to: cand.to, promotion: cand.promotion || undefined });
      if (c1.isCheckmate()) {
        cand.whiteWinPct = turn === 'w' ? 100 : 0;
        cand.moverWinPct = 100;
        cand.isMate = true;
        cand.evalText = turn === 'w' ? '+M1' : '-M1';
      } else if (c1.isDraw()) {
        cand.whiteWinPct = 50;
        cand.moverWinPct = 50;
        cand.evalText = '0.00';
      } else {
        pass2Items.push({ cand, chess: c1, turn: c1.turn(), legal: getLegalMoveEntries(c1) });
      }
    }

    if (pass2Items.length > 0) {
      const M = pass2Items.length;
      const tok2 = new Float32Array(M * 64 * 12);
      for (let i = 0; i < M; i++) writeBoardTokens(pass2Items[i].chess, tok2, i * 64 * 12);
      const elos2 = new Float32Array(M).fill(2600);
      const feeds2 = {
        tokens: new ort.Tensor('float32', tok2, [M, 64, 12]),
        elo_self: new ort.Tensor('float32', elos2, [M]),
        elo_oppo: new ort.Tensor('float32', new Float32Array(elos2), [M]),
      };
      const out2 = await runSessionLocked(session, feeds2);
      const lv2 = new Float32Array(out2.logits_value.data);
      const lm2 = new Float32Array(out2.logits_move.data);
      disposeTensors(feeds2);
      disposeTensors(out2);

      const pass3Items = [];
      const doTwoPly = !IS_IOS;

      for (let i = 0; i < M; i++) {
        const item = pass2Items[i];
        const wWin1 = valueLogitsToWhiteWin(lv2, i * 3, item.turn);
        item.cand.whiteWinPct = wWin1;
        item.cand.moverWinPct = turn === 'w' ? wWin1 : 100 - wWin1;
        item.cand.evalText = formatEval(wWin1, false, item.turn);

        if (doTwoPly && item.legal.length > 0) {
          const oppPolicy = maskedTopMoves(lm2, i * 4352, item.legal, 2);
          item.replyWorstMoverWin = Infinity;
          item.replyWorstWhiteWin = wWin1;
          item.replyWorstMate = false;
          for (const oppMv of oppPolicy.topMoves) {
            const c2 = new Chess(item.chess.fen());
            c2.move({ from: oppMv.from, to: oppMv.to, promotion: oppMv.promotion || undefined });
            if (c2.isCheckmate()) {
              item.replyWorstMoverWin = 0;
              item.replyWorstWhiteWin = turn === 'w' ? 0 : 100;
              item.replyWorstMate = true;
            } else if (c2.isDraw()) {
              if (50 < item.replyWorstMoverWin) {
                item.replyWorstMoverWin = 50;
                item.replyWorstWhiteWin = 50;
                item.replyWorstMate = false;
              }
            } else {
              pass3Items.push({ parent: item, chess: c2, turn: c2.turn() });
            }
          }
        }
      }

      if (pass3Items.length > 0) {
        const G = pass3Items.length;
        const tok3 = new Float32Array(G * 64 * 12);
        for (let i = 0; i < G; i++) writeBoardTokens(pass3Items[i].chess, tok3, i * 64 * 12);
        const elos3 = new Float32Array(G).fill(2600);
        const feeds3 = {
          tokens: new ort.Tensor('float32', tok3, [G, 64, 12]),
          elo_self: new ort.Tensor('float32', elos3, [G]),
          elo_oppo: new ort.Tensor('float32', new Float32Array(elos3), [G]),
        };
        const out3 = await runSessionLocked(session, feeds3);
        const lv3 = new Float32Array(out3.logits_value.data);
        disposeTensors(feeds3);
        disposeTensors(out3);

        for (let i = 0; i < G; i++) {
          const g = pass3Items[i];
          const wWin2 = valueLogitsToWhiteWin(lv3, i * 3, g.turn);
          const mWin2 = turn === 'w' ? wWin2 : 100 - wWin2;
          if (mWin2 < g.parent.replyWorstMoverWin) {
            g.parent.replyWorstMoverWin = mWin2;
            g.parent.replyWorstWhiteWin = wWin2;
            g.parent.replyWorstMate = false;
          }
        }

        for (const item of pass2Items) {
          if (item.replyWorstMoverWin < Infinity) {
            item.cand.whiteWinPct = item.replyWorstWhiteWin;
            item.cand.moverWinPct = item.replyWorstMoverWin;
            item.cand.isMate = item.replyWorstMate;
            item.cand.evalText = item.replyWorstMate
              ? (turn === 'w' ? '-M' : '+M')
              : formatEval(item.replyWorstWhiteWin, false, turn);
          }
        }
      }
    }

    // Sort by minimax strength (tiny policy prior only as tie-breaker for near-equal moves)
    rankedMoves.sort((a, b) => (b.moverWinPct + b.prob * 1.5) - (a.moverWinPct + a.prob * 1.5));

    // Use the best candidate's minimax eval for the position (eliminates half-move tempo oscillation)
    whiteWinPct = rankedMoves[0].whiteWinPct;
  }

  const bestMove = rankedMoves[0] || null;
  const evalText = isMate
    ? formatEval(whiteWinPct, true, turn)
    : (bestMove?.isMate ? bestMove.evalText : formatEval(whiteWinPct, false, turn));

  return {
    fen,
    turn,
    isCheckmate: isMate,
    isDraw,
    material: computeMaterial(chess),
    whiteWinPct,
    evalText,
    topMoves: rankedMoves.slice(0, 5),
    bestMove,
  };
}

export async function pickBotMove(session, fenText, elo = 1200) {
  const chess = new Chess(fenText);
  const turn = chess.turn();
  const legalMoves = chess.moves({ verbose: true }).map((m) => {
    const uci = m.from + m.to + (m.promotion || '');
    const canonical = turn === 'w' ? uci : mirrorMoveUci(uci);
    return { uci, san: m.san, from: m.from, to: m.to, promotion: m.promotion || '', idx: MOVE_TO_IDX.get(canonical) ?? 0 };
  });
  if (!legalMoves.length) return null;

  const tokensData = new Float32Array(64 * 12);
  writeBoardTokens(chess, tokensData, 0);

  const feeds = {
    tokens: new ort.Tensor('float32', tokensData, [1, 64, 12]),
    elo_self: new ort.Tensor('float32', new Float32Array([elo]), [1]),
    elo_oppo: new ort.Tensor('float32', new Float32Array([elo]), [1]),
  };
  const outputs = await runSessionLocked(session, feeds);
  const logits = new Float32Array(outputs.logits_move.data);
  disposeTensors(feeds);
  disposeTensors(outputs);

  const temp = elo >= 2500 ? 0.35 : elo >= 1800 ? 0.7 : 0.9;
  let maxL = -Infinity;
  for (let i = 0; i < legalMoves.length; i++) {
    const v = logits[legalMoves[i].idx] / temp;
    if (v > maxL) maxL = v;
  }

  let sum = 0;
  const scored = legalMoves.map((m) => {
    const w = Math.exp(logits[m.idx] / temp - maxL);
    sum += w;
    return { m, w };
  });
  scored.sort((a, b) => b.w - a.w);

  const cutoff = sum * 0.85;
  let acc = 0;
  const kept = [];
  for (const item of scored) {
    kept.push(item);
    acc += item.w;
    if (acc >= cutoff) break;
  }

  let r = Math.random() * acc;
  for (const item of kept) {
    r -= item.w;
    if (r <= 0) return item.m;
  }
  return kept[0].m;
}

/**
 * Analyze a full PGN game using memory-safe chunked batches + explicit tensor disposal.
 * - Desktop WebGPU: chunks of 64 (super fast, ~80-120ms)
 * - iOS Safari WASM: chunks of 8 single-pass with yields (low RAM < 40 MB, zero tab crashes!)
 */
export async function analyzeGame(session, pgnText, targetElo = 1200, { shouldAbort = null } = {}) {
  const checkAbort = () => {
    if (shouldAbort && shouldAbort()) {
      const err = new Error('Analysis aborted');
      err.name = 'AbortError';
      throw err;
    }
  };
  checkAbort();

  const meta = extractPgnMeta(pgnText);
  const parser = new Chess();
  parser.loadPgn(pgnText.trim());
  const verboseMoves = parser.history({ verbose: true });
  if (verboseMoves.length === 0) throw new Error('No moves found in PGN.');
  const plyClocks = extractPgnClocks(pgnText, verboseMoves.length);

  const replay = meta.fen ? new Chess(meta.fen) : new Chess();
  const P = verboseMoves.length + 1;
  const N = verboseMoves.length;
  const boardTokens = new Float32Array(P * 64 * 12);
  const positions = [];
  for (let i = 0; i < P; i++) {
    if (shouldAbort && i > 0 && i % 12 === 0) {
      await new Promise((r) => setTimeout(r, 0));
      checkAbort();
    }
    const turn = replay.turn();
    writeBoardTokens(replay, boardTokens, i * 64 * 12);
    const legalMoves = replay.moves({ verbose: true }).map((m) => {
      const uci = m.from + m.to + (m.promotion || '');
      const canonical = turn === 'w' ? uci : mirrorMoveUci(uci);
      return { uci, san: m.san, idx: MOVE_TO_IDX.get(canonical) ?? 0 };
    });

    const fen = replay.fen();
    const isNoMoves = legalMoves.length === 0;
    const isCheckmate = isNoMoves && replay.inCheck();
    const isDraw = (isNoMoves && !isCheckmate)
      || replay.isInsufficientMaterial()
      || replay.isThreefoldRepetition()
      || Number(fen.split(' ')[4]) >= 100;

    positions.push({
      ply: i,
      fen,
      turn,
      isCheckmate,
      isDraw,
      material: computeMaterial(replay),
      clocks: plyClocks ? plyClocks[i] : null,
      legalMoves,
      topMoves: [],
    });

    if (i < N) replay.move(verboseMoves[i]);
  }

  // Official Lichess ECO Opening Book lookup (3,865 openings, transposition-aware, lazy-loaded)
  const isStdStart = !meta.fen || meta.fen.startsWith('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -');
  const lookupBook = isStdStart ? await ensureOpeningBook() : null;
  const bookInfo = lookupBook ? lookupBook(positions) : { bookPlies: 0, opening: null };
  if (bookInfo.opening) {
    meta.eco = bookInfo.opening.eco;
    meta.openingName = bookInfo.opening.name;
    meta.opening = `${bookInfo.opening.eco} · ${bookInfo.opening.name}`;
  }
  meta.bookPlies = bookInfo.bookPlies;

  // Single pass at 2600 Elo (~2x faster everywhere, zero wasted GPU pass)
  // Smaller chunks for abortable background queue so foreground clicks preempt in <30ms
  const chunkSize = IS_IOS ? 8 : IS_MOBILE ? 16 : (shouldAbort ? 32 : 64);

  const whiteWinPct = new Float32Array(P);
  const strongPolicies = new Array(P);

  // Single Pass: Strong evaluation (2600 Elo) in memory-safe chunks
  for (let start = 0; start < P; start += chunkSize) {
    checkAbort();
    const len = Math.min(chunkSize, P - start);
    const slice = boardTokens.subarray(start * 64 * 12, (start + len) * 64 * 12);
    const elos = new Float32Array(len).fill(2600);
    const feeds = {
      tokens: new ort.Tensor('float32', new Float32Array(slice), [len, 64, 12]),
      elo_self: new ort.Tensor('float32', elos, [len]),
      elo_oppo: new ort.Tensor('float32', new Float32Array(elos), [len]),
    };

    const out = await runSessionLocked(session, feeds);
    const lv = out.logits_value.data;
    const lm = out.logits_move.data;

    for (let j = 0; j < len; j++) {
      const i = start + j;
      const pos = positions[i];
      if (pos.isCheckmate) whiteWinPct[i] = pos.turn === 'w' ? 0 : 100;
      else if (pos.isDraw) whiteWinPct[i] = 50;
      else {
        const [loss, draw, win] = softmax3(lv[j * 3], lv[j * 3 + 1], lv[j * 3 + 2]);
        const stm = win + 0.5 * draw;
        whiteWinPct[i] = (pos.turn === 'w' ? stm : 1 - stm) * 100;
      }
      if (pos.legalMoves.length) {
        strongPolicies[i] = maskedTopMoves(lm, j * 4352, pos.legalMoves, 3);
        pos.topMoves = strongPolicies[i].topMoves.map((t) => ({ san: t.san, uci: t.uci, prob: t.prob }));
      } else {
        strongPolicies[i] = { bestMove: null, bestProb: 0, secondProb: 0, topMoves: [], moveProbMap: new Map() };
        pos.topMoves = [];
      }
    }

    disposeTensors(feeds);
    disposeTensors(out);
    if (IS_MOBILE || shouldAbort) await new Promise((r) => setTimeout(r, 0));
  }

  const winDrops = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const side = verboseMoves[i].color;
    const before = side === 'w' ? whiteWinPct[i] : 100 - whiteWinPct[i];
    const after = side === 'w' ? whiteWinPct[i + 1] : 100 - whiteWinPct[i + 1];
    winDrops[i] = Math.max(0, before - after);
  }

  const emptyCounts = () => ({
    brilliant: 0, great: 0, tricky: 0, book: 0, best: 0,
    excellent: 0, good: 0, inaccuracy: 0, mistake: 0, miss: 0, blunder: 0,
    totalLoss: 0, n: 0,
  });

  const counts = { w: emptyCounts(), b: emptyCounts() };
  const phaseBuckets = {
    opening: { w: { totalLoss: 0, n: 0 }, b: { totalLoss: 0, n: 0 } },
    middlegame: { w: { totalLoss: 0, n: 0 }, b: { totalLoss: 0, n: 0 } },
    endgame: { w: { totalLoss: 0, n: 0 }, b: { totalLoss: 0, n: 0 } },
  };
  let turningPoint = null;
  const moves = [];

  for (let i = 0; i < N; i++) {
    const mv = verboseMoves[i];
    const side = mv.color;
    const playedUci = mv.from + mv.to + (mv.promotion || '');

    const beforeForMover = side === 'w' ? whiteWinPct[i] : 100 - whiteWinPct[i];
    const afterForMover = side === 'w' ? whiteWinPct[i + 1] : 100 - whiteWinPct[i + 1];
    const winDrop = winDrops[i];

    const matBefore = side === 'w' ? positions[i].material.diff : -positions[i].material.diff;
    const matAfterOpp = i + 2 < P
      ? (side === 'w' ? positions[i + 2].material.diff : -positions[i + 2].material.diff)
      : matBefore;
    const isMaterialSacrifice = (matBefore - matAfterOpp) >= 2 && mv.piece !== 'p';
    const oppBlunderedNext = (i + 1 < N) && winDrops[i + 1] >= 12.0;

    const strongPolicy = strongPolicies[i];
    const isBest = strongPolicy.bestMove?.uci === playedUci;
    const playedProbStrong = strongPolicy.moveProbMap.get(playedUci) || 0;
    const playedProbHuman = playedProbStrong;

    const plyNum = i + 1;
    const isBook = plyNum <= bookInfo.bookPlies;
    const cls = classifyChessComStyle({
      isBook,
      winDrop,
      beforeForMover,
      afterForMover,
      isBest,
      bestProb: strongPolicy.bestProb,
      secondProb: strongPolicy.secondProb,
      playedProbHuman,
      isMaterialSacrifice,
      oppBlunderedNext,
    });

    const nonPawn = positions[i].material.nonPawn ?? 62;
    const phase = plyNum <= 16 && nonPawn >= 42 ? 'opening' : (nonPawn <= 26 ? 'endgame' : 'middlegame');
    counts[side][cls.key]++;
    counts[side].n++;
    phaseBuckets[phase][side].n++;
    if (!isBook) {
      counts[side].totalLoss += winDrop;
      phaseBuckets[phase][side].totalLoss += winDrop;
    } else {
      phaseBuckets[phase][side].book = (phaseBuckets[phase][side].book || 0) + 1;
    }

    if (winDrop >= 10 && (!turningPoint || winDrop > turningPoint.winDrop)) {
      turningPoint = {
        ply: plyNum,
        moveNumber: Math.floor(i / 2) + 1,
        side,
        san: mv.san,
        bestMoveSan: strongPolicy.bestMove?.san || '',
        winDrop: Math.round(winDrop * 10) / 10,
      };
    }

    moves.push({
      ply: plyNum,
      moveNumber: Math.floor(i / 2) + 1,
      side,
      san: mv.san,
      uci: playedUci,
      from: mv.from,
      to: mv.to,
      piece: mv.piece,
      fenBefore: positions[i].fen,
      fenAfter: positions[i + 1].fen,
      whiteWinBefore: whiteWinPct[i],
      whiteWinAfter: whiteWinPct[i + 1],
      evalText: formatEval(whiteWinPct[i + 1], positions[i + 1].isCheckmate, positions[i + 1].turn),
      winDrop,
      classification: cls,
      bestMoveUci: strongPolicy.bestMove?.uci || '',
      bestMoveSan: strongPolicy.bestMove?.san || '',
      bestMoveProb: strongPolicy.bestProb || 0,
      playedHumanProb: playedProbHuman,
    });
  }

  const calcAcc = (c) => computeAccuracy(c.totalLoss, Math.max(0, c.n - (c.book || 0)));
  const calcPhaseAcc = (b) => (b.n >= 2 ? Math.round(computeAccuracy(b.totalLoss, Math.max(0, b.n - (b.book || 0))) * 10) / 10 : null);

  return {
    meta,
    positions,
    whiteWinPct,
    moves,
    summary: {
      whiteAccuracy: calcAcc(counts.w),
      blackAccuracy: calcAcc(counts.b),
      white: counts.w,
      black: counts.b,
      phases: {
        opening: { w: calcPhaseAcc(phaseBuckets.opening.w), b: calcPhaseAcc(phaseBuckets.opening.b) },
        middlegame: { w: calcPhaseAcc(phaseBuckets.middlegame.w), b: calcPhaseAcc(phaseBuckets.middlegame.b) },
        endgame: { w: calcPhaseAcc(phaseBuckets.endgame.w), b: calcPhaseAcc(phaseBuckets.endgame.b) },
      },
      turningPoint,
    },
  };
}

/**
 * Ultra-fast single-pass per-game insight extractor (~0.35ms/game, zero GPU).
 * Powers inline Insights drawer & instant client-side filtering (50 / 500 / All).
 */
export function extractGameInsights(pgnText, mySide = 'w', outcome = 'draw') {
  if (!pgnText) return null;
  const body = pgnText
    .replace(/^\[[^\]]*\]\s*$/gm, ' ')
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\$\d+/g, ' ')
    .replace(/\d+\.+/g, ' ')
    .replace(/\b(?:1-0|0-1|1\/2-1\/2|\*)\b/g, ' ')
    .trim();
  if (!body) return null;
  const tokens = body.split(/\s+/).filter(Boolean);
  if (!tokens.length) return null;

  const isW = mySide === 'w';
  const replay = new Chess();
  const bookPositions = [{ fen: replay.fen() }];
  let myCastled = null;
  let oppCastled = null;
  let queensOffPly = null;
  let endgameStartPly = null;
  let endgameKind = null;
  let maxMyLead = 0;
  let maxOppLead = 0;
  let lastDiff = 0;
  let structure = 'semi-open';
  let plies = 0;

  for (let i = 0; i < tokens.length; i++) {
    let mv;
    try { mv = replay.move(tokens[i]); } catch { break; }
    if (!mv) break;
    plies++;
    if (plies <= 20) bookPositions.push({ fen: replay.fen() });
    if (mv.san === 'O-O' || mv.san === 'O-O-O') {
      if (mv.color === mySide && !myCastled) myCastled = mv.san;
      if (mv.color !== mySide && !oppCastled) oppCastled = mv.san;
    }

    // Record persistent material lead only when the previous move was NOT mid-exchange (i.e., current move is quiet)
    if (!mv.captured && plies >= 6) {
      if (lastDiff > maxMyLead) maxMyLead = lastDiff;
      if (-lastDiff > maxOppLead) maxOppLead = -lastDiff;
    }

    const sampleStruct = plies === 24;
    if (mv.captured || mv.promotion || sampleStruct || i === tokens.length - 1) {
      const b = replay.board();
      let wMat = 0, bMat = 0, nonPawn = 0, qCnt = 0, rCnt = 0, mCnt = 0;
      let fpW, fpB, pGrid;
      if (sampleStruct) {
        fpW = new Uint8Array(8);
        fpB = new Uint8Array(8);
        pGrid = new Map();
      }
      for (let r = 0; r < 8; r++) {
        for (let f = 0; f < 8; f++) {
          const sq = b[r][f];
          if (!sq || sq.type === 'k') continue;
          const v = PIECE_VAL[sq.type];
          if (sq.color === 'w') wMat += v; else bMat += v;
          if (sq.type !== 'p') nonPawn += v;
          if (sq.type === 'q') qCnt++;
          else if (sq.type === 'r') rCnt++;
          else if (sq.type === 'b' || sq.type === 'n') mCnt++;
          if (sampleStruct && sq.type === 'p') {
            if (sq.color === 'w') fpW[f]++; else fpB[f]++;
            pGrid.set(`${f},${7 - r}`, sq.color);
          }
        }
      }
      lastDiff = isW ? (wMat - bMat) : (bMat - wMat);
      if (queensOffPly === null && qCnt === 0) queensOffPly = plies;
      if (endgameStartPly === null && nonPawn <= 26) {
        endgameStartPly = plies;
        if (nonPawn === 0) endgameKind = 'pawn';
        else if (qCnt > 0) endgameKind = 'queen';
        else if (rCnt > 0 && mCnt === 0) endgameKind = 'rook';
        else if (rCnt === 0 && mCnt > 0) endgameKind = 'minor';
        else endgameKind = 'rook';
      }

      if (sampleStruct) {
        let locked = 0;
        for (const f of [2, 3, 4, 5]) {
          for (let rank = 1; rank <= 5; rank++) {
            if (pGrid.get(`${f},${rank}`) === 'w' && pGrid.get(`${f},${rank + 1}`) === 'b') {
              locked += (f === 3 || f === 4) ? 1 : 0.5;
            }
          }
        }
        let openC = 0;
        if (fpW[3] === 0 && fpB[3] === 0) openC++;
        if (fpW[4] === 0 && fpB[4] === 0) openC++;
        if (locked >= 1.5 || (openC === 0 && locked >= 1)) structure = 'closed';
        else if (openC >= 1.5 && locked < 0.6) structure = 'open';
      }
    }
  }

  if (!plies) return null;
  const book = _lookupOpeningBook ? _lookupOpeningBook(bookPositions) : { bookPlies: 0, opening: null };
  const fullMoves = Math.ceil(plies / 2);
  const endgamePlies = endgameStartPly ? (plies - endgameStartPly) : 0;
  const decidedIn = fullMoves < 20 ? 'early' : (endgamePlies >= 12 || fullMoves >= 44) ? 'endgame' : 'mid';
  if (endgamePlies < 8) endgameKind = null;

  // Clocks -> Zeitnot (<30s) & Opening clock pace (% of base clock spent by move 10) for >=2min base time controls
  let zeitnot = false;
  let earlyClockPct = null;
  const tcMatch = pgnText.match(/\[TimeControl "(\d+)/);
  const baseSec = tcMatch ? Number(tcMatch[1]) : null;
  if (baseSec && baseSec >= 120) {
    const re = /\[%clk\s+([0-9:.]+)\]/g;
    let m;
    let idx = 0;
    while ((m = re.exec(pgnText)) !== null) {
      const side = idx % 2 === 0 ? 'w' : 'b';
      if (side === mySide) {
        const sec = parseClkSeconds(m[1]);
        if (sec !== null) {
          if (sec < 30) zeitnot = true;
          if (Math.floor(idx / 2) === 9 && earlyClockPct === null && sec <= baseSec) {
            earlyClockPct = Math.round(((baseSec - sec) / baseSec) * 100);
          }
        }
      }
      idx++;
    }
  }

  const openingName = book.opening?.name || '';
  const openingFamily = openingName ? openingName.split(':')[0].trim() : 'Other';

  return {
    eco: book.opening?.eco || '',
    openingName,
    openingFamily,
    bookPlies: book.bookPlies,
    fullMoves,
    decidedIn,
    structure,
    endgameKind,
    earlyClockPct,
    zeitnot,
    oppCastle: Boolean(myCastled && oppCastled && myCastled !== oppCastled),
    castledQSide: myCastled === 'O-O-O',
    uncastled: !myCastled && fullMoves >= 16,
    earlyQueenTrade: queensOffPly !== null && queensOffPly <= 24,
    collapse: outcome === 'loss' && maxMyLead >= 5,
    comeback: outcome === 'win' && maxOppLead >= 5,
    maxMyLead,
    maxOppLead,
  };
}
