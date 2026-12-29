import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { UnitType } from '../../game/types';
import { INDEX_TO_UNIT_TYPE, UNIT_TYPE_COUNT } from '../simulation/types';

export type AssetStatus = 'awaiting_glb' | 'loading' | 'loaded_glb' | 'error';

export interface UnitAssetManifestEntry {
  type: UnitType;
  labelAr: string;
  recommendedSizeMeters: number;
  expectedGlbPath: string;
  status: AssetStatus;
  fileName?: string;
  assetId?: string;
  source?: string;
  licenseLabel?: string;
  triangles?: number;
  hasPbrMaps?: boolean;
  yawOffsetDeg?: number;
  errorMsg?: string;
}

export interface LoadedUnitVisual {
  lod0Geo: THREE.BufferGeometry;
  lod0Mat: THREE.Material;
  lod1Geo: THREE.BufferGeometry;
  lod1Mat: THREE.Material;
  lod2Geo: THREE.BufferGeometry;
  lod2Mat: THREE.Material;
  isRealGlb: boolean;
  ownsLod0: boolean;
}

const TARGET_DIMENSIONS_METERS: Record<UnitType, number> = {
  infantry: 13.0,
  rpg: 13.8,
  apc: 25.0,
  tank: 31.0,
  sam: 28.5,
  artillery: 30.0,
  heli: 38.0,
  jet: 46.0,
};

const ASSET_LABELS_AR: Record<UnitType, string> = {
  infantry: 'جندي مشاة (GLB)',
  rpg: 'رامي RPG (GLB)',
  apc: 'مدرّعة قتال IFV (GLB)',
  tank: 'دبابة قتال رئيسية MBT (GLB)',
  sam: 'منظومة دفاع جوي SAM (GLB)',
  artillery: 'راجمة صواريخ MLRS (GLB)',
  heli: 'مروحية هجومية (GLB)',
  jet: 'مقاتلة نفاثة (GLB)',
};

/**
 * Creates honest, flat tactical NATO-style vector chevron / silhouette geometries
 * strictly for simulation/LOD/instancing verification while real `.glb` PBR models
 * are awaiting import.
 *
 * ZERO BoxGeometry / CylinderGeometry fake soldiers or tanks!
 */
function buildTacticalProxyGeometry(type: UnitType, scaleMeters: number): THREE.BufferGeometry {
  const s = scaleMeters * 0.92;
  const shape = new THREE.Shape();

  if (type === 'infantry') {
    // Clean forward-pointing rifleman diamond chevron
    shape.moveTo(s * 1.1, 0);
    shape.lineTo(-s * 0.55, s * 0.72);
    shape.lineTo(-s * 0.2, 0);
    shape.lineTo(-s * 0.55, -s * 0.72);
    shape.closePath();
  } else if (type === 'rpg') {
    // Twin-bar anti-armor chevron
    shape.moveTo(s * 1.25, 0);
    shape.lineTo(-s * 0.4, s * 0.9);
    shape.lineTo(-s * 0.75, s * 0.65);
    shape.lineTo(-s * 0.15, 0);
    shape.lineTo(-s * 0.75, -s * 0.65);
    shape.lineTo(-s * 0.4, -s * 0.9);
    shape.closePath();
  } else if (type === 'apc') {
    // Armored IFV octagonal hull marker with front nose
    shape.moveTo(s * 1.15, 0);
    shape.lineTo(s * 0.45, s * 0.65);
    shape.lineTo(-s * 0.95, s * 0.62);
    shape.lineTo(-s * 0.95, -s * 0.62);
    shape.lineTo(s * 0.45, -s * 0.65);
    shape.closePath();
  } else if (type === 'tank') {
    // Heavy MBT spearhead hull outline
    shape.moveTo(s * 1.35, 0);
    shape.lineTo(s * 0.65, s * 0.85);
    shape.lineTo(-s * 1.05, s * 0.85);
    shape.lineTo(-s * 0.75, 0);
    shape.lineTo(-s * 1.05, -s * 0.85);
    shape.lineTo(s * 0.65, -s * 0.85);
    shape.closePath();
  } else if (type === 'sam') {
    // Air-defense upward delta shield
    shape.moveTo(s * 1.1, 0);
    shape.lineTo(0, s * 0.95);
    shape.lineTo(-s * 0.85, s * 0.45);
    shape.lineTo(-s * 0.85, -s * 0.45);
    shape.lineTo(0, -s * 0.95);
    shape.closePath();
  } else if (type === 'artillery') {
    // Fire-support artillery hex bracket
    shape.moveTo(s * 0.9, s * 0.55);
    shape.lineTo(s * 1.2, 0);
    shape.lineTo(s * 0.9, -s * 0.55);
    shape.lineTo(-s * 1.0, -s * 0.75);
    shape.lineTo(-s * 1.0, s * 0.75);
    shape.closePath();
  } else if (type === 'heli') {
    // Swept attack rotorcraft vector symbol
    shape.moveTo(s * 1.2, 0);
    shape.lineTo(s * 0.15, s * 0.92);
    shape.lineTo(-s * 0.25, s * 0.35);
    shape.lineTo(-s * 1.25, s * 0.22);
    shape.lineTo(-s * 1.25, -s * 0.22);
    shape.lineTo(-s * 0.25, -s * 0.35);
    shape.lineTo(s * 0.15, -s * 0.92);
    shape.closePath();
  } else {
    // Delta fighter jet silhouette
    shape.moveTo(s * 1.45, 0);
    shape.lineTo(-s * 0.75, s * 1.15);
    shape.lineTo(-s * 0.95, s * 0.95);
    shape.lineTo(-s * 0.55, 0);
    shape.lineTo(-s * 0.95, -s * 0.95);
    shape.lineTo(-s * 0.75, -s * 1.15);
    shape.closePath();
  }

  const geo = new THREE.ShapeGeometry(shape);
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, type === 'heli' || type === 'jet' ? 0.5 : 1.15, 0);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Far-distance LOD2 tactical impostor triangle (ultra-light 1-triangle GPU marker).
 * Slightly enlarged so units stay readable even from wide overview shots (>1200m).
 */
