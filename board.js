import { Chess } from 'https://cdn.jsdelivr.net/npm/chess.js@1.1.0/+esm';
import { PIECE_SVG } from '/pieces.js';

export const CLOCK_ICON_SVG = `<svg class="clk-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`;

const START_COUNTS = { p: 8, n: 2, b: 2, r: 2, q: 1 };
const CAP_VAL = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const CAP_ORDER = ['p', 'n', 'b', 'r', 'q'];

const SOUND_URLS = {
  move: '/sounds/move.mp3',
  capture: '/sounds/capture.mp3',
  end: '/sounds/end.mp3',
};

let audioCtx = null;
let lastSoundAt = 0;
const decodedBuffers = new Map();
const bufferLoads = new Map();
const htmlAudioFallback = new Map();

function getAudioCtx() {
  if (!audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) audioCtx = new Ctx();
  }
  if (audioCtx?.state === 'suspended') audioCtx.resume().catch(() => {});
  return audioCtx;
}

function loadSoundBuffer(key) {
  if (decodedBuffers.has(key)) return Promise.resolve(decodedBuffers.get(key));
  if (bufferLoads.has(key)) return bufferLoads.get(key);
  const url = SOUND_URLS[key];
  if (!url) return Promise.resolve(null);
  const p = fetch(url)
    .then((r) => (r.ok ? r.arrayBuffer() : null))
    .then((ab) => {
      const ctx = getAudioCtx();
      return ab && ctx ? ctx.decodeAudioData(ab) : null;
    })
    .then((buf) => {
      if (buf) decodedBuffers.set(key, buf);
      return buf;
    })
    .catch(() => null);
  bufferLoads.set(key, p);
  return p;
}

function playHtmlFallback(key, vol = 0.9, rate = 1) {
  const url = SOUND_URLS[key];
  if (!url) return;
  let a = htmlAudioFallback.get(key);
  if (!a) { a = new Audio(url); htmlAudioFallback.set(key, a); }
  try {
    const inst = a.paused ? a : a.cloneNode();
    inst.volume = vol;
    inst.preservesPitch = false;
    inst.playbackRate = rate;
    inst.currentTime = 0;
    inst.play().catch(() => {});
  } catch (_) {}
}

function triggerSample(key, { vol = 0.92, rate = 1, delay = 0 } = {}) {
  const ctx = getAudioCtx();
  const buf = decodedBuffers.get(key);
  if (ctx && buf) {
    const src = ctx.createBufferSource();
    const gain = ctx.createGain();
    src.buffer = buf;
    src.playbackRate.setValueAtTime(rate, ctx.currentTime + delay);
    gain.gain.setValueAtTime(vol, ctx.currentTime + delay);
    src.connect(gain);
    gain.connect(ctx.destination);
    src.start(ctx.currentTime + delay);
    return;
  }
  if (delay > 0) setTimeout(() => playHtmlFallback(key, vol, rate), Math.round(delay * 1000));
  else playHtmlFallback(key, vol, rate);
  loadSoundBuffer(key);
}

export function playChessSound(state, type = 'move') {
  if (!state.soundEnabled) return;
  const nowMs = performance.now();
  if (nowMs - lastSoundAt < 45) return;
  lastSoundAt = nowMs;
  try {
    // Warm up all 3 local Lichess Standard buffers on first user interaction
    if (!bufferLoads.size) Object.keys(SOUND_URLS).forEach((k) => loadSoundBuffer(k));
    if (type === 'capture') {
      triggerSample('capture', { vol: 0.95, rate: 1 });
    } else if (type === 'castle') {
      triggerSample('move', { vol: 0.8, rate: 0.96, delay: 0 });
      triggerSample('move', { vol: 0.96, rate: 1.08, delay: 0.075 });
    } else if (type === 'check') {
      triggerSample('capture', { vol: 0.95, rate: 1.38, delay: 0 });
      triggerSample('move', { vol: 0.72, rate: 1.24, delay: 0.02 });
    } else if (type === 'end') {
      triggerSample('end', { vol: 0.72, rate: 1 });
    } else {
      triggerSample('move', { vol: 0.92, rate: 1 });
    }
  } catch (_) {}
}

export function soundForSan(san = '') {
  if (!san) return 'move';
  if (san.includes('#')) return 'end';
  if (san.includes('+')) return 'check';
  if (san.startsWith('O-O')) return 'castle';
  if (san.includes('x')) return 'capture';
  return 'move';
}

export function parseFen(fen) {
  return (fen || 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1').split(' ')[0].split('/').map((row) => {
    const arr = [];
    for (const ch of row) {
      if (ch >= '1' && ch <= '8') for (let k = 0; k < Number(ch); k++) arr.push(null);
      else arr.push(ch);
    }
    return arr;
  });
}

