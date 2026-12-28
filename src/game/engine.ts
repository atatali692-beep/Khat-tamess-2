import { TacticalAudioMixer } from './audio';
import {
  renderBattlefieldFrame,
  RenderParticle,
  RenderProjectile,
  RenderTurret,
  RenderUnit,
  RenderWreck,
} from './renderer';
import {
  BattleFeedItem,
  BLUE_BASE_POS,
  BLUE_TURRET_POS,
  createInitialStructures,
  GamePhase,
  GameSettings,
  HudSnapshot,
  LANE_Y,
  MAP_CATALOG,
  MAP_ORDER,
  MapId,
  MapStructure,
  MatchStats,
  MegaAlert,
  MvpEntry,
  RED_BASE_POS,
  RED_TURRET_POS,
  SpawnCommand,
  Team,
  UNIT_SPECS,
  UnitType,
  WORLD_HEIGHT,
  WORLD_WIDTH,
} from './types';

interface UnitEntity extends RenderUnit {
  lane: number;
  laneOffset: number;
  damage: number;
  range: number;
  speed: number;
  fireRate: number;
  splashRadius: number;
  radius: number;
  cooldown: number;
  smokeTimer: number;
  treadTimer: number;
  dustTimer: number;
  antiAirOnly?: boolean;
  bombsDropped?: number;
  bombTimer?: number;
  flareTimer?: number;
  strikeDelay?: number;
}

interface TurretEntity extends RenderTurret {
  id: number;
  cooldown: number;
}

interface ProjectileEntity extends RenderProjectile {
  id: number;
  speed: number;
  damage: number;
  splashRadius: number;
  airCapable: boolean;
  homingUnitId?: number;
  life: number;
  maxLife: number;
  startX?: number;
  startY?: number;
}

interface ParticleEntity extends RenderParticle {
  vx: number;
  vy: number;
  rotSpeed: number;
}

interface SpawnQueueItem {
  team: Team;
  unit: UnitType;
  sender: string;
  source: SpawnCommand['source'];
  coins?: number;
  giftName?: string;
  avatarUrl?: string;
}

export const BASE_MAX_HP = 7800;
const TURRET_MAX_HP = 1650;
const FIXED_DT = 1 / 60;

export interface EngineCallbacks {
  onHudUpdate: (snapshot: HudSnapshot) => void;
  onStatsChange: (stats: MatchStats) => void;
  onMapAutoChange?: (mapId: MapId) => void;
  getViewerCount: () => number;
}

