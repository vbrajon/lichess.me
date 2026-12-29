import { Chess } from 'https://cdn.jsdelivr.net/npm/chess.js@1.1.0/+esm';
import {
  CLASSIFICATION_ORDER, classifyChessComStyle, computeAccuracy, formatEval,
} from '/analyzer.js';

const SF_WORKER_URL = '/engine/stockfish-19-lite-single.js';

// Official Lichess Win% curve from centipawns (White perspective)
export function cpToWhiteWinPct(cp) {
  const clamped = Math.max(-4000, Math.min(4000, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
}

export function formatSfEval(cp, mate, isCheckmate = false, turn = 'w') {
  if (isCheckmate) return turn === 'w' ? '-M0' : '+M0';
  if (mate !== null && mate !== undefined) {
    const abs = Math.abs(mate);
    return mate > 0 ? `+M${abs}` : `-M${abs}`;
  }
  const pawns = cp / 100;
  if (Math.abs(pawns) < 0.05) return '0.00';
  return (pawns > 0 ? '+' : '') + pawns.toFixed(2);
}

function uciPvToSan(fen, pvUci = [], maxPlies = 6) {
  if (!pvUci.length) return [];
  const out = [];
  try {
    const c = new Chess(fen);
    for (const u of pvUci.slice(0, maxPlies)) {
      if (!u || u.length < 4) break;
      const mv = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] || undefined });
      if (!mv) break;
      out.push(mv.san);
    }
  } catch (_) {}
  return out;
}

let sfWorker = null;
let sfReadyPromise = null;
let sfQueue = Promise.resolve();

function ensureStockfish() {
  if (sfReadyPromise) return sfReadyPromise;
  sfReadyPromise = new Promise((resolve, reject) => {
    try {
      const w = new Worker(SF_WORKER_URL);
      let stage = 'uci';
      const timer = setTimeout(() => {
        w.terminate();
        sfReadyPromise = null;
        reject(new Error('Stockfish init timeout'));
      }, 15000);
      const onMsg = (e) => {
        const s = String(e.data || '').trim();
        if (stage === 'uci' && s === 'uciok') {
          stage = 'ready';
          w.postMessage('setoption name Hash value 16');
          w.postMessage('isready');
        } else if (stage === 'ready' && s === 'readyok') {
          clearTimeout(timer);
          w.removeEventListener('message', onMsg);
          sfWorker = w;
          resolve(w);
        }
      };
      w.addEventListener('message', onMsg);
      w.addEventListener('error', (err) => {
        clearTimeout(timer);
        sfReadyPromise = null;
        reject(err?.message ? new Error(err.message) : new Error('Stockfish worker error'));
      });
      w.postMessage('uci');
    } catch (err) {
      sfReadyPromise = null;
      reject(err);
    }
  });
  return sfReadyPromise;
}

function runSerialized(fn) {
  const next = sfQueue.then(fn, fn);
  sfQueue = next.catch(() => {});
  return next;
}

export function evalFenWithStockfish(fen, { nodes = 18000 } = {}) {
  return runSerialized(async () => {
    const w = await ensureStockfish();
    const turn = (fen.split(' ')[1] || 'w');
    const sign = turn === 'w' ? 1 : -1;

    return new Promise((resolve) => {
      let exactInfo = null;
      let fallbackInfo = null;
      const parseLine = (s) => {
        const scoreM = s.match(/\bscore\s+(cp|mate)\s+(-?\d+)/);
        if (!scoreM) return null;
        const kind = scoreM[1];
        const rawVal = parseInt(scoreM[2], 10);
        const pvM = s.match(/\bpv\s+(.+)$/);
        const pvUci = pvM ? pvM[1].trim().split(/\s+/) : [];
        const depthM = s.match(/\bdepth\s+(\d+)/);
        const bound = s.includes('upperbound') || s.includes('lowerbound');
        return { kind, rawVal, pvUci, depth: depthM ? parseInt(depthM[1], 10) : 0, bound };
      };
      const onMsg = (e) => {
        const s = String(e.data || '').trim();
        if (s.startsWith('info ') && s.includes(' score ')) {
          const parsed = parseLine(s);
          if (parsed) {
            fallbackInfo = parsed;
            if (!parsed.bound) exactInfo = parsed;
          }
        } else if (s.startsWith('bestmove ')) {
          w.removeEventListener('message', onMsg);
          const bm = s.split(/\s+/)[1] || '';
          const bestMoveUci = bm && bm !== '(none)' ? bm : '';
          const info = exactInfo || fallbackInfo;
          let cp = 0, mate = null, winW = 50;
          if (info?.kind === 'mate') {
            mate = info.rawVal * sign; // White perspective: +M white mates, -M black mates
            winW = mate > 0 ? 100 : (mate < 0 ? 0 : (turn === 'w' ? 0 : 100));
            cp = mate > 0 ? 3000 : -3000;
          } else if (info) {
            cp = info.rawVal * sign;
            winW = cpToWhiteWinPct(cp);
          }
          const pvUci = info?.pvUci?.length ? info.pvUci : (bestMoveUci ? [bestMoveUci] : []);
          const pvSan = uciPvToSan(fen, pvUci, 6);
          resolve({
            cp,
            mate,
            winW,
            evalText: formatSfEval(cp, mate, false, turn),
            bestMoveUci: bestMoveUci || pvUci[0] || '',
            bestMoveSan: pvSan[0] || '',
            pvUci: pvUci.slice(0, 6),
            pvSan,
            depth: info?.depth || 0,
          });
        }
      };
      w.addEventListener('message', onMsg);
      w.postMessage(`position fen ${fen}`);
      w.postMessage(`go nodes ${nodes}`);
    });
  });
}

