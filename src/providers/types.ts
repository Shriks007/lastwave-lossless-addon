import type { AddonStream, AddonTrack, AtmosMode, CatalogVariant, QualityTier } from "../types.ts";

export interface SearchOptions {
  quality: QualityTier;
  atmos: AtmosMode;
}

export interface StreamOptions {
  quality: QualityTier;
  atmos: AtmosMode;
  intent: "stream" | "download";
}

export interface AudioProvider {
  readonly name: string;
  search(query: string, opts: SearchOptions): Promise<AddonTrack[]>;
  resolveStream(id: string, opts: StreamOptions): Promise<AddonStream | null>;
}

const TIER_RANK: Record<QualityTier, number> = {
  low: 1,
  high: 2,
  lossless: 3,
  hi_res: 4,
  atmos: 5,
};

export function normalizeQualityTier(raw: string | null | undefined): QualityTier {
  switch ((raw ?? "").trim().toLowerCase()) {
    case "atmos":
      return "atmos";
    case "hi_res":
    case "hires":
    case "hi-res":
      return "hi_res";
    case "lossless":
      return "lossless";
    case "high":
      return "high";
    case "low":
      return "low";
    default:
      return "hi_res";
  }
}

export function normalizeAtmosMode(raw: string | null | undefined): AtmosMode {
  return (raw ?? "").trim().toLowerCase() === "auto" ? "auto" : "none";
}

export function toAudioQualityLabel(variant: Pick<CatalogVariant, "quality" | "bitDepth" | "atmos">): string {
  if (variant.atmos || variant.quality === "atmos") return "DOLBY_ATMOS";
  if (variant.quality === "hi_res" || variant.bitDepth > 16) return "HI_RES_LOSSLESS";
  if (variant.quality === "lossless") return "LOSSLESS";
  if (variant.quality === "high") return "HIGH";
  return "LOW";
}

/**
 * Selects the best matching stream variant for the requested quality tier.
 * Prefers the highest variant <= requested tier; falls back to the lowest available above it.
 */
export function selectVariant(
  variants: CatalogVariant[],
  requested: QualityTier,
  atmos: AtmosMode
): CatalogVariant | null {
  if (variants.length === 0) return null;

  const eligible = atmos === "auto"
    ? variants
    : variants.filter((v) => !v.atmos && v.quality !== "atmos");

  const pool = eligible.length > 0 ? eligible : variants;
  const targetRank = TIER_RANK[requested];

  const sorted = [...pool].sort((a, b) => TIER_RANK[b.quality] - TIER_RANK[a.quality]);
  const atOrBelow = sorted.find((v) => TIER_RANK[v.quality] <= targetRank);
  return atOrBelow ?? sorted[sorted.length - 1];
}
