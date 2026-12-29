import type { MapId, Team, UnitType } from '../../game/types';
import {
  FormationType,
  type ObjectivePoint,
  type SectorBounds,
} from './types';

/**
 * GRAND 5600m × 3200m MILITARY THEATER (+87% area over legacy 4000×2400m).
 *
 * STRICT REAR-TO-FRONT DOCTRINE:
 *   Rear HQ Base          (|x| = 2350m) — Deeply fortified command core, NEVER in front!
 *   Airbase / Logistics   (|x| = 2100m) — North runway/helipads (air) & South supply depots
 *   Fire Support Line     (|x| = 1750m) — STATIONARY MLRS Artillery & SAM Air Defense batteries
 *   Defense Line 2        (|x| = 1320m) — Armored Reserve & Rear Bunkers protecting highways
 *   Defense Line 1        (|x| =  820m) — Main Battle Line & Front Bunkers shielding the base
 *   Forward Ops Base FOB  (|x| =  580m) — Unlocks closer spawns when holding Objectives A/B/C!
 *   Contested Operations  (|x| <= 520m) — 3 Strategic Axes + River/Bridges + Objectives A/B/C
 */
export const THEATER_W = 5600;
export const THEATER_D = 3200;
export const THEATER_HALF_W = THEATER_W * 0.5;
export const THEATER_HALF_D = THEATER_D * 0.5;

export const HIGHWAY_Z = [-820, 0, 820] as const;
export const FLANK_NORTH_Z = -820;
export const CENTER_AXIS_Z = 0;
export const FLANK_SOUTH_Z = 820;

export const HQ_X = 2350;
export const AIRBASE_X = 2100;
export const AIRBASE_Z = -920;
export const LOGISTICS_X = 2100;
export const LOGISTICS_Z = 920;
export const ARTILLERY_LINE_X = 1750;
export const DEFENSE_LINE_2_X = 1320;
export const DEFENSE_LINE_1_X = 820;
export const FOB_X = 580;

export const RIVER_HALF_WIDTH = 66;
export const BRIDGE_HALF_WIDTH_MAIN = 46;
export const BRIDGE_HALF_WIDTH_SIDE = 36;
export const BRIDGE_DECK_Y = 3.4;

export function theaterHasRiver(mapId: MapId): boolean {
  return mapId === 'valley' || mapId === 'winter';
}

export function theaterRiverCenterX(z: number, mapId: MapId): number {
  if (mapId === 'winter') {
    return Math.sin(z * 0.0024) * 125;
  }
  return Math.sin(z * 0.0022 + 0.45) * 145;
}

export function isOnTheaterBridge(x: number, z: number, mapId: MapId): boolean {
  if (!theaterHasRiver(mapId)) return false;
  const rx = theaterRiverCenterX(z, mapId);
  if (Math.abs(x - rx) > RIVER_HALF_WIDTH + 26) return false;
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
  feather = 90
): number {
  const dx = Math.max(0, Math.abs(x - cx) - hw);
  const dz = Math.max(0, Math.abs(z - cz) - hd);
  return 1 - smoothstep(12, feather, Math.hypot(dx, dz));
}

/**
 * Pure deterministic terrain heightfield for the 5600m × 3200m theater.
 */
