import { mkdir } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';

const ROOT = import.meta.dir;
const CACHE_DIR = join(ROOT, '.model-cache');
const PORT = Number(process.env.PORT || 3333);
const UA = 'lichess.me/1.0 (local-dev)';

const ALLOWED_MODELS = new Set([
  'maia3-5m.fp16.onnx',
  'maia3-3m-ablation.fp16.onnx',
  'maia3-23m.fp16.onnx',
]);

// Chess.com TCN (Two-Character Notation) decoder
const TCN_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!?{~}(^)[_]@#$';
const TCN_PROMO = 'qnrbkp';

function decodeChessComTcn(tcn: string) {
  const moves: Array<{ from: string; to: string; promotion?: string }> = [];
  for (let i = 0; i + 1 < tcn.length; i += 2) {
    let f = TCN_CHARS.indexOf(tcn[i]);
    let t = TCN_CHARS.indexOf(tcn[i + 1]);
    if (f < 0 || t < 0) continue;

    let promotion: string | undefined;
    if (t > 63) {
      promotion = TCN_PROMO[Math.floor((t - 64) / 3)];
      const delta = ((t - 64) % 3) - 1;
      t = f + (f < 16 ? -8 : 8) + delta;
    }

    if (f > 75) {
      // Piece drop (Crazyhouse), ignore for standard chess
      continue;
    }

    const fromSq = 'abcdefgh'[f % 8] + String(Math.floor(f / 8) + 1);
    const toSq = 'abcdefgh'[t % 8] + String(Math.floor(t / 8) + 1);
    moves.push(promotion ? { from: fromSq, to: toSq, promotion } : { from: fromSq, to: toSq });
  }
  return moves;
}

function getLanIp() {
  for (const list of Object.values(networkInterfaces())) {
    for (const iface of list || []) {
      if (iface.family === 'IPv4' && !iface.internal) return iface.address;
    }
  }
  return null;
}

await mkdir(CACHE_DIR, { recursive: true });

function countPgnMoves(pgn: string) {
  const body = pgn.replace(/\[[^\]]*\]/g, ' ').replace(/\{[^}]*\}/g, ' ');
  const nums = body.match(/\b(\d+)\.(?!\.)/g);
  if (!nums || !nums.length) return 0;
  return Number(nums[nums.length - 1].replace('.', '')) || 0;
}

async function fetchChessComGames(username: string, maxGames = 50) {
  const clean = username.toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (!clean) throw new Error('Invalid username');
  const limit = Math.max(15, Math.min(5000, Number(maxGames) || 50));

  const [profileRes, archRes] = await Promise.all([
    fetch(`https://api.chess.com/pub/player/${clean}`, { headers: { 'User-Agent': UA } }),
    fetch(`https://api.chess.com/pub/player/${clean}/games/archives`, { headers: { 'User-Agent': UA } }),
  ]);

  if (!archRes.ok) {
    throw new Error(`Chess.com API HTTP ${archRes.status}`);
  }

  const profile = profileRes.ok ? await profileRes.json() : { username: clean };
  const { archives = [] } = await archRes.json();
  const games: any[] = [];

  // Fetch monthly archives in small parallel batches of 5 for fast 500/All loads
  for (let i = archives.length - 1; i >= 0 && games.length < limit; ) {
    const batchSize = limit >= 500 ? 5 : 2;
    const urls: string[] = [];
    for (let k = 0; k < batchSize && i >= 0; k++, i--) urls.push(archives[i]);
    const responses = await Promise.all(
      urls.map((u) => fetch(u, { headers: { 'User-Agent': UA } }).then((r) => (r.ok ? r.json() : null)).catch(() => null))
    );
    for (const data of responses) {
      if (!data?.games) continue;
      const list = data.games.filter((g: any) => g.pgn && g.rules === 'chess').reverse();
      for (const g of list) {
        games.push({
          url: g.url,
          id: g.url?.split('/').pop() || '',
          endTime: g.end_time,
          timeClass: g.time_class,
          timeControl: g.time_control,
          moves: countPgnMoves(g.pgn || ''),
          white: {
            username: g.white?.username || 'White',
            rating: g.white?.rating || 0,
            result: g.white?.result || '',
          },
          black: {
            username: g.black?.username || 'Black',
            rating: g.black?.rating || 0,
            result: g.black?.result || '',
          },
          pgn: g.pgn,
        });
        if (games.length >= limit) break;
      }
      if (games.length >= limit) break;
    }
  }

  return {
    player: {
      username: profile.username || clean,
      avatar: profile.avatar || null,
      country: profile.country?.split('/').pop() || '',
    },
    games,
    hasMore: archives.length > 0 && games.length >= limit,
  };
}

