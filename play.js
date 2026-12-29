import { Chess } from 'https://cdn.jsdelivr.net/npm/chess.js@1.1.0/+esm';
import { pickBotMove, ensureOpeningBook } from '/analyzer.js';
import { shortOpeningName } from '/insights.js';
import {
  startLichessLogin, logoutLichess, startLichessEventStream,
  fetchLichessGamePgn, fetchLichessFollowing, startBoardSeek,
  streamBoardGame, sendBoardMove, resignBoardGame, abortBoardGame,
  offerDrawBoardGame, challengeUser, challengeAi, acceptChallenge, declineChallenge,
} from '/lichess.js';
import {
  CLOCK_ICON_SVG, playChessSound, soundForSan, computeCapturedFromFen,
  renderCapturedHtml, applyPlayerBars, renderBoard, openPromoPicker,
  formatClockSec, computeIdealMoveSec, paceLevel,
} from '/board.js';

const BOT_GAMES_KEY = 'lichess_me_bot_games_v1';
const USER_ICON_SVG = `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`;
const SF_LEVEL_ELO = { 1: '~800', 2: '~1100', 3: '~1400', 4: '~1700', 5: '~2000', 6: '~2300', 7: '~2600', 8: '~3000' };
const ONLINE_PRESETS = {
  rapid: [
    { time: 8, inc: 0, sub: 'Rapid' }, { time: 10, inc: 0, sub: 'Rapid' }, { time: 10, inc: 5, sub: 'Rapid' },
    { time: 15, inc: 0, sub: 'Rapid' }, { time: 15, inc: 10, sub: 'Rapid' }, { time: 20, inc: 10, sub: 'Rapid' },
  ],
  classical: [
    { time: 30, inc: 0, sub: 'Classical' }, { time: 30, inc: 20, sub: 'Classical' }, { time: 45, inc: 0, sub: 'Classical' },
    { time: 45, inc: 45, sub: 'Classical' }, { time: 60, inc: 0, sub: 'Classical' }, { time: 60, inc: 30, sub: 'Classical' },
  ],
};
const MAIA_LABEL = (e) => (e <= 1000 ? 'Casual' : e <= 1400 ? 'Club' : e <= 1800 ? 'Strong' : e <= 2200 ? 'Master' : 'GM');

export function loadBotGamesHistory() {
  try { return JSON.parse(localStorage.getItem(BOT_GAMES_KEY) || '[]'); } catch { return []; }
}

function saveBotGameToHistory(entry) {
  const list = loadBotGamesHistory().filter((g) => g.id !== entry.id);
  list.unshift(entry);
  try { localStorage.setItem(BOT_GAMES_KEY, JSON.stringify(list.slice(0, 50))); } catch (_) {}
}

