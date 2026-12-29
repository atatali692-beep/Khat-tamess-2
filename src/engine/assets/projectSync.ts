import { getBoundAssetsForEngine, type SavedLibraryAsset } from './assetLibraryDb';
import type { AssetSlotId, ProjectAssetManifest } from './discoveryTypes';

export interface ProjectSyncSummary {
  savedCount: number;
  skippedCount: number;
  errors: string[];
}

/**
 * Checks whether an asset's GLB binary is allowed to be committed into the project repo:
 * - CC0 public-domain models (Mint, Poly Haven) are freely redistributable.
 * - User-uploaded files are stored directly per the user's explicit save action.
 */
function canSaveBinaryToRepo(asset: SavedLibraryAsset): boolean {
  if (asset.source === 'mint' || asset.source === 'polyhaven' || asset.source === 'upload') {
    return true;
  }
  return asset.licenseSlug === 'cc0';
}

export async function saveSlotToProjectFiles(
  slot: AssetSlotId,
  asset: SavedLibraryAsset
): Promise<{ ok: boolean; error?: string }> {
  try {
    let savedGlb = false;
    if (canSaveBinaryToRepo(asset) && asset.glbBuffer && asset.glbBuffer.byteLength > 0) {
      if (asset.glbBuffer.byteLength > 25 * 1024 * 1024) {
        const mb = (asset.glbBuffer.byteLength / (1024 * 1024)).toFixed(1);
        return { ok: false, error: `حجم الملف (${mb}MB) يتجاوز حد الحفظ في المشروع (25MB)` };
      }
      const upRes = await fetch(`/api/assets/project-slot/${encodeURIComponent(slot)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: asset.glbBuffer,
      });
      if (!upRes.ok) {
        const j = (await upRes.json().catch(() => ({}))) as { error?: string };
        return { ok: false, error: j.error || `GLB HTTP ${upRes.status}` };
      }
      savedGlb = true;
    }

    const metaRes = await fetch('/api/assets/project-meta', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        slot,
        id: asset.id,
        name: asset.name,
        source: asset.source,
        sourceUrl: asset.sourceUrl,
        author: asset.author,
        licenseLabel: asset.licenseLabel,
        licenseSlug: asset.licenseSlug,
        commercialAllowed: asset.commercialAllowed,
        attributionRequired: asset.attributionRequired,
        attributionText: asset.attributionText,
        remoteThumbnailUrl: asset.thumbnailUrl || '',
        triangles: asset.triangles,
        byteSize: asset.byteSize,
        hasPbrMaps: asset.hasPbrMaps,
        savedAt: asset.savedAt,
        savedGlb,
      }),
    });

    if (!metaRes.ok) {
      const j = (await metaRes.json().catch(() => ({}))) as { error?: string };
      return { ok: false, error: j.error || `Meta HTTP ${metaRes.status}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'فشل الاتصال بالخادم المحلي' };
  }
}

export async function uploadSlotThumbnail(
  slot: AssetSlotId,
  blob: Blob
): Promise<{ ok: boolean; localThumbnailPath?: string }> {
  try {
    const res = await fetch(`/api/assets/project-thumbnail/${encodeURIComponent(slot)}`, {
      method: 'POST',
      headers: { 'Content-Type': blob.type || 'image/webp' },
      body: blob,
    });
    if (!res.ok) return { ok: false };
    const data = (await res.json()) as { localThumbnailPath?: string };
    return { ok: true, localThumbnailPath: data.localThumbnailPath };
  } catch {
    return { ok: false };
  }
}

export async function removeSlotFromProjectFiles(slot: AssetSlotId): Promise<void> {
  try {
    await fetch(`/api/assets/project-slot/${encodeURIComponent(slot)}`, {
      method: 'DELETE',
    });
  } catch {
    // ignore offline errors
  }
}

export async function fetchProjectManifest(): Promise<ProjectAssetManifest | null> {
  // Try Express API first, fallback to static /assets-manifest.json (works in production builds!)
  for (const url of ['/api/assets/manifest', `/assets-manifest.json?t=${Date.now()}`]) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        const data = (await res.json()) as ProjectAssetManifest;
        if (data && data.slots && typeof data.slots === 'object') {
          return data;
        }
      }
    } catch {
      // try next URL
    }
  }
  return null;
}

/**
 * One-click sync: writes EVERY model currently bound in the user's browser IndexedDB
 * directly into `/public/assets-manifest.json`, `/public/models/<slot>.glb`,
 * and `/public/thumbnails/<slot>.*` so the next GitHub push includes them!
 */
export async function syncAllBrowserAssetsToProject(): Promise<ProjectSyncSummary> {
  const bindings = await getBoundAssetsForEngine();
  let savedCount = 0;
  let skippedCount = 0;
  const errors: string[] = [];

  for (const { unitType, asset } of bindings) {
    const res = await saveSlotToProjectFiles(unitType, asset);
    if (res.ok) savedCount++;
    else {
      skippedCount++;
      if (res.error) errors.push(`${unitType}: ${res.error}`);
    }
  }
  return { savedCount, skippedCount, errors };
}
