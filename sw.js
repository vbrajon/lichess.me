// Service Worker for lichess.me PWA
const CACHE_NAME = 'lichess-me-pwa-v18';
const APP_SHELL = [
  '/',
  '/index.html',
  '/index.css',
  '/index.js',
  '/board.js',
  '/play.js',
  '/review.js',
  '/insights.js',
  '/puzzles.js',
  '/stockfish.js',
  '/analyzer.js',
  '/engine/stockfish-19-lite-single.js',
  '/engine/stockfish-19-lite-single.wasm',
  '/lichess.js',
  '/pieces.js',
  '/manifest.webmanifest',
  '/icon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/apple-touch-icon.png',
  '/sounds/move.mp3',
  '/sounds/capture.mp3',
  '/sounds/end.mp3',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME && !k.startsWith('lichess-me-models')).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Never intercept live streams, OAuth, APIs, or large ONNX weights (cached separately)
  if (
    url.origin !== self.location.origin ||
    url.pathname.startsWith('/chesscom/') ||
    url.pathname.startsWith('/lichess/') ||
    url.pathname.startsWith('/models/')
  ) {
    return;
  }

  // Network-first for app shell so updates arrive immediately, falling back to cache offline
  event.respondWith(
    fetch(request)
      .then((res) => {
        if (res.ok) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(request).then((cached) => cached || caches.match('/index.html')))
  );
});