function formatClock(ms) {
  const c = Math.max(0, ms), sTot = Math.floor(c / 1000);
  const m = Math.floor(sTot / 60), s = sTot % 60;
  return sTot < 20
    ? `${m}:${String(s).padStart(2, '0')}.${Math.floor((c % 1000) / 100)}`
    : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatEndReason(status) {
  const map = {
    mate: 'Checkmate',
    checkmate: 'Checkmate',
    resign: 'Resigned',
    outoftime: 'Time out',
    timeout: 'Time out',
    stalemate: 'Stalemate',
    repetition: 'Repetition',
    'insufficient material': 'Insufficient material',
    draw: 'Draw',
    aborted: 'Aborted',
    nostart: 'No start',
    cheat: 'Cheat detected',
    complete: 'Auto-play complete',
    stopped: 'Stopped',
  };
  const k = String(status || '').toLowerCase();
  return map[k] || (k ? k[0].toUpperCase() + k.slice(1) : 'Game over');
}

export function initPlay(ctx) {
  const { $, state, escapeHtml, showToast, loadPrefs, savePrefs, recordRecentList, closeAllSheets, ensureSession, syncViews, getReview } = ctx;

  const getChallengeTcLabel = () => {
    const [sec, inc] = (state.challengeTc || '300,3').split(',').map(Number);
    return `${Math.round(sec / 60)}+${inc}`;
  };

  function toggleFriendAddBar(forceOpen = null) {
    const el = $('friendAddBar');
    if (!el) return;
    const open = forceOpen !== null ? forceOpen : el.classList.contains('hidden');
    el.classList.toggle('hidden', !open);
    if (open) setTimeout(() => $('challengeUserInput')?.focus(), 40);
  }

  function getTopFriendsList() {
    const p = loadPrefs(), seen = new Set(), out = [];
    const push = (name, meta = {}) => {
      const clean = (name || '').trim();
      if (!clean || seen.has(clean.toLowerCase())) return;
      seen.add(clean.toLowerCase());
      out.push({ username: clean, ...meta });
    };
    for (const u of (p.recentChallenged || [])) push(u, { tag: 'Recent' });
    for (const u of (p.pinnedFriends || [])) push(u, { tag: 'Friend' });
    for (const f of state.lichessFriends) push(f.username, { tag: f.online ? 'Online' : (f.rating ? `${f.rating}` : 'Following'), online: f.online, rating: f.rating });
    return out;
  }

  function renderBotTiles() {
    const grid = $('botPresetGrid');
    if (!grid) return;
    if (state.botOnline) {
      const base = Math.max(1, Math.min(3, (Number(state.aiCenterLv) || 3) - 2));
      state.aiCenterLv = base + 2;
      const lvs = [base, base + 1, base + 2, base + 3, base + 4, base + 5];
      $('botStepDown').disabled = base <= 1;
      $('botStepUp').disabled = base >= 3;
      grid.innerHTML = lvs.map((lv) => `
        <button class="preset-tile" data-play-kind="bot" data-lv="${lv}">
          <span class="preset-main trunc">Lv.${lv}</span>
          <span class="preset-sub">${SF_LEVEL_ELO[lv] || ''}</span>
        </button>`).join('');
      grid.querySelectorAll('.preset-tile').forEach((t) => t.addEventListener('click', () => {
        const lv = Number(t.dataset.lv);
        state.aiLevel = lv;
        state.playSelection = { kind: 'bot', elo: lv * 300 + 500, lv };
        savePrefs({ aiLevel: lv, playSelection: state.playSelection });
        syncPlayPresetUI();
      }));
    } else {
      const base = Math.max(600, Math.min(1600, Math.round(((Number(state.botCenterElo) || 1400) - 600) / 200) * 200));
      state.botCenterElo = base + 600;
      const elos = [0, 200, 400, 600, 800, 1000].map((d) => base + d);
      $('botStepDown').disabled = base <= 600;
      $('botStepUp').disabled = base >= 1600;
      grid.innerHTML = elos.map((e) => `
        <button class="preset-tile" data-play-kind="bot" data-elo="${e}">
          <span class="preset-main trunc">${e}</span>
          <span class="preset-sub">${MAIA_LABEL(e)}</span>
        </button>`).join('');
      grid.querySelectorAll('.preset-tile').forEach((t) => t.addEventListener('click', () => {
        const elo = Number(t.dataset.elo);
        state.playSelection = { kind: 'bot', elo };
        savePrefs({ botElo: elo, playSelection: state.playSelection });
        syncPlayPresetUI();
      }));
    }
    syncPlayPresetUI();
  }

  function renderOnlineTiles() {
    const grid = $('onlinePresetGrid');
    if (!grid) return;
    const list = ONLINE_PRESETS[state.onlineSpeed] || ONLINE_PRESETS.rapid;
    grid.innerHTML = list.map((it) => `
      <button class="preset-tile" data-play-kind="rapid" data-time="${it.time}" data-inc="${it.inc}">
        <span class="preset-main">${it.time}+${it.inc}</span>
        <span class="preset-sub">${it.sub}</span>
      </button>`).join('');
    grid.querySelectorAll('.preset-tile').forEach((t) => t.addEventListener('click', () => {
      state.playSelection = { kind: 'rapid', time: Number(t.dataset.time), inc: Number(t.dataset.inc) };
      savePrefs({ playSelection: state.playSelection });
      syncPlayPresetUI();
    }));
    syncPlayPresetUI();
  }

  function syncPlayPresetUI() {
    const sel = state.playSelection || { kind: 'bot', elo: 1400 };
    document.querySelectorAll('.preset-tile').forEach((tile) => {
      const k = tile.dataset.playKind;
      const match = k && sel.kind === k && (
        k === 'bot' ? (state.botOnline ? Number(tile.dataset.lv) === Number(sel.lv || state.aiLevel) : Number(tile.dataset.elo) === Number(sel.elo))
        : k === 'friend' ? (tile.dataset.friend || '').toLowerCase() === (sel.friend || '').toLowerCase()
        : Number(tile.dataset.time) === Number(sel.time) && Number(tile.dataset.inc) === Number(sel.inc)
      );
      tile.classList.toggle('selected', Boolean(match));
    });
    $('botModeToggle')?.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('active', (b.dataset.botMode === 'online') === Boolean(state.botOnline)));
    $('botSideSeg')?.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.botSide === state.botColor));
    $('friendTcSeg')?.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.ftc === state.challengeTc));
    $('friendRatedPill')?.classList.toggle('on', Boolean(state.challengeRated));
    $('friendRatedPill')?.setAttribute('aria-pressed', String(Boolean(state.challengeRated)));
    $('onlineSpeedSeg')?.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.ospeed === state.onlineSpeed));
    $('onlineRatedPill')?.classList.toggle('on', Boolean(state.seekRated));
    $('onlineRatedPill')?.setAttribute('aria-pressed', String(Boolean(state.seekRated)));

    if (state.cancelSeek) return;
    if (sel.kind === 'bot') {
      if (state.botOnline) {
        const lv = Number(sel.lv || state.aiLevel) || 3;
        $('mainPlayBtn').textContent = `Play Stockfish Lv.${lv} · 5+3`;
      } else {
        $('mainPlayBtn').textContent = `Play Maia · ${sel.elo || 1400}`;
      }
    } else if (sel.kind === 'friend' && sel.friend) {
      $('mainPlayBtn').textContent = `Challenge ${sel.friend} · ${getChallengeTcLabel()}`;
    } else {
      const sp = (sel.time || 10) >= 25 ? 'Classical' : 'Rapid';
      $('mainPlayBtn').textContent = `Play ${sp} · ${sel.time || 10}+${sel.inc || 0}`;
    }
  }

  function renderFriendsLobbyTiles() {
    const grid = $('friendsPresetGrid'), tcLabel = getChallengeTcLabel(), friends = getTopFriendsList();
    const slots = 6;
    const shown = friends.slice(0, slots);
    $('sepAddFriendBtn')?.classList.toggle('hidden', shown.length < slots);
    grid.innerHTML = shown.map((f) => `
      <button class="preset-tile friend-tile" data-play-kind="friend" data-friend="${escapeHtml(f.username)}">
        <span class="preset-main trunc">${escapeHtml(f.username)}</span>
        <span class="preset-sub">${f.online ? '● Online' : escapeHtml(f.tag || tcLabel)}</span>
      </button>
    `).join('') + `<button class="preset-tile dashed" data-add-friend="1"><span class="preset-main">+</span><span class="preset-sub">Add friend</span></button>`.repeat(slots - shown.length);

    grid.querySelectorAll('.preset-tile[data-play-kind="friend"]').forEach((t) => t.addEventListener('click', () => {
      state.playSelection = { kind: 'friend', friend: t.dataset.friend };
      savePrefs({ playSelection: state.playSelection });
      syncPlayPresetUI();
    }));
    grid.querySelectorAll('[data-add-friend]').forEach((t) => t.addEventListener('click', () => toggleFriendAddBar(true)));
    syncPlayPresetUI();

    $('friendListCard').classList.toggle('hidden', !friends.length);
    if (friends.length) {
      $('friendListCount').textContent = String(friends.length);
      $('friendSheetList').innerHTML = friends.slice(0, 12).map((f) =>
        `<button type="button" class="chip friend" data-pick-friend="${escapeHtml(f.username)}">${f.online ? '<span class="online-pip"></span>' : ''}<span>${escapeHtml(f.username)}</span></button>`
      ).join('');
      $('friendSheetList').querySelectorAll('[data-pick-friend]').forEach((b) => b.addEventListener('click', () => {
        $('challengeUserInput').value = b.dataset.pickFriend;
        state.playSelection = { kind: 'friend', friend: b.dataset.pickFriend };
        savePrefs({ playSelection: state.playSelection });
        toggleFriendAddBar(false);
        syncPlayPresetUI();
      }));
    }
  }

  async function syncLichessFollowing() {
    if (!state.lichessAuth?.token) {
      state.lichessFriends = []; state.needFollowReauth = false;
      renderFriendsLobbyTiles();
      return;
    }
    const res = await fetchLichessFollowing(state.lichessAuth.token);
    state.needFollowReauth = Boolean(res.needReauth);
    state.lichessFriends = res.users || [];
    $('friendSyncHint').classList.toggle('hidden', !state.needFollowReauth);
    renderFriendsLobbyTiles();
  }

  function updateLichessAuthUI() {
    const auth = state.lichessAuth, loggedIn = Boolean(auth?.user);
    const initial = auth?.user?.username?.[0]?.toUpperCase() || '';
    $('userBtn').classList.toggle('logged-in', loggedIn);
    $('userBtn').innerHTML = loggedIn ? `${initial}<span class="user-online-dot"></span>` : USER_ICON_SVG;
    $('userAuthStatus').textContent = loggedIn ? 'Connected' : 'Signed out';
    $('userSignedOutBox').classList.toggle('hidden', loggedIn);
    $('userSignedInBox').classList.toggle('hidden', !loggedIn);
    $('friendNeedLogin').classList.toggle('hidden', loggedIn);
    $('friendSyncHint').classList.toggle('hidden', !loggedIn || !state.needFollowReauth);
    if (loggedIn) {
      $('sheetUserName').textContent = `@${auth.user.username}`;
      if (!$('lichessUserInput').value.trim()) $('lichessUserInput').value = auth.user.username;
    }
    renderFriendsLobbyTiles();
    syncPlayPresetUI();
  }

  function stopLiveGameResources() {
    if (!state.liveGame) return;
    if (state.liveGame.stopStream) state.liveGame.stopStream();
    if (state.liveGame.clockTimer) clearInterval(state.liveGame.clockTimer);
    state.liveGame.stopStream = null;
    state.liveGame.clockTimer = null;
  }

  function setClockEl(el, text, cls, withIcon = false, pacePct = 0) {
    if (!el) return;
    const key = `${cls}|${text}|${withIcon ? 1 : 0}`;
    if (el._clkKey !== key) {
      el._clkKey = key;
      el.className = cls;
      if (withIcon) el.innerHTML = `${CLOCK_ICON_SVG}<span>${text}</span>`;
      else el.textContent = text;
    }
    const pctRounded = pacePct > 0 ? Math.min(100, Math.round(pacePct)) : 0;
    if (el._clkPct !== pctRounded) {
      el._clkPct = pctRounded;
      el.style.setProperty('--pace-pct', pctRounded ? `${pctRounded}%` : '0%');
    }
  }

  function renderLiveClocksOnly() {
    const lg = state.liveGame;
    if (!lg || state.mode !== 'play') return;
    const turn = lg.chess.turn();
    const myTurn = lg.status === 'started' && turn === lg.myColor;

    if (lg.isLocalBot) {
      if (lg.status !== 'started') {
        const topIsWhite = state.flipped;
        const topWon = lg.winner === (topIsWhite ? 'white' : 'black');
        const botWon = lg.winner === (topIsWhite ? 'black' : 'white');
        const topVal = topWon ? '1' : lg.winner ? '0' : '½';
        const botVal = botWon ? '1' : lg.winner ? '0' : '½';
        const topCls = `result-pill${topWon ? ' win' : lg.winner ? ' loss' : ' draw'}`;
        const botCls = `result-pill${botWon ? ' win' : lg.winner ? ' loss' : ' draw'}`;
        for (const id of ['topResult', 'mTopResult']) setClockEl($(id), topVal, topCls);
        for (const id of ['bottomResult', 'mBotResult']) setClockEl($(id), botVal, botCls);
        return;
      }
      const thinkSec = Math.max(0, (performance.now() - (lg.turnStartedAt || lg.lastSyncAt)) / 1000);
      const idealSec = computeIdealMoveSec({ timeClass: '' });
      const pace = paceLevel(thinkSec, idealSec);
      const pacePct = myTurn ? (thinkSec / idealSec) * 100 : 0;
      const rem = idealSec - thinkSec;
      const myClkTxt = rem >= 0 ? formatClockSec(Math.ceil(rem)) : `+${formatClockSec(Math.floor(-rem))}`;
      const myCls = `result-pill clock${myTurn ? ` active pace-${pace}` : ''}`;
      const myOnTop = (state.flipped && lg.myColor === 'w') || (!state.flipped && lg.myColor === 'b');
      for (const id of ['topResult', 'mTopResult']) {
        if (myOnTop) setClockEl($(id), myClkTxt, myCls, myTurn, pacePct);
        else setClockEl($(id), '--:--', 'result-pill clock', true);
      }
      for (const id of ['bottomResult', 'mBotResult']) {
        if (!myOnTop) setClockEl($(id), myClkTxt, myCls, myTurn, pacePct);
        else setClockEl($(id), '--:--', 'result-pill clock', true);
      }
      return;
    }

    const clocksRunning = lg.status === 'started' && lg.movesUci.length >= 2;
    const elapsed = clocksRunning ? (performance.now() - lg.lastSyncAt) : 0;
    const wMs = turn === 'w' ? Math.max(0, lg.wtime - elapsed) : lg.wtime;
    const bMs = turn === 'b' ? Math.max(0, lg.btime - elapsed) : lg.btime;
    const topW = state.flipped;
    const topMs = topW ? wMs : bMs, botMs = topW ? bMs : wMs;
    const topAct = lg.status === 'started' && (topW ? turn === 'w' : turn === 'b');
    const botAct = lg.status === 'started' && (topW ? turn === 'b' : turn === 'w');
    const topIsMe = topW ? lg.myColor === 'w' : lg.myColor === 'b';
    const botIsMe = !topIsMe;

    let paceCls = '', pacePct = 0;
    if (myTurn && clocksRunning) {
      const thinkSec = Math.max(0, elapsed / 1000);
      const myStartMs = lg.myColor === 'w' ? lg.wtime : lg.btime;
      const myIncMs = lg.myColor === 'w' ? (lg.winc || 0) : (lg.binc || 0);
      const moveNum = Math.floor(lg.movesUci.length / 2) + 1;
      const idealSec = computeIdealMoveSec({ remSec: myStartMs / 1000, incSec: myIncMs / 1000, moveNumber: moveNum });
      const pace = paceLevel(thinkSec, idealSec);
      paceCls = ` pace-${pace}`;
      pacePct = (thinkSec / idealSec) * 100;
    }

    const topLow = topAct && topMs < 20000;
    const botLow = botAct && botMs < 20000;
    const topCls = `result-pill clock${topAct ? ' active' : ''}${topAct && topIsMe && !topLow ? paceCls : ''}${topLow ? ' low' : ''}`;
    const botCls = `result-pill clock${botAct ? ' active' : ''}${botAct && botIsMe && !botLow ? paceCls : ''}${botLow ? ' low' : ''}`;
    for (const id of ['topResult', 'mTopResult']) setClockEl($(id), formatClock(topMs), topCls, topAct, topAct && topIsMe && !topLow ? pacePct : 0);
    for (const id of ['bottomResult', 'mBotResult']) setClockEl($(id), formatClock(botMs), botCls, botAct, botAct && botIsMe && !botLow ? pacePct : 0);
  }

  function updateLiveOpeningTag(lg) {
    const tagEl = $('mTopOpening');
    if (!tagEl || !lg) return;
    const fallback = lg.isLocalBot ? (lg.isAutoPlay ? `Auto · ${lg.botElo}` : `Maia · 15s`) : '';
    const ply = lg.movesUci.length;
    if (ply < 2) {
      lg.openingLabel = '';
      lg.openingPly = 0;
      tagEl.textContent = fallback;
      return;
    }
    if (lg.openingLabel) tagEl.textContent = `📖 ${lg.openingLabel}`;
    else tagEl.textContent = fallback;
    if (lg.openingPly === ply || ply > 20) return;
    lg.openingPly = ply;
    const runId = lg.id;
    const ucis = lg.movesUci.slice(0, 20);
    ensureOpeningBook().then((lookupBook) => {
      if (state.liveGame?.id !== runId || !lookupBook) return;
      const c = new Chess();
      const posList = [{ fen: c.fen() }];
      for (const u of ucis) {
        try { c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] || undefined }); posList.push({ fen: c.fen() }); }
        catch { break; }
      }
      const info = lookupBook(posList);
      if (info?.opening?.name) {
        const clean = shortOpeningName(info.opening.name.split(':')[0].trim());
        lg.openingLabel = clean;
        if ($('mTopOpening')) $('mTopOpening').textContent = `📖 ${clean}`;
      }
    }).catch(() => {});
  }

  function renderPlayBoardAndBars() {
    const lg = state.liveGame;
    if (!lg) return;
    const cap = computeCapturedFromFen(lg.chess.fen());
    applyPlayerBars($, state, {
      name: lg.white.name, elo: lg.white.rating ? `(${lg.white.rating})` : '',
      capHtml: renderCapturedHtml(cap.byWhite, cap.diff > 0 ? cap.diff : 0, 'b'), skipResult: true,
    }, {
      name: lg.black.name, elo: lg.black.rating ? `(${lg.black.rating})` : '',
      capHtml: renderCapturedHtml(cap.byBlack, cap.diff < 0 ? -cap.diff : 0, 'w'), skipResult: true,
    }, { syncMobile: true });
    renderLiveClocksOnly();

    const chess = lg.chess, myTurn = lg.status === 'started' && !lg.isAutoPlay && chess.turn() === lg.myColor;
    const lastUci = lg.movesUci[lg.movesUci.length - 1] || '';
    renderBoard($, state, {
      fen: chess.fen(),
      selectedSq: myTurn ? lg.selectedSq : null,
      tintSquares: lastUci ? [lastUci.slice(0, 2), lastUci.slice(2, 4)] : null,
      showCheck: true,
      interactive: myTurn,
      onSquareClick: handleLiveSquareClick,
    });

    const endReason = formatEndReason(lg.status);
    const won = lg.winner && ((lg.winner === 'white' && lg.myColor === 'w') || (lg.winner === 'black' && lg.myColor === 'b'));
    const turnTxt = lg.status === 'started'
      ? (lg.isAutoPlay
        ? `${lg.autoPaused ? 'Paused' : 'Auto-play'} · ${chess.turn() === 'w' ? lg.white.name : lg.black.name} (${lg.movesUci.length})`
        : (myTurn ? 'Your turn' : `${lg.myColor === 'w' ? lg.black.name : lg.white.name} thinking...`))
      : (lg.winner ? (won ? `Victory · ${endReason}` : `Defeat · ${endReason}`) : `Draw · ${endReason}`);
    $('liveTurnBanner').classList.toggle('my-turn', myTurn);
    $('liveTurnText').textContent = turnTxt;
    const mCard = $('mTopTurnCard');
    if (mCard) {
      const tone = lg.status === 'started'
        ? (myTurn ? 'tone-green' : 'tone-neutral')
        : (lg.winner ? (won ? 'tone-green' : 'tone-red') : 'tone-warn');
      mCard.className = `coach-card compact ${tone}`;
    }
    if ($('mTopTurnBanner')) $('mTopTurnBanner').textContent = turnTxt;
    updateLiveOpeningTag(lg);
    $('liveLichessLink').classList.toggle('hidden', Boolean(lg.isLocalBot));
    if (!lg.isLocalBot) $('liveLichessLink').href = `https://lichess.org/${lg.id}`;
    $('liveDrawAbortBtn').textContent = lg.isAutoPlay
      ? (lg.autoPaused ? '▶ Resume' : '⏸ Pause')
      : (lg.isLocalBot ? '← Takeback' : (lg.movesUci.length < 2 ? 'Abort' : '½ Draw'));
    $('liveResignBtn').textContent = lg.isAutoPlay ? 'Stop' : (lg.resignConfirm ? 'Confirm resign?' : 'Resign');

    const hist = chess.history();
    let mvHtml = '', tkHtml = '';
    for (let i = 0; i < hist.length; i += 2) {
      const n = Math.floor(i / 2) + 1;
      mvHtml += `<div class="mv-pair"><div class="mv-num">${n}.</div><div class="mv-cell${i === hist.length - 1 ? ' active' : ''}">${hist[i] || ''}</div><div class="mv-cell${i + 1 === hist.length - 1 ? ' active' : ''}">${hist[i + 1] || ''}</div></div>`;
      tkHtml += `<span class="m-tk-num">${n}.</span>`;
      if (hist[i]) tkHtml += `<span class="m-tk-mv${i === hist.length - 1 ? ' active' : ''}">${hist[i]}</span>`;
      if (hist[i + 1]) tkHtml += `<span class="m-tk-mv${i + 1 === hist.length - 1 ? ' active' : ''}">${hist[i + 1]}</span>`;
    }
    if (lg.status !== 'started') tkHtml += `<span class="m-tk-res">${lg.winner === 'white' ? '1–0' : lg.winner === 'black' ? '0–1' : '½–½'}</span>`;
    $('liveMoveList').innerHTML = mvHtml;
    $('liveMoveList').scrollTop = $('liveMoveList').scrollHeight;
    $('mLiveTickerScroll').innerHTML = tkHtml || `<span class="t-muted" style="padding:2px 4px;">Make a move...</span>`;
    $('mLiveTickerScroll').scrollLeft = $('mLiveTickerScroll').scrollWidth;
  }

  function showLiveFinishedUI(lg) {
    $('liveActiveActions').classList.add('hidden');
    $('liveFinishedActions').classList.remove('hidden');
    $('liveFinishedBox').classList.remove('hidden');
    $('playActiveGame').classList.add('game-finished');
    const won = (lg.winner === 'white' && lg.myColor === 'w') || (lg.winner === 'black' && lg.myColor === 'b');
    const resKind = lg.winner ? (won ? 'win' : 'loss') : 'draw';
    const shortLbl = resKind === 'win' ? 'Win' : resKind === 'loss' ? 'Loss' : 'Draw';
    const reason = formatEndReason(lg.status);
    $('liveResultText').textContent = lg.winner ? (won ? `Victory · ${reason}` : `Defeat · ${reason}`) : `Draw · ${reason}`;
    const mBadge = $('mEndBadge');
    if (mBadge) {
      mBadge.textContent = shortLbl;
      mBadge.className = `end-badge ${resKind}`;
    }
  }

  function finishLocalBotGame(status, winner = null) {
    const lg = state.liveGame;
    if (!lg || !lg.isLocalBot) return;
    if (lg.clockTimer) { clearInterval(lg.clockTimer); lg.clockTimer = null; }
    lg.status = status; lg.winner = winner; lg.resignConfirm = false;
    if (lg.movesUci.length > 0) {
      const resTag = winner === 'white' ? '1-0' : winner === 'black' ? '0-1' : '1/2-1/2';
      lg.chess.header('White', lg.white.name, 'Black', lg.black.name, 'Result', resTag);
      if (lg.white.rating) lg.chess.header('WhiteElo', String(lg.white.rating));
      if (lg.black.rating) lg.chess.header('BlackElo', String(lg.black.rating));
      saveBotGameToHistory({
        id: lg.id, endTime: Math.floor(Date.now() / 1000), myColor: lg.myColor, botElo: lg.botElo,
        white: lg.white, black: lg.black, result: resTag, moves: Math.ceil(lg.movesUci.length / 2), pgn: lg.chess.pgn(),
      });
    }
    playChessSound(state, 'end');
    showLiveFinishedUI(lg);
    renderPlayBoardAndBars();
  }

  function checkLocalBotGameOver() {
    const lg = state.liveGame;
    if (!lg?.isLocalBot) return false;
    const c = lg.chess;
    if (c.isCheckmate()) { finishLocalBotGame('checkmate', c.turn() === 'w' ? 'black' : 'white'); return true; }
    if (c.isStalemate()) { finishLocalBotGame('stalemate', null); return true; }
    if (c.isThreefoldRepetition()) { finishLocalBotGame('repetition', null); return true; }
    if (c.isInsufficientMaterial()) { finishLocalBotGame('insufficient material', null); return true; }
    if (c.isDraw()) { finishLocalBotGame('draw', null); return true; }
    return false;
  }

  async function triggerLocalBotReply() {
    const lg = state.liveGame;
    if (!lg?.isLocalBot || lg.status !== 'started') return;
    if (!lg.isAutoPlay && lg.chess.turn() === lg.myColor) return;
    if (lg.isAutoPlay && lg.autoPaused) return;
    const runId = lg.id, t0 = performance.now();
    try {
      const session = await ensureSession();
      const move = await pickBotMove(session, lg.chess.fen(), lg.botElo);
      const minDelay = lg.isAutoPlay ? (lg.autoDelayMs ?? 240) : 260;
      const waitMs = Math.max(0, minDelay - (performance.now() - t0));
      if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));
      if (state.liveGame?.id !== runId || state.liveGame.status !== 'started' || state.liveGame.autoPaused) return;
      if (!move) { checkLocalBotGameOver(); return; }
      const botMv = lg.chess.move({ from: move.from, to: move.to, promotion: move.promotion || undefined });
      lg.movesUci.push(move.uci);
      lg.turnStartedAt = performance.now();
      if (lg.isAutoPlay && lg.maxPlies && lg.movesUci.length >= lg.maxPlies) {
        finishLocalBotGame('complete', null);
        return;
      }
      if (!checkLocalBotGameOver()) {
        playChessSound(state, soundForSan(botMv?.san));
        renderPlayBoardAndBars();
        if (lg.isAutoPlay) triggerLocalBotReply();
      }
    } catch (err) { showToast(err.message, '#fa412d'); }
  }

  async function startAutoPlayGame({ elo = 1400, delayMs = 240, maxPlies = 0 } = {}) {
    if (state.cancelSeek) { state.cancelSeek(); state.cancelSeek = null; syncPlayPresetUI(); $('seekStatus').textContent = ''; }
    stopLiveGameResources(); closeAllSheets();
    const botElo = Math.max(600, Math.min(2600, Number(elo) || 1400));
    state.liveGame = {
      id: `auto-${Date.now()}`, isLocalBot: true, isAutoPlay: true, autoPaused: false,
      autoDelayMs: Math.max(0, Number(delayMs) || 0), maxPlies: Math.max(0, Number(maxPlies) || 0),
      botElo, myColor: 'w',
      white: { name: 'Maia W', rating: botElo },
      black: { name: 'Maia B', rating: botElo },
      chess: new Chess(), movesUci: [], wtime: 0, btime: 0, winc: 0, binc: 0,
      lastSyncAt: performance.now(), turnStartedAt: performance.now(),
      status: 'started', winner: null, selectedSq: null, stopStream: null, clockTimer: null, resignConfirm: false,
    };
    state.flipped = false;
    enterLiveScreen();
    state.liveGame.clockTimer = setInterval(renderLiveClocksOnly, 200);
    await triggerLocalBotReply();
  }

  function enterLiveScreen() {
    $('playLobby').classList.add('hidden');
    $('playActiveGame').classList.remove('hidden', 'game-finished');
    $('liveFinishedBox').classList.add('hidden');
    $('liveActiveActions').classList.remove('hidden');
    $('liveFinishedActions').classList.add('hidden');
    const mBadge = $('mEndBadge');
    if (mBadge) mBadge.className = 'end-badge hidden';
    state.mode = 'play';
    syncViews();
  }

  async function startLocalBotGame(overrideElo = null, overrideColor = null) {
    if (state.cancelSeek) { state.cancelSeek(); state.cancelSeek = null; syncPlayPresetUI(); $('seekStatus').textContent = ''; }
    stopLiveGameResources(); closeAllSheets();
    const botElo = Number(overrideElo || state.playSelection?.elo) || 1400;
    const cChoice = overrideColor || state.botColor || 'random';
    const myColor = cChoice === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : cChoice;
    const myName = state.lichessAuth?.user?.username || 'You', botName = 'Maia';
    state.liveGame = {
      id: `bot-${Date.now()}`, isLocalBot: true, botElo, myColor,
      white: myColor === 'w' ? { name: myName, rating: 0 } : { name: botName, rating: botElo },
      black: myColor === 'b' ? { name: myName, rating: 0 } : { name: botName, rating: botElo },
      chess: new Chess(), movesUci: [], wtime: 0, btime: 0, winc: 0, binc: 0,
      lastSyncAt: performance.now(), turnStartedAt: performance.now(),
      status: 'started', winner: null, selectedSq: null, stopStream: null, clockTimer: null, resignConfirm: false,
    };
    state.flipped = myColor === 'b';
    enterLiveScreen();
    state.liveGame.clockTimer = setInterval(renderLiveClocksOnly, 200);
    if (myColor === 'b') await triggerLocalBotReply();
    else ensureSession().catch(() => {});
  }

  async function submitLiveMove(from, to, promotion = '') {
    const lg = state.liveGame;
    if (!lg) return;
    const uci = from + to + promotion;
    try {
      const mv = lg.chess.move({ from, to, promotion: promotion || undefined });
      lg.movesUci.push(uci); lg.selectedSq = null; lg.turnStartedAt = performance.now();
      playChessSound(state, soundForSan(mv?.san));
      renderPlayBoardAndBars();
    } catch { return; }
    if (lg.isLocalBot) { if (!checkLocalBotGameOver()) triggerLocalBotReply(); return; }
    if (!state.lichessAuth?.token) return;
    try { await sendBoardMove(state.lichessAuth.token, lg.id, uci); }
    catch (err) {
      showToast(`Move rejected: ${err.message}`, '#fca5a5');
      lg.chess.undo(); lg.movesUci.pop(); renderPlayBoardAndBars();
    }
  }

  function handleLiveSquareClick(sq) {
    const lg = state.liveGame;
    if (!lg || lg.status !== 'started' || lg.chess.turn() !== lg.myColor) return;
    if (!lg.selectedSq) {
      const p = lg.chess.get(sq);
      if (p && p.color === lg.myColor) { lg.selectedSq = sq; renderPlayBoardAndBars(); }
      return;
    }
    if (lg.selectedSq === sq) { lg.selectedSq = null; renderPlayBoardAndBars(); return; }
    const legal = lg.chess.moves({ square: lg.selectedSq, verbose: true }).filter((m) => m.to === sq);
    if (legal.length) {
      const from = lg.selectedSq; lg.selectedSq = null;
      if (legal.some((m) => m.promotion)) openPromoPicker($, lg.myColor, (promo) => submitLiveMove(from, sq, promo));
      else submitLiveMove(from, sq);
      return;
    }
    const p = lg.chess.get(sq);
    lg.selectedSq = p && p.color === lg.myColor ? sq : null;
    renderPlayBoardAndBars();
  }

  function syncLiveGameState(st) {
    const lg = state.liveGame;
    if (!lg) return;
    const prevLen = lg.movesUci.length;
    const ucis = (st.moves || '').trim() ? st.moves.trim().split(/\s+/) : [];
    const chess = new Chess();
    let lastSan = '';
    for (const u of ucis) { try { const mv = chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] || undefined }); if (mv) lastSan = mv.san; } catch (_) {} }
    lg.chess = chess; lg.movesUci = ucis;
    if (ucis.length > prevLen && prevLen > 0) playChessSound(state, soundForSan(lastSan));
    const wasStarted = lg.status === 'started';
    lg.wtime = st.wtime ?? lg.wtime; lg.btime = st.btime ?? lg.btime;
    if (st.winc !== undefined) lg.winc = st.winc;
    if (st.binc !== undefined) lg.binc = st.binc;
    lg.lastSyncAt = performance.now(); lg.status = st.status || 'started'; lg.winner = st.winner || null; lg.resignConfirm = false;
    if (lg.status !== 'started') {
      if (wasStarted) playChessSound(state, 'end');
      showLiveFinishedUI(lg);
      if (lg.clockTimer) { clearInterval(lg.clockTimer); lg.clockTimer = null; }
    }
    renderPlayBoardAndBars();
  }

  function attachLiveBoardGame(gameId) {
    if (!state.lichessAuth?.token || (state.liveGame?.id === gameId && state.liveGame.stopStream)) return;
    if (state.cancelSeek) { state.cancelSeek(); state.cancelSeek = null; syncPlayPresetUI(); $('seekStatus').textContent = ''; }
    closeAllSheets(); stopLiveGameResources();
    const myId = (state.lichessAuth.user?.id || state.lichessAuth.user?.username || '').toLowerCase();
    state.liveGame = {
      id: gameId, myColor: 'w', white: { name: 'White', rating: 0 }, black: { name: 'Black', rating: 0 },
      chess: new Chess(), movesUci: [], wtime: 300000, btime: 300000, winc: 0, binc: 0, lastSyncAt: performance.now(),
      status: 'started', winner: null, selectedSq: null, stopStream: null, clockTimer: null, resignConfirm: false,
    };
    enterLiveScreen();
    state.liveGame.clockTimer = setInterval(renderLiveClocksOnly, 200);
    state.liveGame.stopStream = streamBoardGame(state.lichessAuth.token, gameId, {
      onFull(full) {
        const lg = state.liveGame;
        if (!lg || lg.id !== gameId) return;
        lg.white = { name: full.white?.name || (full.white?.aiLevel ? `Stockfish Lv.${full.white.aiLevel}` : 'White'), rating: full.white?.rating || 0, id: (full.white?.id || '').toLowerCase() };
        lg.black = { name: full.black?.name || (full.black?.aiLevel ? `Stockfish Lv.${full.black.aiLevel}` : 'Black'), rating: full.black?.rating || 0, id: (full.black?.id || '').toLowerCase() };
        if (full.clock?.increment !== undefined) { lg.winc = full.clock.increment; lg.binc = full.clock.increment; }
        lg.myColor = lg.black.id === myId ? 'b' : 'w';
        state.flipped = lg.myColor === 'b';
        syncLiveGameState(full.state || {});
      },
      onState(st) { if (state.liveGame?.id === gameId) syncLiveGameState(st); },
      onError(err) { showToast(err.message, '#f7c631'); },
    });
  }

  function beginLichessSeek(timeMin, increment, rated) {
    if (!state.lichessAuth?.token) { showToast('Sign in with Lichess to play online', '#7dd3fc'); startLichessLogin(); return; }
    if (state.cancelSeek) { state.cancelSeek(); state.cancelSeek = null; $('seekStatus').textContent = ''; syncPlayPresetUI(); return; }
    closeAllSheets();
    $('mainPlayBtn').textContent = `Cancel (${timeMin}+${increment})...`;
    $('seekStatus').style.color = '#7dd3fc';
    $('seekStatus').textContent = `Searching Lichess ${timeMin}+${increment}...`;
    state.cancelSeek = startBoardSeek(state.lichessAuth.token, { timeMin, increment, rated }, {
      onError(err) { state.cancelSeek = null; syncPlayPresetUI(); $('seekStatus').style.color = '#ffa459'; $('seekStatus').textContent = `Lichess: ${err.message}`; },
      onClosed() { state.cancelSeek = null; syncPlayPresetUI(); $('seekStatus').textContent = ''; },
    });
  }

  async function sendFriendChallenge(targetName) {
    const target = (targetName || '').trim();
    if (!target) { showToast('Enter a friend username', '#f7c631'); return; }
    recordRecentList('recentChallenged', target, 12); renderFriendsLobbyTiles();
    if (!state.lichessAuth?.token) { showToast('Sign in with Lichess to challenge friends', '#7dd3fc'); startLichessLogin(); return; }
    savePrefs({ challengeUser: target });
    const [limitSec, increment] = (state.challengeTc || '300,3').split(',').map(Number);
    try {
      await challengeUser(state.lichessAuth.token, target, { limitSec, increment, rated: Boolean(state.challengeRated) });
      closeAllSheets();
      showToast(`Challenge sent to ${target} (${getChallengeTcLabel()})`, '#7dd3fc');
    } catch (err) { showToast(err.message, '#fca5a5'); }
  }

  async function launchOnlineStockfish() {
    if (!state.lichessAuth?.token) { showToast('Sign in with Lichess to play Stockfish online', '#7dd3fc'); startLichessLogin(); return; }
    const level = Number(state.playSelection?.lv || state.aiLevel) || 3;
    const limitSec = 300, increment = 3;
    $('mainPlayBtn').disabled = true;
    try {
      const res = await challengeAi(state.lichessAuth.token, { level, limitSec, increment, color: state.botColor === 'w' ? 'white' : state.botColor === 'b' ? 'black' : 'random' });
      if (res?.id) attachLiveBoardGame(res.id);
    } catch (err) { showToast(err.message, '#fca5a5'); }
    finally { $('mainPlayBtn').disabled = false; }
  }

  function connectLichessLiveStream() {
    if (state.stopLichessStream) { state.stopLichessStream(); state.stopLichessStream = null; }
    if (!state.lichessAuth?.token) return;
    const myName = state.lichessAuth.user?.username || '';
    state.stopLichessStream = startLichessEventStream(state.lichessAuth.token, {
      onChallenge(ch) {
        if (ch.challenger?.name?.toLowerCase() === myName.toLowerCase()) return;
        state.incomingChallenge = ch;
        $('incomingChallengeText').textContent = `Challenge from ${ch.challenger?.name} (${ch.challenger?.rating || '?'}) · ${ch.timeControl?.show || ''}`;
        $('incomingChallengeBox').classList.remove('hidden');
        state.mode = 'play'; syncViews();
      },
      onChallengeCanceled(ch) {
        if (state.incomingChallenge?.id === ch.id) { state.incomingChallenge = null; $('incomingChallengeBox').classList.add('hidden'); }
      },
      onGameStart(g) { if (g.compat?.board !== false) attachLiveBoardGame(g.gameId || g.id); },
      async onGameFinish(g) {
        if (g.status?.name === 'aborted') return;
        const gid = g.gameId || g.id;
        try {
          await new Promise((r) => setTimeout(r, 700));
          const pgn = await fetchLichessGamePgn(gid, state.lichessAuth.token);
          stopLiveGameResources(); state.liveGame = null;
          $('playActiveGame').classList.add('hidden'); $('playLobby').classList.remove('hidden');
          state.focusUsername = myName; state.playerAvatar = null;
          await getReview().reviewPgn(pgn, { focusUser: myName, autoFlip: true, gameRef: { type: 'lichess', id: gid } });
        } catch (_) {}
      },
    });
  }

  // Bind Lobby Inline Controls (0 accordions!)
  const stepBot = (dir) => {
    if (state.botOnline) {
      state.aiCenterLv = Math.max(3, Math.min(5, (Number(state.aiCenterLv) || 3) + dir));
      state.aiLevel = Math.max(1, Math.min(8, (Number(state.playSelection?.lv || state.aiLevel) || 3) + dir));
      state.playSelection = { kind: 'bot', elo: state.aiLevel * 300 + 500, lv: state.aiLevel };
      savePrefs({ aiCenterLv: state.aiCenterLv, aiLevel: state.aiLevel, playSelection: state.playSelection });
    } else {
      state.botCenterElo = Math.max(1200, Math.min(2200, (Number(state.botCenterElo) || 1400) + dir * 200));
      const curElo = Number(state.playSelection?.kind === 'bot' ? state.playSelection.elo : state.botCenterElo) || 1400;
      const nextElo = Math.max(600, Math.min(2600, curElo + dir * 200));
      state.playSelection = { kind: 'bot', elo: nextElo };
      savePrefs({ botCenterElo: state.botCenterElo, botElo: nextElo, playSelection: state.playSelection });
    }
    renderBotTiles();
  };
  $('botStepDown')?.addEventListener('click', () => stepBot(-1));
  $('botStepUp')?.addEventListener('click', () => stepBot(1));

  $('botSideSeg')?.querySelectorAll('.seg-btn').forEach((b) => b.addEventListener('click', () => {
    state.botColor = b.dataset.botSide;
    savePrefs({ botColor: state.botColor });
    syncPlayPresetUI();
  }));
  $('botModeToggle')?.querySelectorAll('.seg-btn').forEach((b) => b.addEventListener('click', () => {
    state.botOnline = b.dataset.botMode === 'online';
    state.playSelection = state.botOnline
      ? { kind: 'bot', elo: state.aiLevel * 300 + 500, lv: state.aiLevel }
      : { kind: 'bot', elo: state.botCenterElo || 1400 };
    savePrefs({ botOnline: state.botOnline, playSelection: state.playSelection });
    renderBotTiles();
  }));
  $('friendTcSeg')?.querySelectorAll('.seg-btn').forEach((b) => b.addEventListener('click', () => {
    state.challengeTc = b.dataset.ftc;
    savePrefs({ challengeTc: state.challengeTc });
    renderFriendsLobbyTiles();
  }));
  $('friendRatedPill')?.addEventListener('click', () => {
    state.challengeRated = !state.challengeRated;
    savePrefs({ challengeRated: state.challengeRated });
    syncPlayPresetUI();
  });
  $('onlineSpeedSeg')?.querySelectorAll('.seg-btn').forEach((b) => b.addEventListener('click', () => {
    state.onlineSpeed = b.dataset.ospeed;
    const first = (ONLINE_PRESETS[state.onlineSpeed] || ONLINE_PRESETS.rapid)[0];
    if (state.playSelection?.kind === 'rapid') state.playSelection = { kind: 'rapid', time: first.time, inc: first.inc };
    savePrefs({ onlineSpeed: state.onlineSpeed, playSelection: state.playSelection });
    renderOnlineTiles();
  }));
  $('onlineRatedPill')?.addEventListener('click', () => {
    state.seekRated = !state.seekRated;
    savePrefs({ seekRated: state.seekRated });
    syncPlayPresetUI();
  });
  $('sepAddFriendBtn')?.addEventListener('click', () => toggleFriendAddBar());
  $('closeFriendAddBtn')?.addEventListener('click', () => toggleFriendAddBar(false));

  $('mainPlayBtn').addEventListener('click', () => {
    if (state.cancelSeek) { state.cancelSeek(); state.cancelSeek = null; $('seekStatus').textContent = ''; syncPlayPresetUI(); return; }
    const sel = state.playSelection || { kind: 'bot', elo: 1400 };
    if (sel.kind === 'bot') state.botOnline ? launchOnlineStockfish() : startLocalBotGame(sel.elo, state.botColor || 'random');
    else if (sel.kind === 'friend' && sel.friend) sendFriendChallenge(sel.friend);
    else beginLichessSeek(sel.time || 10, sel.inc || 0, Boolean(state.seekRated));
  });

  for (const id of ['sheetLoginBtn', 'friendLoginBtn', 'friendResyncBtn']) $(id)?.addEventListener('click', () => startLichessLogin());
  $('sheetLogoutBtn').addEventListener('click', async () => {
    if (state.stopLichessStream) state.stopLichessStream();
    state.stopLichessStream = null;
    await logoutLichess(state.lichessAuth?.token);
    state.lichessAuth = null; state.lichessFriends = []; state.needFollowReauth = false;
    updateLichessAuthUI(); showToast('Signed out of Lichess');
  });
  const addFriendFromInput = () => {
    const target = $('challengeUserInput').value.trim();
    if (!target) { showToast('Enter a Lichess username', '#f7c631'); return; }
    recordRecentList('pinnedFriends', target, 12);
    state.playSelection = { kind: 'friend', friend: target };
    savePrefs({ playSelection: state.playSelection, challengeUser: target });
    renderFriendsLobbyTiles(); toggleFriendAddBar(false);
    showToast(`Added ${target} to Friends`);
  };
  $('pinFriendBtn').addEventListener('click', addFriendFromInput);
  $('challengeUserInput')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') addFriendFromInput(); });
  $('acceptChallengeBtn').addEventListener('click', async () => {
    if (!state.incomingChallenge || !state.lichessAuth?.token) return;
    const id = state.incomingChallenge.id; $('incomingChallengeBox').classList.add('hidden'); state.incomingChallenge = null;
    try { await acceptChallenge(state.lichessAuth.token, id); } catch (err) { showToast(err.message, '#fca5a5'); }
  });
  $('declineChallengeBtn').addEventListener('click', async () => {
    if (!state.incomingChallenge || !state.lichessAuth?.token) return;
    const id = state.incomingChallenge.id; $('incomingChallengeBox').classList.add('hidden'); state.incomingChallenge = null;
    try { await declineChallenge(state.lichessAuth.token, id); } catch (_) {}
  });
  $('liveDrawAbortBtn').addEventListener('click', async () => {
    const lg = state.liveGame;
    if (!lg) return;
    if (lg.isAutoPlay) {
      if (lg.status !== 'started') return;
      lg.autoPaused = !lg.autoPaused;
      renderPlayBoardAndBars();
      if (!lg.autoPaused) triggerLocalBotReply();
      return;
    }
    if (lg.isLocalBot) {
      if (lg.status !== 'started') return;
      const pops = lg.chess.turn() === lg.myColor && lg.movesUci.length >= 2 ? 2 : (lg.chess.turn() !== lg.myColor && lg.movesUci.length >= 1 ? 1 : 0);
      for (let i = 0; i < pops; i++) { lg.chess.undo(); lg.movesUci.pop(); }
      lg.selectedSq = null; lg.turnStartedAt = performance.now(); renderPlayBoardAndBars(); return;
    }
    if (!state.lichessAuth?.token) return;
    try {
      if (lg.movesUci.length < 2) { await abortBoardGame(state.lichessAuth.token, lg.id); showToast('Game aborted'); }
      else { await offerDrawBoardGame(state.lichessAuth.token, lg.id, true); showToast('Draw offered'); }
    } catch (err) { showToast(err.message, '#fca5a5'); }
  });
  $('liveResignBtn').addEventListener('click', async () => {
    const lg = state.liveGame;
    if (!lg) return;
    if (lg.isAutoPlay) { finishLocalBotGame('stopped', null); return; }
    if (!lg.resignConfirm) {
      lg.resignConfirm = true; renderPlayBoardAndBars();
      setTimeout(() => { if (state.liveGame === lg && lg.resignConfirm) { lg.resignConfirm = false; renderPlayBoardAndBars(); } }, 3500);
      return;
    }
    if (lg.isLocalBot) { finishLocalBotGame('resign', lg.myColor === 'w' ? 'black' : 'white'); return; }
    if (!state.lichessAuth?.token) return;
    try { await resignBoardGame(state.lichessAuth.token, lg.id); } catch (err) { showToast(err.message, '#fca5a5'); }
  });
  $('reviewFinishedLiveBtn').addEventListener('click', async () => {
    const lg = state.liveGame;
    if (!lg) return;
    const myName = lg.myColor === 'w' ? lg.white.name : lg.black.name;
    let pgn = '', gameRef = { type: 'pgn' };
    if (lg.isLocalBot) {
      const resTag = lg.winner === 'white' ? '1-0' : lg.winner === 'black' ? '0-1' : '1/2-1/2';
      lg.chess.header('White', lg.white.name, 'Black', lg.black.name, 'Result', resTag);
      if (lg.white.rating) lg.chess.header('WhiteElo', String(lg.white.rating));
      if (lg.black.rating) lg.chess.header('BlackElo', String(lg.black.rating));
      pgn = lg.chess.pgn();
    } else {
      gameRef = { type: 'lichess', id: lg.id };
      pgn = await fetchLichessGamePgn(lg.id, state.lichessAuth?.token || null);
    }
    stopLiveGameResources(); state.liveGame = null;
    $('playActiveGame').classList.add('hidden'); $('playLobby').classList.remove('hidden');
    await getReview().reviewPgn(pgn, { focusUser: myName, autoFlip: true, gameRef });
  });
  $('backToLobbyBtn').addEventListener('click', () => {
    stopLiveGameResources(); state.liveGame = null;
    $('playActiveGame').classList.add('hidden'); $('playLobby').classList.remove('hidden');
    syncViews();
  });

  renderBotTiles();
  renderFriendsLobbyTiles();
  renderOnlineTiles();

  return { renderPlayBoardAndBars, updateLichessAuthUI, syncLichessFollowing, connectLichessLiveStream, getTopFriendsList, startAutoPlayGame };
}
