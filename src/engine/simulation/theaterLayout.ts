import type { MapId, Team } from '../../game/types';
import {
  FormationType,
  type ObjectivePoint,
  type SectorBounds,
} from './types';

/**
 * GRAND 4000m × 2400m MILITARY THEATER (2.9× larger area than legacy 2400×1360m map).
 *
 * STRICT REAR-TO-FRONT DOCTRINE (Fixes reversed legacy layout):
 *   Rear HQ Base          (|x| = 1650m)  — Deeply fortified in the back, NEVER in front!
 *   Airbase / Logistics   (|x| = 1480m)  — Flanked north (air) and south (supply) behind lines
 *   Fire Support Line     (|x| = 1260m)  — MLRS Artillery & SAM Air Defense batteries
 *   Defense Line 2        (|x| =  980m)  — Armored Reserve & Bunkers protecting highways
 *   Defense Line 1        (|x| =  640m)  — Main Battle Line IN FRONT shielding the base!
 *   Contested Operations  (|x| <= 420m)  — 3 Strategic Axes + River/Bridges + Objectives A/B/C
 */
export const THEATER_W = 4000;
export const THEATER_D = 2400;
export const THEATER_HALF_W = THEATER_W * 0.5;
export const THEATER_HALF_D = THEATER_D * 0.5;

export const HIGHWAY_Z = [-620, 0, 620] as const;
export const FLANK_NORTH_Z = -620;
export const CENTER_AXIS_Z = 0;
export const FLANK_SOUTH_Z = 620;

export const HQ_X = 1650;
export const AIRBASE_X = 1470;
export const AIRBASE_Z = -690;
export const LOGISTICS_X = 1470;
export const LOGISTICS_Z = 690;
export const ARTILLERY_LINE_X = 1260;
export const DEFENSE_LINE_2_X = 980;
export const DEFENSE_LINE_1_X = 640;

export const RIVER_HALF_WIDTH = 54;
export const BRIDGE_HALF_WIDTH_MAIN = 36;
export const BRIDGE_HALF_WIDTH_SIDE = 28;
export const BRIDGE_DECK_Y = 3.2;

export function theaterHasRiver(mapId: MapId): boolean {
  return mapId === 'valley' || mapId === 'winter';
}

export function theaterRiverCenterX(z: number, mapId: MapId): number {
  if (mapId === 'winter') {
    return Math.sin(z * 0.0031) * 95;
  }
  return Math.sin(z * 0.0028 + 0.45) * 115;
}

export function isOnTheaterBridge(x: number, z: number, mapId: MapId): boolean {
  if (!theaterHasRiver(mapId)) return false;
  const rx = theaterRiverCenterX(z, mapId);
  if (Math.abs(x - rx) > RIVER_HALF_WIDTH + 22) return false;
  for (const hz of HIGHWAY_Z) {
    const hw = hz === 0 ? BRIDGE_HALF_WIDTH_MAIN : BRIDGE_HALF_WIDTH_SIDE;
    if (Math.abs(z - hz) <= hw) return true;
  }
  return false;
}

export function isInTheaterRiver(x: number, z: number, mapId: MapId): boolean {
  if (!theaterHasRiver(mapId)) return false;
  if (isOnTheaterBridge(x, z, mapId)) return false;
  return Math.abs(x - theaterRiverCenterX(z, mapId)) < RIVER_HALF_WIDTH - 4;
}