/**
 * Pass 2: Silently refines a Maia-3 analysis with Stockfish 19 Lite Single WASM.
 * Walks positions backward (transposition table reuse), skips book & forced moves,
 * preserves Maia-3 human probabilities for Brilliant/Great/Tricky, and adds exact PV lines.
 */
export async function refineAnalysisWithStockfish(analysis, {
  nodes = 18000,
  shouldAbort = null,
} = {}) {
  if (!analysis || analysis.sfRefined || !analysis.moves?.length) return analysis;
  const N = analysis.positions.length;
  const moves = analysis.moves;

  // Determine where opening book ends (keep last book position as baseline!)
  let bookPlies = 0;
  for (let i = 0; i < moves.length; i++) {
    if (moves[i].classification?.key === 'book') bookPlies = i + 1;
    else break;
  }

  const sfPos = new Array(N).fill(null);
  const startIdx = Math.max(0, bookPlies - 1);

  // Backward pass for TT reuse (free extra depth!)
  for (let i = N - 1; i >= startIdx; i--) {
    if (shouldAbort?.()) return null;
    const pos = analysis.positions[i];
    if (pos.isCheckmate) {
      const winW = pos.turn === 'w' ? 0 : 100;
      sfPos[i] = { cp: winW > 50 ? 3000 : -3000, mate: 0, winW, evalText: formatSfEval(0, null, true, pos.turn), bestMoveUci: '', bestMoveSan: '', pvUci: [], pvSan: [] };
      continue;
    }
    if (pos.isDraw) {
      sfPos[i] = { cp: 0, mate: null, winW: 50, evalText: '0.00', bestMoveUci: '', bestMoveSan: '', pvUci: [], pvSan: [] };
      continue;
    }
    // Check if forced single legal move (skip search, copy child eval!)
    let forcedUci = null, forcedSan = '';
    if (i < N - 1 && sfPos[i + 1]) {
      try {
        const c = new Chess(pos.fen);
        const legals = c.moves({ verbose: true });
        if (legals.length === 1) {
          forcedUci = legals[0].from + legals[0].to + (legals[0].promotion || '');
          forcedSan = legals[0].san;
        }
      } catch (_) {}
    }
    if (forcedUci && sfPos[i + 1]) {
      const child = sfPos[i + 1];
      sfPos[i] = {
        ...child,
        bestMoveUci: forcedUci,
        bestMoveSan: forcedSan,
        pvUci: [forcedUci, ...(child.pvUci || []).slice(0, 5)],
        pvSan: [forcedSan, ...(child.pvSan || []).slice(0, 5)],
      };
      continue;
    }
    sfPos[i] = await evalFenWithStockfish(pos.fen, { nodes });
    if (shouldAbort?.()) return null;
  }

  // Merge exact Stockfish evals into whiteWinPct (keep book plies smoothly anchored)
  const newWinPct = new Float32Array(analysis.whiteWinPct);
  for (let i = startIdx; i < N; i++) {
    if (sfPos[i]) newWinPct[i] = sfPos[i].winW;
  }

  // Re-classify moves with exact Stockfish Win% + Maia-3 human probs!
  const mkCount = () => {
    const o = { totalLoss: 0, n: 0 };
    for (const k of CLASSIFICATION_ORDER) o[k] = 0;
    return o;
  };
  const counts = { w: mkCount(), b: mkCount() };
  const phaseBuckets = {
    opening: { w: { totalLoss: 0, n: 0 }, b: { totalLoss: 0, n: 0 } },
    middlegame: { w: { totalLoss: 0, n: 0 }, b: { totalLoss: 0, n: 0 } },
    endgame: { w: { totalLoss: 0, n: 0 }, b: { totalLoss: 0, n: 0 } },
  };

  let turningPoint = null;

  for (let i = 0; i < moves.length; i++) {
    const m = moves[i];
    const side = m.side;
    const isBook = i < bookPlies;
    const beforeW = newWinPct[i];
    const afterW = newWinPct[i + 1];
    const beforeForMover = side === 'w' ? beforeW : 100 - beforeW;
    const afterForMover = side === 'w' ? afterW : 100 - afterW;
    const winDrop = isBook ? 0 : Math.max(0, beforeForMover - afterForMover);

    const sfBefore = sfPos[i];
    const sfAfter = sfPos[i + 1];
    const bestMoveUci = (!isBook && sfBefore?.bestMoveUci) ? sfBefore.bestMoveUci : m.bestMoveUci;
    const bestMoveSan = (!isBook && sfBefore?.bestMoveSan) ? sfBefore.bestMoveSan : m.bestMoveSan;
    const isBest = Boolean(bestMoveUci && bestMoveUci === m.uci);

    // Next opponent drop for Tricky detection
    let oppBlunderedNext = false;
    if (i + 1 < moves.length) {
      const oppSide = side === 'w' ? 'b' : 'w';
      const oB = oppSide === 'w' ? newWinPct[i + 1] : 100 - newWinPct[i + 1];
      const oA = oppSide === 'w' ? newWinPct[i + 2] : 100 - newWinPct[i + 2];
      oppBlunderedNext = (oB - oA) >= 12;
    }

    // Material sacrifice check (2 plies ahead)
    let isMaterialSacrifice = false;
    if (i + 2 < N && analysis.positions[i]?.material && analysis.positions[i + 2]?.material) {
      const matBefore = side === 'w' ? analysis.positions[i].material.diff : -analysis.positions[i].material.diff;
      const matAfter2 = side === 'w' ? analysis.positions[i + 2].material.diff : -analysis.positions[i + 2].material.diff;
      isMaterialSacrifice = (matBefore - matAfter2) >= 2;
    }

    const posTop = analysis.positions[i]?.topMoves || [];
    const bestProb = m.bestMoveProb || posTop[0]?.prob || 0.5;
    const secondProb = posTop[1]?.prob || 0;

    const cls = classifyChessComStyle({
      isBook,
      winDrop,
      beforeForMover,
      afterForMover,
      isBest,
      bestProb,
      secondProb,
      playedProbHuman: m.playedHumanProb || 0.25,
      isMaterialSacrifice,
      oppBlunderedNext,
    });

    m.whiteWinBefore = beforeW;
    m.whiteWinAfter = afterW;
    m.winDrop = winDrop;
    m.evalText = sfAfter ? sfAfter.evalText : formatEval(afterW, analysis.positions[i + 1]?.isCheckmate, analysis.positions[i + 1]?.turn);
    m.bestMoveUci = bestMoveUci;
    m.bestMoveSan = bestMoveSan;
    m.classification = cls;
    m.pvUci = sfBefore?.pvUci || [];
    m.pvSan = sfBefore?.pvSan || [];

    // Ensure Stockfish's #1 best move sits at top of position's topMoves for Explore / Puzzles
    if (!isBook && bestMoveUci && bestMoveSan && analysis.positions[i]) {
      const curTop = (analysis.positions[i].topMoves || []).filter((t) => t.uci !== bestMoveUci);
      analysis.positions[i].topMoves = [{ uci: bestMoveUci, san: bestMoveSan, prob: Math.max(0.55, m.bestMoveProb || 0.6), sf: true }, ...curTop].slice(0, 5);
    }

    counts[side][cls.key]++;
    if (!isBook) counts[side].totalLoss += winDrop;
    counts[side].n++;

    const nonPawn = analysis.positions[i]?.material?.nonPawn ?? 62;
    const phase = m.ply <= 16 && nonPawn >= 42 ? 'opening' : (nonPawn <= 26 ? 'endgame' : 'middlegame');
    if (isBook) phaseBuckets[phase][side].book = (phaseBuckets[phase][side].book || 0) + 1;
    else phaseBuckets[phase][side].totalLoss += winDrop;
    phaseBuckets[phase][side].n++;

    if (winDrop >= 10 && (!turningPoint || winDrop > turningPoint.winDrop)) {
      turningPoint = {
        ply: m.ply,
        moveNumber: m.moveNumber,
        side,
        san: m.san,
        bestMoveSan,
        winDrop: Math.round(winDrop * 10) / 10,
      };
    }
  }

  const calcAcc = (c) => computeAccuracy(c.totalLoss, Math.max(0, c.n - (c.book || 0)));
  const calcPhaseAcc = (b) => (b.n >= 2 ? Math.round(computeAccuracy(b.totalLoss, Math.max(0, b.n - (b.book || 0))) * 10) / 10 : null);

  analysis.whiteWinPct = newWinPct;
  analysis.sfRefined = true;
  analysis.summary = {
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
  };
  return analysis;
}