async function fetchChessComSingleGame(type: string, gameId: string) {
  const kind = type === 'daily' ? 'daily' : 'live';
  const cleanId = gameId.replace(/[^0-9]/g, '');
  if (!cleanId) throw new Error('Invalid Chess.com game ID');

  const res = await fetch(`https://www.chess.com/callback/${kind}/game/${cleanId}`, {
    headers: { 'User-Agent': UA },
  });
  if (!res.ok) throw new Error(`Chess.com game HTTP ${res.status}`);
  const data = await res.json();
  const game = data?.game;
  if (!game?.moveList) throw new Error('Game not found or no moves');

  const headers = game.pgnHeaders || {};
  const uciMoves = decodeChessComTcn(game.moveList);
  const moveTimestamps = typeof game.moveTimestamps === 'string' && game.moveTimestamps.length
    ? game.moveTimestamps.split(',').map((v: string) => Number(v)).filter((n: number) => Number.isFinite(n))
    : [];
  const pTop = data?.players?.top;
  const pBot = data?.players?.bottom;
  const avatarMap: Record<string, string> = {};
  if (pTop?.username && pTop?.avatarUrl) avatarMap[String(pTop.username).toLowerCase()] = pTop.avatarUrl;
  if (pBot?.username && pBot?.avatarUrl) avatarMap[String(pBot.username).toLowerCase()] = pBot.avatarUrl;
  return {
    headers,
    initialFen: game.initialSetup || '',
    uciMoves,
    moveTimestamps,
    avatars: {
      white: avatarMap[String(headers.White || '').toLowerCase()] || null,
      black: avatarMap[String(headers.Black || '').toLowerCase()] || null,
    },
  };
}