export class MilitaryBattleEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private scorchCanvas: HTMLCanvasElement;
  private scorchCtx: CanvasRenderingContext2D;
  private mapCache = new Map<MapId, HTMLImageElement>();
  private currentMapId: MapId;

  private audio: TacticalAudioMixer;
  private settings: GameSettings;
  private callbacks: EngineCallbacks;

  private rafId: number | null = null;
  private lastFrameTime = 0;
  private accumulator = 0;
  private hudEmitTimer = 0;
  private paused = false;

  private nextId = 1;
  private nextFeedId = 1;
  private nextAlertId = 1;
  private phase: GamePhase = 'LOBBY';
  private prepDuration = 120;
  private prepCountdown = 120;
  private redBaseHp = BASE_MAX_HP;
  private blueBaseHp = BASE_MAX_HP;
  private redWins = 0;
  private blueWins = 0;
  private roundNumber = 1;
  private roundSeconds = 0;
  private restartCountdown = 0;
  private winner: Team | null = null;
  private desperateTeam: Team | null = null;
  private desperateCooldown = 0;
  private reserveCounts: Record<Team, Record<UnitType, number>> = {
    red: { infantry: 0, rpg: 0, apc: 0, tank: 0, sam: 0, artillery: 0, heli: 0, jet: 0 },
    blue: { infantry: 0, rpg: 0, apc: 0, tank: 0, sam: 0, artillery: 0, heli: 0, jet: 0 },
  };

  private radarAngle = 0;
  private shakeIntensity = 0;
  private botTimer = 0;
  private spawnReleaseTimer = 0;
  private laneCycle = 0;
  private jetVectorCycle = 0;
  private megaAlert: MegaAlert | null = null;

  private structures: MapStructure[] = [];
  private wrecks: RenderWreck[] = [];
  private units: UnitEntity[] = [];
  private turrets: TurretEntity[] = [];
  private projectiles: ProjectileEntity[] = [];
  private particles: ParticleEntity[] = [];
  private spawnQueue: SpawnQueueItem[] = [];
  private feed: BattleFeedItem[] = [];
  private redScores = new Map<string, { score: number; avatarUrl?: string }>();
  private blueScores = new Map<string, { score: number; avatarUrl?: string }>();

  constructor(
    canvas: HTMLCanvasElement,
    settings: GameSettings,
    initialStats: MatchStats,
    audio: TacticalAudioMixer,
    callbacks: EngineCallbacks
  ) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not initialize 2D canvas context');
    this.ctx = ctx;

    this.scorchCanvas = document.createElement('canvas');
    this.scorchCanvas.width = WORLD_WIDTH;
    this.scorchCanvas.height = WORLD_HEIGHT;
    const sCtx = this.scorchCanvas.getContext('2d');
    if (!sCtx) throw new Error('Could not initialize scorch canvas context');
    this.scorchCtx = sCtx;

    this.settings = settings;
    this.currentMapId = settings.mapId;
    this.audio = audio;
    this.callbacks = callbacks;
    this.redWins = initialStats.redWins;
    this.blueWins = initialStats.blueWins;
    this.roundNumber = initialStats.roundNumber;

    this.preloadMaps();
    this.initRound(false);
  }

  private preloadMaps(): void {
    for (const id of MAP_ORDER) {
      const img = new Image();
      img.src = MAP_CATALOG[id].src;
      img.onload = () => {
        this.mapCache.set(id, img);
      };
    }
  }

  public updateSettings(settings: GameSettings): void {
    this.settings = settings;
    this.currentMapId = settings.mapId;
    this.audio.configure(settings.volume, settings.muted, settings.musicVolume, settings.musicMuted);
  }

  public start(): void {
    if (this.rafId !== null) return;
    this.lastFrameTime = performance.now();
    const tick = (now: number) => {
      const rawDt = Math.min(0.05, Math.max(0, (now - this.lastFrameTime) / 1000));
      this.lastFrameTime = now;

      if (!this.paused) {
        this.accumulator += rawDt;
        while (this.accumulator >= FIXED_DT) {
          this.step(FIXED_DT);
          this.accumulator -= FIXED_DT;
        }
      }

      this.render();

      this.hudEmitTimer += rawDt;
      if (this.hudEmitTimer >= 0.1) {
        this.hudEmitTimer = 0;
        this.emitHud();
      }

      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
    this.emitHud();
  }

  public destroy(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    this.emitHud();
  }

  public restartRound(): void {
    this.initRound(false);
    this.emitHud();
  }

  public startPrep(seconds?: number): void {
    const dur = Math.max(10, Math.min(600, seconds ?? this.settings.prepSeconds ?? 120));
    this.prepDuration = dur;
    this.prepCountdown = dur;
    this.phase = 'PREP_STAGING';
    this.audio.play('spawn');
    this.emitHud();
  }

  public startBattleNow(): void {
    if (this.phase === 'BATTLE' || this.phase === 'DESPERATE_DEFENSE') return;
    this.phase = 'BATTLE';
    this.prepCountdown = 0;
    this.audio.play('mega_alert');
    for (const team of ['red', 'blue'] as Team[]) {
      const r = this.reserveCounts[team];
      for (const uType of Object.keys(r) as UnitType[]) {
        const pull = Math.min(r[uType], uType === 'infantry' ? 6 : 2);
        if (pull > 0) {
          r[uType] -= pull;
          for (let i = 0; i < pull; i++) {
            this.spawnQueue.push({ team, unit: uType, sender: 'طليعة الجيش', source: 'manual' });
          }
        }
      }
    }
    this.emitHud();
  }

  public resetMatchCounters(): void {
    this.redWins = 0;
    this.blueWins = 0;
    this.roundNumber = 1;
    this.callbacks.onStatsChange({
      redWins: this.redWins,
      blueWins: this.blueWins,
      roundNumber: this.roundNumber,
    });
    this.emitHud();
  }

  public setMap(mapId: MapId): void {
    this.currentMapId = mapId;
    this.emitHud();
  }

  public enqueueSpawn(cmd: SpawnCommand): void {
    this.audio.unlock();
    const spec = UNIT_SPECS[cmd.unit];
    const safeCount = Math.max(1, Math.min(12, cmd.count));

    if (cmd.source !== 'bot') {
      const points = cmd.coins ?? spec.coinWeight * safeCount;
      const board = cmd.team === 'red' ? this.redScores : this.blueScores;
      const existing = board.get(cmd.sender);
      board.set(cmd.sender, {
        score: (existing?.score ?? 0) + points,
        avatarUrl: cmd.avatarUrl ?? existing?.avatarUrl,
      });

      const teamName = cmd.team === 'red' ? this.settings.redTeamName : this.settings.blueTeamName;
      const countText = safeCount > 1 ? ` ×${safeCount}` : '';
      const giftTag = cmd.giftName ? ` (${cmd.giftName})` : '';
      const isMajor =
        cmd.unit === 'tank' ||
        cmd.unit === 'sam' ||
        cmd.unit === 'artillery' ||
        cmd.unit === 'heli' ||
        cmd.unit === 'jet';

      this.pushFeed({
        team: cmd.team,
        unit: cmd.unit,
        count: safeCount,
        sender: cmd.sender,
        text: `${cmd.sender} أنزل ${spec.shortAr}${countText} لـ ${teamName}${giftTag}`,
        isMajor,
      });

      // Cinematic Mega-Gift Banner for heavy units
      if (isMajor && cmd.sender !== 'هجوم شامل') {
        this.megaAlert = {
          id: this.nextAlertId++,
          team: cmd.team,
          sender: cmd.sender,
          unitLabel: spec.labelAr,
          giftName: cmd.giftName,
          avatarUrl: cmd.avatarUrl,
          expiresAt: performance.now() + (cmd.unit === 'jet' ? 3800 : 2800),
        };
        this.audio.play('mega_alert');
      }
    }

    if (this.phase === 'LOBBY' || this.phase === 'PREP_STAGING') {
      this.reserveCounts[cmd.team][cmd.unit] += safeCount;
      return;
    }

    if (cmd.unit === 'jet') {
      const jetCount = Math.min(safeCount, 3);
      for (let i = 0; i < jetCount; i++) {
        this.spawnJetStrike(cmd.team, cmd.sender, i * 0.24);
      }
      return;
    }

    for (let i = 0; i < safeCount; i++) {
      this.spawnQueue.push({
        team: cmd.team,
        unit: cmd.unit,
        sender: cmd.sender,
        source: cmd.source,
        coins: cmd.coins,
        giftName: cmd.giftName,
        avatarUrl: cmd.avatarUrl,
      });
    }
    if (this.spawnQueue.length > 160) {
      this.spawnQueue.splice(0, this.spawnQueue.length - 160);
    }
  }

  public triggerStressWave(team: Team): void {
    this.megaAlert = {
      id: this.nextAlertId++,
      team,
      sender: 'القيادة الميدانية',
      unitLabel: this.phase === 'LOBBY' || this.phase === 'PREP_STAGING' ? 'تعزيز الجيش بهجوم شامل!' : 'بدء عملية الهجوم الشامل!',
      expiresAt: performance.now() + 3400,
    };
    this.audio.play('mega_alert');
    this.enqueueSpawn({ team, unit: 'infantry', count: 3, sender: 'هجوم شامل', source: 'manual' });
    this.enqueueSpawn({ team, unit: 'rpg', count: 2, sender: 'هجوم شامل', source: 'manual' });
    this.enqueueSpawn({ team, unit: 'apc', count: 2, sender: 'هجوم شامل', source: 'manual' });
    this.enqueueSpawn({ team, unit: 'tank', count: 2, sender: 'هجوم شامل', source: 'manual' });
    this.enqueueSpawn({ team, unit: 'sam', count: 1, sender: 'هجوم شامل', source: 'manual' });
    this.enqueueSpawn({ team, unit: 'artillery', count: 1, sender: 'هجوم شامل', source: 'manual' });
    this.enqueueSpawn({ team, unit: 'heli', count: 1, sender: 'هجوم شامل', source: 'manual' });
  }

  private getTotalReserve(team: Team): number {
    const r = this.reserveCounts[team];
    return r.infantry + r.rpg + r.apc + r.tank + r.sam + r.artillery + r.heli + r.jet;
  }

  private initRound(incrementRound: boolean): void {
    if (incrementRound) {
      this.roundNumber += 1;
      this.callbacks.onStatsChange({
        redWins: this.redWins,
        blueWins: this.blueWins,
        roundNumber: this.roundNumber,
      });
      if (this.settings.rotateMaps) {
        const nextIdx = (MAP_ORDER.indexOf(this.currentMapId) + 1) % MAP_ORDER.length;
        this.currentMapId = MAP_ORDER[nextIdx];
        this.callbacks.onMapAutoChange?.(this.currentMapId);
      }
    }

    this.scorchCtx.clearRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);
    this.structures = createInitialStructures();
    this.wrecks = [];
    this.units = [];
    this.projectiles = [];
    this.particles = [];
    this.spawnQueue = [];
    this.redScores.clear();
    this.blueScores.clear();
    this.megaAlert = null;

    for (const team of ['red', 'blue'] as Team[]) {
      this.reserveCounts[team] = { infantry: 18, rpg: 4, apc: 4, tank: 3, sam: 2, artillery: 1, heli: 0, jet: 0 };
    }

    this.redBaseHp = BASE_MAX_HP;
    this.blueBaseHp = BASE_MAX_HP;
    this.roundSeconds = 0;
    this.restartCountdown = 0;
    this.winner = null;
    this.desperateTeam = null;
    this.desperateCooldown = 0;
    this.shakeIntensity = 0;
    this.prepDuration = Math.max(30, this.settings.prepSeconds || 120);
    this.prepCountdown = this.prepDuration;
    this.phase = 'LOBBY';
    this.botTimer = 1.6;
    this.spawnReleaseTimer = 0;

    this.turrets = [
      ...RED_TURRET_POS.map((p) => this.createTurret('red', p.x, p.y)),
      ...BLUE_TURRET_POS.map((p) => this.createTurret('blue', p.x, p.y)),
    ];

    // Modest base garrison holding positions while armies assemble in reserves
    this.spawnUnitNow('red', 'infantry', 'حامية', 'bot', 1, 370);
    this.spawnUnitNow('red', 'tank', 'حرس القاعدة', 'bot', 2, 340);
    this.spawnUnitNow('blue', 'infantry', 'حامية', 'bot', 1, WORLD_WIDTH - 370);
    this.spawnUnitNow('blue', 'tank', 'حرس القاعدة', 'bot', 2, WORLD_WIDTH - 340);
  }

  private createTurret(team: Team, x: number, y: number): TurretEntity {
    return {
      id: this.nextId++,
      team,
      x,
      y,
      angle: team === 'red' ? 0 : Math.PI,
      hp: TURRET_MAX_HP,
      maxHp: TURRET_MAX_HP,
      cooldown: Math.random() * 0.4,
      recoil: 0,
      flashTimer: 0,
      alive: true,
    };
  }

  private pushFeed(entry: Omit<BattleFeedItem, 'id' | 'timestamp'>): void {
    this.feed.unshift({ ...entry, id: this.nextFeedId++, timestamp: Date.now() });
    if (this.feed.length > 7) this.feed.length = 7;
  }

  private getTopContributors(board: Map<string, { score: number; avatarUrl?: string }>): MvpEntry[] {
    return [...board.entries()]
      .map(([name, val]) => ({ name, score: val.score, avatarUrl: val.avatarUrl }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);
  }

  private spawnJetStrike(team: Team, sender: string, wingmanOffsetSec: number): void {
    const spec = UNIT_SPECS.jet;
    const enemyTeam: Team = team === 'red' ? 'blue' : 'red';
    const isRed = team === 'red';

    const enemies = this.units.filter((u) => u.team === enemyTeam && u.type !== 'jet');
    const mode = this.jetVectorCycle++ % 5;

    let targetX = isRed ? 1100 + Math.random() * 540 : 280 + Math.random() * 540;
    let targetY = 170 + Math.random() * (WORLD_HEIGHT - 340);

    if (enemies.length > 0 && (mode === 0 || mode === 2 || mode === 4)) {
      const pick = enemies[Math.floor(Math.random() * enemies.length)];
      targetX = pick.x + (Math.random() - 0.5) * 140;
      targetY = pick.y + (Math.random() - 0.5) * 100;
    } else if (mode === 1) {
      targetY = 230 + Math.random() * 140;
    } else if (mode === 3) {
      targetY = WORLD_HEIGHT - 230 - Math.random() * 140;
    }

    const angleChoicesDeg = isRed ? [-28, 24, -10, 35, -38] : [152, -156, 170, 145, -142];
    const angleRad = ((angleChoicesDeg[mode] + (Math.random() - 0.5) * 10) * Math.PI) / 180;
    const dirX = Math.cos(angleRad);
    const dirY = Math.sin(angleRad);
    const backDist = 1180 + wingmanOffsetSec * 460;
    const perpOffset = (Math.random() - 0.5) * 44;

    this.units.push({
      id: this.nextId++,
      team,
      type: 'jet',
      lane: 2,
      laneOffset: 0,
      x: targetX - dirX * backDist - dirY * perpOffset,
      y: targetY - dirY * backDist + dirX * perpOffset,
      vx: dirX * spec.speed,
      vy: dirY * spec.speed,
      bodyAngle: angleRad,
      turretAngle: angleRad,
      hp: spec.hp,
      maxHp: spec.hp,
      damage: spec.damage,
      range: spec.range,
      speed: spec.speed,
      fireRate: spec.fireRate,
      splashRadius: spec.splashRadius,
      radius: spec.radius,
      airUnit: true,
      cooldown: 0,
      recoil: 0,
      flashTimer: 0,
      walkPhase: 0,
      rotorAngle: 0,
      sender,
      senderTimer: 5.5,
      veteranRank: 1,
      smokeTimer: 0,
      treadTimer: 0,
      dustTimer: 0,
      bombsDropped: 0,
      bombTimer: 0.25,
      flareTimer: 0.35,
      strikeDelay: wingmanOffsetSec,
    });

    this.audio.play('jet');
    this.shakeIntensity = Math.max(this.shakeIntensity, 6.5);
    this.addFloatingText(
      Math.max(180, Math.min(WORLD_WIDTH - 180, targetX)),
      Math.max(90, Math.min(WORLD_HEIGHT - 90, targetY - 40)),
      `غارة جوية · ${sender}`,
      '#fbbf24'
    );
  }

  private spawnUnitNow(
    team: Team,
    type: UnitType,
    sender: string,
    source: SpawnCommand['source'],
    laneOverride?: number,
    customX?: number
  ): void {
    const spec = UNIT_SPECS[type];
    const dir = team === 'red' ? 1 : -1;

    const activeNonJet = this.units.filter((u) => u.type !== 'jet');
    if (activeNonJet.length >= this.settings.maxActiveUnits) {
      const candidate = activeNonJet.find((u) => u.team === team && u.type === type);
      if (candidate) {
        candidate.veteranRank = Math.min(9, candidate.veteranRank + 1);
        candidate.maxHp = Math.round(candidate.maxHp * 1.42);
        candidate.hp = candidate.maxHp;
        candidate.damage = Math.round(candidate.damage * 1.28);
        candidate.sender = sender;
        candidate.senderTimer = 4.5;
        this.addFloatingText(candidate.x, candidate.y - 36, `ترقية ★${candidate.veteranRank}`, '#f59e0b');
        return;
      }
    }

    const spawnX =
      customX ??
      (type === 'artillery' || type === 'sam'
        ? team === 'red'
          ? 365
          : WORLD_WIDTH - 365
        : team === 'red'
        ? 330
        : WORLD_WIDTH - 330);

    const laneIdx = laneOverride !== undefined ? laneOverride % LANE_Y.length : this.laneCycle++ % LANE_Y.length;
    const baseLaneY = LANE_Y[laneIdx];

    for (let i = 0; i < spec.spawnCount; i++) {
      const spreadX = (Math.random() - 0.5) * (type === 'infantry' || type === 'rpg' ? 68 : 42) - dir * i * 18;
      const spreadY = (Math.random() - 0.5) * (type === 'infantry' || type === 'rpg' ? 92 : 44);
      const laneOffset = (Math.random() - 0.5) * 110;

      this.units.push({
        id: this.nextId++,
        team,
        type,
        lane: laneIdx,
        laneOffset,
        x: Math.max(80, Math.min(WORLD_WIDTH - 80, spawnX + spreadX)),
        y: Math.max(96, Math.min(WORLD_HEIGHT - 96, baseLaneY + spreadY)),
        vx: 0,
        vy: 0,
        bodyAngle: team === 'red' ? 0 : Math.PI,
        turretAngle: team === 'red' ? 0 : Math.PI,
        hp: spec.hp,
        maxHp: spec.hp,
        damage: spec.damage,
        range: spec.range,
        speed: spec.speed * (0.92 + Math.random() * 0.16),
        fireRate: spec.fireRate,
        splashRadius: spec.splashRadius,
        radius: spec.radius,
        airUnit: spec.airUnit,
        antiAirOnly: spec.antiAirOnly,
        cooldown: Math.random() * 0.35,
        recoil: 0,
        flashTimer: 0,
        walkPhase: Math.random() * Math.PI * 2,
        rotorAngle: Math.random() * Math.PI * 2,
        sender,
        senderTimer: source === 'bot' ? 0 : type === 'infantry' ? 3.2 : 6,
        veteranRank: 1,
        smokeTimer: 0,
        treadTimer: 0,
        dustTimer: 0,
      });
    }

    if (source !== 'bot') {
      if (type === 'heli') this.audio.play('heli');
      else this.audio.play('spawn');
      if (this.phase === 'WARMUP') this.phase = 'BATTLE';
    }
  }

  private step(dt: number): void {
    this.radarAngle += dt * 1.5;
    this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 22);

    if (this.megaAlert && performance.now() > this.megaAlert.expiresAt) {
      this.megaAlert = null;
    }

    // Update burning wrecks lifetime & emit rising dark smoke
    const liveWrecks: RenderWreck[] = [];
    for (const w of this.wrecks) {
      w.life -= dt;
      if (w.life <= 0) continue;
      if (w.life > w.maxLife * 0.25 && Math.random() < dt * 4.5) {
        this.particles.push({
          kind: 'smoke',
          x: w.x + (Math.random() - 0.5) * 16,
          y: w.y + (Math.random() - 0.5) * 12,
          vx: 14 + (Math.random() - 0.5) * 12,
          vy: -24 - Math.random() * 16,
          size: 9,
          endSize: 30,
          life: 0,
          maxLife: 1.15,
          color: '#191d20',
          alpha: 0.55,
          rotation: 0,
          rotSpeed: 0,
        });
      }
      liveWrecks.push(w);
    }
    this.wrecks = liveWrecks;

    // Emit smoke from destroyed buildings
    for (const s of this.structures) {
      if (s.destroyed && Math.random() < dt * 1.6) {
        this.particles.push({
          kind: 'smoke',
          x: s.x + (Math.random() - 0.5) * s.w * 0.4,
          y: s.y + (Math.random() - 0.5) * s.h * 0.4,
          vx: 12,
          vy: -22,
          size: 10,
          endSize: 32,
          life: 0,
          maxLife: 1.3,
          color: '#1f2326',
          alpha: 0.45,
          rotation: 0,
          rotSpeed: 0,
        });
      }
    }

    if (this.phase === 'LOBBY' || this.phase === 'PREP_STAGING') {
      if (this.phase === 'PREP_STAGING') {
        this.prepCountdown -= dt;
        if (this.prepCountdown <= 0) {
          this.startBattleNow();
        }
      }
      this.updateParticles(dt);
      return;
    }

    if (this.phase === 'VICTORY_COUNTDOWN') {
      this.restartCountdown -= dt;
      this.updateParticles(dt);
      if (this.restartCountdown <= 0) {
        this.initRound(true);
      }
      return;
    }

    this.roundSeconds += dt;

    // Drain spawn queue smoothly
    this.spawnReleaseTimer -= dt;
    if (this.spawnQueue.length > 0 && this.spawnReleaseTimer <= 0) {
      const burst = this.spawnQueue.length > 20 ? 4 : this.spawnQueue.length > 6 ? 2 : 1;
      for (let i = 0; i < burst; i++) {
        const next = this.spawnQueue.shift();
        if (!next) break;
        this.spawnUnitNow(next.team, next.unit, next.sender, next.source);
      }
      this.spawnReleaseTimer = 0.2;
    }

    // Active skirmish patrols so the warzone stays fiercely alive
    if (this.settings.autoSkirmish) {
      this.botTimer -= dt;
      if (this.botTimer <= 0) {
        this.botTimer = 3.2;
        const redCount = this.units.filter((u) => u.team === 'red' && u.type !== 'jet').length;
        const blueCount = this.units.filter((u) => u.team === 'blue' && u.type !== 'jet').length;
        if (redCount < 30) {
          const r = Math.random();
          const unit: UnitType = r < 0.14 ? 'tank' : r < 0.36 ? 'apc' : r < 0.54 ? 'rpg' : 'infantry';
          this.spawnUnitNow('red', unit, 'دورية', 'bot');
        }
        if (blueCount < 30) {
          const r = Math.random();
          const unit: UnitType = r < 0.14 ? 'tank' : r < 0.36 ? 'apc' : r < 0.54 ? 'rpg' : 'infantry';
          this.spawnUnitNow('blue', unit, 'دورية', 'bot');
        }
      }
    }

    // Desperate Defense comeback artillery (<30% base HP)
    if (this.settings.desperateDefense) {
      const redLow = this.redBaseHp > 0 && this.redBaseHp / BASE_MAX_HP < 0.3;
      const blueLow = this.blueBaseHp > 0 && this.blueBaseHp / BASE_MAX_HP < 0.3;
      const nextDesperate: Team | null =
        redLow && !blueLow
          ? 'red'
          : blueLow && !redLow
          ? 'blue'
          : redLow && blueLow
          ? this.redBaseHp < this.blueBaseHp
            ? 'red'
            : 'blue'
          : null;

      if (nextDesperate && nextDesperate !== this.desperateTeam) {
        this.desperateTeam = nextDesperate;
        this.phase = 'DESPERATE_DEFENSE';
        this.audio.play('alarm');
        const bx = nextDesperate === 'red' ? RED_BASE_POS.x + 150 : BLUE_BASE_POS.x - 150;
        this.addFloatingText(bx, 370, 'إنذار! مدفعية الطوارئ', '#fbbf24');
      }

      if (this.desperateTeam) {
        this.desperateCooldown -= dt;
        if (this.desperateCooldown <= 0) {
          this.desperateCooldown = 2.0;
          this.fireEmergencyArtillery(this.desperateTeam);
        }
      }
    }

    this.updateTurrets(dt);
    this.updateUnits(dt);
    this.updateProjectiles(dt);
    this.updateParticles(dt);

    if (this.redBaseHp <= 0 || this.blueBaseHp <= 0) {
      this.redBaseHp = Math.max(0, this.redBaseHp);
      this.blueBaseHp = Math.max(0, this.blueBaseHp);
      this.winner = this.redBaseHp <= 0 ? 'blue' : 'red';
      this.phase = 'VICTORY_COUNTDOWN';
      this.restartCountdown = Math.max(4, this.settings.roundRestartSeconds);

      if (this.winner === 'red') this.redWins += 1;
      else this.blueWins += 1;

      this.callbacks.onStatsChange({
        redWins: this.redWins,
        blueWins: this.blueWins,
        roundNumber: this.roundNumber,
      });

      const losingPos = this.winner === 'red' ? BLUE_BASE_POS : RED_BASE_POS;
      for (let i = 0; i < 10; i++) {
        this.spawnExplosion(
          losingPos.x + (Math.random() - 0.5) * 190,
          losingPos.y + (Math.random() - 0.5) * 260,
          128,
          true
        );
      }
      this.shakeIntensity = 24;
      this.audio.play('victory');
      this.emitHud();
    }
  }

  private isInRiver(x: number): boolean {
    const meta = MAP_CATALOG[this.currentMapId];
    if (!meta.hasRiver) return false;
    return Math.abs(x - meta.riverCenterX) <= meta.riverHalfWidth;
  }

  private fireEmergencyArtillery(team: Team): void {
    const enemyTeam: Team = team === 'red' ? 'blue' : 'red';
    const enemies = this.units.filter((u) => u.team === enemyTeam && !u.airUnit);
    if (enemies.length === 0) return;

    const origin = team === 'red' ? RED_BASE_POS : BLUE_BASE_POS;
    const salvos = Math.min(2, enemies.length);
    for (let s = 0; s < salvos; s++) {
      const target = enemies[Math.floor(Math.random() * enemies.length)];
      this.projectiles.push({
        id: this.nextId++,
        team,
        kind: 'artillery',
        x: origin.x,
        y: origin.y - 60,
        prevX: origin.x,
        prevY: origin.y - 60,
        startX: origin.x,
        startY: origin.y - 60,
        tx: target.x + (Math.random() - 0.5) * 70,
        ty: target.y + (Math.random() - 0.5) * 60,
        speed: 620,
        damage: 145,
        splashRadius: 96,
        airCapable: false,
        life: 0,
        maxLife: 0.95 + s * 0.14,
        fallProgress: 0,
      });
    }
    this.audio.play('cannon');
  }

  private updateTurrets(dt: number): void {
    for (const turret of this.turrets) {
      if (!turret.alive) continue;
      turret.recoil = Math.max(0, turret.recoil - dt * 36);
      turret.flashTimer = Math.max(0, turret.flashTimer - dt);
      turret.cooldown -= dt;

      const target = this.findNearestEnemy(turret.team, turret.x, turret.y, 540, true, false);
      if (target) {
        turret.angle = Math.atan2(target.y - turret.y, target.x - turret.x);
        if (turret.cooldown <= 0) {
          turret.cooldown = 0.42;
          turret.recoil = 8;
          turret.flashTimer = 0.08;
          const mx = turret.x + Math.cos(turret.angle) * 40;
          const my = turret.y + Math.sin(turret.angle) * 40;
          this.fireProjectile(
            turret.team,
            'bullet',
            mx,
            my,
            target.x + (Math.random() - 0.5) * 18,
            target.y + (Math.random() - 0.5) * 18,
            1080,
            34,
            0,
            true
          );
          this.audio.play('mg');
        }
      }
    }
  }

  private updateUnits(dt: number): void {
    const aliveUnits: UnitEntity[] = [];
    const dustColor = MAP_CATALOG[this.currentMapId].dustColor;

    for (const u of this.units) {
      if (u.hp <= 0) continue;

      u.recoil = Math.max(0, u.recoil - dt * 32);
      u.flashTimer = Math.max(0, u.flashTimer - dt);
      u.senderTimer = Math.max(0, u.senderTimer - dt);
      u.cooldown -= dt;
      u.rotorAngle += dt * 30;

      if (u.type === 'jet') {
        if ((u.strikeDelay ?? 0) > 0) {
          u.strikeDelay = (u.strikeDelay ?? 0) - dt;
          aliveUnits.push(u);
          continue;
        }

        u.x += u.vx * dt;
        u.y += u.vy * dt;

        u.smokeTimer -= dt;
        if (u.smokeTimer <= 0) {
          u.smokeTimer = 0.018;
          this.particles.push({
            kind: 'smoke',
            x: u.x - Math.cos(u.bodyAngle) * 48 + (Math.random() - 0.5) * 10,
            y: u.y - Math.sin(u.bodyAngle) * 48 + (Math.random() - 0.5) * 10,
            vx: 0,
            vy: 0,
            size: 8,
            endSize: 28,
            life: 0,
            maxLife: 0.65,
            color: '#cbd5e1',
            alpha: 0.42,
            rotation: 0,
            rotSpeed: 0,
          });
        }

        u.flareTimer = (u.flareTimer ?? 0) - dt;
        if (u.x > 100 && u.x < WORLD_WIDTH - 100 && u.y > 100 && u.y < WORLD_HEIGHT - 100) {
          if ((u.flareTimer ?? 0) <= 0) {
            u.flareTimer = 0.24;
            const side = Math.random() < 0.5 ? 1 : -1;
            this.particles.push({
              kind: 'flare',
              x: u.x - Math.cos(u.bodyAngle) * 20,
              y: u.y - Math.sin(u.bodyAngle) * 20,
              vx: -Math.sin(u.bodyAngle) * side * 95,
              vy: Math.cos(u.bodyAngle) * side * 95,
              size: 7.5,
              endSize: 1,
              life: 0,
              maxLife: 0.55,
              color: '#fef08a',
              alpha: 1,
              rotation: 0,
              rotSpeed: 0,
            });
          }

          const inEnemyZone =
            u.team === 'red'
              ? u.x > 460 && u.x < WORLD_WIDTH - 120
              : u.x < WORLD_WIDTH - 460 && u.x > 120;
          u.bombTimer = (u.bombTimer ?? 0) - dt;
          if (inEnemyZone && (u.bombsDropped ?? 0) < 9 && (u.bombTimer ?? 0) <= 0) {
            u.bombsDropped = (u.bombsDropped ?? 0) + 1;
            u.bombTimer = 0.125;
            const forwardLead = 115;
            const sideScatter = (Math.random() - 0.5) * 115;
            const tx = Math.max(
              90,
              Math.min(
                WORLD_WIDTH - 90,
                u.x + Math.cos(u.bodyAngle) * forwardLead - Math.sin(u.bodyAngle) * sideScatter
              )
            );
            const ty = Math.max(
              90,
              Math.min(
                WORLD_HEIGHT - 90,
                u.y + Math.sin(u.bodyAngle) * forwardLead + Math.cos(u.bodyAngle) * sideScatter
              )
            );
            this.projectiles.push({
              id: this.nextId++,
              team: u.team,
              kind: 'bomb',
              x: u.x,
              y: u.y,
              prevX: u.x,
              prevY: u.y,
              startX: u.x,
              startY: u.y,
              tx,
              ty,
              speed: 0,
              damage: u.damage,
              splashRadius: u.splashRadius,
              airCapable: false,
              life: 0,
              maxLife: 0.42,
              fallProgress: 0,
            });
          }
        }

        if (u.x > -460 && u.x < WORLD_WIDTH + 460 && u.y > -460 && u.y < WORLD_HEIGHT + 460) {
          aliveUnits.push(u);
        }
        continue;
      }

      if (u.type !== 'infantry' && u.type !== 'rpg' && u.hp / u.maxHp < 0.6) {
        u.smokeTimer -= dt;
        if (u.smokeTimer <= 0) {
          u.smokeTimer = 0.13;
          this.particles.push({
            kind: 'smoke',
            x: u.x + (Math.random() - 0.5) * 16,
            y: u.y + (Math.random() - 0.5) * 16,
            vx: 14,
            vy: -26,
            size: 8,
            endSize: 28,
            life: 0,
            maxLife: 0.95,
            color: '#1b2024',
            alpha: 0.56,
            rotation: 0,
            rotSpeed: 0,
          });
        }
      }

      // Target acquisition
      const canHitAir =
        u.airUnit || u.type === 'apc' || u.type === 'infantry' || u.type === 'sam';
      const target = this.findNearestEnemy(
        u.team,
        u.x,
        u.y,
        u.range,
        canHitAir,
        Boolean(u.antiAirOnly)
      );
      const enemyBase = u.team === 'red' ? BLUE_BASE_POS : RED_BASE_POS;
      const distToBase = Math.hypot(enemyBase.x - u.x, enemyBase.y - u.y);

      let attackX: number | null = null;
      let attackY: number | null = null;
      let targetUnitId: number | undefined;

      if (target) {
        attackX = target.x;
        attackY = target.y;
        targetUnitId = target.id;
      } else if (!u.antiAirOnly && distToBase <= u.range + 95) {
        attackX = enemyBase.x;
        attackY = enemyBase.y;
      }

      if (attackX !== null && attackY !== null) {
        u.turretAngle = Math.atan2(attackY - u.y, attackX - u.x);
        if (u.type === 'infantry' || u.type === 'rpg' || u.type === 'heli') {
          u.bodyAngle = u.turretAngle;
        }
        u.vx *= 0.78;
        u.vy *= 0.78;

        if (u.type === 'heli') {
          u.y += Math.sin(this.roundSeconds * 2.4 + u.id) * 18 * dt;
          this.audio.play('heli');
        }

        if (u.cooldown <= 0) {
          u.cooldown = 1 / u.fireRate;
          u.recoil = u.type === 'tank' ? 11 : u.type === 'apc' ? 4 : 2;
          u.flashTimer = 0.09;
          this.fireUnitWeapon(u, attackX, attackY, targetUnitId);
        }
      } else {
        // SAM & MLRS prefer holding backline positions rather than rushing forward
        const holdX =
          u.type === 'sam'
            ? u.team === 'red'
              ? 460
              : WORLD_WIDTH - 460
            : u.type === 'artillery'
            ? u.team === 'red'
              ? 490
              : WORLD_WIDTH - 490
            : null;

        if (holdX !== null && Math.abs(u.x - holdX) < 60) {
          u.vx = 0;
          u.vy = 0;
          aliveUnits.push(u);
          continue;
        }

        const dir = u.team === 'red' ? 1 : -1;
        const laneY = Math.max(105, Math.min(WORLD_HEIGHT - 105, LANE_Y[u.lane] + u.laneOffset));
        const nearEnemySide = u.team === 'red' ? u.x > WORLD_WIDTH - 560 : u.x < 560;
        const goalX = holdX ?? (nearEnemySide ? enemyBase.x : u.x + dir * 280);
        const goalY = nearEnemySide && holdX === null ? enemyBase.y : laneY;

        let dx = goalX - u.x;
        let dy = goalY - u.y;
        const len = Math.hypot(dx, dy) || 1;
        dx /= len;
        dy /= len;

        let sepX = 0;
        let sepY = 0;
        if (!u.airUnit) {
          for (let j = 0; j < this.units.length; j++) {
            const other = this.units[j];
            if (other === u || other.airUnit || other.hp <= 0) continue;
            const ox = u.x - other.x;
            const oy = u.y - other.y;
            const d2 = ox * ox + oy * oy;
            const minD = u.radius + other.radius + 8;
            if (d2 > 0.01 && d2 < minD * minD) {
              const d = Math.sqrt(d2);
              const push = (minD - d) / minD;
              sepX += (ox / d) * push * 1.15;
              sepY += (oy / d) * push * 1.15;
            }
          }
        }

        const moveX = dx + sepX;
        const moveY = dy + sepY;
        const moveLen = Math.hypot(moveX, moveY) || 1;
        u.vx = (moveX / moveLen) * u.speed;
        u.vy = (moveY / moveLen) * u.speed;
        u.x += u.vx * dt;
        u.y += u.vy * dt;
        u.bodyAngle = Math.atan2(u.vy, u.vx);
        u.turretAngle = u.bodyAngle;
        u.walkPhase += dt * (u.type === 'infantry' || u.type === 'rpg' ? 14 : 4);

        if (u.type === 'tank' || u.type === 'apc' || u.type === 'sam' || u.type === 'artillery') {
          u.treadTimer -= dt;
          if (u.treadTimer <= 0) {
            u.treadTimer = 0.2;
            this.stampTreadMark(u);
          }
          u.dustTimer -= dt;
          if (u.dustTimer <= 0) {
            u.dustTimer = 0.14;
            this.particles.push({
              kind: 'dust',
              x: u.x - Math.cos(u.bodyAngle) * 28,
              y: u.y - Math.sin(u.bodyAngle) * 28,
              vx: -u.vx * 0.14 + 12,
              vy: -u.vy * 0.14 - 5,
              size: u.type === 'tank' ? 10 : 7,
              endSize: u.type === 'tank' ? 28 : 20,
              life: 0,
              maxLife: 0.72,
              color: dustColor,
              alpha: 0.34,
              rotation: 0,
              rotSpeed: 0,
            });
          }
        }
      }

      u.x = Math.max(70, Math.min(WORLD_WIDTH - 70, u.x));
      u.y = Math.max(78, Math.min(WORLD_HEIGHT - 78, u.y));
      aliveUnits.push(u);
    }

    this.units = aliveUnits;
  }

  private fireUnitWeapon(u: UnitEntity, tx: number, ty: number, targetUnitId?: number): void {
    const spread = u.type === 'infantry' ? 24 : u.type === 'apc' ? 18 : u.type === 'heli' ? 20 : 8;
    const fx = tx + (Math.random() - 0.5) * spread;
    const fy = ty + (Math.random() - 0.5) * spread;
    const muzzleDist = u.type === 'tank' ? 56 : u.type === 'apc' ? 32 : u.type === 'heli' ? 26 : 18;
    const mx = u.x + Math.cos(u.turretAngle) * muzzleDist;
    const my = u.y + Math.sin(u.turretAngle) * muzzleDist;

    if (u.type === 'infantry') {
      this.fireProjectile(u.team, 'bullet', mx, my, fx, fy, 1020, u.damage, 0, true);
      this.audio.play('rifle');
    } else if (u.type === 'rpg') {
      this.fireProjectile(u.team, 'rpg', mx, my, fx, fy, 640, u.damage, u.splashRadius, false);
      this.audio.play('rpg');
    } else if (u.type === 'apc') {
      this.fireProjectile(u.team, 'bullet', mx, my, fx, fy, 1140, u.damage, u.splashRadius, true);
      this.audio.play('mg');
    } else if (u.type === 'tank') {
      this.fireProjectile(u.team, 'shell', mx, my, fx, fy, 900, u.damage, u.splashRadius, false);
      this.audio.play('cannon');
      this.shakeIntensity = Math.max(this.shakeIntensity, 3.2);
      this.particles.push({
        kind: 'flash',
        x: mx,
        y: my,
        vx: 0,
        vy: 0,
        size: 40,
        endSize: 6,
        life: 0,
        maxLife: 0.14,
        color: '#fef08a',
        alpha: 0.9,
        rotation: 0,
        rotSpeed: 0,
      });
    } else if (u.type === 'sam') {
      // Homing anti-air interceptor missile
      this.projectiles.push({
        id: this.nextId++,
        team: u.team,
        kind: 'sam',
        x: mx,
        y: my,
        prevX: mx,
        prevY: my,
        tx,
        ty,
        speed: 940,
        damage: u.damage,
        splashRadius: u.splashRadius,
        airCapable: true,
        homingUnitId: targetUnitId,
        life: 0,
        maxLife: 1.5,
      });
      this.audio.play('sam');
    } else if (u.type === 'artillery') {
      // Devastating 4-rocket MLRS salvo!
      for (let r = 0; r < 4; r++) {
        this.projectiles.push({
          id: this.nextId++,
          team: u.team,
          kind: 'artillery',
          x: mx,
          y: my,
          prevX: mx,
          prevY: my,
          startX: mx,
          startY: my,
          tx: tx + (Math.random() - 0.5) * 165,
          ty: ty + (Math.random() - 0.5) * 130,
          speed: 580,
          damage: u.damage,
          splashRadius: u.splashRadius,
          airCapable: false,
          life: 0,
          maxLife: 0.95 + r * 0.15,
          fallProgress: 0,
        });
      }
      this.audio.play('mlrs');
      this.shakeIntensity = Math.max(this.shakeIntensity, 4);
    } else if (u.type === 'heli') {
      this.fireProjectile(u.team, 'rocket', mx, my, fx, fy, 740, u.damage, u.splashRadius, true);
      this.audio.play('rocket');
    }
  }

  private fireProjectile(
    team: Team,
    kind: ProjectileEntity['kind'],
    x: number,
    y: number,
    tx: number,
    ty: number,
    speed: number,
    damage: number,
    splashRadius: number,
    airCapable: boolean
  ): void {
    const dist = Math.hypot(tx - x, ty - y) || 1;
    this.projectiles.push({
      id: this.nextId++,
      team,
      kind,
      x,
      y,
      prevX: x,
      prevY: y,
      tx,
      ty,
      speed,
      damage,
      splashRadius,
      airCapable,
      life: 0,
      maxLife: Math.min(1.5, dist / speed + 0.08),
    });
  }

  private updateProjectiles(dt: number): void {
    const remaining: ProjectileEntity[] = [];

    for (const p of this.projectiles) {
      p.life += dt;
      p.prevX = p.x;
      p.prevY = p.y;

      // Homing guidance for SAM interceptor missiles
      if (p.kind === 'sam' && p.homingUnitId !== undefined) {
        const tgt = this.units.find((u) => u.id === p.homingUnitId && u.hp > 0);
        if (tgt) {
          p.tx = tgt.x;
          p.ty = tgt.y;
        }
      }

      if (p.kind === 'bomb' || p.kind === 'artillery') {
        const progress = Math.min(1, p.life / p.maxLife);
        p.fallProgress = progress;
        const sx = p.startX ?? p.x;
        const sy = p.startY ?? p.y;
        p.x = sx + (p.tx - sx) * progress;
        p.y = sy + (p.ty - sy) * progress;

        if (p.kind === 'artillery' && Math.random() < 0.72) {
          this.particles.push({
            kind: 'smoke',
            x: p.x,
            y: p.y - Math.sin(progress * Math.PI) * 165,
            vx: 6,
            vy: -12,
            size: 6,
            endSize: 18,
            life: 0,
            maxLife: 0.48,
            color: '#d1d5db',
            alpha: 0.45,
            rotation: 0,
            rotSpeed: 0,
          });
        }

        if (progress >= 1) {
          this.applySplashDamage(p.team, p.tx, p.ty, p.splashRadius, p.damage, p.airCapable);
          this.spawnExplosion(p.tx, p.ty, p.kind === 'bomb' ? 98 : 80, true);
          this.shakeIntensity = Math.max(this.shakeIntensity, p.kind === 'bomb' ? 11 : 7);
        } else {
          remaining.push(p);
        }
        continue;
      }

      const dx = p.tx - p.x;
      const dy = p.ty - p.y;
      const dist = Math.hypot(dx, dy);
      const stepDist = p.speed * dt;

      if ((p.kind === 'rocket' || p.kind === 'rpg' || p.kind === 'sam') && Math.random() < 0.85) {
        this.particles.push({
          kind: 'smoke',
          x: p.x,
          y: p.y,
          vx: 0,
          vy: 0,
          size: p.kind === 'sam' ? 5 : 4.5,
          endSize: 16,
          life: 0,
          maxLife: 0.42,
          color: p.kind === 'sam' ? '#f8fafc' : '#d1d5db',
          alpha: 0.52,
          rotation: 0,
          rotSpeed: 0,
        });
      }

      if (dist <= stepDist || p.life >= p.maxLife) {
        if (p.splashRadius > 14) {
          this.applySplashDamage(p.team, p.tx, p.ty, p.splashRadius, p.damage, p.airCapable);
          this.spawnExplosion(
            p.tx,
            p.ty,
            p.kind === 'shell' ? 56 : p.kind === 'sam' ? 62 : 42,
            p.kind === 'shell' || p.kind === 'sam' || p.kind === 'rpg'
          );
        } else {
          this.applySplashDamage(p.team, p.tx, p.ty, 28, p.damage, p.airCapable);
          this.spawnSparks(p.tx, p.ty, p.team === 'red' ? '#fca5a5' : '#93c5fd', 4);
        }
      } else {
        p.x += (dx / dist) * stepDist;
        p.y += (dy / dist) * stepDist;
        remaining.push(p);
      }
    }

    this.projectiles = remaining;
  }

  private applySplashDamage(
    attackerTeam: Team,
    x: number,
    y: number,
    radius: number,
    damage: number,
    airCapable: boolean
  ): void {
    const enemyTeam: Team = attackerTeam === 'red' ? 'blue' : 'red';
    const isSingleHit = radius <= 30;
    let hitOne = false;

    for (const u of this.units) {
      if (u.team !== enemyTeam || u.hp <= 0) continue;
      if (u.airUnit && !airCapable) continue;
      const d = Math.hypot(u.x - x, u.y - y);
      if (d <= radius + u.radius) {
        const falloff = isSingleHit ? 1 : Math.max(0.35, 1 - d / (radius + u.radius + 14));
        u.hp -= damage * falloff;
        if (u.hp <= 0) {
          this.onUnitDestroyed(u);
        }
        if (isSingleHit) {
          hitOne = true;
          break;
        }
      }
    }

    if (isSingleHit && hitOne) return;

    // Damage midfield destructible structures on heavy splash hits
    if (radius > 30) {
      for (const s of this.structures) {
        if (s.destroyed) continue;
        if (Math.hypot(s.x - x, s.y - y) <= radius + Math.max(s.w, s.h) * 0.45) {
          s.hp -= damage * 0.65;
          if (s.hp <= 0) {
            s.hp = 0;
            s.destroyed = true;
            this.audio.play('rubble');
            this.spawnExplosion(s.x, s.y, 70, true);
            this.shakeIntensity = Math.max(this.shakeIntensity, 8);
          }
        }
      }
    }

    for (const t of this.turrets) {
      if (!t.alive || t.team !== enemyTeam) continue;
      if (Math.hypot(t.x - x, t.y - y) <= radius + 38) {
        t.hp -= damage;
        if (t.hp <= 0) {
          t.hp = 0;
          t.alive = false;
          this.spawnExplosion(t.x, t.y, 78, true);
          this.shakeIntensity = Math.max(this.shakeIntensity, 8.5);
        }
        if (isSingleHit) return;
      }
    }

    const basePos = enemyTeam === 'red' ? RED_BASE_POS : BLUE_BASE_POS;
    if (Math.hypot(basePos.x - x, basePos.y - y) <= radius + 125) {
      if (enemyTeam === 'red') this.redBaseHp -= damage;
      else this.blueBaseHp -= damage;
    }
  }

  private onUnitDestroyed(u: UnitEntity): void {
    if (u.type === 'infantry' || u.type === 'rpg') {
      this.spawnSparks(u.x, u.y, '#ef4444', 6);
      return;
    }

    const size = u.type === 'jet' ? 110 : u.type === 'tank' ? 78 : u.type === 'heli' ? 70 : 54;
    this.spawnExplosion(u.x, u.y, size, true);
    this.shakeIntensity = Math.max(this.shakeIntensity, u.type === 'jet' ? 12 : u.type === 'tank' ? 7 : 4.5);

    if (u.type === 'jet') {
      this.addFloatingText(u.x, u.y - 30, 'تم إسقاط مقاتلة!', '#38bdf8');
      return;
    }

    // Leave persistent burning wreck hull on the ground!
    this.wrecks.push({
      x: u.x,
      y: u.y,
      angle: u.bodyAngle,
      type: u.type,
      team: u.team,
      life: 18,
      maxLife: 18,
    });
    if (this.wrecks.length > 26) {
      this.wrecks.shift();
    }
  }

  private findNearestEnemy(
    team: Team,
    x: number,
    y: number,
    maxRange: number,
    canHitAir: boolean,
    antiAirOnly: boolean
  ): { id?: number; x: number; y: number } | null {
    const enemyTeam: Team = team === 'red' ? 'blue' : 'red';
    let bestDist = maxRange;
    let best: { id?: number; x: number; y: number } | null = null;

    for (const u of this.units) {
      if (u.team !== enemyTeam || u.hp <= 0) continue;
      if (antiAirOnly && !u.airUnit) continue;
      if (u.airUnit && !canHitAir) continue;
      if (u.type === 'jet' && !antiAirOnly) continue;
      const d = Math.hypot(u.x - x, u.y - y);
      if (d < bestDist) {
        bestDist = d;
        best = { id: u.id, x: u.x, y: u.y };
      }
    }

    if (best || antiAirOnly) return best;

    for (const t of this.turrets) {
      if (!t.alive || t.team !== enemyTeam) continue;
      const d = Math.hypot(t.x - x, t.y - y);
      if (d < bestDist + 24) {
        bestDist = d;
        best = { x: t.x, y: t.y };
      }
    }

    return best;
  }

  private spawnExplosion(x: number, y: number, radius: number, large: boolean): void {
    // Realistic Water Splash Geyser if hitting the river!
    if (this.isInRiver(x)) {
      this.audio.play('water_splash');
      this.particles.push({
        kind: 'water_ring',
        x,
        y,
        vx: 0,
        vy: 0,
        size: 14,
        endSize: radius * 1.45,
        life: 0,
        maxLife: 0.9,
        color: '#e0f2fe',
        alpha: 0.85,
        rotation: 0,
        rotSpeed: 0,
      });
      for (let i = 0; i < 12; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 40 + Math.random() * 140;
        this.particles.push({
          kind: 'water_spray',
          x,
          y,
          vx: Math.cos(ang) * spd * 0.65,
          vy: -60 - Math.random() * 90 + Math.sin(ang) * 35,
          size: 8 + Math.random() * 10,
          endSize: 22,
          life: 0,
          maxLife: 0.65 + Math.random() * 0.3,
          color: i % 2 === 0 ? '#f0f9ff' : '#bae6fd',
          alpha: 0.85,
          rotation: 0,
          rotSpeed: 0,
        });
      }
      return;
    }

    this.audio.play(large ? 'explosion_lg' : 'explosion_sm');
    if (large) this.stampCrater(x, y, Math.min(44, radius * 0.45));

    this.particles.push({
      kind: 'flash',
      x,
      y,
      vx: 0,
      vy: 0,
      size: radius * 1.2,
      endSize: radius * 0.25,
      life: 0,
      maxLife: large ? 0.16 : 0.1,
      color: '#ffffff',
      alpha: 0.94,
      rotation: 0,
      rotSpeed: 0,
    });

    this.particles.push({
      kind: 'ring',
      x,
      y,
      vx: 0,
      vy: 0,
      size: radius * 0.22,
      endSize: radius * 1.68,
      life: 0,
      maxLife: large ? 0.48 : 0.3,
      color: '#fbbf24',
      alpha: 0.8,
      rotation: 0,
      rotSpeed: 0,
    });

    const fireCount = large ? 9 : 5;
    for (let i = 0; i < fireCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = Math.random() * radius * 1.1;
      this.particles.push({
        kind: 'fire',
        x: x + Math.cos(ang) * radius * 0.18,
        y: y + Math.sin(ang) * radius * 0.18,
        vx: Math.cos(ang) * spd * 0.4,
        vy: Math.sin(ang) * spd * 0.4,
        size: radius * (0.3 + Math.random() * 0.28),
        endSize: radius * 0.08,
        life: 0,
        maxLife: 0.38 + Math.random() * 0.28,
        color: i % 3 === 0 ? '#fef08a' : i % 2 === 0 ? '#f97316' : '#dc2626',
        alpha: 0.92,
        rotation: 0,
        rotSpeed: 0,
      });
    }

    const smokeCount = large ? 7 : 3;
    for (let i = 0; i < smokeCount; i++) {
      this.particles.push({
        kind: 'smoke',
        x: x + (Math.random() - 0.5) * radius * 0.5,
        y: y + (Math.random() - 0.5) * radius * 0.5,
        vx: 18 + (Math.random() - 0.5) * 32,
        vy: -24 - Math.random() * 34,
        size: radius * 0.34,
        endSize: radius * 1.14,
        life: 0,
        maxLife: 1.2 + Math.random() * 0.85,
        color: i % 2 === 0 ? '#181d21' : '#2d3338',
        alpha: 0.65,
        rotation: 0,
        rotSpeed: 0,
      });
    }

    const debrisCount = large ? 12 : 5;
    for (let i = 0; i < debrisCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 110 + Math.random() * 240;
      this.particles.push({
        kind: 'debris',
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        size: 4 + Math.random() * 6,
        endSize: 2,
        life: 0,
        maxLife: 0.5 + Math.random() * 0.4,
        color: i % 3 === 0 ? '#f59e0b' : i % 2 === 0 ? '#57534e' : '#334155',
        alpha: 0.95,
        rotation: Math.random() * Math.PI,
        rotSpeed: (Math.random() - 0.5) * 16,
      });
    }
  }

  private spawnSparks(x: number, y: number, color: string, count: number): void {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 65 + Math.random() * 150;
      this.particles.push({
        kind: 'spark',
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        size: 3.2,
        endSize: 0.6,
        life: 0,
        maxLife: 0.2 + Math.random() * 0.14,
        color,
        alpha: 0.95,
        rotation: 0,
        rotSpeed: 0,
      });
    }
  }

  private addFloatingText(x: number, y: number, text: string, color: string): void {
    this.particles.push({
      kind: 'text',
      x,
      y,
      vx: 0,
      vy: -32,
      size: 18,
      endSize: 18,
      life: 0,
      maxLife: 1.8,
      color,
      alpha: 1,
      rotation: 0,
      rotSpeed: 0,
      text,
    });
  }

  private updateParticles(dt: number): void {
    const alive: ParticleEntity[] = [];
    for (const p of this.particles) {
      p.life += dt;
      if (p.life >= p.maxLife) continue;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.kind === 'debris') {
        p.vx *= 0.93;
        p.vy *= 0.93;
      } else if (p.kind === 'water_spray') {
        p.vy += 180 * dt;
      }
      p.rotation += p.rotSpeed * dt;
      alive.push(p);
    }
    if (alive.length > 560) {
      alive.splice(0, alive.length - 560);
    }
    this.particles = alive;
  }

  private stampCrater(x: number, y: number, radius: number): void {
    const s = this.scorchCtx;
    const grad = s.createRadialGradient(x, y, radius * 0.12, x, y, radius);
    grad.addColorStop(0, 'rgba(8, 8, 8, 0.72)');
    grad.addColorStop(0.55, 'rgba(28, 22, 16, 0.42)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    s.fillStyle = grad;
    s.beginPath();
    s.arc(x, y, radius, 0, Math.PI * 2);
    s.fill();
  }

  private stampTreadMark(u: UnitEntity): void {
    const s = this.scorchCtx;
    s.save();
    s.translate(u.x, u.y);
    s.rotate(u.bodyAngle);
    s.fillStyle = 'rgba(18, 15, 10, 0.26)';
    const offset = u.type === 'tank' ? 16 : 12;
    s.fillRect(-7, -offset, 14, 4);
    s.fillRect(-7, offset - 4, 14, 4);
    s.restore();
  }

  private emitHud(): void {
    let redUnits = 0;
    let blueUnits = 0;
    for (const u of this.units) {
      if (u.team === 'red') redUnits++;
      else blueUnits++;
    }
    const redReserveCount = this.getTotalReserve('red');
    const blueReserveCount = this.getTotalReserve('blue');
    const topRed = this.getTopContributors(this.redScores);
    const topBlue = this.getTopContributors(this.blueScores);

    this.callbacks.onHudUpdate({
      phase: this.paused ? 'PAUSED' : this.phase,
      mapId: this.currentMapId,
      lightingMode: this.settings.lightingMode,
      redBaseHp: Math.round(this.redBaseHp),
      redBaseMaxHp: BASE_MAX_HP,
      blueBaseHp: Math.round(this.blueBaseHp),
      blueBaseMaxHp: BASE_MAX_HP,
      redUnits,
      blueUnits,
      redReserveCount,
      blueReserveCount,
      redTotalUnits: redUnits + redReserveCount + this.spawnQueue.filter((q) => q.team === 'red').length,
      blueTotalUnits: blueUnits + blueReserveCount + this.spawnQueue.filter((q) => q.team === 'blue').length,
      redWins: this.redWins,
      blueWins: this.blueWins,
      roundNumber: this.roundNumber,
      roundSeconds: Math.floor(this.roundSeconds),
      prepCountdown: Math.max(0, Math.ceil(this.prepCountdown)),
      prepDuration: Math.round(this.prepDuration),
      restartCountdown: Math.max(0, Math.ceil(this.restartCountdown)),
      winner: this.winner,
      desperateTeam: this.desperateTeam,
      redMvp: topRed[0] ?? null,
      blueMvp: topBlue[0] ?? null,
      topRed,
      topBlue,
      megaAlert: this.megaAlert,
      queueDepth: this.spawnQueue.length,
      feed: [...this.feed],
      activeViewerCount: this.callbacks.getViewerCount(),
      recentWinnerBanner: this.phase === 'VICTORY_COUNTDOWN',
    });
  }

  private render(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const displayWidth = Math.max(1, this.canvas.clientWidth);
    const displayHeight = Math.max(1, this.canvas.clientHeight);
    const targetW = Math.round(displayWidth * dpr);
    const targetH = Math.round(displayHeight * dpr);

    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }

    const mapImg = this.mapCache.get(this.currentMapId) ?? null;

    renderBattlefieldFrame(this.ctx, targetW, targetH, {
      mapId: this.currentMapId,
      lightingMode: this.settings.lightingMode,
      mapImage: mapImg,
      mapLoaded: mapImg !== null,
      scorchCanvas: this.scorchCanvas,
      time: this.roundSeconds,
      radarAngle: this.radarAngle,
      shakeIntensity: this.shakeIntensity,
      phase: this.phase,
      desperateTeam: this.desperateTeam,
      redBaseHp: this.redBaseHp,
      blueBaseHp: this.blueBaseHp,
      baseMaxHp: BASE_MAX_HP,
      showSenderNames: this.settings.showSenderNames,
      structures: this.structures,
      wrecks: this.wrecks,
      turrets: this.turrets,
      units: this.units,
      projectiles: this.projectiles,
      particles: this.particles,
    });
  }
}
