import * as THREE from 'three';
import { MapId } from '../game/types';
import { TextureBundle } from './textures';

// === GRAND 2400m × 1360m THEATER OF OPERATIONS ===
export const WORLD_3D_W = 2400;
export const WORLD_3D_D = 1360;

// Main Command Citadels (Targets) — cleanly separated from troop/vehicle bases & huge staging plains!
export const RED_BASE_X = -640;
export const BLUE_BASE_X = 640;
export const BASE_HALF_W = 54;
export const BASE_HALF_D = 66;

// 3 Grand Strategic East-West Highways + Steel-Truss River Bridges
export const BRIDGE_Z = [-280, 0, 280] as const;
export const LANE_Z = [-280, -140, 0, 140, 280] as const;

// Dedicated External Military Complex Coordinates (per faction!)
export interface MilitaryBaseCoords {
  citadel: THREE.Vector3;
  barracks: THREE.Vector3;
  armorDepot: THREE.Vector3;
  fireBase: THREE.Vector3; // Artillery MLRS & SAM Air Defense
  airbase: THREE.Vector3;  // 240m Runway center
  stagingYard: THREE.Vector3; // Colossal Army Marshaling Plain for thousands of reserve troops & armor
  helipads: [THREE.Vector3, THREE.Vector3];
}

export const RED_BASES: MilitaryBaseCoords = {
  citadel: new THREE.Vector3(RED_BASE_X, 0, 0),
  barracks: new THREE.Vector3(-515, 0, -180),
  armorDepot: new THREE.Vector3(-515, 0, 190),
  fireBase: new THREE.Vector3(-630, 0, 380),
  airbase: new THREE.Vector3(-760, 0, -370),
  stagingYard: new THREE.Vector3(-920, 0, 0),
  helipads: [
    new THREE.Vector3(-650, 0.92, -420),
    new THREE.Vector3(-650, 0.92, -310),
  ],
};

export const BLUE_BASES: MilitaryBaseCoords = {
  citadel: new THREE.Vector3(BLUE_BASE_X, 0, 0),
  barracks: new THREE.Vector3(515, 0, -180),
  armorDepot: new THREE.Vector3(515, 0, 190),
  fireBase: new THREE.Vector3(630, 0, 380),
  airbase: new THREE.Vector3(760, 0, -370),
  stagingYard: new THREE.Vector3(920, 0, 0),
  helipads: [
    new THREE.Vector3(650, 0.92, -420),
    new THREE.Vector3(650, 0.92, -310),
  ],
};

export const COURTYARD_TOP_Y = 0.56;
export const BRIDGE_DECK_Y = 1.95;
export const RIVER_HALF_WIDTH = 30;
export const ROAD_HALF_WIDTH_MAIN = 14; // 28m wide grand central road
export const ROAD_HALF_WIDTH_SIDE = 10; // 20m wide flank roads
export const BRIDGE_HALF_WIDTH_MAIN = 15; // 30m wide central steel-truss bridge
export const BRIDGE_HALF_WIDTH_SIDE = 11; // 22m wide flank bridges