export function sampleTerrainHeight(x: number, z: number, mapId: MapId): number {
  const ampScale = mapId === 'desert' ? 48 : mapId === 'urban' ? 7.5 : 42;
  let h = (fbm(x * 0.0016 + 3.1, z * 0.0016 + 7.4) - 0.45) * ampScale;

  // Natural mountain perimeter ridges along northern/southern/far-rear horizons
  const zEdge = Math.abs(z) / THEATER_HALF_D;
  const xEdge = Math.abs(x) / THEATER_HALF_W;
  const ridgeNoise = fbm(x * 0.0042 + 1.8, z * 0.0042 + 9.2);
  h += smoothstep(0.76, 1.0, zEdge) * (165 + ridgeNoise * 195);
  h += smoothstep(0.89, 1.0, xEdge) * (145 + ridgeNoise * 160);

  // Flatten 3 major East-West highway axes
  let roadMask = 0;
  for (const hz of HIGHWAY_Z) {
    roadMask = Math.max(roadMask, 1 - smoothstep(32, 85, Math.abs(z - hz)));
  }
  h *= 1 - roadMask * 0.94;

  // Flatten all engineered military plateaus (HQ, Airbase, Logistics, Artillery/SAM, Defense Lines, FOB)
  let flat = 0;
  for (const dir of [-1, 1]) {
    flat = Math.max(flat, flattenBoxMask(x, z, dir * HQ_X, 0, 175, 340, 95));
    flat = Math.max(flat, flattenBoxMask(x, z, dir * AIRBASE_X, AIRBASE_Z, 280, 190, 90));
    flat = Math.max(flat, flattenBoxMask(x, z, dir * LOGISTICS_X, LOGISTICS_Z, 220, 170, 80));
    flat = Math.max(flat, flattenBoxMask(x, z, dir * ARTILLERY_LINE_X, 0, 125, 860, 85));
    flat = Math.max(flat, flattenBoxMask(x, z, dir * DEFENSE_LINE_2_X, 0, 130, 960, 85));
    flat = Math.max(flat, flattenBoxMask(x, z, dir * DEFENSE_LINE_1_X, 0, 145, 1020, 90));
  }
  h *= 1 - flat;

  // Grade central contested valley so formations & heroic units read crisply
  const centerFlat =
    (1 - smoothstep(980, 1260, Math.abs(z))) * (1 - smoothstep(540, 740, Math.abs(x)));
  h *= 1 - centerFlat * 0.58;

  // Carve winding river channel
  if (theaterHasRiver(mapId)) {
    const rx = theaterRiverCenterX(z, mapId);
    const d = Math.abs(x - rx);
    const carve = 1 - smoothstep(RIVER_HALF_WIDTH - 8, RIVER_HALF_WIDTH + 42, d);
    h = h * (1 - carve) + -10.5 * carve;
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
        halfW: 155,
        halfD: 290,
        colorHex: col,
      },
      {
        id: 'airbase',
        labelAr: team === 'red' ? 'القاعدة الجوية (أحمر)' : 'القاعدة الجوية (أزرق)',
        team,
        cx: dir * AIRBASE_X,
        cz: AIRBASE_Z,
        halfW: 255,
        halfD: 150,
        colorHex: col,
      },
      {
        id: 'logistics',
        labelAr: team === 'red' ? 'اللوجستيات والإمداد (أحمر)' : 'اللوجستيات والإمداد (أزرق)',
        team,
        cx: dir * LOGISTICS_X,
        cz: LOGISTICS_Z,
        halfW: 195,
        halfD: 140,
        colorHex: col,
      },
      {
        id: 'artillery_line',
        labelAr: 'خط المدفعية والدفاع الجوي الثابت',
        team,
        cx: dir * ARTILLERY_LINE_X,
        cz: 0,
        halfW: 95,
        halfD: 790,
        colorHex: col,
      },
      {
        id: 'defense_line_2',
        labelAr: 'خط الدفاع الثاني (الاحتياط المدرع)',
        team,
        cx: dir * DEFENSE_LINE_2_X,
        cz: 0,
        halfW: 95,
        halfD: 920,
        colorHex: col,
      },
      {
        id: 'defense_line_1',
        labelAr: 'خط الدفاع الأول (الجبهة الأمامية)',
        team,
        cx: dir * DEFENSE_LINE_1_X,
        cz: 0,
        halfW: 110,
        halfD: 980,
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
    halfW: 520,
    halfD: 1080,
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
      radius: 175,
      owner: 'neutral',
      progress: 0,
    },
    {
      id: 'BRAVO',
      labelAr: 'الهدف ب (المحور المركزي)',
      x: 0,
      z: CENTER_AXIS_Z,
      radius: 205,
      owner: 'neutral',
      progress: 0,
    },
    {
      id: 'CHARLIE',
      labelAr: 'الهدف ج (الجناح الجنوبي)',
      x: 0,
      z: FLANK_SOUTH_Z,
      radius: 175,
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
 * Organized stationary SAM battery firing pits protecting the rear base dome:
 * 1) Rear HQ, 2) Airbase runway, 3) Logistics hub, 4) Protected fire-support line.
 */
export function getSamBatterySlots(team: Team): { x: number; z: number }[] {
  const dir = team === 'red' ? -1 : 1;
  const raw: [number, number][] = [
    [HQ_X - 210, -240],
    [HQ_X - 210, 240],
    [AIRBASE_X - 260, AIRBASE_Z + 175],
    [LOGISTICS_X - 240, LOGISTICS_Z - 170],
    [ARTILLERY_LINE_X + 90, -520],
    [ARTILLERY_LINE_X + 90, 0],
    [ARTILLERY_LINE_X + 90, 520],
    [ARTILLERY_LINE_X + 180, -300],
    [ARTILLERY_LINE_X + 180, 300],
    [ARTILLERY_LINE_X + 180, -760],
    [ARTILLERY_LINE_X + 180, 760],
    [HQ_X - 110, 0],
  ];
  return raw.map(([x, z]) => ({ x: dir * x, z }));
}

