# LastWave Lossless Hi-Res Audio Addon (Vercel-Ready)

A custom **Lossless & Hi-Res (up to 24-bit / 192 kHz FLAC)** HTTP addon server implementing the [LastWave-Native](https://github.com/Clash-Projects/LastWave-Native) Addon Protocol (`manifest.json`, `/search`, `/prewarm/:id`, `/stream/:id`, plus optional `/a/:token/...` HMAC-SHA256 request signing).

## Endpoints Implemented

- `GET /manifest.json` — Addon metadata & declared resources (`search`, `stream`)
- `GET /search?q=...&quality=hi_res|lossless|high|low|atmos&atmos=auto|none` — Track search with bit depth & sample rate metadata
- `GET /prewarm/:id?quality=...&atmos=...` — Single-flight background stream preparation (`202 {"state":"started"|"duplicate"}`)
- `GET /stream/:id?quality=...&atmos=...` — Direct stream/download URL + `bitDepth`, `sampleRate`, `codec`, `X-Stream-Cache`, and `Server-Timing` headers

## Quick Start (Local)

```bash
pnpm dev
# or
node src/server.ts
```

Run tests:

```bash
pnpm test
```

## Deploy to Vercel

1. Push this directory to a GitHub repository (or run `vercel` CLI from this folder).
2. Vercel automatically detects `vercel.json` and `api/index.ts` (zero runtime dependencies).
3. Configure environment variables in Vercel Project Settings (see `.env.example`):
   - `CATALOG_URL`: URL to your hosted JSON catalog of FLAC/WAV/ALAC files (e.g., Cloudflare R2, S3, GitHub Raw). Falls back to `src/catalog.sample.json` if unset.
   - `UPSTREAM_BASE_URL` / `UPSTREAM_API_KEY`: Optional external lossless backend to proxy.
   - `ADDON_ALLOWED_TOKENS` / `ADDON_CLIENT_SECRET`: Optional token & HMAC-SHA256 auth.
4. Copy your Vercel deployment URL (e.g. `https://your-addon.vercel.app`) and paste it into **LastWave → Settings → Provider Modules → Addon URL**.
