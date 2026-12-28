import type { MapId, Team, UnitType } from '../../game/types';

export const MAX_SIM_ENTITIES = 16384;
export const MAX_PROJECTILES = 4096;

export const TEAM_RED = 0;
export const TEAM_BLUE = 1;

export const UNIT_TYPE_INDEX: Record<UnitType, number> = {
  infantry: 0,
  rpg: 1,
  apc: 2,
  tank: 3,
  sam: 4,
  artillery: 5,
  heli: 6,
  jet: 7,
};

export const INDEX_TO_UNIT_TYPE: readonly UnitType[] = [
  'infantry',
  'rpg',
  'apc',
  'tank',
  'sam',
  'artillery',
  'heli',
  'jet',
] as const;

export const UNIT_TYPE_COUNT = 8;

export enum OrderState {
  HOLD = 0,
  ADVANCE = 1,
  DEFEND = 2,
  ATTACK = 3,
  FLANK_NORTH = 4,
  FLANK_SOUTH = 5,
  RETREAT = 6,
  ENGAGE = 7,
  DESTROYED = 8,
}

export enum FormationType {
  LINE = 0,
  COLUMN = 1,
  WEDGE = 2,
  ECHELON = 3,
}

export type BattleDoctrine =
  | 'balanced'
  | 'blitz_flank'
  | 'defense_in_depth'
  | 'all_out_assault';

export const DOCTRINE_LABELS_AR: Record<BattleDoctrine, string> = {
  balanced: 'متوازن',
  blitz_flank: 'التفاف سريع',
  defense_in_depth: 'دفاع بالعمق',
  all_out_assault: 'هجوم شامل',
};

export type StrategicSectorId =
  | 'rear_hq'
  | 'airbase'
  | 'logistics'
  | 'artillery_line'
  | 'defense_line_2'
  | 'defense_line_1'
  | 'contested_front';

export interface SectorBounds {
  id: StrategicSectorId;
  labelAr: string;
  team: Team | 'neutral';
  cx: number;
  cz: number;
  halfW: number;
  halfD: number;
  colorHex: number;
}

export interface ObjectivePoint {
  id: 'ALPHA' | 'BRAVO' | 'CHARLIE';
  labelAr: string;
  x: number;
  z: number;
  radius: number;
  owner: Team | 'neutral';
  progress: number; // -1 (red) to +1 (blue)
}

export interface SimUnitStats {
  maxHp: number;
  damage: number;
  range: number;
  minRange: number;
  speed: number;
  fireRate: number;
  splashRadius: number;
  radius: number;
  projectileSpeed: number;
  isAir: boolean;
  antiAirOnly: boolean;
  cruiseAlt: number;
  retreatThreshold: number; // HP ratio below which damaged unit tries to pull back
  formationSpacing: number;
}

/**
 * Pure simulation specs scaled cleanly for a 4000m × 2400m military theater.
 * Independent of rendering scale/meshes.
 */
