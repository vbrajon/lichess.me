import { Chess } from 'https://cdn.jsdelivr.net/npm/chess.js@1.1.0/+esm';
import {
  CLASSIFICATIONS, analyzeGame, getGameCacheKey, getCachedAnalysis, saveCachedAnalysis,
} from '/analyzer.js';
import {
  CLOCK_ICON_SVG, playChessSound, soundForSan, updateEvalBar, computeCapturedFromFen,
  renderCapturedHtml, applyPlayerBars, renderBoard, openPromoPicker, formatClockSec,
  computeIdealMoveSec, paceLevel,
} from '/board.js';
import { chesscomRefFromUrl, shortOpeningName } from '/insights.js';
import { verifyPuzzleWithStockfish, evaluatePuzzleTry, evalFenWithStockfish } from '/stockfish.js';

const PHASE_LABEL = { opening: 'Early', middlegame: 'Mid', endgame: 'Late' };
const PZ_COMPASS_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="#7dd3fc" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76" fill="#7dd3fc" stroke="none"/></svg>`;

function speedFromPgnOrHint(pgn = '', hint = '') {
  const s = (hint || '').toLowerCase();
  if (s.includes('bullet') || s.includes('ultra')) return 'bullet';
  if (s.includes('blitz')) return 'blitz';
  if (s.includes('rapid') || s.includes('classical')) return 'rapid';
  const tc = pgn.match(/\[TimeControl "(\d+)(?:\+(\d+))?"\]/);
  if (!tc) return '';
  const est = Number(tc[1]) + 40 * Number(tc[2] || 0);
  return est < 180 ? 'bullet' : est < 480 ? 'blitz' : 'rapid';
}

export function extractPuzzlesFromAnalysis(analysis, {
  side = null, gameRef = null, pgn = '', opp = '', focusUser = '', timeClass = '', maxPerGame = 3,
} = {}) {
  if (!analysis?.moves?.length || !analysis?.positions?.length) return [];
  const out = [];
  const seenFen = new Set();
  const tc = speedFromPgnOrHint(pgn, timeClass);
  const tcMatch = pgn.match(/\[TimeControl "(\d+)(?:\+(\d+))?"\]/);
  const incSec = tcMatch ? Number(tcMatch[2] || 0) : 0;

  for (const m of analysis.moves) {
    if (side && m.side !== side) continue;
    if (!m.bestMoveUci || m.bestMoveUci === m.uci || m.bestMoveUci.length < 4) continue;

    const posBefore = analysis.positions[m.ply - 1];
    const prevMove = m.ply >= 2 ? analysis.moves[m.ply - 2] : null;
    const nonPawn = posBefore?.material?.nonPawn ?? 62;
    const phase = m.ply <= 18 && nonPawn >= 42 ? 'opening' : (nonPawn <= 26 ? 'endgame' : 'middlegame');

    const myWinBefore = m.side === 'w' ? m.whiteWinBefore : 100 - m.whiteWinBefore;
    const myWinAfter = m.side === 'w' ? m.whiteWinAfter : 100 - m.whiteWinAfter;
    if (myWinBefore < 18 || myWinAfter > 88) continue;

    const clsKey = m.classification?.key;
    const prevOppDrop = prevMove ? (prevMove.winDrop || 0) : 0;
    const drop = m.winDrop || 0;

    const isOpeningPunish = phase === 'opening' && m.ply >= 4 && myWinBefore >= 57 && drop >= 8.5;
    const isOppPunish = prevOppDrop >= 9.5 && myWinBefore >= 55 && drop >= 9.5;
    const isMiss = clsKey === 'miss' && drop >= 10;
    const isOpportunity = isOpeningPunish || isOppPunish || isMiss;
    const isBlunder = clsKey === 'blunder' || (clsKey === 'mistake' && drop >= 13);

    if (!isOpportunity && !isBlunder) continue;
    if (!m.fenBefore || seenFen.has(m.fenBefore)) continue;
    seenFen.add(m.fenBefore);

    const accepted = new Set([m.bestMoveUci]);
    for (const tm of (posBefore?.topMoves || [])) {
      if (tm.uci && tm.uci !== m.uci && tm.prob >= 0.28) accepted.add(tm.uci);
    }

    const kind = isOpportunity ? 'opportunity' : 'blunder';
    const oppName = opp || (m.side === 'w' ? analysis.meta?.black : analysis.meta?.white) || 'Opponent';
    const whiteName = analysis.meta?.white || 'White';
    const blackName = analysis.meta?.black || 'Black';
    const openingName = shortOpeningName((analysis.meta?.opening || '').replace(/^[A-E]\d{2}\s*·\s*/, '').split(':')[0].trim());
    const rawDiff = posBefore?.material?.diff ?? 0;
    const myMatDiff = m.side === 'w' ? rawDiff : -rawDiff;
    const myClkSec = posBefore?.clocks ? posBefore.clocks[m.side] : null;
    const oppClkSec = posBefore?.clocks ? posBefore.clocks[m.side === 'w' ? 'b' : 'w'] : null;
    const priority = Math.round(drop) + (kind === 'opportunity' ? 12 : 0) + (phase === 'opening' ? 15 : 0);

    out.push({
      kind,
      phase,
      priority,
      fen: m.fenBefore,
      fenAfterBlunder: m.fenAfter || '',
      side: m.side,
      ply: m.ply,
      moveNumber: m.moveNumber,
      prevFrom: prevMove?.from || null,
      prevTo: prevMove?.to || null,
      prevSan: prevMove?.san || '',
      prevMoveNumber: prevMove?.moveNumber || m.moveNumber,
      playedUci: m.uci,
      playedFrom: m.from,
      playedTo: m.to,
      playedSan: m.san,
      playedDrop: Math.round(drop),
      playedCls: clsKey,
      bestUci: m.bestMoveUci,
      bestSan: m.bestMoveSan || m.bestMoveUci,
      pvSan: m.pvSan || [],
      pvUci: m.pvUci || [],
      sfVerified: false,
      steps: [{ fen: m.fenBefore, bestUci: m.bestMoveUci, bestSan: m.bestMoveSan || m.bestMoveUci, oppReply: null }],
      acceptedUcis: accepted,
      whiteWinBefore: m.whiteWinBefore,
      whiteWinAfter: m.whiteWinAfter,
      evalBefore: posBefore ? `${m.whiteWinBefore >= 50 ? '+' : ''}${((m.whiteWinBefore - 50) / 10).toFixed(1)}` : '0.0',
      evalAfter: m.evalText,
      myMatDiff,
      myClkSec,
      oppClkSec,
      incSec,
      timeClass: tc,
      opening: openingName,
      opp: oppName,
      whiteName,
      blackName,
      whiteElo: analysis.meta?.whiteElo || '',
      blackElo: analysis.meta?.blackElo || '',
      result: analysis.meta?.result || '*',
      gameRef,
      pgn,
      focusUser,
    });
  }

  out.sort((a, b) => b.priority - a.priority);
  return out.slice(0, maxPerGame);
}

function buildPvFrames(startFen, pvUci = [], maxPlies = 5) {
  const frames = [];
  if (!startFen || !pvUci?.length) return frames;
  try {
    const c = new Chess(startFen);
    for (const u of pvUci.slice(0, maxPlies)) {
      if (!u || u.length < 4) break;
      const mv = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] || undefined });
      if (!mv) break;
      frames.push({ from: mv.from, to: mv.to, san: mv.san, fen: c.fen() });
    }
  } catch (_) {}
  return frames;
}

