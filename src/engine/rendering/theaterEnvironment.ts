import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { LightingMode, MapId } from '../../game/types';
import type {
  BuildingSlotId,
  MapPbrTexturesResponse,
} from '../assets/discoveryTypes';
import {
  AIRBASE_X,
  AIRBASE_Z,
  ARTILLERY_LINE_X,
  BRIDGE_DECK_Y,
  BRIDGE_HALF_WIDTH_MAIN,
  BRIDGE_HALF_WIDTH_SIDE,
  buildBranchingRoads,
  buildStrategicSectors,
  buildTheaterAnchors,
  DEFENSE_LINE_1_X,
  DEFENSE_LINE_2_X,
  FLANK_NORTH_Z,
  FLANK_SOUTH_Z,
  HIGHWAY_Z,
  RIVER_HALF_WIDTH,
  sampleTerrainHeight,
  THEATER_D,
  THEATER_W,
  type TheaterAnchor,
  theaterHasRiver,
  theaterRiverCenterX,
} from '../simulation/theaterLayout';
import type { SimBuildingState } from '../simulation/types';

export interface BuildingSlotManifestEntry {
  slot: BuildingSlotId;
  labelAr: string;
  anchorCount: number;
  status: 'awaiting_glb' | 'loading' | 'loaded_glb' | 'error';
  fileName?: string;
  assetId?: string;
  source?: string;
  licenseLabel?: string;
  triangles?: number;
  errorMsg?: string;
}

export const BUILDING_SLOT_ORDER: BuildingSlotId[] = [
  'hq_command',
  'barracks',
  'bunker',
  'watchtower',
  'depot',
  'env_rock',
];

export const BUILDING_SLOT_LABELS_AR: Record<BuildingSlotId, string> = {
  hq_command: 'مبنى القيادة الخلفية HQ',
  barracks: 'ثكنات الجنود',
  bunker: 'ملاجئ وتحصينات دفاعية',
  watchtower: 'أبراج المراقبة',
  depot: 'مستودعات الإمداد والوقود',
  env_rock: 'صخور وتضاريس طبيعية',
};

interface LoadedBuildingVisual {
  geo: THREE.BufferGeometry;
  mat: THREE.Material;
  triangles: number;
  fileName: string;
  assetId?: string;
  source?: string;
  licenseLabel?: string;
}

const _mat4 = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

function createSkyDomeShader(
  zenithHex: number,
  horizonHex: number,
  groundHex: number,
  sunDir: THREE.Vector3,
  sunColorHex: number
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uZenith: { value: new THREE.Color(zenithHex) },
      uHorizon: { value: new THREE.Color(horizonHex) },
      uGround: { value: new THREE.Color(groundHex) },
      uSunDir: { value: sunDir.clone().normalize() },
      uSunColor: { value: new THREE.Color(sunColorHex) },
    },
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uZenith;
      uniform vec3 uHorizon;
      uniform vec3 uGround;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      varying vec3 vWorldDir;
      void main() {
        vec3 d = normalize(vWorldDir);
        float h = d.y;
        vec3 col = h >= 0.0
          ? mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.55))
          : mix(uHorizon, uGround, clamp(-h * 3.0, 0.0, 1.0));
        float sunDot = max(dot(d, uSunDir), 0.0);
        col += uSunColor * pow(sunDot, 18.0) * 0.25;
        col += uSunColor * pow(sunDot, 220.0) * 0.65;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

function createRunwayPaintTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#282d33';
  ctx.fillRect(0, 0, 512, 128);
  // Subtle wear edges
  ctx.fillStyle = '#333940';
  ctx.fillRect(0, 0, 512, 10);
  ctx.fillRect(0, 118, 512, 10);
  // White threshold piano keys
  ctx.fillStyle = '#d4d8dd';
  for (const bx of [16, 466]) {
    for (let y = 16; y <= 104; y += 16) {
      ctx.fillRect(bx, y, 28, 8);
    }
  }
  // Center dashed line
  ctx.fillStyle = '#e5e7eb';
  for (let x = 70; x < 440; x += 48) {
    ctx.fillRect(x, 61, 28, 6);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createHelipadTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#2c3239';
  ctx.fillRect(0, 0, 256, 256);
  ctx.strokeStyle = '#d4a337';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(128, 128, 96, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#e5e7eb';
  ctx.fillRect(88, 72, 18, 112);
  ctx.fillRect(150, 72, 18, 112);
  ctx.fillRect(88, 118, 80, 18);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class TheaterEnvironmentManager {
  public readonly root = new THREE.Group();
  public readonly objectiveRings: THREE.Mesh[] = [];

  private readonly maxAnisotropy: number;
  private readonly isSoftwareGl: boolean;
  private readonly texLoader = new THREE.TextureLoader();
  private readonly gltfLoader = new GLTFLoader();
  private readonly onChange?: () => void;

  private currentMapId: MapId = 'valley';
  private currentLighting: LightingMode = 'day';
  private skyMesh: THREE.Mesh | null = null;
  private terrainMat: THREE.MeshStandardMaterial | null = null;
  private roadMat: THREE.MeshStandardMaterial | null = null;
  private anchorsGroup = new THREE.Group();
  private anchors: TheaterAnchor[] = [];
  private loadedTextures: THREE.Texture[] = [];
  private textureReqToken = 0;

  private readonly loadedBuildings = new Map<BuildingSlotId, LoadedBuildingVisual>();
  private readonly slotErrors = new Map<BuildingSlotId, string>();
  private readonly slotLoading = new Set<BuildingSlotId>();
  private readonly slotInstanced = new Map<
    BuildingSlotId,
    { mesh: THREE.InstancedMesh; anchors: TheaterAnchor[] }
  >();
  private readonly scratchCol = new THREE.Color();
  private readonly scratchEul = new THREE.Euler();

  constructor(maxAnisotropy: number, isSoftwareGl: boolean, onChange?: () => void) {
    this.maxAnisotropy = maxAnisotropy;
    this.isSoftwareGl = isSoftwareGl;
    this.onChange = onChange;
    this.root.add(this.anchorsGroup);
  }

  public getManifest(): BuildingSlotManifestEntry[] {
    return BUILDING_SLOT_ORDER.map((slot) => {
      const anchorCount = this.anchors.filter((a) => a.slot === slot).length;
      const loaded = this.loadedBuildings.get(slot);
      if (this.slotLoading.has(slot)) {
        return {
          slot,
          labelAr: BUILDING_SLOT_LABELS_AR[slot],
          anchorCount,
          status: 'loading',
        };
      }
      if (loaded) {
        return {
          slot,
          labelAr: BUILDING_SLOT_LABELS_AR[slot],
          anchorCount,
          status: 'loaded_glb',
          fileName: loaded.fileName,
          assetId: loaded.assetId,
          source: loaded.source,
          licenseLabel: loaded.licenseLabel,
          triangles: loaded.triangles,
        };
      }
      const err = this.slotErrors.get(slot);
      if (err) {
        return {
          slot,
          labelAr: BUILDING_SLOT_LABELS_AR[slot],
          anchorCount,
          status: 'error',
          errorMsg: err,
        };
      }
      return {
        slot,
        labelAr: BUILDING_SLOT_LABELS_AR[slot],
        anchorCount,
        status: 'awaiting_glb',
      };
    });
  }

  public async loadSlotGlbBuffer(
    slot: BuildingSlotId,
    buffer: ArrayBuffer,
    meta: { fileName: string; assetId?: string; source?: string; licenseLabel?: string }
  ): Promise<void> {
    this.slotLoading.add(slot);
    this.slotErrors.delete(slot);
    this.onChange?.();
    try {
      const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
        this.gltfLoader.parse(buffer.slice(0), '', resolve, reject);
      });
      const root = gltf.scene;
      root.updateMatrixWorld(true);

      const parts: THREE.BufferGeometry[] = [];
      let primaryMat: THREE.MeshStandardMaterial | null = null;

      root.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (!m.isMesh || !m.geometry) return;
        const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
        g.applyMatrix4(m.matrixWorld);
        if (!g.attributes.normal) g.computeVertexNormals();
        if (!g.attributes.uv) {
          g.setAttribute(
            'uv',
            new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2)
          );
        }
        for (const attr of Object.keys(g.attributes)) {
          if (attr !== 'position' && attr !== 'normal' && attr !== 'uv') {
            g.deleteAttribute(attr);
          }
        }
        parts.push(g);

        const raw = Array.isArray(m.material) ? m.material[0] : m.material;
        if (!primaryMat && raw && (raw as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
          const std = (raw as THREE.MeshStandardMaterial).clone();
          if (std.map) {
            std.map.colorSpace = THREE.SRGBColorSpace;
            std.map.anisotropy = this.maxAnisotropy;
          }
          if (std.normalMap) std.normalMap.anisotropy = this.maxAnisotropy;
          std.envMapIntensity = 1.05;
          primaryMat = std;
        }
      });

      if (parts.length === 0) {
        throw new Error('لم يُعثر على شبكات ثلاثية الأبعاد داخل الملف');
      }

      const merged = parts.length === 1 ? parts[0] : mergeGeometries(parts, false);
      if (parts.length > 1) parts.forEach((p) => p.dispose());
      if (!merged) throw new Error('تعذر دمج أجزاء النموذج');

      // Normalize to unit size = 1m max dimension, seated flush at y = 0
      merged.computeBoundingBox();
      const box = merged.boundingBox!;
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);
      const maxDim = Math.max(size.x, size.y, size.z, 0.001);
      merged.translate(-center.x, -box.min.y, -center.z);
      merged.scale(1 / maxDim, 1 / maxDim, 1 / maxDim);
      merged.computeBoundingBox();
      merged.computeBoundingSphere();

      const old = this.loadedBuildings.get(slot);
      if (old) {
        old.geo.dispose();
        old.mat.dispose();
      }

      const triangles = Math.floor(merged.attributes.position.count / 3);
      const mat =
        primaryMat ??
        new THREE.MeshStandardMaterial({
          color: 0xbec5cc,
          roughness: 0.72,
          metalness: 0.12,
        });
      if ((mat as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
        const sm = mat as THREE.MeshStandardMaterial;
        sm.envMapIntensity = 1.45;
        // Prevent overly dark metals when metallicRoughnessTexture has high metalness in outdoor scenes
        if (sm.metalnessMap && sm.metalness > 0.75) {
          sm.metalness = 0.75;
        }
        sm.side = sm.transparent || sm.alphaTest > 0 ? THREE.DoubleSide : THREE.FrontSide;
      }

      this.loadedBuildings.set(slot, {
        geo: merged,
        mat,
        triangles,
        fileName: meta.fileName,
        assetId: meta.assetId,
        source: meta.source,
        licenseLabel: meta.licenseLabel,
      });
    } catch (err) {
      this.slotErrors.set(
        slot,
        err instanceof Error ? err.message : 'فشل قراءة نموذج المبنى/البيئة'
      );
    } finally {
      this.slotLoading.delete(slot);
      this.rebuildAnchors();
      this.onChange?.();
    }
  }

  public clearSlot(slot: BuildingSlotId): void {
    const old = this.loadedBuildings.get(slot);
    if (old) {
      old.geo.dispose();
      old.mat.dispose();
      this.loadedBuildings.delete(slot);
    }
    this.slotErrors.delete(slot);
    this.rebuildAnchors();
    this.onChange?.();
  }

  public applyLighting(mode: LightingMode, mapId: MapId): { skyHex: number; fogDensity: number } {
    this.currentLighting = mode;
    this.currentMapId = mapId;
    const isNight = mode === 'night';

    let zenith = 0x3b6fa5;
    let horizon = 0xb9d0df;
    let ground = 0x3d4834;
    let sunHex = 0xfff1dc;
    let fogDensity = 0.00017;

    if (isNight) {
      zenith = 0x050a14;
      horizon = 0x152233;
      ground = 0x0b0f14;
      sunHex = 0x8fbaff;
      fogDensity = 0.00027;
    } else if (mapId === 'desert') {
      zenith = 0x5c8ab5;
      horizon = 0xe1c89d;
      ground = 0x8c6d46;
      sunHex = 0xffe4b5;
      fogDensity = 0.00019;
    } else if (mapId === 'winter') {
      zenith = 0x6b8aa8;
      horizon = 0xcad8e4;
      ground = 0x9aaec0;
      sunHex = 0xf2f7ff;
      fogDensity = 0.00022;
    } else if (mapId === 'urban') {
      zenith = 0x4b6278;
      horizon = 0x9fa9b3;
      ground = 0x3b3f44;
      sunHex = 0xf5ece0;
      fogDensity = 0.00021;
    }

    if (this.skyMesh) {
      const mat = this.skyMesh.material as THREE.ShaderMaterial;
      mat.uniforms.uZenith.value.setHex(zenith);
      mat.uniforms.uHorizon.value.setHex(horizon);
      mat.uniforms.uGround.value.setHex(ground);
      mat.uniforms.uSunColor.value.setHex(sunHex);
    }

    return { skyHex: horizon, fogDensity };
  }

  public rebuild(mapId: MapId, lightingMode: LightingMode): { skyHex: number; fogDensity: number } {
    this.currentMapId = mapId;
    this.currentLighting = lightingMode;
    this.disposeGeometryAndTextures();

    // Re-attach anchors group
    this.root.add(this.anchorsGroup);
    this.objectiveRings.length = 0;

    // 1. Atmospheric Gradient Sky Dome (sized for 5600×3200m theater)
    const skyGeo = new THREE.SphereGeometry(8400, 32, 20);
    const skyMat = createSkyDomeShader(
      0x3b6fa5,
      0xb9d0df,
      0x3d4834,
      new THREE.Vector3(1300, 1950, 1080),
      0xfff1dc
    );
    this.skyMesh = new THREE.Mesh(skyGeo, skyMat);
    this.root.add(this.skyMesh);

    // 2. High-detail Natural Sculpted Terrain (with UVs for real Poly Haven CC0 PBR maps)
    const segX = this.isSoftwareGl ? 120 : 220;
    const segZ = this.isSoftwareGl ? 72 : 132;
    const geo = new THREE.PlaneGeometry(THEATER_W, THEATER_D, segX, segZ);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position as THREE.BufferAttribute;
    const uv = geo.attributes.uv as THREE.BufferAttribute;
    const col = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    const tmp = new THREE.Color();

    // Keep tint subtle so Poly Haven PBR diffuse texture shines through naturally
    const lowHex =
      mapId === 'desert' ? 0xd9bf96 : mapId === 'winter' ? 0xdde8f2 : mapId === 'urban' ? 0x9fa3a8 : 0xb2be96;
    const highHex =
      mapId === 'desert' ? 0xb89668 : mapId === 'winter' ? 0xedf4fa : mapId === 'urban' ? 0x868a8f : 0x8a9176;
    const rockHex =
      mapId === 'desert' ? 0x8f6c47 : mapId === 'winter' ? 0x8493a3 : mapId === 'urban' ? 0x73767a : 0x7c786e;

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const y = sampleTerrainHeight(x, z, mapId);
      pos.setY(i, y);
      // Tile PBR textures realistically (~1 tile per 130 meters)
      uv.setXY(i, x / 130, z / 130);

      if (theaterHasRiver(mapId) && y < -0.5) {
        c.setHex(mapId === 'winter' ? 0x9bb0c2 : 0x8d795a);
      } else if (y > 58) {
        c.setHex(mapId === 'winter' ? 0xf2f7fc : rockHex);
      } else if (y > 16) {
        c.setHex(highHex).lerp(tmp.setHex(rockHex), Math.min(1, (y - 16) / 42));
      } else {
        c.setHex(lowHex);
      }
      col[i * 3] = c.r;
      col[i * 3 + 1] = c.g;
      col[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.computeVertexNormals();

    this.terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.02,
      color: 0xffffff,
    });
    const terrain = new THREE.Mesh(geo, this.terrainMat);
    terrain.receiveShadow = true;
    this.root.add(terrain);

    // Outer mountain skirt fading into atmospheric fog
    const skirtGeo = new THREE.RingGeometry(3200, 8200, 48, 2);
    skirtGeo.rotateX(-Math.PI / 2);
    const skirtMat = new THREE.MeshStandardMaterial({
      color: mapId === 'desert' ? 0xa38258 : mapId === 'winter' ? 0xa2b6c7 : mapId === 'urban' ? 0x454a50 : 0x48543d,
      roughness: 1,
    });
    const skirt = new THREE.Mesh(skirtGeo, skirtMat);
    skirt.position.y = 30;
    this.root.add(skirt);

    // 3. Branching Military Road Network (3 main E-W axes + rear base supply rings + defense-line connectors)
    this.roadMat = new THREE.MeshStandardMaterial({
      color: mapId === 'desert' ? 0x998364 : 0x4c5259,
      roughness: 0.88,
      metalness: 0.06,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });

    for (const hz of HIGHWAY_Z) {
      const rw = hz === 0 ? 64 : 42;
      const rGeo = new THREE.PlaneGeometry(4950, rw, 120, 1);
      rGeo.rotateX(-Math.PI / 2);
      const rp = rGeo.attributes.position as THREE.BufferAttribute;
      const ruv = rGeo.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < rp.count; i++) {
        const rx = rp.getX(i);
        let ry = sampleTerrainHeight(rx, hz, mapId) + 0.42;
        if (theaterHasRiver(mapId)) {
          const d = Math.abs(rx - theaterRiverCenterX(hz, mapId));
          if (d < RIVER_HALF_WIDTH + 30) {
            ry = Math.max(ry, BRIDGE_DECK_Y);
          }
        }
        rp.setY(i, ry);
        ruv.setXY(i, rx / 40, ruv.getY(i));
      }
      rGeo.computeVertexNormals();
      const rm = new THREE.Mesh(rGeo, this.roadMat);
      rm.position.set(0, 0, hz);
      rm.receiveShadow = true;
      this.root.add(rm);
    }

    // Secondary branching supply & tactical roads
    const branches = buildBranchingRoads();
    for (const seg of branches) {
      const len = Math.hypot(seg.x2 - seg.x1, seg.z2 - seg.z1);
      const steps = Math.max(4, Math.ceil(len / 48));
      const bGeo = new THREE.PlaneGeometry(len, seg.width, steps, 1);
      bGeo.rotateX(-Math.PI / 2);
      const bp = bGeo.attributes.position as THREE.BufferAttribute;
      const buv = bGeo.attributes.uv as THREE.BufferAttribute;
      const angle = Math.atan2(seg.z2 - seg.z1, seg.x2 - seg.x1);
      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);
      const mx = (seg.x1 + seg.x2) * 0.5;
      const mz = (seg.z1 + seg.z2) * 0.5;
      for (let i = 0; i < bp.count; i++) {
        const lx = bp.getX(i);
        const lz = bp.getZ(i);
        const wx = mx + lx * cosA - lz * sinA;
        const wz = mz + lx * sinA + lz * cosA;
        bp.setXYZ(i, wx, sampleTerrainHeight(wx, wz, mapId) + 0.36, wz);
        buv.setXY(i, lx / 36, buv.getY(i));
      }
      bGeo.computeVertexNormals();
      const bm = new THREE.Mesh(bGeo, this.roadMat);
      bm.receiveShadow = true;
      this.root.add(bm);
    }

    // 4. Winding River & Bridge Deck Slabs
    if (theaterHasRiver(mapId)) {
      const wGeo = new THREE.PlaneGeometry(RIVER_HALF_WIDTH * 2.5, THEATER_D - 40, 14, 120);
      wGeo.rotateX(-Math.PI / 2);
      const wp = wGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < wp.count; i++) {
        const wz = wp.getZ(i);
        wp.setX(i, wp.getX(i) + theaterRiverCenterX(wz, mapId));
      }
      wGeo.computeVertexNormals();
      const wMat = new THREE.MeshPhysicalMaterial({
        color: mapId === 'winter' ? 0x6f98b8 : 0x1b5676,
        roughness: 0.14,
        metalness: 0.18,
        clearcoat: 0.9,
        transparent: true,
        opacity: 0.88,
      });
      const river = new THREE.Mesh(wGeo, wMat);
      river.position.y = -1.8;
      this.root.add(river);

      const bridgeMat = new THREE.MeshStandardMaterial({
        color: 0x5c646d,
        roughness: 0.8,
        metalness: 0.25,
      });
      for (const hz of HIGHWAY_Z) {
        const bw = hz === 0 ? BRIDGE_HALF_WIDTH_MAIN * 2 + 8 : BRIDGE_HALF_WIDTH_SIDE * 2 + 8;
        const deckGeo = new THREE.PlaneGeometry(RIVER_HALF_WIDTH * 2 + 48, bw);
        deckGeo.rotateX(-Math.PI / 2);
        const deck = new THREE.Mesh(deckGeo, bridgeMat);
        deck.position.set(theaterRiverCenterX(hz, mapId), BRIDGE_DECK_Y + 0.1, hz);
        this.root.add(deck);
      }
    }

    // 5. Tactical Military Sector Perimeters
    const sectors = buildStrategicSectors();
    for (const s of sectors) {
      if (s.id === 'contested_front') continue;
      const borderMat = new THREE.MeshBasicMaterial({
        color: s.colorHex,
        transparent: true,
        opacity: s.id === 'rear_hq' ? 0.22 : s.id === 'defense_line_1' ? 0.12 : 0.08,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const padGeo = new THREE.PlaneGeometry(s.halfW * 2, s.halfD * 2);
      padGeo.rotateX(-Math.PI / 2);
      const pad = new THREE.Mesh(padGeo, borderMat);
      pad.position.set(s.cx, sampleTerrainHeight(s.cx, s.cz, mapId) + 0.52, s.cz);
      this.root.add(pad);

      const edgePts = [
        new THREE.Vector3(-s.halfW, 0.9, -s.halfD),
        new THREE.Vector3(s.halfW, 0.9, -s.halfD),
        new THREE.Vector3(s.halfW, 0.9, s.halfD),
        new THREE.Vector3(-s.halfW, 0.9, s.halfD),
      ];
      const lineMat = new THREE.LineBasicMaterial({
        color: s.colorHex,
        transparent: true,
        opacity: s.id === 'rear_hq' ? 0.88 : 0.48,
      });
      const outline = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(edgePts), lineMat);
      outline.position.set(s.cx, sampleTerrainHeight(s.cx, s.cz, mapId), s.cz);
      this.root.add(outline);
    }

    // 6. Painted Airbase Runways & Helipads (surface markings only — zero fake boxes!)
    const runwayTex = createRunwayPaintTexture();
    const helipadTex = createHelipadTexture();
    this.loadedTextures.push(runwayTex, helipadTex);
    const runwayMat = new THREE.MeshStandardMaterial({
      map: runwayTex,
      roughness: 0.85,
      metalness: 0.05,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const helipadMat = new THREE.MeshStandardMaterial({
      map: helipadTex,
      roughness: 0.82,
      metalness: 0.08,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    for (const dir of [-1, 1]) {
      const rwGeo = new THREE.PlaneGeometry(420, 62);
      rwGeo.rotateX(-Math.PI / 2);
      const rw = new THREE.Mesh(rwGeo, runwayMat);
      rw.position.set(
        dir * AIRBASE_X,
        sampleTerrainHeight(dir * AIRBASE_X, AIRBASE_Z + 18, mapId) + 0.72,
        AIRBASE_Z + 18
      );
      rw.receiveShadow = true;
      this.root.add(rw);

      const hpGeo = new THREE.PlaneGeometry(64, 64);
      hpGeo.rotateX(-Math.PI / 2);
      const hp = new THREE.Mesh(hpGeo, helipadMat);
      hp.position.set(
        dir * (AIRBASE_X - 140),
        sampleTerrainHeight(dir * (AIRBASE_X - 140), AIRBASE_Z + 90, mapId) + 0.72,
        AIRBASE_Z + 90
      );
      hp.receiveShadow = true;
      this.root.add(hp);
    }

    // 7. Strategic Objective Control Rings (ALPHA / BRAVO / CHARLIE)
    for (const [z, r] of [
      [FLANK_NORTH_Z, 175],
      [0, 205],
      [FLANK_SOUTH_Z, 175],
    ] as const) {
      const ringGeo = new THREE.RingGeometry(r - 7, r, 56);
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xf59e0b,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.set(0, sampleTerrainHeight(0, z, mapId) + 1.25, z);
      this.root.add(ring);
      this.objectiveRings.push(ring);
    }

    // 8. Defense Line & Stationary Fire Support dividers
    for (const dir of [-1, 1]) {
      const colHex = dir === -1 ? 0xef4444 : 0x3b82f6;
      const lineMat = new THREE.LineBasicMaterial({ color: colHex, transparent: true, opacity: 0.42 });
      const artLineMat = new THREE.LineBasicMaterial({ color: colHex, transparent: true, opacity: 0.28 });
      for (const lx of [DEFENSE_LINE_1_X, DEFENSE_LINE_2_X, ARTILLERY_LINE_X]) {
        const pts: THREE.Vector3[] = [];
        for (let z = -1020; z <= 1020; z += 48) {
          pts.push(new THREE.Vector3(dir * lx, sampleTerrainHeight(dir * lx, z, mapId) + 1.15, z));
        }
        this.root.add(
          new THREE.Line(
            new THREE.BufferGeometry().setFromPoints(pts),
            lx === ARTILLERY_LINE_X ? artLineMat : lineMat
          )
        );
      }
    }

    // 9. Build organized military base/fortification/environment anchor slots
    this.anchors = buildTheaterAnchors(mapId);
    this.rebuildAnchors();

    // 10. Fetch real free Poly Haven CC0 1K PBR textures asynchronously via allowlisted proxy
    void this.loadPolyHavenPbrTextures(mapId);

    return this.applyLighting(lightingMode, mapId);
  }

  private async loadPolyHavenPbrTextures(mapId: MapId): Promise<void> {
    const token = ++this.textureReqToken;
    try {
      const res = await fetch(`/api/assets/pbr-textures/${encodeURIComponent(mapId)}`);
      if (!res.ok || token !== this.textureReqToken) return;
      const data = (await res.json()) as MapPbrTexturesResponse;

      const loadProxied = (url: string | undefined, isSrgb: boolean): Promise<THREE.Texture | null> => {
        if (!url) return Promise.resolve(null);
        const proxied = `/api/assets/proxy-file?url=${encodeURIComponent(url)}`;
        return new Promise((resolve) => {
          this.texLoader.load(
            proxied,
            (tex) => {
              tex.wrapS = THREE.RepeatWrapping;
              tex.wrapT = THREE.RepeatWrapping;
              tex.anisotropy = this.maxAnisotropy;
              if (isSrgb) tex.colorSpace = THREE.SRGBColorSpace;
              resolve(tex);
            },
            undefined,
            () => resolve(null)
          );
        });
      };

      const [tDiff, tNor, tRough, rDiff, rNor] = await Promise.all([
        loadProxied(data.terrain.diffuseUrl, true),
        loadProxied(data.terrain.normalUrl, false),
        loadProxied(data.terrain.roughnessUrl, false),
        loadProxied(data.road.diffuseUrl, true),
        loadProxied(data.road.normalUrl, false),
      ]);

      if (token !== this.textureReqToken) {
        [tDiff, tNor, tRough, rDiff, rNor].forEach((t) => t?.dispose());
        return;
      }

      if (this.terrainMat && tDiff) {
        this.terrainMat.map = tDiff;
        if (tNor) {
          this.terrainMat.normalMap = tNor;
          this.terrainMat.normalScale.set(1.1, 1.1);
        }
        if (tRough) this.terrainMat.roughnessMap = tRough;
        this.terrainMat.needsUpdate = true;
        this.loadedTextures.push(tDiff);
        if (tNor) this.loadedTextures.push(tNor);
        if (tRough) this.loadedTextures.push(tRough);
      }

      if (this.roadMat && rDiff) {
        this.roadMat.map = rDiff;
        this.roadMat.color.setHex(0xffffff);
        if (rNor) this.roadMat.normalMap = rNor;
        this.roadMat.needsUpdate = true;
        this.loadedTextures.push(rDiff);
        if (rNor) this.loadedTextures.push(rNor);
      }
    } catch {
      // Offline / transient network issue: stay cleanly on sculpted vertex-shaded terrain
    }
  }

  private rebuildAnchors(): void {
    const ownedGeos = new Set(Array.from(this.loadedBuildings.values()).map((v) => v.geo));
    const ownedMats = new Set(Array.from(this.loadedBuildings.values()).map((v) => v.mat));

    // Clear existing anchor visuals without disposing cached GLB geometries/materials
    this.anchorsGroup.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry && !ownedGeos.has(m.geometry)) m.geometry.dispose();
      if (m.material) {
        if (Array.isArray(m.material)) {
          m.material.forEach((mm) => {
            if (!ownedMats.has(mm)) mm.dispose();
          });
        } else if (!ownedMats.has(m.material)) {
          m.material.dispose();
        }
      }
    });
    this.anchorsGroup.clear();
    this.slotInstanced.clear();

    // Group anchors by slot
    for (const slot of BUILDING_SLOT_ORDER) {
      const allSlotAnchors = this.anchors.filter((a) => a.slot === slot);
      if (allSlotAnchors.length === 0) continue;

      const loaded = this.loadedBuildings.get(slot);
      if (loaded) {
        // Protect GPU framerate when high-poly (~19k tri) GLBs are assigned to many anchors
        let slotAnchors = allSlotAnchors;
        if (slot === 'env_rock' && loaded.triangles > 8000 && allSlotAnchors.length > 6) {
          const maxInstances = loaded.triangles > 15000 ? 6 : 10;
          const step = allSlotAnchors.length / maxInstances;
          slotAnchors = [];
          for (let k = 0; k < maxInstances; k++) {
            slotAnchors.push(allSlotAnchors[Math.floor(k * step)]);
          }
        } else if ((slot === 'bunker' || slot === 'watchtower') && loaded.triangles > 15000 && allSlotAnchors.length > 6) {
          const maxInstances = 6;
          const step = allSlotAnchors.length / maxInstances;
          slotAnchors = [];
          for (let k = 0; k < maxInstances; k++) {
            slotAnchors.push(allSlotAnchors[Math.floor(k * step)]);
          }
        } else if (slot === 'depot' && loaded.triangles > 15000 && allSlotAnchors.length > 4) {
          const maxInstances = 4;
          const step = allSlotAnchors.length / maxInstances;
          slotAnchors = [];
          for (let k = 0; k < maxInstances; k++) {
            slotAnchors.push(allSlotAnchors[Math.floor(k * step)]);
          }
        }

        // Real GLB model instanced cleanly across the theater!
        const inst = new THREE.InstancedMesh(loaded.geo, loaded.mat, slotAnchors.length);
        // Disable shadow-map pass on very high-poly instanced scenery to avoid stalling WebGL
        inst.castShadow = !this.isSoftwareGl && loaded.triangles < 12000;
        inst.receiveShadow = true;
        inst.frustumCulled = false;
        if (slot !== 'env_rock') {
          inst.instanceColor = new THREE.InstancedBufferAttribute(
            new Float32Array(slotAnchors.length * 3),
            3
          );
          inst.instanceColor.setUsage(THREE.DynamicDrawUsage);
          this.scratchCol.setHex(0xffffff);
        }
        for (let i = 0; i < slotAnchors.length; i++) {
          const a = slotAnchors[i];
          const y = sampleTerrainHeight(a.x, a.z, this.currentMapId);
          _pos.set(a.x, y - 0.15, a.z);
          _quat.setFromAxisAngle(_up, a.yaw);
          _scale.setScalar(a.scaleMeters);
          _mat4.compose(_pos, _quat, _scale);
          inst.setMatrixAt(i, _mat4);
          if (slot !== 'env_rock') {
            inst.setColorAt(i, this.scratchCol);
          }
        }
        inst.instanceMatrix.needsUpdate = true;
        if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
        this.anchorsGroup.add(inst);
        if (slot !== 'env_rock') {
          this.slotInstanced.set(slot, { mesh: inst, anchors: slotAnchors });
        }

        // Add subtle team ownership ground ring under base buildings so Red/Blue HQs read clearly
        if (slot !== 'env_rock') {
          for (const a of slotAnchors) {
            const col = a.team === 'red' ? 0xef4444 : 0x3b82f6;
            const ringR = Math.max(a.footprintW, a.footprintD) * 0.62;
            const rg = new THREE.RingGeometry(ringR - 2.2, ringR, 32);
            rg.rotateX(-Math.PI / 2);
            const rm = new THREE.MeshBasicMaterial({
              color: col,
              transparent: true,
              opacity: slot === 'hq_command' ? 0.85 : 0.45,
              side: THREE.DoubleSide,
              depthWrite: false,
            });
            const ringMesh = new THREE.Mesh(rg, rm);
            ringMesh.position.set(a.x, sampleTerrainHeight(a.x, a.z, this.currentMapId) + 0.9, a.z);
            this.anchorsGroup.add(ringMesh);
          }
        }
      } else if (slot !== 'env_rock') {
        // Honest flat ground-level architectural footprint pad (ZERO fake BoxGeometry castles!)
        for (const a of allSlotAnchors) {
          const col = a.team === 'red' ? 0xef4444 : 0x3b82f6;
          const pg = new THREE.PlaneGeometry(a.footprintW, a.footprintD);
          pg.rotateX(-Math.PI / 2);
          const edges = new THREE.EdgesGeometry(pg);
          const line = new THREE.LineSegments(
            edges,
            new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0.72 })
          );
          const y = sampleTerrainHeight(a.x, a.z, this.currentMapId) + 0.8;
          line.position.set(a.x, y, a.z);
          line.rotation.y = a.yaw;
          this.anchorsGroup.add(line);
          pg.dispose();
        }
      }
    }
  }

  /**
   * Mirrors simulation building damage stages (0 intact, 1 smoking, 2 burning, 3 collapsed)
   * directly onto instanced military building transforms & scorch tints.
   */
  public syncBuildingDamage(buildings: readonly SimBuildingState[]): void {
    for (const [slot, rec] of this.slotInstanced.entries()) {
      let dirty = false;
      for (let i = 0; i < rec.anchors.length; i++) {
        const a = rec.anchors[i];
        const match = buildings.find(
          (b) => b.slot === slot && Math.abs(b.x - a.x) < 2 && Math.abs(b.z - a.z) < 2
        );
        const stage = match?.damageStage ?? 0;
        const y = sampleTerrainHeight(a.x, a.z, this.currentMapId);

        if (stage === 0) {
          _pos.set(a.x, y - 0.15, a.z);
          _quat.setFromAxisAngle(_up, a.yaw);
          _scale.setScalar(a.scaleMeters);
          this.scratchCol.setRGB(1.0, 1.0, 1.0);
        } else if (stage === 1) {
          _pos.set(a.x, y - 0.25, a.z);
          _quat.setFromAxisAngle(_up, a.yaw);
          _scale.setScalar(a.scaleMeters);
          this.scratchCol.setRGB(0.84, 0.78, 0.74);
        } else if (stage === 2) {
          _pos.set(a.x, y - 0.9, a.z);
          this.scratchEul.set(0.05, a.yaw, -0.04);
          _quat.setFromEuler(this.scratchEul);
          _scale.set(a.scaleMeters, a.scaleMeters * 0.9, a.scaleMeters);
          this.scratchCol.setRGB(0.62, 0.44, 0.36);
        } else {
          // Collapsed scorched ruin slumped into the earth
          _pos.set(a.x, y - a.scaleMeters * 0.22, a.z);
          this.scratchEul.set(0.18, a.yaw + 0.12, -0.14);
          _quat.setFromEuler(this.scratchEul);
          _scale.set(a.scaleMeters * 1.06, a.scaleMeters * 0.34, a.scaleMeters * 1.04);
          this.scratchCol.setRGB(0.26, 0.22, 0.2);
        }

        _mat4.compose(_pos, _quat, _scale);
        rec.mesh.setMatrixAt(i, _mat4);
        rec.mesh.setColorAt(i, this.scratchCol);
        dirty = true;
      }
      if (dirty) {
        rec.mesh.instanceMatrix.needsUpdate = true;
        if (rec.mesh.instanceColor) rec.mesh.instanceColor.needsUpdate = true;
      }
    }
  }

  private disposeGeometryAndTextures(): void {
    this.textureReqToken++;
    this.loadedTextures.forEach((t) => t.dispose());
    this.loadedTextures = [];

    const toRemove = [...this.root.children];
    for (const child of toRemove) {
      if (child === this.anchorsGroup) continue;
      child.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        if (m.material) {
          if (Array.isArray(m.material)) m.material.forEach((mm) => mm.dispose());
          else m.material.dispose();
        }
      });
      this.root.remove(child);
    }
    this.skyMesh = null;
    this.terrainMat = null;
    this.roadMat = null;
  }

  public dispose(): void {
    this.disposeGeometryAndTextures();
    for (const v of this.loadedBuildings.values()) {
      v.geo.dispose();
      v.mat.dispose();
    }
    this.loadedBuildings.clear();
  }
}