function buildLod2ImpostorGeo(scaleMeters: number): THREE.BufferGeometry {
  const s = Math.max(6.5, scaleMeters * 1.15);
  const g = new THREE.BufferGeometry();
  const verts = new Float32Array([
    s * 1.35, 2.2, 0,
    -s * 0.9, 2.2, s * 0.85,
    -s * 0.9, 2.2, -s * 0.85,
  ]);
  g.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  g.computeVertexNormals();
  return g;
}

/**
 * Real GLTF/GLB PBR Asset Registry for the Next-Gen Military Engine.
 * Supports hot-swapping real artist-made `.glb`/`.gltf` files directly into
 * GPU InstancedMesh pools at runtime without restarting the simulation.
 */
const YAW_STORAGE_KEY = 'khatnar_unit_yaw_offsets_v1';

export class MilitaryAssetRegistry {
  private readonly gltfLoader = new GLTFLoader();
  private readonly manifest: UnitAssetManifestEntry[];
  private readonly visuals: LoadedUnitVisual[] = [];
  private readonly yawOffsetsRad = new Float32Array(UNIT_TYPE_COUNT);
  private readonly maxAnisotropy: number;
  private onChange?: () => void;

  constructor(maxAnisotropy: number, onChange?: () => void) {
    this.maxAnisotropy = maxAnisotropy;
    this.onChange = onChange;

    // Load persisted user facing-angle corrections
    try {
      const saved = JSON.parse(localStorage.getItem(YAW_STORAGE_KEY) || '{}') as Record<string, number>;
      for (let i = 0; i < UNIT_TYPE_COUNT; i++) {
        const deg = Number(saved[INDEX_TO_UNIT_TYPE[i]] || 0);
        if (Number.isFinite(deg)) {
          this.yawOffsetsRad[i] = (deg * Math.PI) / 180;
        }
      }
    } catch {
      // ignore storage errors
    }

    this.manifest = INDEX_TO_UNIT_TYPE.map((type, idx) => ({
      type,
      labelAr: ASSET_LABELS_AR[type],
      recommendedSizeMeters: TARGET_DIMENSIONS_METERS[type],
      expectedGlbPath: `/models/${type}.glb`,
      status: 'awaiting_glb',
      yawOffsetDeg: Math.round((this.yawOffsetsRad[idx] * 180) / Math.PI) % 360,
    }));

    for (let i = 0; i < UNIT_TYPE_COUNT; i++) {
      const type = INDEX_TO_UNIT_TYPE[i];
      const size = TARGET_DIMENSIONS_METERS[type];

      const lod0Geo = buildTacticalProxyGeometry(type, size * 1.25);
      const lod0Mat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.45,
        metalness: 0.16,
        side: THREE.DoubleSide,
      });

