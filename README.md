# lichess.me

Instant client-side chess game review powered by **WebGPU** ([Maia-3 Chessformer](https://huggingface.co/bqrio/maia3-onnx)) and live play on **Lichess** — built as a lightweight mobile-ready PWA.

## Features

- **Play on Lichess** (OAuth 2.0 PKCE, no backend secrets):
  - Public matchmaking (Rapid & Classical via Board API)
  - Friend challenges (Blitz & Rapid) with incoming challenge accept/decline
  - Stockfish AI (levels 1–8)
  - Live clocks, legal move hints, promotion picker, and automatic review when a game ends
- **Instant Game Review (~70–100 ms on WebGPU)**:
  - Single-batch GPU evaluation of an entire game via `onnxruntime-web` (WebGPU with WASM fallback)
  - Chess.com-style move classifications (`Brilliant`, `Great`, `Tricky`, `Book`, `Best`, `Excellent`, `Good`, `Inaccuracy`, `Mistake`, `Miss`, `Blunder`), accuracy scores, clickable eval graph, best-move arrow, and interactive retry mode
- **Multi-source Import**:
  - Lichess username history & game URLs
  - Chess.com username history & live/daily game URLs
  - Raw PGN & interactive single-position FEN explorer
- **PWA & Mobile-first**:
  - Installable standalone app with custom icons, Service Worker, and touch swipe navigation

## Run Locally

Requires [Bun](https://bun.sh):

```bash
bun server.ts
```

Open `http://localhost:3333` (or the LAN URL printed in the terminal from your phone on the same Wi-Fi).

## Files

- `index.html` — Single-page UI (Play / Analyze, mobile responsive)
- `analyzer.js` — Maia-3 ONNX WebGPU batch evaluator, move classifier, FEN analyzer
- `lichess.js` — Lichess OAuth PKCE, games fetcher, live event stream, Board Play API
- `pieces.js` — Inline Neo-Staunton SVG chess pieces
- `server.ts` — Local static server + ONNX model cache + Chess.com / Lichess proxy
- `manifest.webmanifest`, `sw.js`, `icon.svg`, `icon-*.png` — PWA manifest, Service Worker, and app icons

## TODO

- [ ] Generate `@ChessMakta`-style short videos from game analyses (key blunders, brilliancies, animated board & commentary)
- [ ] Optional silent second-pass Stockfish WASM check on critical mistakes for exact tactical refutation lines
- [ ] Deploy as static HTTPS PWA (Cloudflare Pages / Vercel) for 1-tap iOS/Android Home Screen install with WebGPU
