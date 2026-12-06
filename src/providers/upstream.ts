import type { AddonStream, AddonTrack } from "../types.ts";
import type { AudioProvider, SearchOptions, StreamOptions } from "./types.ts";

/**
 * Proxies search and stream resolution to an external lossless audio backend
 * configured via `UPSTREAM_BASE_URL` and optional `UPSTREAM_API_KEY`.
 */
export class UpstreamProxyProvider implements AudioProvider {
  readonly name = "upstream";
  private readonly baseUrl: string;
  private readonly apiKey: string;

  constructor(baseUrl: string, apiKey = "") {
    this.baseUrl = baseUrl.trim().replace(/\/+$/, "");
    this.apiKey = apiKey.trim();
  }

  private headers(extra?: Record<string, string>): Record<string, string> {
    const out: Record<string, string> = {
      Accept: "application/json",
      ...extra,
    };
    if (this.apiKey) {
      out.Authorization = `Bearer ${this.apiKey}`;
    }
    return out;
  }

  async search(query: string, opts: SearchOptions): Promise<AddonTrack[]> {
    const url = new URL(`${this.baseUrl}/search`);
    url.searchParams.set("q", query);
    url.searchParams.set("quality", opts.quality);
    url.searchParams.set("atmos", opts.atmos);

    const res = await fetch(url, {
      headers: this.headers(),
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) {
      throw new Error(`Upstream search failed (${res.status})`);
    }
    const payload = (await res.json()) as { tracks?: AddonTrack[] } | AddonTrack[];
    const tracks = Array.isArray(payload) ? payload : (payload.tracks ?? []);
    return tracks.map((t) => ({
      ...t,
      bitDepth: t.bitDepth || (opts.quality === "hi_res" ? 24 : 16),
      sampleRate: t.sampleRate || (opts.quality === "hi_res" ? 96000 : 44100),
    }));
  }

  async resolveStream(id: string, opts: StreamOptions): Promise<AddonStream | null> {
    const url = new URL(`${this.baseUrl}/stream/${encodeURIComponent(id)}`);
    url.searchParams.set("quality", opts.quality);
    url.searchParams.set("atmos", opts.atmos);

    const res = await fetch(url, {
      headers: this.headers({ "X-LW-Intent": opts.intent }),
      signal: AbortSignal.timeout(8000),
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`Upstream stream failed (${res.status})`);
    }
    const stream = (await res.json()) as AddonStream;
    return {
      ...stream,
      bitDepth: stream.bitDepth || (opts.quality === "hi_res" ? 24 : 16),
      sampleRate: stream.sampleRate || (opts.quality === "hi_res" ? 96000 : 44100),
    };
  }
}
