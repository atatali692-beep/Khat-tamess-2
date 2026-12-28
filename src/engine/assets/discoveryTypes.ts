import type { UnitType } from '../../game/types';

export type AssetSourceId = 'mint' | 'polyhaven' | 'sketchfab' | 'fab' | 'upload';

export type AssetCategoryFilter =
  | 'all'
  | 'soldier'
  | 'tank'
  | 'jet'
  | 'heli'
  | 'artillery'
  | 'sam'
  | 'apc'
  | 'building';

export interface AssetLicenseInfo {
  label: string;
  slug: string;
  commercialAllowed: boolean;
  attributionRequired: boolean;
  attributionText: string;
  verifiedFromApi: boolean;
}

export interface DiscoveredAsset {
  id: string;
  source: Exclude<AssetSourceId, 'upload'>;
  sourceLabelAr: string;
  name: string;
  description?: string;
  author: string;
  category: string;
  format: 'GLB' | 'glTF' | 'ZIP';
  thumbnailUrl: string;
  viewerUrl: string;
  embedUrl?: string;
  directGlbUrl?: string;
  polyHavenAssetId?: string;
  downloadMode: 'direct_glb' | 'polyhaven_pack' | 'external_free_login' | 'external_free_claim';
  triangles?: number;
  byteSize?: number;
  hasPbrMaps?: boolean;
  animationCount?: number;
  style?: string;
  license: AssetLicenseInfo;
  relevanceScore: number;
  suggestedUnitType?: UnitType;
}

export interface ExternalFreeSourceLink {
  source: 'fab';
  labelAr: string;
  query: string;
  url: string;
  noteAr: string;
}

export interface AssetSourceStatus {
  id: Exclude<AssetSourceId, 'upload'>;
  name: string;
  nameAr: string;
  cost: 'free';
  apiStatus: 'live_auto_import' | 'live_search_only' | 'official_free_links';
  downloadModeAr: string;
  licenseSummaryAr: string;
  available: boolean;
}

export interface DiscoverySearchResponse {
  query: string;
  expandedQuery: string;
  category: AssetCategoryFilter;
  commercialOnly: boolean;
  results: DiscoveredAsset[];
  countsBySource: {
    mint: number;
    polyhaven: number;
    sketchfab: number;
  };
  externalFreeLinks: ExternalFreeSourceLink[];
  warnings: string[];
  cachedAt: number;
}

export interface PolyHavenGltfPackResponse {
  assetId: string;
  resolution: string;
  gltfUrl: string;
  files: Record<string, string>;
  attributionText: string;
}

export type BuildingSlotId =
  | 'hq_command'
  | 'barracks'
  | 'bunker'
  | 'watchtower'
  | 'depot'
  | 'env_rock';

export type AssetSlotId = UnitType | BuildingSlotId;

export interface PbrTextureSet {
  assetId: string;
  diffuseUrl: string;
  normalUrl?: string;
  roughnessUrl?: string;
}

export interface MapPbrTexturesResponse {
  mapId: string;
  terrain: PbrTextureSet;
  road: PbrTextureSet;
  attributionText: string;
}

export interface ProjectAssetManifestEntry {
  slot: AssetSlotId;
  id: string;
  name: string;
  source: AssetSourceId;
  sourceUrl: string;
  author: string;
  licenseLabel: string;
  licenseSlug: string;
  commercialAllowed: boolean;
  attributionRequired: boolean;
  attributionText: string;
  localGlbPath?: string;
  localThumbnailPath?: string;
  remoteThumbnailUrl?: string;
  triangles: number;
  byteSize: number;
  hasPbrMaps: boolean;
  savedAt: number;
}

export interface ProjectAssetManifest {
  version: 1;
  updatedAt: number;
  slots: Partial<Record<AssetSlotId, ProjectAssetManifestEntry>>;
}