function buildPuzzleSteps(startFen, pvUci = [], isMate = false) {
  const steps = [];
  if (!startFen || !pvUci?.length) return steps;
  try {
    const c = new Chess(startFen);
    for (let plyIdx = 0; plyIdx < pvUci.length && steps.length < 3; plyIdx += 2) {
      const myUci = pvUci[plyIdx];
      if (!myUci || myUci.length < 4) break;
      const fenBefore = c.fen();
      const myMv = c.move({ from: myUci.slice(0, 2), to: myUci.slice(2, 4), promotion: myUci[4] || undefined });
      if (!myMv) break;

      // For step 2 or 3 (plyIdx >= 2), only continue if the follow-up is genuinely tactical/forcing
      if (plyIdx >= 2) {
        const prevOpp = steps[steps.length - 1]?.oppReply;
        const forcing = Boolean(
          isMate || myMv.captured || myMv.promotion || myMv.san.includes('+') || myMv.san.includes('#') ||
          prevOpp?.captured || prevOpp?.san?.includes('+')
        );
        if (!forcing) break;
      }

      const step = {
        fen: fenBefore,
        bestUci: myUci,
        bestSan: myMv.san,
        oppReply: null,
      };

      if (!c.isGameOver() && pvUci[plyIdx + 1]) {
        const oppUci = pvUci[plyIdx + 1];
        const oppMv = c.move({ from: oppUci.slice(0, 2), to: oppUci.slice(2, 4), promotion: oppUci[4] || undefined });
        if (oppMv) {
          step.oppReply = { uci: oppUci, from: oppMv.from, to: oppMv.to, san: oppMv.san, captured: Boolean(oppMv.captured), fenAfter: c.fen() };
        }
      }
      steps.push(step);
      if (!step.oppReply || c.isGameOver()) break;
    }
  } catch (_) {}
  return steps;
}