/**
 * Organized stationary MLRS / Artillery battery emplacements along the protected rear fire-support line.
 */
export function getArtilleryBatterySlots(team: Team): { x: number; z: number }[] {
  const dir = team === 'red' ? -1 : 1;
  const zs = [-560, -390, -220, -65, 65, 220, 390, 560, -690, 690, -145, 145];
  return zs.map((z, idx) => ({
    x: dir * (ARTILLERY_LINE_X + (idx >= 8 ? 55 : 0)),
    z,
  }));
}

/**
 * Airbase launch coordinates: jets start rolled back at the head of the runway,
 * helicopters rest grounded on the adjacent helipads.
 */
export function getAirbaseLaunchPos(team: Team, kind: 'jet' | 'heli'): { x: number; z: number } {
  const dir = team === 'red' ? -1 : 1;
  if (kind === 'jet') {
    return { x: dir * (AIRBASE_X + 200), z: AIRBASE_Z + 22 };
  }
  return { x: dir * (AIRBASE_X - 150), z: AIRBASE_Z + 96 };
}

/**
 * Authentic Base Staging Yards — ground squads assemble neatly right in front of
 * their OWN HQ, barracks & logistics depots facing the enemy, then march in
 * organized columns down the 3 highways toward Objectives A / B / C!
 * Supports up to 48 non-overlapping parade bays per lane (6 rows x 8 lateral slots).
 */