export function arrowSvg(fromSq, toSq, color, flipped) {
  if (!fromSq || !toSq || fromSq === toSq) return '';
  const center = (sq) => {
    const f = sq.charCodeAt(0) - 97, r = Number(sq[1]) - 1;
    return { x: (flipped ? 7 - f : f) * 100 + 50, y: (flipped ? r : 7 - r) * 100 + 50 };
  };
  const a = center(fromSq), b = center(toSq);
  const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
  if (len < 1) return '';
  const ux = dx / len, uy = dy / len, head = 30, px = -uy * 17, py = ux * 17;
  return `<line x1="${a.x}" y1="${a.y}" x2="${b.x - ux * (head - 4)}" y2="${b.y - uy * (head - 4)}" stroke="${color}" stroke-width="15" stroke-linecap="round" opacity="0.86"/>
    <polygon points="${b.x},${b.y} ${b.x - ux * head + px},${b.y - uy * head + py} ${b.x - ux * head - px},${b.y - uy * head - py}" fill="${color}" opacity="0.92"/>`;
}

export function updateEvalBar($, state, winPct, evalStr) {
  const pct = Math.max(4, Math.min(96, winPct));
  $('evalBar').classList.toggle('flipped', state.flipped);
  $('evalFill').style.height = `${pct.toFixed(1)}%`;
  const evalNum = Number(evalStr);
  const shortEval = Number.isFinite(evalNum) ? Math.abs(evalNum).toFixed(1) : String(evalStr || '').replace(/^[+-]/, '');
  const whiteWin = winPct >= 50;
  const atBottom = (whiteWin && !state.flipped) || (!whiteWin && state.flipped);
  $('evalScoreTop').textContent = atBottom ? '' : shortEval;
  $('evalScoreBottom').textContent = atBottom ? shortEval : '';
  $('mEvalFill').style.width = `${pct.toFixed(1)}%`;
  $('mEvalLeft').textContent = whiteWin ? evalStr : '';
  $('mEvalRight').textContent = whiteWin ? '' : evalStr;
}

export function computeCapturedFromFen(fen) {
  const curW = { p: 0, n: 0, b: 0, r: 0, q: 0 }, curB = { p: 0, n: 0, b: 0, r: 0, q: 0 };
  for (const ch of ((fen || '').split(' ')[0] || '')) {
    const low = ch.toLowerCase();
    if (low in curW) (ch === low ? curB : curW)[low]++;
  }
  const byWhite = [], byBlack = [];
  let wVal = 0, bVal = 0;
  for (const k of CAP_ORDER) {
    wVal += curW[k] * CAP_VAL[k];
    bVal += curB[k] * CAP_VAL[k];
    const missB = Math.max(0, START_COUNTS[k] - curB[k]);
    const missW = Math.max(0, START_COUNTS[k] - curW[k]);
    if (missB > 0) byWhite.push({ type: k, count: missB });
    if (missW > 0) byBlack.push({ type: k, count: missW });
  }
  return { byWhite, byBlack, diff: wVal - bVal };
}

export function renderCapturedHtml(groups, plusDiff, capturedColor) {
  let html = '';
  for (const g of groups) {
    const key = capturedColor === 'w' ? g.type.toUpperCase() : g.type.toLowerCase();
    let svg = PIECE_SVG[key] || '';
    if (capturedColor === 'b') svg = svg.replaceAll('stroke="#161513"', 'stroke="#eceae6"').replaceAll('stroke-width="1.6"', 'stroke-width="2.1"');
    html += `<span class="cap-group">${`<span class="cap-piece">${svg}</span>`.repeat(g.count)}</span>`;
  }
  if (plusDiff > 0) html += `<span class="cap-plus">+${plusDiff}</span>`;
  return html;
}