/**
 * Verify a single puzzle candidate with Stockfish 19 (~20 ms).
 * Filters out Maia-3 hallucinations, builds multi-move tactical steps (1–3 player moves),
 * and enriches with exact best move + PV line.
 */
export async function verifyPuzzleWithStockfish(puzzle, { nodes = 22000 } = {}) {
  if (!puzzle?.fen) return null;
  if (puzzle.sfVerified && puzzle.steps?.length) return puzzle;
  const sign = puzzle.side === 'w' ? 1 : -1;
  const sfBefore = await evalFenWithStockfish(puzzle.fen, { nodes });
  const c = new Chess(puzzle.fen);
  let sfAfter = null;
  try {
    const mv = c.move({ from: puzzle.playedUci.slice(0, 2), to: puzzle.playedUci.slice(2, 4), promotion: puzzle.playedUci[4] || undefined });
    if (mv) {
      if (c.isCheckmate()) sfAfter = { winW: c.turn() === 'w' ? 0 : 100 };
      else if (c.isDraw()) sfAfter = { winW: 50 };
      else sfAfter = await evalFenWithStockfish(c.fen(), { nodes: Math.round(nodes * 0.75) });
    }
  } catch (_) {}

  const beforeForMover = sign > 0 ? sfBefore.winW : 100 - sfBefore.winW;
  const afterForMover = sfAfter ? (sign > 0 ? sfAfter.winW : 100 - sfAfter.winW) : beforeForMover;
  const sfDrop = Math.max(0, beforeForMover - afterForMover);
  const minDrop = puzzle.kind === 'opportunity' && puzzle.phase === 'opening' ? 8.5 : 10;

  if (sfDrop < minDrop || !sfBefore.bestMoveUci || sfBefore.bestMoveUci === puzzle.playedUci) {
    return null; // Maia-3 hallucination — drop from puzzle queue!
  }

  const accepted = new Set([sfBefore.bestMoveUci]);
  // Keep original best move if Stockfish says it's nearly as good
  if (puzzle.bestUci && puzzle.bestUci !== puzzle.playedUci && puzzle.bestUci !== sfBefore.bestMoveUci) {
    try {
      const c2 = new Chess(puzzle.fen);
      const mv2 = c2.move({ from: puzzle.bestUci.slice(0, 2), to: puzzle.bestUci.slice(2, 4), promotion: puzzle.bestUci[4] || undefined });
      if (mv2) {
        const ev2 = c2.isCheckmate() ? { winW: c2.turn() === 'w' ? 0 : 100 } : await evalFenWithStockfish(c2.fen(), { nodes: 10000 });
        const m2Win = sign > 0 ? ev2.winW : 100 - ev2.winW;
        if (beforeForMover - m2Win <= 4.5) accepted.add(puzzle.bestUci);
      }
    } catch (_) {}
  }

  const steps = buildPuzzleSteps(puzzle.fen, sfBefore.pvUci, sfBefore.mate !== null);
  const finalSteps = steps.length ? steps : [{ fen: puzzle.fen, bestUci: sfBefore.bestMoveUci, bestSan: sfBefore.bestMoveSan || sfBefore.bestMoveUci, oppReply: null }];

  return {
    ...puzzle,
    sfVerified: true,
    playedDrop: Math.round(sfDrop),
    bestUci: sfBefore.bestMoveUci,
    bestSan: sfBefore.bestMoveSan || sfBefore.bestMoveUci,
    pvSan: sfBefore.pvSan || [],
    pvUci: sfBefore.pvUci || [],
    whiteWinBefore: sfBefore.winW,
    whiteWinAfter: sfAfter?.winW ?? puzzle.whiteWinAfter,
    evalBefore: sfBefore.evalText,
    evalAfter: sfAfter?.evalText || puzzle.evalAfter,
    acceptedUcis: accepted,
    steps: finalSteps,
  };
}