      const lod1Geo = buildTacticalProxyGeometry(type, size * 1.35);
      const lod1Mat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        side: THREE.DoubleSide,
      });

      const lod2Geo = buildLod2ImpostorGeo(size);
      const lod2Mat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        side: THREE.DoubleSide,
      });

      this.visuals.push({
        lod0Geo,
        lod0Mat,
        lod1Geo,
        lod1Mat,
        lod2Geo,
        lod2Mat,
        isRealGlb: false,
        ownsLod0: true,
      });
    }
  }

  public getManifest(): UnitAssetManifestEntry[] {
    return this.manifest.map((m) => ({ ...m }));
  }

  public getEntry(typeIdx: number): UnitAssetManifestEntry {
    return this.manifest[typeIdx];
  }

  public getVisual(typeIdx: number): LoadedUnitVisual {
    return this.visuals[typeIdx];
  }

  public getTargetDimension(typeIdx: number): number {
    return TARGET_DIMENSIONS_METERS[INDEX_TO_UNIT_TYPE[typeIdx]];
  }

  public getYawOffsetRad(typeIdx: number): number {
    return this.yawOffsetsRad[typeIdx];
  }

  public rotateUnit90(type: UnitType): number {
    const idx = INDEX_TO_UNIT_TYPE.indexOf(type);
    if (idx < 0) return 0;
    const nextDeg = (Math.round((this.yawOffsetsRad[idx] * 180) / Math.PI) + 90) % 360;
    this.yawOffsetsRad[idx] = (nextDeg * Math.PI) / 180;
    this.manifest[idx].yawOffsetDeg = nextDeg;
    try {
      const obj: Record<string, number> = {};
      for (let i = 0; i < UNIT_TYPE_COUNT; i++) {
        const d = Math.round((this.yawOffsetsRad[i] * 180) / Math.PI) % 360;
        if (d !== 0) obj[INDEX_TO_UNIT_TYPE[i]] = d;
      }
      localStorage.setItem(YAW_STORAGE_KEY, JSON.stringify(obj));
    } catch {
      // ignore storage errors
    }
    this.onChange?.();
    return nextDeg;
  }

  public getLoadedGlbCount(): number {
    let n = 0;
    for (const m of this.manifest) {
      if (m.status === 'loaded_glb') n++;
    }
    return n;
  }

  /**
   * Parses and normalizes a real `.glb` / `.gltf` file into an instancing-ready
   * BufferGeometry + PBR Material while preserving embedded albedo/normal/roughness/metalness maps.
   */
  public async loadGlbFromFile(type: UnitType, file: File): Promise<UnitAssetManifestEntry> {
    const buffer = await file.arrayBuffer();
    return this.loadGlbFromBuffer(type, buffer, { fileName: file.name, source: 'upload' });
  }

  /**
   * Parses and normalizes a real `.glb` / `.gltf` ArrayBuffer into an instancing-ready
   * BufferGeometry + PBR Material while preserving embedded albedo/normal/roughness/metalness maps.
   */
  public async loadGlbFromBuffer(
    type: UnitType,
    buffer: ArrayBuffer,
    meta: { fileName: string; assetId?: string; source?: string; licenseLabel?: string }
  ): Promise<UnitAssetManifestEntry> {
    const idx = INDEX_TO_UNIT_TYPE.indexOf(type);
    const entry = this.manifest[idx];
    entry.status = 'loading';
    entry.errorMsg = undefined;
    this.onChange?.();

    try {
      const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
        this.gltfLoader.parse(buffer.slice(0), '', resolve, reject);
      });

      const root = gltf.scene;
      root.updateMatrixWorld(true);

      const parts: THREE.BufferGeometry[] = [];
      let primaryMat: THREE.MeshStandardMaterial | null = null;
      let hasPbrMaps = false;

      root.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh || !mesh.geometry) return;

        // Bake local transform into geometry so merged mesh is GPU-instanceable in 1 draw call
        const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
        g.applyMatrix4(mesh.matrixWorld);
        if (!g.attributes.normal) g.computeVertexNormals();
        if (!g.attributes.uv) {
          const count = g.attributes.position.count;
          g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
        }
        // Keep only standard instancing-safe attributes
        for (const attrName of Object.keys(g.attributes)) {
          if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv') {
            g.deleteAttribute(attrName);
          }
        }
        parts.push(g);

        const rawMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        if (!primaryMat && rawMat && (rawMat as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
          const std = (rawMat as THREE.MeshStandardMaterial).clone();
          if (std.map) {
            std.map.colorSpace = THREE.SRGBColorSpace;
            std.map.anisotropy = this.maxAnisotropy;
          }
          if (std.normalMap) {
            std.normalMap.anisotropy = this.maxAnisotropy;
            hasPbrMaps = true;
          }
          if (std.roughnessMap || std.metalnessMap || std.aoMap) {
            hasPbrMaps = true;
          }
          // Calibrate PBR brightness for outdoor sunlight + prevent pitch-black metals
          std.envMapIntensity = 1.55;
          if (std.metalnessMap && std.metalness > 0.72) {
            std.metalness = 0.72;
          }
          std.side = std.transparent || std.alphaTest > 0 ? THREE.DoubleSide : THREE.FrontSide;
          primaryMat = std;
        }
      });

      if (parts.length === 0) {
        throw new Error('لم يتم العثور على أي شبكة ثلاثية الأبعاد (Mesh) داخل الملف');
      }

      const merged = parts.length === 1 ? parts[0] : mergeGeometries(parts, false);
      if (parts.length > 1) parts.forEach((p) => p.dispose());
      if (!merged) {
        throw new Error('تعذر دمج أجزاء النموذج للرسم عبر GPU Instancing');
      }

      // Normalize scale to target meters, align forward axis (+X), and sit bottom-center flush on ground (y = 0)
      merged.computeBoundingBox();
      let box = merged.boundingBox!;
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);

      // Military simulation uses +X as forward; rotate vehicles/soldiers modeled along +Z
      if (type === 'infantry' || type === 'rpg') {
        if (size.x > size.z * 1.15) {
          merged.rotateY(Math.PI / 2);
        }
      } else if (size.z > size.x * 1.12) {
        merged.rotateY(Math.PI / 2);
      }

      merged.computeBoundingBox();
      box = merged.boundingBox!;
      box.getSize(size);
      box.getCenter(center);
      const maxDim = Math.max(size.x, size.y, size.z, 0.001);
      const scale = TARGET_DIMENSIONS_METERS[type] / maxDim;

      merged.translate(-center.x, -box.min.y, -center.z);
      merged.scale(scale, scale, scale);
      merged.computeBoundingSphere();
      merged.computeBoundingBox();

      const finalMat =
        primaryMat ??
        new THREE.MeshStandardMaterial({
          color: 0xd9dee3,
          roughness: 0.55,
          metalness: 0.25,
          envMapIntensity: 1.4,
          side: THREE.DoubleSide,
        });

      const old = this.visuals[idx];
      if (old.ownsLod0) {
        old.lod0Geo.dispose();
        old.lod0Mat.dispose();
      }
      old.lod0Geo = merged;
      old.lod0Mat = finalMat;
      old.isRealGlb = true;
      old.ownsLod0 = true;

      const triCount = Math.floor((merged.attributes.position.count || 0) / 3);
      entry.status = 'loaded_glb';
      entry.fileName = meta.fileName;
      entry.assetId = meta.assetId;
      entry.source = meta.source;
      entry.licenseLabel = meta.licenseLabel;
      entry.triangles = triCount;
      entry.hasPbrMaps = hasPbrMaps;
      this.onChange?.();
      return { ...entry };
    } catch (err) {
      entry.status = 'error';
      entry.errorMsg = err instanceof Error ? err.message : 'فشل قراءة ملف GLB/GLTF';
      this.onChange?.();
      return { ...entry };
    }
  }

  public clearCustomModel(type: UnitType): void {
    const idx = INDEX_TO_UNIT_TYPE.indexOf(type);
    const size = TARGET_DIMENSIONS_METERS[type];
    const old = this.visuals[idx];
    if (old.ownsLod0) {
      old.lod0Geo.dispose();
      old.lod0Mat.dispose();
    }
    old.lod0Geo = buildTacticalProxyGeometry(type, size * 1.25);
    old.lod0Mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.45,
      metalness: 0.16,
      side: THREE.DoubleSide,
    });
    old.isRealGlb = false;
    old.ownsLod0 = true;

    const entry = this.manifest[idx];
    entry.status = 'awaiting_glb';
    entry.fileName = undefined;
    entry.assetId = undefined;
    entry.source = undefined;
    entry.licenseLabel = undefined;
    entry.triangles = undefined;
    entry.hasPbrMaps = undefined;
    entry.errorMsg = undefined;
    this.onChange?.();
  }

  public dispose(): void {
    for (const v of this.visuals) {
      v.lod0Geo.dispose();
      v.lod0Mat.dispose();
      v.lod1Geo.dispose();
      v.lod1Mat.dispose();
      v.lod2Geo.dispose();
      v.lod2Mat.dispose();
    }
  }
}