Bun.serve({
  hostname: '0.0.0.0',
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);
    const pathname = url.pathname === '/' ? '/index.html' : url.pathname;

    // Local caching proxy for Hugging Face ONNX models
    if (pathname.startsWith('/models/')) {
      const filename = pathname.slice('/models/'.length);
      if (!ALLOWED_MODELS.has(filename)) {
        return new Response('Model not allowed', { status: 404 });
      }

      const cachedPath = join(CACHE_DIR, filename);
      const cachedFile = Bun.file(cachedPath);

      if (await cachedFile.exists()) {
        return new Response(cachedFile, {
          headers: {
            'content-type': 'application/octet-stream',
            'cache-control': 'public, max-age=31536000, immutable',
          },
        });
      }

      const hfUrl = `https://huggingface.co/bqrio/maia3-onnx/resolve/main/${filename}`;
      console.log(`[proxy] Downloading ${filename} from Hugging Face...`);
      const upstream = await fetch(hfUrl);
      if (!upstream.ok) {
        return new Response(`Upstream error: ${upstream.status}`, { status: 502 });
      }

      const buf = await upstream.arrayBuffer();
      await Bun.write(cachedPath, buf);
      console.log(`[proxy] Cached (${(buf.byteLength / 1024 / 1024).toFixed(1)} MB)`);

      return new Response(buf, {
        headers: {
          'content-type': 'application/octet-stream',
          'content-length': String(buf.byteLength),
          'cache-control': 'public, max-age=31536000, immutable',
        },
      });
    }

    // Chess.com single game URL proxy (/chesscom/game/live/174514605752)
    if (pathname.startsWith('/chesscom/game/')) {
      const parts = pathname.slice('/chesscom/game/'.length).split('/');
      const [type, gameId] = parts.length >= 2 ? parts : ['live', parts[0]];
      try {
        const payload = await fetchChessComSingleGame(type, gameId);
        return Response.json(payload, { headers: { 'cache-control': 'no-cache' } });
      } catch (err: any) {
        return Response.json({ error: err.message }, { status: 502 });
      }
    }

    // Chess.com player games PubAPI proxy
    if (pathname.startsWith('/chesscom/player/')) {
      const username = decodeURIComponent(pathname.slice('/chesscom/player/'.length));
      const maxGames = Number(url.searchParams.get('max')) || 100;
      try {
        const payload = await fetchChessComGames(username, maxGames);
        return Response.json(payload, { headers: { 'cache-control': 'no-cache' } });
      } catch (err: any) {
        return Response.json({ error: err.message }, { status: 502 });
      }
    }

    // Lichess user games fallback proxy
    if (pathname.startsWith('/lichess/user/')) {
      const username = decodeURIComponent(pathname.slice('/lichess/user/'.length)).replace(/[^a-zA-Z0-9_-]/g, '');
      const max = Math.min(5000, Math.max(1, Number(url.searchParams.get('max') || 50)));
      const until = url.searchParams.get('until');
      const since = url.searchParams.get('since');
      const untilQs = until ? `&until=${encodeURIComponent(until)}` : '';
      const sinceQs = since ? `&since=${encodeURIComponent(since)}` : '';
      const auth = req.headers.get('authorization');
      const headers: Record<string, string> = { Accept: 'application/x-ndjson', 'User-Agent': UA };
      if (auth) headers.Authorization = auth;
      const upstream = await fetch(
        `https://lichess.org/api/games/user/${encodeURIComponent(username)}?max=${max}${untilQs}${sinceQs}&pgnInJson=true&opening=true&clocks=true&evals=false`,
        { headers }
      );
      return new Response(await upstream.text(), {
        status: upstream.status,
        headers: { 'content-type': 'application/x-ndjson; charset=utf-8' },
      });
    }

    // Lichess PGN export proxy
    if (pathname.startsWith('/lichess/')) {
      const gameId = pathname.slice('/lichess/'.length).replace(/[^a-zA-Z0-9]/g, '').slice(0, 12);
      if (gameId.length < 8) return new Response('Invalid Lichess game ID', { status: 400 });
      const upstream = await fetch(`https://lichess.org/game/export/${gameId}?evals=0&clocks=1`, {
        headers: { Accept: 'application/x-chess-pgn', 'User-Agent': UA },
      });
      if (!upstream.ok) return new Response(`Lichess HTTP ${upstream.status}`, { status: upstream.status });
      return new Response(await upstream.text(), { headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }

    // Static files
    const filePath = join(ROOT, pathname);
    const file = Bun.file(filePath);
    if (await file.exists()) {
      const headers: Record<string, string> = {};
      if (pathname.endsWith('.webmanifest')) headers['content-type'] = 'application/manifest+json; charset=utf-8';
      else if (pathname.endsWith('.svg')) headers['content-type'] = 'image/svg+xml';
      else if (pathname === '/sw.js') headers['service-worker-allowed'] = '/';
      return new Response(file, { headers });
    }

    // SPA pretty URL fallback (/@user, /c/user, /XJMBux0m, /c/174514605752, /local, /analyze, /fen, /pgn)
    if (!/\.[a-z0-9]{2,5}$/i.test(pathname)) {
      return new Response(Bun.file(join(ROOT, 'index.html')), {
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    }

    return new Response('Not found', { status: 404 });
  },
});

const lan = getLanIp();
console.log(`lichess.me ready on:`);
console.log(`  Local  : http://localhost:${PORT}`);
if (lan) console.log(`  Mobile : http://${lan}:${PORT}`);