/**
 * Quick (~12ms) Stockfish 19 grading of ANY player attempt in a puzzle.
 * Returns { grade: 'best'|'alt'|'close'|'mistake'|'blunder', winDrop, evalText, winW }.
 */
export async function evaluatePuzzleTry(fen, moveUci, side, expectedBestUci, expectedBestWinW = null) {
  if (!fen || !moveUci) return { grade: 'mistake', winDrop: 15, evalText: '0.00', winW: 50 };
  const sign = side === 'w' ? 1 : -1;
  try {
    const cTry = new Chess(fen);
    const mt = cTry.move({ from: moveUci.slice(0, 2), to: moveUci.slice(2, 4), promotion: moveUci[4] || undefined });
    if (!mt) return { grade: 'mistake', winDrop: 15, evalText: '0.00', winW: 50 };
    if (moveUci === expectedBestUci || cTry.isCheckmate()) {
      const wW = cTry.isCheckmate() ? (cTry.turn() === 'w' ? 0 : 100) : (expectedBestWinW ?? 50);
      return { grade: 'best', winDrop: 0, evalText: cTry.isCheckmate() ? (side === 'w' ? '+M0' : '-M0') : '', winW: wW };
    }

    let bestWinW = expectedBestWinW;
    if (bestWinW === null || bestWinW === undefined) {
      const cBest = new Chess(fen);
      const mb = expectedBestUci ? cBest.move({ from: expectedBestUci.slice(0, 2), to: expectedBestUci.slice(2, 4), promotion: expectedBestUci[4] || undefined }) : null;
      if (mb && cBest.isCheckmate()) bestWinW = cBest.turn() === 'w' ? 0 : 100;
      else if (mb) bestWinW = (await evalFenWithStockfish(cBest.fen(), { nodes: 10000 })).winW;
      else bestWinW = (await evalFenWithStockfish(fen, { nodes: 10000 })).winW;
    }

    const evTry = cTry.isDraw()
      ? { winW: 50, evalText: '0.00' }
      : await evalFenWithStockfish(cTry.fen(), { nodes: 12000 });
    const winBest = sign > 0 ? bestWinW : 100 - bestWinW;
    const winTry = sign > 0 ? evTry.winW : 100 - evTry.winW;
    const winDrop = Math.max(0, winBest - winTry);

    const grade = winDrop <= 5.0 ? 'alt'
      : winDrop <= 11.5 ? 'close'
      : winDrop <= 18.5 ? 'mistake'
      : 'blunder';
    return { grade, winDrop: Math.round(winDrop), evalText: evTry.evalText, winW: evTry.winW };
  } catch {
    return { grade: 'mistake', winDrop: 15, evalText: '0.00', winW: 50 };
  }
}
