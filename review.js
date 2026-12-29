import { Chess } from 'https://cdn.jsdelivr.net/npm/chess.js@1.1.0/+esm';
import {
  CLASSIFICATIONS, CLASSIFICATION_ORDER, analyzeGame, analyzeFen, isValidFen,
  getGameCacheKey, getCachedAnalysis, saveCachedAnalysis, markAnalysisOpened,
} from '/analyzer.js';
import {
  playChessSound, soundForSan, updateEvalBar, computeCapturedFromFen,
  renderCapturedHtml, applyPlayerBars, renderBoard,
} from '/board.js';
import { extractPuzzlesFromAnalysis } from '/puzzles.js';
import { compactOpeningName, lichessOpeningUrl } from '/insights.js';
import { refineAnalysisWithStockfish } from '/stockfish.js';

const KEY_MOVE_CLASSES = new Set(['brilliant', 'great', 'tricky', 'inaccuracy', 'mistake', 'miss', 'blunder']);
const BAD_MOVE_CLASSES = new Set(['inaccuracy', 'mistake', 'miss', 'blunder']);
const BADGE_CLASSES = new Set(['brilliant', 'great', 'tricky', 'book', 'inaccuracy', 'mistake', 'miss', 'blunder']);
const COLOR_CLASSES = new Set(['brilliant', 'tricky', 'mistake', 'miss', 'blunder']);
const COMPASS_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="#7dd3fc" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76" fill="#7dd3fc" stroke="none"/></svg>`;

function toneForCls(key) {
  if (key === 'blunder' || key === 'miss') return 'tone-red';
  if (key === 'mistake') return 'tone-orange';
  if (key === 'inaccuracy') return 'tone-warn';
  if (key === 'brilliant' || key === 'great' || key === 'best' || key === 'excellent') return 'tone-green';
  if (key === 'tricky') return 'tone-blue';
  return 'tone-neutral';
}

