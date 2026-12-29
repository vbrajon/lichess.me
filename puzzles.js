import { Chess } from 'https://cdn.jsdelivr.net/npm/chess.js@1.1.0/+esm';
import {
  CLASSIFICATIONS, analyzeGame, getGameCacheKey, getCachedAnalysis, saveCachedAnalysis,
} from '/analyzer.js';
import {
  playChessSound, soundForSan, updateEvalBar, computeCapturedFromFen,
  renderCapturedHtml, applyPlayerBars, renderBoard, openPromoPicker, formatClockSec,
} from '/board.js';
import { chesscomRefFromUrl, shortOpeningName } from '/insights.js';
import { verifyPuzzleWithStockfish, isAcceptableFollowUp } from '/stockfish.js';

const PHASE_LABEL = { opening: 'Early', middlegame: 'Mid', endgame: 'Late' };
const TC_ICON = {
  bullet: `<svg width="11" height="11" viewBox="0 0 24 24" fill="#e5a93c"><path d="M5 17l7-11 7 11H5z"/></svg>`,
  blitz: `<svg width="11" height="11" viewBox="0 0 24 24" fill="#f7c631"><path d="M13 2L4.5 13.5H11L10 22l8.5-11.5H12.5L13 2z"/></svg>`,
  rapid: `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#81b64c" stroke-width="2.6" stroke-linecap="round"><circle cx="12" cy="13" r="7.5"/><path d="M12 13l3-3M9.5 3h5"/></svg>`,
};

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

  function clearTimers() {
    if (wrongTimer) { clearTimeout(wrongTimer); wrongTimer = null; }
    if (replyTimer) { clearTimeout(replyTimer); replyTimer = null; }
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

  function renderPuzzleBoard() {
    const ps = state.puzzleSession;
    const p = currentPuzzle();
    if (!ps || !p) return;

    const step = activeStep(ps, p);
    const solvedOrRevealed = ps.status === 'solved' || ps.status === 'revealed';
    const comparingBlunder = solvedOrRevealed && ps.compareMode === 'blunder' && p.fenAfterBlunder;
    const pvIdx = solvedOrRevealed && ps.compareMode === 'pv' ? ps.pvViewIdx : -1;
    const pvFrame = pvIdx >= 0 ? ps.pvFrames?.[pvIdx] : null;

    const showFen = comparingBlunder ? p.fenAfterBlunder
      : (pvFrame ? pvFrame.fen : (ps.displayFen || step.fen || p.fen));
    const cap = computeCapturedFromFen(showFen);
    const turn = showFen.split(' ')[1] || p.side;

    applyPlayerBars($, state, {
      name: p.whiteName, elo: p.whiteElo ? `(${p.whiteElo})` : '',
      capHtml: renderCapturedHtml(cap.byWhite, cap.diff > 0 ? cap.diff : 0, 'b'),
      result: '—', won: false, clkSec: null, clockActive: turn === 'w',
      avatar: null, initial: p.whiteName[0]?.toUpperCase() || 'W',
    }, {
      name: p.blackName, elo: p.blackElo ? `(${p.blackElo})` : '',
      capHtml: renderCapturedHtml(cap.byBlack, cap.diff < 0 ? -cap.diff : 0, 'w'),
      result: '—', won: false, clkSec: null, clockActive: turn === 'b',
      avatar: null, initial: p.blackName[0]?.toUpperCase() || 'B',
    });

    const showWin = comparingBlunder ? (p.whiteWinAfter ?? 50) : (p.whiteWinBefore ?? 50);
    const showEvalTxt = comparingBlunder ? (p.evalAfter || '0.0') : (p.evalBefore || '0.0');
    const pct = Math.max(4, Math.min(96, showWin));

    $('evalBar').style.visibility = solvedOrRevealed ? '' : 'hidden';
    $('mPzEvEdge').classList.toggle('off', !solvedOrRevealed);
    $('mPzEvFill').style.width = `${pct.toFixed(1)}%`;
    if (solvedOrRevealed) updateEvalBar($, state, showWin, showEvalTxt);

    let tintSquares = null, tintColor = 'rgba(247, 212, 64, 0.36)', badge = null, arrow = null;
    if (comparingBlunder) {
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
      const c = ps.status === 'blunder_repeat' ? CLASSIFICATIONS.blunder : CLASSIFICATIONS.mistake;
      tintSquares = ps.lastTry ? [ps.lastTry.from, ps.lastTry.to] : null;
      tintColor = c.squareTint;
      if (ps.lastTry) badge = { sq: ps.lastTry.to, bg: c.bg, iconSvg: c.iconSvg };
    } else if (solvedOrRevealed) {
      const mvFrom = ps.lastTry?.from || step.bestUci.slice(0, 2);
      const mvTo = ps.lastTry?.to || step.bestUci.slice(2, 4);
      tintSquares = [mvFrom, mvTo];
      tintColor = 'rgba(129, 182, 76, 0.42)';
      badge = { sq: mvTo, bg: CLASSIFICATIONS.best.bg, iconSvg: CLASSIFICATIONS.best.iconSvg };
      arrow = { from: step.bestUci.slice(0, 2), to: step.bestUci.slice(2, 4), color: '#81b64c' };
    }

    renderBoard($, state, {
      fen: showFen,
      selectedSq: ps.status === 'asking' ? ps.selectedSq : null,
      tintSquares,
      tintColor,
      badge,
      arrow,
      showCheck: true,
      interactive: ps.status === 'asking',
      onSquareClick: handlePuzzleSquareClick,
    });
  }

  function renderPuzzlePanel() {
    const ps = state.puzzleSession;
    if (!ps) return;
    const isDone = ps.idx >= ps.items.length;
    $('puzzleActiveWrap').classList.toggle('hidden', isDone);
    $('puzzleDoneWrap').classList.toggle('hidden', !isDone);

    const storiesHtml = ps.items.map((_, i) => {
      const r = ps.results?.[i];
      const cls = r === 'ok' ? 'ok' : r === 'bad' ? 'bad' : (!isDone && i === ps.idx ? 'cur' : '');
      return `<span class="${cls}"></span>`;
    }).join('');
    $('mPzStories').innerHTML = storiesHtml;
    $('dPzStories').innerHTML = storiesHtml;
    $('puzzleScorePill').textContent = `✓ ${ps.solved} · ✗ ${ps.failed}`;

    if (isDone) {
      const pct = ps.items.length ? Math.round((ps.solved / ps.items.length) * 100) : 0;
      $('puzzleDoneScore').textContent = `${ps.solved} / ${ps.items.length} solved (${pct}%)`;
      const byPh = { opening: [0, 0], middlegame: [0, 0], endgame: [0, 0] };
      ps.items.forEach((it, i) => {
        const b = byPh[it.phase]; if (!b) return;
        b[1]++; if (ps.results?.[i] === 'ok') b[0]++;
      });
      const phParts = Object.entries(byPh).filter(([, [, t]]) => t > 0).map(([k, [ok, t]]) => `${PHASE_LABEL[k]} ${ok}/${t}`);
      $('puzzleDonePhases').textContent = phParts.join(' · ');
      $('puzzleDoneSub').textContent = ps.title ? `From ${ps.title}` : 'Your real game mistakes';
      return;
    }

    const p = ps.items[ps.idx];
    const step = activeStep(ps, p);
    const totalSteps = p.steps?.length || 1;
    const oppPrefix = `${p.prevMoveNumber}${p.side === 'w' ? '...' : '.'} `;
    const solvedOrRevealed = ps.status === 'solved' || ps.status === 'revealed';
    const comparingBlunder = solvedOrRevealed && ps.compareMode === 'blunder';

    // V4 Header metadata (Opening · Phase · m.X  |  Material  ⚡ Clock)
    const phaseTxt = PHASE_LABEL[p.phase] || 'Mid';
    const openTxt = p.opening || 'Standard';
    const moveTxt = `m.${p.moveNumber}`;
    const matTxt = p.myMatDiff > 0 ? `+${p.myMatDiff}` : p.myMatDiff < 0 ? `−${Math.abs(p.myMatDiff)}` : 'Equal';
    const matCls = `pz-mat ${p.myMatDiff < 0 ? 'neg' : p.myMatDiff === 0 ? 'eq' : ''}`;
    const hasClk = Number.isFinite(p.myClkSec) && p.myClkSec >= 0;
    const tcIco = TC_ICON[p.timeClass] || '';
    const clkHtml = hasClk ? `${tcIco}${formatClockSec(p.myClkSec)}` : (p.timeClass ? `${tcIco}${p.timeClass[0].toUpperCase()}${p.timeClass.slice(1)}` : '');
    const clkLow = hasClk && p.myClkSec <= 30;

    for (const pref of ['m', 'd']) {
      $(`${pref}PzOpening`).textContent = openTxt;
      $(`${pref}PzPhase`).textContent = phaseTxt;
      $(`${pref}PzMove`).textContent = moveTxt;
      const mEl = $(`${pref}PzMat`);
      mEl.textContent = matTxt; mEl.className = matCls;
      const cEl = $(`${pref}PzClk`);
      cEl.innerHTML = clkHtml; cEl.className = `pz-clk${clkLow ? ' low' : ''}`;
      cEl.classList.toggle('hidden', !clkHtml);
    }

    // Step capsule bars
    let barsHtml = '';
    for (let i = 0; i < totalSteps; i++) {
      const done = solvedOrRevealed || i < ps.stepIdx;
      const cur = !done && i === ps.stepIdx;
      barsHtml += `<span class="${done ? 'done' : cur ? 'cur' : ''}"></span>`;
    }
    $('puzzleStepDots').innerHTML = barsHtml;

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

    const tcLabel = p.timeClass ? `${p.timeClass[0].toUpperCase()}${p.timeClass.slice(1)}` : '';
    const clkSub = hasClk ? ` (${formatClockSec(p.myClkSec)} left)` : '';
    const vsContext = `vs <b>${escapeHtml(p.opp)}</b>${tcLabel ? ` · ${tcLabel}${clkSub}` : ''}${totalSteps > 1 ? ` · ${totalSteps}-move tactic` : ''}`;
    const playedTag = `${p.playedSan}${p.kind === 'blunder' ? '??' : ''}`;

    if (ps.status === 'asking') {
      if (ps.stepIdx > 0) {
        kicker.className = 'pz-kicker ok';
        kickerTxt.textContent = `Step ${ps.stepIdx + 1} of ${totalSteps}`;
        titleEl.textContent = ps.lastOppMove ? `Opponent played ${ps.lastOppMove.san}` : 'Finish the tactic';
        subEl.innerHTML = `Finish the tactic · ${vsContext}`;
        tickerEl.innerHTML = `<span class="pz-mv num">${p.moveNumber}.</span>`
          + ps.playedLine.map((s, idx) => `<span class="pz-mv ${idx % 2 === 0 ? 'ok' : 'cur'}">${escapeHtml(s)}</span>`).join('')
          + `<span class="pz-mv ask">?</span>`;
      } else {
        kicker.className = `pz-kicker ${p.kind === 'opportunity' ? 'opp' : 'blunder'}`;
        kickerTxt.textContent = p.kind === 'opportunity'
          ? (p.phase === 'opening' ? 'Opening punish' : 'Missed opportunity')
          : 'Your blunder';
        titleEl.textContent = p.kind === 'opportunity' && p.prevSan
          ? `Punish ${oppPrefix}${p.prevSan}`
          : 'Find the best move';
        subEl.innerHTML = vsContext;
        tickerEl.innerHTML = p.prevSan
          ? `<span class="pz-mv num">${p.prevMoveNumber}.</span><span class="pz-mv">…</span><span class="pz-mv cur">${escapeHtml(p.prevSan)}</span><span class="pz-mv ask">?</span>`
          : `<span class="pz-mv num">${p.moveNumber}.</span><span class="pz-mv ask">?</span>`;
      }
    } else if (ps.status === 'stepping') {
      kicker.className = 'pz-kicker ok';
      kickerTxt.textContent = `Step ${ps.stepIdx + 1} of ${totalSteps}`;
      titleEl.textContent = `${ps.lastTry?.san || ''} — nice!`;
      subEl.textContent = 'Opponent is replying…';
      tickerEl.innerHTML = `<span class="pz-mv num">${p.moveNumber}.</span>`
        + ps.playedLine.map((s, idx) => `<span class="pz-mv ${idx % 2 === 0 ? 'ok' : 'cur'}">${escapeHtml(s)}</span>`).join('');
    } else if (ps.status === 'blunder_repeat') {
      kicker.className = 'pz-kicker err';
      kickerTxt.textContent = 'Your game blunder!';
      titleEl.textContent = `You played ${playedTag} in game`;
      subEl.innerHTML = `Lost <span class="pz-bad">${escapeHtml(p.evalBefore)} → ${escapeHtml(p.evalAfter)}</span> — try another idea`;
      tickerEl.innerHTML = `<span class="pz-mv num">${p.moveNumber}.</span>${p.prevSan ? `<span class="pz-mv">${escapeHtml(p.prevSan)}</span>` : ''}<span class="pz-mv bad">${escapeHtml(playedTag)}</span><span class="pz-mv ask">Retry</span>`;
    } else if (ps.status === 'wrong') {
      kicker.className = 'pz-kicker warn';
      kickerTxt.textContent = 'Not quite';
      titleEl.textContent = 'Try another move';
      subEl.innerHTML = `<b>${escapeHtml(ps.lastTry?.san || '')}</b> isn't strongest · ${vsContext}`;
      tickerEl.innerHTML = `<span class="pz-mv num">${p.moveNumber}.</span><span class="pz-mv bad">${escapeHtml(ps.lastTry?.san || '')}</span><span class="pz-mv ask">Retry</span>`;
    } else if (solvedOrRevealed) {
      kicker.className = 'pz-kicker ok';
      kickerTxt.textContent = ps.status === 'solved'
        ? (totalSteps > 1 ? `Solved · ${totalSteps}/${totalSteps}` : 'Solved')
        : 'Solution';
      const bestShown = ps.status === 'solved' ? (ps.lastTry?.san || step.bestSan) : step.bestSan;
      titleEl.textContent = comparingBlunder ? `Your move: ${playedTag}` : `Best: ${bestShown}`;
      subEl.innerHTML = comparingBlunder
        ? `Your game move <span class="pz-bad">${escapeHtml(playedTag)} (${escapeHtml(p.evalAfter)})</span> · tap a move to compare`
        : `Saved <span class="pz-good">${escapeHtml(p.evalBefore)}</span> vs <span class="pz-bad">${escapeHtml(playedTag)} (${escapeHtml(p.evalAfter)})</span> · vs <b>${escapeHtml(p.opp)}</b>`;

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
    }

    $('puzzleAskActions').classList.toggle('hidden', solvedOrRevealed);
    $('puzzleSolvedActions').classList.toggle('hidden', !solvedOrRevealed);
    $('puzzleHintBtn').disabled = ps.hinted || ps.status === 'stepping';
    $('puzzleOpenGameBtn').classList.toggle('hidden', !p.pgn);
    $('puzzleNextBtn').textContent = ps.idx + 1 >= ps.items.length ? 'Finish →' : 'Next →';
  }

  function loadPuzzleAt(idx) {
    clearTimers();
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
    ps.hinted = false;
    ps.hadMistake = false;
    ps.compareMode = 'pv';
    ps.pvViewIdx = 0;
    const p = currentPuzzle();
    ps.pvFrames = p ? buildPvFrames(p.fen, p.pvUci?.length ? p.pvUci : [p.bestUci], 5) : [];
    if (p) {
      state.flipped = p.side === 'b';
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
    ps.lastTry = { from: mv.from, to: mv.to, san: mv.san, uci };
    playChessSound(state, soundForSan(mv.san));

    const isExactBest = uci === step.bestUci;
    let isAccepted = isExactBest || chess.isCheckmate();
    if (!isAccepted && ps.stepIdx === 0 && p.acceptedUcis?.has(uci)) {
      isAccepted = true;
    } else if (!isAccepted && ps.stepIdx > 0) {
      isAccepted = await isAcceptableFollowUp(step.fen, uci, p.side, step.bestUci);
      if (state.puzzleSession !== ps || ps.idx >= ps.items.length) return;
    }

    if (isAccepted) {
      ps.playedLine.push(mv.san);
      if (isExactBest && !chess.isCheckmate() && ps.stepIdx + 1 < totalSteps && step.oppReply) {
        ps.status = 'stepping';
        renderPuzzleBoard();
        renderPuzzlePanel();
        clearTimers();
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

      ps.status = 'solved';
      ps.compareMode = 'pv';
      ps.pvViewIdx = Math.max(0, Math.min((ps.pvFrames?.length || 1) - 1, ps.playedLine.length - 1));
      if (!ps.hadMistake) { ps.solved++; ps.results[ps.idx] = 'ok'; }
      else if (!ps.results[ps.idx]) ps.results[ps.idx] = 'bad';
      renderPuzzleBoard();
      renderPuzzlePanel();
      return;
    }

    if (!ps.hadMistake) { ps.hadMistake = true; ps.failed++; ps.results[ps.idx] = 'bad'; }
    ps.status = ps.stepIdx === 0 && uci === p.playedUci ? 'blunder_repeat' : 'wrong';
    renderPuzzleBoard();
    renderPuzzlePanel();

    clearTimers();
    wrongTimer = setTimeout(() => {
      if (state.puzzleSession !== ps || ps.idx >= ps.items.length) return;
      if (ps.status !== 'wrong' && ps.status !== 'blunder_repeat') return;
      ps.status = 'asking';
      ps.displayFen = step.fen;
      ps.lastTry = null;
      renderPuzzleBoard();
      renderPuzzlePanel();
    }, 950);
  }

  function handlePuzzleSquareClick(sq) {
    const ps = state.puzzleSession;
    const p = currentPuzzle();
    if (!ps || !p || ps.status !== 'asking') return;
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
    const step = activeStep(ps, p);
    if (!ps.hadMistake) { ps.hadMistake = true; ps.failed++; ps.results[ps.idx] = 'bad'; }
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
      status: 'asking', selectedSq: null, displayFen: null, lastTry: null, lastOppMove: null,
      playedLine: [], hinted: false, hadMistake: false, compareMode: 'pv', pvViewIdx: 0, pvFrames: [],
    };
    state.mode = 'analyse';
    state.analyseSub = 'puzzle';
    syncViews();
    loadPuzzleAt(0);
    return true;
  }

  async function verifyPuzzleBatch(candidates, maxOut = 15) {
    const verified = [];
    try {
      for (const cand of candidates) {
        const ok = await verifyPuzzleWithStockfish(cand, { nodes: 20000 });
        if (ok) verified.push(ok);
        if (verified.length >= maxOut) break;
      }
    } catch (_) {}
    return verified.length ? verified : candidates.slice(0, maxOut);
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

    if (!puzzles.length && unscored.length) {
      cancelBgAccuracyQueue();
      state.mode = 'analyse'; state.analyseSub = 'loading';
      $('loadingText').textContent = `Finding puzzles in ${unscored.length} games...`;
      syncViews();
      try {
        const session = await ensureSession();
        for (const it of unscored) {
          const avgElo = Math.max(600, Math.min(2600, Math.round(((it.g.white?.rating || 1200) + (it.g.black?.rating || 1200)) / 2)));
          const a = await analyzeGame(session, it.g.pgn, avgElo);
          if (it.ck) await saveCachedAnalysis(it.ck, a);
          puzzles.push(...extractPuzzlesFromAnalysis(a, { side: it.mySide, gameRef: it.ref, pgn: it.g.pgn, opp: it.opp, focusUser, timeClass: it.tc, maxPerGame: 3 }));
          if (puzzles.length >= 16) break;
        }
      } catch (err) {
        showToast(err.message, '#fa412d');
      }
    }

    if (!puzzles.length) {
      state.analyseSub = 'picker'; syncViews();
      showToast('No tactical puzzles found in these games — nice play!', '#81b64c');
      return;
    }

    puzzles.sort((a, b) => b.priority - a.priority);
    const finalList = await verifyPuzzleBatch(puzzles.slice(0, 26), 15);
    const title = focusUser ? `${focusUser}'s games` : 'filtered games';
    startPuzzleSession(finalList, { title, returnTo: 'picker' });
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
    const items = await verifyPuzzleBatch(raw, 8);
    startPuzzleSession(items, { title: `${meta.white || 'White'} vs ${meta.black || 'Black'}`, returnTo: 'summary' });
  }

  function exitPuzzles() {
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
  $('puzzleSkipBtn').addEventListener('click', () => {
    const ps = state.puzzleSession;
    if (!ps) return;
    if (!ps.hadMistake) { ps.failed++; ps.results[ps.idx] = 'bad'; }
    loadPuzzleAt(ps.idx + 1);
  });
  $('puzzleNextBtn').addEventListener('click', () => {
    const ps = state.puzzleSession;
    if (!ps) return;
    loadPuzzleAt(ps.idx + 1);
  });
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
