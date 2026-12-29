import { Chess } from 'https://cdn.jsdelivr.net/npm/chess.js@1.1.0/+esm';
import {
  CLASSIFICATIONS, analyzeGame, getGameCacheKey, getCachedAnalysis, saveCachedAnalysis,
} from '/analyzer.js';
import {
  playChessSound, soundForSan, updateEvalBar, computeCapturedFromFen,
  renderCapturedHtml, applyPlayerBars, renderBoard, openPromoPicker,
} from '/board.js';
import { chesscomRefFromUrl, shortOpeningName } from '/insights.js';
import { verifyPuzzleWithStockfish } from '/stockfish.js';

export function extractPuzzlesFromAnalysis(analysis, {
  side = null, gameRef = null, pgn = '', opp = '', focusUser = '', maxPerGame = 2,
} = {}) {
  if (!analysis?.moves?.length || !analysis?.positions?.length) return [];
  const out = [];
  const seenFen = new Set();

  for (const m of analysis.moves) {
    if (side && m.side !== side) continue;
    const clsKey = m.classification?.key;
    const isBlunderOrMiss = clsKey === 'blunder' || clsKey === 'miss';
    const isBigMistake = clsKey === 'mistake' && (m.winDrop || 0) >= 13;
    if (!isBlunderOrMiss && !isBigMistake) continue;
    if (!m.bestMoveUci || m.bestMoveUci === m.uci || m.bestMoveUci.length < 4) continue;

    const myWinBefore = m.side === 'w' ? m.whiteWinBefore : 100 - m.whiteWinBefore;
    const myWinAfter = m.side === 'w' ? m.whiteWinAfter : 100 - m.whiteWinAfter;
    // Skip dead-lost positions or already-crushing garbage time
    if (myWinBefore < 18 || myWinAfter > 88) continue;
    if (!m.fenBefore || seenFen.has(m.fenBefore)) continue;
    seenFen.add(m.fenBefore);

    const posBefore = analysis.positions[m.ply - 1];
    const accepted = new Set([m.bestMoveUci]);
    for (const tm of (posBefore?.topMoves || [])) {
      if (tm.uci && tm.uci !== m.uci && tm.prob >= 0.28) accepted.add(tm.uci);
    }

    const prevMove = m.ply >= 2 ? analysis.moves[m.ply - 2] : null;
    const oppName = opp || (m.side === 'w' ? analysis.meta?.black : analysis.meta?.white) || 'Opponent';
    const whiteName = analysis.meta?.white || 'White';
    const blackName = analysis.meta?.black || 'Black';

    out.push({
      fen: m.fenBefore,
      side: m.side,
      ply: m.ply,
      moveNumber: m.moveNumber,
      prevFrom: prevMove?.from || null,
      prevTo: prevMove?.to || null,
      playedUci: m.uci,
      playedSan: m.san,
      playedDrop: Math.round(m.winDrop || 0),
      playedCls: clsKey,
      bestUci: m.bestMoveUci,
      bestSan: m.bestMoveSan || m.bestMoveUci,
      pvSan: m.pvSan || [],
      pvUci: m.pvUci || [],
      sfVerified: Boolean(analysis.sfRefined),
      acceptedUcis: accepted,
      whiteWinBefore: m.whiteWinBefore,
      evalBefore: posBefore ? `${m.whiteWinBefore >= 50 ? '+' : ''}${((m.whiteWinBefore - 50) / 10).toFixed(1)}` : '0.0',
      evalAfter: m.evalText,
      opening: shortOpeningName((analysis.meta?.opening || '').replace(/^[A-E]\d{2}\s*·\s*/, '').split(':')[0].trim()),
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

  out.sort((a, b) => b.playedDrop - a.playedDrop);
  return out.slice(0, maxPerGame);
}

export function initPuzzles(ctx) {
  const { $, state, escapeHtml, showToast, ensureSession, syncViews, cancelBgAccuracyQueue, getReview } = ctx;

  let wrongTimer = null;

  function clearWrongTimer() {
    if (wrongTimer) { clearTimeout(wrongTimer); wrongTimer = null; }
  }

  function currentPuzzle() {
    const ps = state.puzzleSession;
    if (!ps || !ps.items.length || ps.idx >= ps.items.length) return null;
    return ps.items[ps.idx];
  }

  function renderPuzzleBoard() {
    const ps = state.puzzleSession;
    const p = currentPuzzle();
    if (!ps || !p) return;

    const showFen = ps.displayFen || p.fen;
    const cap = computeCapturedFromFen(showFen);
    const turn = showFen.split(' ')[1] || p.side;
    const solvedOrRevealed = ps.status === 'solved' || ps.status === 'revealed';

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

    $('evalBar').style.visibility = solvedOrRevealed ? '' : 'hidden';
    if (solvedOrRevealed) {
      updateEvalBar($, state, p.whiteWinBefore, p.evalBefore);
      $('mEvalBar').style.visibility = '';
    } else {
      $('mEvalBar').style.visibility = 'hidden';
    }

    // Mobile top strip (1-line status above board, exact same 96px slot → 0px layout shift)
    const sideWord = p.side === 'w' ? 'White' : 'Black';
    const clsInfo = solvedOrRevealed
      ? CLASSIFICATIONS.best
      : (ps.status === 'wrong' || ps.status === 'blunder_repeat' ? CLASSIFICATIONS.blunder : CLASSIFICATIONS.mistake);
    $('mStripBadge').style.background = clsInfo.bg;
    $('mStripBadge').innerHTML = clsInfo.iconSvg;
    $('mStripSan').textContent = `${sideWord} to move`;
    $('mStripBest').innerHTML = solvedOrRevealed
      ? `· Best: <b>${escapeHtml(p.bestSan)}</b>`
      : `· Avoid <b style="color:#ff8e80">${escapeHtml(p.playedSan)}??</b>`;
    $('mStripEvalPill').textContent = `${ps.idx + 1}/${ps.items.length}`;
    $('mStripEvalPill').className = 'eval-pill';
    $('mStripCounter').textContent = `✓ ${ps.solved}`;

    let tintSquares = null, tintColor = 'rgba(247, 212, 64, 0.36)', badge = null, arrow = null;
    if (ps.status === 'asking') {
      if (ps.hinted) {
        tintSquares = [p.bestUci.slice(0, 2)];
        tintColor = 'rgba(129, 182, 76, 0.55)';
      } else if (p.prevFrom && p.prevTo) {
        tintSquares = [p.prevFrom, p.prevTo];
      }
    } else if (ps.status === 'blunder_repeat' || ps.status === 'wrong') {
      const c = ps.status === 'blunder_repeat' ? CLASSIFICATIONS.blunder : CLASSIFICATIONS.mistake;
      tintSquares = ps.lastTry ? [ps.lastTry.from, ps.lastTry.to] : null;
      tintColor = c.squareTint;
      if (ps.lastTry) badge = { sq: ps.lastTry.to, bg: c.bg, iconSvg: c.iconSvg };
    } else if (solvedOrRevealed) {
      const mvFrom = ps.lastTry?.from || p.bestUci.slice(0, 2);
      const mvTo = ps.lastTry?.to || p.bestUci.slice(2, 4);
      tintSquares = [mvFrom, mvTo];
      tintColor = 'rgba(129, 182, 76, 0.42)';
      badge = { sq: mvTo, bg: CLASSIFICATIONS.best.bg, iconSvg: CLASSIFICATIONS.best.iconSvg };
      arrow = { from: p.bestUci.slice(0, 2), to: p.bestUci.slice(2, 4), color: '#81b64c' };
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

    if (isDone) {
      const pct = ps.items.length ? Math.round((ps.solved / ps.items.length) * 100) : 0;
      $('puzzleDoneScore').textContent = `${ps.solved} / ${ps.items.length} solved (${pct}%)`;
      $('puzzleDoneSub').textContent = ps.title ? `From ${ps.title}` : 'Your real game mistakes';
      return;
    }

    const p = ps.items[ps.idx];
    const sideWord = p.side === 'w' ? 'White' : 'Black';
    const numPrefix = `${p.moveNumber}${p.side === 'w' ? '.' : '...'} `;
    $('puzzleCounter').textContent = `${ps.idx + 1} / ${ps.items.length}`;
    $('puzzleScorePill').textContent = `✓ ${ps.solved} · ✗ ${ps.failed}`;
    $('puzzleMetaLine').textContent = `vs ${p.opp}${p.opening ? ` · ${p.opening}` : ''} · Move ${p.moveNumber}`;

    const banner = $('puzzleBanner');
    banner.className = 'puzzle-banner';
    const solvedOrRevealed = ps.status === 'solved' || ps.status === 'revealed';

    const lineHtml = p.pvSan?.length > 1 ? `<div class="pz-line">SF19 line: ${escapeHtml(p.pvSan.slice(0, 5).join(' '))}</div>` : '';
    if (ps.status === 'asking') {
      $('puzzlePromptTitle').textContent = `${sideWord} to move — find a better move`;
      $('puzzlePromptSub').innerHTML = `In the game you played <b>${escapeHtml(numPrefix + p.playedSan)}??</b> <span class="pz-drop">(−${p.playedDrop}% Win)</span>`;
    } else if (ps.status === 'blunder_repeat') {
      banner.classList.add('err');
      $('puzzlePromptTitle').textContent = `That was your blunder (${p.playedSan}??)`;
      $('puzzlePromptSub').textContent = `You lost ${p.playedDrop}% Win with that move — try another idea!`;
    } else if (ps.status === 'wrong') {
      banner.classList.add('warn');
      $('puzzlePromptTitle').textContent = `Not quite (${ps.lastTry?.san || ''})`;
      $('puzzlePromptSub').textContent = 'Try again or tap Hint to highlight the right piece.';
    } else if (ps.status === 'solved') {
      banner.classList.add('ok');
      const playedBest = ps.lastTry?.san || p.bestSan;
      $('puzzlePromptTitle').textContent = `✓ Great find! ${numPrefix}${playedBest}`;
      $('puzzlePromptSub').innerHTML = `Much better than <b>${escapeHtml(p.playedSan)}??</b> — saves ~<b>+${p.playedDrop}%</b> Win${playedBest !== p.bestSan ? ` (top: <b>${escapeHtml(p.bestSan)}</b>)` : ''}${lineHtml}`;
    } else if (ps.status === 'revealed') {
      banner.classList.add('ok');
      $('puzzlePromptTitle').textContent = `Best move: ${numPrefix}${p.bestSan}`;
      $('puzzlePromptSub').innerHTML = `In the game you played <b>${escapeHtml(p.playedSan)}??</b> (−${p.playedDrop}% Win)${lineHtml}`;
    }

    $('puzzleAskActions').classList.toggle('hidden', solvedOrRevealed);
    $('puzzleSolvedActions').classList.toggle('hidden', !solvedOrRevealed);
    $('puzzleHintBtn').disabled = ps.hinted;
    $('puzzleOpenGameBtn').classList.toggle('hidden', !p.pgn);
    $('puzzleNextBtn').textContent = ps.idx + 1 >= ps.items.length ? 'Finish →' : 'Next puzzle →';
  }

  function loadPuzzleAt(idx) {
    clearWrongTimer();
    const ps = state.puzzleSession;
    if (!ps) return;
    ps.idx = idx;
    ps.status = 'asking';
    ps.selectedSq = null;
    ps.displayFen = null;
    ps.lastTry = null;
    ps.hinted = false;
    ps.hadMistake = false;
    const p = currentPuzzle();
    if (p) {
      state.flipped = p.side === 'b';
      renderPuzzleBoard();
    } else {
      playChessSound(state, 'end');
    }
    renderPuzzlePanel();
  }

  function submitPuzzleMove(from, to, promotion = '') {
    const ps = state.puzzleSession;
    const p = currentPuzzle();
    if (!ps || !p || ps.status !== 'asking') return;
    const chess = new Chess(p.fen);
    let mv;
    try { mv = chess.move({ from, to, promotion: promotion || undefined }); }
    catch { return; }
    if (!mv) return;

    const uci = mv.from + mv.to + (mv.promotion || '');
    ps.selectedSq = null;
    ps.displayFen = chess.fen();
    ps.lastTry = { from: mv.from, to: mv.to, san: mv.san, uci };
    playChessSound(state, soundForSan(mv.san));

    if (p.acceptedUcis.has(uci) || chess.isCheckmate()) {
      ps.status = 'solved';
      if (!ps.hadMistake) ps.solved++;
      renderPuzzleBoard();
      renderPuzzlePanel();
      return;
    }

    if (!ps.hadMistake) { ps.hadMistake = true; ps.failed++; }
    ps.status = uci === p.playedUci ? 'blunder_repeat' : 'wrong';
    renderPuzzleBoard();
    renderPuzzlePanel();

    clearWrongTimer();
    wrongTimer = setTimeout(() => {
      if (state.puzzleSession !== ps || ps.idx >= ps.items.length) return;
      if (ps.status !== 'wrong' && ps.status !== 'blunder_repeat') return;
      ps.status = 'asking';
      ps.displayFen = null;
      ps.lastTry = null;
      renderPuzzleBoard();
      renderPuzzlePanel();
    }, 850);
  }

  function handlePuzzleSquareClick(sq) {
    const ps = state.puzzleSession;
    const p = currentPuzzle();
    if (!ps || !p || ps.status !== 'asking') return;
    const chess = new Chess(p.fen);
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
    clearWrongTimer();
    const ps = state.puzzleSession;
    const p = currentPuzzle();
    if (!ps || !p || ps.status === 'solved' || ps.status === 'revealed') return;
    if (!ps.hadMistake) { ps.hadMistake = true; ps.failed++; }
    const chess = new Chess(p.fen);
    try {
      const mv = chess.move({ from: p.bestUci.slice(0, 2), to: p.bestUci.slice(2, 4), promotion: p.bestUci[4] || undefined });
      if (mv) {
        ps.displayFen = chess.fen();
        ps.lastTry = { from: mv.from, to: mv.to, san: mv.san, uci: p.bestUci };
        playChessSound(state, soundForSan(mv.san));
      }
    } catch (_) {}
    ps.status = 'revealed';
    ps.selectedSq = null;
    renderPuzzleBoard();
    renderPuzzlePanel();
  }

  function startPuzzleSession(items, { title = '', returnTo = 'picker' } = {}) {
    if (!items?.length) { showToast('No blunder puzzles found for these games yet', '#f7c631'); return false; }
    cancelBgAccuracyQueue();
    state.puzzleSession = {
      items, title, returnTo, idx: 0, solved: 0, failed: 0,
      status: 'asking', selectedSq: null, displayFen: null, lastTry: null, hinted: false, hadMistake: false,
    };
    state.mode = 'analyse';
    state.analyseSub = 'puzzle';
    syncViews();
    loadPuzzleAt(0);
    return true;
  }

  async function startFromProfile(source, games, focusUser) {
    if (!games?.length) { showToast('Load games first to practice mistakes', '#f7c631'); return; }
    const focusLow = (focusUser || '').toLowerCase();
    const puzzles = [];
    const unscored = [];

    for (const g of games.slice(0, 100)) {
      const ref = source === 'lichess' ? { type: 'lichess', id: g.id } : chesscomRefFromUrl(g.url);
      const ck = getGameCacheKey(ref, g.pgn);
      const a = ck ? await getCachedAnalysis(ck) : null;
      const mySide = focusLow && g.black?.username?.toLowerCase() === focusLow ? 'b' : 'w';
      const opp = mySide === 'w' ? g.black?.username : g.white?.username;
      if (a) {
        puzzles.push(...extractPuzzlesFromAnalysis(a, { side: mySide, gameRef: ref, pgn: g.pgn, opp, focusUser, maxPerGame: 2 }));
      } else if (g.pgn && unscored.length < 5) {
        unscored.push({ g, ref, ck, mySide, opp });
      }
      if (puzzles.length >= 25) break;
    }

    // If no cached blunders yet, quickly analyze up to 5 visible games on the fly (~400 ms WebGPU!)
    if (!puzzles.length && unscored.length) {
      cancelBgAccuracyQueue();
      state.mode = 'analyse'; state.analyseSub = 'loading';
      $('loadingText').textContent = `Finding mistakes in ${unscored.length} games...`;
      syncViews();
      try {
        const session = await ensureSession();
        for (const it of unscored) {
          const avgElo = Math.max(600, Math.min(2600, Math.round(((it.g.white?.rating || 1200) + (it.g.black?.rating || 1200)) / 2)));
          const a = await analyzeGame(session, it.g.pgn, avgElo);
          if (it.ck) await saveCachedAnalysis(it.ck, a);
          puzzles.push(...extractPuzzlesFromAnalysis(a, { side: it.mySide, gameRef: it.ref, pgn: it.g.pgn, opp: it.opp, focusUser, maxPerGame: 2 }));
          if (puzzles.length >= 12) break;
        }
      } catch (err) {
        showToast(err.message, '#fa412d');
      }
    }

    if (!puzzles.length) {
      state.analyseSub = 'picker'; syncViews();
      showToast('No big blunders found in these games — nice play!', '#81b64c');
      return;
    }

    puzzles.sort((a, b) => b.playedDrop - a.playedDrop);
    // Verify top puzzles with Stockfish 19 (~20ms/puzzle) to drop Maia-3 hallucinations & attach PV lines!
    const candidates = puzzles.slice(0, 24);
    const verified = [];
    try {
      for (const cand of candidates) {
        const ok = await verifyPuzzleWithStockfish(cand, { nodes: 20000 });
        if (ok) verified.push(ok);
        if (verified.length >= 15) break;
      }
    } catch (_) {}
    const finalList = verified.length ? verified : candidates.slice(0, 15);
    const title = focusUser ? `${focusUser}'s games` : 'filtered games';
    startPuzzleSession(finalList, { title, returnTo: 'picker' });
  }

  function startFromCurrentAnalysis() {
    if (!state.analysis) return;
    const focusLow = (state.focusUsername || '').toLowerCase();
    const meta = state.analysis.meta || {};
    let side = null;
    if (focusLow && meta.white?.toLowerCase() === focusLow) side = 'w';
    else if (focusLow && meta.black?.toLowerCase() === focusLow) side = 'b';
    const pgn = sessionStorage.getItem('lichess_me_last_pgn') || '';
    const items = extractPuzzlesFromAnalysis(state.analysis, {
      side, gameRef: state.activeGameRef, pgn, focusUser: state.focusUsername, maxPerGame: 8,
    });
    startPuzzleSession(items, { title: `${meta.white || 'White'} vs ${meta.black || 'Black'}`, returnTo: 'summary' });
  }

  function exitPuzzles() {
    clearWrongTimer();
    const ret = state.puzzleSession?.returnTo || 'picker';
    state.puzzleSession = null;
    if (ret === 'summary' && state.analysis) { state.analyseSub = 'summary'; syncViews(); }
    else { state.analyseSub = 'picker'; syncViews(); }
  }

  // Bind controls
  $('puzzleBackBtn').addEventListener('click', exitPuzzles);
  $('puzzleDoneBackBtn').addEventListener('click', exitPuzzles);
  $('puzzleRetryBtn').addEventListener('click', () => {
    const ps = state.puzzleSession;
    if (!ps?.items?.length) return;
    ps.solved = 0; ps.failed = 0;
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
    if (!ps.hadMistake) ps.failed++;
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
    clearWrongTimer();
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