export function initPuzzles(ctx) {
  const { $, state, escapeHtml, showToast, ensureSession, syncViews, cancelBgAccuracyQueue, getReview } = ctx;

  let wrongTimer = null;
  let replyTimer = null;
  let solveTimer = null;
  let autoNextTimer = null;
  let exploreEvalToken = 0;

  function clearTimers() {
    if (wrongTimer) { clearTimeout(wrongTimer); wrongTimer = null; }
    if (replyTimer) { clearTimeout(replyTimer); replyTimer = null; }
    if (solveTimer) { clearInterval(solveTimer); solveTimer = null; }
    if (autoNextTimer) { clearTimeout(autoNextTimer); autoNextTimer = null; }
  }

  function stopSolveTimer() {
    if (solveTimer) { clearInterval(solveTimer); solveTimer = null; }
  }

  function countStats(ps) {
    let ok = 0, bad = 0, skip = 0;
    for (const r of (ps.results || [])) {
      if (r === 'ok') ok++;
      else if (r === 'bad') bad++;
      else if (r === 'skip') skip++;
    }
    return { ok, bad, skip };
  }

  function updatePuzzleTimerUI() {
    const ps = state.puzzleSession;
    const p = currentPuzzle();
    if (!ps || !p) return;
    const showEval = ps.status === 'solved' || ps.status === 'revealed' || ps.status === 'explore';
    const targetSec = ps.targetSec || 15;
    const elapsedMs = ps.solvedMs !== null ? ps.solvedMs : Math.max(0, performance.now() - (ps.startedAt || performance.now()));
    const elapsedSec = elapsedMs / 1000;
    const pace = paceLevel(elapsedSec, targetSec);

    const hasClk = Number.isFinite(p.myClkSec) && p.myClkSec >= 0;
    const isActiveClk = !showEval;
    let clkTxt = '', clkCls = 'result-pill clock';
    if (hasClk) {
      const rem = Math.max(0, p.myClkSec - elapsedSec);
      clkTxt = formatClockSec(Math.ceil(rem));
      const isLow = rem <= 20;
      clkCls = isActiveClk
        ? `result-pill clock active${isLow ? ' low' : ` pace-${pace}`}`
        : 'result-pill clock';
    } else {
      const rem = targetSec - elapsedSec;
      clkTxt = rem >= 0 ? formatClockSec(Math.ceil(rem)) : `+${formatClockSec(Math.floor(-rem))}`;
      clkCls = isActiveClk
        ? `result-pill clock active pace-${pace}`
        : 'result-pill clock';
    }
    const pct = Math.min(100, Math.round((elapsedSec / targetSec) * 100));
    const clkHtml = `${CLOCK_ICON_SVG}<span>${clkTxt}</span>`;
    const myOnTop = (state.flipped && p.side === 'w') || (!state.flipped && p.side === 'b');
    const myDeskEl = $(myOnTop ? 'topResult' : 'bottomResult');
    const oppDeskEl = $(myOnTop ? 'bottomResult' : 'topResult');
    const showPct = isActiveClk ? pct : 0;

    for (const [cEl, isMob] of [[$('mPzClk'), true], [myDeskEl, false]]) {
      if (!cEl) continue;
      const cls = isMob ? `${clkCls} mobile-only-clk` : clkCls;
      const key = `${cls}|${clkTxt}`;
      if (cEl._pzClkKey !== key) {
        cEl._pzClkKey = key;
        cEl._clkKey = '';
        cEl.innerHTML = clkHtml;
        cEl.className = cls;
        cEl.classList.remove('hidden');
      }
      if (cEl._pzClkPct !== showPct) {
        cEl._pzClkPct = showPct;
        cEl.style.setProperty('--pace-pct', showPct ? `${showPct}%` : '0%');
      }
    }
    if (oppDeskEl) {
      const oppHasClk = Number.isFinite(p.oppClkSec) && p.oppClkSec >= 0;
      const oppTxt = oppHasClk ? formatClockSec(p.oppClkSec) : '--:--';
      const oppKey = `opp|${oppTxt}`;
      if (oppDeskEl._pzClkKey !== oppKey) {
        oppDeskEl._pzClkKey = oppKey;
        oppDeskEl._clkKey = '';
        oppDeskEl.className = 'result-pill clock';
        oppDeskEl.innerHTML = `${CLOCK_ICON_SVG}<span>${oppTxt}</span>`;
        oppDeskEl.style.setProperty('--pace-pct', '0%');
      }
    }

    if (!showEval) {
      for (const pref of ['m', 'd']) {
        const edge = $(`${pref}PzEvEdge`);
        if (edge && edge._edgeCls !== 'pz-ev-edge off') { edge._edgeCls = 'pz-ev-edge off'; edge.className = 'pz-ev-edge off'; }
      }
    }
  }

  function currentPuzzle() {
    const ps = state.puzzleSession;
    if (!ps || !ps.items.length || ps.idx >= ps.items.length) return null;
    return ps.items[ps.idx];
  }

  function activeStep(ps, p) {
    const steps = p.steps?.length ? p.steps : [{ fen: p.fen, bestUci: p.bestUci, bestSan: p.bestSan, oppReply: null }];
    return steps[Math.min(ps.stepIdx || 0, steps.length - 1)];
  }

  function getDisplayedPuzzleFen(ps, p) {
    if (ps.status === 'explore' && ps.exploreHistory?.length) {
      return ps.exploreHistory[ps.exploreHistory.length - 1].fen;
    }
    const step = activeStep(ps, p);
    const solvedOrRevealed = ps.status === 'solved' || ps.status === 'revealed';
    const comparingBlunder = solvedOrRevealed && ps.compareMode === 'blunder' && p.fenAfterBlunder;
    const pvIdx = solvedOrRevealed && ps.compareMode === 'pv' ? ps.pvViewIdx : -1;
    const pvFrame = pvIdx >= 0 ? ps.pvFrames?.[pvIdx] : null;
    return comparingBlunder ? p.fenAfterBlunder : (pvFrame ? pvFrame.fen : (ps.displayFen || step.fen || p.fen));
  }

  function renderPuzzleBoard() {
    const ps = state.puzzleSession;
    const p = currentPuzzle();
    if (!ps || !p) return;

    const step = activeStep(ps, p);
    const isExplore = ps.status === 'explore';
    const solvedOrRevealed = ps.status === 'solved' || ps.status === 'revealed';
    const showEval = solvedOrRevealed || isExplore;
    const comparingBlunder = solvedOrRevealed && ps.compareMode === 'blunder' && p.fenAfterBlunder;
    const pvIdx = solvedOrRevealed && ps.compareMode === 'pv' ? ps.pvViewIdx : -1;
    const pvFrame = pvIdx >= 0 ? ps.pvFrames?.[pvIdx] : null;

    const showFen = getDisplayedPuzzleFen(ps, p);
    const cap = computeCapturedFromFen(showFen);
    const turn = showFen.split(' ')[1] || p.side;

    applyPlayerBars($, state, {
      name: p.whiteName, elo: p.whiteElo ? `(${p.whiteElo})` : '',
      capHtml: renderCapturedHtml(cap.byWhite, cap.diff > 0 ? cap.diff : 0, 'b'),
      skipResult: true, won: false,
      avatar: null, initial: p.whiteName[0]?.toUpperCase() || 'W',
    }, {
      name: p.blackName, elo: p.blackElo ? `(${p.blackElo})` : '',
      capHtml: renderCapturedHtml(cap.byBlack, cap.diff < 0 ? -cap.diff : 0, 'w'),
      skipResult: true, won: false,
      avatar: null, initial: p.blackName[0]?.toUpperCase() || 'B',
    });
    updatePuzzleTimerUI();

    const showWin = isExplore ? (ps.exploreEval?.winW ?? p.whiteWinBefore ?? 50)
      : (comparingBlunder ? (p.whiteWinAfter ?? 50) : (p.whiteWinBefore ?? 50));
    const showEvalTxt = isExplore ? (ps.exploreEval?.evalText || '…')
      : (comparingBlunder ? (p.evalAfter || '0.0') : (p.evalBefore || '0.0'));
    const pct = Math.max(4, Math.min(96, showWin));

    $('evalBar').style.visibility = showEval ? '' : 'hidden';
    if (showEval) {
      for (const pref of ['m', 'd']) {
        const edge = $(`${pref}PzEvEdge`);
        const fill = $(`${pref}PzEvFill`);
        if (edge) { edge._edgeCls = 'pz-ev-edge'; edge.className = 'pz-ev-edge'; }
        if (fill) { fill._edgePct = -1; fill.style.width = `${pct.toFixed(1)}%`; }
      }
      updateEvalBar($, state, showWin, showEvalTxt);
    } else {
      updatePuzzleTimerUI();
    }

    let tintSquares = null, tintColor = 'rgba(247, 212, 64, 0.36)', badge = null, arrow = null;
    if (isExplore) {
      const lastExp = ps.exploreHistory?.[ps.exploreHistory.length - 1];
      if (lastExp?.from && lastExp?.to) tintSquares = [lastExp.from, lastExp.to];
      const bestUci = ps.exploreEval?.bestMoveUci;
      if (bestUci && bestUci.length >= 4) arrow = { from: bestUci.slice(0, 2), to: bestUci.slice(2, 4), color: '#81b64c' };
    } else if (comparingBlunder) {
      tintSquares = p.playedFrom && p.playedTo ? [p.playedFrom, p.playedTo] : null;
      tintColor = CLASSIFICATIONS.blunder.squareTint;
      if (p.playedTo) badge = { sq: p.playedTo, bg: CLASSIFICATIONS.blunder.bg, iconSvg: CLASSIFICATIONS.blunder.iconSvg };
      arrow = { from: p.bestUci.slice(0, 2), to: p.bestUci.slice(2, 4), color: '#81b64c' };
    } else if (pvFrame) {
      tintSquares = [pvFrame.from, pvFrame.to];
      tintColor = pvIdx % 2 === 0 ? 'rgba(129, 182, 76, 0.42)' : 'rgba(247, 212, 64, 0.38)';
      if (pvIdx === 0) badge = { sq: pvFrame.to, bg: CLASSIFICATIONS.best.bg, iconSvg: CLASSIFICATIONS.best.iconSvg };
    } else if (ps.status === 'asking') {
      if (ps.hinted && step.bestUci) {
        tintSquares = [step.bestUci.slice(0, 2)];
        tintColor = 'rgba(129, 182, 76, 0.55)';
      } else if (ps.lastOppMove) {
        tintSquares = [ps.lastOppMove.from, ps.lastOppMove.to];
      } else if (p.prevFrom && p.prevTo) {
        tintSquares = [p.prevFrom, p.prevTo];
      }
    } else if (ps.status === 'stepping') {
      tintSquares = ps.lastTry ? [ps.lastTry.from, ps.lastTry.to] : null;
      tintColor = 'rgba(129, 182, 76, 0.42)';
      if (ps.lastTry) badge = { sq: ps.lastTry.to, bg: CLASSIFICATIONS.best.bg, iconSvg: CLASSIFICATIONS.best.iconSvg };
    } else if (ps.status === 'blunder_repeat' || ps.status === 'wrong') {
      const g = ps.lastTry?.grade || 'mistake';
      const c = (ps.status === 'blunder_repeat' || g === 'blunder') ? CLASSIFICATIONS.blunder
        : (g === 'close' ? CLASSIFICATIONS.inaccuracy : CLASSIFICATIONS.mistake);
      tintSquares = ps.lastTry ? [ps.lastTry.from, ps.lastTry.to] : null;
      tintColor = c.squareTint;
      if (ps.lastTry) badge = { sq: ps.lastTry.to, bg: c.bg, iconSvg: c.iconSvg };
    } else if (solvedOrRevealed) {
      const isAlt = ps.status === 'solved' && ps.lastTry?.grade === 'alt';
      const clsSolved = isAlt ? CLASSIFICATIONS.excellent : CLASSIFICATIONS.best;
      const mvFrom = ps.lastTry?.from || step.bestUci.slice(0, 2);
      const mvTo = ps.lastTry?.to || step.bestUci.slice(2, 4);
      tintSquares = [mvFrom, mvTo];
      tintColor = 'rgba(129, 182, 76, 0.42)';
      badge = { sq: mvTo, bg: clsSolved.bg, iconSvg: clsSolved.iconSvg };
      arrow = { from: step.bestUci.slice(0, 2), to: step.bestUci.slice(2, 4), color: '#81b64c' };
    }

    renderBoard($, state, {
      fen: showFen,
      selectedSq: (ps.status === 'asking' || isExplore) ? ps.selectedSq : null,
      tintSquares,
      tintColor,
      badge,
      arrow,
      showCheck: true,
      interactive: ps.status === 'asking' || isExplore || solvedOrRevealed,
      onSquareClick: handlePuzzleSquareClick,
    });
  }

  function renderPuzzlePanel() {
    const ps = state.puzzleSession;
    if (!ps) return;
    const isDone = ps.idx >= ps.items.length;
    const stats = countStats(ps);
    $('puzzleActiveWrap').classList.toggle('hidden', isDone);
    $('puzzleDoneWrap').classList.toggle('hidden', !isDone);
    $('puzzleFooter').classList.toggle('hidden', isDone);

    const total = ps.items.length;
    const maxBtns = 5;
    const activeIdx = Math.min(ps.idx, Math.max(0, total - 1));
    const winStart = total <= maxBtns ? 0 : Math.max(0, Math.min(activeIdx - 2, total - maxBtns));
    const winEnd = Math.min(total, winStart + maxBtns);
    const storiesArr = [];
    for (let i = winStart; i < winEnd; i++) {
      const r = ps.results?.[i];
      const cls = [r === 'ok' ? 'ok' : r === 'skip' ? 'skip' : r === 'bad' ? 'bad' : '', (!isDone && i === ps.idx) ? 'cur' : ''].filter(Boolean).join(' ');
      storiesArr.push(`<button type="button" class="pz-story-btn${cls ? ` ${cls}` : ''}" data-pz-idx="${i}" title="Puzzle ${i + 1} / ${total}"><span class="pz-story-bar">${i + 1}</span></button>`);
    }
    const storiesHtml = storiesArr.join('');
    $('mPzStories').innerHTML = storiesHtml;
    $('dPzStories').innerHTML = storiesHtml;
    if ($('dPzCount')) $('dPzCount').textContent = `${Math.min(ps.idx + 1, total)} / ${total}`;
    for (const id of ['mPzPrev', 'dPzPrev']) if ($(id)) $(id).disabled = ps.idx <= 0;
    for (const id of ['mPzNext', 'dPzNext']) if ($(id)) $(id).disabled = ps.idx >= ps.items.length - 1;
    $('puzzleScorePill').textContent = stats.skip ? `✓ ${stats.ok} · ⏭ ${stats.skip} · ✗ ${stats.bad}` : `✓ ${stats.ok} · ✗ ${stats.bad}`;

    if (isDone) {
      const pct = ps.items.length ? Math.round((stats.ok / ps.items.length) * 100) : 0;
      $('puzzleDoneScore').textContent = `${stats.ok} / ${ps.items.length} solved (${pct}%)`;
      const byPh = { opening: [0, 0], middlegame: [0, 0], endgame: [0, 0] };
      ps.items.forEach((it, i) => {
        const b = byPh[it.phase]; if (!b) return;
        b[1]++; if (ps.results?.[i] === 'ok') b[0]++;
      });
      const phParts = Object.entries(byPh).filter(([, [, t]]) => t > 0).map(([k, [ok, t]]) => `${PHASE_LABEL[k]} ${ok}/${t}`);
      const okTimes = (ps.solveTimes || []).filter(Boolean);
      if (okTimes.length) {
        const avgSec = okTimes.reduce((s, t) => s + t.sec, 0) / okTimes.length;
        const onTime = okTimes.filter((t) => t.onTime).length;
        phParts.push(`Avg ${avgSec < 10 ? avgSec.toFixed(1) : Math.round(avgSec)}s`, `${onTime}/${okTimes.length} on time`);
      }
      $('puzzleDonePhases').textContent = phParts.join(' · ');
      $('puzzleDoneSub').textContent = ps.title ? `From ${ps.title} · tap any bar above to retry` : 'Tap any bar above to retry';
      return;
    }

    const p = ps.items[ps.idx];
    const step = activeStep(ps, p);
    const totalSteps = p.steps?.length || 1;
    const oppPrefix = `${p.prevMoveNumber}${p.side === 'w' ? '...' : '.'} `;
    const isExplore = ps.status === 'explore';
    const solvedOrRevealed = ps.status === 'solved' || ps.status === 'revealed';
    const comparingBlunder = solvedOrRevealed && ps.compareMode === 'blunder';

    // Desktop header metadata
    const phaseTxt = PHASE_LABEL[p.phase] || 'Mid';
    const openTxt = p.opening || 'Standard';
    const moveTxt = `m.${p.moveNumber}`;
    if ($('dPzOpening')) $('dPzOpening').textContent = openTxt;
    if ($('dPzPhase')) $('dPzPhase').textContent = phaseTxt;
    if ($('dPzMove')) $('dPzMove').textContent = moveTxt;

    const kicker = $('puzzleKicker');
    const kickerTxt = $('puzzleKickerTxt');
    const titleEl = $('puzzlePromptTitle');
    const evPill = $('puzzleEvalPill');
    const subEl = $('puzzlePromptSub');
    const tickerEl = $('puzzleTicker');

    // Eval pill (only visible once solved/revealed)
    evPill.classList.toggle('hidden', !solvedOrRevealed);
    if (solvedOrRevealed) {
      const showWin = comparingBlunder ? (p.whiteWinAfter ?? 50) : (p.whiteWinBefore ?? 50);
      evPill.textContent = comparingBlunder ? (p.evalAfter || '0.0') : (p.evalBefore || '0.0');
      evPill.className = `eval-pill pz-ev-pill${showWin < 45 ? ' dark' : ''}`;
    }

    const playedTag = `${p.playedSan}${p.kind === 'blunder' ? '??' : ''}`;
    const askSlotsHtml = (rem) => Array.from({ length: Math.max(0, rem) }, (_, i) =>
      `<span class="pz-mv ask${i ? ' dim' : ''}">?</span>`
    ).join('');
    const remSlots = Math.max(1, totalSteps - (ps.stepIdx || 0));

    if (ps.status === 'asking') {
      if (ps.stepIdx > 0) {
        kicker.className = 'pz-kicker ok';
        kickerTxt.textContent = `Step ${ps.stepIdx + 1} of ${totalSteps}`;
        titleEl.textContent = ps.lastOppMove ? `Opponent played ${ps.lastOppMove.san}` : 'Finish the tactic';
        subEl.innerHTML = '';
        tickerEl.innerHTML = `<span class="pz-mv num">${p.moveNumber}.</span>`
          + ps.playedLine.map((s, idx) => `<span class="pz-mv ${idx % 2 === 0 ? 'ok' : 'cur'}">${escapeHtml(s)}</span>`).join('')
          + askSlotsHtml(remSlots);
      } else {
        kicker.className = `pz-kicker ${p.kind === 'opportunity' ? 'opp' : 'blunder'}`;
        kickerTxt.textContent = p.kind === 'opportunity'
          ? (p.phase === 'opening' ? 'Opening punish' : 'Missed opportunity')
          : 'Your blunder';
        titleEl.textContent = p.kind === 'opportunity' && p.prevSan
          ? `Punish ${oppPrefix}${p.prevSan}`
          : 'Find the best move';
        subEl.innerHTML = '';
        tickerEl.innerHTML = p.prevSan
          ? `<span class="pz-mv num">${p.prevMoveNumber}.</span><span class="pz-mv">…</span><span class="pz-mv cur">${escapeHtml(p.prevSan)}</span>${askSlotsHtml(remSlots)}`
          : `<span class="pz-mv num">${p.moveNumber}.</span>${askSlotsHtml(remSlots)}`;
      }
    } else if (ps.status === 'stepping') {
      kicker.className = 'pz-kicker ok';
      kickerTxt.textContent = `Step ${ps.stepIdx + 1} of ${totalSteps}`;
      titleEl.textContent = `${ps.lastTry?.san || ''} — nice!`;
      subEl.textContent = 'Opponent is replying…';
      tickerEl.innerHTML = `<span class="pz-mv num">${p.moveNumber}.</span>`
        + ps.playedLine.map((s, idx) => `<span class="pz-mv ${idx % 2 === 0 ? 'ok' : 'cur'}">${escapeHtml(s)}</span>`).join('')
        + askSlotsHtml(Math.max(0, totalSteps - ps.stepIdx - 1));
    } else if (ps.status === 'blunder_repeat') {
      kicker.className = 'pz-kicker err';
      kickerTxt.textContent = 'Your game blunder!';
      titleEl.textContent = `You played ${playedTag} in game`;
      subEl.innerHTML = `Lost <span class="pz-bad">${escapeHtml(p.evalBefore)} → ${escapeHtml(p.evalAfter)}</span> — try another idea`;
      tickerEl.innerHTML = `<span class="pz-mv num">${p.moveNumber}.</span>${p.prevSan ? `<span class="pz-mv">${escapeHtml(p.prevSan)}</span>` : ''}<span class="pz-mv bad">${escapeHtml(playedTag)}</span><span class="pz-mv ask">Retry</span>`;
    } else if (ps.status === 'wrong') {
      const g = ps.lastTry?.grade || 'mistake';
      const evStr = ps.lastTry?.evalText ? ` (${ps.lastTry.evalText})` : '';
      const dropStr = ps.lastTry?.winDrop ? `−${ps.lastTry.winDrop}% Win` : '';
      if (g === 'close') {
        kicker.className = 'pz-kicker opp';
        kickerTxt.textContent = `Close · Inaccuracy`;
        titleEl.textContent = `${ps.lastTry?.san || ''} is okay — find stronger!`;
        subEl.innerHTML = `Eval <b>${escapeHtml(ps.lastTry?.evalText || '')}</b> (${dropStr} vs best) · keep looking`;
        tickerEl.innerHTML = `<span class="pz-mv num">${p.moveNumber}.</span><span class="pz-mv cur">${escapeHtml(ps.lastTry?.san || '')}?!</span><span class="pz-mv ask">Stronger?</span>`;
      } else if (g === 'blunder') {
        kicker.className = 'pz-kicker err';
        kickerTxt.textContent = 'Blunder!';
        titleEl.textContent = `${ps.lastTry?.san || ''}?? loses the position`;
        subEl.innerHTML = `Drops to <span class="pz-bad">${escapeHtml(ps.lastTry?.evalText || '')}</span> (${dropStr}) · try again`;
        tickerEl.innerHTML = `<span class="pz-mv num">${p.moveNumber}.</span><span class="pz-mv bad">${escapeHtml(ps.lastTry?.san || '')}??</span><span class="pz-mv ask">Retry</span>`;
      } else {
        kicker.className = 'pz-kicker warn';
        kickerTxt.textContent = 'Mistake';
        titleEl.textContent = `${ps.lastTry?.san || ''}? misses the tactic`;
        subEl.innerHTML = `Eval <b>${escapeHtml(ps.lastTry?.evalText || '')}</b> (${dropStr}) · try another move`;
        tickerEl.innerHTML = `<span class="pz-mv num">${p.moveNumber}.</span><span class="pz-mv bad">${escapeHtml(ps.lastTry?.san || '')}?</span><span class="pz-mv ask">Retry</span>`;
      }
      if (evStr) { evPill.classList.remove('hidden'); evPill.textContent = ps.lastTry.evalText; evPill.className = `eval-pill pz-ev-pill${(ps.lastTry.winW ?? 50) < 45 ? ' dark' : ''}`; }
    } else if (solvedOrRevealed) {
      const isAlt = ps.status === 'solved' && ps.lastTry?.grade === 'alt';
      kicker.className = 'pz-kicker ok';
      kickerTxt.textContent = ps.status === 'solved'
        ? (isAlt ? 'Good alternative · Accepted' : (totalSteps > 1 ? `Solved · ${totalSteps}/${totalSteps}` : 'Solved'))
        : 'Solution';
      const bestShown = ps.status === 'solved' ? (ps.lastTry?.san || step.bestSan) : step.bestSan;
      titleEl.textContent = comparingBlunder ? `Your move: ${playedTag}` : (isAlt ? `Good move: ${bestShown}` : `Best: ${bestShown}`);
      subEl.innerHTML = comparingBlunder
        ? `Your game move <span class="pz-bad">${escapeHtml(playedTag)} (${escapeHtml(p.evalAfter)})</span> · tap a move to compare`
        : (isAlt
          ? `Close to top <b>${escapeHtml(p.bestSan)} (${escapeHtml(p.evalBefore)})</b> · saved vs <span class="pz-bad">${escapeHtml(playedTag)}</span>`
          : `Saved <span class="pz-good">${escapeHtml(p.evalBefore)}</span> vs <span class="pz-bad">${escapeHtml(playedTag)} (${escapeHtml(p.evalAfter)})</span>`);

      const frames = ps.pvFrames || [];
      const activePvIdx = ps.compareMode === 'pv' ? ps.pvViewIdx : -1;
      const pvHtml = frames.length
        ? frames.map((fr, i) => `<button type="button" class="pz-mv click${activePvIdx === i ? ' active' : ''}" data-pv-idx="${i}">${escapeHtml(fr.san)}</button>`).join('')
        : `<span class="pz-mv ok">${escapeHtml(p.bestSan)}</span>`;
      const cmpBtn = p.fenAfterBlunder
        ? `<button type="button" class="pz-mv cmp${comparingBlunder ? ' active' : ''}" data-pz-cmp="1">vs ${escapeHtml(playedTag)}</button>`
        : '';
      tickerEl.innerHTML = `<span class="pz-mv num">${p.moveNumber}.</span>${pvHtml}${cmpBtn}`;
      tickerEl.querySelectorAll('[data-pv-idx]').forEach((b) => b.addEventListener('click', () => {
        const idx = Number(b.dataset.pvIdx);
        ps.compareMode = 'pv';
        ps.pvViewIdx = idx;
        playChessSound(state, soundForSan(frames[idx]?.san));
        renderPuzzleBoard();
        renderPuzzlePanel();
      }));
      tickerEl.querySelector('[data-pz-cmp]')?.addEventListener('click', () => {
        ps.compareMode = ps.compareMode === 'blunder' ? 'pv' : 'blunder';
        if (ps.compareMode === 'pv' && ps.pvViewIdx < 0) ps.pvViewIdx = 0;
        playChessSound(state, soundForSan(ps.compareMode === 'blunder' ? p.playedSan : p.bestSan));
        renderPuzzleBoard();
        renderPuzzlePanel();
      });
    } else if (isExplore) {
      const hist = ps.exploreHistory || [];
      const curFen = hist[hist.length - 1]?.fen || p.fen;
      const turn = curFen.split(' ')[1] === 'b' ? 'Black' : 'White';
      const ev = ps.exploreEval;
      kicker.className = 'pz-kicker info';
      kickerTxt.textContent = `Explore · ${turn} to move`;
      evPill.classList.remove('hidden');
      evPill.textContent = ev?.evalText || '…';
      evPill.className = `eval-pill pz-ev-pill${(ev?.winW ?? 50) < 45 ? ' dark' : ''}`;
      titleEl.textContent = ev?.bestMoveSan ? `SF19 best: ${ev.bestMoveSan}` : 'Play any move';
      subEl.innerHTML = ev?.pvSan?.length
        ? `Line: <b>${escapeHtml(ev.pvSan.slice(0, 5).join(' '))}</b>`
        : 'Play moves freely';

      const expMoves = hist.slice(1);
      if (expMoves.length) {
        tickerEl.innerHTML = expMoves.map((h, i) => `<button type="button" class="pz-mv click${i === expMoves.length - 1 ? ' active' : ''}" data-exp-idx="${i + 1}">${escapeHtml(h.san)}</button>`).join('');
        tickerEl.scrollLeft = tickerEl.scrollWidth;
        tickerEl.querySelectorAll('[data-exp-idx]').forEach((b) => b.addEventListener('click', () => {
          const cut = Number(b.dataset.expIdx);
          ps.exploreHistory = ps.exploreHistory.slice(0, cut + 1);
          ps.selectedSq = null;
          refreshExploreEval(ps);
        }));
      } else {
        tickerEl.innerHTML = `<span class="pz-mv">Tap pieces to explore…</span>`;
      }
    }

    $('puzzleAskActions').classList.toggle('hidden', solvedOrRevealed || isExplore);
    $('puzzleSolvedActions').classList.toggle('hidden', !solvedOrRevealed);
    $('puzzleExploreActions').classList.toggle('hidden', !isExplore);
    $('puzzleHintBtn').disabled = ps.hinted || ps.status === 'stepping';
    $('puzzleExpUndoBtn').disabled = !isExplore || (ps.exploreHistory?.length || 0) <= 1;
    $('puzzleOpenGameBtn').classList.toggle('hidden', !p.pgn);
    const nextLbl = ps.idx + 1 >= ps.items.length ? 'Finish →' : 'Next →';
    $('puzzleNextBtn').textContent = nextLbl;
    $('puzzleExpNextBtn').textContent = nextLbl;
    // Mirror into unified mobile Coach Card (V2, echoes Step Review HV1)
    if ($('mPzCard')) {
      const mTone = isExplore ? 'tone-blue'
        : solvedOrRevealed || ps.status === 'stepping' || (ps.status === 'asking' && ps.stepIdx > 0) ? 'tone-green'
        : ps.status === 'blunder_repeat' ? 'tone-red'
        : ps.status === 'wrong' ? (ps.lastTry?.grade === 'close' ? 'tone-warn' : ps.lastTry?.grade === 'blunder' ? 'tone-red' : 'tone-orange')
        : (p.kind === 'opportunity' ? 'tone-warn' : 'tone-red');
      $('mPzCard').className = `coach-card ${mTone}`;

      const bCls = isExplore ? null
        : solvedOrRevealed || ps.status === 'stepping' ? CLASSIFICATIONS.best
        : ps.status === 'blunder_repeat' ? CLASSIFICATIONS.blunder
        : ps.status === 'wrong' ? (ps.lastTry?.grade === 'close' ? CLASSIFICATIONS.inaccuracy : ps.lastTry?.grade === 'blunder' ? CLASSIFICATIONS.blunder : CLASSIFICATIONS.mistake)
        : (p.kind === 'opportunity' ? CLASSIFICATIONS.inaccuracy : CLASSIFICATIONS.blunder);
      const bEl = $('mPzBadge');
      if (isExplore) { bEl.style.background = 'rgba(125,211,252,0.18)'; bEl.innerHTML = PZ_COMPASS_SVG; }
      else { bEl.style.background = bCls.bg; bEl.innerHTML = bCls.iconSvg; }

      $('mPzTitle').textContent = titleEl.textContent;
      const metaHtml = `<b>${escapeHtml(openTxt)}</b> · ${phaseTxt} · ${moveTxt}${p.opp ? ` · vs ${escapeHtml(p.opp)}` : ''}`;
      $('mPzMetaSub').innerHTML = (ps.status === 'asking' || ps.status === 'stepping') ? metaHtml : (subEl.innerHTML || metaHtml);

      const showPillRight = !evPill.classList.contains('hidden');
      $('mPzEvalPill').className = `eval-pill sm${evPill.classList.contains('dark') ? ' dark' : ''}${showPillRight ? '' : ' hidden'}`;
      $('mPzEvalPill').textContent = evPill.textContent;
    }
    updatePuzzleTimerUI();
  }

  async function refreshExploreEval(ps) {
    const token = ++exploreEvalToken;
    const fen = ps.exploreHistory?.[ps.exploreHistory.length - 1]?.fen;
    ps.exploreEval = null;
    renderPuzzleBoard();
    renderPuzzlePanel();
    if (!fen) return;
    try {
      const c = new Chess(fen);
      if (c.isCheckmate()) {
        const winW = c.turn() === 'w' ? 0 : 100;
        ps.exploreEval = { winW, evalText: winW > 50 ? '1-0' : '0-1', bestMoveUci: '', bestMoveSan: 'Checkmate', pvSan: [] };
      } else if (c.isDraw()) {
        ps.exploreEval = { winW: 50, evalText: '0.00', bestMoveUci: '', bestMoveSan: 'Draw', pvSan: [] };
      } else {
        const ev = await evalFenWithStockfish(fen, { nodes: 18000 });
        if (token !== exploreEvalToken || state.puzzleSession !== ps || ps.status !== 'explore') return;
        ps.exploreEval = ev;
      }
    } catch (_) {}
    if (token === exploreEvalToken && state.puzzleSession === ps && ps.status === 'explore') {
      renderPuzzleBoard();
      renderPuzzlePanel();
    }
  }

  function enterPuzzleExplore(startFen = null) {
    clearTimers();
    const ps = state.puzzleSession;
    const p = currentPuzzle();
    if (!ps || !p) return;
    if (ps.solvedMs === null) ps.solvedMs = Math.max(0, performance.now() - (ps.startedAt || performance.now()));
    const fen = startFen || getDisplayedPuzzleFen(ps, p);
    ps.status = 'explore';
    ps.selectedSq = null;
    ps.exploreHistory = [{ fen, san: null, from: null, to: null }];
    refreshExploreEval(ps);
  }

  function submitExploreMove(from, to, promotion = '') {
    const ps = state.puzzleSession;
    if (!ps || ps.status !== 'explore' || !ps.exploreHistory?.length) return;
    const curFen = ps.exploreHistory[ps.exploreHistory.length - 1].fen;
    const chess = new Chess(curFen);
    let mv;
    try { mv = chess.move({ from, to, promotion: promotion || undefined }); }
    catch { return; }
    if (!mv) return;
    ps.selectedSq = null;
    ps.exploreHistory.push({ fen: chess.fen(), san: mv.san, from: mv.from, to: mv.to });
    playChessSound(state, soundForSan(mv.san));
    refreshExploreEval(ps);
  }

  function loadPuzzleAt(idx) {
    clearTimers();
    exploreEvalToken++;
    const ps = state.puzzleSession;
    if (!ps) return;
    ps.idx = idx;
    ps.stepIdx = 0;
    ps.status = 'asking';
    ps.selectedSq = null;
    ps.displayFen = null;
    ps.lastTry = null;
    ps.lastOppMove = null;
    ps.playedLine = [];
    ps.exploreHistory = [];
    ps.exploreEval = null;
    ps.hinted = false;
    ps.hadMistake = false;
    ps.compareMode = 'pv';
    ps.pvViewIdx = 0;
    const p = currentPuzzle();
    ps.pvFrames = p ? buildPvFrames(p.fen, p.pvUci?.length ? p.pvUci : [p.bestUci], 5) : [];
    ps.targetSec = p ? computeIdealMoveSec({
      remSec: p.myClkSec, incSec: p.incSec || 0, moveNumber: p.moveNumber,
      phase: p.phase, timeClass: p.timeClass, isCritical: true, steps: p.steps?.length || 1,
    }) : 15;
    ps.startedAt = performance.now();
    ps.solvedMs = null;
    if (p) {
      state.flipped = p.side === 'b';
      solveTimer = setInterval(updatePuzzleTimerUI, 100);
      renderPuzzleBoard();
    } else {
      playChessSound(state, 'end');
    }
    renderPuzzlePanel();
  }

  async function submitPuzzleMove(from, to, promotion = '') {
    const ps = state.puzzleSession;
    const p = currentPuzzle();
    if (!ps || !p || ps.status !== 'asking') return;
    const step = activeStep(ps, p);
    const totalSteps = p.steps?.length || 1;
    const chess = new Chess(step.fen);
    let mv;
    try { mv = chess.move({ from, to, promotion: promotion || undefined }); }
    catch { return; }
    if (!mv) return;

    const uci = mv.from + mv.to + (mv.promotion || '');
    ps.selectedSq = null;
    ps.displayFen = chess.fen();
    playChessSound(state, soundForSan(mv.san));

    const isExactBest = uci === step.bestUci || chess.isCheckmate();
    let res = isExactBest
      ? { grade: 'best', winDrop: 0, evalText: p.evalBefore || '', winW: p.whiteWinBefore ?? 50 }
      : await evaluatePuzzleTry(step.fen, uci, p.side, step.bestUci, ps.stepIdx === 0 ? p.whiteWinBefore : null);
    if (state.puzzleSession !== ps || ps.idx >= ps.items.length) return;

    // Also allow pre-verified acceptable moves on step 0 as 'alt'
    if (res.grade !== 'best' && ps.stepIdx === 0 && p.acceptedUcis?.has(uci)) {
      res = { ...res, grade: 'alt' };
    }
    ps.lastTry = { from: mv.from, to: mv.to, san: mv.san, uci, ...res };

    if (res.grade === 'best' || res.grade === 'alt') {
      ps.playedLine.push(mv.san);
      if (isExactBest && !chess.isCheckmate() && ps.stepIdx + 1 < totalSteps && step.oppReply) {
        ps.status = 'stepping';
        renderPuzzleBoard();
        renderPuzzlePanel();
        if (wrongTimer) { clearTimeout(wrongTimer); wrongTimer = null; }
        if (replyTimer) { clearTimeout(replyTimer); replyTimer = null; }
        replyTimer = setTimeout(() => {
          if (state.puzzleSession !== ps || ps.status !== 'stepping') return;
          const opp = step.oppReply;
          ps.playedLine.push(opp.san);
          ps.lastOppMove = opp;
          ps.stepIdx += 1;
          ps.status = 'asking';
          ps.displayFen = opp.fenAfter;
          ps.lastTry = null;
          ps.hinted = false;
          playChessSound(state, soundForSan(opp.san));
          renderPuzzleBoard();
          renderPuzzlePanel();
        }, 360);
        return;
      }

      stopSolveTimer();
      ps.solvedMs = Math.max(0, performance.now() - (ps.startedAt || performance.now()));
      ps.status = 'solved';
      ps.compareMode = 'pv';
      ps.pvViewIdx = isExactBest ? Math.max(0, Math.min((ps.pvFrames?.length || 1) - 1, ps.playedLine.length - 1)) : -1;
      if (!ps.hadMistake) {
        ps.results[ps.idx] = 'ok';
        const sec = ps.solvedMs / 1000;
        ps.solveTimes[ps.idx] = { sec, targetSec: ps.targetSec || 15, onTime: sec <= (ps.targetSec || 15) };
      } else if (ps.results[ps.idx] !== 'ok') {
        ps.results[ps.idx] = 'bad';
      }
      renderPuzzleBoard();
      renderPuzzlePanel();
      if (autoNextTimer) { clearTimeout(autoNextTimer); autoNextTimer = null; }
      const solvedIdx = ps.idx;
      autoNextTimer = setTimeout(() => {
        if (state.puzzleSession === ps && ps.status === 'solved' && ps.idx === solvedIdx) {
          loadPuzzleAt(solvedIdx + 1);
        }
      }, 750);
      return;
    }

    // Only count Mistake / Blunder / repeated game blunder as a failure (Close inaccuracy lets you keep trying cleanly!)
    const isRepeat = ps.stepIdx === 0 && uci === p.playedUci;
    if (isRepeat || res.grade !== 'close') {
      if (!ps.hadMistake) {
        ps.hadMistake = true;
        if (ps.results[ps.idx] !== 'ok') ps.results[ps.idx] = 'bad';
      }
    }
    ps.status = isRepeat ? 'blunder_repeat' : 'wrong';
    renderPuzzleBoard();
    renderPuzzlePanel();

    if (wrongTimer) { clearTimeout(wrongTimer); wrongTimer = null; }
    wrongTimer = setTimeout(() => {
      if (state.puzzleSession !== ps || ps.idx >= ps.items.length) return;
      if (ps.status !== 'wrong' && ps.status !== 'blunder_repeat') return;
      ps.status = 'asking';
      ps.displayFen = step.fen;
      ps.lastTry = null;
      renderPuzzleBoard();
      renderPuzzlePanel();
    }, 1150);
  }

  function handlePuzzleSquareClick(sq) {
    const ps = state.puzzleSession;
    const p = currentPuzzle();
    if (!ps || !p) return;

    // Clicking a piece after solved/revealed seamlessly enters Explore mode from the shown position!
    if (ps.status === 'solved' || ps.status === 'revealed') {
      const fen = getDisplayedPuzzleFen(ps, p);
      const chess = new Chess(fen);
      const piece = chess.get(sq);
      if (piece && piece.color === chess.turn()) {
        enterPuzzleExplore(fen);
        ps.selectedSq = sq;
        renderPuzzleBoard();
      }
      return;
    }

    if (ps.status === 'explore') {
      const curFen = ps.exploreHistory?.[ps.exploreHistory.length - 1]?.fen || p.fen;
      const chess = new Chess(curFen);
      const turn = chess.turn();
      if (!ps.selectedSq) {
        const piece = chess.get(sq);
        if (piece && piece.color === turn) { ps.selectedSq = sq; renderPuzzleBoard(); }
        return;
      }
      if (ps.selectedSq === sq) { ps.selectedSq = null; renderPuzzleBoard(); return; }
      const legal = chess.moves({ square: ps.selectedSq, verbose: true }).filter((m) => m.to === sq);
      if (legal.length) {
        const from = ps.selectedSq; ps.selectedSq = null;
        if (legal.some((m) => m.promotion)) openPromoPicker($, turn, (promo) => submitExploreMove(from, sq, promo));
        else submitExploreMove(from, sq);
        return;
      }
      const piece = chess.get(sq);
      ps.selectedSq = piece && piece.color === turn ? sq : null;
      renderPuzzleBoard();
      return;
    }

    if (ps.status !== 'asking') return;
    const step = activeStep(ps, p);
    const chess = new Chess(step.fen);
    if (!ps.selectedSq) {
      const piece = chess.get(sq);
      if (piece && piece.color === p.side) { ps.selectedSq = sq; renderPuzzleBoard(); }
      return;
    }
    if (ps.selectedSq === sq) { ps.selectedSq = null; renderPuzzleBoard(); return; }
    const legal = chess.moves({ square: ps.selectedSq, verbose: true }).filter((m) => m.to === sq);
    if (legal.length) {
      const from = ps.selectedSq; ps.selectedSq = null;
      if (legal.some((m) => m.promotion)) openPromoPicker($, p.side, (promo) => submitPuzzleMove(from, sq, promo));
      else submitPuzzleMove(from, sq);
      return;
    }
    const piece = chess.get(sq);
    ps.selectedSq = piece && piece.color === p.side ? sq : null;
    renderPuzzleBoard();
  }

  function revealBestMove() {
    clearTimers();
    const ps = state.puzzleSession;
    const p = currentPuzzle();
    if (!ps || !p || ps.status === 'solved' || ps.status === 'revealed') return;
    ps.solvedMs = Math.max(0, performance.now() - (ps.startedAt || performance.now()));
    const step = activeStep(ps, p);
    if (!ps.hadMistake) {
      ps.hadMistake = true;
      if (ps.results[ps.idx] !== 'ok') ps.results[ps.idx] = 'bad';
    }
    const chess = new Chess(step.fen);
    try {
      const mv = chess.move({ from: step.bestUci.slice(0, 2), to: step.bestUci.slice(2, 4), promotion: step.bestUci[4] || undefined });
      if (mv) {
        ps.displayFen = chess.fen();
        ps.lastTry = { from: mv.from, to: mv.to, san: mv.san, uci: step.bestUci };
        playChessSound(state, soundForSan(mv.san));
      }
    } catch (_) {}
    ps.status = 'revealed';
    ps.compareMode = 'pv';
    ps.pvViewIdx = Math.min((ps.pvFrames?.length || 1) - 1, ps.stepIdx * 2);
    ps.selectedSq = null;
    renderPuzzleBoard();
    renderPuzzlePanel();
  }

  function startPuzzleSession(items, { title = '', returnTo = 'picker' } = {}) {
    if (!items?.length) { showToast('No puzzles found for these games yet', '#f7c631'); return false; }
    cancelBgAccuracyQueue();
    state.puzzleSession = {
      items, title, returnTo, idx: 0, stepIdx: 0, solved: 0, failed: 0,
      results: new Array(items.length).fill(null),
      solveTimes: new Array(items.length).fill(null),
      targetSec: 15, startedAt: performance.now(), solvedMs: null,
      status: 'asking', selectedSq: null, displayFen: null, lastTry: null, lastOppMove: null,
      playedLine: [], hinted: false, hadMistake: false, compareMode: 'pv', pvViewIdx: 0, pvFrames: [],
    };
    state.mode = 'analyse';
    state.analyseSub = 'puzzle';
    syncViews();
    loadPuzzleAt(0);
    return true;
  }

  function renderStoryBarsOnly() {
    const ps = state.puzzleSession;
    if (!ps) return;
    const isDone = ps.idx >= ps.items.length;
    const stats = countStats(ps);
    const total = ps.items.length;
    const maxBtns = 5;
    const activeIdx = Math.min(ps.idx, Math.max(0, total - 1));
    const winStart = total <= maxBtns ? 0 : Math.max(0, Math.min(activeIdx - 2, total - maxBtns));
    const winEnd = Math.min(total, winStart + maxBtns);
    const storiesArr = [];
    for (let i = winStart; i < winEnd; i++) {
      const r = ps.results?.[i];
      const cls = [r === 'ok' ? 'ok' : r === 'skip' ? 'skip' : r === 'bad' ? 'bad' : '', (!isDone && i === ps.idx) ? 'cur' : ''].filter(Boolean).join(' ');
      storiesArr.push(`<button type="button" class="pz-story-btn${cls ? ` ${cls}` : ''}" data-pz-idx="${i}" title="Puzzle ${i + 1} / ${total}"><span class="pz-story-bar">${i + 1}</span></button>`);
    }
    const storiesHtml = storiesArr.join('');
    $('mPzStories').innerHTML = storiesHtml;
    $('dPzStories').innerHTML = storiesHtml;
    if ($('dPzCount')) $('dPzCount').textContent = `${Math.min(ps.idx + 1, total)} / ${total}`;
    for (const id of ['mPzPrev', 'dPzPrev']) if ($(id)) $(id).disabled = ps.idx <= 0;
    for (const id of ['mPzNext', 'dPzNext']) if ($(id)) $(id).disabled = ps.idx >= ps.items.length - 1;
    $('puzzleScorePill').textContent = stats.skip ? `✓ ${stats.ok} · ⏭ ${stats.skip} · ✗ ${stats.bad}` : `✓ ${stats.ok} · ✗ ${stats.bad}`;
    if (!isDone) {
      const nextLbl = ps.idx + 1 >= ps.items.length ? 'Finish →' : 'Next →';
      $('puzzleNextBtn').textContent = nextLbl;
      $('puzzleExpNextBtn').textContent = nextLbl;
    }
  }

  let puzzleStreamToken = 0;

  async function startStreamingPuzzleSession({ candidates = [], unscored = [], focusUser = '', title = '', returnTo = 'picker', maxOut = 15 } = {}) {
    const myToken = ++puzzleStreamToken;
    const seenFens = new Set();
    const queue = [...candidates];
    const unscoredQueue = [...unscored];
    let firstVerified = null;
    let firstFallback = null;
    let maiaSession = null;

    const pullNextGameCandidates = async () => {
      if (!unscoredQueue.length) return false;
      const it = unscoredQueue.shift();
      if (!maiaSession) maiaSession = await ensureSession();
      const avgElo = Math.max(600, Math.min(2600, Math.round(((it.g.white?.rating || 1200) + (it.g.black?.rating || 1200)) / 2)));
      const a = await analyzeGame(maiaSession, it.g.pgn, avgElo);
      if (myToken !== puzzleStreamToken) return false;
      if (it.ck) await saveCachedAnalysis(it.ck, a);
      const ext = extractPuzzlesFromAnalysis(a, { side: it.mySide, gameRef: it.ref, pgn: it.g.pgn, opp: it.opp, focusUser, timeClass: it.tc, maxPerGame: 3 });
      for (const c of ext) {
        if (c.fen && !seenFens.has(c.fen)) { seenFens.add(c.fen); queue.push(c); }
      }
      return true;
    };

    for (const c of queue) if (c.fen) seenFens.add(c.fen);

    // Phase 1: Find the VERY FIRST verified puzzle as fast as possible (~80ms warm, ~400ms cold!)
    while (!firstVerified && myToken === puzzleStreamToken) {
      if (!queue.length) {
        const added = await pullNextGameCandidates().catch(() => false);
        if (!added) break;
        continue;
      }
      const cand = queue.shift();
      if (!firstFallback) firstFallback = cand;
      try {
        const ok = await verifyPuzzleWithStockfish(cand, { nodes: 20000 });
        if (myToken !== puzzleStreamToken) return;
        if (ok) firstVerified = ok;
      } catch (_) {
        firstVerified = cand;
      }
    }

    if (myToken !== puzzleStreamToken) return;
    const starter = firstVerified || firstFallback;
    if (!starter) {
      state.analyseSub = returnTo === 'summary' && state.analysis ? 'summary' : 'picker';
      syncViews();
      showToast('No tactical puzzles found in these games — nice play!', '#81b64c');
      return;
    }

    startPuzzleSession([starter], { title, returnTo });
    const ps = state.puzzleSession;

    // Phase 2: Stream remaining puzzles silently in background while user solves puzzle #1!
    (async () => {
      while (myToken === puzzleStreamToken && state.puzzleSession === ps && ps.items.length < maxOut) {
        if (!queue.length) {
          if (!unscoredQueue.length) break;
          await new Promise((r) => setTimeout(r, 20));
          if (myToken !== puzzleStreamToken || state.puzzleSession !== ps) return;
          const added = await pullNextGameCandidates().catch(() => false);
          if (!added) break;
          continue;
        }
        const cand = queue.shift();
        await new Promise((r) => setTimeout(r, 15));
        if (myToken !== puzzleStreamToken || state.puzzleSession !== ps) return;
        try {
          const ok = await verifyPuzzleWithStockfish(cand, { nodes: 20000 });
          if (myToken !== puzzleStreamToken || state.puzzleSession !== ps) return;
          if (ok) {
            ps.items.push(ok);
            ps.results.push(null);
            ps.solveTimes.push(null);
            renderStoryBarsOnly();
          }
        } catch (_) {}
      }
    })();
  }

  async function startFromProfile(source, games, focusUser) {
    if (!games?.length) { showToast('Load games first to practice mistakes', '#f7c631'); return; }
    const focusLow = (focusUser || '').toLowerCase();
    const puzzles = [];
    const unscored = [];

    for (const g of games.slice(0, 120)) {
      const ref = source === 'lichess' ? { type: 'lichess', id: g.id } : chesscomRefFromUrl(g.url);
      const ck = getGameCacheKey(ref, g.pgn);
      const a = ck ? await getCachedAnalysis(ck) : null;
      const mySide = focusLow && g.black?.username?.toLowerCase() === focusLow ? 'b' : 'w';
      const opp = mySide === 'w' ? g.black?.username : g.white?.username;
      const tc = source === 'lichess' ? g.speed : g.timeClass;
      if (a) {
        puzzles.push(...extractPuzzlesFromAnalysis(a, { side: mySide, gameRef: ref, pgn: g.pgn, opp, focusUser, timeClass: tc, maxPerGame: 3 }));
      } else if (g.pgn && unscored.length < 6) {
        unscored.push({ g, ref, ck, mySide, opp, tc });
      }
      if (puzzles.length >= 30) break;
    }

    cancelBgAccuracyQueue();
    if (!puzzles.length && unscored.length) {
      state.mode = 'analyse'; state.analyseSub = 'loading';
      $('loadingText').textContent = 'Finding your first puzzle...';
      syncViews();
    }
    puzzles.sort((a, b) => b.priority - a.priority);
    const title = focusUser ? `${focusUser}'s games` : 'filtered games';
    await startStreamingPuzzleSession({
      candidates: puzzles.slice(0, 26),
      unscored: puzzles.length >= 8 ? [] : unscored,
      focusUser, title, returnTo: 'picker', maxOut: 15,
    });
  }

  async function startFromCurrentAnalysis() {
    if (!state.analysis) return;
    const focusLow = (state.focusUsername || '').toLowerCase();
    const meta = state.analysis.meta || {};
    let side = null;
    if (focusLow && meta.white?.toLowerCase() === focusLow) side = 'w';
    else if (focusLow && meta.black?.toLowerCase() === focusLow) side = 'b';
    const pgn = sessionStorage.getItem('lichess_me_last_pgn') || '';
    const raw = extractPuzzlesFromAnalysis(state.analysis, {
      side, gameRef: state.activeGameRef, pgn, focusUser: state.focusUsername, maxPerGame: 8,
    });
    await startStreamingPuzzleSession({
      candidates: raw,
      title: `${meta.white || 'White'} vs ${meta.black || 'Black'}`,
      returnTo: 'summary',
      maxOut: 8,
    });
  }

  function exitPuzzles() {
    puzzleStreamToken++;
    clearTimers();
    const ret = state.puzzleSession?.returnTo || 'picker';
    state.puzzleSession = null;
    if (ret === 'summary' && state.analysis) { state.analyseSub = 'summary'; syncViews(); }
    else { state.analyseSub = 'picker'; syncViews(); }
  }

  $('puzzleBackBtn').addEventListener('click', exitPuzzles);
  $('puzzleDoneBackBtn').addEventListener('click', exitPuzzles);
  $('puzzleRetryBtn').addEventListener('click', () => {
    const ps = state.puzzleSession;
    if (!ps?.items?.length) return;
    ps.solved = 0; ps.failed = 0; ps.results = new Array(ps.items.length).fill(null);
    ps.solveTimes = new Array(ps.items.length).fill(null);
    loadPuzzleAt(0);
  });
  $('puzzleHintBtn').addEventListener('click', () => {
    const ps = state.puzzleSession;
    if (!ps || ps.status !== 'asking') return;
    ps.hinted = true;
    renderPuzzleBoard();
    renderPuzzlePanel();
  });
  $('puzzleRevealBtn').addEventListener('click', revealBestMove);
  $('puzzleExploreAskBtn').addEventListener('click', () => enterPuzzleExplore());
  $('puzzleExploreBtn').addEventListener('click', () => enterPuzzleExplore());
  $('puzzleExpUndoBtn').addEventListener('click', () => {
    const ps = state.puzzleSession;
    if (!ps || ps.status !== 'explore' || (ps.exploreHistory?.length || 0) <= 1) return;
    ps.exploreHistory.pop();
    ps.selectedSq = null;
    refreshExploreEval(ps);
  });
  $('puzzleExpRedoBtn').addEventListener('click', () => {
    const ps = state.puzzleSession;
    if (!ps) return;
    loadPuzzleAt(ps.idx);
  });
  $('puzzleExpNextBtn').addEventListener('click', () => {
    const ps = state.puzzleSession;
    if (!ps) return;
    loadPuzzleAt(ps.idx + 1);
  });
  $('puzzleSkipBtn').addEventListener('click', () => {
    const ps = state.puzzleSession;
    if (!ps) return;
    if (!ps.hadMistake && ps.results[ps.idx] !== 'ok') ps.results[ps.idx] = 'skip';
    loadPuzzleAt(ps.idx + 1);
  });
  $('puzzleNextBtn').addEventListener('click', () => {
    const ps = state.puzzleSession;
    if (!ps) return;
    loadPuzzleAt(ps.idx + 1);
  });
  for (const id of ['mPzStories', 'dPzStories']) {
    $(id).addEventListener('click', (e) => {
      const btn = e.target.closest?.('[data-pz-idx]');
      if (!btn || !state.puzzleSession) return;
      const idx = Number(btn.dataset.pzIdx);
      if (Number.isFinite(idx) && idx >= 0 && idx < state.puzzleSession.items.length) {
        loadPuzzleAt(idx);
      }
    });
  }
  for (const id of ['mPzPrev', 'dPzPrev']) {
    $(id).addEventListener('click', () => {
      const ps = state.puzzleSession;
      if (ps && ps.idx > 0) loadPuzzleAt(ps.idx - 1);
    });
  }
  for (const id of ['mPzNext', 'dPzNext']) {
    $(id).addEventListener('click', () => {
      const ps = state.puzzleSession;
      if (!ps || ps.idx >= ps.items.length - 1) return;
      if (!ps.hadMistake && ps.results[ps.idx] == null) ps.results[ps.idx] = 'skip';
      loadPuzzleAt(ps.idx + 1);
    });
  }
  $('puzzleOpenGameBtn').addEventListener('click', async () => {
    const p = currentPuzzle();
    if (!p?.pgn) return;
    clearTimers();
    state.puzzleSession = null;
    await getReview().reviewPgn(p.pgn, {
      focusUser: p.focusUser || state.focusUsername,
      autoFlip: true,
      jumpPly: p.ply,
      gameRef: p.gameRef || { type: 'pgn' },
    });
  });

  return {
    renderPuzzleBoard,
    renderPuzzlePanel,
    startFromProfile,
    startFromCurrentAnalysis,
    exitPuzzles,
    stopTimers: clearTimers,
    handleKey(e) {
      const ps = state.puzzleSession;
      if (!ps) return false;
      if (e.key === 'h' || e.key === 'H') { $('puzzleHintBtn').click(); return true; }
      if ((e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowRight') && (ps.status === 'solved' || ps.status === 'revealed')) {
        e.preventDefault();
        $('puzzleNextBtn').click();
        return true;
      }
      return false;
    },
  };
}
