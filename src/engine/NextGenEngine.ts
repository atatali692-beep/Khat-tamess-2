import { TacticalAudioMixer } from '../game/audio';
import {
  BASE_MAX_HP,
  type BattleFeedItem,
  type GamePhase,
  type GameSettings,
  type HudSnapshot,
  type InitialArmyPreset,
  type MapId,
  type MatchStats,
  type MegaAlert,
  type SpawnCommand,
  type Team,
  UNIT_SPECS,
  type UnitType,
} from '../game/types';
import {
  getBoundAssetsForEngine,
  unbindUnit,
} from './assets/assetLibraryDb';
import type { UnitAssetManifestEntry } from './assets/assetRegistry';
import type { AssetSlotId, BuildingSlotId } from './assets/discoveryTypes';
import {
  fetchProjectManifest,
  removeSlotFromProjectFiles,
} from './assets/projectSync';
import {
  InstancedBattleRenderer,
  type NextGenCameraPreset,
} from './rendering/instancedRenderer';
import {
  BUILDING_SLOT_ORDER,
  type BuildingSlotManifestEntry,
} from './rendering/theaterEnvironment';
import { MilitarySimulation } from './simulation/militarySim';
import {
  INDEX_TO_UNIT_TYPE,
  type BattleDoctrine,
  type BenchmarkReport,
  type RenderTelemetry,
  type SimEventData,
  SimEventType,
  type SimTelemetry,
  TEAM_RED,
} from './simulation/types';

export interface NextGenEngineCallbacks {
  onHudUpdate: (snapshot: HudSnapshot) => void;
  onStatsChange: (stats: MatchStats) => void;
  onTelemetry?: (
    sim: SimTelemetry,
    render: RenderTelemetry,
    assetManifest: UnitAssetManifestEntry[],
    buildingManifest: BuildingSlotManifestEntry[]
  ) => void;
  onBenchmarkProgress?: (active: boolean, progressPct: number, report: BenchmarkReport | null) => void;
  onRadarUpdate?: (radar: {
    mapId: MapId;
    units: { x: number; z: number; team: Team; air: boolean; heavy: boolean }[];
    camX: number;
    camZ: number;
    hotX: number;
    hotZ: number;
  }) => void;
  onDirectorLabel?: (label: string | null) => void;
  onWebglLost?: () => void;
  getViewerCount: () => number;
}

const BENCHMARK_FRAMES = 90;

interface ReserveOrder {
  unit: UnitType;
  count: number;
  sender: string;
}

interface StaggeredWaveOrder {
  team: Team;
  delayLeft: number;
  sender: string;
  label: string;
  units: { unit: UnitType; count: number }[];
  focusUnit: UnitType;
}

export class NextGenMilitaryEngine {
  private readonly sim: MilitarySimulation;
  private readonly renderer: InstancedBattleRenderer;
  private readonly audio: TacticalAudioMixer;
  private readonly callbacks: NextGenEngineCallbacks;

  private settings: GameSettings;
  private stats: MatchStats;
  private phase: GamePhase = 'LOBBY';
  private paused = false;
  private roundSeconds = 0;
  private prepCountdown = 120;
  private prepDuration = 120;
  private restartCountdown = 0;
  private feed: BattleFeedItem[] = [];
  private nextFeedId = 1;
  private contribRed = new Map<string, { score: number; avatarUrl?: string }>();
  private contribBlue = new Map<string, { score: number; avatarUrl?: string }>();

  // Loop management
  private running = false;
  private frameId = 0;
  private lastTs = 0;
  private hudTimer = 0;
  private telemetryTimer = 0;
  private victoryTimer = 0;

  // Live measurable benchmark state (Rule #9)
  private benchActive = false;
  private benchTarget = 0;
  private benchActual = 0;
  private benchFrameTimes: number[] = [];
  private benchSimSum = 0;
  private benchRenderSum = 0;
  private benchCallsSum = 0;
  private benchTrisSum = 0;
  private benchCulledPctSum = 0;
  private benchLod0Sum = 0;
  private benchLod1Sum = 0;
  private benchLod2Sum = 0;
  private benchStartMs = 0;
  private lastBenchmarkReport: BenchmarkReport | null = null;

  // Proximity-throttled combat audio cooldowns (prevents audio clipping in huge battles)
  private readonly audioCooldowns = new Map<string, number>();
  private lastDesperateTeam: Team | null = null;
  private activeMegaAlert: MegaAlert | null = null;
  private nextAlertId = 1;

  // Real visible reserve queues (enforces maxActiveUnits cleanly with 1:1 exact reporting)
  private redReserveQueue: ReserveOrder[] = [];
  private blueReserveQueue: ReserveOrder[] = [];
  private redReserveTimer = 0;
  private blueReserveTimer = 0;
  private staggeredWaves: StaggeredWaveOrder[] = [];

