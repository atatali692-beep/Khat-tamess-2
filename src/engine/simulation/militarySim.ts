import type { InitialArmyPreset, MapId, Team, UnitType } from '../../game/types';
import { SpatialHashGrid } from './spatialGrid';
import {
  AIRBASE_X,
  AIRBASE_Z,
  ARTILLERY_LINE_X,
  BRIDGE_HALF_WIDTH_MAIN,
  BRIDGE_HALF_WIDTH_SIDE,
  buildTheaterAnchors,
  CENTER_AXIS_Z,
  computeFormationOffset,
  createInitialObjectives,
  DEFENSE_LINE_1_X,
  DEFENSE_LINE_2_X,
  FLANK_NORTH_Z,
  FLANK_SOUTH_Z,
  getAirbaseLaunchPos,
  getArtilleryBatterySlots,
  getDefenseLineX,
  getGroundSpawnAnchor,
  getRearHqPos,
  getSamBatterySlots,
  HIGHWAY_Z,
  HQ_X,
  isInTheaterRiver,
  isOnTheaterBridge,
  RIVER_HALF_WIDTH,
  sampleTerrainHeight,
  THEATER_D,
  THEATER_HALF_D,
  THEATER_HALF_W,
  THEATER_W,
  theaterHasRiver,
  theaterRiverCenterX,
} from './theaterLayout';
import {
  type BattleDoctrine,
  FormationType,
  MAX_PROJECTILES,
  MAX_SIM_ENTITIES,
  MAX_SIM_EVENTS,
  type ObjectivePoint,
  OrderState,
  SIM_UNIT_STATS,
  type SimBuildingState,
  type SimEventData,
  SimEventType,
  type SimInitConfig,
  type SimTelemetry,
  TEAM_BLUE,
  TEAM_RED,
  UNIT_TYPE_INDEX,
} from './types';

