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
  antiArmor: boolean;
  stationary: boolean;
  cruiseAlt: number;
  retreatThreshold: number; // HP ratio below which damaged mobile unit pulls back
  formationSpacing: number;
}

/**
 * Pure simulation specs balanced for the grand 5600m × 3200m heroic-scale theater.
 * SAM & Artillery are STRICTLY stationary in fortified rear firing pits!
 */
export const SIM_UNIT_STATS: readonly SimUnitStats[] = [
  // 0: infantry
  {
    maxHp: 95,
    damage: 12,
    range: 215,
    minRange: 0,
    speed: 38.0,
    fireRate: 2.7,
    splashRadius: 0,
    radius: 5.5,
    projectileSpeed: 340,
    isAir: false,
    antiAirOnly: false,
    antiArmor: false,
    stationary: false,
    cruiseAlt: 0,
    retreatThreshold: 0.22,
    formationSpacing: 20.0,
  },
  // 1: rpg (anti-armor specialist)
  {
    maxHp: 90,
    damage: 92,
    range: 315,
    minRange: 30,
    speed: 34.0,
    fireRate: 0.6,
    splashRadius: 28,
    radius: 5.8,
    projectileSpeed: 195,
    isAir: false,
    antiAirOnly: false,
    antiArmor: true,
    stationary: false,
    cruiseAlt: 0,
    retreatThreshold: 0.25,
    formationSpacing: 22.0,
  },
  // 2: apc / IFV
  {
    maxHp: 410,
    damage: 26,
    range: 350,
    minRange: 0,
    speed: 56.0,
    fireRate: 4.1,
    splashRadius: 14,
    radius: 11.5,
    projectileSpeed: 360,
    isAir: false,
    antiAirOnly: false,
    antiArmor: false,
    stationary: false,
    cruiseAlt: 0,
    retreatThreshold: 0.2,
    formationSpacing: 38.0,
  },
  // 3: tank / MBT
  {
    maxHp: 980,
    damage: 155,
    range: 470,
    minRange: 26,
    speed: 44.0,
    fireRate: 0.68,
    splashRadius: 34,
    radius: 14.0,
    projectileSpeed: 400,
    isAir: false,
    antiAirOnly: false,
    antiArmor: true,
    stationary: false,
    cruiseAlt: 0,
    retreatThreshold: 0.16,
    formationSpacing: 48.0,
  },
  // 4: sam (STRICTLY stationary air defense dome!)
  {
    maxHp: 520,
    damage: 285,
    range: 1220,
    minRange: 60,
    speed: 12.0,
    fireRate: 1.25,
    splashRadius: 42,
    radius: 13.0,
    projectileSpeed: 580,
    isAir: false,
    antiAirOnly: true,
    antiArmor: false,
    stationary: true,
    cruiseAlt: 0,
    retreatThreshold: 0.0,
    formationSpacing: 54.0,
  },
  // 5: artillery / MLRS (STRICTLY stationary long-range fire support!)
  {
    maxHp: 460,
    damage: 148,
    range: 1850,
    minRange: 340,
    speed: 10.0,
    fireRate: 0.26,
    splashRadius: 70,
    radius: 13.5,
    projectileSpeed: 290,
    isAir: false,
    antiAirOnly: false,
    antiArmor: true,
    stationary: true,
    cruiseAlt: 0,
    retreatThreshold: 0.0,
    formationSpacing: 56.0,
  },
  // 6: heli
  {
    maxHp: 590,
    damage: 64,
    range: 480,
    minRange: 45,
    speed: 82.0,
    fireRate: 1.85,
    splashRadius: 32,
    radius: 16.0,
    projectileSpeed: 370,
    isAir: true,
    antiAirOnly: false,
    antiArmor: true,
    stationary: false,
    cruiseAlt: 82,
    retreatThreshold: 0.24,
    formationSpacing: 60.0,
  },
  // 7: jet (takes off from rear airbase runway!)
  {
    maxHp: 1050,
    damage: 285,
    range: 520,
    minRange: 90,
    speed: 230.0,
    fireRate: 1.2,
    splashRadius: 105,
    radius: 20.0,
    projectileSpeed: 320,
    isAir: true,
    antiAirOnly: false,
    antiArmor: true,
    stationary: false,
    cruiseAlt: 185,
    retreatThreshold: 0.0,
    formationSpacing: 95.0,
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

