import type { IncomingMessage, ServerResponse } from "node:http";
import { loadAuthConfig, verifyRequestAuth, type AuthConfig } from "./auth.ts";
import { CatalogProvider } from "./providers/catalog.ts";
import {
  normalizeAtmosMode,
  normalizeQualityTier,
  type AudioProvider,
} from "./providers/types.ts";
import { UpstreamProxyProvider } from "./providers/upstream.ts";
import type { AddonManifest, AddonStream } from "./types.ts";

export interface AddonAppOptions {
  provider?: AudioProvider;
  authConfig?: AuthConfig;
  manifest?: Partial<AddonManifest>;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const STREAM_CACHE_TTL_MS = 120_000;
const SEARCH_CACHE_TTL_MS = 30_000;
const MAX_CONCURRENT_PREWARMS = 4;
const VALID_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;

export function createAddonHandler(options: AddonAppOptions = {}) {
  const env = process.env;
  const authConfig = options.authConfig ?? loadAuthConfig(env);
  const provider: AudioProvider =
    options.provider ??
    (env.UPSTREAM_BASE_URL?.trim()
      ? new UpstreamProxyProvider(env.UPSTREAM_BASE_URL, env.UPSTREAM_API_KEY)
      : new CatalogProvider(env.CATALOG_URL));

  const manifest: AddonManifest = {
    id: options.manifest?.id ?? (env.ADDON_ID?.trim() || "custom-lossless-hires"),
    name: options.manifest?.name ?? (env.ADDON_NAME?.trim() || "Custom Hi-Res Lossless"),
    version: options.manifest?.version ?? (env.ADDON_VERSION?.trim() || "1.0.0"),
    resources: options.manifest?.resources ?? ["search", "stream"],
    root: options.manifest?.root ?? "",
  };

  const streamCache = new Map<string, CacheEntry<AddonStream>>();
  const searchCache = new Map<string, CacheEntry<unknown>>();
  const inFlightStreams = new Map<string, Promise<AddonStream | null>>();

  function getCached<T>(cache: Map<string, CacheEntry<T>>, key: string): T | null {
    const hit = cache.get(key);
    if (!hit) return null;
    if (Date.now() >= hit.expiresAt) {
      cache.delete(key);
      return null;
    }
    return hit.value;
  }

  async function resolveStreamSingleFlight(
    key: string,
    id: string,
    quality: ReturnType<typeof normalizeQualityTier>,
    atmos: ReturnType<typeof normalizeAtmosMode>,
    intent: "stream" | "download"
  ): Promise<{ stream: AddonStream | null; cacheState: "HIT" | "MISS" | "COALESCED" }> {
    const cached = getCached(streamCache, key);
    if (cached) {
      return { stream: cached, cacheState: "HIT" };
    }

    const existing = inFlightStreams.get(key);
    if (existing) {
      const stream = await existing;
      return { stream, cacheState: "COALESCED" };
    }

    const promise = provider
      .resolveStream(id, { quality, atmos, intent })
      .then((stream) => {
        if (stream) {
          streamCache.set(key, {
            value: stream,
            expiresAt: Date.now() + STREAM_CACHE_TTL_MS,
          });
        }
        return stream;
      })
      .finally(() => {
        inFlightStreams.delete(key);
      });

    inFlightStreams.set(key, promise);
    const stream = await promise;
    return { stream, cacheState: "MISS" };
  }

  return async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const started = performance.now();
    const method = (req.method ?? "GET").toUpperCase();

    if (method === "OPTIONS") {
      sendJson(res, 204, null);
      return;
    }

    if (method !== "GET" && method !== "HEAD") {
      sendJson(res, 405, { error: "Method not allowed" });
      return;
    }

    const host = req.headers.host ?? "localhost";
    const parsedUrl = new URL(req.url ?? "/", `http://${host}`);
    const pathname = parsedUrl.pathname;

    const auth = verifyRequestAuth(pathname, method, req.headers, authConfig);
    if (!auth.ok) {
      sendJson(res, auth.status ?? 403, { error: auth.error ?? "Forbidden" });
      return;
    }

    const route = auth.strippedPath;

    if (route === "/" || route === "/health") {
      sendJson(res, 200, {
        ok: true,
        provider: provider.name,
        manifest,
        endpoints: ["/manifest.json", "/search", "/prewarm/:id", "/stream/:id"],
      });
      return;
    }

    if (route === "/manifest.json" || route === "/manifest") {
      const elapsed = (performance.now() - started).toFixed(1);
      sendJson(res, 200, manifest, {
        "Cache-Control": "public, max-age=300",
        "Server-Timing": `manifest;dur=${elapsed}`,
      });
      return;
    }

    if (route === "/search") {
      const q = (parsedUrl.searchParams.get("q") ?? "").trim();
      const quality = normalizeQualityTier(parsedUrl.searchParams.get("quality"));
      const atmos = normalizeAtmosMode(parsedUrl.searchParams.get("atmos"));

      if (!q) {
        sendJson(res, 200, { tracks: [] });
        return;
      }

      const cacheKey = `${q.toLowerCase()}|${quality}|${atmos}`;
      const cached = getCached(searchCache, cacheKey);
      if (cached) {
        const elapsed = (performance.now() - started).toFixed(1);
        sendJson(res, 200, cached, {
          "X-Search-Cache": "HIT",
          "Server-Timing": `cache;dur=${elapsed}`,
        });
        return;
      }

      try {
        const tracks = await provider.search(q, { quality, atmos });
        const body = { tracks };
        searchCache.set(cacheKey, {
          value: body,
          expiresAt: Date.now() + SEARCH_CACHE_TTL_MS,
        });
        const elapsed = (performance.now() - started).toFixed(1);
        sendJson(res, 200, body, {
          "X-Search-Cache": "MISS",
          "Server-Timing": `upstream;dur=${elapsed}`,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : "Search failed";
        sendJson(res, 502, { error: message });
      }
      return;
    }

    if (route.startsWith("/prewarm/")) {
      const id = decodeURIComponent(route.slice("/prewarm/".length)).trim();
      if (!VALID_ID_RE.test(id)) {
        sendJson(res, 400, { error: "Invalid track id" });
        return;
      }

      const quality = normalizeQualityTier(parsedUrl.searchParams.get("quality"));
      const atmos = normalizeAtmosMode(parsedUrl.searchParams.get("atmos"));
      const key = `${id}|${quality}|${atmos}`;

      if (getCached(streamCache, key) || inFlightStreams.has(key)) {
        sendJson(res, 202, { state: "duplicate" });
        return;
      }

      if (inFlightStreams.size >= MAX_CONCURRENT_PREWARMS) {
        sendJson(res, 503, { state: "busy" });
        return;
      }

      void resolveStreamSingleFlight(key, id, quality, atmos, "stream").catch(() => {});
      sendJson(res, 202, { state: "started" });
      return;
    }

    if (route.startsWith("/stream/")) {
      const id = decodeURIComponent(route.slice("/stream/".length)).trim();
      if (!VALID_ID_RE.test(id)) {
        sendJson(res, 400, { error: "Invalid track id" });
        return;
      }

      const quality = normalizeQualityTier(parsedUrl.searchParams.get("quality"));
      const atmos = normalizeAtmosMode(parsedUrl.searchParams.get("atmos"));
      const intentHeader = String(req.headers["x-lw-intent"] ?? "stream").toLowerCase();
      const intent = intentHeader === "download" ? "download" : "stream";
      const key = `${id}|${quality}|${atmos}`;

      try {
        const { stream, cacheState } = await resolveStreamSingleFlight(
          key,
          id,
          quality,
          atmos,
          intent
        );
        if (!stream) {
          sendJson(res, 404, { error: "Track not found" });
          return;
        }
        const elapsed = (performance.now() - started).toFixed(1);
        sendJson(res, 200, stream, {
          "X-Stream-Cache": cacheState,
          "Server-Timing": `total;dur=${elapsed}`,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : "Stream resolution failed";
        sendJson(res, 502, { error: message });
      }
      return;
    }

    sendJson(res, 404, { error: "Not found" });
  };
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  extraHeaders: Record<string, string> = {}
): void {
  const headers: Record<string, string> = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-LW-Intent, X-LW-TS, X-LW-Sign, X-LW-Warm-Target",
    ...extraHeaders,
  };

  if (body === null || status === 204) {
    res.writeHead(status, headers);
    res.end();
    return;
  }

  headers["Content-Type"] = "application/json; charset=utf-8";
  res.writeHead(status, headers);
  res.end(JSON.stringify(body));
}
