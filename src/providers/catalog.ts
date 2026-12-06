import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { AddonStream, AddonTrack, CatalogEntry } from "../types.ts";
import {
  type AudioProvider,
  type SearchOptions,
  type StreamOptions,
  selectVariant,
  toAudioQualityLabel,
} from "./types.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SAMPLE_CATALOG_PATH = resolve(__dirname, "..", "catalog.sample.json");

export class CatalogProvider implements AudioProvider {
  readonly name = "catalog";
  private readonly catalogUrl: string;
  private cachedEntries: CatalogEntry[] | null = null;
  private cacheExpiresAt = 0;
  private readonly cacheTtlMs = 60_000;

  constructor(catalogUrl = "") {
    this.catalogUrl = catalogUrl.trim();
  }

  private async loadCatalog(): Promise<CatalogEntry[]> {
    const now = Date.now();
    if (this.cachedEntries && now < this.cacheExpiresAt) {
      return this.cachedEntries;
    }

    let entries: CatalogEntry[];
    if (this.catalogUrl) {
      const res = await fetch(this.catalogUrl, {
        signal: AbortSignal.timeout(5000),
        headers: { Accept: "application/json" },
      });
      if (!res.ok) {
        throw new Error(`Failed to fetch CATALOG_URL (${res.status})`);
      }
      const data = (await res.json()) as unknown;
      entries = Array.isArray(data) ? (data as CatalogEntry[]) : [];
    } else {
      const raw = await readFile(SAMPLE_CATALOG_PATH, "utf8");
      entries = JSON.parse(raw) as CatalogEntry[];
    }

    this.cachedEntries = entries;
    this.cacheExpiresAt = now + this.cacheTtlMs;
    return entries;
  }

  async search(query: string, opts: SearchOptions): Promise<AddonTrack[]> {
    const entries = await this.loadCatalog();
    const terms = query
      .toLowerCase()
      .split(/\s+/)
      .map((t) => t.trim())
      .filter(Boolean);

    const matched = entries.filter((entry) => {
      if (terms.length === 0) return true;
      const haystack = `${entry.title} ${entry.artist} ${entry.album}`.toLowerCase();
      return terms.every((term) => haystack.includes(term));
    });

    return matched.flatMap((entry) => {
      const variant = selectVariant(entry.variants, opts.quality, opts.atmos);
      if (!variant) return [];
      const audioQuality = toAudioQualityLabel(variant);
      return [
        {
          id: entry.id,
          title: entry.title,
          artist: entry.artist,
          album: entry.album,
          duration: entry.duration,
          format: variant.format,
          audioQuality,
          quality: variant.quality,
          atmos: Boolean(variant.atmos),
          artworkURL: entry.artworkURL,
          bitDepth: variant.bitDepth,
          sampleRate: variant.sampleRate,
        },
      ];
    });
  }

  async resolveStream(id: string, opts: StreamOptions): Promise<AddonStream | null> {
    const entries = await this.loadCatalog();
    const entry = entries.find((e) => e.id === id);
    if (!entry) return null;

    const variant = selectVariant(entry.variants, opts.quality, opts.atmos);
    if (!variant) return null;

    return {
      url: variant.url,
      directUrl: variant.url,
      format: variant.format,
      codec: variant.codec,
      quality: variant.quality,
      audioQuality: toAudioQualityLabel(variant),
      bitDepth: variant.bitDepth,
      sampleRate: variant.sampleRate,
      bitrate: variant.bitrate,
      atmos: Boolean(variant.atmos),
    };
  }
}