function hash2D(x: number, z: number): number {
  const n = Math.sin(x * 127.1 + z * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2D(ix, iz);
  const b = hash2D(ix + 1, iz);
  const c = hash2D(ix, iz + 1);
  const d = hash2D(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm(x: number, z: number): number {
  let v = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < 4; i++) {
    v += amp * valueNoise(x * freq, z * freq);
    freq *= 2.02;
    amp *= 0.5;
  }
  return v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function mapHasRiver(mapId: MapId): boolean {
  return mapId === 'valley' || mapId === 'winter';
}

export function riverCenterAtZ(z: number, mapId: MapId): number {
  if (mapId === 'winter') {
    return Math.sin(z * 0.0068) * 52;
  }
  return 18 + Math.sin(z * 0.0062 + 0.35) * 62;
}

export function isPointInRiver(x: number, z: number, mapId: MapId): boolean {
  if (!mapHasRiver(mapId)) return false;
  return Math.abs(x - riverCenterAtZ(z, mapId)) < RIVER_HALF_WIDTH - 2;
}

export function isPointOnBridge(x: number, z: number, mapId: MapId): boolean {
  if (!mapHasRiver(mapId)) return false;
  const rc = riverCenterAtZ(z, mapId);
  if (Math.abs(x - rc) > RIVER_HALF_WIDTH + 12) return false;
  for (const bz of BRIDGE_Z) {
    const hw = bz === 0 ? BRIDGE_HALF_WIDTH_MAIN : BRIDGE_HALF_WIDTH_SIDE;
    if (Math.abs(z - bz) <= hw) return true;
  }
  return false;
}

function flattenRectMask(x: number, z: number, cx: number, cz: number, hw: number, hd: number, pad = 28): number {
  const dx = Math.max(0, Math.abs(x - cx) - hw);
  const dz = Math.max(0, Math.abs(z - cz) - hd);
  return 1 - smoothstep(4, pad, Math.hypot(dx, dz));
}

function isInsideAnyBaseArea(x: number, z: number, margin = 16): boolean {
  for (const b of [RED_BASES, BLUE_BASES]) {
    if (Math.abs(x - b.citadel.x) < BASE_HALF_W + margin && Math.abs(z) < BASE_HALF_D + margin) return true;
    if (Math.abs(x - b.barracks.x) < 42 + margin && Math.abs(z - b.barracks.z) < 38 + margin) return true;
    if (Math.abs(x - b.armorDepot.x) < 46 + margin && Math.abs(z - b.armorDepot.z) < 40 + margin) return true;
    if (Math.abs(x - b.fireBase.x) < 52 + margin && Math.abs(z - b.fireBase.z) < 42 + margin) return true;
    if (Math.abs(x - b.airbase.x) < 135 + margin && Math.abs(z - b.airbase.z) < 82 + margin) return true;
    if (Math.abs(x - b.stagingYard.x) < 185 + margin && Math.abs(z - b.stagingYard.z) < 250 + margin) return true;
  }
  return false;
}

/**
 * Exact continuous heightmap for the 2400×1360m theater.
 * Grades 12 flat engineered plateaus (2 Citadels + 8 specialized sectors + 2 colossal Army Staging Plains!).
 */
export function groundHeightAt(x: number, z: number, mapId: MapId): number {
  const n = fbm(x * 0.0056 + 2.7, z * 0.0056 + 5.9);
  let h = (n - 0.45) * (mapId === 'desert' ? 30 : mapId === 'urban' ? 4.4 : 26);

  // Monumental mountain ridges enclosing all 4 distant horizons
  const sideDist = Math.abs(z) / (WORLD_3D_D * 0.5);
  const mountainWall = smoothstep(0.74, 1.0, sideDist);
  const rimNoise = fbm(x * 0.011 + 11.2, z * 0.011 + 4.3);
  h += mountainWall * (96 + rimNoise * 112);

  const endDist = Math.abs(x) / (WORLD_3D_W * 0.5);
  const endWall = smoothstep(0.86, 1.0, endDist);
  h += endWall * (92 + rimNoise * 98);

  // Flatten 3 East-West highway corridors
  let roadMask = 0;
  for (const lz of BRIDGE_Z) {
    roadMask = Math.max(roadMask, 1 - smoothstep(12, 32, Math.abs(z - lz)));
  }
  h *= 1 - roadMask * 0.94;

  // Grade flat plateaus for ALL 12 military facilities & army marshaling plains!
  let baseFlat = 0;
  for (const b of [RED_BASES, BLUE_BASES]) {
    baseFlat = Math.max(baseFlat, flattenRectMask(x, z, b.citadel.x, b.citadel.z, BASE_HALF_W, BASE_HALF_D, 40));
    baseFlat = Math.max(baseFlat, flattenRectMask(x, z, b.barracks.x, b.barracks.z, 44, 38, 28));
    baseFlat = Math.max(baseFlat, flattenRectMask(x, z, b.armorDepot.x, b.armorDepot.z, 46, 40, 30));
    baseFlat = Math.max(baseFlat, flattenRectMask(x, z, b.fireBase.x, b.fireBase.z, 54, 42, 32));
    baseFlat = Math.max(baseFlat, flattenRectMask(x, z, b.airbase.x, b.airbase.z, 138, 82, 42));
    baseFlat = Math.max(baseFlat, flattenRectMask(x, z, b.stagingYard.x, b.stagingYard.z, 185, 250, 44));
  }
  h *= 1 - baseFlat;

  // Level central combat valley slightly so armies & skirmishes read sharply
  const combatCorridor =
    (1 - smoothstep(340, 440, Math.abs(z))) * (1 - smoothstep(420, 520, Math.abs(x)));
  h *= 1 - combatCorridor * 0.56;

  // Carve wide winding river channel
  if (mapHasRiver(mapId)) {
    const rc = riverCenterAtZ(z, mapId);
    const rDist = Math.abs(x - rc);
    const carve = 1 - smoothstep(RIVER_HALF_WIDTH - 4, RIVER_HALF_WIDTH + 18, rDist);
    h = h * (1 - carve) + -6.5 * carve;
  }

  return h;
}

/** Smooth height for roads & vehicles (includes gentle cosine ramps onto steel bridges) */
export function roadHeightAt(x: number, z: number, mapId: MapId): number {
  let y = groundHeightAt(x, z, mapId) + 0.18;
  if (Math.abs(x - RED_BASE_X) < BASE_HALF_W + 18 && Math.abs(z) < 18) {
    y = COURTYARD_TOP_Y - 0.04;
  } else if (Math.abs(x - BLUE_BASE_X) < BASE_HALF_W + 18 && Math.abs(z) < 18) {
    y = COURTYARD_TOP_Y - 0.04;
  }
  if (mapHasRiver(mapId)) {
    const rc = riverCenterAtZ(z, mapId);
    const distR = Math.abs(x - rc);
    const rampBlend = 1 - smoothstep(RIVER_HALF_WIDTH + 6, RIVER_HALF_WIDTH + 30, distR);
    if (rampBlend > 0) {
      y = y * (1 - rampBlend) + BRIDGE_DECK_Y * rampBlend;
    }
  }
  return y;
}

export interface TerrainBundle {
  group: THREE.Group;
  waterMesh: THREE.Mesh | null;
  grassMesh: THREE.InstancedMesh;
  grassBaseData: { x: number; y: number; z: number; s: number; rot: number; phase: number }[];
  dispose: () => void;
}

export function buildTerrainWorld(
  mapId: MapId,
  textures: TextureBundle,
  isSoftwareGl: boolean
): TerrainBundle {
  const group = new THREE.Group();
  const disposables: (THREE.BufferGeometry | THREE.Material)[] = [];

  const segX = isSoftwareGl ? 128 : 200;
  const segZ = isSoftwareGl ? 76 : 116;
  const terrainGeo = new THREE.PlaneGeometry(WORLD_3D_W, WORLD_3D_D, segX, segZ);
  terrainGeo.rotateX(-Math.PI / 2);

  const pos = terrainGeo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const tmpColor = new THREE.Color();
  const mudColor = new THREE.Color();
  const rockColor = new THREE.Color();

  const grassLow =
    mapId === 'valley' ? 0x59733b : mapId === 'desert' ? 0xc7a065 : mapId === 'urban' ? 0x5d605b : 0xcad7e2;
  const grassHigh =
    mapId === 'valley' ? 0x41562d : mapId === 'desert' ? 0xa17746 : mapId === 'urban' ? 0x4a4d50 : 0xe0eaf2;
  const rockHex =
    mapId === 'valley' ? 0x676359 : mapId === 'desert' ? 0x8b6440 : mapId === 'urban' ? 0x525457 : 0x7a8592;
  const mudHex =
    mapId === 'valley' ? 0x6b563a : mapId === 'desert' ? 0xa68050 : mapId === 'urban' ? 0x444649 : 0x9aa8b4;
  const bankHex = mapId === 'winter' ? 0x95a8b8 : 0x8a7452;
  mudColor.setHex(mudHex);
  rockColor.setHex(rockHex);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const y = groundHeightAt(x, z, mapId);
    pos.setY(i, y);

    if (mapHasRiver(mapId) && y < -0.6) {
      tmpColor.setHex(bankHex);
    } else if (y > 42) {
      tmpColor.setHex(mapId === 'winter' ? 0xe6eff6 : mapId === 'valley' ? 0x8c8d88 : rockHex);
    } else if (y > 14) {
      tmpColor.setHex(grassHigh).lerp(rockColor, Math.min(1, (y - 14) / 28));
    } else {
      const patch = valueNoise(x * 0.025, z * 0.025);
      tmpColor.setHex(grassLow).lerp(mudColor, smoothstep(0.55, 0.88, patch) * 0.55);
    }
    colors[i * 3] = tmpColor.r;
    colors[i * 3 + 1] = tmpColor.g;
    colors[i * 3 + 2] = tmpColor.b;
  }

  terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  terrainGeo.computeVertexNormals();
  disposables.push(terrainGeo);

  const terrainMat = new THREE.MeshStandardMaterial({
    map: textures.groundMaps[mapId],
    bumpMap: textures.groundBump,
    bumpScale: 0.65,
    vertexColors: true,
    roughness: 0.94,
    metalness: 0.02,
  });
  disposables.push(terrainMat);

  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  terrainMesh.receiveShadow = true;
  group.add(terrainMesh);

  // Far outer horizon ground ring strictly outside terrain corners (zero slicing seam!)
  const skirtGeo = new THREE.RingGeometry(1380, 3800, 48, 2);
  skirtGeo.rotateX(-Math.PI / 2);
  const skirtMat = new THREE.MeshStandardMaterial({
    color: mapId === 'desert' ? 0x9b7a4e : mapId === 'winter' ? 0x9eb0bf : 0x3b4933,
    roughness: 1,
  });
  const skirt = new THREE.Mesh(skirtGeo, skirtMat);
  skirt.position.y = 26;
  group.add(skirt);
  disposables.push(skirtGeo, skirtMat);

  // === 3 GRAND BIOME-SPECIFIC LUXURY ROADS (valley/desert/urban/winter unique!) ===
  const roadMat = new THREE.MeshStandardMaterial({
    map: textures.roadMaps[mapId],
    bumpMap: textures.roadBumps[mapId],
    bumpScale: mapId === 'valley' ? 0.48 : mapId === 'desert' ? 0.52 : 0.34,
    roughness: mapId === 'winter' ? 0.58 : mapId === 'desert' ? 0.92 : mapId === 'urban' ? 0.72 : 0.84,
    metalness: mapId === 'desert' ? 0.16 : mapId === 'winter' ? 0.12 : 0.05,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  disposables.push(roadMat);

  for (const lz of BRIDGE_Z) {
    const roadLen = 1220;
    const roadW = lz === 0 ? ROAD_HALF_WIDTH_MAIN * 2 : ROAD_HALF_WIDTH_SIDE * 2;
    const rSegs = 140;
    const rGeo = new THREE.PlaneGeometry(roadLen, roadW, rSegs, 2);
    rGeo.rotateX(-Math.PI / 2);
    const rp = rGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < rp.count; i++) {
      const rx = rp.getX(i);
      const rz = rp.getZ(i) + lz;
      rp.setY(i, roadHeightAt(rx, rz, mapId));
    }
    rGeo.computeVertexNormals();
    const roadMesh = new THREE.Mesh(rGeo, roadMat);
    roadMesh.position.z = lz;
    roadMesh.receiveShadow = true;
    group.add(roadMesh);
    disposables.push(rGeo);
  }

  // Biome-matched Logistics Ring Roads linking Staging Yard ↔ Citadel ↔ Barracks ↔ Armor ↔ Fire Base ↔ Airbase!
  const sideRoadColor =
    mapId === 'valley' ? 0x625d50 : mapId === 'desert' ? 0x9b7e53 : mapId === 'winter' ? 0x5f7282 : 0x52565b;
  const sideRoadMat = new THREE.MeshStandardMaterial({
    color: sideRoadColor,
    bumpMap: textures.roadBumps[mapId],
    bumpScale: 0.24,
    roughness: mapId === 'winter' ? 0.62 : 0.9,
    metalness: mapId === 'desert' ? 0.12 : 0.04,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  disposables.push(sideRoadMat);

  const linkRoad = (cx: number, cz: number, lenX: number, lenZ: number) => {
    const g = new THREE.PlaneGeometry(lenX, lenZ, Math.max(2, Math.round(lenX / 18)), Math.max(2, Math.round(lenZ / 18)));
    g.rotateX(-Math.PI / 2);
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      p.setY(i, groundHeightAt(p.getX(i) + cx, p.getZ(i) + cz, mapId) + 0.16);
    }
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, sideRoadMat);
    m.position.set(cx, 0, cz);
    m.receiveShadow = true;
    group.add(m);
    disposables.push(g);
  };

  for (const dir of [-1, 1]) {
    // Grand north-south logistics avenue linking Barracks, Central Highway, and Armor Depot
    linkRoad(dir * 515, 0, 16, 620);
    // Rear avenue linking Staging Yard behind Citadel to Logistics Avenue
    linkRoad(dir * 735, 0, 190, 18);
    // Spur connecting Citadel Gate to Logistics Avenue
    linkRoad(dir * 572, 0, 114, 18);
    // Spur connecting Artillery/SAM Fire Base to Logistics Avenue
    linkRoad(dir * 575, 330, 130, 14);
    // Spur connecting Airbase Apron to Northern Highway
    linkRoad(dir * 635, -280, 240, 16);
  }

  // === WIDE WINDING RIVER & 3 MONUMENTAL STEEL-TRUSS BRIDGES ===
  let waterMesh: THREE.Mesh | null = null;
  if (mapHasRiver(mapId)) {
    const wGeo = new THREE.PlaneGeometry(RIVER_HALF_WIDTH * 2.8, WORLD_3D_D - 20, 18, 130);
    wGeo.rotateX(-Math.PI / 2);
    const wp = wGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < wp.count; i++) {
      const wz = wp.getZ(i);
      wp.setX(i, wp.getX(i) + riverCenterAtZ(wz, mapId));
    }
    wGeo.computeVertexNormals();

    const waterMat = new THREE.MeshPhysicalMaterial({
      color: mapId === 'winter' ? 0x6f98b8 : 0x1d5878,
      roughness: 0.14,
      metalness: 0.16,
      clearcoat: 0.92,
      clearcoatRoughness: 0.1,
      transparent: true,
      opacity: mapId === 'winter' ? 0.92 : 0.88,
    });
    waterMesh = new THREE.Mesh(wGeo, waterMat);
    waterMesh.position.y = -1.4;
    waterMesh.receiveShadow = true;
    group.add(waterMesh);
    disposables.push(wGeo, waterMat);

    const bridgeDeckMat = new THREE.MeshStandardMaterial({
      map: textures.concrete,
      roughness: 0.84,
      metalness: 0.08,
    });
    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x2a3138,
      roughness: 0.45,
      metalness: 0.74,
    });
    const bLen = RIVER_HALF_WIDTH * 2 + 24;
    const railGeo = new THREE.BoxGeometry(bLen, 1.8, 1.0);
    const pillarGeo = new THREE.BoxGeometry(4.2, 8.6, 20);
    disposables.push(bridgeDeckMat, steelMat, railGeo, pillarGeo);

    for (const lz of BRIDGE_Z) {
      const bx = riverCenterAtZ(lz, mapId);
      const bw = lz === 0 ? BRIDGE_HALF_WIDTH_MAIN * 2 : BRIDGE_HALF_WIDTH_SIDE * 2;
      const bridge = new THREE.Group();
      bridge.position.set(bx, 0, lz);

      const deckGeo = new THREE.BoxGeometry(bLen, 1.35, bw);
      disposables.push(deckGeo);
      const deck = new THREE.Mesh(deckGeo, bridgeDeckMat);
      deck.position.y = BRIDGE_DECK_Y - 0.7;
      deck.castShadow = true;
      deck.receiveShadow = true;
      bridge.add(deck);

      for (const side of [-1, 1]) {
        const rail = new THREE.Mesh(railGeo, steelMat);
        rail.position.set(0, BRIDGE_DECK_Y + 0.85, side * (bw * 0.5 - 0.5));
        rail.castShadow = true;
        bridge.add(rail);
      }

      for (const px of [-RIVER_HALF_WIDTH * 0.65, RIVER_HALF_WIDTH * 0.65]) {
        const p = new THREE.Mesh(pillarGeo, bridgeDeckMat);
        p.position.set(px, -2.5, 0);
        p.castShadow = true;
        p.receiveShadow = true;
        bridge.add(p);
      }

      // Towering Steel Truss Highway Span
      const trussH = lz === 0 ? 9.5 : 5.8;
      const trussGeo = new THREE.BoxGeometry(bLen - 6, 0.85, 0.85);
      const postGeo = new THREE.BoxGeometry(0.85, trussH, 0.85);
      disposables.push(trussGeo, postGeo);
      for (const side of [-1, 1]) {
        const topBeam = new THREE.Mesh(trussGeo, steelMat);
        topBeam.position.set(0, BRIDGE_DECK_Y + trussH, side * (bw * 0.5 - 0.6));
        topBeam.castShadow = true;
        bridge.add(topBeam);
        for (let px = -30; px <= 30; px += 15) {
          const post = new THREE.Mesh(postGeo, steelMat);
          post.position.set(px, BRIDGE_DECK_Y + trussH * 0.5, side * (bw * 0.5 - 0.6));
          post.castShadow = true;
          bridge.add(post);
        }
      }
      group.add(bridge);
    }
  }

  // === EARTHEN DEFENSIVE BERMS & ANTI-TANK DRAGON'S TEETH ===
  const bermMat = new THREE.MeshStandardMaterial({
    map: textures.groundMaps[mapId],
    color: mapId === 'winter' ? 0xcbd5e1 : mapId === 'desert' ? 0xb58d58 : 0x6f5b3f,
    roughness: 0.96,
  });
  const teethMat = new THREE.MeshStandardMaterial({
    map: textures.concrete,
    color: 0x909498,
    roughness: 0.88,
  });
  const bermGeo = new THREE.CylinderGeometry(3.2, 9.2, 48, 8);
  bermGeo.rotateX(Math.PI / 2);
  bermGeo.scale(1, 0.62, 1);
  const teethGeo = new THREE.ConeGeometry(1.5, 3.0, 4);
  disposables.push(bermMat, teethMat, bermGeo, teethGeo);

  const bermSpecs = [
    { x: -375, z: -135, rot: 0.25 },
    { x: -375, z: 135, rot: -0.25 },
    { x: -195, z: -175, rot: 0.35 },
    { x: -195, z: 175, rot: -0.35 },
    { x: 195, z: -175, rot: -0.35 },
    { x: 195, z: 175, rot: 0.35 },
    { x: 375, z: -135, rot: -0.25 },
    { x: 375, z: 135, rot: 0.25 },
  ];

  for (const b of bermSpecs) {
    if (isPointInRiver(b.x, b.z, mapId)) continue;
    const m = new THREE.Mesh(bermGeo, bermMat);
    m.position.set(b.x, groundHeightAt(b.x, b.z, mapId) + 0.6, b.z);
    m.rotation.y = b.rot;
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  }

  const teethPositions: [number, number][] = [];
  for (const bx of [-425, 425]) {
    for (let z = -220; z <= 220; z += 9.5) {
      if (Math.abs(z) < 26 || Math.abs(Math.abs(z) - 280) < 26) continue;
      if (isPointInRiver(bx, z, mapId)) continue;
      teethPositions.push([bx + (z % 19 === 0 ? 0 : 4.0), z]);
    }
  }
  const teethInst = new THREE.InstancedMesh(teethGeo, teethMat, teethPositions.length);
  teethInst.castShadow = true;
  teethInst.receiveShadow = true;
  const dummy = new THREE.Object3D();
  teethPositions.forEach(([tx, tz], i) => {
    const ty = groundHeightAt(tx, tz, mapId);
    dummy.position.set(tx, ty + 1.1, tz);
    dummy.rotation.set(0, Math.PI / 4, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    teethInst.setMatrixAt(i, dummy.matrix);
  });
  teethInst.instanceMatrix.needsUpdate = true;
  teethInst.computeBoundingSphere();
  group.add(teethInst);

  // === SWAYING INSTANCED GRASS TUFTS ===
  const grassCount = isSoftwareGl ? 1600 : 6200;
  const bladePos = [
    -1.0, 0, 0, 1.0, 0, 0, 0.8, 2.3, 0.2,
    -1.0, 0, 0, 0.8, 2.3, 0.2, -0.8, 2.3, -0.18,
    0, 0, -1.0, 0, 0, 1.0, -0.2, 2.2, 0.8,
    0, 0, -1.0, -0.2, 2.2, 0.8, 0.18, 2.2, -0.8,
  ];
  const grassTuftGeo = new THREE.BufferGeometry();
  grassTuftGeo.setAttribute('position', new THREE.Float32BufferAttribute(bladePos, 3));
  grassTuftGeo.computeVertexNormals();
  disposables.push(grassTuftGeo);

  const grassColor =
    mapId === 'valley' ? 0x5c8236 : mapId === 'desert' ? 0xaa9256 : mapId === 'winter' ? 0x99aebc : 0x626c4c;
  const grassMat = new THREE.MeshStandardMaterial({
    color: grassColor,
    roughness: 0.9,
    side: THREE.DoubleSide,
  });
  disposables.push(grassMat);

  const grassMesh = new THREE.InstancedMesh(grassTuftGeo, grassMat, grassCount);
  const grassBaseData: { x: number; y: number; z: number; s: number; rot: number; phase: number }[] = [];
  const gColor = new THREE.Color();
  let placed = 0;
  let attempts = 0;
  while (placed < grassCount && attempts < grassCount * 6) {
    attempts++;
    const x = (hash2D(attempts * 1.13, 2.71) - 0.5) * (WORLD_3D_W - 80);
    const z = (hash2D(attempts * 3.37, 8.19) - 0.5) * (WORLD_3D_D - 80);
    if (isInsideAnyBaseArea(x, z, 12)) continue;
    if (Math.abs(z) < 18 || Math.abs(Math.abs(z) - 280) < 16) continue;
    if (isPointInRiver(x, z, mapId)) continue;
    const y = groundHeightAt(x, z, mapId);
    if (y > 38 || y < -0.3) continue;

    const s = 0.85 + hash2D(x, z) * 1.25;
    const rot = hash2D(z, x) * Math.PI * 2;
    grassBaseData.push({ x, y, z, s, rot, phase: (x + z) * 0.045 });

    dummy.position.set(x, y - 0.05, z);
    dummy.rotation.set(0, rot, 0);
    dummy.scale.set(s, s, s);
    dummy.updateMatrix();
    grassMesh.setMatrixAt(placed, dummy.matrix);

    gColor.setHex(grassColor).offsetHSL((hash2D(x * 2, z) - 0.5) * 0.04, 0, (hash2D(z, x * 2) - 0.5) * 0.16);
    grassMesh.setColorAt(placed, gColor);
    placed++;
  }
  grassMesh.count = placed;
  grassMesh.instanceMatrix.needsUpdate = true;
  if (grassMesh.instanceColor) grassMesh.instanceColor.needsUpdate = true;
  grassMesh.computeBoundingSphere();
  if (mapId !== 'urban') group.add(grassMesh);

  // === DENSE 3-TIER PINE FORESTS ON HILLS & FLANKS ===
  const treeCount = mapId === 'desert' ? 110 : mapId === 'urban' ? 85 : isSoftwareGl ? 320 : 680;
  const trunkGeo = new THREE.CylinderGeometry(0.65, 1.05, 7.2, 6);
  const tier1Geo = new THREE.ConeGeometry(5.2, 10.2, 7);
  const tier2Geo = new THREE.ConeGeometry(3.9, 8.6, 7);
  const tier3Geo = new THREE.ConeGeometry(2.6, 7.0, 7);
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4b3626, roughness: 0.96 });
  const leafColor = mapId === 'winter' ? 0x3b584f : mapId === 'desert' ? 0x6f7540 : 0x294822;
  const leafMat = new THREE.MeshStandardMaterial({ color: leafColor, roughness: 0.88 });
  disposables.push(trunkGeo, tier1Geo, tier2Geo, tier3Geo, trunkMat, leafMat);

  const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, treeCount);
  const l1Inst = new THREE.InstancedMesh(tier1Geo, leafMat, treeCount);
  const l2Inst = new THREE.InstancedMesh(tier2Geo, leafMat, treeCount);
  const l3Inst = new THREE.InstancedMesh(tier3Geo, leafMat, treeCount);
  l1Inst.castShadow = !isSoftwareGl;
  l2Inst.castShadow = !isSoftwareGl;
  l1Inst.receiveShadow = true;

  let tPlaced = 0;
  attempts = 0;
  while (tPlaced < treeCount && attempts < treeCount * 10) {
    attempts++;
    const x = (hash2D(attempts * 7.3, 1.9) - 0.5) * (WORLD_3D_W - 80);
    const z = (hash2D(attempts * 4.1, 9.7) - 0.5) * (WORLD_3D_D - 80);
    if (isInsideAnyBaseArea(x, z, 28)) continue;
    if (Math.abs(z) < 26 || Math.abs(Math.abs(z) - 280) < 22) continue;
    if (Math.abs(Math.abs(x) - 515) < 22 && Math.abs(z) < 320) continue;
    if (isPointInRiver(x, z, mapId)) continue;
    const y = groundHeightAt(x, z, mapId);
    if (y > 76 || y < -0.1) continue;
    if (Math.abs(z) < 300 && Math.abs(x) < 420 && hash2D(x * 0.14, z * 0.14) < 0.74) continue;

    const s = 0.88 + hash2D(x, z * 3) * 1.3;
    const rot = hash2D(z * 2, x) * Math.PI * 2;
    dummy.position.set(x, y + 3.4 * s, z);
    dummy.rotation.set(0, rot, 0);
    dummy.scale.set(s, s, s);
    dummy.updateMatrix();
    trunkInst.setMatrixAt(tPlaced, dummy.matrix);
    dummy.position.set(x, y + 8.5 * s, z);
    dummy.updateMatrix();
    l1Inst.setMatrixAt(tPlaced, dummy.matrix);
    dummy.position.set(x, y + 12.8 * s, z);
    dummy.updateMatrix();
    l2Inst.setMatrixAt(tPlaced, dummy.matrix);
    dummy.position.set(x, y + 16.5 * s, z);
    dummy.updateMatrix();
    l3Inst.setMatrixAt(tPlaced, dummy.matrix);

    gColor.setHex(leafColor).offsetHSL((hash2D(x, z) - 0.5) * 0.04, 0, (hash2D(z, x) - 0.5) * 0.15);
    l1Inst.setColorAt(tPlaced, gColor);
    l2Inst.setColorAt(tPlaced, gColor);
    l3Inst.setColorAt(tPlaced, gColor);
    tPlaced++;
  }
  [trunkInst, l1Inst, l2Inst, l3Inst].forEach((inst) => {
    inst.count = tPlaced;
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.computeBoundingSphere();
    group.add(inst);
  });

  // === CRAGGY MOUNTAIN BOULDERS ===
  const rockCount = isSoftwareGl ? 180 : 380;
  const rockGeo = new THREE.DodecahedronGeometry(3.8, 0);
  const rockMat = new THREE.MeshStandardMaterial({
    color: mapId === 'desert' ? 0x9b7a54 : mapId === 'winter' ? 0x7e8a94 : 0x6c6860,
    roughness: 0.95,
    flatShading: true,
  });
  disposables.push(rockGeo, rockMat);
  const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, rockCount);
  rockInst.castShadow = !isSoftwareGl;
  rockInst.receiveShadow = true;

  let rPlaced = 0;
  attempts = 0;
  while (rPlaced < rockCount && attempts < rockCount * 10) {
    attempts++;
    const x = (hash2D(attempts * 2.9, 5.1) - 0.5) * (WORLD_3D_W - 80);
    const z = (hash2D(attempts * 6.7, 3.3) - 0.5) * (WORLD_3D_D - 80);
    if (isInsideAnyBaseArea(x, z, 24)) continue;
    if (Math.abs(z) < 24 || Math.abs(Math.abs(z) - 280) < 20) continue;
    if (isPointInRiver(x, z, mapId)) continue;
    const y = groundHeightAt(x, z, mapId);
    const sx = 0.7 + hash2D(x * 3, z) * 2.4;
    const sy = 0.5 + hash2D(z, x * 2) * 1.6;
    const sz = 0.7 + hash2D(x, z * 4) * 2.1;
    dummy.position.set(x, y + sy * 0.65, z);
    dummy.rotation.set(hash2D(x, z) * 0.5, hash2D(z, x) * Math.PI, hash2D(x, x) * 0.4);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    rockInst.setMatrixAt(rPlaced, dummy.matrix);
    rPlaced++;
  }
  rockInst.count = rPlaced;
  rockInst.instanceMatrix.needsUpdate = true;
  rockInst.computeBoundingSphere();
  group.add(rockInst);

  return {
    group,
    waterMesh,
    grassMesh,
    grassBaseData,
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}
