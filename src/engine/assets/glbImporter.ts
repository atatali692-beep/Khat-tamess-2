import JSZip from 'jszip';
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { DiscoveredAsset, PolyHavenGltfPackResponse } from './discoveryTypes';

export interface ImportedGlbStats {
  glbBuffer: ArrayBuffer;
  byteSize: number;
  triangles: number;
  meshCount: number;
  hasPbrMaps: boolean;
}

export function isValidGlbMagic(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 12) return false;
  const view = new Uint8Array(buffer, 0, 4);
  // "glTF" ASCII magic bytes = 0x67, 0x6C, 0x54, 0x46
  return view[0] === 0x67 && view[1] === 0x6c && view[2] === 0x54 && view[3] === 0x46;
}

export function inspectSceneStats(root: THREE.Object3D): {
  triangles: number;
  meshCount: number;
  hasPbrMaps: boolean;
} {
  let triangles = 0;
  let meshCount = 0;
  let hasPbrMaps = false;
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    meshCount++;
    const idx = mesh.geometry.index;
    const pos = mesh.geometry.attributes.position;
    if (idx) triangles += Math.floor(idx.count / 3);
    else if (pos) triangles += Math.floor(pos.count / 3);

    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      const std = m as THREE.MeshStandardMaterial;
      if (std && (std.map || std.normalMap || std.roughnessMap || std.metalnessMap)) {
        hasPbrMaps = true;
      }
    }
  });
  return { triangles, meshCount, hasPbrMaps };
}

async function exportSceneToGlb(scene: THREE.Object3D): Promise<ArrayBuffer> {
  const exporter = new GLTFExporter();
  return new Promise<ArrayBuffer>((resolve, reject) => {
    exporter.parse(
      scene,
      (result) => {
        if (result instanceof ArrayBuffer) {
          resolve(result);
        } else {
          reject(new Error('تعذر تصدير النموذج بصيغة GLB الثنائية'));
        }
      },
      (err) => reject(err instanceof Error ? err : new Error('فشل تحويل النموذج إلى GLB')),
      { binary: true, embedImages: true, onlyVisible: true }
    );
  });
}

async function fetchProxiedBuffer(url: string): Promise<ArrayBuffer> {
  const res = await fetch(`/api/assets/proxy-file?url=${encodeURIComponent(url)}`);
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const j = (await res.json()) as { error?: string };
      if (j.error) detail = j.error;
    } catch {
      // ignore
    }
    throw new Error(`فشل تنزيل الملف (${detail})`);
  }
  return res.arrayBuffer();
}

export async function inspectGlbBuffer(buffer: ArrayBuffer): Promise<ImportedGlbStats> {
  const loader = new GLTFLoader();
  const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
    loader.parse(buffer, '', resolve, reject);
  });
  const stats = inspectSceneStats(gltf.scene);
  return {
    glbBuffer: buffer,
    byteSize: buffer.byteLength,
    ...stats,
  };
}

/**
 * Downloads and validates a real free CC0 model directly from Mint or Poly Haven
 * and packs it into a single self-contained `.glb` ArrayBuffer ready for IndexedDB
 * caching and GPU Instancing.
 */
export async function downloadAndPackDiscoveredAsset(
  asset: DiscoveredAsset,
  onProgress?: (msg: string) => void
): Promise<ImportedGlbStats> {
  if (asset.downloadMode === 'direct_glb' && asset.directGlbUrl) {
    onProgress?.('جاري تنزيل ملف GLB المجاني (CC0)...');
    const buf = await fetchProxiedBuffer(asset.directGlbUrl);
    if (!isValidGlbMagic(buf)) {
      throw new Error('الملف الذي تم تنزيله ليس بصيغة GLB صالحة');
    }
    onProgress?.('جاري فحص النموذج والمثلثات والخامات...');
    return inspectGlbBuffer(buf);
  }

  if (asset.downloadMode === 'polyhaven_pack' && asset.polyHavenAssetId) {
    onProgress?.('جاري جلب روابط glTF وخامات PBR من Poly Haven...');
    const packRes = await fetch(
      `/api/assets/polyhaven-files/${encodeURIComponent(asset.polyHavenAssetId)}`
    );
    if (!packRes.ok) {
      throw new Error(`فشل قراءة حزمة Poly Haven (HTTP ${packRes.status})`);
    }
    const pack = (await packRes.json()) as PolyHavenGltfPackResponse;

    const blobUrls = new Map<string, string>();
    const createdUrls: string[] = [];

    try {
      onProgress?.('جاري تنزيل ملف glTF الأساسي...');
      const gltfBuf = await fetchProxiedBuffer(pack.gltfUrl);
      const gltfText = new TextDecoder().decode(gltfBuf);
      const mainBlobUrl = URL.createObjectURL(
        new Blob([gltfText], { type: 'model/gltf+json' })
      );
      createdUrls.push(mainBlobUrl);

      const entries = Object.entries(pack.files);
      let done = 0;
      for (const [relPath, fileUrl] of entries) {
        done++;
        onProgress?.(`جاري تنزيل الخامات والبيانات (${done}/${entries.length})...`);
        const fileBuf = await fetchProxiedBuffer(fileUrl);
        const lower = relPath.toLowerCase();
        const mime = lower.endsWith('.jpg') || lower.endsWith('.jpeg')
          ? 'image/jpeg'
          : lower.endsWith('.png')
          ? 'image/png'
          : lower.endsWith('.webp')
          ? 'image/webp'
          : 'application/octet-stream';
        const url = URL.createObjectURL(new Blob([fileBuf], { type: mime }));
        createdUrls.push(url);
        const normalized = relPath.replace(/\\/g, '/').replace(/^\.\//, '');
        blobUrls.set(normalized, url);
        blobUrls.set(normalized.split('/').pop() || normalized, url);
      }

      const manager = new THREE.LoadingManager();
      manager.setURLModifier((url) => {
        if (url.startsWith('blob:') || url.startsWith('data:')) return url;
        const clean = decodeURIComponent(url).replace(/\\/g, '/').replace(/^\.\//, '');
        if (blobUrls.has(clean)) return blobUrls.get(clean)!;
        const base = clean.split('/').pop() || clean;
        if (blobUrls.has(base)) return blobUrls.get(base)!;
        return url;
      });

      onProgress?.('جاري تحويل الحزمة إلى ملف GLB موحّد...');
      const loader = new GLTFLoader(manager);
      const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
        loader.load(mainBlobUrl, resolve, undefined, reject);
      });

      const stats = inspectSceneStats(gltf.scene);
      const packedGlb = await exportSceneToGlb(gltf.scene);
      return {
        glbBuffer: packedGlb,
        byteSize: packedGlb.byteLength,
        ...stats,
      };
    } finally {
      createdUrls.forEach((u) => URL.revokeObjectURL(u));
    }
  }

  throw new Error('هذا المصدر يتطلب التنزيل من موقعه الرسمي ثم استيراد ملف GLB أو ZIP.');
}

