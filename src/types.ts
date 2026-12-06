export type QualityTier = "atmos" | "hi_res" | "lossless" | "high" | "low";

export type AtmosMode = "auto" | "none";

export interface AddonManifest {
  id: string;
  name: string;
  version: string;
  resources: string[];
  root: string;
}

export interface AddonTrack {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  format: string;
  audioQuality: string;
  quality: string;
  atmos: boolean;
  artworkURL?: string;
  bitDepth: number;
  sampleRate: number;
  streamURL?: string;
}

export interface AddonSearchResponse {
  tracks: AddonTrack[];
}

export interface AddonStream {
  url: string;
  directUrl?: string;
  format: string;
  codec: string;
  quality: string;
  audioQuality: string;
  bitDepth: number;
  sampleRate: number;
  bitrate?: number;
  atmos: boolean;
}

export interface CatalogVariant {
  quality: QualityTier;
  url: string;
  format: string;
  codec: string;
  bitDepth: number;
  sampleRate: number;
  bitrate?: number;
  atmos?: boolean;
}

export interface CatalogEntry {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  artworkURL?: string;
  variants: CatalogVariant[];
}