export const SIM_UNIT_STATS: readonly SimUnitStats[] = [
  // 0: infantry
  {
    maxHp: 90,
    damage: 11,
    range: 165,
    minRange: 0,
    speed: 14.5,
    fireRate: 2.6,
    splashRadius: 0,
    radius: 3.4,
    projectileSpeed: 290,
    isAir: false,
    antiAirOnly: false,
    cruiseAlt: 0,
    retreatThreshold: 0.22,
    formationSpacing: 8.5,
  },
  // 1: rpg
  {
    maxHp: 85,
    damage: 78,
    range: 245,
    minRange: 25,
    speed: 12.2,
    fireRate: 0.55,
    splashRadius: 22,
    radius: 3.8,
    projectileSpeed: 155,
    isAir: false,
    antiAirOnly: false,
    cruiseAlt: 0,
    retreatThreshold: 0.25,
    formationSpacing: 11.0,
  },
  // 2: apc / IFV
  {
    maxHp: 380,
    damage: 24,
    range: 280,
    minRange: 0,
    speed: 26.0,
    fireRate: 4.0,
    splashRadius: 10,
    radius: 7.2,
    projectileSpeed: 310,
    isAir: false,
    antiAirOnly: false,
    cruiseAlt: 0,
    retreatThreshold: 0.2,
    formationSpacing: 22.0,
  },
  // 3: tank / MBT
  {
    maxHp: 920,
    damage: 140,
    range: 370,
    minRange: 20,
    speed: 19.5,
    fireRate: 0.65,
    splashRadius: 28,
    radius: 8.8,
    projectileSpeed: 340,
    isAir: false,
    antiAirOnly: false,
    cruiseAlt: 0,
    retreatThreshold: 0.16,
    formationSpacing: 28.0,
  },
  // 4: sam (air defense)
  {
    maxHp: 440,
    damage: 255,
    range: 740,
    minRange: 50,
    speed: 15.0,
    fireRate: 1.15,
    splashRadius: 34,
    radius: 8.0,
    projectileSpeed: 460,
    isAir: false,
    antiAirOnly: true,
    cruiseAlt: 0,
    retreatThreshold: 0.3,
    formationSpacing: 34.0,
  },
  // 5: artillery / MLRS
  {
    maxHp: 400,
    damage: 130,
    range: 1080,
    minRange: 220,
    speed: 13.0,
    fireRate: 0.24,
    splashRadius: 56,
    radius: 8.4,
    projectileSpeed: 215,
    isAir: false,
    antiAirOnly: false,
    cruiseAlt: 0,
    retreatThreshold: 0.35,
    formationSpacing: 36.0,
  },
  // 6: heli
  {
    maxHp: 560,
    damage: 58,
    range: 390,
    minRange: 40,
    speed: 52.0,
    fireRate: 1.75,
    splashRadius: 26,
    radius: 11.0,
    projectileSpeed: 310,
    isAir: true,
    antiAirOnly: false,
    cruiseAlt: 68,
    retreatThreshold: 0.24,
    formationSpacing: 46.0,
  },
  // 7: jet
  {
    maxHp: 960,
    damage: 255,
    range: 420,
    minRange: 80,
    speed: 145.0,
    fireRate: 1.15,
    splashRadius: 85,
    radius: 14.0,
    projectileSpeed: 250,
    isAir: true,
    antiAirOnly: false,
    cruiseAlt: 155,
    retreatThreshold: 0.0,
    formationSpacing: 70.0,
  },
];

export interface SimTelemetry {
  activeUnits: number;
  redAlive: number;
  blueAlive: number;
  redBaseHp: number;
  redBaseMaxHp: number;
  blueBaseHp: number;
  blueBaseMaxHp: number;
  simStepMs: number;
  spatialQueries: number;
  projectilesActive: number;
  orderCounts: Record<keyof typeof OrderState, number>;
  destroyedTotal: number;
  retreatingCount: number;
  flankingCount: number;
}

export interface RenderTelemetry {
  fps: number;
  frameTimeMs: number;
  renderCpuMs: number;
  drawCalls: number;
  triangles: number;
  lod0Count: number;
  lod1Count: number;
  lod2Count: number;
  culledCount: number;
  visibleCount: number;
}

export interface BenchmarkReport {
  targetUnits: number;
  actualUnits: number;
  durationSec: number;
  samples: number;
  avgFps: number;
  p95FrameMs: number;
  avgSimMs: number;
  avgRenderMs: number;
  avgDrawCalls: number;
  avgTriangles: number;
  avgCulledPct: number;
  lod0Avg: number;
  lod1Avg: number;
  lod2Avg: number;
  isSoftwareGl: boolean;
  timestamp: number;
}

export interface SimInitConfig {
  mapId: MapId;
  redBaseMaxHp: number;
  blueBaseMaxHp: number;
}

export const MAX_SIM_EVENTS = 1024;

export enum SimEventType {
  MUZZLE_FIRE = 0,
  HIT_SPARK = 1,
  EXPLOSION_SM = 2,
  EXPLOSION_MD = 3,
  EXPLOSION_LG = 4,
  WATER_SPLASH = 5,
  UNIT_DESTROYED = 6,
  AIR_INTERCEPT = 7,
  BUILDING_DAMAGED = 8,
  BUILDING_COLLAPSED = 9,
  HQ_HIT = 10,
  SPAWN_SQUAD = 11,
  ANTICIPATION_CLASH = 12,
  OBJ_CAPTURING = 13,
}

export interface SimBuildingState {
  index: number;
  slot: 'hq_command' | 'barracks' | 'bunker' | 'watchtower' | 'depot';
  team: Team;
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  maxHp: number;
  radius: number;
  damageStage: 0 | 1 | 2 | 3; // 0 intact, 1 smoking (<=75%), 2 burning (<=40%), 3 ruined (0%)
  turretCooldown: number;
  alive: boolean;
}

export interface SimEventData {
  type: SimEventType;
  team: number;
  unitType: number;
  x: number;
  y: number;
  z: number;
  auxA: number;
  auxB: number;
  value: number;
}