/**
 * Imports a user-provided `.glb`, `.gltf`, or `.zip` (e.g. from Sketchfab or Fab free downloads)
 * and normalizes it into a single self-contained `.glb` ArrayBuffer.
 */
export async function importLocalModelFile(
  file: File,
  onProgress?: (msg: string) => void
): Promise<ImportedGlbStats> {
  const lower = file.name.toLowerCase();

  if (lower.endsWith('.glb')) {
    onProgress?.('جاري قراءة ملف GLB...');
    const buf = await file.arrayBuffer();
    if (!isValidGlbMagic(buf)) {
      throw new Error('الملف لا يبدو كملف GLB ثنائي صالح');
    }
    return inspectGlbBuffer(buf);
  }

  if (lower.endsWith('.gltf')) {
    onProgress?.('جاري قراءة ملف glTF وتحويله إلى GLB...');
    const buf = await file.arrayBuffer();
    const loader = new GLTFLoader();
    const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
      loader.parse(buf, '', resolve, reject);
    });
    const stats = inspectSceneStats(gltf.scene);
    const glbBuffer = await exportSceneToGlb(gltf.scene);
    return {
      glbBuffer,
      byteSize: glbBuffer.byteLength,
      ...stats,
    };
  }

  if (lower.endsWith('.zip')) {
    onProgress?.('جاري فك ضغط الأرشيف (.zip)...');
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const fileNames = Object.keys(zip.files).filter((k) => !zip.files[k].dir);

    const directGlb = fileNames.find((n) => n.toLowerCase().endsWith('.glb'));
    if (directGlb) {
      onProgress?.('تم العثور على ملف GLB داخل الأرشيف...');
      const buf = await zip.files[directGlb].async('arraybuffer');
      return inspectGlbBuffer(buf);
    }

    const gltfEntry = fileNames.find((n) => n.toLowerCase().endsWith('.gltf'));
    if (!gltfEntry) {
      throw new Error('لم يُعثر على ملف .glb أو .gltf داخل الأرشيف المضغوط (.zip)');
    }

    const createdUrls: string[] = [];
    const blobMap = new Map<string, string>();
    try {
      for (const name of fileNames) {
        if (name === gltfEntry) continue;
        const ab = await zip.files[name].async('arraybuffer');
        const ext = name.toLowerCase();
        const mime = ext.endsWith('.png')
          ? 'image/png'
          : ext.endsWith('.jpg') || ext.endsWith('.jpeg')
          ? 'image/jpeg'
          : ext.endsWith('.webp')
          ? 'image/webp'
          : 'application/octet-stream';
        const url = URL.createObjectURL(new Blob([ab], { type: mime }));
        createdUrls.push(url);
        const norm = name.replace(/\\/g, '/').replace(/^\.\//, '');
        blobMap.set(norm, url);
        blobMap.set(norm.split('/').pop() || norm, url);
      }

      onProgress?.('جاري تحميل نموذج glTF مع الخامات ودمجه في GLB...');
      const gltfJsonText = await zip.files[gltfEntry].async('text');
      const mainUrl = URL.createObjectURL(
        new Blob([gltfJsonText], { type: 'model/gltf+json' })
      );
      createdUrls.push(mainUrl);

      const manager = new THREE.LoadingManager();
      manager.setURLModifier((url) => {
        if (url.startsWith('blob:') || url.startsWith('data:')) return url;
        const clean = decodeURIComponent(url).replace(/\\/g, '/').replace(/^\.\//, '');
        if (blobMap.has(clean)) return blobMap.get(clean)!;
        const base = clean.split('/').pop() || clean;
        if (blobMap.has(base)) return blobMap.get(base)!;
        return url;
      });

      const loader = new GLTFLoader(manager);
      const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
        loader.load(mainUrl, resolve, undefined, reject);
      });
      const stats = inspectSceneStats(gltf.scene);
      const packedGlb = await exportSceneToGlb(gltf.scene);
      return {
        glbBuffer: packedGlb,
        byteSize: packedGlb.byteLength,
        ...stats,
      };
    } finally {
      createdUrls.forEach((u) => URL.revokeObjectURL(u));
    }
  }

  throw new Error('صيغة غير مدعومة. يرجى اختيار ملف .glb أو .gltf أو أرشيف .zip يحتوي على glTF.');
}