export function getGroundSpawnAnchor(
  team: Team,
  unit: UnitType,
  laneIdx: number,
  ownsLaneObjective: boolean,
  baySlot = 0
): { x: number; z: number } {
  const dir = team === 'red' ? -1 : 1;
  const axisZ = HIGHWAY_Z[Math.max(0, Math.min(2, laneIdx))];
  const rowIdx = Math.floor(baySlot / 3) % 6;
  const latIdx = baySlot % 3;
  const rowStep = rowIdx * 92;
  const latStep = (latIdx - 1) * 110;

  if (unit === 'infantry' || unit === 'rpg') {
    // Barracks assembly yard beside base (slightly forward when holding lane objective)
    const baseX = ownsLaneObjective ? 1540 : 1910;
    const roleBack = unit === 'rpg' ? 92 : 0;
    const zOffset = unit === 'rpg' ? (laneIdx === 1 ? 82 : 0) : 0;
    return {
      x: dir * (baseX + roleBack + rowStep * 0.65),
      z: axisZ + zOffset + latStep * 0.55,
    };
  }
  // Tanks & APCs line up neatly in armored depot parade yards right beside HQ/highways
  const armorBaseX = ownsLaneObjective ? 1460 : 1785;
  const tankBack = unit === 'tank' ? 88 : 0;
  return {
    x: dir * (armorBaseX + tankBack + rowStep * 0.72),
    z: axisZ + (unit === 'apc' ? (laneIdx === 0 ? 78 : -78) : 0) + latStep * 0.72,
  };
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

  // Default LINE formation — razor-sharp crisp staggered parade-ground ranks
  const maxPerRow = squadSize <= 5 ? squadSize : squadSize <= 10 ? 5 : Math.min(8, Math.ceil(Math.sqrt(squadSize * 2.4)));
  const row = Math.floor(slotIdx / maxPerRow);
  const col = slotIdx % maxPerRow;
  const colsInRow = Math.min(maxPerRow, squadSize - row * maxPerRow);
  const staggerZ = row % 2 === 1 ? spacing * 0.28 : 0;
  return {
    dx: -forwardDir * row * spacing * 1.18,
    dz: (col - (colsInRow - 1) * 0.5) * spacing * 1.12 + staggerZ,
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
 * Branching military supply & tactical road network linking all 5600×3200m sectors.
 */
export function buildBranchingRoads(): RoadSegment[] {
  const roads: RoadSegment[] = [];
  for (const dir of [-1, 1]) {
    roads.push(
      { x1: dir * HQ_X, z1: 0, x2: dir * AIRBASE_X, z2: AIRBASE_Z + 110, width: 28 },
      { x1: dir * HQ_X, z1: 0, x2: dir * LOGISTICS_X, z2: LOGISTICS_Z - 85, width: 28 },
      { x1: dir * AIRBASE_X, z1: AIRBASE_Z + 110, x2: dir * ARTILLERY_LINE_X, z2: -820, width: 22 },
      { x1: dir * LOGISTICS_X, z1: LOGISTICS_Z - 85, x2: dir * ARTILLERY_LINE_X, z2: 820, width: 22 },
      { x1: dir * ARTILLERY_LINE_X, z1: -820, x2: dir * ARTILLERY_LINE_X, z2: 820, width: 22 },
      { x1: dir * DEFENSE_LINE_2_X, z1: -900, x2: dir * DEFENSE_LINE_2_X, z2: 900, width: 20 },
      { x1: dir * DEFENSE_LINE_1_X, z1: -940, x2: dir * DEFENSE_LINE_1_X, z2: 940, width: 18 }
    );
  }
  return roads;
}

/**
 * Deterministic organized military base & fortification anchors for the 5600×3200m theater.
 */
export function buildTheaterAnchors(mapId: MapId): TheaterAnchor[] {
  const anchors: TheaterAnchor[] = [];

  for (const [team, dir] of [
    ['red', -1],
    ['blue', 1],
  ] as const) {
    const faceFront = dir === -1 ? 0 : Math.PI;

    // 1. Rear HQ Command Building (deeply protected at |x| = 2350)
    anchors.push({
      slot: 'hq_command',
      team,
      x: dir * HQ_X,
      z: 0,
      yaw: faceFront,
      scaleMeters: 108,
      footprintW: 96,
      footprintD: 76,
    });

    // 2. Troop Barracks behind Artillery/Reserve lines
    for (const bz of [-225, 225]) {
      anchors.push({
        slot: 'barracks',
        team,
        x: dir * (HQ_X - 155),
        z: bz,
        yaw: faceFront,
        scaleMeters: 62,
        footprintW: 58,
        footprintD: 34,
      });
    }

    // 3. Logistics & Supply Depots (south hub + airbase hangar)
    for (const [dx, dz, sc] of [
      [LOGISTICS_X - 65, LOGISTICS_Z - 50, 56],
      [LOGISTICS_X + 65, LOGISTICS_Z - 50, 52],
      [LOGISTICS_X, LOGISTICS_Z + 62, 54],
      [AIRBASE_X + 35, AIRBASE_Z - 80, 64],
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

    // 4. Concrete Fortified Bunkers facing enemy along Defense Lines 1 & 2 (off highway centerline!)
    for (const bz of [-820, -410, 0, 410, 820]) {
      anchors.push({
        slot: 'bunker',
        team,
        x: dir * (DEFENSE_LINE_1_X + 35),
        z: bz + (bz === 0 ? 78 : 68),
        yaw: faceFront,
        scaleMeters: 38,
        footprintW: 34,
        footprintD: 26,
      });
    }
    for (const bz of [-560, 560]) {
      anchors.push({
        slot: 'bunker',
        team,
        x: dir * (DEFENSE_LINE_2_X + 35),
        z: bz,
        yaw: faceFront,
        scaleMeters: 42,
        footprintW: 36,
        footprintD: 28,
      });
    }

    // 5. Perimeter Watchtowers guarding HQ, Airbase, Logistics & Flanks
    for (const [tx, tz] of [
      [HQ_X + 110, -255],
      [HQ_X + 110, 255],
      [AIRBASE_X - 205, AIRBASE_Z + 110],
      [LOGISTICS_X - 175, LOGISTICS_Z - 105],
      [DEFENSE_LINE_1_X + 25, -985],
      [DEFENSE_LINE_1_X + 25, 985],
    ] as const) {
      anchors.push({
        slot: 'watchtower',
        team,
        x: dir * tx,
        z: tz,
        yaw: faceFront,
        scaleMeters: 26,
        footprintW: 16,
        footprintD: 16,
      });
    }
  }

  // 6. Natural Rock/Boulder Formations on mountain ridges & outer valley flanks
  const rockCount = mapId === 'urban' ? 20 : 68;
  for (let i = 0; i < rockCount; i++) {
    const s1 = hash2(i * 1.7 + 3.1, 11.4);
    const s2 = hash2(i * 2.3 + 7.9, 5.2);
    const side = i % 2 === 0 ? -1 : 1;
    const rx = (s1 - 0.5) * (THEATER_W * 0.88);
    const rz = side * (1140 + s2 * 390);
    if (theaterHasRiver(mapId) && Math.abs(rx - theaterRiverCenterX(rz, mapId)) < RIVER_HALF_WIDTH + 85) {
      continue;
    }
    const scaleMeters = 32 + hash2(i, 99.1) * 58;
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
