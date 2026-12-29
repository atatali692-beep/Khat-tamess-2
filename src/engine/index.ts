/**
 * Pure ECS Military Battle Engine — Public Barrel API
 *
 * Single entry point for the simulation, GPU instanced renderer,
 * theater environment, destruction VFX, and GLB/PBR asset pipeline.
 */

export const ENGINE_VERSION = '2.5.0-ecs';

export const ECS_LIMITS = {
  maxEntities: 16384,
  maxProjectiles: 4096,
  maxHighPolyLod0Hw: 36,
  maxShotQueue: 8,
  defaultDprCap: 1.35,
  theaterWidthMeters: 5600,
  theaterDepthMeters: 3200,
} as const;

export { NextGenMilitaryEngine, type NextGenEngineCallbacks } from './NextGenEngine';
export { MilitarySimulation } from './simulation/militarySim';
export {
  InstancedBattleRenderer,
  type DirectorCameraStyle,
  type NextGenCameraPreset,
} from './rendering/instancedRenderer';
export { DestructionVfxSystem } from './rendering/destructionVfx';
export {
  TheaterEnvironmentManager,
  BUILDING_SLOT_ORDER,
  type BuildingSlotManifestEntry,
} from './rendering/theaterEnvironment';
export {
  MilitaryAssetRegistry,
  type UnitAssetManifestEntry,
} from './assets/assetRegistry';
export {
  THEATER_W,
  THEATER_D,
  HQ_X,
  HIGHWAY_Z,
  DEFENSE_LINE_1_X,
  DEFENSE_LINE_2_X,
  theaterHasRiver,
  theaterRiverCenterX,
  sampleTerrainHeight,
} from './simulation/theaterLayout';
export {
  DOCTRINE_LABELS_AR,
  INDEX_TO_UNIT_TYPE,
  MAX_PROJECTILES,
  MAX_SIM_ENTITIES,
  OrderState,
  FormationType,
  TEAM_BLUE,
  TEAM_RED,
  UNIT_TYPE_COUNT,
  UNIT_TYPE_INDEX,
  type BattleDoctrine,
  type BenchmarkReport,
  type ObjectivePoint,
  type RenderTelemetry,
  type SectorBounds,
  type SimEventData,
  SimEventType,
  type SimTelemetry,
  type StrategicSectorId,
} from './simulation/types';