function hash2(x: number, z: number): number {
  const n = Math.sin(x * 127.1 + z * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function noise2(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm(x: number, z: number): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < 4; i++) {
    sum += amp * noise2(x * freq, z * freq);
    freq *= 2.03;
    amp *= 0.5;
  }
  return sum;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

function flattenBoxMask(
  x: number,
  z: number,
  cx: number,
  cz: number,
  hw: number,
  hd: number,
  feather = 75
): number {
  const dx = Math.max(0, Math.abs(x - cx) - hw);
  const dz = Math.max(0, Math.abs(z - cz) - hd);
  return 1 - smoothstep(10, feather, Math.hypot(dx, dz));
}

/**
 * Pure deterministic terrain heightfield for the 4000m × 2400m theater.
 * Safe for both simulation (zero Three.js) and renderer vertex displacement.
 */
export function sampleTerrainHeight(x: number, z: number, mapId: MapId): number {
  const ampScale = mapId === 'desert' ? 42 : mapId === 'urban' ? 6.5 : 36;
  let h = (fbm(x * 0.0022 + 3.1, z * 0.0022 + 7.4) - 0.45) * ampScale;

  // Natural mountain perimeter ridges along northern/southern/far-rear horizons
  const zEdge = Math.abs(z) / THEATER_HALF_D;
  const xEdge = Math.abs(x) / THEATER_HALF_W;
  const ridgeNoise = fbm(x * 0.0055 + 1.8, z * 0.0055 + 9.2);
  h += smoothstep(0.76, 1.0, zEdge) * (135 + ridgeNoise * 165);
  h += smoothstep(0.89, 1.0, xEdge) * (120 + ridgeNoise * 140);

  // Flatten 3 major East-West highway axes
  let roadMask = 0;
  for (const hz of HIGHWAY_Z) {
    roadMask = Math.max(roadMask, 1 - smoothstep(26, 70, Math.abs(z - hz)));
  }
  h *= 1 - roadMask * 0.94;

  // Flatten all engineered military plateaus (Rear HQ, Airbase, Logistics, Fire Line, Defense Lines)
  let flat = 0;
  for (const dir of [-1, 1]) {
    // Rear Command HQ
    flat = Math.max(flat, flattenBoxMask(x, z, dir * HQ_X, 0, 130, 260, 80));
    // Airbase & helipads
    flat = Math.max(flat, flattenBoxMask(x, z, dir * AIRBASE_X, AIRBASE_Z, 210, 145, 70));
    // Logistics & Supply hub
    flat = Math.max(flat, flattenBoxMask(x, z, dir * LOGISTICS_X, LOGISTICS_Z, 175, 135, 65));
    // Artillery & Air Defense Line
    flat = Math.max(flat, flattenBoxMask(x, z, dir * ARTILLERY_LINE_X, 0, 85, 580, 65));
    // Second & First Defense Lines (frontline staging plains IN FRONT of HQ)
    flat = Math.max(flat, flattenBoxMask(x, z, dir * DEFENSE_LINE_2_X, 0, 100, 740, 65));
    flat = Math.max(flat, flattenBoxMask(x, z, dir * DEFENSE_LINE_1_X, 0, 120, 800, 75));
  }
  h *= 1 - flat;

  // Mildly grade central contested valley so formations read crisply
  const centerFlat =
    (1 - smoothstep(760, 960, Math.abs(z))) * (1 - smoothstep(420, 560, Math.abs(x)));
  h *= 1 - centerFlat * 0.55;

  // Carve winding river channel
  if (theaterHasRiver(mapId)) {
    const rx = theaterRiverCenterX(z, mapId);
    const d = Math.abs(x - rx);
    const carve = 1 - smoothstep(RIVER_HALF_WIDTH - 6, RIVER_HALF_WIDTH + 34, d);
    h = h * (1 - carve) + -9.5 * carve;
  }

  return h;
}

export function buildStrategicSectors(): SectorBounds[] {
  const sectors: SectorBounds[] = [];
  for (const [team, dir, col] of [
    ['red', -1, 0xdc2626],
    ['blue', 1, 0x2563eb],
  ] as const) {
    sectors.push(
      {
        id: 'rear_hq',
        labelAr: team === 'red' ? 'القيادة الخلفية (أحمر)' : 'القيادة الخلفية (أزرق)',
        team,
        cx: dir * HQ_X,
        cz: 0,
        halfW: 115,
        halfD: 210,
        colorHex: col,
      },
      {
        id: 'airbase',
        labelAr: team === 'red' ? 'القاعدة الجوية (أحمر)' : 'القاعدة الجوية (أزرق)',
        team,
        cx: dir * AIRBASE_X,
        cz: AIRBASE_Z,
        halfW: 185,
        halfD: 115,
        colorHex: col,
      },
      {
        id: 'logistics',
        labelAr: team === 'red' ? 'اللوجستيات والإمداد (أحمر)' : 'اللوجستيات والإمداد (أزرق)',
        team,
        cx: dir * LOGISTICS_X,
        cz: LOGISTICS_Z,
        halfW: 145,
        halfD: 110,
        colorHex: col,
      },
      {
        id: 'artillery_line',
        labelAr: 'خط المدفعية والدفاع الجوي',
        team,
        cx: dir * ARTILLERY_LINE_X,
        cz: 0,
        halfW: 65,
        halfD: 540,
        colorHex: col,
      },
      {
        id: 'defense_line_2',
        labelAr: 'خط الدفاع الثاني (الاحتياط المدرع)',
        team,
        cx: dir * DEFENSE_LINE_2_X,
        cz: 0,
        halfW: 72,
        halfD: 700,
        colorHex: col,
      },
      {
        id: 'defense_line_1',
        labelAr: 'خط الدفاع الأول (الجبهة الأمامية)',
        team,
        cx: dir * DEFENSE_LINE_1_X,
        cz: 0,
        halfW: 85,
        halfD: 760,
        colorHex: col,
      }
    );
  }
  sectors.push({
    id: 'contested_front',
    labelAr: 'منطقة العمليات المتنازع عليها',
    team: 'neutral',
    cx: 0,
    cz: 0,
    halfW: 410,
    halfD: 820,
    colorHex: 0xf59e0b,
  });
  return sectors;
}

export function createInitialObjectives(): ObjectivePoint[] {
  return [
    {
      id: 'ALPHA',
      labelAr: 'الهدف أ (الجناح الشمالي)',
      x: 0,
      z: FLANK_NORTH_Z,
      radius: 135,
      owner: 'neutral',
      progress: 0,
    },
    {
      id: 'BRAVO',
      labelAr: 'الهدف ب (المحور المركزي)',
      x: 0,
      z: CENTER_AXIS_Z,
      radius: 155,
      owner: 'neutral',
      progress: 0,
    },
    {
      id: 'CHARLIE',
      labelAr: 'الهدف ج (الجناح الجنوبي)',
      x: 0,
      z: FLANK_SOUTH_Z,
      radius: 135,
      owner: 'neutral',
      progress: 0,
    },
  ];
}

export function getRearHqPos(team: Team): { x: number; z: number } {
  return { x: team === 'red' ? -HQ_X : HQ_X, z: 0 };
}

export function getDefenseLineX(team: Team, line: 1 | 2 | 'artillery'): number {
  const dir = team === 'red' ? -1 : 1;
  if (line === 'artillery') return dir * ARTILLERY_LINE_X;
  return dir * (line === 1 ? DEFENSE_LINE_1_X : DEFENSE_LINE_2_X);
}

/**
 * Deterministic formation offset generator for squads moving in military formations.
 * Facing is +X for red, -X for blue.
 */
export function computeFormationOffset(
  slotIdx: number,
  squadSize: number,
  spacing: number,
  formation: FormationType,
  forwardDir: 1 | -1
): { dx: number; dz: number } {
  if (squadSize <= 1) return { dx: 0, dz: 0 };

  if (formation === FormationType.COLUMN) {
    const col = slotIdx % 2;
    const row = Math.floor(slotIdx / 2);
    return {
      dx: -forwardDir * row * spacing,
      dz: (col - 0.5) * spacing * 1.15,
    };
  }

  if (formation === FormationType.WEDGE) {
    const row = Math.floor((Math.sqrt(1 + 8 * slotIdx) - 1) * 0.5);
    const rowStart = (row * (row + 1)) * 0.5;
    const col = slotIdx - rowStart;
    return {
      dx: -forwardDir * row * spacing * 0.95,
      dz: (col - row * 0.5) * spacing * 1.2,
    };
  }

  if (formation === FormationType.ECHELON) {
    const center = (squadSize - 1) * 0.5;
    const offset = slotIdx - center;
    return {
      dx: -forwardDir * Math.abs(offset) * spacing * 0.55,
      dz: offset * spacing,
    };
  }

  // Default LINE formation — wide tactical front shielding the base
  const maxPerRow = Math.min(12, Math.max(4, Math.ceil(Math.sqrt(squadSize * 2.2))));
  const row = Math.floor(slotIdx / maxPerRow);
  const col = slotIdx % maxPerRow;
  const colsInRow = Math.min(maxPerRow, squadSize - row * maxPerRow);
  return {
    dx: -forwardDir * row * spacing * 1.05,
    dz: (col - (colsInRow - 1) * 0.5) * spacing,
  };
}

export type TheaterBuildingSlot =
  | 'hq_command'
  | 'barracks'
  | 'bunker'
  | 'watchtower'
  | 'depot'
  | 'env_rock';

export interface TheaterAnchor {
  slot: TheaterBuildingSlot;
  team: 'red' | 'blue' | 'neutral';
  x: number;
  z: number;
  yaw: number;
  scaleMeters: number;
  footprintW: number;
  footprintD: number;
}

export interface RoadSegment {
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  width: number;
}

/**
 * Branching military supply & tactical road network linking:
 * Rear HQ <-> Airbase <-> Logistics Hub <-> Artillery/SAM line <-> Defense Lines 1 & 2.
 */
export function buildBranchingRoads(): RoadSegment[] {
  const roads: RoadSegment[] = [];
  for (const dir of [-1, 1]) {
    // Rear Base lateral supply ring (Airbase <-> HQ <-> Logistics)
    roads.push(
      { x1: dir * HQ_X, z1: 0, x2: dir * AIRBASE_X, z2: AIRBASE_Z + 80, width: 22 },
      { x1: dir * HQ_X, z1: 0, x2: dir * LOGISTICS_X, z2: LOGISTICS_Z - 60, width: 22 },
      // Lateral perimeter connecting north & south rear hubs
      { x1: dir * AIRBASE_X, z1: AIRBASE_Z + 80, x2: dir * ARTILLERY_LINE_X, z2: -620, width: 18 },
      { x1: dir * LOGISTICS_X, z1: LOGISTICS_Z - 60, x2: dir * ARTILLERY_LINE_X, z2: 620, width: 18 },
      // North-South tactical lateral road along Artillery Line & Defense Line 2
      { x1: dir * ARTILLERY_LINE_X, z1: -620, x2: dir * ARTILLERY_LINE_X, z2: 620, width: 18 },
      { x1: dir * DEFENSE_LINE_2_X, z1: -700, x2: dir * DEFENSE_LINE_2_X, z2: 700, width: 16 },
      // Forward staging connector along Defense Line 1
      { x1: dir * DEFENSE_LINE_1_X, z1: -740, x2: dir * DEFENSE_LINE_1_X, z2: 740, width: 14 }
    );
  }
  return roads;
}

/**
 * Deterministic organized military base & fortification anchor placements
 * strictly respecting Rear-to-Front doctrine (HQ in back, bunkers shielding front).
 * Also scatters natural rock/boulder anchors on mountain flanks for Poly Haven CC0 GLBs.
 */
export function buildTheaterAnchors(mapId: MapId): TheaterAnchor[] {
  const anchors: TheaterAnchor[] = [];

  for (const [team, dir] of [
    ['red', -1],
    ['blue', 1],
  ] as const) {
    const faceFront = dir === -1 ? 0 : Math.PI;

    // 1. Rear HQ Command Building (deeply protected at |x| = 1650)
    anchors.push({
      slot: 'hq_command',
      team,
      x: dir * HQ_X,
      z: 0,
      yaw: faceFront,
      scaleMeters: 78,
      footprintW: 72,
      footprintD: 56,
    });

    // 2. Troop Barracks behind Defense Line 2
    for (const bz of [-165, 165]) {
      anchors.push({
        slot: 'barracks',
        team,
        x: dir * (HQ_X - 110),
        z: bz,
        yaw: faceFront,
        scaleMeters: 46,
        footprintW: 44,
        footprintD: 26,
      });
    }

    // 3. Logistics & Supply Depots (fuel/ammo/warehouses at south logistics hub + airbase hangar)
    for (const [dx, dz, sc] of [
      [LOGISTICS_X - 45, LOGISTICS_Z - 35, 42],
      [LOGISTICS_X + 45, LOGISTICS_Z - 35, 38],
      [LOGISTICS_X, LOGISTICS_Z + 45, 40],
      [AIRBASE_X + 20, AIRBASE_Z - 58, 48],
    ] as const) {
      anchors.push({
        slot: 'depot',
        team,
        x: dir * dx,
        z: dz,
        yaw: faceFront,
        scaleMeters: sc,
        footprintW: sc * 0.9,
        footprintD: sc * 0.65,
      });
    }

    // 4. Concrete Fortified Bunkers facing enemy along Defense Lines 1 & 2
    for (const bz of [-620, -310, 0, 310, 620]) {
      anchors.push({
        slot: 'bunker',
        team,
        x: dir * (DEFENSE_LINE_1_X + 45),
        z: bz + (bz === 0 ? 55 : 42),
        yaw: faceFront,
        scaleMeters: 28,
        footprintW: 26,
        footprintD: 20,
      });
    }
    for (const bz of [-460, 460]) {
      anchors.push({
        slot: 'bunker',
        team,
        x: dir * (DEFENSE_LINE_2_X + 35),
        z: bz,
        yaw: faceFront,
        scaleMeters: 30,
        footprintW: 28,
        footprintD: 22,
      });
    }

    // 5. Perimeter Watchtowers guarding HQ, Airbase, Logistics & Bridges
    for (const [tx, tz] of [
      [HQ_X + 85, -185],
      [HQ_X + 85, 185],
      [AIRBASE_X - 150, AIRBASE_Z + 80],
      [LOGISTICS_X - 125, LOGISTICS_Z - 75],
      [DEFENSE_LINE_1_X + 20, -760],
      [DEFENSE_LINE_1_X + 20, 760],
    ] as const) {
      anchors.push({
        slot: 'watchtower',
        team,
        x: dir * tx,
        z: tz,
        yaw: faceFront,
        scaleMeters: 18,
        footprintW: 12,
        footprintD: 12,
      });
    }
  }

  // 6. Natural Rock/Boulder Formations on mountain ridges & outer valley flanks (zero blocking of roads/HQs)
  const rockCount = mapId === 'urban' ? 18 : 64;
  for (let i = 0; i < rockCount; i++) {
    const s1 = hash2(i * 1.7 + 3.1, 11.4);
    const s2 = hash2(i * 2.3 + 7.9, 5.2);
    const side = i % 2 === 0 ? -1 : 1;
    const rx = (s1 - 0.5) * (THEATER_W * 0.88);
    const rz = side * (860 + s2 * 290);
    // Keep away from river bed
    if (theaterHasRiver(mapId) && Math.abs(rx - theaterRiverCenterX(rz, mapId)) < RIVER_HALF_WIDTH + 60) {
      continue;
    }
    const scaleMeters = 22 + hash2(i, 99.1) * 44;
    anchors.push({
      slot: 'env_rock',
      team: 'neutral',
      x: rx,
      z: rz,
      yaw: hash2(i, 42.3) * Math.PI * 2,
      scaleMeters,
      footprintW: scaleMeters * 0.8,
      footprintD: scaleMeters * 0.8,
    });
  }

  return anchors;
}