  constructor(
    mount: HTMLElement,
    settings: GameSettings,
    stats: MatchStats,
    audio: TacticalAudioMixer,
    callbacks: NextGenEngineCallbacks
  ) {
    this.settings = settings;
    this.stats = { ...stats };
    this.audio = audio;
    this.callbacks = callbacks;

    this.sim = new MilitarySimulation({
      mapId: settings.mapId,
      redBaseMaxHp: BASE_MAX_HP,
      blueBaseMaxHp: BASE_MAX_HP,
    });
    this.prepDuration = Math.max(60, settings.prepSeconds || 120);
    this.prepCountdown = this.prepDuration;
    this.sim.holdFrontline = true;
    this.sim.seedInitialArmy(settings.initialArmyPreset ?? 'small');

    this.renderer = new InstancedBattleRenderer(
      mount,
      settings.mapId,
      settings.lightingMode,
      () => this.emitTelemetry(),
      {
        onDirectorLabel: (label) => this.callbacks.onDirectorLabel?.(label),
        onWebglLost: () => this.callbacks.onWebglLost?.(),
      }
    );
    this.renderer.setStagingMode(true);
    this.renderer.setCameraPreset('director');
  }

  public start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTs = performance.now();
    this.emitHud();
    this.emitTelemetry();
    void this.restoreSavedAssetsFromDb();
    this.tick();
  }

  private async restoreSavedAssetsFromDb(): Promise<void> {
    const loadedAssetBySlot = new Map<AssetSlotId, string>();
    const loadedAssetSavedAt = new Map<AssetSlotId, number>();

    // 1. First load models committed to the project / GitHub (/assets-manifest.json -> /models/<slot>.glb)
    try {
      const manifest = await fetchProjectManifest();
      if (this.running && manifest?.slots) {
        const entries = Object.values(manifest.slots);
        for (const entry of entries) {
          if (!this.running || !entry?.localGlbPath) continue;
          try {
            const bust = entry.savedAt || Date.now();
            const res = await fetch(`${entry.localGlbPath}?v=${bust}`, { cache: 'no-store' });
            if (!res.ok) continue;
            const buf = await res.arrayBuffer();
            const meta = {
              fileName: `${entry.name}.glb`,
              assetId: entry.id,
              source: entry.source,
              licenseLabel: entry.licenseLabel,
            };
            if (BUILDING_SLOT_ORDER.includes(entry.slot as BuildingSlotId)) {
              await this.renderer.environment.loadSlotGlbBuffer(
                entry.slot as BuildingSlotId,
                buf,
                meta
              );
            } else {
              await this.renderer.assets.loadGlbFromBuffer(
                entry.slot as UnitType,
                buf,
                meta
              );
            }
            loadedAssetBySlot.set(entry.slot, entry.id);
            loadedAssetSavedAt.set(entry.slot, entry.savedAt ?? 0);
          } catch {
            // Skip broken/missing entry and try IndexedDB fallback
          }
        }
      }
    } catch {
      // No project manifest yet
    }

    // 2. Load ONLY missing or strictly newer browser-local IndexedDB bindings.
    //    Auto-unbind stale superseded entries (e.g. old mint-restored-sam radar plane!) so they NEVER overwrite project files again.
    try {
      const bindings = await getBoundAssetsForEngine();
      if (!this.running || bindings.length === 0) {
        this.emitTelemetry();
        return;
      }
      for (const { unitType, asset } of bindings) {
        if (!this.running) return;
        const manifestId = loadedAssetBySlot.get(unitType);
        const manifestSavedAt = loadedAssetSavedAt.get(unitType) ?? 0;
        if (manifestId !== undefined) {
          const isSameAsset = manifestId === asset.id;
          const isStaleLegacySam = unitType === 'sam' && asset.id === 'mint-restored-sam';
          const isOlderOrEqual = (asset.savedAt ?? 0) <= manifestSavedAt;
          if (isSameAsset) {
            continue;
          }
          if (isStaleLegacySam || isOlderOrEqual) {
            void unbindUnit(unitType).catch(() => {});
            continue;
          }
        }
        const meta = {
          fileName: `${asset.name}.glb`,
          assetId: asset.id,
          source: asset.source,
          licenseLabel: asset.licenseLabel,
        };
        if (BUILDING_SLOT_ORDER.includes(unitType as BuildingSlotId)) {
          await this.renderer.environment.loadSlotGlbBuffer(
            unitType as BuildingSlotId,
            asset.glbBuffer,
            meta
          );
        } else {
          await this.renderer.assets.loadGlbFromBuffer(
            unitType as UnitType,
            asset.glbBuffer,
            meta
          );
        }
      }
      this.emitTelemetry();
    } catch {
      if (loadedAssetBySlot.size > 0) this.emitTelemetry();
    }
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (!this.running) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private tick = (): void => {
    if (!this.running) return;
    const now = performance.now();
    const rawDt = Math.max(0.001, (now - this.lastTs) * 0.001);
    const dt = Math.min(0.05, rawDt);
    this.lastTs = now;

    if (!this.paused) {
      if (this.phase === 'LOBBY') {
        // Hold armies in neat formation while host selects 1/2/3 min prep timer or starts live
      } else if (this.phase === 'PREP_STAGING') {
        this.prepCountdown = Math.max(0, this.prepCountdown - dt);
        if (this.prepCountdown <= 0) {
          this.startBattleNow();
        }
      } else if (this.phase === 'VICTORY_COUNTDOWN') {
        this.victoryTimer = Math.max(0, this.victoryTimer - dt);
        this.restartCountdown = Math.ceil(this.victoryTimer);
        if (this.victoryTimer <= 0) {
          this.restartRound(true);
        }
      } else {
        this.roundSeconds += dt;
      }

      this.drainStaggeredWaves(dt);
      this.drainReserves(dt);
      this.sim.step(dt);

      // Drain unified zero-GC event ring buffer into VFX, Smart Director, & Audio!
      this.sim.drainEvents((ev) => {
        this.renderer.handleSimEvent(ev);
        this.dispatchCombatAudio(ev, now);
      });

      if (this.sim.desperateTeam && this.sim.desperateTeam !== this.lastDesperateTeam) {
        this.audio.play('alarm');
      }
      this.lastDesperateTeam = this.sim.desperateTeam;
      if (this.sim.desperateTeam !== null && this.phase === 'BATTLE') {
        this.phase = 'DESPERATE_DEFENSE';
      } else if (this.sim.desperateTeam === null && this.phase === 'DESPERATE_DEFENSE') {
        this.phase = 'BATTLE';
      }

      if (this.sim.winner && this.phase !== 'VICTORY_COUNTDOWN') {
        if (this.sim.winner === 'red') this.stats.redWins++;
        else this.stats.blueWins++;
        this.callbacks.onStatsChange({ ...this.stats });
        this.phase = 'VICTORY_COUNTDOWN';
        this.victoryTimer = Math.max(3, this.settings.roundRestartSeconds);
        this.restartCountdown = Math.ceil(this.victoryTimer);
        this.audio.play('victory');
      }
    }

    try {
      this.renderer.renderFrame(this.sim, dt);
    } catch (err) {
      console.error('[NextGenEngine] Render frame error:', err);
    }

    // Record genuine benchmark telemetry if a stress test is running
    if (this.benchActive) {
      this.recordBenchmarkSample(rawDt * 1000);
    }

    this.hudTimer += rawDt;
    if (this.hudTimer >= 0.25) {
      this.hudTimer = 0;
      this.emitHud();
    }

    this.telemetryTimer += rawDt;
    if (this.telemetryTimer >= 0.4) {
      this.telemetryTimer = 0;
      this.emitTelemetry();
    }

    if (this.renderer.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  private recordBenchmarkSample(frameMs: number): void {
    const rt = this.renderer.telemetry;
    const total = Math.max(1, this.sim.activeUnits);
    this.benchFrameTimes.push(frameMs);
    this.benchSimSum += this.sim.lastSimStepMs;
    this.benchRenderSum += rt.renderCpuMs;
    this.benchCallsSum += rt.drawCalls;
    this.benchTrisSum += rt.triangles;
    this.benchCulledPctSum += (rt.culledCount / total) * 100;
    this.benchLod0Sum += rt.lod0Count;
    this.benchLod1Sum += rt.lod1Count;
    this.benchLod2Sum += rt.lod2Count;

    const pct = Math.min(100, Math.round((this.benchFrameTimes.length / BENCHMARK_FRAMES) * 100));
    if (this.benchFrameTimes.length >= BENCHMARK_FRAMES) {
      const sorted = [...this.benchFrameTimes].sort((a, b) => a - b);
      const n = sorted.length;
      const avgFrame = sorted.reduce((acc, v) => acc + v, 0) / n;
      const p95 = sorted[Math.min(n - 1, Math.floor(n * 0.95))];
      const report: BenchmarkReport = {
        targetUnits: this.benchTarget,
        actualUnits: this.benchActual,
        durationSec: Number(((performance.now() - this.benchStartMs) / 1000).toFixed(2)),
        samples: n,
        avgFps: Number((1000 / Math.max(0.1, avgFrame)).toFixed(1)),
        p95FrameMs: Number(p95.toFixed(2)),
        avgSimMs: Number((this.benchSimSum / n).toFixed(2)),
        avgRenderMs: Number((this.benchRenderSum / n).toFixed(2)),
        avgDrawCalls: Math.round(this.benchCallsSum / n),
        avgTriangles: Math.round(this.benchTrisSum / n),
        avgCulledPct: Number((this.benchCulledPctSum / n).toFixed(1)),
        lod0Avg: Math.round(this.benchLod0Sum / n),
        lod1Avg: Math.round(this.benchLod1Sum / n),
        lod2Avg: Math.round(this.benchLod2Sum / n),
        isSoftwareGl: this.renderer.isSoftwareGl,
        timestamp: Date.now(),
      };
      this.benchActive = false;
      this.lastBenchmarkReport = report;
      this.callbacks.onBenchmarkProgress?.(false, 100, report);
    } else if (this.benchFrameTimes.length % 5 === 0) {
      this.callbacks.onBenchmarkProgress?.(true, pct, this.lastBenchmarkReport);
    }
  }

  public runBenchmark(targetUnits: number): void {
    this.paused = false;
    this.phase = 'BATTLE';
    this.benchTarget = targetUnits;
    this.benchActual = this.sim.seedBenchmarkBattle(targetUnits);
    this.benchFrameTimes = [];
    this.benchSimSum = 0;
    this.benchRenderSum = 0;
    this.benchCallsSum = 0;
    this.benchTrisSum = 0;
    this.benchCulledPctSum = 0;
    this.benchLod0Sum = 0;
    this.benchLod1Sum = 0;
    this.benchLod2Sum = 0;
    this.benchStartMs = performance.now();
    this.benchActive = true;
    this.renderer.clearBattlefieldEffects();
    this.renderer.setCameraPreset('overview');
    this.callbacks.onBenchmarkProgress?.(true, 0, this.lastBenchmarkReport);
    this.emitHud();
    this.emitTelemetry();
  }

  private playAudioThrottled(key: string, cooldownMs: number, nowMs: number, maxDist: number, x: number, y: number, z: number): void {
    const prev = this.audioCooldowns.get(key) ?? 0;
    if (nowMs - prev < cooldownMs) return;
    const cam = this.renderer.camera.position;
    const dist = Math.hypot(cam.x - x, cam.y - y, cam.z - z);
    if (dist > maxDist) return;
    this.audioCooldowns.set(key, nowMs);
    const target = this.renderer.controls.target;
    const pan = Math.max(-0.85, Math.min(0.85, (x - target.x) / 650));
    this.audio.play(key as Parameters<TacticalAudioMixer['play']>[0], pan);
  }

  private dispatchCombatAudio(ev: Readonly<SimEventData>, nowMs: number): void {
    switch (ev.type) {
      case SimEventType.MUZZLE_FIRE: {
        const u = ev.unitType;
        if (u === 0) this.playAudioThrottled('rifle', 110, nowMs, 780, ev.x, ev.y, ev.z);
        else if (u === 1) this.playAudioThrottled('rpg', 260, nowMs, 1100, ev.x, ev.y, ev.z);
        else if (u === 2) this.playAudioThrottled('mg', 135, nowMs, 980, ev.x, ev.y, ev.z);
        else if (u === 3) this.playAudioThrottled('cannon', 280, nowMs, 1450, ev.x, ev.y, ev.z);
        else if (u === 4) this.playAudioThrottled('sam', 340, nowMs, 1900, ev.x, ev.y, ev.z);
        else if (u === 5) this.playAudioThrottled('mlrs', 360, nowMs, 1900, ev.x, ev.y, ev.z);
        else if (u === 6) this.playAudioThrottled('heli', 480, nowMs, 1400, ev.x, ev.y, ev.z);
        else if (u === 7) this.playAudioThrottled('jet', 650, nowMs, 2200, ev.x, ev.y, ev.z);
        break;
      }
      case SimEventType.EXPLOSION_SM:
        this.playAudioThrottled('explosion_sm', 160, nowMs, 1250, ev.x, ev.y, ev.z);
        break;
      case SimEventType.EXPLOSION_MD:
      case SimEventType.EXPLOSION_LG:
      case SimEventType.AIR_INTERCEPT:
        this.playAudioThrottled('explosion_lg', 240, nowMs, 2200, ev.x, ev.y, ev.z);
        break;
      case SimEventType.WATER_SPLASH:
        this.playAudioThrottled('water_splash', 260, nowMs, 1500, ev.x, ev.y, ev.z);
        break;
      case SimEventType.BUILDING_COLLAPSED:
        this.playAudioThrottled('rubble', 400, nowMs, 2800, ev.x, ev.y, ev.z);
        break;
      case SimEventType.HQ_HIT:
        this.playAudioThrottled('alarm', 5200, nowMs, 3800, ev.x, ev.y, ev.z);
        break;
      default:
        break;
    }
  }

  public async loadCustomGlb(unit: UnitType, file: File): Promise<UnitAssetManifestEntry> {
    const res = await this.renderer.assets.loadGlbFromFile(unit, file);
    this.emitTelemetry();
    return res;
  }

  public async loadAssetBuffer(
    slot: AssetSlotId,
    buffer: ArrayBuffer,
    meta: { fileName: string; assetId?: string; source?: string; licenseLabel?: string }
  ): Promise<void> {
    if (BUILDING_SLOT_ORDER.includes(slot as BuildingSlotId)) {
      await this.renderer.environment.loadSlotGlbBuffer(slot as BuildingSlotId, buffer, meta);
    } else {
      await this.renderer.assets.loadGlbFromBuffer(slot as UnitType, buffer, meta);
    }
    this.emitTelemetry();
  }

  public async clearCustomAsset(slot: AssetSlotId): Promise<void> {
    try {
      await unbindUnit(slot);
    } catch {
      // ignore storage error
    }
    void removeSlotFromProjectFiles(slot);
    if (BUILDING_SLOT_ORDER.includes(slot as BuildingSlotId)) {
      this.renderer.environment.clearSlot(slot as BuildingSlotId);
    } else {
      this.renderer.assets.clearCustomModel(slot as UnitType);
    }
    this.emitTelemetry();
  }

  public rotateUnit90(unit: UnitType): number {
    const deg = this.renderer.assets.rotateUnit90(unit);
    this.emitTelemetry();
    return deg;
  }

  public getAssetManifest(): UnitAssetManifestEntry[] {
    return this.renderer.assets.getManifest();
  }

  public getBuildingManifest(): BuildingSlotManifestEntry[] {
    return this.renderer.environment.getManifest();
  }

  public setDoctrine(team: Team, doctrine: BattleDoctrine): void {
    this.sim.setDoctrine(team, doctrine);
    this.emitTelemetry();
  }

  public setCameraPreset(preset: NextGenCameraPreset): void {
    this.renderer.setCameraPreset(preset);
  }

  public panCameraToWorld(wx: number, wz: number): void {
    this.renderer.panCameraToWorld(wx, wz);
  }

  private getTeamUnitCap(): number {
    return Math.max(20, Math.floor((this.settings.maxActiveUnits || 400) * 0.5));
  }

  private getReserveCount(team: Team): number {
    const q = team === 'red' ? this.redReserveQueue : this.blueReserveQueue;
    let sum = 0;
    for (let i = 0; i < q.length; i++) sum += q[i].count;
    return sum;
  }

  private getTeamDeployInterval(team: Team): number {
    // Destroying enemy barracks & supply depots visibly slows reserve reinforcement tempo!
    const status = this.sim.getTeamBuildingStatus(team);
    const infraScore = status.barracks * 1.0 + status.depots * 0.7;
    if (infraScore >= 4.5) return 0.55;
    if (infraScore >= 3.0) return 0.75;
    if (infraScore >= 1.5) return 1.1;
    if (infraScore > 0) return 1.55;
    return 2.15;
  }

  private spawnWithTeamCap(
    team: Team,
    unit: UnitType,
    requestedCount: number,
    sender: string
  ): { spawned: number; queued: number; squadId: number; x: number; y: number; z: number } {
    const cap = this.getTeamUnitCap();
    const alive = team === 'red' ? this.sim.redAlive : this.sim.blueAlive;
    const room = Math.max(0, cap - alive);
    const toSpawn = Math.min(requestedCount, room);
    const spawned = toSpawn > 0 ? this.sim.spawnSquad(team, unit, toSpawn) : 0;
    const queued = Math.max(0, requestedCount - spawned);
    if (queued > 0) {
      const q = team === 'red' ? this.redReserveQueue : this.blueReserveQueue;
      q.push({ unit, count: queued, sender });
    }
    return {
      spawned,
      queued,
      squadId: this.sim.lastSpawnSquadId,
      x: this.sim.lastSpawnX,
      y: this.sim.lastSpawnY,
      z: this.sim.lastSpawnZ,
    };
  }

  private drainReserves(dt: number): void {
    const drainTeam = (team: Team, queue: ReserveOrder[], timer: number): number => {
      if (queue.length === 0) return 0;
      const alive = team === 'red' ? this.sim.redAlive : this.sim.blueAlive;
      const cap = this.getTeamUnitCap();
      if (alive >= cap) return 0;
      const nextTimer = timer + dt;
      const interval = this.getTeamDeployInterval(team);
      if (nextTimer < interval) return nextTimer;

      const order = queue[0];
      const targetBatch = order.unit === 'infantry' || order.unit === 'rpg' ? 10 : 3;
      const room = cap - alive;
      // Wait briefly to release a crisp cohesive platoon row (instead of trickling 1-2 units!),
      // unless queue holds fewer units or wait exceeded 2.8x interval.
      const minNeeded = Math.min(order.count, targetBatch);
      if (room < minNeeded && nextTimer < interval * 2.8) {
        return nextTimer;
      }
      const deployNow = Math.min(order.count, targetBatch, room);
      if (deployNow > 0) {
        const actual = this.sim.spawnSquad(team, order.unit, deployNow);
        order.count -= actual;
        if (order.count <= 0) {
          queue.shift();
        }
        if (actual > 0) {
          this.renderer.notifyDirectorSpawn(team, order.unit, actual, `${order.sender} (احتياط)`, {
            squadId: this.sim.lastSpawnSquadId,
            x: this.sim.lastSpawnX,
            y: this.sim.lastSpawnY,
            z: this.sim.lastSpawnZ,
          });
        }
      }
      return 0;
    };

    this.redReserveTimer = drainTeam('red', this.redReserveQueue, this.redReserveTimer);
    this.blueReserveTimer = drainTeam('blue', this.blueReserveQueue, this.blueReserveTimer);
  }

  private drainStaggeredWaves(dt: number): void {
    if (this.staggeredWaves.length === 0) return;
    for (let i = this.staggeredWaves.length - 1; i >= 0; i--) {
      const wave = this.staggeredWaves[i];
      wave.delayLeft -= dt;
      if (wave.delayLeft > 0) continue;
      this.staggeredWaves.splice(i, 1);

      let totalSpawned = 0;
      let totalQueued = 0;
      let focus = { squadId: -1, x: 0, y: 0, z: 0 };
      for (const entry of wave.units) {
        const r = this.spawnWithTeamCap(wave.team, entry.unit, entry.count, wave.sender);
        totalSpawned += r.spawned;
        totalQueued += r.queued;
        if (r.spawned > 0 && (entry.unit === wave.focusUnit || focus.squadId < 0)) {
          focus = { squadId: r.squadId, x: r.x, y: r.y, z: r.z };
        }
      }
      const teamAr = wave.team === 'red' ? 'الأحمر' : 'الأزرق';
      const detail =
        totalQueued > 0
          ? `${totalSpawned} نزلوا + ${totalQueued} احتياط`
          : `${totalSpawned} وحدة نزلت`;
      this.feed.unshift({
        id: this.nextFeedId++,
        team: wave.team,
        unit: wave.focusUnit,
        count: totalSpawned,
        sender: wave.sender,
        text: `${wave.label} (${teamAr}): ${detail}`,
        timestamp: Date.now(),
        isMajor: true,
      });
      if (this.feed.length > 8) this.feed.length = 8;
      if (totalSpawned > 0 && focus.squadId >= 0) {
        this.renderer.notifyDirectorSpawn(wave.team, wave.focusUnit, totalSpawned, wave.sender, focus);
      }
    }
  }

  // === Standard engine interface compatibility with App.tsx & TikTokBridgeAdapter ===
  public enqueueSpawn(cmd: SpawnCommand): void {
    const spec = UNIT_SPECS[cmd.unit];
    const requestedCount = Math.max(1, cmd.count * spec.spawnCount);
    const res = this.spawnWithTeamCap(cmd.team, cmd.unit, requestedCount, cmd.sender);

    const map = cmd.team === 'red' ? this.contribRed : this.contribBlue;
    const prev = map.get(cmd.sender) ?? { score: 0, avatarUrl: cmd.avatarUrl };
    prev.score += (cmd.coins ?? spec.coinWeight) * cmd.count;
    if (cmd.avatarUrl) prev.avatarUrl = cmd.avatarUrl;
    map.set(cmd.sender, prev);

    const feedText =
      res.spawned === 0
        ? `${cmd.sender}: ${res.queued}× ${spec.shortAr} في الاحتياط (المعركة ممتلئة)`
        : res.queued > 0
        ? `${cmd.sender} أنزل ${res.spawned}× ${spec.shortAr} (+${res.queued} احتياط)`
        : `${cmd.sender} أنزل ${res.spawned}× ${spec.shortAr}`;

    this.feed.unshift({
      id: this.nextFeedId++,
      team: cmd.team,
      unit: cmd.unit,
      count: res.spawned,
      sender: cmd.sender,
      text: feedText,
      timestamp: Date.now(),
      isMajor: spec.coinWeight >= 40,
    });
    if (this.feed.length > 8) this.feed.length = 8;

    const isHeavy =
      cmd.unit === 'tank' ||
      cmd.unit === 'sam' ||
      cmd.unit === 'artillery' ||
      cmd.unit === 'heli' ||
      cmd.unit === 'jet';
    if (isHeavy) {
      this.activeMegaAlert = {
        id: this.nextAlertId++,
        team: cmd.team,
        sender: cmd.sender,
        unitLabel:
          res.queued > 0
            ? `${res.spawned}× ${spec.shortAr} (+${res.queued} احتياط)`
            : `${res.spawned}× ${spec.shortAr}`,
        giftName: cmd.giftName,
        avatarUrl: cmd.avatarUrl,
        expiresAt: Date.now() + 3400,
      };
      this.audio.play('mega_alert');
    } else {
      this.audio.play('spawn');
    }

    if (res.spawned > 0) {
      this.renderer.notifyDirectorSpawn(cmd.team, cmd.unit, res.spawned, cmd.sender, {
        squadId: res.squadId,
        x: res.x,
        y: res.y,
        z: res.z,
      });
    }
  }

  public triggerStressWave(team: Team): void {
    const teamAr = team === 'red' ? 'الأحمر' : 'الأزرق';

    // Organized 3-echelon staggered wave: vanguard immediate, armor +2.4s, air/artillery +4.8s
    let wave1Spawned = 0;
    let wave1Queued = 0;
    let focus = { squadId: -1, x: 0, y: 0, z: 0 };
    const wave1Units: { unit: UnitType; count: number }[] = [
      { unit: 'infantry', count: 20 },
      { unit: 'rpg', count: 6 },
      { unit: 'apc', count: 3 },
      { unit: 'tank', count: 3 },
    ];
    for (const entry of wave1Units) {
      const r = this.spawnWithTeamCap(team, entry.unit, entry.count, 'هجوم شامل');
      wave1Spawned += r.spawned;
      wave1Queued += r.queued;
      if (r.spawned > 0 && (entry.unit === 'tank' || focus.squadId < 0)) {
        focus = { squadId: r.squadId, x: r.x, y: r.y, z: r.z };
      }
    }

    this.staggeredWaves.push(
      {
        team,
        delayLeft: 2.4,
        sender: 'الموجة الثانية',
        label: 'تعزيزات مدرّعة (النسق 2)',
        focusUnit: 'tank',
        units: [
          { unit: 'infantry', count: 20 },
          { unit: 'rpg', count: 6 },
          { unit: 'apc', count: 3 },
          { unit: 'tank', count: 3 },
        ],
      },
      {
        team,
        delayLeft: 4.8,
        sender: 'الدعم الجوي والمدفعي',
        label: 'إسناد جوي ومدفعي (النسق 3)',
        focusUnit: 'jet',
        units: [
          { unit: 'sam', count: 2 },
          { unit: 'artillery', count: 3 },
          { unit: 'heli', count: 3 },
          { unit: 'jet', count: 2 },
        ],
      }
    );

    const w1Detail =
      wave1Queued > 0
        ? `نزل ${wave1Spawned} + ${wave1Queued} احتياط`
        : `نزل ${wave1Spawned} وحدة`;
    this.feed.unshift({
      id: this.nextFeedId++,
      team,
      unit: 'tank',
      count: wave1Spawned,
      sender: 'هجوم شامل',
      text: `هجوم شامل ${teamAr} — النسق 1 (${w1Detail})، نسقان إضافيان في الطريق!`,
      timestamp: Date.now(),
      isMajor: true,
    });
    if (this.feed.length > 8) this.feed.length = 8;

    this.activeMegaAlert = {
      id: this.nextAlertId++,
      team,
      sender: `القيادة ${teamAr}`,
      unitLabel: `هجوم شامل على 3 موجات (${wave1Spawned} الآن + تعزيزات)`,
      expiresAt: Date.now() + 3800,
    };
    this.audio.play('mega_alert');
    if (wave1Spawned > 0 && focus.squadId >= 0) {
      this.renderer.notifyDirectorSpawn(team, 'tank', wave1Spawned, 'هجوم شامل', focus);
    }
    this.emitHud();
  }

  public setMap(mapId: MapId): void {
    this.settings = { ...this.settings, mapId };
    this.sim.setMap(mapId);
    this.renderer.clearBattlefieldEffects();
    this.renderer.rebuildTerrain(mapId);
  }

  public updateSettings(next: GameSettings): void {
    const mapChanged = next.mapId !== this.settings.mapId;
    const lightChanged = next.lightingMode !== this.settings.lightingMode;
    this.settings = next;
    this.audio.configure(next.volume, next.muted, next.musicVolume, next.musicMuted);
    if (mapChanged) this.setMap(next.mapId);
    if (lightChanged) this.renderer.applyLighting(next.lightingMode);
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
  }

  public startPrep(seconds: number): void {
    const dur = Math.max(10, Math.min(600, seconds || this.settings.prepSeconds || 120));
    this.phase = 'PREP_STAGING';
    this.prepDuration = dur;
    this.prepCountdown = dur;
    this.sim.holdFrontline = true;
    this.renderer.setStagingMode(true);
    this.audio.play('mega_alert');
    this.emitHud();
  }

  public startBattleNow(): void {
    this.phase = 'BATTLE';
    this.prepCountdown = 0;
    this.sim.releaseFrontline();
    this.renderer.setStagingMode(false);
    this.renderer.notifyBattleStart();
    this.audio.play('battle_start');
    this.emitHud();
  }

  public setInitialArmyPreset(preset: InitialArmyPreset): void {
    this.settings = { ...this.settings, initialArmyPreset: preset };
    if (this.phase === 'LOBBY' || this.phase === 'PREP_STAGING') {
      this.redReserveQueue = [];
      this.blueReserveQueue = [];
      this.staggeredWaves = [];
      this.redReserveTimer = 0;
      this.blueReserveTimer = 0;
      this.sim.holdFrontline = true;
      this.sim.seedInitialArmy(preset);
      this.renderer.clearBattlefieldEffects();
      this.emitHud();
      this.emitTelemetry();
    }
  }

  public restartRound(autoPrep = false): void {
    this.benchActive = false;
    this.redReserveQueue = [];
    this.blueReserveQueue = [];
    this.staggeredWaves = [];
    this.redReserveTimer = 0;
    this.blueReserveTimer = 0;
    this.stats.roundNumber++;
    this.callbacks.onStatsChange({ ...this.stats });
    this.roundSeconds = 0;
    this.sim.seedInitialArmy(this.settings.initialArmyPreset ?? 'small');
    this.lastDesperateTeam = null;
    this.activeMegaAlert = null;
    this.renderer.clearBattlefieldEffects();
    if (autoPrep) {
      const dur = Math.max(30, this.settings.prepSeconds || 120);
      this.phase = 'PREP_STAGING';
      this.prepDuration = dur;
      this.prepCountdown = dur;
      this.sim.holdFrontline = true;
      this.renderer.setStagingMode(true);
    } else {
      const dur = Math.max(30, this.settings.prepSeconds || 120);
      this.phase = 'LOBBY';
      this.prepDuration = dur;
      this.prepCountdown = dur;
      this.sim.holdFrontline = true;
      this.renderer.setStagingMode(true);
    }
    this.emitHud();
    this.emitTelemetry();
  }

  public resetMatchCounters(): void {
    this.stats = { redWins: 0, blueWins: 0, roundNumber: 1 };
    this.callbacks.onStatsChange({ ...this.stats });
    this.emitHud();
  }

  private getTopContributors(team: Team) {
    const map = team === 'red' ? this.contribRed : this.contribBlue;
    return Array.from(map.entries())
      .sort((a, b) => b[1].score - a[1].score)
      .slice(0, 3)
      .map(([name, info]) => ({ name, score: info.score, avatarUrl: info.avatarUrl }));
  }

  private emitHud(): void {
    if (this.activeMegaAlert && Date.now() > this.activeMegaAlert.expiresAt) {
      this.activeMegaAlert = null;
    }
    const topRed = this.getTopContributors('red');
    const topBlue = this.getTopContributors('blue');
    const redRes = this.getReserveCount('red');
    const blueRes = this.getReserveCount('blue');
    let waveQueued = 0;
    for (let i = 0; i < this.staggeredWaves.length; i++) {
      for (const u of this.staggeredWaves[i].units) waveQueued += u.count;
    }
    this.callbacks.onHudUpdate({
      phase: this.phase,
      mapId: this.sim.mapId,
      lightingMode: this.settings.lightingMode,
      redBaseHp: Math.round(this.sim.redBaseHp),
      redBaseMaxHp: this.sim.redBaseMaxHp,
      blueBaseHp: Math.round(this.sim.blueBaseHp),
      blueBaseMaxHp: this.sim.blueBaseMaxHp,
      redUnits: this.sim.redAlive,
      blueUnits: this.sim.blueAlive,
      redTotalUnits: this.sim.redAlive + redRes,
      blueTotalUnits: this.sim.blueAlive + blueRes,
      redReserveCount: redRes,
      blueReserveCount: blueRes,
      redKills: this.sim.blueLosses,
      blueKills: this.sim.redLosses,
      redWins: this.stats.redWins,
      blueWins: this.stats.blueWins,
      roundNumber: this.stats.roundNumber,
      roundSeconds: Math.floor(this.roundSeconds),
      prepCountdown: Math.ceil(this.prepCountdown),
      prepDuration: this.prepDuration,
      restartCountdown: this.restartCountdown,
      winner: this.sim.winner,
      desperateTeam: this.sim.desperateTeam,
      redMvp: topRed[0] ?? null,
      blueMvp: topBlue[0] ?? null,
      topRed,
      topBlue,
      megaAlert: this.activeMegaAlert,
      queueDepth: redRes + blueRes + waveQueued,
      feed: this.feed,
      activeViewerCount: this.callbacks.getViewerCount(),
      recentWinnerBanner: this.phase === 'VICTORY_COUNTDOWN',
    });

    if (this.callbacks.onRadarUpdate) {
      const dots: { x: number; z: number; team: Team; air: boolean; heavy: boolean }[] = [];
      const stride = Math.max(1, Math.floor(this.sim.activeUnits / 450));
      let idx = 0;
      for (let i = 0; i < this.sim.highWaterMark; i++) {
        if (!this.sim.alive[i]) continue;
        if (idx++ % stride !== 0) continue;
        const uType = this.sim.unitType[i];
        dots.push({
          x: this.sim.posX[i],
          z: this.sim.posZ[i],
          team: this.sim.team[i] === TEAM_RED ? 'red' : 'blue',
          air: this.sim.isAir[i] === 1,
          heavy: uType === 3 || uType === 5 || uType === 4,
        });
      }
      const hot = this.renderer.getHotspot();
      this.callbacks.onRadarUpdate({
        mapId: this.sim.mapId,
        units: dots,
        camX: this.renderer.controls.target.x,
        camZ: this.renderer.controls.target.z,
        hotX: hot.x,
        hotZ: hot.z,
      });
    }
  }

  private emitTelemetry(): void {
    this.callbacks.onTelemetry?.(
      this.sim.getTelemetry(),
      { ...this.renderer.telemetry },
      this.renderer.assets.getManifest(),
      this.renderer.environment.getManifest()
    );
  }

  public getUnitTypes(): readonly UnitType[] {
    return INDEX_TO_UNIT_TYPE;
  }

  public destroy(): void {
    this.running = false;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    this.renderer.dispose();
  }
}