export function formatClockSec(sec) {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return '—';
  const sTot = Math.max(0, Math.floor(sec));
  const h = Math.floor(sTot / 3600), m = Math.floor((sTot % 3600) / 60), s = sTot % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

export function computeIdealMoveSec({ remSec = null, incSec = 0, moveNumber = 15, phase = '', timeClass = '', isCritical = false, steps = 1 } = {}) {
  let base;
  if (Number.isFinite(remSec) && remSec >= 0) {
    const movesLeft = phase === 'opening' || moveNumber <= 10
      ? 30
      : (phase === 'endgame' || moveNumber > 30 ? 15 : Math.max(16, 40 - moveNumber));
    const phaseMult = (phase === 'opening' || moveNumber <= 10) ? 0.75 : 1.0;
    base = (remSec / movesLeft) * phaseMult + (incSec || 0) * 0.75;
  } else {
    base = timeClass === 'bullet' ? 4 : timeClass === 'blitz' ? 8 : timeClass === 'rapid' ? 18 : 15;
  }
  if (isCritical) {
    const target = base * 1.5 + Math.max(0, steps - 1) * 3;
    const minSec = Number.isFinite(remSec) && remSec < 25 ? 4 : 5;
    return Math.round(Math.max(minSec, Math.min(60, target)));
  }
  return Math.round(Math.max(3, Math.min(45, base)));
}

export function paceLevel(elapsedSec, targetSec) {
  if (!targetSec || targetSec <= 0) return 'good';
  const r = elapsedSec / targetSec;
  if (r <= 0.75) return 'good';
  if (r <= 1.05) return 'warn';
  if (r <= 1.55) return 'slow';
  return 'over';
}

export function applyPlayerBars($, state, white, black, { syncMobile = false } = {}) {
  const top = state.flipped ? white : black;
  const bot = state.flipped ? black : white;
  const setDesktop = (p, s) => {
    $(`${p}Name`).textContent = s.name;
    $(`${p}Elo`).textContent = s.elo || '';
    $(`${p}Material`).innerHTML = s.capHtml || '';
    $(`${p}Avatar`).innerHTML = s.avatar ? `<img src="${s.avatar}" alt=""/>` : (s.initial || s.name[0]?.toUpperCase() || '?');
    if (s.skipResult) return;
    const resEl = $(`${p}Result`);
    resEl._clkKey = '';
    resEl._pzClkKey = '';
    if (s.clkSec !== undefined && s.clkSec !== null) {
      resEl.className = `result-pill clock${s.clockActive ? ' active' : ''}`;
      resEl.innerHTML = `${s.clockActive ? CLOCK_ICON_SVG : ''}<span>${formatClockSec(s.clkSec)}</span>`;
    } else {
      resEl.className = `result-pill${s.won ? ' win' : ''}`;
      resEl.textContent = s.result ?? '—';
    }
  };
  setDesktop('top', top);
  setDesktop('bottom', bot);
  if (syncMobile) {
    $('mTopName').textContent = top.name;
    $('mTopElo').textContent = top.elo || '';
    $('mTopAvatar').textContent = top.initial || top.name[0]?.toUpperCase() || 'B';
    if ($('mTopMaterial')) $('mTopMaterial').innerHTML = top.capHtml || '';
    $('mBotName').textContent = bot.name;
    $('mBotElo').textContent = bot.elo || '';
    $('mBotAvatar').textContent = bot.initial || bot.name[0]?.toUpperCase() || 'W';
    if ($('mBotMaterial')) $('mBotMaterial').innerHTML = bot.capHtml || '';
  }
}

// Single unified 64-square diffed board renderer used by Play, Review, Puzzles, Explore, and FEN!
let activeSquareClickHandler = null;
let boardCells = null;
let prevSqKeys = null;
let prevArrowKey = '';
let cachedCheckFen = '', cachedCheckTurn = 'w', cachedInCheck = false;

function ensureBoardCells($) {
  const gridEl = $('boardGrid');
  if (boardCells && boardCells[0]?.parentNode === gridEl) return boardCells;
  const existing = gridEl.children;
  if (existing.length === 64 && existing[0].classList.contains('sq')) {
    boardCells = Array.from(existing);
  } else {
    const frag = document.createDocumentFragment();
    boardCells = new Array(64);
    for (let i = 0; i < 64; i++) {
      const div = document.createElement('div');
      div.className = 'sq';
      boardCells[i] = div;
      frag.appendChild(div);
    }
    gridEl.textContent = '';
    gridEl.appendChild(frag);
  }
  prevSqKeys = new Array(64).fill('');
  return boardCells;
}

export function bindBoardEvents($, onSwipe) {
  $('boardGrid').addEventListener('click', (e) => {
    if (!activeSquareClickHandler) return;
    const sqEl = e.target.closest?.('.sq');
    if (sqEl?.dataset.sq) activeSquareClickHandler(sqEl.dataset.sq);
  });

  let sx = 0, sy = 0;
  $('boardShell').addEventListener('touchstart', (e) => {
    if (e.touches.length === 1) { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }
  }, { passive: true });
  $('boardShell').addEventListener('touchend', (e) => {
    if (e.changedTouches.length !== 1) return;
    const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
    if (Math.abs(dx) > 46 && Math.abs(dx) > Math.abs(dy) * 1.4) onSwipe(dx < 0 ? 1 : -1);
  }, { passive: true });
}

export function renderBoard($, state, {
  fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  selectedSq = null,
  tintSquares = null,      // Set or array of squares + tintColor
  tintColor = 'rgba(247, 212, 64, 0.42)',
  badge = null,            // { sq, bg, iconSvg }
  arrow = null,            // { from, to, color }
  showCheck = false,
  interactive = false,
  onSquareClick = null,
} = {}) {
  let legalTargets = null, captureTargets = null, inCheck = false, turn = 'w';
  if (selectedSq) {
    try {
      const c = new Chess(fen);
      turn = c.turn();
      inCheck = showCheck && c.inCheck();
      cachedCheckFen = fen; cachedCheckTurn = turn; cachedInCheck = inCheck;
      legalTargets = new Set();
      captureTargets = new Set();
      for (const lm of c.moves({ square: selectedSq, verbose: true })) {
        legalTargets.add(lm.to);
        if (lm.captured) captureTargets.add(lm.to);
      }
    } catch (_) {}
  } else if (showCheck) {
    if (fen === cachedCheckFen) {
      turn = cachedCheckTurn;
      inCheck = cachedInCheck;
    } else {
      try {
        const c = new Chess(fen);
        turn = c.turn();
        inCheck = c.inCheck();
        cachedCheckFen = fen; cachedCheckTurn = turn; cachedInCheck = inCheck;
      } catch (_) {}
    }
  }

  const cells = ensureBoardCells($);
  const tintSet = tintSquares ? (tintSquares instanceof Set ? tintSquares : new Set(tintSquares)) : null;
  const grid = parseFen(fen);
  const files = 'abcdefgh';
  const flipped = Boolean(state.flipped);
  const showCoords = Boolean(state.showCoords);

  for (let vr = 0; vr < 8; vr++) {
    for (let vc = 0; vc < 8; vc++) {
      const idx = vr * 8 + vc;
      const r = flipped ? 7 - vr : vr;
      const f = flipped ? 7 - vc : vc;
      const sq = files[f] + String(8 - r);
      const p = grid[r][f];
      const isLight = (r + f) % 2 === 0;
      const isSel = selectedSq === sq;
      const isKingCheck = inCheck && p && p.toLowerCase() === 'k' && ((turn === 'w' && p === 'K') || (turn === 'b' && p === 'k'));
      const hasTint = Boolean(tintSet?.has(sq));
      const hasBadge = Boolean(badge && badge.sq === sq);
      const legalKind = legalTargets?.has(sq) ? (captureTargets.has(sq) ? 'r' : 'd') : '';
      const rankLbl = showCoords && vc === 0 ? String(8 - r) : '';
      const fileLbl = showCoords && vr === 7 ? files[f] : '';

      const key = `${sq}|${isLight ? 1 : 0}|${p || ''}|${isSel ? 1 : 0}|${isKingCheck ? 1 : 0}|${interactive ? 1 : 0}|${hasTint ? tintColor : ''}|${legalKind}|${hasBadge ? badge.bg : ''}|${rankLbl}|${fileLbl}`;
      if (key === prevSqKeys[idx]) continue;
      prevSqKeys[idx] = key;

      const cell = cells[idx];
      cell.className = `sq ${isLight ? 'light' : 'dark'}${isSel ? ' selected' : ''}${isKingCheck ? ' in-check' : ''}${interactive ? ' interactive' : ''}`;
      cell.dataset.sq = sq;
      const tintHtml = hasTint ? `<div class="tint" style="background:${tintColor}"></div>` : '';
      const badgeHtml = hasBadge ? `<div class="sq-badge" style="background:${badge.bg}">${badge.iconSvg}</div>` : '';
      const legalHtml = legalKind === 'r' ? `<div class="legal-ring"></div>` : legalKind === 'd' ? `<div class="legal-dot"></div>` : '';
      cell.innerHTML = `${tintHtml}${rankLbl ? `<span class="coord-rank">${rankLbl}</span>` : ''}${fileLbl ? `<span class="coord-file">${fileLbl}</span>` : ''}${p ? `<div class="piece">${PIECE_SVG[p]}</div>` : ''}${legalHtml}${badgeHtml}`;
    }
  }

  const arrowKey = arrow ? `${arrow.from}|${arrow.to}|${arrow.color || '#81b64c'}|${flipped ? 1 : 0}` : '';
  if (arrowKey !== prevArrowKey) {
    prevArrowKey = arrowKey;
    $('boardOverlay').innerHTML = arrow ? arrowSvg(arrow.from, arrow.to, arrow.color || '#81b64c', flipped) : '';
  }
  activeSquareClickHandler = interactive ? onSquareClick : null;
}

export function openPromoPicker($, color, onPick) {
  const pieces = color === 'w' ? [['q', 'Q'], ['r', 'R'], ['b', 'B'], ['n', 'N']] : [['q', 'q'], ['r', 'r'], ['b', 'b'], ['n', 'n']];
  $('promoPicker').innerHTML = pieces.map(([promo, key]) => `<button class="promo-btn" data-promo="${promo}">${PIECE_SVG[key]}</button>`).join('');
  $('promoOverlay').classList.add('open');
  $('promoPicker').querySelectorAll('.promo-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      $('promoOverlay').classList.remove('open');
      onPick(btn.dataset.promo);
    });
  });
}