export function initReview(ctx) {
  const { $, state, escapeHtml, showToast, ensureSession, syncViews, syncUrl, cancelBgAccuracyQueue, getInsights, getPuzzles } = ctx;

  let keyStepTimer = null;
  let keyStepTarget = null;
  let sfPassToken = 0;
  let breakdownExpanded = false;

  function stopKeyStepAnim() {
    if (keyStepTimer) { clearTimeout(keyStepTimer); keyStepTimer = null; }
    keyStepTarget = null;
  }

  function stopAutoPlay() {
    stopKeyStepAnim();
    if (state.autoPlayTimer) { clearInterval(state.autoPlayTimer); state.autoPlayTimer = null; }
  }

  function renderAnalysisPlayerBars() {
    if (!state.analysis) return;
    const { meta, positions } = state.analysis;
    const inBranch = state.analyseSub === 'step' && state.branchMoves.length > 0 && state.branchEval;
    const pos = positions[state.ply] || positions[0];
    const fen = inBranch ? state.branchEval.fen : pos.fen;
    const cap = computeCapturedFromFen(fen);
    const turn = inBranch ? state.branchEval.turn : pos.turn;
    const clks = pos.clocks || null;
    const focusLow = (state.focusUsername || '').toLowerCase();
    const wAv = state.gameAvatars?.white || (focusLow && meta.white.toLowerCase() === focusLow ? state.playerAvatar : null);
    const bAv = state.gameAvatars?.black || (focusLow && meta.black.toLowerCase() === focusLow ? state.playerAvatar : null);

    applyPlayerBars($, state, {
      name: meta.white, elo: meta.whiteElo ? `(${meta.whiteElo})` : '',
      capHtml: renderCapturedHtml(cap.byWhite, cap.diff > 0 ? cap.diff : 0, 'b'),
      result: meta.result === '1-0' ? '1' : meta.result === '0-1' ? '0' : meta.result === '1/2-1/2' ? '½' : '—',
      won: meta.result === '1-0', clkSec: clks ? clks.w : null, clockActive: turn === 'w' && !inBranch,
      avatar: wAv, initial: meta.white[0]?.toUpperCase() || 'W',
    }, {
      name: meta.black, elo: meta.blackElo ? `(${meta.blackElo})` : '',
      capHtml: renderCapturedHtml(cap.byBlack, cap.diff < 0 ? -cap.diff : 0, 'w'),
      result: meta.result === '0-1' ? '1' : meta.result === '1-0' ? '0' : meta.result === '1/2-1/2' ? '½' : '—',
      won: meta.result === '0-1', clkSec: clks ? clks.b : null, clockActive: turn === 'b' && !inBranch,
      avatar: bAv, initial: meta.black[0]?.toUpperCase() || 'B',
    });
  }

  function renderBoardAndBars() {
    if (!state.analysis) return;
    renderAnalysisPlayerBars();
    const ply = state.ply;
    const move = ply > 0 ? state.analysis.moves[ply - 1] : null;
    const inBranch = state.analyseSub === 'step' && state.branchMoves.length > 0 && state.branchEval;
    const fen = inBranch ? state.branchEval.fen : state.analysis.positions[ply].fen;
    const winPct = inBranch ? state.branchEval.whiteWinPct : state.analysis.whiteWinPct[ply];
    const evalStr = inBranch ? state.branchEval.evalText : (move ? move.evalText : '0.00');
    updateEvalBar($, state, winPct, evalStr);

    let arrow = null;
    if (state.analyseSub === 'step') {
      if (inBranch && state.branchEval?.bestMove) {
        arrow = { from: state.branchEval.bestMove.from, to: state.branchEval.bestMove.to };
      } else if (!inBranch && move && state.autoArrow && BAD_MOVE_CLASSES.has(move.classification.key) && move.bestMoveUci && move.bestMoveUci !== move.uci) {
        arrow = { from: move.bestMoveUci.slice(0, 2), to: move.bestMoveUci.slice(2, 4) };
      }
    }

    renderBoard($, state, {
      fen,
      selectedSq: state.analyseSub === 'step' ? state.stepSelectedSq : null,
      tintSquares: !inBranch && move ? [move.from, move.to] : null,
      tintColor: move?.classification.squareTint || 'rgba(247, 212, 64, 0.42)',
      badge: !inBranch && move && state.analyseSub === 'step'
        ? { sq: move.to, bg: move.classification.bg, iconSvg: move.classification.iconSvg } : null,
      arrow,
      interactive: state.analyseSub === 'step',
      onSquareClick: handleStepExploreSquareClick,
    });
  }

  function handleStepExploreSquareClick(sq) {
    if (!state.analysis) return;
    const inBranch = state.branchMoves.length > 0 && state.branchEval;
    const baseFen = inBranch ? state.branchEval.fen : state.analysis.positions[state.ply].fen;
    const chess = new Chess(baseFen);
    if (!state.stepSelectedSq) {
      const p = chess.get(sq);
      if (p && p.color === chess.turn()) { state.stepSelectedSq = sq; renderBoardAndBars(); }
      return;
    }
    if (state.stepSelectedSq === sq) { state.stepSelectedSq = null; renderBoardAndBars(); return; }
    try {
      const mv = chess.move({ from: state.stepSelectedSq, to: sq, promotion: 'q' });
      state.stepSelectedSq = null;
      stepInlineBranch(baseFen, chess.fen(), mv.san);
    } catch {
      const p = chess.get(sq);
      state.stepSelectedSq = p && p.color === chess.turn() ? sq : null;
      renderBoardAndBars();
    }
  }

  // --- Standalone FEN Explorer ---
  function renderFenBoard() {
    const fe = state.fenEval;
    if (!fe) return;
    if (state.fenReturnTo === 'step' && state.analysis) {
      renderAnalysisPlayerBars();
    } else {
      applyPlayerBars($, state, { name: 'White', initial: 'W' }, { name: 'Black', initial: 'B' });
    }
    $('fenBackBtn').textContent = state.fenReturnTo === 'step' ? '← Back to game' : '← Back';
    $('fenLineBox').textContent = state.fenMoves.join(' ');
    $('fenLineBox').classList.toggle('hidden', !state.fenMoves.length);
    updateEvalBar($, state, fe.whiteWinPct, fe.evalText);

    const evalCls = `eval-pill ${fe.whiteWinPct < 45 ? 'dark' : ''}`;
    const turnText = fe.isCheckmate ? 'Checkmate' : fe.isDraw ? 'Draw' : (fe.turn === 'w' ? 'White to move' : 'Black to move');
    $('fenEvalPill').textContent = fe.evalText; $('fenEvalPill').className = evalCls;
    $('fenTurnLabel').textContent = turnText;
    $('fenUndoBtn').disabled = state.fenHistory.length <= 1;

    if ($('mReviewCard')) $('mReviewCard').className = 'coach-card tone-blue';
    $('mStripBadge').style.background = 'rgba(125,211,252,0.18)';
    $('mStripBadge').innerHTML = COMPASS_SVG;
    $('mStripSan').textContent = turnText;
    $('mStripBest').innerHTML = fe.bestMove ? `Best: <b>${fe.bestMove.san}</b>` : 'FEN position';
    $('mStripEvalPill').textContent = fe.evalText; $('mStripEvalPill').className = `eval-pill sm ${fe.whiteWinPct < 45 ? 'dark' : ''}`;

    renderBoard($, state, {
      fen: fe.fen,
      selectedSq: state.fenSelectedSq,
      arrow: fe.bestMove ? { from: fe.bestMove.from, to: fe.bestMove.to } : null,
      showCheck: true,
      interactive: true,
      onSquareClick: handleFenSquareClick,
    });

    $('fenCandList').innerHTML = fe.topMoves.length
      ? fe.topMoves.map((m, i) => `
          <div class="cand-row" data-uci="${m.uci}">
            <span style="color:var(--text-muted)">#${i + 1}</span><span>${m.san}</span>
            <div class="cand-bar-bg"><div class="cand-bar-fill" style="width:${Math.max(4, Math.round(m.prob * 100))}%"></div></div>
            <span class="cand-pct">${(m.prob * 100).toFixed(0)}%</span>
          </div>`).join('')
      : `<div class="t-muted">No legal moves.</div>`;
    $('fenCandList').querySelectorAll('.cand-row').forEach((row) => row.addEventListener('click', () => {
      const u = row.dataset.uci, c = new Chess(fe.fen);
      const mv = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] || undefined });
      if (mv) stepFenExplorer(c.fen(), mv.san);
    }));
  }

  function handleFenSquareClick(sq) {
    const fe = state.fenEval;
    if (!fe) return;
    const chess = new Chess(fe.fen);
    if (!state.fenSelectedSq) {
      const p = chess.get(sq);
      if (p && p.color === chess.turn()) { state.fenSelectedSq = sq; renderFenBoard(); }
      return;
    }
    if (state.fenSelectedSq === sq) { state.fenSelectedSq = null; renderFenBoard(); return; }
    try {
      const mv = chess.move({ from: state.fenSelectedSq, to: sq, promotion: 'q' });
      state.fenSelectedSq = null; stepFenExplorer(chess.fen(), mv.san);
    } catch {
      const p = chess.get(sq);
      state.fenSelectedSq = p && p.color === chess.turn() ? sq : null;
      renderFenBoard();
    }
  }

  async function stepFenExplorer(nextFen, san) {
    state.fenHistory.push(nextFen); state.fenMoves.push(san); state.fenSelectedSq = null;
    playChessSound(state, soundForSan(san));
    state.fenEval = await analyzeFen(await ensureSession(), nextFen);
    renderFenBoard(); syncUrl();
  }

  async function openFenAnalysis(fenText, { returnTo = 'picker', initialHistory = null, initialMoves = null } = {}) {
    state.mode = 'analyse'; state.fenReturnTo = returnTo;
    state.fenHistory = initialHistory ? [...initialHistory] : [fenText.trim()];
    state.fenMoves = initialMoves ? [...initialMoves] : [];
    state.fenSelectedSq = null;
    if (!state.session) { state.analyseSub = 'loading'; syncViews(); }
    state.fenEval = await analyzeFen(await ensureSession(), fenText);
    state.analyseSub = 'fen'; syncViews();
  }

  async function undoFenExplorer() {
    if (state.fenHistory.length <= 1) return;
    state.fenHistory.pop(); state.fenMoves.pop(); state.fenSelectedSq = null;
    state.fenEval = await analyzeFen(await ensureSession(), state.fenHistory[state.fenHistory.length - 1]);
    renderFenBoard(); syncUrl();
  }

  // --- Inline Explore inside Step Review ---
  function resetInlineBranch(rerender = false) {
    state.branchFens = []; state.branchMoves = []; state.branchEval = null; state.stepSelectedSq = null;
    if (rerender && state.analysis) { renderInlineExplore(); renderBoardAndBars(); }
  }

  async function stepInlineBranch(baseFen, nextFen, san) {
    if (!state.branchFens.length) state.branchFens = [baseFen];
    state.branchFens.push(nextFen); state.branchMoves.push(san); state.stepSelectedSq = null;
    playChessSound(state, soundForSan(san));
    state.branchEval = await analyzeFen(await ensureSession(), nextFen);
    renderInlineExplore(); renderBoardAndBars();
  }

  async function undoInlineBranch() {
    if (state.branchMoves.length <= 1) { resetInlineBranch(true); return; }
    state.branchFens.pop(); state.branchMoves.pop(); state.stepSelectedSq = null;
    state.branchEval = await analyzeFen(await ensureSession(), state.branchFens[state.branchFens.length - 1]);
    renderInlineExplore(); renderBoardAndBars();
  }

  function renderInlineExplore() {
    if (!state.analysis) return;
    const inBranch = state.branchMoves.length > 0 && state.branchEval;
    const curPos = state.analysis.positions[state.ply];
    const baseFen = inBranch ? state.branchEval.fen : curPos?.fen;
    const topMoves = (inBranch ? state.branchEval.topMoves : curPos?.topMoves || []).slice(0, 3);
    const isMate = inBranch ? state.branchEval.isCheckmate : curPos?.isCheckmate;
    const isDraw = inBranch ? state.branchEval.isDraw : curPos?.isDraw;
    const turn = inBranch ? state.branchEval.turn : curPos?.turn;

    const curMove = state.ply > 0 ? state.analysis.moves[state.ply - 1] : null;
    const showSfPv = !inBranch && curMove && BAD_MOVE_CLASSES.has(curMove.classification?.key) && curMove.pvSan?.length > 1;
    $('inlineExploreTitle').classList.toggle('hidden', inBranch);
    $('inlineBranchLine').classList.toggle('hidden', !(inBranch || showSfPv));
    $('inlineBranchActions').classList.toggle('hidden', !inBranch);
    if ($('mStepTickerRow')) $('mStepTickerRow').classList.toggle('hidden', inBranch);
    if ($('mStepBranchRow')) $('mStepBranchRow').classList.toggle('hidden', !inBranch);
    if ($('stepNavRow')) $('stepNavRow').classList.toggle('hidden', inBranch);
    if ($('stepBranchFooter')) $('stepBranchFooter').classList.toggle('hidden', !inBranch);
    if (inBranch) {
      const lineStr = state.branchMoves.join(' ');
      $('inlineBranchLine').textContent = lineStr;
      $('inlineBranchLine').title = '';
      if ($('mBranchLinePill')) $('mBranchLinePill').textContent = `Line: ${lineStr}`;
      if ($('mReviewCard')) $('mReviewCard').className = 'coach-card tone-blue';
      $('mStripBadge').style.background = 'rgba(125,211,252,0.18)';
      $('mStripBadge').innerHTML = COMPASS_SVG;
      $('mStripSan').textContent = isMate ? 'Checkmate' : isDraw ? 'Draw' : `Exploring · ${turn === 'w' ? 'White' : 'Black'} to move`;
      $('mStripBest').innerHTML = state.branchEval.bestMove ? `Best: <b>${state.branchEval.bestMove.san}</b>` : '';
      $('mStripEvalPill').textContent = state.branchEval.evalText;
      $('mStripEvalPill').className = `eval-pill sm ${state.branchEval.whiteWinPct < 45 ? 'dark' : ''}`;
    } else if (showSfPv) {
      $('inlineExploreTitle').textContent = 'SF19 best';
      $('inlineBranchLine').textContent = curMove.pvSan.slice(0, 5).join(' ');
      $('inlineBranchLine').title = `Stockfish 19 line: ${curMove.pvSan.join(' ')}`;
    } else {
      const sfTag = state.analysis.sfRefined ? ' · SF19' : '';
      $('inlineExploreTitle').textContent = isMate ? 'Checkmate' : isDraw ? 'Draw' : `Next${sfTag} · ${turn === 'w' ? 'White' : 'Black'} to move`;
    }

    if (!topMoves.length) {
      $('inlineTopMoves').innerHTML = `<div class="top3-empty">${isMate ? 'Checkmate' : isDraw ? 'Draw' : 'No legal moves'}</div>`;
      return;
    }
    $('inlineTopMoves').innerHTML = topMoves.map((m, idx) => {
      const rightTxt = m.evalText || `${Math.round((m.prob || 0) * 100)}%`;
      const barW = m.moverWinPct !== undefined ? Math.max(8, Math.min(100, Math.round(m.moverWinPct))) : Math.max(6, Math.round((m.prob || 0) * 100));
      return `<button class="top3-chip" data-uci="${m.uci}"><span>${m.san}</span><span class="top3-chip-pct">${rightTxt}</span><span class="top3-chip-bar" style="width:${barW}%;${idx ? 'opacity:0.45' : ''}"></span></button>`;
    }).join('');
    $('inlineTopMoves').querySelectorAll('.top3-chip').forEach((btn) => btn.addEventListener('click', () => {
      if (!baseFen) return;
      const u = btn.dataset.uci, c = new Chess(baseFen);
      const mv = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] || undefined });
      if (mv) stepInlineBranch(baseFen, c.fen(), mv.san);
    }));
  }

  // --- Scrubbable Eval Chart (static SVG body + direct cursor move; drag far left -> Summary!) ---
  let lastChartAnalysis = null;
  let lastChartSfState = false;
  let chartCursorEl = null;

  function renderCharts() {
    if (!state.analysis) return;
    const vals = state.analysis.whiteWinPct, n = vals.length, w = 360, h = 62;
    const xOf = (i) => (n <= 1 ? 0 : (i / (n - 1)) * w);
    const cx = xOf(state.ply).toFixed(1);
    const sfFlag = Boolean(state.analysis.sfRefined);

    if (lastChartAnalysis === state.analysis && lastChartSfState === sfFlag && chartCursorEl && chartCursorEl.isConnected) {
      chartCursorEl.setAttribute('x1', cx);
      chartCursorEl.setAttribute('x2', cx);
      return;
    }

    lastChartAnalysis = state.analysis;
    lastChartSfState = sfFlag;
    const yOf = (p) => h - (p / 100) * h;
    let pts = '', dots = '';
    for (let i = 0; i < n; i++) pts += `${xOf(i).toFixed(1)},${yOf(vals[i]).toFixed(1)} `;
    for (const m of state.analysis.moves) {
      if (['brilliant', 'great', 'tricky', 'mistake', 'miss', 'blunder'].includes(m.classification.key)) {
        dots += `<circle cx="${xOf(m.ply).toFixed(1)}" cy="${yOf(m.whiteWinAfter).toFixed(1)}" r="3.1" fill="${m.classification.bg}" stroke="#201e1b" stroke-width="1"/>`;
      }
    }
    $('evalChart').innerHTML = `<rect width="${w}" height="${h}" fill="#45423e"/><polygon points="0,${h} ${pts} ${w},${h}" fill="#f5f5f5"/><line x1="0" y1="${h / 2}" x2="${w}" y2="${h / 2}" stroke="rgba(128,128,128,0.35)" stroke-dasharray="3 3"/>${dots}<line id="evalChartCursor" x1="${cx}" y1="0" x2="${cx}" y2="${h}" stroke="#ffa459" stroke-width="2.4"/>`;
    chartCursorEl = $('evalChartCursor');
  }

  (() => {
    const wrapEl = $('chartWrap');
    let dragging = false, lastPly = -1, rafId = 0, pendingX = 0, dragRect = null;
    const apply = (x) => {
      if (!state.analysis) return;
      const r = dragRect || wrapEl.getBoundingClientRect();
      if (r.width <= 0) return;
      const frac = Math.max(0, Math.min(1, (x - r.left) / r.width));
      const p = frac <= 0.025 ? 0 : Math.round(frac * state.analysis.moves.length);
      if (p === lastPly) return;
      lastPly = p;
      if (p === 0) {
        if (state.analyseSub !== 'summary' || state.ply !== 0) { state.ply = 0; state.analyseSub = 'summary'; syncViews(); }
        return;
      }
      if (state.analyseSub !== 'step') { state.mode = 'analyse'; state.analyseSub = 'step'; syncViews(); }
      selectPly(p, { silent: true, scrubbing: dragging });
    };
    wrapEl.addEventListener('pointerdown', (e) => {
      if (!state.analysis) return;
      e.preventDefault(); stopAutoPlay(); dragging = true; lastPly = -1;
      dragRect = wrapEl.getBoundingClientRect();
      try { wrapEl.setPointerCapture(e.pointerId); } catch (_) {}
      apply(e.clientX);
    });
    wrapEl.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      pendingX = e.clientX;
      if (!rafId) rafId = requestAnimationFrame(() => { rafId = 0; if (dragging) apply(pendingX); });
    });
    const end = (e) => {
      if (!dragging) return;
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      dragging = false;
      apply(e.clientX); dragRect = null;
      if (state.analyseSub === 'step' && state.ply > 0) selectPly(state.ply, { silent: true, scrubbing: false });
      try { wrapEl.releasePointerCapture(e.pointerId); } catch (_) {}
    };
    wrapEl.addEventListener('pointerup', end);
    wrapEl.addEventListener('pointercancel', end);
  })();

  function renderBreakdownList() {
    if (!state.analysis) return;
    const { summary } = state.analysis;
    const SUMMARY_KEYS = ['brilliant', 'great', 'best', 'mistake', 'miss', 'blunder'];
    const keys = breakdownExpanded ? CLASSIFICATION_ORDER : SUMMARY_KEYS;
    const btn = $('breakdownToggleBtn');
    if (btn) {
      btn.classList.toggle('open', breakdownExpanded);
      btn.setAttribute('aria-expanded', String(breakdownExpanded));
    }
    if ($('breakdownSub')) $('breakdownSub').textContent = breakdownExpanded ? 'All 11' : `${keys.length}/${CLASSIFICATION_ORDER.length}`;
    $('breakdownList').innerHTML = keys.map((k) => {
      const c = CLASSIFICATIONS[k], w = summary.white[k], b = summary.black[k];
      return `<div class="bd-row" data-cls="${k}"><span class="bd-name">${c.label}</span><span class="bd-num ${w ? '' : 'zero'}" style="color:${c.color}">${w}</span><span class="bd-icon"><span class="cls-dot" style="background:${c.bg}">${c.iconSvg}</span></span><span class="bd-num ${b ? '' : 'zero'}" style="color:${c.color}">${b}</span></div>`;
    }).join('');
    $('breakdownList').querySelectorAll('.bd-row').forEach((row) => row.addEventListener('click', () => {
      const found = state.analysis.moves.find((m) => m.classification.key === row.dataset.cls);
      if (found) { state.analyseSub = 'step'; syncViews(); selectPly(found.ply); }
    }));
  }

  // --- Summary & Move List & Smooth Key-Step Navigation ---
  function renderSummary() {
    const { meta, summary } = state.analysis;
    $('sumWhiteName').textContent = meta.white;
    $('sumBlackName').textContent = meta.black;
    $('sumWhiteAcc').textContent = summary.whiteAccuracy.toFixed(1);
    $('sumBlackAcc').textContent = summary.blackAccuracy.toFixed(1);
    const focusLow = (state.focusUsername || '').toLowerCase();
    $('sumWhiteAvatar').innerHTML = focusLow && meta.white.toLowerCase() === focusLow && state.playerAvatar ? `<img src="${state.playerAvatar}" alt=""/>` : (meta.white[0]?.toUpperCase() || 'W');
    $('sumBlackAvatar').innerHTML = focusLow && meta.black.toLowerCase() === focusLow && state.playerAvatar ? `<img src="${state.playerAvatar}" alt=""/>` : (meta.black[0]?.toUpperCase() || 'B');
    $('sumWhiteAvatar').classList.toggle('win', meta.result === '1-0');
    $('sumBlackAvatar').classList.toggle('win', meta.result === '0-1');

    $('sumOpeningBar').classList.toggle('hidden', !meta.opening);
    if (meta.opening) {
      $('sumOpeningDot').innerHTML = CLASSIFICATIONS.book.iconSvg;
      $('sumOpeningText').textContent = compactOpeningName(meta.opening);
      $('sumOpeningBar').href = lichessOpeningUrl(meta.opening);
      $('sumOpeningBar').title = `${meta.opening} — Open on Lichess`;
    }

    const ph = summary.phases || {};
    const setPh = (id, v) => {
      const el = $(id);
      if (v === null || v === undefined) { el.textContent = '—'; el.className = 'phase-val muted'; }
      else { el.textContent = `${v.toFixed(0)}%`; el.className = `phase-val ${v >= 82 ? 'high' : v < 65 ? 'low' : ''}`; }
    };
    setPh('phaseOpenW', ph.opening?.w); setPh('phaseOpenB', ph.opening?.b);
    setPh('phaseMidW', ph.middlegame?.w); setPh('phaseMidB', ph.middlegame?.b);
    setPh('phaseEndW', ph.endgame?.w); setPh('phaseEndB', ph.endgame?.b);

    const tp = summary.turningPoint;
    $('turningPointBtn').classList.toggle('hidden', !tp);
    if (tp) {
      $('turningPointText').textContent = `${tp.moveNumber}${tp.side === 'w' ? '.' : '...'} ${tp.san} (−${tp.winDrop.toFixed(0)}%)`;
      $('turningPointBtn').onclick = () => { state.analyseSub = 'step'; syncViews(); selectPly(tp.ply); };
    }

    const focusSide = focusLow && meta.white.toLowerCase() === focusLow ? 'w'
      : (focusLow && meta.black.toLowerCase() === focusLow ? 'b' : null);
    const pzItems = extractPuzzlesFromAnalysis(state.analysis, { side: focusSide, maxPerGame: 8 });
    $('summaryPuzzlesBtn').classList.toggle('hidden', !pzItems.length);
    if (pzItems.length) {
      $('summaryPuzzlesText').textContent = `◎ ${pzItems.length} Puzzle${pzItems.length > 1 ? 's' : ''}`;
      $('summaryPuzzlesBtn').onclick = () => getPuzzles().startFromCurrentAnalysis();
    }

    renderBreakdownList();
  }

  function renderMoveList() {
    const moves = state.analysis.moves;
    const resTag = state.analysis.meta?.result && state.analysis.meta.result !== '*' ? state.analysis.meta.result : '';
    let html = '', tkHtml = '';
    for (let i = 0; i < moves.length; i += 2) {
      const wm = moves[i], bm = moves[i + 1];
      const cell = (m) => {
        if (!m) return '<div></div>';
        const b = BADGE_CLASSES.has(m.classification.key) ? `<span class="cls-dot sm" style="background:${m.classification.bg}">${m.classification.iconSvg}</span>` : '';
        const col = COLOR_CLASSES.has(m.classification.key) ? `style="color:${m.classification.color}"` : '';
        return `<div class="mv-cell" data-ply="${m.ply}" ${col}>${b}<span>${m.san}</span></div>`;
      };
      html += `<div class="mv-pair"><div class="mv-num">${wm.moveNumber}.</div>${cell(wm)}${cell(bm)}</div>`;
      tkHtml += `<span class="m-tk-num">${wm.moveNumber}.</span>`;
      for (const m of [wm, bm]) {
        if (!m) continue;
        const b = BADGE_CLASSES.has(m.classification.key) ? `<span class="cls-dot sm" style="background:${m.classification.bg}">${m.classification.iconSvg}</span>` : '';
        tkHtml += `<span class="m-tk-mv" data-ply="${m.ply}">${m.san}${b}</span>`;
      }
    }
    if (resTag) {
      html += `<div class="mv-result-row">${escapeHtml(resTag)}</div>`;
      tkHtml += `<span class="m-tk-res">${escapeHtml(resTag)}</span>`;
    }
    $('moveList').innerHTML = html;
    $('mTickerScroll').innerHTML = tkHtml;
    moveCellByPly.clear();
    tickerCellByPly.clear();
    activeMoveCell = null;
    activeTickerCell = null;
    $('moveList').querySelectorAll('.mv-cell').forEach((c) => {
      const p = Number(c.dataset.ply);
      moveCellByPly.set(p, c);
      c.addEventListener('click', () => selectPly(p));
    });
    $('mTickerScroll').querySelectorAll('.m-tk-mv').forEach((c) => {
      const p = Number(c.dataset.ply);
      tickerCellByPly.set(p, c);
      c.addEventListener('click', () => selectPly(p));
    });
  }

  const moveCellByPly = new Map();
  const tickerCellByPly = new Map();
  let activeMoveCell = null;
  let activeTickerCell = null;

  function selectPly(ply, { silent = false, scrubbing = false } = {}) {
    if (!state.analysis) return;
    resetInlineBranch(false);
    const total = state.analysis.moves.length, prevPly = state.ply;
    state.ply = Math.max(0, Math.min(total, ply));
    if (state.ply === 0) { stopAutoPlay(); state.analyseSub = 'summary'; syncViews(); return; }

    const isEnd = state.ply >= total, m = state.analysis.moves[state.ply - 1];
    const resTag = state.analysis.meta?.result && state.analysis.meta.result !== '*' ? state.analysis.meta.result : '';
    if (!silent && state.ply !== prevPly) playChessSound(state, soundForSan(m.san));
    const sanLabel = `${m.moveNumber}${m.side === 'w' ? '.' : '...'} ${m.san}`;
    const bestHtml = isEnd && resTag ? `· <b>${escapeHtml(resTag)}</b> (${m.classification.label})`
      : (m.bestMoveSan && m.bestMoveSan !== m.san ? `· Best: <b>${m.bestMoveSan}</b>` : `· ${m.classification.label}`);
    const evalCls = `eval-pill ${m.whiteWinAfter < 45 ? 'dark' : ''}`;

    // Desktop move strip
    $('moveStripBadge').style.background = m.classification.bg; $('moveStripBadge').innerHTML = m.classification.iconSvg;
    $('moveStripSan').textContent = sanLabel; $('moveStripBest').innerHTML = bestHtml;
    $('moveStripEval').textContent = m.evalText; $('moveStripEval').className = evalCls;

    // Mobile Coach Card (HV1)
    if ($('mReviewCard')) $('mReviewCard').className = `coach-card ${toneForCls(m.classification.key)}`;
    $('mStripBadge').style.background = m.classification.bg; $('mStripBadge').innerHTML = m.classification.iconSvg;
    $('mStripSan').textContent = `${sanLabel} · ${m.classification.label}`;
    $('mStripBest').innerHTML = isEnd && resTag
      ? `Game over · <b>${escapeHtml(resTag)}</b>`
      : (m.bestMoveSan && m.bestMoveSan !== m.san ? `Best was <b>${m.bestMoveSan}</b>` : `${m.side === 'w' ? 'White' : 'Black'} played the top line`);
    $('mStripEvalPill').textContent = m.evalText; $('mStripEvalPill').className = `eval-pill sm ${m.whiteWinAfter < 45 ? 'dark' : ''}`;
    $('mTickerNext').disabled = isEnd;
    $('mNextBtn').textContent = isEnd ? (resTag ? `Summary (${resTag})` : 'Summary') : 'Next';
    $('mNextBtn').classList.toggle('green', !isEnd);

    const nextMoveCell = moveCellByPly.get(state.ply) || null;
    if (activeMoveCell !== nextMoveCell) {
      if (activeMoveCell) activeMoveCell.classList.remove('active');
      if (nextMoveCell) nextMoveCell.classList.add('active');
      activeMoveCell = nextMoveCell;
    }
    const nextTkCell = tickerCellByPly.get(state.ply) || null;
    if (activeTickerCell !== nextTkCell) {
      if (activeTickerCell) activeTickerCell.classList.remove('active');
      if (nextTkCell) nextTkCell.classList.add('active');
      activeTickerCell = nextTkCell;
    }

    renderBoardAndBars();
    renderCharts();
    if (!scrubbing) {
      renderInlineExplore();
      if (activeMoveCell && activeMoveCell.offsetParent !== null) activeMoveCell.scrollIntoView({ block: 'nearest' });
      if (activeTickerCell) {
        const tk = $('mTickerScroll');
        tk.scrollLeft = isEnd ? tk.scrollWidth - tk.clientWidth : Math.max(0, activeTickerCell.offsetLeft - (tk.clientWidth - activeTickerCell.offsetWidth) / 2);
      }
      syncUrl();
    }
  }

  function findKeyPly(fromPly, dir) {
    if (!state.analysis) return fromPly;
    const moves = state.analysis.moves, total = moves.length;
    if (dir > 0) {
      if (fromPly >= total) return total;
      const wasBook = fromPly > 0 && moves[fromPly - 1]?.classification?.key === 'book';
      for (let p = fromPly + 1; p <= total; p++) {
        const k = moves[p - 1].classification.key;
        if (KEY_MOVE_CLASSES.has(k) || (wasBook && k !== 'book')) return p;
      }
      return total;
    }
    if (fromPly <= 1) return 0;
    for (let p = fromPly - 1; p >= 1; p--) if (KEY_MOVE_CLASSES.has(moves[p - 1].classification.key)) return p;
    return 1;
  }

  function animateToPly(targetPly) {
    if (!state.analysis) return;
    if (keyStepTimer && keyStepTarget === targetPly) { stopKeyStepAnim(); selectPly(targetPly); return; }
    stopAutoPlay();
    const dist = Math.abs(targetPly - state.ply);
    if (!dist) return;
    if (dist === 1) { selectPly(targetPly); return; }
    const dir = targetPly > state.ply ? 1 : -1;
    const stepMs = dist > 10 ? 120 : dist > 5 ? 150 : 185;
    keyStepTarget = targetPly;
    const tick = () => {
      if (!state.analysis || state.analyseSub !== 'step') { stopKeyStepAnim(); return; }
      selectPly(state.ply + dir);
      if ((dir > 0 && state.ply >= targetPly) || (dir < 0 && state.ply <= targetPly) || state.ply === 0) { stopKeyStepAnim(); return; }
      keyStepTimer = setTimeout(tick, stepMs);
    };
    tick();
  }

  function jumpToNextKey() {
    if (!state.analysis) return;
    if (state.ply >= state.analysis.moves.length) {
      stopKeyStepAnim(); state.ply = 0; state.analyseSub = 'summary'; syncViews();
    } else {
      animateToPly(keyStepTimer && keyStepTarget ? keyStepTarget : findKeyPly(state.ply, 1));
    }
  }

  // Silent Pass 2: Stockfish 19 Lite WASM refinement in background Web Worker (~0.8-1.2s)
  async function scheduleStockfishPass2(analysis, cacheKey) {
    if (!analysis || analysis.sfRefined) return;
    const myToken = ++sfPassToken;
    try {
      const refined = await refineAnalysisWithStockfish(analysis, {
        nodes: 18000,
        shouldAbort: () => sfPassToken !== myToken || state.analysis !== analysis,
      });
      if (!refined || sfPassToken !== myToken || state.analysis !== analysis) return;
      if (cacheKey) {
        saveCachedAnalysis(cacheKey, refined, { opened: true })
          .then(() => getInsights().rerenderVisibleGamesList())
          .catch(() => {});
      }
      renderSummary();
      renderMoveList();
      renderCharts();
      if (state.analyseSub === 'step' && !state.branchMoves.length) {
        selectPly(state.ply, { silent: true });
      } else if (state.analyseSub === 'summary') {
        renderBoardAndBars();
      }
    } catch (_) {}
  }

  // Unified presentation helper (replaces duplicate cached/fresh/openCachedReview branches!)
  async function presentAnalysis(analysis, { focusUser = '', autoFlip = true, jumpPly = null, exploreFen = null, gameRef = null, cacheKey = null, avatars = null } = {}) {
    cancelBgAccuracyQueue();
    sfPassToken++;
    state.mode = 'analyse';
    state.activeGameRef = gameRef || { type: 'pgn' };
    if (avatars !== undefined) state.gameAvatars = avatars;
    const blackName = analysis.meta?.black || '';
    if (autoFlip && state.autoFlip) state.flipped = Boolean(focusUser && blackName.toLowerCase() === focusUser.toLowerCase());
    if (cacheKey) markAnalysisOpened(cacheKey, analysis);
    state.analysis = analysis;
    breakdownExpanded = false;
    renderSummary(); renderMoveList();
    if (exploreFen && isValidFen(exploreFen)) {
      state.ply = jumpPly !== null ? Math.max(0, Math.min(analysis.moves.length, jumpPly)) : 0;
      await openFenAnalysis(exploreFen, { returnTo: 'step' });
    } else if (jumpPly !== null && jumpPly > 0) {
      state.ply = Math.max(0, Math.min(analysis.moves.length, jumpPly));
      state.analyseSub = 'step'; syncViews(); selectPly(state.ply, { silent: true });
    } else {
      state.ply = 0; state.analyseSub = 'summary'; syncViews();
    }
    if (!analysis.sfRefined) scheduleStockfishPass2(analysis, cacheKey);
  }

  async function reviewPgn(pgnText, { focusUser = state.focusUsername, jumpPly = null, autoFlip = true, gameRef = null, exploreFen = null, avatars = null } = {}) {
    cancelBgAccuracyQueue();
    state.mode = 'analyse'; state.analysis = null; state.gameAvatars = avatars;
    state.activeGameRef = gameRef || { type: 'pgn' };
    if (state.activeGameRef.type === 'pgn') { try { sessionStorage.setItem('lichess_me_last_pgn', pgnText); } catch (_) {} }
    const cacheKey = getGameCacheKey(state.activeGameRef, pgnText);
    const cached = await getCachedAnalysis(cacheKey);
    if (cached) {
      await presentAnalysis(cached, { focusUser, autoFlip, jumpPly, exploreFen, gameRef: state.activeGameRef, cacheKey, avatars });
      return;
    }
    state.analyseSub = 'loading'; syncViews();
    try {
      const session = await ensureSession();
      const wElo = Number(pgnText.match(/\[WhiteElo "(\d+)"\]/)?.[1] || 1200);
      const bElo = Number(pgnText.match(/\[BlackElo "(\d+)"\]/)?.[1] || 1200);
      const avgElo = Math.max(600, Math.min(2600, Math.round((wElo + bElo) / 2)));
      const analysis = await analyzeGame(session, pgnText, avgElo);
      if (cacheKey) saveCachedAnalysis(cacheKey, analysis, { opened: true }).then(() => getInsights().rerenderVisibleGamesList()).catch(() => {});
      await presentAnalysis(analysis, { focusUser, autoFlip, jumpPly, exploreFen, gameRef: state.activeGameRef, cacheKey, avatars });
    } catch (err) {
      showToast(err.message, '#fa412d'); state.analyseSub = 'picker'; syncViews();
    }
  }

  // Bind buttons
  $('breakdownToggleBtn')?.addEventListener('click', () => { breakdownExpanded = !breakdownExpanded; renderBreakdownList(); });
  $('fenUndoBtn').addEventListener('click', undoFenExplorer);
  $('fenCopyBtn').addEventListener('click', async () => {
    if (!state.fenEval) return;
    try { await navigator.clipboard.writeText(state.fenEval.fen); showToast('FEN copied'); } catch { showToast(state.fenEval.fen); }
  });
  $('branchUndoBtn').addEventListener('click', undoInlineBranch);
  $('branchResetBtn').addEventListener('click', () => { resetInlineBranch(false); selectPly(state.ply); });
  $('mBranchUndoBtn')?.addEventListener('click', undoInlineBranch);
  $('mBranchResetBtn')?.addEventListener('click', () => { resetInlineBranch(false); selectPly(state.ply); });
  $('mPrevBtn').addEventListener('click', () => animateToPly(keyStepTimer && keyStepTarget !== null ? keyStepTarget : findKeyPly(state.ply, -1)));
  $('mNextBtn').addEventListener('click', jumpToNextKey);
  $('mTickerNext').addEventListener('click', () => { stopKeyStepAnim(); selectPly(state.ply + 1); });
  $('mTickerPrev').addEventListener('click', () => { stopKeyStepAnim(); selectPly(state.ply - 1); });

  return {
    reviewPgn, openCachedReview: presentAnalysis, openFenAnalysis,
    renderBoardAndBars, renderFenBoard, renderCharts,
    selectPly, stopAutoPlay, undoFenExplorer, undoInlineBranch,
  };
}