function nearestBridgeIndex(z: number): number {
  let best = 0;
  let bestD = Math.abs(z - HIGHWAY_Z[0]);
  for (let i = 1; i < HIGHWAY_Z.length; i++) {
    const d = Math.abs(z - HIGHWAY_Z[i]);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

const BUILDING_HP_MAP: Record<SimBuildingState['slot'], number> = {
  hq_command: 12000,
  barracks: 1800,
  bunker: 1400,
  watchtower: 950,
  depot: 1100,
};

/**
 * Pure Data-Oriented Military Simulation Core (Structure-of-Arrays / SoA).
 *
 * ZERO Three.js / DOM dependencies.
 * Features:
 * - Zero-GC Event Ring Buffer (`drainEvents`) driving VFX, Smart Director, & Audio.
 * - True bridge/river waypoint navigation with lateral riverbank sliding.
 * - Dynamic Artillery (repositions into range, respects minRange dead-zone, pulls back).
 * - Homing SAM anti-air missiles with real 3D splash & altitude filtering.
 * - Jet carpet-bombing airstrike passes with exit & re-attack arcs.
 * - Destructible military buildings (HQ, bunkers, watchtowers, barracks, volatile depots).
 * - Impact-timed HQ damage & `desperateTeam` defense state.
 */
export class MilitarySimulation {
  // === Entity SoA Buffers ===
  public readonly posX = new Float32Array(MAX_SIM_ENTITIES);
  public readonly posY = new Float32Array(MAX_SIM_ENTITIES);
  public readonly posZ = new Float32Array(MAX_SIM_ENTITIES);
  public readonly velX = new Float32Array(MAX_SIM_ENTITIES);
  public readonly velY = new Float32Array(MAX_SIM_ENTITIES);
  public readonly velZ = new Float32Array(MAX_SIM_ENTITIES);
  public readonly yaw = new Float32Array(MAX_SIM_ENTITIES);
  public readonly targetYaw = new Float32Array(MAX_SIM_ENTITIES);
  public readonly hp = new Float32Array(MAX_SIM_ENTITIES);
  public readonly maxHp = new Float32Array(MAX_SIM_ENTITIES);
  public readonly cooldown = new Float32Array(MAX_SIM_ENTITIES);
  public readonly animPhase = new Float32Array(MAX_SIM_ENTITIES);
  public readonly morale = new Float32Array(MAX_SIM_ENTITIES);
  public readonly goalX = new Float32Array(MAX_SIM_ENTITIES);
  public readonly goalZ = new Float32Array(MAX_SIM_ENTITIES);
  public readonly homeX = new Float32Array(MAX_SIM_ENTITIES);
  public readonly homeZ = new Float32Array(MAX_SIM_ENTITIES);
  public readonly recoil = new Float32Array(MAX_SIM_ENTITIES);
  public readonly hitFlash = new Float32Array(MAX_SIM_ENTITIES);

  public readonly team = new Uint8Array(MAX_SIM_ENTITIES);
  public readonly unitType = new Uint8Array(MAX_SIM_ENTITIES);
  public readonly orderState = new Uint8Array(MAX_SIM_ENTITIES);
  public readonly lane = new Uint8Array(MAX_SIM_ENTITIES);
  public readonly alive = new Uint8Array(MAX_SIM_ENTITIES);
  public readonly isAir = new Uint8Array(MAX_SIM_ENTITIES);
  public readonly targetId = new Int32Array(MAX_SIM_ENTITIES);
  public readonly squadId = new Int32Array(MAX_SIM_ENTITIES);
  public readonly jetPassPhase = new Uint8Array(MAX_SIM_ENTITIES); // 0 inbound, 1 outbound pull-up
  public readonly jetSalvoLeft = new Uint8Array(MAX_SIM_ENTITIES);
  public readonly rallyX = new Float32Array(MAX_SIM_ENTITIES);
  public readonly rallyZ = new Float32Array(MAX_SIM_ENTITIES);
  public readonly deployPhase = new Uint8Array(MAX_SIM_ENTITIES); // 0 active, 1 gate->parade, 2 jet runway takeoff, 3 heli pad liftoff
  public readonly pitch = new Float32Array(MAX_SIM_ENTITIES);

  // Free-list slot allocator (zero GC)
  private readonly freeList = new Int32Array(MAX_SIM_ENTITIES);
  private freeTop = MAX_SIM_ENTITIES;
  public highWaterMark = 0;

  // === Projectile SoA Buffers ===
  public readonly projAlive = new Uint8Array(MAX_PROJECTILES);
  public readonly projTeam = new Uint8Array(MAX_PROJECTILES);
  public readonly projKind = new Uint8Array(MAX_PROJECTILES); // 0 bullet, 1 shell, 2 rocket, 3 sam, 4 bomb
  public readonly projX = new Float32Array(MAX_PROJECTILES);
  public readonly projY = new Float32Array(MAX_PROJECTILES);
  public readonly projZ = new Float32Array(MAX_PROJECTILES);
  public readonly projVx = new Float32Array(MAX_PROJECTILES);
  public readonly projVy = new Float32Array(MAX_PROJECTILES);
  public readonly projVz = new Float32Array(MAX_PROJECTILES);
  public readonly projLife = new Float32Array(MAX_PROJECTILES);
  public readonly projMaxLife = new Float32Array(MAX_PROJECTILES);
  public readonly projDamage = new Float32Array(MAX_PROJECTILES);
  public readonly projSplash = new Float32Array(MAX_PROJECTILES);
  public readonly projAirCapable = new Uint8Array(MAX_PROJECTILES);
  public readonly projTargetId = new Int32Array(MAX_PROJECTILES);
  public readonly projTargetType = new Uint8Array(MAX_PROJECTILES); // 0 unit/ground, 1 HQ, 2 building
  private projCursor = 0;

  // === Zero-GC Event Ring Buffer ===
  private readonly evType = new Uint8Array(MAX_SIM_EVENTS);
  private readonly evTeam = new Uint8Array(MAX_SIM_EVENTS);
  private readonly evUnitType = new Uint8Array(MAX_SIM_EVENTS);
  private readonly evX = new Float32Array(MAX_SIM_EVENTS);
  private readonly evY = new Float32Array(MAX_SIM_EVENTS);
  private readonly evZ = new Float32Array(MAX_SIM_EVENTS);
  private readonly evAuxA = new Float32Array(MAX_SIM_EVENTS);
  private readonly evAuxB = new Float32Array(MAX_SIM_EVENTS);
  private readonly evValue = new Float32Array(MAX_SIM_EVENTS);
  private evRead = 0;
  private evWrite = 0;
  private evCount = 0;
  private readonly scratchEvent: SimEventData = {
    type: SimEventType.MUZZLE_FIRE,
    team: 0,
    unitType: 0,
    x: 0,
    y: 0,
    z: 0,
    auxA: 0,
    auxB: 0,
    value: 0,
  };

  // Per-team Spatial Hash Grids
  private readonly gridGroundRed: SpatialHashGrid;
  private readonly gridGroundBlue: SpatialHashGrid;
  private readonly gridAirRed: SpatialHashGrid;
  private readonly gridAirBlue: SpatialHashGrid;

  // State
  public mapId: MapId;
  public redBaseHp: number;
  public redBaseMaxHp: number;
  public blueBaseHp: number;
  public blueBaseMaxHp: number;
  public desperateTeam: Team | null = null;
  public redDoctrine: BattleDoctrine = 'balanced';
  public blueDoctrine: BattleDoctrine = 'balanced';
  public holdFrontline = false;
  public objectives: ObjectivePoint[] = createInitialObjectives();
  public buildings: SimBuildingState[] = [];
  public buildingsDirty = false;
  public simTime = 0;
  public destroyedTotal = 0;
  public redLosses = 0;
  public blueLosses = 0;
  public lastSimStepMs = 0;
  public lastSpatialQueries = 0;
  public activeUnits = 0;
  public redAlive = 0;
  public blueAlive = 0;
  public projectilesActive = 0;
  public winner: Team | null = null;

  // Exact metadata of most recent spawnSquad call (for Smart Director instant cuts)
  public lastSpawnSquadId = -1;
  public lastSpawnX = 0;
  public lastSpawnY = 0;
  public lastSpawnZ = 0;
  public lastSpawnCount = 0;

  private nextSquadId = 1;
  private rngState = 0x1a2b3c4d;
  private readonly tmpOrderCounts = new Int32Array(9);
  private lastAnticipationAt = -10;
  private readonly objAnnounced = new Uint8Array(3);
  private samSlotCursor = [0, 0];
  private artSlotCursor = [0, 0];
  private laneRoundRobin = [0, 0];
  private readonly spawnBayCursor = new Int32Array(6);

  constructor(config: SimInitConfig) {
    this.mapId = config.mapId;
    this.redBaseMaxHp = config.redBaseMaxHp;
    this.blueBaseMaxHp = config.blueBaseMaxHp;
    this.redBaseHp = config.redBaseMaxHp;
    this.blueBaseHp = config.blueBaseMaxHp;
    this.gridGroundRed = new SpatialHashGrid(THEATER_W, THEATER_D, 64, MAX_SIM_ENTITIES);
    this.gridGroundBlue = new SpatialHashGrid(THEATER_W, THEATER_D, 64, MAX_SIM_ENTITIES);
    this.gridAirRed = new SpatialHashGrid(THEATER_W, THEATER_D, 140, MAX_SIM_ENTITIES);
    this.gridAirBlue = new SpatialHashGrid(THEATER_W, THEATER_D, 140, MAX_SIM_ENTITIES);
    this.resetAll();
  }

  private rand(): number {
    let x = this.rngState;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x;
    return ((x >>> 0) & 0x0fffffff) / 0x10000000;
  }

  private pushEvent(
    type: SimEventType,
    team: number,
    unitType: number,
    x: number,
    y: number,
    z: number,
    auxA = 0,
    auxB = 0,
    value = 0
  ): void {
    const idx = this.evWrite;
    this.evType[idx] = type;
    this.evTeam[idx] = team;
    this.evUnitType[idx] = unitType;
    this.evX[idx] = x;
    this.evY[idx] = y;
    this.evZ[idx] = z;
    this.evAuxA[idx] = auxA;
    this.evAuxB[idx] = auxB;
    this.evValue[idx] = value;
    this.evWrite = (idx + 1) % MAX_SIM_EVENTS;
    if (this.evCount < MAX_SIM_EVENTS) {
      this.evCount++;
    } else {
      // Overwrite oldest when full so newer critical events are never lost
      this.evRead = (this.evRead + 1) % MAX_SIM_EVENTS;
    }
  }

  /**
   * Drains queued simulation events with zero heap allocations.
   * Note: callback receives a reused scratch object; copy any fields it needs to retain.
   */
  public drainEvents(handler: (ev: Readonly<SimEventData>) => void): number {
    let processed = 0;
    const ev = this.scratchEvent;
    while (this.evCount > 0) {
      const idx = this.evRead;
      ev.type = this.evType[idx] as SimEventType;
      ev.team = this.evTeam[idx];
      ev.unitType = this.evUnitType[idx];
      ev.x = this.evX[idx];
      ev.y = this.evY[idx];
      ev.z = this.evZ[idx];
      ev.auxA = this.evAuxA[idx];
      ev.auxB = this.evAuxB[idx];
      ev.value = this.evValue[idx];
      this.evRead = (idx + 1) % MAX_SIM_EVENTS;
      this.evCount--;
      processed++;
      handler(ev);
    }
    return processed;
  }

  public getPendingEventCount(): number {
    return this.evCount;
  }

  private rebuildBuildings(): void {
    const anchors = buildTheaterAnchors(this.mapId);
    const list: SimBuildingState[] = [];
    let idx = 0;
    for (const a of anchors) {
      if (a.slot === 'env_rock') continue;
      const team: Team = a.team === 'blue' ? 'blue' : 'red';
      const maxHp =
        a.slot === 'hq_command'
          ? team === 'red'
            ? this.redBaseMaxHp
            : this.blueBaseMaxHp
          : BUILDING_HP_MAP[a.slot];
      list.push({
        index: idx++,
        slot: a.slot,
        team,
        x: a.x,
        y: sampleTerrainHeight(a.x, a.z, this.mapId),
        z: a.z,
        yaw: a.yaw,
        hp: maxHp,
        maxHp,
        radius: Math.max(a.footprintW, a.footprintD) * 0.55,
        damageStage: 0,
        turretCooldown: this.rand() * 0.6,
        alive: true,
      });
    }
    this.buildings = list;
    this.buildingsDirty = true;
  }

  public resetAll(): void {
    this.alive.fill(0);
    this.projAlive.fill(0);
    this.targetId.fill(-1);
    this.projTargetId.fill(-1);
    this.projTargetType.fill(0);
    this.jetPassPhase.fill(0);
    this.jetSalvoLeft.fill(0);
    this.deployPhase.fill(0);
    this.pitch.fill(0);
    this.rallyX.fill(0);
    this.rallyZ.fill(0);
    for (let i = 0; i < MAX_SIM_ENTITIES; i++) {
      this.freeList[i] = MAX_SIM_ENTITIES - 1 - i;
    }
    this.freeTop = MAX_SIM_ENTITIES;
    this.highWaterMark = 0;
    this.projCursor = 0;
    this.evRead = 0;
    this.evWrite = 0;
    this.evCount = 0;
    this.redBaseHp = this.redBaseMaxHp;
    this.blueBaseHp = this.blueBaseMaxHp;
    this.desperateTeam = null;
    this.objectives = createInitialObjectives();
    this.objAnnounced.fill(0);
    this.lastAnticipationAt = -10;
    this.simTime = 0;
    this.destroyedTotal = 0;
    this.redLosses = 0;
    this.blueLosses = 0;
    this.activeUnits = 0;
    this.redAlive = 0;
    this.blueAlive = 0;
    this.projectilesActive = 0;
    this.winner = null;
    this.nextSquadId = 1;
    this.lastSpawnSquadId = -1;
    this.lastSpawnCount = 0;
    this.samSlotCursor = [0, 0];
    this.artSlotCursor = [0, 0];
    this.laneRoundRobin = [0, 0];
    this.spawnBayCursor.fill(0);
    this.rebuildBuildings();
  }

  /**
   * Returns live strategic building counts so destroying barracks/depots/watchtowers
   * meaningfully alters reinforcement speed and defensive coverage.
   */
  public getTeamBuildingStatus(team: Team): {
    barracks: number;
    depots: number;
    watchtowers: number;
    bunkers: number;
  } {
    let barracks = 0;
    let depots = 0;
    let watchtowers = 0;
    let bunkers = 0;
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      if (!b.alive || b.team !== team) continue;
      if (b.slot === 'barracks') barracks++;
      else if (b.slot === 'depot') depots++;
      else if (b.slot === 'watchtower') watchtowers++;
      else if (b.slot === 'bunker') bunkers++;
    }
    return { barracks, depots, watchtowers, bunkers };
  }

  /**
   * Pushes ground coordinates cleanly outside any intact building footprint so units
   * NEVER spawn inside or clip directly through HQ, bunkers, barracks, or depots.
   */
  private pushOutOfBuildings(x: number, z: number, unitRadius: number): { x: number; z: number } {
    let rx = x;
    let rz = z;
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      if (!b.alive) continue;
      const minD = b.radius + unitRadius + 4;
      const dx = rx - b.x;
      const dz = rz - b.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < minD * minD) {
        const d = Math.sqrt(d2) || 0.01;
        rx = b.x + (dx / d) * minD;
        rz = b.z + (dz / d) * minD;
      }
    }
    return { x: rx, z: rz };
  }

  /**
   * Finds the front door/gate apron of a team's nearest surviving barracks (infantry/RPG)
   * or armored depot (APC/tank), falling back safely to the surviving HQ command gate.
   */
  private getSurvivingGatePos(team: Team, unit: UnitType, laneZ: number): { x: number; z: number } {
    const forwardDir = team === 'red' ? 1 : -1;
    const preferred: SimBuildingState['slot'][] =
      unit === 'infantry' || unit === 'rpg'
        ? ['barracks', 'hq_command']
        : ['depot', 'barracks', 'hq_command'];
    for (const slot of preferred) {
      let best: SimBuildingState | null = null;
      let bestDz = Infinity;
      for (let i = 0; i < this.buildings.length; i++) {
        const b = this.buildings[i];
        if (!b.alive || b.team !== team || b.slot !== slot) continue;
        const dz = Math.abs(b.z - laneZ);
        if (dz < bestDz) {
          bestDz = dz;
          best = b;
        }
      }
      if (best) {
        return {
          x: best.x + forwardDir * (best.radius + (unit === 'tank' || unit === 'apc' ? 24 : 16)),
          z: best.z,
        };
      }
    }
    const hq = getRearHqPos(team);
    return { x: hq.x + forwardDir * 68, z: hq.z };
  }

  /**
   * Dynamically reserves a non-occupied parade-ground bay near the base (eliminates 3x3 wraparound overlap!).
   */
  private findFreeParadeAnchor(
    team: Team,
    unit: UnitType,
    laneIdx: number,
    ownsLaneObj: boolean,
    startCursor: number
  ): { x: number; z: number; usedSlot: number } {
    const teamCode = team === 'red' ? TEAM_RED : TEAM_BLUE;
    const maxBays = 18;
    const clearR2 = (unit === 'tank' || unit === 'apc' ? 68 : 48) ** 2;
    for (let attempt = 0; attempt < maxBays; attempt++) {
      const slot = (startCursor + attempt) % maxBays;
      const cand = getGroundSpawnAnchor(team, unit, laneIdx, ownsLaneObj, slot);
      let occupied = false;
      for (let i = 0; i < this.highWaterMark; i++) {
        if (!this.alive[i] || this.team[i] !== teamCode || this.isAir[i]) continue;
        const dx = this.posX[i] - cand.x;
        const dz = this.posZ[i] - cand.z;
        if (dx * dx + dz * dz < clearR2) {
          occupied = true;
          break;
        }
        const rx = this.rallyX[i] - cand.x;
        const rz = this.rallyZ[i] - cand.z;
        if (this.deployPhase[i] === 1 && rx * rx + rz * rz < clearR2) {
          occupied = true;
          break;
        }
      }
      if (!occupied) {
        return { x: cand.x, z: cand.z, usedSlot: slot };
      }
    }
    const fallback = getGroundSpawnAnchor(team, unit, laneIdx, ownsLaneObj, startCursor % maxBays);
    return { x: fallback.x, z: fallback.z, usedSlot: startCursor };
  }

  /**
   * Smart Lane Balancer: chooses the lane (0=North, 1=Center, 2=South) with the
   * highest enemy pressure minus friendly presence so reinforcements act intelligently.
   */
  private pickSmartLane(team: Team): number {
    const teamCode = team === 'red' ? TEAM_RED : TEAM_BLUE;
    const pressure = [0, 0, 0];
    for (let i = 0; i < this.highWaterMark; i++) {
      if (!this.alive[i] || this.isAir[i]) continue;
      const l = this.lane[i] % 3;
      const w = this.unitType[i] === 3 ? 3 : this.unitType[i] === 2 ? 2 : 1;
      pressure[l] += this.team[i] === teamCode ? -w * 0.7 : w;
    }
    const start = this.laneRoundRobin[teamCode] % 3;
    this.laneRoundRobin[teamCode] = (start + 1) % 3;
    let bestLane = start;
    let bestScore = pressure[start];
    for (let k = 1; k < 3; k++) {
      const l = (start + k) % 3;
      if (pressure[l] > bestScore + 1.5) {
        bestScore = pressure[l];
        bestLane = l;
      }
    }
    return bestLane;
  }

  public setMap(mapId: MapId): void {
    this.mapId = mapId;
    for (let i = 0; i < this.highWaterMark; i++) {
      if (!this.alive[i]) continue;
      if (!this.isAir[i]) {
        this.posY[i] = sampleTerrainHeight(this.posX[i], this.posZ[i], mapId);
      }
    }
    for (let b = 0; b < this.buildings.length; b++) {
      this.buildings[b].y = sampleTerrainHeight(this.buildings[b].x, this.buildings[b].z, mapId);
    }
    this.buildingsDirty = true;
  }

  public setDoctrine(team: Team, doctrine: BattleDoctrine): void {
    if (team === 'red') this.redDoctrine = doctrine;
    else this.blueDoctrine = doctrine;
    const teamCode = team === 'red' ? TEAM_RED : TEAM_BLUE;
    for (let i = 0; i < this.highWaterMark; i++) {
      if (!this.alive[i] || this.team[i] !== teamCode) continue;
      if (this.orderState[i] === OrderState.RETREAT) continue;
      this.assignDoctrineOrder(i, teamCode);
    }
  }

  public releaseFrontline(): void {
    this.holdFrontline = false;
    for (let i = 0; i < this.highWaterMark; i++) {
      if (!this.alive[i]) continue;
      this.assignDoctrineOrder(i, this.team[i]);
    }
  }

  private allocSlot(): number {
    if (this.freeTop <= 0) return -1;
    const id = this.freeList[--this.freeTop];
    if (id + 1 > this.highWaterMark) this.highWaterMark = id + 1;
    return id;
  }

  private freeSlot(id: number, byAntiAir = false): void {
    if (!this.alive[id]) return;
    const t = this.team[id];
    const uType = this.unitType[id];
    const x = this.posX[id];
    const y = this.posY[id];
    const z = this.posZ[id];
    const isAir = this.isAir[id] === 1;
    const yaw = this.yaw[id];

    this.alive[id] = 0;
    this.orderState[id] = OrderState.DESTROYED;
    this.freeList[this.freeTop++] = id;
    this.destroyedTotal++;
    if (t === TEAM_RED) {
      this.redAlive = Math.max(0, this.redAlive - 1);
      this.redLosses++;
    } else {
      this.blueAlive = Math.max(0, this.blueAlive - 1);
      this.blueLosses++;
    }
    this.activeUnits = this.redAlive + this.blueAlive;

    // Emit real destruction event for VFX, persistent wrecks/craters, Smart Director, & Audio
    this.pushEvent(SimEventType.UNIT_DESTROYED, t, uType, x, y, z, yaw, isAir ? 1 : 0, byAntiAir ? 1 : 0);
    if (isAir && byAntiAir) {
      this.pushEvent(SimEventType.AIR_INTERCEPT, t === TEAM_RED ? TEAM_BLUE : TEAM_RED, uType, x, y, z, 0, 0, 1);
    }
    const expType =
      uType >= 3 ? SimEventType.EXPLOSION_LG : uType === 2 ? SimEventType.EXPLOSION_MD : SimEventType.EXPLOSION_SM;
    this.pushEvent(expType, t, uType, x, y + (isAir ? 0 : 2.5), z, isAir ? 1 : 0, 0, uType >= 3 ? 1.2 : 0.75);
  }

  private recountAlive(): void {
    let r = 0;
    let b = 0;
    for (let i = 0; i < this.highWaterMark; i++) {
      if (!this.alive[i]) continue;
      if (this.team[i] === TEAM_RED) r++;
      else b++;
    }
    this.redAlive = r;
    this.blueAlive = b;
    this.activeUnits = r + b;
  }

  /**
   * Spawns a squad in authentic rear-to-front military formation.
   * Updates live counters immediately and emits a SPAWN_SQUAD event with exact center coordinates.
   */
  public spawnSquad(
    team: Team,
    type: UnitType,
    count: number,
    options?: {
      laneIndex?: number;
      formation?: FormationType;
      frontOffset?: number;
      customCenterX?: number;
      customCenterZ?: number;
      silentEvent?: boolean;
      instantParade?: boolean;
    }
  ): number {
    const teamCode = team === 'red' ? TEAM_RED : TEAM_BLUE;
    const dir = team === 'red' ? -1 : 1;
    const forwardDir: 1 | -1 = team === 'red' ? 1 : -1;
    const typeIdx = UNIT_TYPE_INDEX[type];
    const stats = SIM_UNIT_STATS[typeIdx];
    const squadId = this.nextSquadId++;

    const laneIdx = options?.laneIndex ?? this.pickSmartLane(team);
    const formation =
      options?.formation ??
      (type === 'tank'
        ? FormationType.WEDGE
        : type === 'apc'
        ? FormationType.ECHELON
        : type === 'infantry'
        ? FormationType.LINE
        : FormationType.COLUMN);

    const ownsLaneObj = this.objectives[Math.max(0, Math.min(2, laneIdx))]?.owner === team;
    let centerX = 0;
    let centerZ = 0;
    let samSlots: { x: number; z: number }[] | null = null;
    let artSlots: { x: number; z: number }[] | null = null;
    const useGateExit =
      !options?.instantParade &&
      options?.customCenterX === undefined &&
      !stats.isAir &&
      !stats.stationary;
    const gatePos = useGateExit ? this.getSurvivingGatePos(team, type, HIGHWAY_Z[Math.max(0, Math.min(2, laneIdx))]) : null;

    if (type === 'jet') {
      const launch = getAirbaseLaunchPos(team, 'jet');
      centerX = launch.x;
      centerZ = launch.z;
    } else if (type === 'heli') {
      const launch = getAirbaseLaunchPos(team, 'heli');
      centerX = launch.x;
      centerZ = launch.z;
    } else if (type === 'sam') {
      samSlots = getSamBatterySlots(team);
      const first = samSlots[this.samSlotCursor[teamCode] % samSlots.length];
      centerX = first.x;
      centerZ = first.z;
    } else if (type === 'artillery') {
      artSlots = getArtilleryBatterySlots(team);
      const first = artSlots[this.artSlotCursor[teamCode] % artSlots.length];
      centerX = first.x;
      centerZ = first.z;
    } else {
      const bayKey = teamCode * 3 + Math.max(0, Math.min(2, laneIdx));
      const cur = this.spawnBayCursor[bayKey];
      const free = options?.customCenterX === undefined
        ? this.findFreeParadeAnchor(team, type, laneIdx, ownsLaneObj, cur)
        : { ...getGroundSpawnAnchor(team, type, laneIdx, ownsLaneObj, 0), usedSlot: 0 };
      if (options?.customCenterX === undefined) {
        this.spawnBayCursor[bayKey] = (free.usedSlot + 1) % 18;
      }
      centerX = free.x;
      centerZ = free.z;
    }

    if (options?.customCenterX !== undefined) centerX = options.customCenterX;
    if (options?.customCenterZ !== undefined) centerZ = options.customCenterZ;
    if (options?.frontOffset !== undefined) centerX += forwardDir * options.frontOffset;

    let spawned = 0;
    let sumX = 0;
    let sumY = 0;
    let sumZ = 0;

    for (let s = 0; s < count; s++) {
      const id = this.allocSlot();
      if (id === -1) break;

      let rallySx: number;
      let rallySz: number;
      if (options?.customCenterX === undefined && samSlots) {
        const slotIdx = this.samSlotCursor[teamCode]++;
        const slot = samSlots[slotIdx % samSlots.length];
        const ring = Math.floor(slotIdx / samSlots.length);
        rallySx = slot.x - dir * ring * 38;
        rallySz = slot.z + ((slotIdx % 2 === 0 ? 1 : -1) * ring * 32);
      } else if (options?.customCenterX === undefined && artSlots) {
        const slotIdx = this.artSlotCursor[teamCode]++;
        const slot = artSlots[slotIdx % artSlots.length];
        const ring = Math.floor(slotIdx / artSlots.length);
        rallySx = slot.x + dir * ring * 44;
        rallySz = slot.z + ((slotIdx % 2 === 0 ? 1 : -1) * ring * 34);
      } else {
        const off = computeFormationOffset(s, count, stats.formationSpacing, formation, forwardDir);
        rallySx = centerX + off.dx;
        rallySz = centerZ + off.dz;
      }

      rallySx = Math.max(-THEATER_HALF_W + 120, Math.min(THEATER_HALF_W - 120, rallySx));
      rallySz = Math.max(-THEATER_HALF_D + 160, Math.min(THEATER_HALF_D - 160, rallySz));

      if (!stats.isAir) {
        const cleared = this.pushOutOfBuildings(rallySx, rallySz, stats.radius);
        rallySx = cleared.x;
        rallySz = cleared.z;
        if (isInTheaterRiver(rallySx, rallySz, this.mapId)) {
          const rx = theaterRiverCenterX(rallySz, this.mapId);
          rallySx = rx + (dir < 0 ? -(RIVER_HALF_WIDTH + 34) : RIVER_HALF_WIDTH + 34);
        }
      }

      // Physical starting position: survive gate exit for reinforcements, grounded runway/helipad for aircraft,
      // or direct parade slot for initial LOBBY armies!
      let sx = rallySx;
      let sz = rallySz;
      let dPhase = 0;
      if (useGateExit && gatePos) {
        const spreadCol = (s % 4 - 1.5) * (stats.radius * 2.2);
        const spreadRow = Math.floor(s / 4) * (stats.radius * 2.3);
        sx = gatePos.x - forwardDir * spreadRow;
        sz = gatePos.z + spreadCol;
        const clearedGate = this.pushOutOfBuildings(sx, sz, stats.radius);
        sx = clearedGate.x;
        sz = clearedGate.z;
        dPhase = 1;
      } else if (type === 'jet') {
        sx = centerX - forwardDir * s * 34;
        sz = centerZ + (s % 2 === 0 ? -1 : 1) * Math.floor(s / 2) * 18;
        dPhase = options?.instantParade ? 0 : 2;
      } else if (type === 'heli') {
        dPhase = options?.instantParade ? 0 : 3;
      }

      const groundAtSpawn = sampleTerrainHeight(sx, sz, this.mapId);
      const sy = stats.isAir
        ? dPhase === 2
          ? groundAtSpawn + 1.8
          : dPhase === 3
          ? groundAtSpawn + 1.2
          : groundAtSpawn + (type === 'jet' ? 44 : stats.cruiseAlt) + (s % 3) * 8
        : groundAtSpawn;

      this.alive[id] = 1;
      this.team[id] = teamCode;
      this.unitType[id] = typeIdx;
      this.isAir[id] = stats.isAir ? 1 : 0;
      this.lane[id] = laneIdx;
      this.squadId[id] = squadId;
      this.targetId[id] = -1;
      this.jetPassPhase[id] = 0;
      this.jetSalvoLeft[id] = type === 'jet' ? 4 : 0;
      this.deployPhase[id] = dPhase;
      this.rallyX[id] = rallySx;
      this.rallyZ[id] = rallySz;
      this.pitch[id] = 0;

      this.posX[id] = sx;
      this.posY[id] = sy;
      this.posZ[id] = sz;
      this.velX[id] = 0;
      this.velY[id] = 0;
      this.velZ[id] = 0;
      this.homeX[id] = rallySx;
      this.homeZ[id] = rallySz;
      const startYaw = forwardDir === 1 ? 0 : Math.PI;
      this.yaw[id] = startYaw;
      this.targetYaw[id] = startYaw;
      this.hp[id] = stats.maxHp;
      this.maxHp[id] = stats.maxHp;
      this.cooldown[id] = this.rand() * 0.35;
      this.animPhase[id] = this.rand() * Math.PI * 2;
      this.morale[id] = 1.0;
      this.recoil[id] = 0;
      this.hitFlash[id] = 0;

      this.assignDoctrineOrder(id, teamCode);
      if (type === 'jet' && !this.holdFrontline) {
        this.orderState[id] = OrderState.ATTACK;
        this.goalX[id] = -dir * 420;
        this.goalZ[id] = (this.rand() - 0.5) * 320;
      }

      sumX += rallySx;
      sumY += sy;
      sumZ += rallySz;
      spawned++;
    }

    if (spawned > 0) {
      if (teamCode === TEAM_RED) this.redAlive += spawned;
      else this.blueAlive += spawned;
      this.activeUnits = this.redAlive + this.blueAlive;

      const avgX = sumX / spawned;
      const avgY = sumY / spawned;
      const avgZ = sumZ / spawned;
      this.lastSpawnSquadId = squadId;
      this.lastSpawnX = avgX;
      this.lastSpawnY = avgY;
      this.lastSpawnZ = avgZ;
      this.lastSpawnCount = spawned;

      if (!options?.silentEvent) {
        this.pushEvent(SimEventType.SPAWN_SQUAD, teamCode, typeIdx, avgX, avgY, avgZ, squadId, spawned, 1);
      }
    }
    return spawned;
  }

  /**
   * Seeds initial staging armies cleanly by preset:
   * - 'empty': 0 units (viewers spawn 100% of both armies!)
   * - 'small' (default): 18 units/team (36 total vanguard standoff)
   * - 'medium': 56 units/team (112 total balanced clash)
   */
  public seedInitialArmy(preset: InitialArmyPreset = 'small'): void {
    this.resetAll();
    if (preset === 'empty') {
      this.recountAlive();
      return;
    }

    for (const team of ['red', 'blue'] as const) {
      if (preset === 'small') {
        // Organized vanguard standing cleanly in razor-sharp parade ranks facing the enemy!
        this.spawnSquad(team, 'infantry', 10, {
          laneIndex: 1,
          formation: FormationType.LINE,
          silentEvent: true,
          instantParade: true,
        });
        this.spawnSquad(team, 'rpg', 3, {
          laneIndex: 1,
          formation: FormationType.LINE,
          silentEvent: true,
          instantParade: true,
        });
        this.spawnSquad(team, 'apc', 2, {
          laneIndex: 0,
          formation: FormationType.ECHELON,
          silentEvent: true,
          instantParade: true,
        });
        this.spawnSquad(team, 'tank', 2, {
          laneIndex: 1,
          formation: FormationType.WEDGE,
          silentEvent: true,
          instantParade: true,
        });
        // Anchored strictly in dedicated stationary rear SAM slot!
        this.spawnSquad(team, 'sam', 1, {
          laneIndex: 0,
          formation: FormationType.LINE,
          silentEvent: true,
          instantParade: true,
        });
      } else {
        // 'medium' — 56 balanced units per team (112 total) assembled in Base Staging Yards across all 3 highways
        for (let lane = 0; lane < 3; lane++) {
          this.spawnSquad(team, 'infantry', 10, {
            laneIndex: lane,
            formation: FormationType.LINE,
            silentEvent: true,
            instantParade: true,
          });
          this.spawnSquad(team, 'rpg', 3, {
            laneIndex: lane,
            formation: FormationType.LINE,
            silentEvent: true,
            instantParade: true,
          });
        }
        this.spawnSquad(team, 'apc', 3, {
          laneIndex: 0,
          formation: FormationType.ECHELON,
          silentEvent: true,
          instantParade: true,
        });
        this.spawnSquad(team, 'apc', 3, {
          laneIndex: 2,
          formation: FormationType.ECHELON,
          silentEvent: true,
          instantParade: true,
        });
        this.spawnSquad(team, 'tank', 4, {
          laneIndex: 1,
          formation: FormationType.WEDGE,
          silentEvent: true,
          instantParade: true,
        });
        this.spawnSquad(team, 'tank', 2, {
          laneIndex: 0,
          formation: FormationType.WEDGE,
          silentEvent: true,
          instantParade: true,
        });
        // Artillery & SAM anchored strictly in their rear battery slots!
        this.spawnSquad(team, 'artillery', 2, {
          laneIndex: 1,
          formation: FormationType.LINE,
          silentEvent: true,
          instantParade: true,
        });
        this.spawnSquad(team, 'sam', 2, {
          laneIndex: 0,
          formation: FormationType.LINE,
          silentEvent: true,
          instantParade: true,
        });
        const heliLaunch = getAirbaseLaunchPos(team, 'heli');
        this.spawnSquad(team, 'heli', 1, {
          laneIndex: 1,
          formation: FormationType.WEDGE,
          customCenterX: heliLaunch.x,
          customCenterZ: heliLaunch.z,
          silentEvent: true,
          instantParade: true,
        });
      }
    }
    this.recountAlive();
  }

  public seedBenchmarkBattle(totalUnits: number): number {
    this.resetAll();
    this.holdFrontline = false;
    const perTeam = Math.floor(Math.min(MAX_SIM_ENTITIES, totalUnits) * 0.5);

    for (const team of ['red', 'blue'] as const) {
      const dir = team === 'red' ? -1 : 1;
      const infCount = Math.floor(perTeam * 0.66);
      const rpgCount = Math.floor(perTeam * 0.14);
      const apcCount = Math.floor(perTeam * 0.08);
      const tankCount = Math.floor(perTeam * 0.07);
      const artCount = Math.max(4, Math.floor(perTeam * 0.02));
      const samCount = Math.max(4, Math.floor(perTeam * 0.015));
      const heliCount = Math.max(2, perTeam - infCount - rpgCount - apcCount - tankCount - artCount - samCount);

      const spreadBands = 5;
      for (let b = 0; b < spreadBands; b++) {
        const zBand = -780 + b * 390;
        const laneIdx = b < 2 ? 0 : b === 2 ? 1 : 2;
        const infBatch = Math.ceil(infCount / spreadBands);
        const rpgBatch = Math.ceil(rpgCount / spreadBands);
        this.spawnSquad(team, 'infantry', Math.min(infBatch, infCount), {
          laneIndex: laneIdx,
          formation: FormationType.LINE,
          customCenterX: dir * (480 + (b % 2) * 140),
          customCenterZ: zBand,
          silentEvent: true,
        });
        this.spawnSquad(team, 'rpg', Math.min(rpgBatch, rpgCount), {
          laneIndex: laneIdx,
          formation: FormationType.LINE,
          customCenterX: dir * 680,
          customCenterZ: zBand,
          silentEvent: true,
        });
      }

      for (let lane = 0; lane < 3; lane++) {
        this.spawnSquad(team, 'apc', Math.ceil(apcCount / 3), {
          laneIndex: lane,
          formation: FormationType.ECHELON,
          customCenterX: dir * 860,
          customCenterZ: HIGHWAY_Z[lane],
          silentEvent: true,
        });
        this.spawnSquad(team, 'tank', Math.ceil(tankCount / 3), {
          laneIndex: lane,
          formation: FormationType.WEDGE,
          customCenterX: dir * 960,
          customCenterZ: HIGHWAY_Z[lane],
          silentEvent: true,
        });
      }

      this.spawnSquad(team, 'artillery', artCount, {
        laneIndex: 1,
        formation: FormationType.LINE,
        customCenterX: dir * ARTILLERY_LINE_X,
        customCenterZ: 0,
        silentEvent: true,
      });
      this.spawnSquad(team, 'sam', samCount, {
        laneIndex: 0,
        formation: FormationType.LINE,
        customCenterX: dir * (ARTILLERY_LINE_X + 75),
        customCenterZ: -260,
        silentEvent: true,
      });
      this.spawnSquad(team, 'heli', Math.min(48, heliCount), {
        laneIndex: 1,
        formation: FormationType.WEDGE,
        customCenterX: dir * AIRBASE_X,
        customCenterZ: AIRBASE_Z,
        silentEvent: true,
      });
    }

    this.recountAlive();
    return this.activeUnits;
  }

  private assignDoctrineOrder(id: number, teamCode: number): void {
    const team: Team = teamCode === TEAM_RED ? 'red' : 'blue';
    const doctrine = team === 'red' ? this.redDoctrine : this.blueDoctrine;
    const uType = this.unitType[id];
    const enemyHqX = team === 'red' ? HQ_X : -HQ_X;
    const laneZ = HIGHWAY_Z[this.lane[id]];

    // STRICT STATIONARY DOCTRINE: SAM & Artillery NEVER advance into the frontline!
    if (SIM_UNIT_STATS[uType].stationary) {
      this.orderState[id] = OrderState.HOLD;
      this.goalX[id] = this.homeX[id];
      this.goalZ[id] = this.homeZ[id];
      return;
    }

    if (this.holdFrontline) {
      this.orderState[id] = OrderState.DEFEND;
      this.goalX[id] = this.homeX[id];
      this.goalZ[id] = this.homeZ[id];
      return;
    }

    // Jets launch from Airbase runway and execute sweeping bombing passes
    if (uType === 7) {
      this.orderState[id] = OrderState.ATTACK;
      this.goalX[id] = enemyHqX * 0.55;
      this.goalZ[id] = (this.rand() - 0.5) * 640;
      return;
    }

    // Small lateral formation offset prevents armies from dogpiling onto 1 pixel
    const spreadZ = ((id % 9) - 4) * 34;

    if (doctrine === 'defense_in_depth') {
      this.orderState[id] = OrderState.DEFEND;
      const lineX = getDefenseLineX(team, uType === 3 || uType === 2 ? 2 : 1);
      this.goalX[id] = lineX;
      this.goalZ[id] = laneZ + spreadZ * 1.4;
      return;
    }

    if (doctrine === 'blitz_flank') {
      if (uType === 2 || uType === 3 || uType === 6) {
        const goNorth = this.lane[id] === 0 || (this.lane[id] === 1 && id % 2 === 0);
        this.orderState[id] = goNorth ? OrderState.FLANK_NORTH : OrderState.FLANK_SOUTH;
        this.goalX[id] = enemyHqX * 0.45;
        this.goalZ[id] = goNorth ? FLANK_NORTH_Z - 110 : FLANK_SOUTH_Z + 110;
      } else {
        this.orderState[id] = OrderState.ADVANCE;
        this.goalX[id] = 0;
        this.goalZ[id] = CENTER_AXIS_Z + spreadZ;
      }
      return;
    }

    if (doctrine === 'all_out_assault') {
      this.orderState[id] = OrderState.ATTACK;
      this.goalX[id] = enemyHqX;
      this.goalZ[id] = spreadZ * 0.85;
      return;
    }

    // Balanced doctrine: seize central objectives A/B/C; once deep in enemy territory or closer to enemy HQ, push straight onto HQ!
    const obj = this.objectives[this.lane[id] % 3];
    const dToEnemyHq = Math.hypot(enemyHqX - this.posX[id], this.posZ[id]);
    const dToObj = Math.hypot(obj.x - this.posX[id], obj.z - this.posZ[id]);
    const deepInEnemyHalf = team === 'red' ? this.posX[id] > 780 : this.posX[id] < -780;
    if (obj.owner !== team && !deepInEnemyHalf && dToObj < dToEnemyHq) {
      this.orderState[id] = OrderState.ADVANCE;
      this.goalX[id] = obj.x + (team === 'red' ? -45 : 45);
      this.goalZ[id] = obj.z + spreadZ * 0.9;
    } else if ((uType === 2 || uType === 3) && (id % 4 === 0) && !deepInEnemyHalf) {
      const goNorth = this.lane[id] === 0 || (this.lane[id] === 1 && this.rand() < 0.5);
      this.orderState[id] = goNorth ? OrderState.FLANK_NORTH : OrderState.FLANK_SOUTH;
      this.goalX[id] = enemyHqX * 0.48;
      this.goalZ[id] = goNorth ? FLANK_NORTH_Z : FLANK_SOUTH_Z;
    } else {
      this.orderState[id] = OrderState.ATTACK;
      this.goalX[id] = enemyHqX;
      this.goalZ[id] = deepInEnemyHalf ? spreadZ * 0.5 : obj.z * 0.42 + spreadZ * 0.6;
    }
  }

  private spawnProjectile(
    teamCode: number,
    uType: number,
    sx: number,
    sy: number,
    sz: number,
    tx: number,
    ty: number,
    tz: number,
    damage: number,
    splash: number,
    projSpeed: number,
    kind: number,
    airCapable: boolean,
    targetUnitId = -1,
    targetType = 0
  ): void {
    const slot = this.projCursor;
    this.projCursor = (this.projCursor + 1) % MAX_PROJECTILES;

    const dx = tx - sx;
    const dy = ty - sy;
    const dz = tz - sz;
    const dist = Math.hypot(dx, dy, dz) || 1;
    const flightTime = Math.max(0.1, Math.min(4.2, dist / projSpeed));

    this.projAlive[slot] = 1;
    this.projTeam[slot] = teamCode;
    this.projKind[slot] = kind;
    this.projX[slot] = sx;
    this.projY[slot] = sy;
    this.projZ[slot] = sz;

    const grav = kind === 4 ? 70 : uType === 5 && kind === 2 ? 95 : kind === 1 ? 18 : 0;
    this.projVx[slot] = dx / flightTime;
    this.projVz[slot] = dz / flightTime;
    this.projVy[slot] = (dy + 0.5 * grav * flightTime * flightTime) / flightTime;
    this.projLife[slot] = 0;
    this.projMaxLife[slot] = kind === 3 ? Math.max(flightTime + 1.2, 2.8) : flightTime + 0.08;
    this.projDamage[slot] = damage;
    this.projSplash[slot] = splash;
    this.projAirCapable[slot] = airCapable ? 1 : 0;
    this.projTargetId[slot] = kind === 3 ? targetUnitId : targetType === 2 ? targetUnitId : -1;
    this.projTargetType[slot] = targetType;

    this.pushEvent(SimEventType.MUZZLE_FIRE, teamCode, uType, sx, sy, sz, dx / dist, dz / dist, kind);
  }

  private fireUnitWeapon(shooterId: number, tx: number, ty: number, tz: number, isAirTarget: boolean, targetUnitId = -1, targetType = 0): void {
    const uType = this.unitType[shooterId];
    const stats = SIM_UNIT_STATS[uType];
    const sx = this.posX[shooterId];
    const sy = this.posY[shooterId] + (stats.isAir ? -1.5 : 4.2);
    const sz = this.posZ[shooterId];
    const kind =
      uType === 0 || uType === 2 ? 0 : uType === 3 ? 1 : uType === 4 ? 3 : uType === 7 ? 4 : 2;
    const teamCode = this.team[shooterId];
    const desperateBoost =
      (teamCode === TEAM_RED && this.desperateTeam === 'red') ||
      (teamCode === TEAM_BLUE && this.desperateTeam === 'blue')
        ? 1.2
        : 1.0;

    // Slight ballistic lead for moving targets (non-homing projectiles)
    let aimX = tx;
    let aimY = ty;
    let aimZ = tz;
    if (targetUnitId >= 0 && this.alive[targetUnitId] && kind !== 3) {
      const dist = Math.hypot(tx - sx, ty - sy, tz - sz);
      const tLead = Math.min(1.4, dist / stats.projectileSpeed);
      aimX += this.velX[targetUnitId] * tLead * 0.65;
      aimZ += this.velZ[targetUnitId] * tLead * 0.65;
    }

    this.spawnProjectile(
      teamCode,
      uType,
      sx,
      sy,
      sz,
      aimX,
      aimY,
      aimZ,
      stats.damage * desperateBoost,
      stats.splashRadius,
      stats.projectileSpeed,
      kind,
      uType === 4 || uType === 6 || isAirTarget,
      targetUnitId,
      targetType
    );

    if (kind === 2 && uType === 5 && this.simTime - this.lastAnticipationAt > 6.5) {
      this.lastAnticipationAt = this.simTime;
      this.pushEvent(SimEventType.ANTICIPATION_CLASH, teamCode, uType, aimX, aimY, aimZ, 1, 0, 1);
    }
  }

  private applyDamage(targetId: number, amount: number, byAntiAir = false): void {
    if (!this.alive[targetId]) return;
    this.hp[targetId] -= amount;
    this.hitFlash[targetId] = 1.0;

    const hpRatio = this.hp[targetId] / this.maxHp[targetId];
    const stats = SIM_UNIT_STATS[this.unitType[targetId]];
    if (hpRatio <= stats.retreatThreshold && hpRatio > 0 && !stats.isAir) {
      this.morale[targetId] = Math.max(0, this.morale[targetId] - 0.18);
      if (this.morale[targetId] < 0.45 && this.orderState[targetId] !== OrderState.RETREAT) {
        const team: Team = this.team[targetId] === TEAM_RED ? 'red' : 'blue';
        this.orderState[targetId] = OrderState.RETREAT;
        this.goalX[targetId] = getDefenseLineX(team, 2);
        this.goalZ[targetId] = this.posZ[targetId];
      }
    }

    if (this.hp[targetId] <= 0) {
      this.freeSlot(targetId, byAntiAir);
    }
  }

  private damageBuilding(bIdx: number, amount: number): void {
    const b = this.buildings[bIdx];
    if (!b || !b.alive) return;

    b.hp = Math.max(0, b.hp - amount);
    if (b.slot === 'hq_command') {
      if (b.team === 'red') this.redBaseHp = b.hp;
      else this.blueBaseHp = b.hp;
    }

    const ratio = b.hp / Math.max(1, b.maxHp);
    const nextStage: 0 | 1 | 2 | 3 =
      b.hp <= 0 ? 3 : ratio <= 0.4 ? 2 : ratio <= 0.75 ? 1 : 0;
    const teamCode = b.team === 'red' ? TEAM_RED : TEAM_BLUE;

    if (b.slot === 'hq_command') {
      this.pushEvent(SimEventType.HQ_HIT, teamCode, 0, b.x, b.y + 18, b.z, bIdx, 0, ratio);
    }

    if (nextStage > b.damageStage) {
      b.damageStage = nextStage;
      this.buildingsDirty = true;
      if (nextStage < 3) {
        this.pushEvent(SimEventType.BUILDING_DAMAGED, teamCode, 0, b.x, b.y + 14, b.z, bIdx, nextStage, ratio);
        this.pushEvent(SimEventType.EXPLOSION_MD, teamCode, 0, b.x, b.y + 12, b.z, 0, 0, 1.0);
      } else {
        b.alive = false;
        this.pushEvent(SimEventType.BUILDING_COLLAPSED, teamCode, 0, b.x, b.y + 16, b.z, bIdx, b.slot === 'depot' ? 1 : 0, 0);
        this.pushEvent(SimEventType.EXPLOSION_LG, teamCode, 0, b.x, b.y + 12, b.z, 0, 0, b.slot === 'depot' ? 2.2 : 1.7);

        // Fuel/ammo depots trigger a dramatic chain blast damaging nearby units!
        if (b.slot === 'depot') {
          const blastR = 115;
          const enemyG = b.team === 'red' ? this.gridGroundRed : this.gridGroundBlue;
          enemyG.queryRadius(b.x, b.z, blastR, (uid) => {
            if (!this.alive[uid]) return;
            const d = Math.hypot(this.posX[uid] - b.x, this.posZ[uid] - b.z);
            if (d <= blastR) {
              this.applyDamage(uid, 260 * (1 - d / (blastR * 1.2)));
            }
          });
        }
      }
    }
  }

  private damageHq(team: Team, amount: number): void {
    const hq = this.buildings.find((b) => b.slot === 'hq_command' && b.team === team);
    if (hq) {
      this.damageBuilding(hq.index, amount);
    } else if (team === 'red') {
      this.redBaseHp = Math.max(0, this.redBaseHp - amount);
    } else {
      this.blueBaseHp = Math.max(0, this.blueBaseHp - amount);
    }
  }

  private findClosestEnemyBuilding(teamCode: number, px: number, pz: number, maxRange: number): SimBuildingState | null {
    const enemyTeam: Team = teamCode === TEAM_RED ? 'blue' : 'red';
    let best: SimBuildingState | null = null;
    let bestEffD = maxRange;
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      if (!b.alive || b.team !== enemyTeam) continue;
      const effD = Math.max(0, Math.hypot(b.x - px, b.z - pz) - b.radius);
      if (effD <= bestEffD) {
        bestEffD = effD;
        best = b;
      }
    }
    return best;
  }

  private stepDefensiveBuildings(dt: number): void {
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      if (!b.alive) continue;
      if (b.slot !== 'bunker' && b.slot !== 'watchtower' && b.slot !== 'hq_command') continue;

      if (b.turretCooldown > 0) {
        b.turretCooldown -= dt;
        continue;
      }

      const range = b.slot === 'watchtower' ? 420 : b.slot === 'hq_command' ? 460 : 340;
      const enemyG = b.team === 'red' ? this.gridGroundBlue : this.gridGroundRed;
      const enemyA = b.team === 'red' ? this.gridAirBlue : this.gridAirRed;
      let bestId = -1;
      let bestD2 = range * range;
      let checked = 0;

      const tryTgt = (other: number) => {
        if (!this.alive[other]) return;
        const d2 = (this.posX[other] - b.x) ** 2 + (this.posZ[other] - b.z) ** 2;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestId = other;
        }
        if (++checked >= 10 && bestId !== -1) return false;
      };

      enemyG.queryRadius(b.x, b.z, range, tryTgt);
      if (bestId === -1 && (b.slot === 'watchtower' || b.slot === 'hq_command')) {
        enemyA.queryRadius(b.x, b.z, range * 1.15, tryTgt);
      }

      if (bestId !== -1) {
        const myCode = b.team === 'red' ? TEAM_RED : TEAM_BLUE;
        const isAir = this.isAir[bestId] === 1;
        this.spawnProjectile(
          myCode,
          isAir ? 4 : 2,
          b.x,
          b.y + (b.slot === 'watchtower' ? 14 : b.slot === 'hq_command' ? 18 : 7),
          b.z,
          this.posX[bestId],
          this.posY[bestId] + (isAir ? 0 : 2.5),
          this.posZ[bestId],
          b.slot === 'hq_command' ? 30 : b.slot === 'bunker' ? 18 : 14,
          isAir ? 22 : 12,
          isAir ? 440 : 330,
          isAir ? 3 : 0,
          isAir,
          bestId,
          0
        );
        b.turretCooldown = b.slot === 'hq_command' ? 0.72 : b.slot === 'bunker' ? 0.68 : 0.55;
      } else {
        b.turretCooldown = 0.25;
      }
    }
  }

  /**
   * Main fixed-step simulation tick. Zero heap allocations per frame.
   */
  public step(rawDt: number): void {
    const t0 = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, rawDt));
    this.simTime += dt;

    // 1. Rebuild per-team spatial hash grids in O(N)
    this.gridGroundRed.clear();
    this.gridGroundBlue.clear();
    this.gridAirRed.clear();
    this.gridAirBlue.clear();

    for (let i = 0; i < this.highWaterMark; i++) {
      if (!this.alive[i]) continue;
      if (this.team[i] === TEAM_RED) {
        if (this.isAir[i]) this.gridAirRed.insert(i, this.posX[i], this.posZ[i]);
        else this.gridGroundRed.insert(i, this.posX[i], this.posZ[i]);
      } else {
        if (this.isAir[i]) this.gridAirBlue.insert(i, this.posX[i], this.posZ[i]);
        else this.gridGroundBlue.insert(i, this.posX[i], this.posZ[i]);
      }
    }

    // Check desperate defense state
    const redRatio = this.redBaseHp / Math.max(1, this.redBaseMaxHp);
    const blueRatio = this.blueBaseHp / Math.max(1, this.blueBaseMaxHp);
    if (redRatio < 0.35 && redRatio > 0 && redRatio <= blueRatio) this.desperateTeam = 'red';
    else if (blueRatio < 0.35 && blueRatio > 0) this.desperateTeam = 'blue';
    else this.desperateTeam = null;

    // Defensive bunkers, watchtowers, & HQs fire back
    if (!this.holdFrontline) {
      this.stepDefensiveBuildings(dt);
    }

    // 2. Step units
    let queries = 0;
    const throttleStrider = this.activeUnits > 6000 ? 12 : this.activeUnits > 2500 ? 6 : 3;
    const frameBucket = Math.floor(this.simTime * 60) % throttleStrider;
    const hasRiver = theaterHasRiver(this.mapId);

    for (let i = 0; i < this.highWaterMark; i++) {
      if (!this.alive[i]) continue;

      const uType = this.unitType[i];
      const stats = SIM_UNIT_STATS[uType];
      const myTeam = this.team[i];
      const enemyTeam = myTeam === TEAM_RED ? TEAM_BLUE : TEAM_RED;
      const isAirUnit = this.isAir[i] === 1;

      if (this.cooldown[i] > 0) this.cooldown[i] -= dt;
      if (this.recoil[i] > 0) this.recoil[i] = Math.max(0, this.recoil[i] - dt * 5.0);
      if (this.hitFlash[i] > 0) this.hitFlash[i] = Math.max(0, this.hitFlash[i] - dt * 6.0);

      // Morale recovery during tactical retreat
      if (this.orderState[i] === OrderState.RETREAT) {
        const distRetreat = Math.hypot(this.goalX[i] - this.posX[i], this.goalZ[i] - this.posZ[i]);
        if (distRetreat < 95) {
          this.morale[i] = Math.min(1, this.morale[i] + dt * 0.25);
          this.hp[i] = Math.min(this.maxHp[i], this.hp[i] + dt * stats.maxHp * 0.08);
          if (this.morale[i] > 0.78) {
            this.assignDoctrineOrder(i, myTeam);
          }
        }
      }

      // Flanking phase transitions into attack when reaching flank apex
      if (
        this.orderState[i] === OrderState.FLANK_NORTH ||
        this.orderState[i] === OrderState.FLANK_SOUTH
      ) {
        const dGoal = Math.hypot(this.goalX[i] - this.posX[i], this.goalZ[i] - this.posZ[i]);
        if (dGoal < 160) {
          this.orderState[i] = OrderState.ATTACK;
          this.goalX[i] = myTeam === TEAM_RED ? HQ_X : -HQ_X;
          this.goalZ[i] = 0;
        }
      }

      // Phase 1: Physical gate-to-parade exit march (barracks/depot door -> parade slot facing enemy!)
      if (this.deployPhase[i] === 1) {
        const dx = this.rallyX[i] - this.posX[i];
        const dz = this.rallyZ[i] - this.posZ[i];
        const d = Math.hypot(dx, dz);
        if (d <= 16) {
          this.posX[i] = this.rallyX[i];
          this.posZ[i] = this.rallyZ[i];
          this.posY[i] = sampleTerrainHeight(this.posX[i], this.posZ[i], this.mapId);
          this.velX[i] = 0;
          this.velZ[i] = 0;
          this.targetYaw[i] = myTeam === TEAM_RED ? 0 : Math.PI;
          this.yaw[i] = this.targetYaw[i];
          this.deployPhase[i] = 0;
          if (!this.holdFrontline) {
            this.assignDoctrineOrder(i, myTeam);
          }
        } else {
          const exitSpeed = stats.speed * 1.45;
          const vx = (dx / d) * exitSpeed;
          const vz = (dz / d) * exitSpeed;
          this.velX[i] = vx;
          this.velZ[i] = vz;
          this.posX[i] += vx * dt;
          this.posZ[i] += vz * dt;
          this.posY[i] = sampleTerrainHeight(this.posX[i], this.posZ[i], this.mapId);
          this.targetYaw[i] = Math.atan2(-vz, vx);
          let diff = this.targetYaw[i] - this.yaw[i];
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          this.yaw[i] += diff * Math.min(1, dt * 10);
          this.animPhase[i] += dt * (exitSpeed * 0.55);
        }
        continue;
      }

      // Phase 2: Jet realistic Airbase runway takeoff roll & nose-up climb!
      if (uType === 7 && this.deployPhase[i] === 2) {
        if (this.holdFrontline) {
          this.posY[i] = sampleTerrainHeight(this.posX[i], this.posZ[i], this.mapId) + 1.8;
          this.pitch[i] = 0;
          continue;
        }
        const fwd = myTeam === TEAM_RED ? 1 : -1;
        const groundY = sampleTerrainHeight(this.posX[i], this.posZ[i], this.mapId);
        const speedNow = Math.min(stats.speed, Math.hypot(this.velX[i], this.velZ[i]) + dt * 115);
        this.velX[i] = fwd * speedNow;
        this.velZ[i] = 0;
        this.posX[i] += this.velX[i] * dt;
        const targetAlt = groundY + stats.cruiseAlt;
        if (speedNow >= 110) {
          // Rotate nose-up and climb smoothly off the runway!
          this.posY[i] = Math.min(targetAlt, this.posY[i] + dt * (44 + (speedNow - 110) * 0.35));
          this.pitch[i] += (0.26 - this.pitch[i]) * Math.min(1, dt * 5);
        } else {
          this.posY[i] = groundY + 1.8;
          this.pitch[i] = 0;
        }
        this.yaw[i] = fwd === 1 ? 0 : Math.PI;
        if (this.posY[i] >= targetAlt - 2) {
          this.deployPhase[i] = 0;
          this.pitch[i] = 0;
        }
        continue;
      }

      // Phase 3: Helicopter vertical spool-up & helipad lift-off!
      if (uType === 6 && this.deployPhase[i] === 3) {
        const groundY = sampleTerrainHeight(this.posX[i], this.posZ[i], this.mapId);
        if (this.holdFrontline) {
          this.posY[i] = groundY + 1.2;
          this.pitch[i] = 0;
          this.animPhase[i] += dt * 4.5;
          continue;
        }
        const targetAlt = groundY + stats.cruiseAlt;
        this.posY[i] = Math.min(targetAlt, this.posY[i] + dt * 36);
        this.pitch[i] += (-0.08 - this.pitch[i]) * Math.min(1, dt * 4);
        this.animPhase[i] += dt * 9.0;
        if (this.posY[i] >= targetAlt - 1.5) {
          this.deployPhase[i] = 0;
        }
        continue;
      }

      // Jet bombing run state machine (inbound carpet pass -> outbound turn-around)
      if (uType === 7 && !this.holdFrontline) {
        const enemyHq = getRearHqPos(myTeam === TEAM_RED ? 'blue' : 'red');
        if (this.jetPassPhase[i] === 0) {
          const dx = this.goalX[i] - this.posX[i];
          const dz = this.goalZ[i] - this.posZ[i];
          const d = Math.hypot(dx, dz) || 1;
          const desiredVx = (dx / d) * stats.speed;
          const desiredVz = (dz / d) * stats.speed;

          // Anticipation shot when lining up bombing run
          if (d < 540 && d > 360 && this.simTime - this.lastAnticipationAt > 7.5) {
            this.lastAnticipationAt = this.simTime;
            this.pushEvent(SimEventType.ANTICIPATION_CLASH, myTeam, uType, this.goalX[i], 10, this.goalZ[i], 2, 0, 1);
          }

          // Drop carpet bomb salvo over target corridor!
          if (d < 290 && this.jetSalvoLeft[i] > 0 && this.cooldown[i] <= 0) {
            const leadX = this.posX[i] + desiredVx * 0.6;
            const leadZ = this.posZ[i] + desiredVz * 0.6;
            this.spawnProjectile(
              myTeam,
              7,
              this.posX[i],
              this.posY[i] - 4,
              this.posZ[i],
              leadX + (this.rand() - 0.5) * 40,
              sampleTerrainHeight(leadX, leadZ, this.mapId),
              leadZ + (this.rand() - 0.5) * 40,
              stats.damage,
              stats.splashRadius,
              stats.projectileSpeed,
              4,
              false,
              -1,
              0
            );
            this.jetSalvoLeft[i]--;
            this.cooldown[i] = 0.3;
          }

          if (d < 130 || this.jetSalvoLeft[i] === 0) {
            this.jetPassPhase[i] = 1;
            const homeDir = myTeam === TEAM_RED ? -1 : 1;
            this.goalX[i] = homeDir * (AIRBASE_X - 160);
            this.goalZ[i] = (this.rand() - 0.5) * 860;
          }

          const damp = 1 - Math.exp(-3.6 * dt);
          this.velX[i] += (desiredVx - this.velX[i]) * damp;
          this.velZ[i] += (desiredVz - this.velZ[i]) * damp;
          this.pitch[i] += ((d < 360 ? -0.1 : 0.0) - this.pitch[i]) * Math.min(1, dt * 4);
        } else {
          // Outbound bank to reset for next bombing run
          const dx = this.goalX[i] - this.posX[i];
          const dz = this.goalZ[i] - this.posZ[i];
          const d = Math.hypot(dx, dz) || 1;
          const desiredVx = (dx / d) * stats.speed;
          const desiredVz = (dz / d) * stats.speed;
          const damp = 1 - Math.exp(-3.0 * dt);
          this.velX[i] += (desiredVx - this.velX[i]) * damp;
          this.velZ[i] += (desiredVz - this.velZ[i]) * damp;
          this.pitch[i] += (0.08 - this.pitch[i]) * Math.min(1, dt * 3);
          if (d < 200) {
            this.jetPassPhase[i] = 0;
            this.jetSalvoLeft[i] = 4;
            this.goalX[i] = enemyHq.x * (0.45 + this.rand() * 0.52);
            this.goalZ[i] = (this.rand() - 0.5) * 580;
          }
        }

        const nx = Math.max(-THEATER_HALF_W + 70, Math.min(THEATER_HALF_W - 70, this.posX[i] + this.velX[i] * dt));
        const nz = Math.max(-THEATER_HALF_D + 110, Math.min(THEATER_HALF_D - 110, this.posZ[i] + this.velZ[i] * dt));
        this.posX[i] = nx;
        this.posZ[i] = nz;
        const groundY = sampleTerrainHeight(nx, nz, this.mapId);
        this.posY[i] = Math.max(groundY + 75, groundY + stats.cruiseAlt + Math.sin(this.simTime * 1.8 + i) * 3.5);
        this.targetYaw[i] = Math.atan2(-this.velZ[i], this.velX[i]);
        let diff = this.targetYaw[i] - this.yaw[i];
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this.yaw[i] += diff * Math.min(1, dt * 6.0);
        this.animPhase[i] += dt * 4.0;
        continue;
      }

      // Target validation & bounded spatial search (respects artillery minRange!)
      let tgt = this.targetId[i];
      let targetValid =
        tgt >= 0 &&
        tgt < this.highWaterMark &&
        this.alive[tgt] === 1 &&
        this.team[tgt] === enemyTeam;
      if (targetValid && stats.minRange > 0 && uType === 5) {
        const dTgt = Math.hypot(this.posX[tgt] - this.posX[i], this.posZ[tgt] - this.posZ[i]);
        if (dTgt < stats.minRange) targetValid = false;
      }

      const shouldRescan = i % throttleStrider === frameBucket && (!targetValid || this.cooldown[i] <= 0.15);
      if (shouldRescan) {
        let bestId = -1;
        let bestEffD2 = (stats.range * 1.4) ** 2;
        const minR2 = uType === 5 ? stats.minRange * stats.minRange : 0;
        const px = this.posX[i];
        const pz = this.posZ[i];
        const searchR = Math.min(uType === 5 ? 1850 : uType === 4 ? 1240 : 880, stats.range * 1.28);
        const enemyGroundGrid = enemyTeam === TEAM_RED ? this.gridGroundRed : this.gridGroundBlue;
        const enemyAirGrid = enemyTeam === TEAM_RED ? this.gridAirRed : this.gridAirBlue;
        let checked = 0;

        const tryCandidate = (other: number) => {
          if (!this.alive[other]) return;
          const dx = this.posX[other] - px;
          const dz = this.posZ[other] - pz;
          const d2 = dx * dx + dz * dz;
          if (d2 >= minR2) {
            // Combined-arms target priority scoring!
            const oType = this.unitType[other];
            let prioWeight = 1.0;
            if (stats.antiArmor) {
              // RPG / Tank / Artillery prioritize heavy armor over single riflemen
              prioWeight = oType === 3 ? 2.4 : oType === 2 ? 1.85 : oType === 5 || oType === 4 ? 1.65 : 0.72;
            } else if (uType === 0) {
              // Infantry focuses enemy infantry & RPG screens
              prioWeight = oType <= 1 ? 1.75 : 0.8;
            } else if (stats.antiAirOnly) {
              // SAM prioritizes fast strike jets first!
              prioWeight = oType === 7 ? 2.6 : 1.4;
            }
            const effD2 = d2 / prioWeight;
            if (effD2 < bestEffD2 && d2 <= (stats.range * 1.4) ** 2) {
              bestEffD2 = effD2;
              bestId = other;
            }
          }
          checked++;
          if (checked >= 18 && bestId !== -1) return false;
        };

        if (stats.antiAirOnly) {
          queries += enemyAirGrid.queryRadius(px, pz, searchR, tryCandidate);
        } else {
          queries += enemyGroundGrid.queryRadius(px, pz, searchR, tryCandidate);
          if (bestId === -1 && (uType === 6 || uType === 0)) {
            queries += enemyAirGrid.queryRadius(px, pz, searchR * 0.78, tryCandidate);
          }
        }
        tgt = bestId;
        this.targetId[i] = bestId;
        targetValid = bestId !== -1;
      }

      const enemyHq = getRearHqPos(myTeam === TEAM_RED ? 'blue' : 'red');
      const dHq = Math.hypot(enemyHq.x - this.posX[i], enemyHq.z - this.posZ[i]);

      let desiredVx = 0;
      let desiredVz = 0;
      let inEngageRange = false;
      let crossingBridge = false;

      if (this.orderState[i] === OrderState.RETREAT) {
        const dx = this.goalX[i] - this.posX[i];
        const dz = this.goalZ[i] - this.posZ[i];
        const d = Math.hypot(dx, dz) || 1;
        if (d < 42) {
          // Regrouped at Defense Line 2 — recover morale and rejoin the fight!
          this.morale[i] = 0.8;
          this.assignDoctrineOrder(i, myTeam);
        } else {
          desiredVx = (dx / d) * stats.speed * 1.1;
          desiredVz = (dz / d) * stats.speed * 1.1;
        }
      } else if (uType === 5 && !targetValid && !this.holdFrontline) {
        // Artillery is STRICTLY STATIONARY in its fortified firing pit!
        // Only shifts back defensively if an enemy breaches minRange; otherwise fires long-range at buildings/HQ.
        const enemyG = enemyTeam === TEAM_RED ? this.gridGroundRed : this.gridGroundBlue;
        let threatId = -1;
        let threatD2 = stats.minRange * stats.minRange;
        enemyG.queryRadius(this.posX[i], this.posZ[i], stats.minRange, (other) => {
          if (!this.alive[other]) return;
          const d2 = (this.posX[other] - this.posX[i]) ** 2 + (this.posZ[other] - this.posZ[i]) ** 2;
          if (d2 < threatD2) {
            threatD2 = d2;
            threatId = other;
          }
        });
        if (threatId >= 0) {
          const backDir = myTeam === TEAM_RED ? -1 : 1;
          desiredVx = backDir * stats.speed * 0.9;
          desiredVz = (this.posZ[i] >= this.posZ[threatId] ? 1 : -1) * stats.speed * 0.25;
        } else {
          const bTgt = this.findClosestEnemyBuilding(myTeam, this.posX[i], this.posZ[i], stats.range);
          if (bTgt) {
            const db = Math.hypot(bTgt.x - this.posX[i], bTgt.z - this.posZ[i]);
            if (db >= stats.minRange) {
              inEngageRange = true;
              this.targetYaw[i] = Math.atan2(-(bTgt.z - this.posZ[i]), bTgt.x - this.posX[i]);
              if (this.cooldown[i] <= 0) {
                this.fireUnitWeapon(i, bTgt.x, bTgt.y + 8, bTgt.z, false, bTgt.index, 2);
                this.cooldown[i] = 1 / stats.fireRate;
                this.recoil[i] = 1.0;
              }
            }
          }
        }
      } else if (targetValid) {
        const dx = this.posX[tgt] - this.posX[i];
        const dz = this.posZ[tgt] - this.posZ[i];
        const dist = Math.hypot(dx, dz) || 1;

        if (dist <= stats.range && dist >= stats.minRange) {
          inEngageRange = true;
          this.targetYaw[i] = Math.atan2(-dz, dx);
          if (this.orderState[i] !== OrderState.HOLD && this.orderState[i] !== OrderState.DEFEND) {
            this.orderState[i] = OrderState.ENGAGE;
          }
          if (this.cooldown[i] <= 0 && !this.holdFrontline) {
            this.fireUnitWeapon(
              i,
              this.posX[tgt],
              this.posY[tgt] + (this.isAir[tgt] ? 0 : 2.5),
              this.posZ[tgt],
              this.isAir[tgt] === 1,
              tgt,
              0
            );
            this.cooldown[i] = 1 / stats.fireRate;
            this.recoil[i] = 1.0;
          }
          // Helicopters orbit while engaging
          if (uType === 6) {
            desiredVx = (-dz / dist) * stats.speed * 0.48;
            desiredVz = (dx / dist) * stats.speed * 0.48;
          }
        } else if (dist < stats.minRange) {
          // Back up slightly to clear minimum weapon range
          desiredVx = (-dx / dist) * stats.speed * 0.8;
          desiredVz = (-dz / dist) * stats.speed * 0.8;
        } else if (this.orderState[i] !== OrderState.HOLD && this.orderState[i] !== OrderState.DEFEND) {
          desiredVx = (dx / dist) * stats.speed;
          desiredVz = (dz / dist) * stats.speed;
        }
      } else if (!this.holdFrontline && !stats.antiAirOnly) {
        if (this.orderState[i] === OrderState.ENGAGE) {
          // Target died or moved out of sight: resume marching / attacking instead of phantom ENGAGE!
          this.assignDoctrineOrder(i, myTeam);
        }
        const bTgt = this.findClosestEnemyBuilding(myTeam, this.posX[i], this.posZ[i], stats.range + 20);
        if (bTgt) {
          inEngageRange = true;
          this.targetYaw[i] = Math.atan2(-(bTgt.z - this.posZ[i]), bTgt.x - this.posX[i]);
          if (this.cooldown[i] <= 0) {
            this.fireUnitWeapon(
              i,
              bTgt.x,
              bTgt.y + (bTgt.slot === 'hq_command' ? 14 : 7),
              bTgt.z,
              false,
              bTgt.index,
              bTgt.slot === 'hq_command' ? 1 : 2
            );
            this.cooldown[i] = 1 / stats.fireRate;
            this.recoil[i] = 1.0;
          }
        } else if (dHq <= stats.range + 85) {
          inEngageRange = true;
          this.targetYaw[i] = Math.atan2(-(enemyHq.z - this.posZ[i]), enemyHq.x - this.posX[i]);
          if (this.cooldown[i] <= 0) {
            this.fireUnitWeapon(i, enemyHq.x, 12, enemyHq.z, false, -1, 1);
            this.cooldown[i] = 1 / stats.fireRate;
            this.recoil[i] = 1.0;
          }
        } else if (this.orderState[i] !== OrderState.HOLD) {
          let gx = this.goalX[i];
          let gz = this.goalZ[i];

          // Road-following Exit -> Highway Merge waypoint strictly inside the unit's OWN base exit corridor!
          const inOwnBaseExit = myTeam === TEAM_RED ? this.posX[i] < -1250 : this.posX[i] > 1250;
          if (!isAirUnit && inOwnBaseExit) {
            const laneZ = HIGHWAY_Z[Math.max(0, Math.min(2, this.lane[i]))];
            if (Math.abs(this.posZ[i] - laneZ) > 95) {
              gx = this.posX[i] + (myTeam === TEAM_RED ? 180 : -180);
              gz = laneZ;
            }
          }

          // Strict two-stage bridge waypoint guidance for ground units crossing the river!
          if (!isAirUnit && hasRiver) {
            const rxNow = theaterRiverCenterX(this.posZ[i], this.mapId);
            const rxGoal = theaterRiverCenterX(gz, this.mapId);
            const needCross =
              (this.posX[i] < rxNow - RIVER_HALF_WIDTH + 10 && gx > rxGoal + RIVER_HALF_WIDTH - 10) ||
              (this.posX[i] > rxNow + RIVER_HALF_WIDTH - 10 && gx < rxGoal - RIVER_HALF_WIDTH + 10);

            if (needCross) {
              const bIdx = nearestBridgeIndex(this.posZ[i]);
              const bridgeZ = HIGHWAY_Z[bIdx];
              const bridgeRx = theaterRiverCenterX(bridgeZ, this.mapId);
              const hw = bIdx === 1 ? BRIDGE_HALF_WIDTH_MAIN : BRIDGE_HALF_WIDTH_SIDE;
              const side = this.posX[i] < bridgeRx ? -1 : 1;

              if (Math.abs(this.posZ[i] - bridgeZ) > hw * 0.42) {
                // Stage 1: Go cleanly to the bridge approach apron before crossing
                gx = bridgeRx + side * (RIVER_HALF_WIDTH + 44);
                gz = bridgeZ;
              } else {
                // Stage 2: Drive straight across bridge centerline to opposite exit apron
                gx = bridgeRx - side * (RIVER_HALF_WIDTH + 68);
                gz = bridgeZ;
                crossingBridge = true;
              }
            }
          }

          const dx = gx - this.posX[i];
          const dz = gz - this.posZ[i];
          const d = Math.hypot(dx, dz);
          if (d > 22) {
            // Cohesive Battle-Group March Pacing: keep armor aligned close to infantry speed while exiting own base!
            const inOwnRearMarch =
              !isAirUnit &&
              (myTeam === TEAM_RED ? this.posX[i] < -1050 : this.posX[i] > 1050) &&
              (uType === 2 || uType === 3);
            const marchSpeed = inOwnRearMarch ? Math.min(stats.speed, 40) : stats.speed;
            desiredVx = (dx / d) * marchSpeed;
            desiredVz = (dz / d) * marchSpeed;
          } else if (this.orderState[i] === OrderState.ADVANCE) {
            this.assignDoctrineOrder(i, myTeam);
          }
        }
      } else if (stats.antiAirOnly && !this.holdFrontline) {
        // SAM is STRICTLY STATIONARY — holds its fortified air defense pit guarding HQ/Airbase/Front!
        desiredVx = 0;
        desiredVz = 0;
      }

      // Bounded separation steering (suppress lateral push while crossing narrow bridges!)
      if (!isAirUnit && !crossingBridge && !stats.stationary && (!inEngageRange || this.activeUnits < 4000)) {
        const px = this.posX[i];
        const pz = this.posZ[i];
        const sepR = stats.radius * 2.4;
        const myGroundGrid = myTeam === TEAM_RED ? this.gridGroundRed : this.gridGroundBlue;
        let sepX = 0;
        let sepZ = 0;
        let neighbors = 0;
        let checked = 0;
        queries += myGroundGrid.queryRadius(px, pz, sepR, (other) => {
          if (other === i) return;
          checked++;
          const dx = px - this.posX[other];
          const dz = pz - this.posZ[other];
          const d2 = dx * dx + dz * dz;
          const minD = stats.radius + SIM_UNIT_STATS[this.unitType[other]].radius;
          if (d2 > 0.001 && d2 < minD * minD) {
            const d = Math.sqrt(d2);
            const push = (minD - d) / minD;
            sepX += (dx / d) * push * 26;
            sepZ += (dz / d) * push * 26;
            neighbors++;
            if (neighbors >= 4) return false;
          }
          if (checked >= 8) return false;
        });
        const onBridge = isOnTheaterBridge(px, pz, this.mapId);
        desiredVx += sepX;
        desiredVz += onBridge ? sepZ * 0.15 : sepZ;
      }

      // Velocity damping & integration
      const damp = 1 - Math.exp(-7.5 * dt);
      this.velX[i] += (desiredVx - this.velX[i]) * damp;
      this.velZ[i] += (desiredVz - this.velZ[i]) * damp;

      let nx = this.posX[i] + this.velX[i] * dt;
      let nz = this.posZ[i] + this.velZ[i] * dt;
      nx = Math.max(-THEATER_HALF_W + 70, Math.min(THEATER_HALF_W - 70, nx));
      nz = Math.max(-THEATER_HALF_D + 110, Math.min(THEATER_HALF_D - 110, nz));

      // Bank-slide avoidance: never freeze dead at the river bank; slide smoothly toward nearest bridge!
      if (!isAirUnit && isInTheaterRiver(nx, nz, this.mapId)) {
        const bIdx = nearestBridgeIndex(this.posZ[i]);
        const bridgeZ = HIGHWAY_Z[bIdx];
        const slideSign = bridgeZ >= this.posZ[i] ? 1 : -1;
        nx = this.posX[i];
        nz = this.posZ[i] + slideSign * stats.speed * dt * 0.9;
      }

      // Building obstacle avoidance for mobile ground units (zero walking through bunkers/HQ!)
      if (!isAirUnit && !stats.stationary) {
        const cleared = this.pushOutOfBuildings(nx, nz, stats.radius);
        nx = cleared.x;
        nz = cleared.z;
      }

      this.posX[i] = nx;
      this.posZ[i] = nz;
      if (isAirUnit) {
        const groundY = sampleTerrainHeight(nx, nz, this.mapId);
        const bob = Math.sin(this.simTime * 2.1 + i * 0.7) * 1.4;
        this.posY[i] = Math.max(groundY + 26, groundY + stats.cruiseAlt + bob);
        // Subtle forward nose-down pitch for cruising helicopters
        if (uType === 6) {
          const speedRatio = Math.min(1, Math.hypot(this.velX[i], this.velZ[i]) / Math.max(1, stats.speed));
          this.pitch[i] += ((-0.14 * speedRatio) - this.pitch[i]) * Math.min(1, dt * 5);
        }
      } else {
        this.posY[i] = sampleTerrainHeight(nx, nz, this.mapId);
      }

      const speedMag = Math.hypot(this.velX[i], this.velZ[i]);
      if (speedMag > 1.2) {
        this.targetYaw[i] = Math.atan2(-this.velZ[i], this.velX[i]);
        this.animPhase[i] += dt * (speedMag * 0.55);
      } else {
        this.animPhase[i] += dt * 1.2;
      }

      let diff = this.targetYaw[i] - this.yaw[i];
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.yaw[i] += diff * Math.min(1, dt * 7.5);
    }

    // 3. Step ballistic projectiles (homing SAM missiles, 3D splash, water splash, impact-timed HQ/building hits!)
    let activeProj = 0;
    for (let p = 0; p < MAX_PROJECTILES; p++) {
      if (!this.projAlive[p]) continue;
      this.projLife[p] += dt;
      const kind = this.projKind[p];
      const tgtId = this.projTargetId[p];
      const tgtType = this.projTargetType[p];
      let detonate = this.projLife[p] >= this.projMaxLife[p];

      // Real homing guidance for SAM anti-air missiles!
      if (kind === 3 && tgtId >= 0 && tgtId < this.highWaterMark && this.alive[tgtId]) {
        const tx = this.posX[tgtId];
        const ty = this.posY[tgtId];
        const tz = this.posZ[tgtId];
        const dx = tx - this.projX[p];
        const dy = ty - this.projY[p];
        const dz = tz - this.projZ[p];
        const d = Math.hypot(dx, dy, dz) || 1;
        const speed = 470;
        const turn = Math.min(1, dt * 14.0);
        this.projVx[p] += ((dx / d) * speed - this.projVx[p]) * turn;
        this.projVy[p] += ((dy / d) * speed - this.projVy[p]) * turn;
        this.projVz[p] += ((dz / d) * speed - this.projVz[p]) * turn;
        if (d < 26) detonate = true;
      } else {
        if (kind === 2) {
          this.projVy[p] -= 95 * dt;
        } else if (kind === 4) {
          this.projVy[p] -= 70 * dt;
        } else if (kind === 1) {
          this.projVy[p] -= 18 * dt;
        }
      }

      if (!detonate) {
        this.projX[p] += this.projVx[p] * dt;
        this.projY[p] += this.projVy[p] * dt;
        this.projZ[p] += this.projVz[p] * dt;
        const gy = sampleTerrainHeight(this.projX[p], this.projZ[p], this.mapId);
        if (this.projY[p] <= gy + 0.5 && kind !== 3) {
          this.projY[p] = gy + 0.5;
          detonate = true;
        }
      }

      if (detonate) {
        const px = this.projX[p];
        const py = this.projY[p];
        const pz = this.projZ[p];
        const dmg = this.projDamage[p];
        const rawSplash = this.projSplash[p];
        const splash = Math.max(10, rawSplash);
        const enemyTeam = this.projTeam[p] === TEAM_RED ? TEAM_BLUE : TEAM_RED;
        const airOk = this.projAirCapable[p] === 1;
        const overWater =
          kind !== 3 && hasRiver && !isOnTheaterBridge(px, pz, this.mapId) && isInTheaterRiver(px, pz, this.mapId);

        if (tgtType === 1) {
          this.damageHq(enemyTeam === TEAM_RED ? 'red' : 'blue', dmg * 0.45);
          this.pushEvent(SimEventType.EXPLOSION_MD, this.projTeam[p], kind, px, py, pz, 0, 0, 1.0);
        } else if (tgtType === 2 && tgtId >= 0 && tgtId < this.buildings.length) {
          this.damageBuilding(tgtId, dmg * 0.65);
          this.pushEvent(
            rawSplash >= 28 ? SimEventType.EXPLOSION_MD : SimEventType.EXPLOSION_SM,
            this.projTeam[p],
            kind,
            px,
            py,
            pz,
            0,
            0,
            rawSplash >= 28 ? 1.0 : 0.65
          );
        } else {
          // Real 3D splash distance filtering (prevents ground shells killing high jets & SAM killing ground soldiers!)
          const checkSplash = (other: number, isAirVictim: boolean) => {
            if (this.team[other] !== enemyTeam || !this.alive[other]) return;
            const dx = this.posX[other] - px;
            const dy = this.posY[other] - py;
            const dz = this.posZ[other] - pz;
            const d3 = Math.hypot(dx, dy * (isAirVictim ? 1.0 : 0.65), dz);
            const effSplash = isAirVictim && kind === 3 ? Math.max(36, splash * 1.35) : splash;
            if (d3 <= effSplash) {
              const falloff = 1 - (d3 / effSplash) * 0.55;
              this.applyDamage(other, dmg * falloff, kind === 3 && isAirVictim);
              if (rawSplash <= 0) return false;
            }
          };

          if (kind === 3) {
            // Pure air-burst missile: only checks enemy air grid!
            const enemyAirGrid = enemyTeam === TEAM_RED ? this.gridAirRed : this.gridAirBlue;
            queries += enemyAirGrid.queryRadius(px, pz, Math.max(36, splash * 1.35), (o) => checkSplash(o, true));
          } else {
            const enemyGroundGrid = enemyTeam === TEAM_RED ? this.gridGroundRed : this.gridGroundBlue;
            queries += enemyGroundGrid.queryRadius(px, pz, splash, (o) => checkSplash(o, false));
            if (airOk) {
              const enemyAirGrid = enemyTeam === TEAM_RED ? this.gridAirRed : this.gridAirBlue;
              queries += enemyAirGrid.queryRadius(px, pz, splash, (o) => checkSplash(o, true));
            }
          }

          if (overWater) {
            this.pushEvent(SimEventType.WATER_SPLASH, this.projTeam[p], kind, px, -1.2, pz, 0, 0, kind === 4 ? 1.5 : 1.0);
          } else if (kind === 4 || (kind === 2 && rawSplash >= 45)) {
            this.pushEvent(SimEventType.EXPLOSION_LG, this.projTeam[p], kind, px, py, pz, 0, 0, kind === 4 ? 1.65 : 1.25);
          } else if (kind === 3) {
            this.pushEvent(SimEventType.EXPLOSION_MD, this.projTeam[p], kind, px, py, pz, 1, 0, 1.15);
          } else if (kind === 1 || kind === 2) {
            this.pushEvent(SimEventType.EXPLOSION_SM, this.projTeam[p], kind, px, py, pz, 0, 0, 0.78);
          } else {
            this.pushEvent(SimEventType.HIT_SPARK, this.projTeam[p], kind, px, py, pz, 0, 0, 0.5);
          }
        }

        this.projAlive[p] = 0;
        continue;
      }

      activeProj++;
    }
    this.projectilesActive = activeProj;

    // 4. Update Objective control points (ALPHA / BRAVO / CHARLIE) + emit anticipation alerts at >=75%
    for (let o = 0; o < this.objectives.length; o++) {
      const obj = this.objectives[o];
      let redCount = 0;
      let blueCount = 0;
      this.gridGroundRed.queryRadius(obj.x, obj.z, obj.radius, (id) => {
        if (this.alive[id] && Math.hypot(this.posX[id] - obj.x, this.posZ[id] - obj.z) <= obj.radius) {
          redCount++;
        }
      });
      this.gridGroundBlue.queryRadius(obj.x, obj.z, obj.radius, (id) => {
        if (this.alive[id] && Math.hypot(this.posX[id] - obj.x, this.posZ[id] - obj.z) <= obj.radius) {
          blueCount++;
        }
      });
      if (redCount > blueCount) {
        obj.progress = Math.max(-1, obj.progress - dt * 0.14);
      } else if (blueCount > redCount) {
        obj.progress = Math.min(1, obj.progress + dt * 0.14);
      }
      if (Math.abs(obj.progress) >= 0.75 && Math.abs(obj.progress) < 0.85 && !this.objAnnounced[o]) {
        this.objAnnounced[o] = 1;
        this.pushEvent(
          SimEventType.OBJ_CAPTURING,
          obj.progress < 0 ? TEAM_RED : TEAM_BLUE,
          0,
          obj.x,
          sampleTerrainHeight(obj.x, obj.z, this.mapId) + 12,
          obj.z,
          o,
          0,
          Math.abs(obj.progress)
        );
      } else if (Math.abs(obj.progress) < 0.45) {
        this.objAnnounced[o] = 0;
      }

      if (obj.progress <= -0.85) obj.owner = 'red';
      else if (obj.progress >= 0.85) obj.owner = 'blue';
      else if (Math.abs(obj.progress) < 0.15) obj.owner = 'neutral';
    }

    // 5. Final exact recount so HUD / tests are NEVER stale by 1 tick
    this.recountAlive();

    if (this.redBaseHp <= 0) this.winner = 'blue';
    else if (this.blueBaseHp <= 0) this.winner = 'red';

    this.lastSpatialQueries = queries;
    this.lastSimStepMs = performance.now() - t0;
  }

  public getTelemetry(): SimTelemetry {
    this.tmpOrderCounts.fill(0);
    for (let i = 0; i < this.highWaterMark; i++) {
      if (!this.alive[i]) continue;
      this.tmpOrderCounts[this.orderState[i]]++;
    }
    return {
      activeUnits: this.activeUnits,
      redAlive: this.redAlive,
      blueAlive: this.blueAlive,
      redBaseHp: Math.round(this.redBaseHp),
      redBaseMaxHp: this.redBaseMaxHp,
      blueBaseHp: Math.round(this.blueBaseHp),
      blueBaseMaxHp: this.blueBaseMaxHp,
      simStepMs: this.lastSimStepMs,
      spatialQueries: this.lastSpatialQueries,
      projectilesActive: this.projectilesActive,
      orderCounts: {
        HOLD: this.tmpOrderCounts[OrderState.HOLD],
        ADVANCE: this.tmpOrderCounts[OrderState.ADVANCE],
        DEFEND: this.tmpOrderCounts[OrderState.DEFEND],
        ATTACK: this.tmpOrderCounts[OrderState.ATTACK],
        FLANK_NORTH: this.tmpOrderCounts[OrderState.FLANK_NORTH],
        FLANK_SOUTH: this.tmpOrderCounts[OrderState.FLANK_SOUTH],
        RETREAT: this.tmpOrderCounts[OrderState.RETREAT],
        ENGAGE: this.tmpOrderCounts[OrderState.ENGAGE],
        DESTROYED: this.destroyedTotal,
      },
      destroyedTotal: this.destroyedTotal,
      retreatingCount: this.tmpOrderCounts[OrderState.RETREAT],
      flankingCount:
        this.tmpOrderCounts[OrderState.FLANK_NORTH] + this.tmpOrderCounts[OrderState.FLANK_SOUTH],
    };
  }
}
