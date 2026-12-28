import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { TacticalAudioMixer } from '../game/audio';
import {
  BattleFeedItem,
  GamePhase,
  GameSettings,
  HudSnapshot,
  MAP_CATALOG,
  MAP_ORDER,
  MapId,
  MatchStats,
  MegaAlert,
  MvpEntry,
  SpawnCommand,
  Team,
  UNIT_SPECS,
  UnitType,
} from '../game/types';
import {
  buildFortifiedBase,
  buildMidfieldStructures,
  DestructibleStructure3D,
  FortifiedBaseRig,
} from './bases';
import { createUnitModelFactory, UnitMeshRig, UnitModelFactory } from './models';
import {
  BASE_HALF_D,
  BASE_HALF_W,
  BLUE_BASE_X,
  BLUE_BASES,
  BRIDGE_DECK_Y,
  BRIDGE_Z,
  buildTerrainWorld,
  COURTYARD_TOP_Y,
  groundHeightAt,
  isPointInRiver,
  isPointOnBridge,
  LANE_Z,
  mapHasRiver,
  RED_BASE_X,
  RED_BASES,
  riverCenterAtZ,
  ROAD_HALF_WIDTH_MAIN,
  ROAD_HALF_WIDTH_SIDE,
  roadHeightAt,
  TerrainBundle,
  WORLD_3D_D,
  WORLD_3D_W,
} from './terrain';
import { createTextureBundle, TextureBundle } from './textures';

export type CameraPresetId =
  | 'director'
  | 'overview'
  | 'frontline'
  | 'red_base'
  | 'blue_base'
  | 'red_airbase'
  | 'blue_airbase'
  | 'ground'
  | 'tour';

export interface RadarUnitDot {
  x: number;
  z: number;
  team: Team;
  air: boolean;
  heavy: boolean;
}

export interface RadarSnapshot {
  mapId: MapId;
  units: RadarUnitDot[];
  camX: number;
  camZ: number;
  hotX: number;
  hotZ: number;
}

export interface EngineCallbacks3D {
  onHudUpdate: (snapshot: HudSnapshot) => void;
  onStatsChange: (stats: MatchStats) => void;
  onMapAutoChange?: (mapId: MapId) => void;
  onDirectorLabel?: (label: string | null) => void;
  onRadarUpdate?: (radar: RadarSnapshot) => void;
  onWebglLost?: () => void;
  getViewerCount: () => number;
}

type HeliPhase = 'spooling' | 'takeoff' | 'combat' | 'crashing';

interface Unit3D {
  id: number;
  team: Team;
  type: UnitType;
  rig: UnitMeshRig;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  targetYaw: number;
  hp: number;
  maxHp: number;
  damage: number;
  range: number;
  speed: number;
  fireRate: number;
  splashRadius: number;
  radius: number;
  cooldown: number;
  laneZ: number;
  targetBridgeZ: number;
  sender: string;
  airUnit: boolean;
  antiAirOnly?: boolean;
  recoil: number;
  walkCycle: number;
  // Helicopter pad takeoff & crash lifecycle
  heliPhase?: HeliPhase;
  padIndex?: number;
  rotorRpm?: number;
  spoolTimer?: number;
  cruiseAlt?: number;
  bankAngle?: number;
  // Jet strike lifecycle
  bombsDropped?: number;
  bombTimer?: number;
  jetDirX?: number;
  jetDirZ?: number;
  jetPhase?: 'runway' | 'climb' | 'strike';
  jetSpeedCur?: number;
  jetTargetAlt?: number;
  jetGoalYaw?: number;
  jetTargetX?: number;
  jetTargetZ?: number;
  // Ground rollout from separated facility via paved road waypoints
  leavingGate?: boolean;
  waypoints?: { x: number; z: number }[];
  // Combat telemetry & smoothed camera heading
  lastFiredAt: number;
  inCombat: boolean;
  camHeadingX: number;
  camHeadingZ: number;
  // Tactical floating marker / health bar sprites
  hpBg?: THREE.Sprite;
  hpFill?: THREE.Sprite;
  hpBaseW?: number;
  hpYOff?: number;
  hpShownPct?: number;
  smokeTimer: number;
  dustTimer: number;
}

interface ObstacleBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  maxY: number;
}

interface Projectile3D {
  id: number;
  team: Team;
  mesh: THREE.Mesh;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  damage: number;
  splashRadius: number;
  airCapable: boolean;
  homingUnitId?: number;
  kind: 'bullet' | 'shell' | 'rocket' | 'sam' | 'mlrs' | 'bomb';
  life: number;
  maxLife: number;
}

interface Particle3D {
  sprite: THREE.Sprite;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  scale0: number;
  scale1: number;
  life: number;
  maxLife: number;
  baseOpacity: number;
  kind: 'smoke' | 'fire' | 'dust' | 'water' | 'flash';
}

interface ShockwaveRing {
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
  maxScale: number;
}

interface Wreck3D {
  mesh: THREE.Group;
  x: number;
  y: number;
  z: number;
  smokeTimer: number;
}

interface SpawnQueueItem {
  team: Team;
  unit: UnitType;
  sender: string;
  source: SpawnCommand['source'];
  coins?: number;
  giftName?: string;
  avatarUrl?: string;
  forcedPadIdx?: number;
}

interface DirectorShot {
  unitId: number;
  team: Team;
  unitType: UnitType;
  sender: string;
  priority: number;
  startedAt: number;
  minHold: number;
  maxDuration: number;
  phase: 'launch' | 'engage';
  label: string;
  sideSign: number; // locked per shot — zero z=0 whiplash!
  isResume?: boolean;
  isCommandPanorama?: boolean;
  impactLocked?: boolean;
  impactX?: number;
  impactZ?: number;
  impactAt?: number;
}

interface AssaultTask {
  delay: number;
  team: Team;
  unit: UnitType;
  laneZ: number;
  forcedPadIdx?: number;
}

interface StagingFocusShot {
  team: Team;
  sector: 'infantry' | 'apc' | 'tank' | 'heavy' | 'all';
  label: string;
  startedAt: number;
  duration: number;
  sideSign: number;
  cutPending: boolean;
}

interface ReserveVisualTeam {
  infantry: THREE.InstancedMesh;
  infantryHead: THREE.InstancedMesh;
  apc: THREE.InstancedMesh;
  tank: THREE.InstancedMesh;
  tankTurret: THREE.InstancedMesh;
  heavy: THREE.InstancedMesh;
  dirty: boolean;
}

const RESERVE_CAP = {
  infantry: 2400,
  apc: 220,
  tank: 180,
  heavy: 64,
} as const;

const DIRECTOR_PRIORITY: Record<UnitType, number> = {
  jet: 100,
  heli: 88,
  artillery: 78,
  sam: 74,
  tank: 66,
  apc: 54,
  rpg: 44,
  infantry: 40,
};

const BASE_MAX_HP_3D = 11500;
const FIXED_DT = 1 / 60;
const COORD_SCALE = 0.62; // Scales ranges & speeds across grand 2400×1360m theater

const CAMERA_PRESETS: Record<
  Exclude<CameraPresetId, 'tour' | 'director'>,
  { pos: THREE.Vector3; target: THREE.Vector3 }
> = {
  overview: {
    pos: new THREE.Vector3(0, 680, 1180),
    target: new THREE.Vector3(0, 10, 0),
  },
  frontline: {
    pos: new THREE.Vector3(0, 118, 340),
    target: new THREE.Vector3(0, 8, 0),
  },
  red_base: {
    pos: new THREE.Vector3(RED_BASE_X - 180, 265, 440),
    target: new THREE.Vector3(RED_BASE_X - 110, 10, 0),
  },
  blue_base: {
    pos: new THREE.Vector3(BLUE_BASE_X + 180, 265, 440),
    target: new THREE.Vector3(BLUE_BASE_X + 110, 10, 0),
  },
  red_airbase: {
    pos: new THREE.Vector3(RED_BASES.airbase.x + 175, 118, RED_BASES.airbase.z - 165),
    target: new THREE.Vector3(RED_BASES.airbase.x + 15, 10, RED_BASES.airbase.z),
  },
  blue_airbase: {
    pos: new THREE.Vector3(BLUE_BASES.airbase.x - 175, 118, BLUE_BASES.airbase.z - 165),
    target: new THREE.Vector3(BLUE_BASES.airbase.x - 15, 10, BLUE_BASES.airbase.z),
  },
  ground: {
    pos: new THREE.Vector3(-160, 32, 130),
    target: new THREE.Vector3(65, 8, 0),
  },
};

const TOUR_SEQUENCE: Exclude<CameraPresetId, 'tour' | 'director'>[] = [
  'overview',
  'red_base',
  'red_airbase',
  'frontline',
  'blue_airbase',
  'blue_base',
  'ground',
];

function detectSoftwareGl(gl: WebGLRenderingContext | WebGL2RenderingContext): boolean {
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (!ext) return false;
    const rendererStr = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '');
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(rendererStr);
  } catch {
    return false;
  }
}

export class MilitaryBattleEngine3D {
  private mountEl: HTMLElement;
  private audio: TacticalAudioMixer;
  private settings: GameSettings;
  private callbacks: EngineCallbacks3D;

  private renderer: THREE.WebGLRenderer;
  private isSoftwareGl = false;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private pmrem: THREE.PMREMGenerator;
  private envTarget: THREE.WebGLRenderTarget;
  private textures: TextureBundle;
  private modelFactory: UnitModelFactory;

  private skyDome: THREE.Mesh;
  private skyUniforms: {
    topColor: { value: THREE.Color };
    horizonColor: { value: THREE.Color };
    sunDir: { value: THREE.Vector3 };
    sunColor: { value: THREE.Color };
    nightMix: { value: number };
  };
  private stars: THREE.Points;

  private sunLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private moonLight: THREE.DirectionalLight;

  private terrain: TerrainBundle | null = null;
  private redBase: FortifiedBaseRig;
  private blueBase: FortifiedBaseRig;
  private midfield: { group: THREE.Group; list: DestructibleStructure3D[]; dispose: () => void } | null = null;

  private currentMapId: MapId;
  private lightingMode: 'day' | 'night';

  private rafId: number | null = null;
  private lastFrameTime = 0;
  private accumulator = 0;
  private hudEmitTimer = 0;
  private radarEmitTimer = 0;
  private elapsedTime = 0; // advances only while unpaused (sim clock!)
  private ambientTime = 0; // continuous ambient clock for water/flags/radar dishes
  private paused = false;

  // Camera & Smart Director v2 state
  private activePreset: CameraPresetId = 'director';
  private lerpGoalPos: THREE.Vector3 | null = null;
  private lerpGoalTarget: THREE.Vector3 | null = null;
  private tourIndex = 0;
  private tourTimer = 0;
  private shakeIntensity = 0;
  private directorActive: DirectorShot | null = null;
  private directorResumeStack: DirectorShot[] = [];
  private directorManualPauseUntil = 0;
  private lastDirectorLabelSent: string | null = null;
  private dirGoalPos = new THREE.Vector3();
  private dirGoalTarget = new THREE.Vector3();
  private dirOrbitAngle = 0;
  private hotClusterX = 0;
  private hotClusterZ = 0;
  private hotClusterCellKey = '';
  private obstacleBoxes: ObstacleBox[] = [];
  private isPointerDown = false;
  private dragPausedThisGesture = false;

  // Raycasting & hover highlights for H helipads, bases & stone gates
  private raycaster = new THREE.Raycaster();
  private pointerNdc = new THREE.Vector2();
  private downClient = new THREE.Vector2();
  private clickables: THREE.Object3D[] = [];
  private hoveredKey: string | null = null;

  // Shared projectile geometries/materials
  private projGeos = {
    bullet: new THREE.BoxGeometry(3.8, 0.28, 0.28),
    shell: new THREE.SphereGeometry(0.58, 7, 7),
    rocket: new THREE.CylinderGeometry(0.24, 0.34, 3.6, 6),
    bomb: new THREE.CylinderGeometry(0.42, 0.72, 2.8, 8),
    shockRing: new THREE.RingGeometry(0.85, 1.0, 28),
    crater: new THREE.PlaneGeometry(1, 1),
  };
  private projMats = {
    redBullet: new THREE.MeshBasicMaterial({ color: 0xffa652 }),
    blueBullet: new THREE.MeshBasicMaterial({ color: 0x7fd4ff }),
    shell: new THREE.MeshBasicMaterial({ color: 0xffe082 }),
    rocket: new THREE.MeshBasicMaterial({ color: 0xffcf56 }),
    sam: new THREE.MeshBasicMaterial({ color: 0xf8fafc }),
    bomb: new THREE.MeshBasicMaterial({ color: 0x1e2022 }),
    hpBg: new THREE.SpriteMaterial({ color: 0x0b0f12, transparent: true, opacity: 0.78, depthTest: false }),
    hpRed: new THREE.SpriteMaterial({ color: 0xef4444, transparent: true, opacity: 0.94, depthTest: false }),
    hpBlue: new THREE.SpriteMaterial({ color: 0x3b82f6, transparent: true, opacity: 0.94, depthTest: false }),
  };

  // Pre-allocated math helpers (Zero-GC loop)
  private scratchDummy = new THREE.Object3D();
  private scratchLookTarget = new THREE.Vector3();
  private scratchShakeOffset = new THREE.Vector3();
  private wheelHandler!: (e: WheelEvent) => void;

  // Simulation state
  private nextId = 1;
  private nextFeedId = 1;
  private nextAlertId = 1;
  private phase: GamePhase = 'LOBBY';
  private prepDuration = 120;
  private prepCountdown = 120;
  private lobbyTourTimer = 0;
  private redBaseHp = BASE_MAX_HP_3D;
  private blueBaseHp = BASE_MAX_HP_3D;
  private redWins = 0;
  private blueWins = 0;
  private roundNumber = 1;
  private roundSeconds = 0;
  private restartCountdown = 0;
  private winner: Team | null = null;
  private desperateTeam: Team | null = null;
  private desperateCooldown = 0;
  private botTimer = 0;
  private spawnReleaseTimer = 0;
  private reservePullTimer = 0;
  private laneCycle = 0;
  private jetVectorCycle = 0;
  private baseSmokeTimer = 0;
  private megaAlert: MegaAlert | null = null;
  private padCycle: Record<Team, number> = { red: 0, blue: 0 };

  // Hybrid Dual-Tier Army Engine: InstancedMesh reserve battalions at rear staging yards
  private reserveCounts: Record<Team, Record<UnitType, number>> = {
    red: { infantry: 0, rpg: 0, apc: 0, tank: 0, sam: 0, artillery: 0, heli: 0, jet: 0 },
    blue: { infantry: 0, rpg: 0, apc: 0, tank: 0, sam: 0, artillery: 0, heli: 0, jet: 0 },
  };
  private reserveGeos!: {
    infantry: THREE.BoxGeometry;
    infantryHead: THREE.BoxGeometry;
    apc: THREE.BoxGeometry;
    tank: THREE.BoxGeometry;
    tankTurret: THREE.BoxGeometry;
    heavy: THREE.BoxGeometry;
  };
  private reserveMats!: Record<Team, {
    infantry: THREE.MeshStandardMaterial;
    infantryHead: THREE.MeshStandardMaterial;
    apc: THREE.MeshStandardMaterial;
    tank: THREE.MeshStandardMaterial;
    tankTurret: THREE.MeshStandardMaterial;
    heavy: THREE.MeshStandardMaterial;
  }>;
  private reserveVisuals!: Record<Team, ReserveVisualTeam>;
  private stagingRealRigs: Record<Team, UnitMeshRig[]> = { red: [], blue: [] };
  private stagingRealCountsKey: Record<Team, string> = { red: '', blue: '' };
  private assaultTasks: AssaultTask[] = [];
  private commandPanoramaUntil = 0;
  private commandPanoramaTeam: Team | null = null;
  private stagingFocus: StagingFocusShot | null = null;
  private lastLobbySlot = -1;

  private units: Unit3D[] = [];
  private projectiles: Projectile3D[] = [];
  private particles: Particle3D[] = [];
  private shockwaves: ShockwaveRing[] = [];
  private craters: THREE.Mesh[] = [];
  private wrecks: Wreck3D[] = [];
  private spawnQueue: SpawnQueueItem[] = [];
  private feed: BattleFeedItem[] = [];
  private redScores = new Map<string, { score: number; avatarUrl?: string }>();
  private blueScores = new Map<string, { score: number; avatarUrl?: string }>();

  private resizeObserver: ResizeObserver;
  private contextLostHandler: (e: Event) => void;
  private pointerDownHandler: (e: PointerEvent) => void;
  private pointerUpHandler: (e: PointerEvent) => void;
  private pointerMoveHandler: (e: PointerEvent) => void;
  private controlStartHandler: () => void;

  constructor(
    mountEl: HTMLElement,
    settings: GameSettings,
    initialStats: MatchStats,
    audio: TacticalAudioMixer,
    callbacks: EngineCallbacks3D
  ) {
    this.mountEl = mountEl;
    this.settings = settings;
    this.currentMapId = settings.mapId;
    this.lightingMode = settings.lightingMode;
    this.audio = audio;
    this.callbacks = callbacks;
    this.redWins = initialStats.redWins;
    this.blueWins = initialStats.blueWins;
    this.roundNumber = initialStats.roundNumber;

    // Align cylinder projectiles forward along +Z so lookAt aims nose straight along velocity!
    this.projGeos.bullet.rotateY(Math.PI / 2);
    this.projGeos.rocket.rotateX(Math.PI / 2);
    this.projGeos.bomb.rotateX(Math.PI / 2);
    this.projGeos.shockRing.rotateX(-Math.PI / 2);
    this.projGeos.crater.rotateX(-Math.PI / 2);

    const width = Math.max(320, mountEl.clientWidth);
    const height = Math.max(180, mountEl.clientHeight);
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.isSoftwareGl = detectSoftwareGl(this.renderer.getContext());
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    mountEl.appendChild(this.renderer.domElement);

    this.contextLostHandler = (e) => {
      e.preventDefault();
      if (this.callbacks.onWebglLost) this.callbacks.onWebglLost();
    };
    this.renderer.domElement.addEventListener('webglcontextlost', this.contextLostHandler);

    this.scene = new THREE.Scene();
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envTarget = this.pmrem.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = this.envTarget.texture;
    this.scene.environmentIntensity = 0.65;

    // === PROCEDURAL ATMOSPHERIC SKY DOME (Sun Disc + Horizon Gradient + Starfield) ===
    this.skyUniforms = {
      topColor: { value: new THREE.Color(0x3a76b8) },
      horizonColor: { value: new THREE.Color(0xcde2f2) },
      sunDir: { value: new THREE.Vector3(0.45, 0.62, 0.42).normalize() },
      sunColor: { value: new THREE.Color(0xfff0c8) },
      nightMix: { value: 0.0 },
    };
    const skyGeo = new THREE.SphereGeometry(3400, 32, 18);
    const skyMat = new THREE.ShaderMaterial({
      uniforms: this.skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: `
        varying vec3 vWorldDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        varying vec3 vWorldDir;
        uniform vec3 topColor;
        uniform vec3 horizonColor;
        uniform vec3 sunDir;
        uniform vec3 sunColor;
        uniform float nightMix;
        void main() {
          float h = clamp(vWorldDir.y, 0.0, 1.0);
          vec3 col = mix(horizonColor, topColor, pow(h, 0.58));
          float sunDot = max(dot(normalize(vWorldDir), normalize(sunDir)), 0.0);
          float disc = smoothstep(0.9982, 0.9994, sunDot);
          float halo = pow(sunDot, 16.0) * (0.35 - 0.18 * nightMix);
          col += sunColor * (disc * 1.4 + halo);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.skyDome = new THREE.Mesh(skyGeo, skyMat);
    this.scene.add(this.skyDome);

    // Night Starfield
    const starCount = 1100;
    const starPos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(Math.random() * 0.88);
      const rad = 3200;
      starPos[i * 3] = rad * Math.sin(phi) * Math.cos(theta);
      starPos[i * 3 + 1] = rad * Math.cos(phi) + 120;
      starPos[i * 3 + 2] = rad * Math.sin(phi) * Math.sin(theta);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    const starMat = new THREE.PointsMaterial({ color: 0xe6f0ff, size: 4.2, transparent: true, opacity: 0.0 });
    this.stars = new THREE.Points(starGeo, starMat);
    this.scene.add(this.stars);

    // Camera & OrbitControls (start showing grand Dual-Camp panorama in LOBBY!)
    this.camera = new THREE.PerspectiveCamera(46, width / height, 2.0, 6200);
    this.camera.position.copy(CAMERA_PRESETS.overview.pos);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.target.copy(CAMERA_PRESETS.overview.target);
    this.controls.minDistance = 28;
    this.controls.maxDistance = 1950;
    this.controls.maxPolarAngle = Math.PI * 0.48;
    this.controls.minPolarAngle = 0.14;
    this.controls.enablePan = true;
    this.controls.screenSpacePanning = false;
    this.controls.update();

    this.controlStartHandler = () => {
      this.lerpGoalPos = null;
      this.lerpGoalTarget = null;
    };
    this.controls.addEventListener('start', this.controlStartHandler);

    this.wheelHandler = () => {
      this.lerpGoalPos = null;
      this.lerpGoalTarget = null;
      if (this.activePreset === 'director') {
        this.directorManualPauseUntil = this.elapsedTime + 7.5;
        this.emitDirectorLabel('تحكم يدوي (يعود المخرج تلقائياً)');
      }
    };
    this.renderer.domElement.addEventListener('wheel', this.wheelHandler, { passive: true });

    // Dynamic Lighting Rig
    this.hemiLight = new THREE.HemisphereLight(0xc2e2ff, 0x5c533c, 0.92);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff1d4, 2.4);
    this.sunLight.position.set(580, 740, 480);
    this.sunLight.castShadow = true;
    const sSize = this.isSoftwareGl ? 1024 : 2048;
    this.sunLight.shadow.mapSize.set(sSize, sSize);
    this.sunLight.shadow.camera.near = 100;
    this.sunLight.shadow.camera.far = 2800;
    this.sunLight.shadow.camera.left = -1150;
    this.sunLight.shadow.camera.right = 1150;
    this.sunLight.shadow.camera.top = 680;
    this.sunLight.shadow.camera.bottom = -680;
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.95;
    this.scene.add(this.sunLight);

    this.moonLight = new THREE.DirectionalLight(0x7aa8e8, 0.0);
    this.moonLight.position.set(-400, 420, -320);
    this.scene.add(this.moonLight);

    // Textures & Unit Models
    this.textures = createTextureBundle(this.renderer.capabilities.getMaxAnisotropy());
    this.modelFactory = createUnitModelFactory(this.textures);

    // Build Monumental Citadels + 4 Separated Dedicated Military Bases per faction!
    this.redBase = buildFortifiedBase('red', this.textures);
    this.blueBase = buildFortifiedBase('blue', this.textures);
    this.scene.add(this.redBase.group, this.blueBase.group);
    this.clickables = [
      ...this.redBase.helipadHitMeshes,
      this.redBase.gateHitMesh,
      this.redBase.barracksHitMesh,
      this.redBase.armorHitMesh,
      this.redBase.fireBaseHitMesh,
      ...this.blueBase.helipadHitMeshes,
      this.blueBase.gateHitMesh,
      this.blueBase.barracksHitMesh,
      this.blueBase.armorHitMesh,
      this.blueBase.fireBaseHitMesh,
    ];

    this.initReserveBattalions();
    this.rebuildMap(this.currentMapId);
    this.applyLighting();

    this.buildObstacleBoxes();

    // Pointer hover + click raycasting for ALL interactive military bases & H helipads
    this.pointerDownHandler = (e) => {
      this.downClient.set(e.clientX, e.clientY);
      this.isPointerDown = true;
      this.dragPausedThisGesture = false;
    };
    this.pointerMoveHandler = (e) => {
      if (this.isPointerDown && this.activePreset === 'director' && !this.dragPausedThisGesture) {
        const dragDist = Math.hypot(e.clientX - this.downClient.x, e.clientY - this.downClient.y);
        if (dragDist > 14) {
          this.dragPausedThisGesture = true;
          this.directorManualPauseUntil = this.elapsedTime + 7.5;
          this.emitDirectorLabel('تحكم يدوي (يعود المخرج تلقائياً)');
        }
      }
      const rect = this.renderer.domElement.getBoundingClientRect();
      this.pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.raycaster.setFromCamera(this.pointerNdc, this.camera);
      const hits = this.raycaster.intersectObjects(this.clickables, false);
      if (hits.length > 0) {
        const d = hits[0].object.userData as { action: string; team: Team; padIndex?: number };
        this.hoveredKey = `${d.team}:${d.action}:${d.padIndex ?? 0}`;
        this.renderer.domElement.style.cursor = 'pointer';
      } else {
        this.hoveredKey = null;
        this.renderer.domElement.style.cursor = 'grab';
      }
    };
    this.pointerUpHandler = (e) => {
      this.isPointerDown = false;
      this.dragPausedThisGesture = false;
      const dist = Math.hypot(e.clientX - this.downClient.x, e.clientY - this.downClient.y);
      if (dist > 6) return;
      const rect = this.renderer.domElement.getBoundingClientRect();
      this.pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.raycaster.setFromCamera(this.pointerNdc, this.camera);
      const hits = this.raycaster.intersectObjects(this.clickables, false);
      if (hits.length > 0) {
        const data = hits[0].object.userData as { action: string; team: Team; padIndex?: number };
        this.audio.unlock();
        if (data.action === 'spawn_heli') {
          this.spawnQueue.push({
            team: data.team,
            unit: 'heli',
            sender: 'القاعدة الجوية H',
            source: 'manual',
            forcedPadIdx: data.padIndex,
          });
          this.audio.play('spawn');
        } else if (data.action === 'spawn_infantry') {
          this.enqueueSpawn({
            team: data.team,
            unit: Math.random() < 0.7 ? 'infantry' : 'rpg',
            count: 1,
            sender: 'الثكنات العسكرية',
            source: 'manual',
          });
        } else if (data.action === 'spawn_artillery') {
          this.enqueueSpawn({
            team: data.team,
            unit: Math.random() < 0.55 ? 'artillery' : 'sam',
            count: 1,
            sender: 'بطارية المدفعية',
            source: 'manual',
          });
        } else if (data.action === 'spawn_gate') {
          this.spawnUnit(
            data.team,
            Math.random() < 0.55 ? 'tank' : 'apc',
            'بوابة القيادة',
            data.team === 'red' ? RED_BASE_X + 54 : BLUE_BASE_X - 54,
            0,
            undefined,
            'manual'
          );
        } else if (data.action === 'spawn_armor' || data.action === 'spawn_vehicle') {
          this.enqueueSpawn({
            team: data.team,
            unit: Math.random() < 0.55 ? 'tank' : 'apc',
            count: 1,
            sender: 'مستودع المدرّعات',
            source: 'manual',
          });
        }
      }
    };

    this.renderer.domElement.addEventListener('pointerdown', this.pointerDownHandler);
    this.renderer.domElement.addEventListener('pointermove', this.pointerMoveHandler);
    this.renderer.domElement.addEventListener('pointerup', this.pointerUpHandler);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(mountEl);

    this.initRound(false);
    // Start FIRST FRAME right in a tight cinematic close-up of Red's real assembled army!
    const openingShot = this.getStagingShotPose('red', 'infantry', 1);
    this.camera.position.copy(openingShot.pos);
    this.controls.target.copy(openingShot.target);
    this.controls.update();
    this.emitDirectorLabel('استعراض الجيش الأحمر المهيأ');
  }

  private handleResize(): void {
    const w = Math.max(320, this.mountEl.clientWidth);
    const h = Math.max(180, this.mountEl.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  private rebuildMap(mapId: MapId): void {
    if (this.terrain) {
      this.scene.remove(this.terrain.group);
      this.terrain.dispose();
    }
    if (this.midfield) {
      this.scene.remove(this.midfield.group);
      this.midfield.dispose();
    }
    this.clearCraters();
    this.terrain = buildTerrainWorld(mapId, this.textures, this.isSoftwareGl);
    this.scene.add(this.terrain.group);
    this.midfield = buildMidfieldStructures(mapId, this.textures);
    this.scene.add(this.midfield.group);
    this.applyLighting();
  }

  private applyLighting(): void {
    const isNight = this.lightingMode === 'night';
    const topHex = isNight
      ? 0x050a14
      : this.currentMapId === 'desert'
      ? 0x4c79ad
      : this.currentMapId === 'winter'
      ? 0x5c80a6
      : this.currentMapId === 'urban'
      ? 0x536675
      : 0x3574b8;
    const horizonHex = isNight
      ? 0x13223b
      : this.currentMapId === 'desert'
      ? 0xdcc49c
      : this.currentMapId === 'winter'
      ? 0xcbdbe8
      : this.currentMapId === 'urban'
      ? 0x9aa4ac
      : 0xc2daf0;

    this.skyUniforms.topColor.value.setHex(topHex);
    this.skyUniforms.horizonColor.value.setHex(horizonHex);
    this.skyUniforms.sunColor.value.setHex(isNight ? 0xd9e8ff : 0xfff0c4);
    this.skyUniforms.sunDir.value.set(isNight ? -0.45 : 0.45, isNight ? 0.52 : 0.58, isNight ? -0.4 : 0.42).normalize();
    this.skyUniforms.nightMix.value = isNight ? 1.0 : 0.0;
    (this.stars.material as THREE.PointsMaterial).opacity = isNight ? 0.85 : 0.0;

    this.scene.fog = new THREE.FogExp2(horizonHex, isNight ? 0.00062 : 0.00036);

    this.sunLight.intensity = isNight ? 0.0 : this.currentMapId === 'desert' ? 2.55 : 2.25;
    this.moonLight.intensity = isNight ? 0.85 : 0.0;
    this.hemiLight.intensity = isNight ? 0.36 : 0.94;
    this.hemiLight.color.setHex(isNight ? 0x2f4d82 : 0xcce8ff);
    this.scene.environmentIntensity = isNight ? 0.25 : 0.68;
    this.renderer.toneMappingExposure = isNight ? 1.15 : 1.06;

    const beamOpacity = isNight ? 0.16 : 0.0;
    for (const rig of [this.redBase, this.blueBase]) {
      for (const t of rig.turrets) {
        (t.searchlightBeam.material as THREE.MeshBasicMaterial).opacity = beamOpacity;
      }
    }
  }

  public setCameraPreset(preset: CameraPresetId): void {
    this.activePreset = preset;
    this.directorManualPauseUntil = 0;
    if (preset === 'director') {
      this.lerpGoalPos = null;
      this.lerpGoalTarget = null;
      this.emitDirectorLabel(this.directorActive?.label ?? 'المخرج الذكي: متابعة الجبهة');
    } else if (preset === 'tour') {
      this.tourIndex = 0;
      this.tourTimer = 0;
      const key = TOUR_SEQUENCE[0];
      this.lerpGoalPos = CAMERA_PRESETS[key].pos.clone();
      this.lerpGoalTarget = CAMERA_PRESETS[key].target.clone();
      this.emitDirectorLabel(null);
    } else {
      this.lerpGoalPos = CAMERA_PRESETS[preset].pos.clone();
      this.lerpGoalTarget = CAMERA_PRESETS[preset].target.clone();
      this.emitDirectorLabel(null);
    }
  }

  private emitDirectorLabel(label: string | null): void {
    if (label === this.lastDirectorLabelSent) return;
    this.lastDirectorLabelSent = label;
    this.callbacks.onDirectorLabel?.(label);
  }

  public panCameraToWorld(wx: number, wz: number): void {
    const cx = Math.max(-WORLD_3D_W * 0.48, Math.min(WORLD_3D_W * 0.48, wx));
    const cz = Math.max(-WORLD_3D_D * 0.48, Math.min(WORLD_3D_D * 0.48, wz));
    const offset = this.camera.position.clone().sub(this.controls.target);
    const dist = Math.min(480, Math.max(120, offset.length()));
    offset.normalize().multiplyScalar(dist);
    this.lerpGoalTarget = new THREE.Vector3(cx, groundHeightAt(cx, cz, this.currentMapId) + 8, cz);
    this.lerpGoalPos = this.lerpGoalTarget.clone().add(offset);
    if (this.activePreset === 'director') {
      this.directorManualPauseUntil = this.elapsedTime + 8.0;
      this.emitDirectorLabel('تحكم عبر الرادار (يعود المخرج تلقائياً)');
    }
  }

  private buildObstacleBoxes(): void {
    const boxes: ObstacleBox[] = [];
    for (const [b, frontDir] of [
      [RED_BASES, 1],
      [BLUE_BASES, -1],
    ] as const) {
      // Main Command Citadel walls & corner bastion towers
      boxes.push({
        minX: b.citadel.x - BASE_HALF_W - 10,
        maxX: b.citadel.x + BASE_HALF_W + 10,
        minZ: -BASE_HALF_D - 10,
        maxZ: BASE_HALF_D + 10,
        maxY: 26,
      });
      // Barracks buildings
      boxes.push({
        minX: b.barracks.x - 36,
        maxX: b.barracks.x + 36,
        minZ: b.barracks.z - 32,
        maxZ: b.barracks.z + 32,
        maxY: 13,
      });
      // Armor Depot heavy hangars
      boxes.push({
        minX: b.armorDepot.x - 42,
        maxX: b.armorDepot.x + 42,
        minZ: b.armorDepot.z - 37,
        maxZ: b.armorDepot.z + 37,
        maxY: 15,
      });
      // Artillery & SAM Fire Base bunker / radar
      boxes.push({
        minX: b.fireBase.x - 44,
        maxX: b.fireBase.x + 44,
        minZ: b.fireBase.z - 36,
        maxZ: b.fireBase.z + 36,
        maxY: 16,
      });
      // Airbase Fighter Hangar
      const hangX = b.airbase.x - frontDir * 30;
      boxes.push({
        minX: hangX - 24,
        maxX: hangX + 24,
        minZ: b.airbase.z + 8,
        maxZ: b.airbase.z + 44,
        maxY: 17,
      });
      // Airbase Tall ATC Tower
      const atcX = b.airbase.x - frontDir * 68;
      boxes.push({
        minX: atcX - 14,
        maxX: atcX + 14,
        minZ: b.airbase.z + 8,
        maxZ: b.airbase.z + 36,
        maxY: 36,
      });
    }
    this.obstacleBoxes = boxes;
  }

  private loftAboveObstacles(pos: THREE.Vector3, target: THREE.Vector3): void {
    const pad = 6;
    const minGround = groundHeightAt(pos.x, pos.z, this.currentMapId) + 7.0;
    let safeY = Math.max(pos.y, minGround);

    // Check camera position itself AND 3 sightline samples between target and camera!
    for (let s = 1; s <= 4; s++) {
      const t = s / 4;
      const sx = target.x + (pos.x - target.x) * t;
      const sy = target.y + (pos.y - target.y) * t;
      const sz = target.z + (pos.z - target.z) * t;
      for (const box of this.obstacleBoxes) {
        if (sx >= box.minX - pad && sx <= box.maxX + pad && sz >= box.minZ - pad && sz <= box.maxZ + pad) {
          if (sy < box.maxY + 6) {
            const needed = t > 0.2 ? (box.maxY + 9 - target.y) / t + target.y : box.maxY + 10;
            if (needed > safeY) safeY = Math.min(260, needed);
          }
        }
      }
      // Also avoid dipping inside bridge steel trusses
      if (mapHasRiver(this.currentMapId)) {
        const rc = riverCenterAtZ(sz, this.currentMapId);
        if (Math.abs(sx - rc) < 38) {
          for (const bz of BRIDGE_Z) {
            if (Math.abs(sz - bz) < (bz === 0 ? 18 : 14) && sy < 14.5) {
              safeY = Math.max(safeY, 17.5);
            }
          }
        }
      }
    }
    pos.y = safeY;
  }

  private notifyDirectorSpawn(u: Unit3D, source: SpawnCommand['source']): void {
    if (source === 'bot') return;
    const priority = DIRECTOR_PRIORITY[u.type];
    const now = this.elapsedTime;
    const spec = UNIT_SPECS[u.type];
    const verb =
      u.type === 'jet'
        ? 'إقلاع غارة من المدرج'
        : u.type === 'heli'
        ? 'إقلاع مروحية من القاعدة الجوية'
        : u.type === 'artillery'
        ? 'إطلاق راجمة من بطارية المدفعية'
        : u.type === 'sam'
        ? 'دفاع جوي من بطارية الصواريخ'
        : u.type === 'tank' || u.type === 'apc'
        ? `خروج ${spec.shortAr} من مستودع المدرّعات`
        : `خروج ${spec.shortAr} من الثكنات`;

    // Lock sideSign smartly at shot creation (NEVER flips at z=0, NEVER blocked by ATC/hangar!)
    let sideSign = u.z >= 0 ? -1 : 1;
    if (u.type === 'heli') {
      // Pad 0 (z=-295): view from north (-1); Pad 1 (z=-195): view from south-east (+1) clear of hangar
      sideSign = u.padIndex === 0 ? -1 : 1;
    } else if (u.type === 'jet') {
      // Always view runway takeoff from the clear north side (-1) away from hangar/ATC tower!
      sideSign = -1;
    }

    const newShot: DirectorShot = {
      unitId: u.id,
      team: u.team,
      unitType: u.type,
      sender: u.sender,
      priority,
      startedAt: now,
      minHold: u.type === 'jet' ? 1.6 : u.type === 'heli' ? 2.6 : u.type === 'artillery' || u.type === 'sam' ? 2.2 : 1.9,
      maxDuration: u.type === 'jet' ? 4.8 : u.type === 'heli' ? 4.8 : u.type === 'tank' || u.type === 'apc' ? 4.2 : 3.4,
      phase: 'launch',
      label: `${verb} • ${u.sender}`,
      sideSign,
      impactX: u.jetTargetX,
      impactZ: u.jetTargetZ,
      impactLocked: false,
    };

    if (!this.directorActive) {
      this.directorActive = newShot;
      return;
    }

    const active = this.directorActive;
    if (active.isCommandPanorama && now < this.commandPanoramaUntil) {
      return;
    }
    const heldLongEnough = now - active.startedAt >= active.minHold;
    // Strict priority matrix: higher tier cuts in immediately; same/near tier waits minHold; infantry NEVER cuts off tank/artillery!
    const overrides = priority > active.priority || (heldLongEnough && priority >= active.priority - 8);

    if (overrides) {
      const prevUnit = this.units.find((x) => x.id === active.unitId && x.hp > 0);
      if (prevUnit && prevUnit.type !== 'jet' && (prevUnit.inCombat || now - active.startedAt < active.maxDuration)) {
        const filtered = this.directorResumeStack.filter((s) => s.unitId !== active.unitId);
        filtered.unshift({
          ...active,
          isResume: true,
          label: prevUnit.inCombat ? `عودة للاشتباك • ${active.sender}` : `عودة للهجوم • ${active.sender}`,
          startedAt: now,
          minHold: 1.6,
          maxDuration: 4.0,
        });
        this.directorResumeStack = filtered.slice(0, 3);
      }
      this.directorActive = newShot;
    }
  }

  public getCameraPreset(): CameraPresetId {
    return this.activePreset;
  }

  public updateSettings(settings: GameSettings): void {
    const mapChanged = settings.mapId !== this.currentMapId;
    const lightChanged = settings.lightingMode !== this.lightingMode;
    this.settings = settings;
    this.currentMapId = settings.mapId;
    this.lightingMode = settings.lightingMode;
    this.audio.configure(settings.volume, settings.muted, settings.musicVolume, settings.musicMuted);
    if (mapChanged) this.rebuildMap(this.currentMapId);
    else if (lightChanged) this.applyLighting();
  }

  public setMap(mapId: MapId): void {
    if (mapId === this.currentMapId) return;
    this.currentMapId = mapId;
    this.rebuildMap(mapId);
    this.emitHud();
  }

  public start(): void {
    if (this.rafId !== null) return;
    this.lastFrameTime = performance.now();
    const tick = (now: number) => {
      const rawDt = Math.min(0.05, Math.max(0, (now - this.lastFrameTime) / 1000));
      this.lastFrameTime = now;
      this.ambientTime += rawDt;

      if (!this.paused) {
        this.elapsedTime += rawDt;
        this.accumulator += rawDt;
        while (this.accumulator >= FIXED_DT) {
          this.step(FIXED_DT);
          this.accumulator -= FIXED_DT;
        }
      }

      this.updateCamera(rawDt);
      this.updateAmbientVisuals(rawDt);

      // Zero-drift explosion shake: offset strictly around render() so OrbitControls NEVER drifts!
      let shook = false;
      if (this.shakeIntensity > 0.01) {
        shook = true;
        this.scratchShakeOffset.set(
          (Math.random() - 0.5) * this.shakeIntensity,
          (Math.random() - 0.5) * this.shakeIntensity * 0.6,
          (Math.random() - 0.5) * this.shakeIntensity * 0.35
        );
        this.camera.position.add(this.scratchShakeOffset);
        this.shakeIntensity *= Math.pow(0.04, rawDt);
      } else {
        this.shakeIntensity = 0;
      }

      this.renderer.render(this.scene, this.camera);

      if (shook) {
        this.camera.position.sub(this.scratchShakeOffset);
      }

      this.hudEmitTimer += rawDt;
      if (this.hudEmitTimer >= 0.12) {
        this.hudEmitTimer = 0;
        this.emitHud();
      }
      this.radarEmitTimer += rawDt;
      if (this.radarEmitTimer >= 0.1 && this.callbacks.onRadarUpdate) {
        this.radarEmitTimer = 0;
        this.callbacks.onRadarUpdate({
          mapId: this.currentMapId,
          units: this.units.map((u) => ({
            x: u.x,
            z: u.z,
            team: u.team,
            air: u.airUnit,
            heavy: u.type === 'tank' || u.type === 'artillery' || u.type === 'sam' || u.type === 'apc',
          })),
          camX: this.controls.target.x,
          camZ: this.controls.target.z,
          hotX: this.hotClusterX,
          hotZ: this.hotClusterZ,
        });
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
    this.clearDynamicEntities();
    this.clearCraters();
    this.resizeObserver.disconnect();
    this.controls.removeEventListener('start', this.controlStartHandler);
    this.controls.dispose();
    this.renderer.domElement.removeEventListener('wheel', this.wheelHandler);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.contextLostHandler);
    this.renderer.domElement.removeEventListener('pointerdown', this.pointerDownHandler);
    this.renderer.domElement.removeEventListener('pointermove', this.pointerMoveHandler);
    this.renderer.domElement.removeEventListener('pointerup', this.pointerUpHandler);
    this.terrain?.dispose();
    this.midfield?.dispose();
    this.redBase.dispose();
    this.blueBase.dispose();
    this.skyDome.geometry.dispose();
    (this.skyDome.material as THREE.Material).dispose();
    this.stars.geometry.dispose();
    (this.stars.material as THREE.Material).dispose();
    this.modelFactory.dispose();
    this.textures.dispose();
    this.clearStagingRealRigs('red');
    this.clearStagingRealRigs('blue');
    Object.values(this.reserveGeos).forEach((g) => g.dispose());
    for (const t of ['red', 'blue'] as Team[]) {
      Object.values(this.reserveMats[t]).forEach((m) => m.dispose());
    }
    Object.values(this.projGeos).forEach((g) => g.dispose());
    Object.values(this.projMats).forEach((m) => m.dispose());
    this.envTarget.dispose();
    this.pmrem.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.mountEl) {
      this.mountEl.removeChild(this.renderer.domElement);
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

  private clearCraters(): void {
    for (const c of this.craters) {
      this.scene.remove(c);
      (c.material as THREE.Material).dispose();
    }
    this.craters = [];
  }

  private removeUnitVisuals(u: Unit3D): void {
    this.scene.remove(u.rig.root);
    if (u.hpBg) this.scene.remove(u.hpBg);
    if (u.hpFill) this.scene.remove(u.hpFill);
    this.modelFactory.disposeUnitRig(u.rig);
  }

  private clearDynamicEntities(): void {
    for (const u of this.units) {
      this.removeUnitVisuals(u);
    }
    this.units = [];
    for (const p of this.projectiles) this.scene.remove(p.mesh);
    this.projectiles = [];
    for (const pt of this.particles) {
      this.scene.remove(pt.sprite);
      (pt.sprite.material as THREE.SpriteMaterial).dispose();
    }
    this.particles = [];
    for (const sw of this.shockwaves) {
      this.scene.remove(sw.mesh);
      (sw.mesh.material as THREE.Material).dispose();
    }
    this.shockwaves = [];
    for (const w of this.wrecks) this.scene.remove(w.mesh);
    this.wrecks = [];
  }

  private clearStagingRealRigs(team: Team): void {
    const list = this.stagingRealRigs[team];
    for (const rig of list) {
      this.scene.remove(rig.root);
      this.modelFactory.disposeUnitRig(rig);
    }
    this.stagingRealRigs[team] = [];
    this.stagingRealCountsKey[team] = '';
  }

  private initReserveBattalions(): void {
    this.reserveGeos = {
      infantry: new THREE.BoxGeometry(1.15, 2.5, 1.35),
      infantryHead: new THREE.BoxGeometry(0.92, 0.85, 0.92),
      apc: new THREE.BoxGeometry(4.3, 2.45, 7.2),
      tank: new THREE.BoxGeometry(5.1, 2.35, 8.6),
      tankTurret: new THREE.BoxGeometry(3.3, 1.5, 4.5),
      heavy: new THREE.BoxGeometry(5.4, 3.8, 9.4),
    };
    const makeMats = (team: Team) => {
      const isRed = team === 'red';
      const armorMap = isRed ? this.textures.armorRed : this.textures.armorBlue;
      return {
        infantry: new THREE.MeshStandardMaterial({
          color: isRed ? 0xb92222 : 0x2054a8,
          roughness: 0.62,
          metalness: 0.16,
        }),
        infantryHead: new THREE.MeshStandardMaterial({
          color: isRed ? 0x6f1e1b : 0x1e3a5f,
          roughness: 0.48,
          metalness: 0.28,
        }),
        apc: new THREE.MeshStandardMaterial({
          map: armorMap,
          bumpMap: this.textures.armorBump,
          bumpScale: 0.2,
          roughness: 0.46,
          metalness: 0.4,
        }),
        tank: new THREE.MeshStandardMaterial({
          map: armorMap,
          bumpMap: this.textures.armorBump,
          bumpScale: 0.24,
          roughness: 0.44,
          metalness: 0.44,
        }),
        tankTurret: new THREE.MeshStandardMaterial({
          color: isRed ? 0x7d1e1e : 0x1e3f8a,
          roughness: 0.4,
          metalness: 0.46,
        }),
        heavy: new THREE.MeshStandardMaterial({
          map: armorMap,
          roughness: 0.4,
          metalness: 0.5,
        }),
      };
    };
    this.reserveMats = { red: makeMats('red'), blue: makeMats('blue') };

    const makeTeam = (team: Team): ReserveVisualTeam => {
      const m = this.reserveMats[team];
      const inf = new THREE.InstancedMesh(this.reserveGeos.infantry, m.infantry, RESERVE_CAP.infantry);
      const infHead = new THREE.InstancedMesh(this.reserveGeos.infantryHead, m.infantryHead, RESERVE_CAP.infantry);
      const apc = new THREE.InstancedMesh(this.reserveGeos.apc, m.apc, RESERVE_CAP.apc);
      const tank = new THREE.InstancedMesh(this.reserveGeos.tank, m.tank, RESERVE_CAP.tank);
      const tankTurret = new THREE.InstancedMesh(this.reserveGeos.tankTurret, m.tankTurret, RESERVE_CAP.tank);
      const heavy = new THREE.InstancedMesh(this.reserveGeos.heavy, m.heavy, RESERVE_CAP.heavy);
      for (const mesh of [inf, infHead, apc, tank, tankTurret, heavy]) {
        mesh.count = 0;
        mesh.frustumCulled = false;
        mesh.castShadow = !this.isSoftwareGl;
        mesh.receiveShadow = true;
        this.scene.add(mesh);
      }
      return { infantry: inf, infantryHead: infHead, apc, tank, tankTurret, heavy, dirty: true };
    };
    this.reserveVisuals = { red: makeTeam('red'), blue: makeTeam('blue') };
  }

  private getTotalReserve(team: Team): number {
    const r = this.reserveCounts[team];
    return r.infantry + r.rpg + r.apc + r.tank + r.sam + r.artillery + r.heli + r.jet;
  }

  private rebuildReserveVisuals(team: Team): void {
    const vis = this.reserveVisuals[team];
    if (!vis || !vis.dirty) return;
    vis.dirty = false;

    const r = this.reserveCounts[team];
    const yard = team === 'red' ? RED_BASES.stagingYard : BLUE_BASES.stagingYard;
    const isRed = team === 'red';
    const faceYaw = isRed ? Math.PI * 0.5 : -Math.PI * 0.5;
    const realYaw = isRed ? 0 : Math.PI;
    const dir = isRed ? 1 : -1;
    // Concrete staging apron top is at y=0.48 — always seat meshes cleanly ON TOP!
    const apronY = (x: number, z: number) => Math.max(0.50, groundHeightAt(x, z, this.currentMapId));

    // --- PART A: REAL FULL-DETAIL 3D FRONT RANKS (visible right up close!) ---
    const infTotalAll = r.infantry + r.rpg;
    const realInfCount = Math.min(24, infTotalAll); // 2 crisp front ranks × 12 real soldiers/RPGs
    const realApcCount = Math.min(8, r.apc);
    const realTankCount = Math.min(8, r.tank);
    const realSamCount = Math.min(2, r.sam);
    const realArtCount = Math.min(2, r.artillery);
    const realKey = `${realInfCount}-${realApcCount}-${realTankCount}-${realSamCount}-${realArtCount}`;

    if (realKey !== this.stagingRealCountsKey[team]) {
      this.clearStagingRealRigs(team);
      this.stagingRealCountsKey[team] = realKey;
      const rigs: UnitMeshRig[] = [];

      const placeReal = (type: UnitType, x: number, z: number) => {
        const rig = this.modelFactory.createUnitMesh(type, team);
        rig.root.position.set(x, apronY(x, z), z);
        rig.root.rotation.order = 'YXZ';
        rig.root.rotation.set(0, realYaw, 0);
        this.scene.add(rig.root);
        rigs.push(rig);
      };

      // Sector 1 front ranks: 24 real soldiers & RPG troopers facing forward (z: -190..-108)
      for (let i = 0; i < realInfCount; i++) {
        const col = i % 12;
        const row = Math.floor(i / 12);
        const x = yard.x + dir * (142 - row * 6.2);
        const z = yard.z - 190 + col * 7.2;
        const uType: UnitType = col % 4 === 3 && r.rpg > 0 ? 'rpg' : 'infantry';
        placeReal(uType, x, z);
      }

      // Sector 2 front rank: 8 real APCs facing forward (z: -48..+44)
      for (let i = 0; i < realApcCount; i++) {
        const x = yard.x + dir * 138;
        const z = yard.z - 48 + i * 13.0;
        placeReal('apc', x, z);
      }

      // Sector 3 front rank: 8 real MBT Tanks facing forward (z: +88..+166)
      for (let i = 0; i < realTankCount; i++) {
        const x = yard.x + dir * 138;
        const z = yard.z + 88 + i * 11.4;
        placeReal('tank', x, z);
      }

      // Sector 4 front rank: 2 real SAM + 2 real Artillery MLRS (z: +190..+228)
      for (let i = 0; i < realSamCount; i++) {
        placeReal('sam', yard.x + dir * 134, yard.z + 190 + i * 13.5);
      }
      for (let i = 0; i < realArtCount; i++) {
        placeReal('artillery', yard.x + dir * 134, yard.z + 216 + i * 13.5);
      }
      this.stagingRealRigs[team] = rigs;
    }

    // --- PART B: SEAMLESS GPU INSTANCED DEPTH RANKS (thousands of troops stretching behind!) ---
    const depthInf = Math.min(RESERVE_CAP.infantry, Math.max(0, infTotalAll - realInfCount));
    vis.infantry.count = depthInf;
    vis.infantryHead.count = depthInf;
    const infCols = 18;
    for (let i = 0; i < depthInf; i++) {
      const col = i % infCols;
      const row = Math.floor(i / infCols);
      const x = yard.x + dir * (128 - (row % 42) * 5.6);
      const z = yard.z - 192 + col * 5.1;
      const baseY = apronY(x, z);
      this.scratchDummy.position.set(x, baseY + 1.25, z);
      this.scratchDummy.rotation.set(0, faceYaw, 0);
      this.scratchDummy.scale.set(1, 1, 1);
      this.scratchDummy.updateMatrix();
      vis.infantry.setMatrixAt(i, this.scratchDummy.matrix);

      this.scratchDummy.position.set(x, baseY + 2.95, z);
      this.scratchDummy.updateMatrix();
      vis.infantryHead.setMatrixAt(i, this.scratchDummy.matrix);
    }
    vis.infantry.instanceMatrix.needsUpdate = true;
    vis.infantryHead.instanceMatrix.needsUpdate = true;

    const depthApc = Math.min(RESERVE_CAP.apc, Math.max(0, r.apc - realApcCount));
    vis.apc.count = depthApc;
    const apcCols = 8;
    for (let i = 0; i < depthApc; i++) {
      const col = i % apcCols;
      const row = Math.floor(i / apcCols);
      const x = yard.x + dir * (120 - row * 14.5);
      const z = yard.z - 48 + col * 13.0;
      const baseY = apronY(x, z);
      this.scratchDummy.position.set(x, baseY + 1.22, z);
      this.scratchDummy.rotation.set(0, faceYaw, 0);
      this.scratchDummy.scale.set(1, 1, 1);
      this.scratchDummy.updateMatrix();
      vis.apc.setMatrixAt(i, this.scratchDummy.matrix);
    }
    vis.apc.instanceMatrix.needsUpdate = true;

    const depthTank = Math.min(RESERVE_CAP.tank, Math.max(0, r.tank - realTankCount));
    vis.tank.count = depthTank;
    vis.tankTurret.count = depthTank;
    const tankCols = 8;
    for (let i = 0; i < depthTank; i++) {
      const col = i % tankCols;
      const row = Math.floor(i / tankCols);
      const x = yard.x + dir * (118 - row * 16.0);
      const z = yard.z + 88 + col * 11.4;
      const baseY = apronY(x, z);
      this.scratchDummy.position.set(x, baseY + 1.18, z);
      this.scratchDummy.rotation.set(0, faceYaw, 0);
      this.scratchDummy.scale.set(1, 1, 1);
      this.scratchDummy.updateMatrix();
      vis.tank.setMatrixAt(i, this.scratchDummy.matrix);

      this.scratchDummy.position.set(x + dir * 0.4, baseY + 3.05, z);
      this.scratchDummy.updateMatrix();
      vis.tankTurret.setMatrixAt(i, this.scratchDummy.matrix);
    }
    vis.tank.instanceMatrix.needsUpdate = true;
    vis.tankTurret.instanceMatrix.needsUpdate = true;

    const heavyTotal = Math.min(
      RESERVE_CAP.heavy,
      Math.max(0, r.sam + r.artillery + r.heli + r.jet - realSamCount - realArtCount)
    );
    vis.heavy.count = heavyTotal;
    const heavyCols = 4;
    for (let i = 0; i < heavyTotal; i++) {
      const col = i % heavyCols;
      const row = Math.floor(i / heavyCols);
      const x = yard.x + dir * (114 - row * 18.5);
      const z = yard.z + 190 + col * 13.0;
      const baseY = apronY(x, z);
      this.scratchDummy.position.set(x, baseY + 1.9, z);
      this.scratchDummy.rotation.set(0, faceYaw, 0);
      this.scratchDummy.scale.set(1, 1, 1);
      this.scratchDummy.updateMatrix();
      vis.heavy.setMatrixAt(i, this.scratchDummy.matrix);
    }
    vis.heavy.instanceMatrix.needsUpdate = true;
  }

  private getStagingShotPose(
    team: Team,
    sector: 'infantry' | 'apc' | 'tank' | 'heavy' | 'all',
    sideSign = 1
  ): { pos: THREE.Vector3; target: THREE.Vector3 } {
    const yard = team === 'red' ? RED_BASES.stagingYard : BLUE_BASES.stagingYard;
    const frontDir = team === 'red' ? 1 : -1;

    // Dramatic LOW CLOSE-UP angles right in front of the REAL 3D front ranks looking back down the huge deep army!
    if (sector === 'infantry') {
      const tx = yard.x + frontDir * 124;
      const tz = yard.z - 150;
      return {
        target: new THREE.Vector3(tx, 2.5, tz),
        pos: new THREE.Vector3(tx + frontDir * 44, 15, tz + 48 * sideSign),
      };
    }
    if (sector === 'apc') {
      const tx = yard.x + frontDir * 124;
      const tz = yard.z - 2;
      return {
        target: new THREE.Vector3(tx, 2.8, tz),
        pos: new THREE.Vector3(tx + frontDir * 52, 18, tz + 56 * sideSign),
      };
    }
    if (sector === 'tank') {
      const tx = yard.x + frontDir * 124;
      const tz = yard.z + 126;
      return {
        target: new THREE.Vector3(tx, 3.0, tz),
        pos: new THREE.Vector3(tx + frontDir * 54, 19, tz + 56 * sideSign),
      };
    }
    if (sector === 'heavy') {
      const tx = yard.x + frontDir * 124;
      const tz = yard.z + 208;
      return {
        target: new THREE.Vector3(tx, 3.8, tz),
        pos: new THREE.Vector3(tx + frontDir * 54, 21, tz + 54 * sideSign),
      };
    }
    // Sweeping full-army pull-back framing ALL 4 real sectors + deep ranks together!
    const tx = yard.x + frontDir * 82;
    return {
      target: new THREE.Vector3(tx, 4.0, yard.z + 10),
      pos: new THREE.Vector3(tx + frontDir * 145, 92, yard.z + 195),
    };
  }

  private queueStagingFocus(
    team: Team,
    unit: UnitType,
    sender: string,
    duration = 2.2
  ): void {
    const sector: StagingFocusShot['sector'] =
      unit === 'infantry' || unit === 'rpg'
        ? 'infantry'
        : unit === 'apc'
        ? 'apc'
        : unit === 'tank'
        ? 'tank'
        : 'heavy';
    const teamAr = team === 'red' ? 'الأحمر' : 'الأزرق';
    const sectorAr =
      sector === 'infantry'
        ? 'المشاة'
        : sector === 'apc'
        ? 'المدرّعات'
        : sector === 'tank'
        ? 'الدبابات'
        : 'الأسلحة الثقيلة';
    this.stagingFocus = {
      team,
      sector,
      label: `تجهيز ${sectorAr} • ${teamAr} (${sender})`,
      startedAt: this.elapsedTime,
      duration,
      sideSign: 1,
      cutPending: true,
    };
  }

  public startPrep(seconds?: number): void {
    const dur = Math.max(10, Math.min(600, seconds ?? this.settings.prepSeconds ?? 120));
    this.prepDuration = dur;
    this.prepCountdown = dur;
    this.phase = 'PREP_STAGING';
    this.directorManualPauseUntil = 0;
    this.lobbyTourTimer = 0;
    this.lastLobbySlot = -1;
    this.stagingFocus = {
      team: 'red',
      sector: 'infantry',
      label: 'استعراض مشاة الجيش الأحمر المهيأ',
      startedAt: this.elapsedTime,
      duration: 2.3,
      sideSign: 1,
      cutPending: true,
    };
    this.audio.play('spawn');
    this.emitDirectorLabel('استعراض مشاة الجيش الأحمر المهيأ');
    this.emitHud();
  }

  public startBattleNow(): void {
    if (this.phase === 'BATTLE' || this.phase === 'DESPERATE_DEFENSE') return;
    this.phase = 'BATTLE';
    this.prepCountdown = 0;
    this.audio.play('mega_alert');
    this.megaAlert = {
      id: this.nextAlertId++,
      team: 'red',
      sender: 'القيادة العليا',
      unitLabel: 'انطلاق المعركة الكبرى!',
      expiresAt: performance.now() + 3400,
    };
    // Dispatch opening waves from accumulated reserves across all 3 strategic lanes
    for (const team of ['red', 'blue'] as Team[]) {
      const r = this.reserveCounts[team];
      const launchTypes: UnitType[] = ['tank', 'apc', 'infantry', 'rpg', 'sam', 'artillery', 'heli'];
      for (const uType of launchTypes) {
        const pull = Math.min(r[uType], uType === 'infantry' ? 6 : uType === 'tank' || uType === 'apc' ? 3 : 2);
        if (pull > 0) {
          r[uType] -= pull;
          this.reserveVisuals[team].dirty = true;
          for (let i = 0; i < pull; i++) {
            this.spawnQueue.push({ team, unit: uType, sender: 'طليعة الجيش', source: 'manual' });
          }
        }
      }
      this.rebuildReserveVisuals(team);
    }
    this.commandPanoramaTeam = null;
    this.commandPanoramaUntil = this.elapsedTime + 3.2;
    this.emitDirectorLabel('انطلاق المعركة الكبرى على كافة المحاور!');
    this.emitHud();
  }

  private initRound(rotateMap: boolean): void {
    this.clearDynamicEntities();
    this.clearCraters();
    this.spawnQueue = [];
    this.assaultTasks = [];
    this.feed = [];
    this.redScores.clear();
    this.blueScores.clear();
    this.megaAlert = null;
    this.directorActive = null;
    this.directorResumeStack = [];
    this.commandPanoramaUntil = 0;
    this.commandPanoramaTeam = null;
    this.redBaseHp = BASE_MAX_HP_3D;
    this.blueBaseHp = BASE_MAX_HP_3D;
    this.roundSeconds = 0;
    this.restartCountdown = 0;
    this.winner = null;
    this.desperateTeam = null;
    this.desperateCooldown = 0;
    this.prepDuration = Math.max(30, this.settings.prepSeconds || 120);
    this.prepCountdown = this.prepDuration;
    this.lobbyTourTimer = 0;
    this.lastLobbySlot = -1;
    this.stagingFocus = null;
    this.phase = 'LOBBY';

    // Reset reserve armies & seed grand, unmistakable starting battalions inside both staging yards!
    for (const team of ['red', 'blue'] as Team[]) {
      this.reserveCounts[team] = {
        infantry: 120,
        rpg: 24,
        apc: 18,
        tank: 16,
        sam: 6,
        artillery: 6,
        heli: 0,
        jet: 0,
      };
      this.reserveVisuals[team].dirty = true;
      this.stagingRealCountsKey[team] = '';
      this.rebuildReserveVisuals(team);
    }

    if (rotateMap && this.settings.rotateMaps) {
      const idx = MAP_ORDER.indexOf(this.currentMapId);
      const nextMap = MAP_ORDER[(idx + 1) % MAP_ORDER.length];
      this.currentMapId = nextMap;
      this.rebuildMap(nextMap);
      this.callbacks.onMapAutoChange?.(nextMap);
    } else if (this.midfield) {
      for (const s of this.midfield.list) {
        s.hp = s.maxHp;
        s.destroyed = false;
        s.intactMesh.visible = true;
        s.rubbleMesh.visible = false;
      }
    }

    // Ceremonial garrison holding positions in front of each Citadel (NO premature charging!)
    for (const team of ['red', 'blue'] as Team[]) {
      const frontDir = team === 'red' ? 1 : -1;
      for (let i = 0; i < 4; i++) {
        this.spawnUnit(team, 'infantry', 'حامية', -frontDir * 525, -75 + i * 50);
      }
      this.spawnUnit(team, 'tank', 'حرس القلعة', -frontDir * 555, -36);
      this.spawnUnit(team, 'tank', 'حرس القلعة', -frontDir * 555, 36);
    }
  }

  public enqueueSpawn(cmd: SpawnCommand): void {
    if (this.phase === 'VICTORY_COUNTDOWN') return;
    const spec = UNIT_SPECS[cmd.unit];
    const total = Math.max(1, cmd.count) * spec.spawnCount;

    const isStaging = this.phase === 'LOBBY' || this.phase === 'PREP_STAGING';
    if (isStaging) {
      // Accumulate every tap/like/share/gift directly into the visible rear Army Staging Yard!
      const capLeft = 50000 - this.getTotalReserve(cmd.team);
      const addQty = Math.max(0, Math.min(total, capLeft));
      if (addQty > 0) {
        this.reserveCounts[cmd.team][cmd.unit] += addQty;
        this.reserveVisuals[cmd.team].dirty = true;
        this.rebuildReserveVisuals(cmd.team);
        // Immediately snap Smart Director to show the exact assembled battalion being reinforced!
        if (cmd.source !== 'bot') {
          this.queueStagingFocus(cmd.team, cmd.unit, cmd.sender, 2.3);
        }
      }
    } else {
      // During live BATTLE: feed active combat queue, overflow into reserves when front hits cap!
      const overflow = this.units.length + this.spawnQueue.length + total - this.settings.maxActiveUnits;
      const toQueue = overflow > 0 ? Math.max(0, total - overflow) : total;
      const toReserve = Math.max(0, total - toQueue);
      for (let i = 0; i < toQueue; i++) {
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
      if (toReserve > 0) {
        this.reserveCounts[cmd.team][cmd.unit] += toReserve;
        this.reserveVisuals[cmd.team].dirty = true;
        this.rebuildReserveVisuals(cmd.team);
      }
    }

    if (cmd.source !== 'bot') {
      const map = cmd.team === 'red' ? this.redScores : this.blueScores;
      const prev = map.get(cmd.sender) ?? { score: 0 };
      map.set(cmd.sender, {
        score: prev.score + Math.max(1, cmd.coins ?? spec.coinWeight) * Math.max(1, cmd.count),
        avatarUrl: cmd.avatarUrl || prev.avatarUrl,
      });

      const isMajor = cmd.unit === 'jet' || cmd.unit === 'heli' || cmd.unit === 'artillery';
      const actionVerb = isStaging ? 'عزّز الجيش بـ' : '←';
      this.feed.unshift({
        id: this.nextFeedId++,
        team: cmd.team,
        unit: cmd.unit,
        count: cmd.count,
        sender: cmd.sender,
        text: `${cmd.sender} ${actionVerb} ${spec.shortAr}${total > 1 ? ` ×${total}` : ''}`,
        timestamp: performance.now(),
        isMajor,
      });
      this.feed = this.feed.slice(0, 6);

      if (isMajor && cmd.sender !== 'هجوم شامل') {
        this.megaAlert = {
          id: this.nextAlertId++,
          team: cmd.team,
          sender: cmd.sender,
          unitLabel: isStaging ? `${spec.labelAr} (في الاحتياط)` : spec.labelAr,
          giftName: cmd.giftName,
          avatarUrl: cmd.avatarUrl,
          expiresAt: performance.now() + 3400,
        };
        this.audio.play('mega_alert');
      } else if (isStaging) {
        this.audio.play('spawn');
      }
    }
  }

  public triggerStressWave(team: Team): void {
    if (this.phase === 'VICTORY_COUNTDOWN') return;
    const isStaging = this.phase === 'LOBBY' || this.phase === 'PREP_STAGING';

    // Single unified command alert — ZERO spam flooding!
    this.megaAlert = {
      id: this.nextAlertId++,
      team,
      sender: 'القيادة الميدانية',
      unitLabel: isStaging ? 'تعزيز الجيش بهجوم شامل جاهز!' : 'بدء عملية الهجوم الشامل!',
      expiresAt: performance.now() + 3600,
    };
    this.audio.play('mega_alert');

    if (isStaging) {
      // Mass combined-arms reinforcement cleanly lined up in the team's Staging Yard!
      const batch: [UnitType, number][] = [
        ['infantry', 18],
        ['rpg', 6],
        ['apc', 4],
        ['tank', 4],
        ['sam', 2],
        ['artillery', 2],
        ['heli', 2],
        ['jet', 1],
      ];
      for (const [uType, cnt] of batch) {
        this.reserveCounts[team][uType] += cnt;
      }
      this.reserveVisuals[team].dirty = true;
      this.rebuildReserveVisuals(team);
      this.stagingFocus = {
        team,
        sector: 'all',
        label: team === 'red' ? 'تعزيز الجيش الأحمر بالكامل في ساحة الحشد' : 'تعزيز الجيش الأزرق بالكامل في ساحة الحشد',
        startedAt: this.elapsedTime,
        duration: 2.8,
        sideSign: 1,
        cutPending: true,
      };
      return;
    }

    // Coordinated staggered Full Assault v2 across all 3 lanes + alternating H1/H2 helipads!
    const lanes = [-280, 0, 280];
    const schedule: { t: number; unit: UnitType; laneIdx: number; padIdx?: number }[] = [
      { t: 0.05, unit: 'tank', laneIdx: 1 },
      { t: 0.25, unit: 'tank', laneIdx: 0 },
      { t: 0.45, unit: 'apc', laneIdx: 2 },
      { t: 0.65, unit: 'apc', laneIdx: 1 },
      { t: 0.8, unit: 'infantry', laneIdx: 0 },
      { t: 0.95, unit: 'infantry', laneIdx: 1 },
      { t: 1.1, unit: 'rpg', laneIdx: 2 },
      { t: 1.25, unit: 'sam', laneIdx: 1 },
      { t: 1.4, unit: 'artillery', laneIdx: 2 },
      { t: 1.0, unit: 'heli', laneIdx: 0, padIdx: 0 },
      { t: 1.55, unit: 'heli', laneIdx: 2, padIdx: 1 },
      { t: 1.9, unit: 'jet', laneIdx: 1 },
    ];
    for (const s of schedule) {
      this.assaultTasks.push({
        delay: s.t,
        team,
        unit: s.unit,
        laneZ: lanes[s.laneIdx],
        forcedPadIdx: s.padIdx,
      });
    }

    // Lock elevated multi-axis command panorama for 3.6s so spam NEVER hijacks the camera!
    this.commandPanoramaTeam = team;
    this.commandPanoramaUntil = this.elapsedTime + 3.6;
    this.directorActive = {
      unitId: -1,
      team,
      unitType: 'tank',
      sender: 'القيادة الميدانية',
      priority: 120,
      startedAt: this.elapsedTime,
      minHold: 3.6,
      maxDuration: 3.6,
      phase: 'engage',
      label: 'عملية الهجوم الشامل على جميع المحاور',
      sideSign: 1,
      isCommandPanorama: true,
    };
  }

  private nearestBridgeZ(z: number): number {
    let best: number = BRIDGE_Z[1];
    let bestDist = Infinity;
    for (const bz of BRIDGE_Z) {
      const d = Math.abs(z - bz);
      if (d < bestDist) {
        bestDist = d;
        best = bz;
      }
    }
    return best;
  }

  private isPadBusy(team: Team, padIndex: number): boolean {
    return this.units.some(
      (u) =>
        u.team === team &&
        u.type === 'heli' &&
        u.padIndex === padIndex &&
        (u.heliPhase === 'spooling' || u.heliPhase === 'takeoff')
    );
  }

  private spawnUnit(
    team: Team,
    type: UnitType,
    sender: string,
    overrideX?: number,
    overrideZ?: number,
    forcedPadIdx?: number,
    source: SpawnCommand['source'] = 'bot'
  ): void {
    const spec = UNIT_SPECS[type];
    const isRed = team === 'red';
    const frontDir = isRed ? 1 : -1;
    const baseRig = isRed ? this.redBase : this.blueBase;
    const laneZ = LANE_Z[this.laneCycle++ % LANE_Z.length];

    const rig = this.modelFactory.createUnitMesh(type, team);
    let x = overrideX ?? baseRig.armorSpawnPos.x;
    let z = overrideZ ?? baseRig.armorSpawnPos.z;
    let y = groundHeightAt(x, z, this.currentMapId);
    let yaw = isRed ? 0 : Math.PI;
    let heliPhase: HeliPhase | undefined;
    let padIndex: number | undefined;
    let rotorRpm: number | undefined;
    let spoolTimer: number | undefined;
    let cruiseAlt: number | undefined;
    let leavingGate = false;
    let jetDirX = frontDir;
    let jetDirZ = 0;
    let jetPhase: Unit3D['jetPhase'];
    let jetSpeedCur: number | undefined;
    let jetTargetAlt: number | undefined;
    let jetGoalYaw: number | undefined;
    let jetTargetX: number | undefined;
    let jetTargetZ: number | undefined;
    let waypoints: { x: number; z: number }[] | undefined;
    const targetBridgeZ = this.nearestBridgeZ(laneZ);

    if (type === 'heli') {
      // Launch directly from the SEPARATED AIRBASE dual H helipads!
      const pIdx = forcedPadIdx ?? (this.padCycle[team]++ % 2);
      const chosen = !this.isPadBusy(team, pIdx) ? pIdx : !this.isPadBusy(team, 1 - pIdx) ? 1 - pIdx : pIdx;
      padIndex = chosen;
      const pad = baseRig.helipadCenters[chosen];
      x = pad.x;
      z = pad.z;
      y = pad.y + 0.04;
      heliPhase = 'spooling';
      rotorRpm = 0.08;
      spoolTimer = 1.5;
      cruiseAlt = 44 + Math.random() * 18;
      this.audio.play('heli');
    } else if (type === 'jet') {
      // Real 240m Airbase Runway takeoff roll -> climb -> multi-angle airstrike!
      const enemies = this.units.filter((u) => u.team !== team && !u.airUnit);
      const targetX =
        enemies.length > 0 ? enemies[Math.floor(Math.random() * enemies.length)].x : -frontDir * 180;
      const targetZ =
        enemies.length > 0 ? enemies[Math.floor(Math.random() * enemies.length)].z : (Math.random() - 0.5) * 320;
      jetTargetX = targetX;
      jetTargetZ = targetZ;

      const mode = this.jetVectorCycle++ % 4;
      const abCoords = isRed ? RED_BASES.airbase : BLUE_BASES.airbase;
      if (mode === 0 || mode === 2) {
        // Real tarmac scramble takeoff right down the 240m runway!
        x = abCoords.x - frontDir * 108;
        z = abCoords.z - 14;
        y = 1.85;
        jetDirX = frontDir;
        jetDirZ = 0;
        yaw = isRed ? 0 : Math.PI;
        jetPhase = 'runway';
        jetSpeedCur = 44;
        jetTargetAlt = 68 + Math.random() * 16;
        const dx = targetX - (abCoords.x + frontDir * 115);
        const dz = targetZ - z;
        jetGoalYaw = -Math.atan2(dz, dx);
      } else {
        const angleOffset = mode === 1 ? 0.32 : -0.32;
        const flyAngle = (isRed ? 0 : Math.PI) + angleOffset;
        jetDirX = Math.cos(flyAngle);
        jetDirZ = Math.sin(flyAngle);
        x = targetX - jetDirX * 820;
        z = targetZ - jetDirZ * 820;
        y = 78 + Math.random() * 22;
        yaw = -Math.atan2(jetDirZ, jetDirX);
        jetPhase = 'strike';
        jetSpeedCur = spec.speed * COORD_SCALE * 0.62;
      }
      this.audio.play('jet');
    } else if (overrideX === undefined) {
      // EVERY unit deploys from its own SEPARATED military base & follows grand biome logistics avenues!
      const aveX = isRed ? -515 : 515;
      if (type === 'infantry' || type === 'rpg') {
        x = baseRig.barracksSpawnPos.x + (Math.random() - 0.5) * 14;
        z = baseRig.barracksSpawnPos.z + (Math.random() - 0.5) * 18;
        waypoints = [
          { x: aveX + frontDir * 24, z },
          { x: aveX, z: targetBridgeZ },
          { x: isRed ? -445 : 445, z: targetBridgeZ },
        ];
      } else if (type === 'artillery' || type === 'sam') {
        x = baseRig.fireBaseSpawnPos.x + (Math.random() - 0.5) * 12;
        z = baseRig.fireBaseSpawnPos.z + (Math.random() - 0.5) * 20;
        waypoints = [
          { x: isRed ? -575 : 575, z: 330 },
          { x: aveX, z: 330 },
          { x: aveX, z: type === 'sam' ? Math.max(-280, Math.min(280, targetBridgeZ)) : 280 },
          { x: isRed ? -445 : 445, z: type === 'sam' ? Math.max(-280, Math.min(280, targetBridgeZ)) : 280 },
        ];
      } else {
        x = baseRig.armorSpawnPos.x + (Math.random() - 0.5) * 10;
        z = baseRig.armorSpawnPos.z + (Math.random() - 0.5) * 20;
        waypoints = [
          { x: aveX + frontDir * 26, z },
          { x: aveX, z: targetBridgeZ },
          { x: isRed ? -445 : 445, z: targetBridgeZ },
        ];
      }
      y = groundHeightAt(x, z, this.currentMapId) + 0.12;
      leavingGate = true;
      this.audio.play('spawn');
    }

    rig.root.rotation.order = 'YXZ';
    rig.root.position.set(x, y, z);
    rig.root.rotation.y = yaw;
    this.scene.add(rig.root);

    // Lightweight tactical team marker & health bar sprites (readable even from overview!)
    const hpBaseW = type === 'jet' ? 14 : type === 'heli' || type === 'tank' ? 11.5 : type === 'apc' || type === 'artillery' || type === 'sam' ? 9.5 : 4.2;
    const hpH = type === 'infantry' || type === 'rpg' ? 0.95 : 1.35;
    const hpYOff = type === 'jet' ? 7.5 : type === 'heli' ? 8.2 : type === 'infantry' || type === 'rpg' ? 4.8 : 7.8;
    const hpBg = new THREE.Sprite(this.projMats.hpBg);
    hpBg.scale.set(hpBaseW + 0.8, hpH + 0.55, 1);
    hpBg.position.set(x, y + hpYOff, z);
    const hpFill = new THREE.Sprite(isRed ? this.projMats.hpRed : this.projMats.hpBlue);
    hpFill.scale.set(hpBaseW, hpH, 1);
    hpFill.position.set(x, y + hpYOff, z);
    this.scene.add(hpBg, hpFill);

    // Rebalance SAM & MLRS ranges for the colossal 1600×920m valley!
    const effectiveRange =
      type === 'artillery'
        ? Math.max(spec.range * COORD_SCALE, 720)
        : type === 'sam'
        ? Math.max(spec.range * COORD_SCALE, 560)
        : spec.range * COORD_SCALE;

    const unit: Unit3D = {
      id: this.nextId++,
      team,
      type,
      rig,
      x,
      y,
      z,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw,
      targetYaw: yaw,
      hp: spec.hp,
      maxHp: spec.hp,
      damage: spec.damage,
      range: effectiveRange,
      speed: spec.speed * COORD_SCALE * (type === 'jet' ? 0.62 : 1),
      fireRate: spec.fireRate,
      splashRadius: spec.splashRadius * COORD_SCALE * 0.72,
      radius: type === 'tank' ? 6.2 : type === 'apc' || type === 'artillery' || type === 'sam' ? 5.2 : 2.3,
      cooldown: 0.25 + Math.random() * 0.35,
      laneZ,
      targetBridgeZ,
      sender,
      airUnit: spec.airUnit,
      antiAirOnly: spec.antiAirOnly,
      recoil: 0,
      walkCycle: Math.random() * 10,
      heliPhase,
      padIndex,
      rotorRpm,
      spoolTimer,
      cruiseAlt,
      bankAngle: 0,
      bombsDropped: 0,
      bombTimer: 0.28,
      jetDirX,
      jetDirZ,
      jetPhase,
      jetSpeedCur,
      jetTargetAlt,
      jetGoalYaw,
      jetTargetX,
      jetTargetZ,
      leavingGate,
      waypoints,
      lastFiredAt: -99,
      inCombat: false,
      camHeadingX: frontDir,
      camHeadingZ: 0,
      hpBg,
      hpFill,
      hpBaseW,
      hpYOff,
      hpShownPct: 1,
      smokeTimer: 0,
      dustTimer: 0,
    };
    this.units.push(unit);
    if (overrideX === undefined) {
      this.notifyDirectorSpawn(unit, source);
    }
  }

  private step(dt: number): void {
    if (this.megaAlert && performance.now() > this.megaAlert.expiresAt) {
      this.megaAlert = null;
    }

    // LOBBY & PREP_STAGING: Hold armies neatly in formation while viewers build reserves via taps/gifts!
    if (this.phase === 'LOBBY' || this.phase === 'PREP_STAGING') {
      if (this.phase === 'PREP_STAGING') {
        this.prepCountdown -= dt;
        if (this.prepCountdown <= 0) {
          this.startBattleNow();
        }
      }
      this.updateParticles(dt);
      this.updateShockwaves(dt);
      return;
    }

    if (this.phase === 'VICTORY_COUNTDOWN') {
      this.restartCountdown -= dt;
      if (this.restartCountdown <= 0) {
        this.roundNumber++;
        this.callbacks.onStatsChange({
          redWins: this.redWins,
          blueWins: this.blueWins,
          roundNumber: this.roundNumber,
        });
        this.initRound(true);
      }
      this.updateParticles(dt);
      this.updateShockwaves(dt);
      return;
    }

    this.roundSeconds += dt;

    // Drain coordinated staggered Full Assault tasks!
    if (this.assaultTasks.length > 0) {
      const remaining: AssaultTask[] = [];
      for (const task of this.assaultTasks) {
        task.delay -= dt;
        if (task.delay <= 0) {
          this.spawnUnit(task.team, task.unit, 'هجوم شامل', undefined, undefined, task.forcedPadIdx, 'manual');
        } else {
          remaining.push(task);
        }
      }
      this.assaultTasks = remaining;
    }

    // Release spawn queue (deferring heli if BOTH pads are occupied!)
    this.spawnReleaseTimer -= dt;
    if (this.spawnReleaseTimer <= 0 && this.spawnQueue.length > 0) {
      if (this.units.length < this.settings.maxActiveUnits) {
        const idx = this.spawnQueue.findIndex(
          (item) =>
            item.unit !== 'heli' ||
            !this.isPadBusy(item.team, item.forcedPadIdx ?? 0) ||
            (item.forcedPadIdx === undefined && !this.isPadBusy(item.team, 1))
        );
        if (idx !== -1) {
          const [next] = this.spawnQueue.splice(idx, 1);
          this.spawnUnit(next.team, next.unit, next.sender, undefined, undefined, next.forcedPadIdx, next.source);
        }
      }
      this.spawnReleaseTimer = 0.16;
    }

    // Automatic Reserve Battalion replenishment: pull reinforcements from staging yards whenever front has room!
    this.reservePullTimer -= dt;
    if (this.reservePullTimer <= 0 && this.units.length < this.settings.maxActiveUnits - 4) {
      this.reservePullTimer = 0.55;
      const pullOrder: UnitType[] = ['tank', 'apc', 'infantry', 'rpg', 'sam', 'artillery', 'heli', 'jet'];
      for (const team of ['red', 'blue'] as Team[]) {
        const r = this.reserveCounts[team];
        const activeTeam = this.units.filter((u) => u.team === team).length;
        if (activeTeam >= Math.floor(this.settings.maxActiveUnits * 0.55)) continue;
        for (const uType of pullOrder) {
          if (r[uType] > 0) {
            r[uType] -= 1;
            this.reserveVisuals[team].dirty = true;
            this.spawnQueue.push({ team, unit: uType, sender: 'تعزيزات الاحتياط', source: 'bot' });
            this.rebuildReserveVisuals(team);
            break;
          }
        }
      }
    }

    if (this.settings.autoSkirmish) {
      this.botTimer -= dt;
      if (this.botTimer <= 0) {
        const team: Team = Math.random() < 0.5 ? 'red' : 'blue';
        const r = Math.random();
        const uType: UnitType = r < 0.48 ? 'infantry' : r < 0.7 ? 'rpg' : r < 0.87 ? 'apc' : 'tank';
        this.enqueueSpawn({ team, unit: uType, count: 1, sender: 'القوات الاحتياطية', source: 'bot' });
        this.botTimer = 2.6 + Math.random() * 1.5;
      }
    }

    if (this.settings.desperateDefense) {
      const lowTeam: Team | null =
        this.redBaseHp < BASE_MAX_HP_3D * 0.3
          ? 'red'
          : this.blueBaseHp < BASE_MAX_HP_3D * 0.3
          ? 'blue'
          : null;
      this.desperateTeam = lowTeam;
      this.phase = lowTeam ? 'DESPERATE_DEFENSE' : 'BATTLE';
      if (lowTeam) {
        this.desperateCooldown -= dt;
        if (this.desperateCooldown <= 0) {
          this.enqueueSpawn({
            team: lowTeam,
            unit: 'artillery',
            count: 1,
            sender: 'دفاع الطوارئ',
            source: 'bot',
          });
          this.audio.play('alarm');
          this.desperateCooldown = 16;
        }
      }
    }

    // Progressive damaged fortress smoke & fire plumes!
    this.baseSmokeTimer -= dt;
    if (this.baseSmokeTimer <= 0) {
      this.baseSmokeTimer = 0.35;
      if (this.redBaseHp < BASE_MAX_HP_3D * 0.72) {
        this.spawnParticle('smoke', RED_BASE_X + (Math.random() - 0.5) * 44, 16, (Math.random() - 0.5) * 58, 1.5, 9, 0, 4.5, 13, 2.1);
        if (this.redBaseHp < BASE_MAX_HP_3D * 0.4) {
          this.spawnParticle('fire', RED_BASE_X + (Math.random() - 0.5) * 36, 13, (Math.random() - 0.5) * 46, 0, 7, 0, 3.2, 8, 0.55);
        }
      }
      if (this.blueBaseHp < BASE_MAX_HP_3D * 0.72) {
        this.spawnParticle('smoke', BLUE_BASE_X + (Math.random() - 0.5) * 44, 16, (Math.random() - 0.5) * 58, -1.5, 9, 0, 4.5, 13, 2.1);
        if (this.blueBaseHp < BASE_MAX_HP_3D * 0.4) {
          this.spawnParticle('fire', BLUE_BASE_X + (Math.random() - 0.5) * 36, 13, (Math.random() - 0.5) * 46, 0, 7, 0, 3.2, 8, 0.55);
        }
      }
    }

    this.updateUnits(dt);
    this.updateBaseTurrets(dt);
    this.updateProjectiles(dt);
    this.updateParticles(dt);
    this.updateShockwaves(dt);
    this.updateWrecks(dt);

    if (this.redBaseHp <= 0 || this.blueBaseHp <= 0) {
      const winner: Team = this.redBaseHp <= 0 ? 'blue' : 'red';
      this.winner = winner;
      if (winner === 'red') this.redWins++;
      else this.blueWins++;
      this.phase = 'VICTORY_COUNTDOWN';
      this.restartCountdown = this.settings.roundRestartSeconds;
      this.audio.play('victory');
      this.callbacks.onStatsChange({
        redWins: this.redWins,
        blueWins: this.blueWins,
        roundNumber: this.roundNumber,
      });
      const fx = winner === 'red' ? BLUE_BASE_X : RED_BASE_X;
      this.spawnExplosion(fx, 14, 0, 34, false);
    }
  }

  private surfaceHeightAt(x: number, z: number): number {
    if (isPointOnBridge(x, z, this.currentMapId)) return BRIDGE_DECK_Y;
    if (Math.abs(x - RED_BASE_X) < BASE_HALF_W && Math.abs(z) < 72) return COURTYARD_TOP_Y;
    if (Math.abs(x - BLUE_BASE_X) < BASE_HALF_W && Math.abs(z) < 72) return COURTYARD_TOP_Y;
    // Exact road half-widths matching terrain.ts (26m central, 19m flank highways!)
    for (const bz of BRIDGE_Z) {
      const hw = bz === 0 ? ROAD_HALF_WIDTH_MAIN : ROAD_HALF_WIDTH_SIDE;
      if (Math.abs(z - bz) <= hw) {
        return roadHeightAt(x, z, this.currentMapId);
      }
    }
    return groundHeightAt(x, z, this.currentMapId);
  }

  private updateUnits(dt: number): void {
    const surviving: Unit3D[] = [];

    for (const u of this.units) {
      // Dramatic spiraling burning crash when Helicopter is shot down!
      if (u.hp <= 0 && u.type === 'heli' && u.heliPhase !== 'crashing') {
        u.heliPhase = 'crashing';
        u.vy = -4;
      }

      if (u.heliPhase === 'crashing') {
        u.vy -= 26 * dt;
        u.y += u.vy * dt;
        u.x += (u.team === 'red' ? 12 : -12) * dt;
        u.yaw += dt * 7.2;
        u.rig.root.position.set(u.x, u.y, u.z);
        u.rig.root.rotation.set(0.35, u.yaw, 0.45);
        if (u.rig.mainRotor) u.rig.mainRotor.rotation.y += dt * 16;
        if (Math.random() < 0.65) {
          this.spawnParticle('smoke', u.x, u.y + 1, u.z, 0, 5, 0, 2.8, 8.2, 1.3);
        }
        const gh = groundHeightAt(u.x, u.z, this.currentMapId);
        if (u.y <= gh + 1.0) {
          this.spawnExplosion(u.x, gh + 2, u.z, 18, isPointInRiver(u.x, u.z, this.currentMapId));
          this.audio.play('explosion_lg');
          this.shakeIntensity = Math.min(2.8, this.shakeIntensity + 0.9);
          this.removeUnitVisuals(u);
          continue;
        }
        surviving.push(u);
        continue;
      }

      if (u.hp <= 0) {
        if (u.type === 'tank' || u.type === 'apc' || u.type === 'artillery' || u.type === 'sam') {
          this.spawnWreck(u.type, u.x, u.y, u.z, u.yaw);
        }
        this.spawnExplosion(
          u.x,
          u.y + (u.airUnit ? 1 : 2.5),
          u.z,
          u.airUnit ? 18 : u.type === 'tank' ? 15 : 7.5,
          isPointInRiver(u.x, u.z, this.currentMapId)
        );
        this.removeUnitVisuals(u);
        continue;
      }

      const isRed = u.team === 'red';
      const frontDir = isRed ? 1 : -1;
      const enemyBaseX = isRed ? BLUE_BASE_X : RED_BASE_X;

      // === JET FIGHTER: REAL RUNWAY TAKEOFF ROLL -> CLIMB -> MULTI-ANGLE AIRSTRIKE ===
      if (u.type === 'jet') {
        const abCoords = isRed ? RED_BASES.airbase : BLUE_BASES.airbase;
        let jetPitch = 0;
        let jetRoll = Math.sin(this.elapsedTime * 3.8 + u.id) * 0.14;

        if (u.jetPhase === 'runway') {
          u.jetSpeedCur = Math.min(u.speed * 0.88, (u.jetSpeedCur ?? 44) + 195 * dt);
          u.x += frontDir * u.jetSpeedCur * dt;
          u.y = 1.85;
          jetRoll = 0;
          const distPastStart = (u.x - (abCoords.x - frontDir * 108)) * frontDir;
          if (distPastStart > 160) {
            jetPitch = Math.min(0.24, (distPastStart - 160) * 0.008);
            u.y += Math.max(0, (distPastStart - 168) * 0.3);
          }
          if (distPastStart >= 215) {
            u.jetPhase = 'climb';
          }
        } else if (u.jetPhase === 'climb') {
          u.jetSpeedCur = Math.min(u.speed, (u.jetSpeedCur ?? u.speed * 0.88) + 120 * dt);
          const targetAlt = u.jetTargetAlt ?? 68;
          const climbRate = Math.min(48, Math.max(12, (targetAlt - u.y) * 1.4));
          u.y += climbRate * dt;
          jetPitch = 0.22;
          // Smoothly bank toward combat vector
          if (u.jetGoalYaw !== undefined) {
            let yd = u.jetGoalYaw - u.yaw;
            while (yd > Math.PI) yd -= Math.PI * 2;
            while (yd < -Math.PI) yd += Math.PI * 2;
            u.yaw += yd * Math.min(1, dt * 2.2);
            jetRoll = Math.max(-0.48, Math.min(0.48, yd * 0.85));
            u.jetDirX = Math.cos(-u.yaw);
            u.jetDirZ = Math.sin(-u.yaw);
          }
          u.x += (u.jetDirX ?? frontDir) * u.jetSpeedCur * dt;
          u.z += (u.jetDirZ ?? 0) * u.jetSpeedCur * dt;
          if (u.y >= targetAlt - 2) {
            u.jetPhase = 'strike';
          }
        } else {
          const curSpd = u.speed;
          u.x += (u.jetDirX ?? frontDir) * curSpd * dt;
          u.z += (u.jetDirZ ?? 0) * curSpd * dt;
        }

        u.camHeadingX = Math.cos(-u.yaw);
        u.camHeadingZ = Math.sin(-u.yaw);
        u.rig.root.position.set(u.x, u.y, u.z);
        u.rig.root.rotation.order = 'YXZ';
        u.rig.root.rotation.set(jetRoll, u.yaw, jetPitch);
        if (u.hpBg && u.hpFill && u.hpBaseW && u.hpYOff) {
          u.hpBg.position.set(u.x, u.y + u.hpYOff, u.z);
          u.hpFill.position.set(u.x, u.y + u.hpYOff, u.z);
          const pct = Math.max(0.04, u.hp / u.maxHp);
          u.hpFill.scale.x = u.hpBaseW * pct;
        }

        if (u.rig.afterburner) {
          const s = (u.jetPhase === 'runway' ? 1.15 : 0.85) + Math.random() * 0.55;
          u.rig.afterburner.forEach((f) => f.scale.set(s, 1, 1));
        }

        // Sleek white vapor trail / runway exhaust dust
        u.smokeTimer -= dt;
        if (u.smokeTimer <= 0) {
          u.smokeTimer = u.jetPhase === 'runway' ? 0.08 : 0.05;
          this.spawnParticle(
            'dust',
            u.x - (u.jetDirX ?? frontDir) * 10,
            u.y + (u.jetPhase === 'runway' ? 0.6 : 0),
            u.z - (u.jetDirZ ?? 0) * 10,
            0,
            0,
            0,
            u.jetPhase === 'runway' ? 2.4 : 1.8,
            u.jetPhase === 'runway' ? 6.2 : 4.4,
            0.85
          );
        }

        // Carpet bombs across enemy formations inside the grand 2400×1360m valley!
        u.bombTimer = (u.bombTimer ?? 0) - dt;
        if (u.jetPhase === 'strike' && Math.abs(u.x) < 720 && Math.abs(u.z) < 430 && u.bombTimer <= 0 && (u.bombsDropped ?? 0) < 7) {
          u.bombsDropped = (u.bombsDropped ?? 0) + 1;
          u.bombTimer = 0.16;
          u.lastFiredAt = this.elapsedTime;
          u.inCombat = true;
          this.fireProjectile(
            u.team,
            u.x,
            u.y - 2.0,
            u.z,
            (u.jetDirX ?? frontDir) * 44,
            -10,
            (u.jetDirZ ?? 0) * 44,
            38,
            u.damage,
            u.splashRadius,
            false,
            'bomb'
          );
        }

        if (Math.abs(u.x) > 1350 || Math.abs(u.z) > 850) {
          this.removeUnitVisuals(u);
          continue;
        }
        surviving.push(u);
        continue;
      }

      // === HELICOPTER PAD SPOOL -> TAKEOFF -> BANKED COMBAT ===
      if (u.type === 'heli') {
        if (u.heliPhase === 'spooling') {
          u.spoolTimer = (u.spoolTimer ?? 1.5) - dt;
          u.rotorRpm = Math.min(1, (u.rotorRpm ?? 0.1) + dt * 0.65);
          u.dustTimer -= dt;
          if (u.dustTimer <= 0) {
            u.dustTimer = 0.1;
            const ang = Math.random() * Math.PI * 2;
            this.spawnParticle('dust', u.x + Math.cos(ang) * 9, u.y + 0.5, u.z + Math.sin(ang) * 9, Math.cos(ang) * 12, 2.2, Math.sin(ang) * 12, 2.5, 7.2, 0.72);
          }
          if (u.spoolTimer <= 0) u.heliPhase = 'takeoff';
        } else if (u.heliPhase === 'takeoff') {
          u.rotorRpm = 1;
          u.y += dt * 13.5;
          u.x += frontDir * dt * 8;
          if (u.y >= (u.cruiseAlt ?? 36)) u.heliPhase = 'combat';
        }

        const rpm = u.rotorRpm ?? 1;
        if (u.rig.mainRotor) u.rig.mainRotor.rotation.y += dt * 28 * rpm;
        if (u.rig.tailRotor) u.rig.tailRotor.rotation.x += dt * 38 * rpm;
        if (u.rig.rotorDisc) {
          (u.rig.rotorDisc.material as THREE.MeshBasicMaterial).opacity = Math.max(0, (rpm - 0.55) * 0.72);
        }

        if (u.heliPhase === 'spooling' || u.heliPhase === 'takeoff') {
          const pitch = u.heliPhase === 'takeoff' ? -0.1 : 0;
          u.rig.root.position.set(u.x, u.y, u.z);
          u.rig.root.rotation.set(0, u.yaw, pitch);
          surviving.push(u);
          continue;
        }
      }

      // Target acquisition
      let targetUnit: Unit3D | null = null;
      let bestDist = Infinity;
      for (const other of this.units) {
        if (other.team === u.team || other.hp <= 0 || other.heliPhase === 'crashing') continue;
        if (u.antiAirOnly && !other.airUnit) continue;
        if (!u.antiAirOnly && u.type !== 'heli' && other.airUnit) continue;
        const d = Math.hypot(other.x - u.x, other.z - u.z);
        if (d < bestDist && d <= u.range * 1.18) {
          bestDist = d;
          targetUnit = other;
        }
      }

      const distToEnemyBase = Math.abs(enemyBaseX - u.x);
      const inRangeOfBase = !u.antiAirOnly && distToEnemyBase <= u.range + 46;
      const shouldMove = !targetUnit && !inRangeOfBase;

      let movingPitch = 0;
      if (shouldMove) {
        let goalX = enemyBaseX;
        let goalZ = u.laneZ;

        if (u.leavingGate) {
          // Follow paved logistics road waypoints out of each separated military complex!
          if (u.waypoints && u.waypoints.length > 0) {
            const wp = u.waypoints[0];
            goalX = wp.x;
            goalZ = wp.z;
            if (Math.hypot(wp.x - u.x, wp.z - u.z) < 16) {
              u.waypoints.shift();
              if (u.waypoints.length === 0) u.leavingGate = false;
            }
          } else {
            const gateExitX = isRed ? -445 : 445;
            goalX = gateExitX;
            goalZ = u.targetBridgeZ;
            if ((isRed && u.x >= gateExitX - 10) || (!isRed && u.x <= gateExitX + 10)) {
              u.leavingGate = false;
            }
          }
        } else if (!u.airUnit && mapHasRiver(this.currentMapId)) {
          // 2-stage bridge crossing: align straight at bridge entrance BEFORE crossing (never cut through water!)
          const bridgeRiverX = riverCenterAtZ(u.targetBridgeZ, this.currentMapId);
          const beforeExit = isRed ? u.x < bridgeRiverX + 24 : u.x > bridgeRiverX - 24;
          if (beforeExit) {
            const alignedWithBridge = Math.abs(u.z - u.targetBridgeZ) <= 6.5;
            const approachX = bridgeRiverX - frontDir * 28;
            const pastApproach = isRed ? u.x >= approachX - 4 : u.x <= approachX + 4;
            if (!alignedWithBridge && !pastApproach) {
              goalX = approachX;
              goalZ = u.targetBridgeZ;
            } else {
              goalX = bridgeRiverX + frontDir * 28;
              goalZ = u.targetBridgeZ;
            }
          }
        }

        const dx = goalX - u.x;
        const dz = goalZ - u.z;
        const len = Math.max(0.01, Math.hypot(dx, dz));
        let steerX = (dx / len) * u.speed;
        let steerZ = (dz / len) * u.speed;

        // Soft separation steering so units form wide realistic formations (no blob stacking!)
        if (!u.airUnit) {
          for (const other of this.units) {
            if (other.id === u.id || other.airUnit || other.hp <= 0) continue;
            const sx = u.x - other.x;
            const sz = u.z - other.z;
            const sd = Math.hypot(sx, sz);
            const minSep = u.radius + other.radius + 1.2;
            if (sd > 0.01 && sd < minSep) {
              const push = ((minSep - sd) / minSep) * u.speed * 0.9;
              steerX += (sx / sd) * push;
              steerZ += (sz / sd) * push;
            }
          }
        }

        u.vx = steerX;
        u.vz = steerZ;
        u.x += u.vx * dt;
        u.z += u.vz * dt;
        u.targetYaw = -Math.atan2(u.vz, u.vx);
        movingPitch = u.airUnit ? -0.14 : 0;

        if (u.rig.wheels) {
          for (const w of u.rig.wheels) w.rotation.z -= dt * u.speed * 0.28;
        }
        if (u.rig.leftHip && u.rig.rightHip) {
          u.walkCycle += dt * 9.5;
          u.rig.leftHip.rotation.z = Math.sin(u.walkCycle) * 0.58;
          u.rig.rightHip.rotation.z = -Math.sin(u.walkCycle) * 0.58;
        }
        if (!u.airUnit && u.type !== 'infantry' && u.type !== 'rpg') {
          u.dustTimer -= dt;
          if (u.dustTimer <= 0) {
            u.dustTimer = 0.22;
            this.spawnParticle('dust', u.x - Math.cos(-u.yaw) * 4.5, u.y + 0.7, u.z - Math.sin(-u.yaw) * 4.5, 0, 1.4, 0, 1.8, 4.8, 0.9);
          }
        }
      } else if (targetUnit) {
        if (u.type === 'infantry' || u.type === 'rpg' || u.type === 'heli') {
          u.targetYaw = -Math.atan2(targetUnit.z - u.z, targetUnit.x - u.x);
        }
      } else if (inRangeOfBase) {
        u.targetYaw = isRed ? 0 : Math.PI;
      }

      // Smooth yaw turn
      let yawDiff = u.targetYaw - u.yaw;
      while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
      while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
      u.yaw += yawDiff * Math.min(1, dt * 4.6);

      // Smooth slope alignment (pitch & roll!) for ground vehicles
      let slopePitch = movingPitch;
      let slopeRoll = 0;
      if (!u.airUnit) {
        u.y = this.surfaceHeightAt(u.x, u.z);
        if (u.type !== 'infantry' && u.type !== 'rpg') {
          const fx = Math.cos(-u.yaw) * 3.5;
          const fz = Math.sin(-u.yaw) * 3.5;
          const hf = this.surfaceHeightAt(u.x + fx, u.z + fz);
          const hb = this.surfaceHeightAt(u.x - fx, u.z - fz);
          slopePitch = Math.atan2(hf - hb, 7.0);
        }
      } else {
        u.y = (u.cruiseAlt ?? 36) + Math.sin(this.elapsedTime * 2.2 + u.id) * 1.3;
        u.bankAngle = (u.bankAngle ?? 0) + (Math.max(-0.28, Math.min(0.28, yawDiff * 0.6)) - (u.bankAngle ?? 0)) * dt * 5;
        slopeRoll = u.bankAngle;
      }

      u.rig.root.position.set(u.x, u.y, u.z);
      u.rig.root.rotation.order = 'YXZ';
      u.rig.root.rotation.set(slopeRoll, u.yaw, slopePitch);

      // Independent Turret Aiming toward live enemy target!
      if (u.rig.radar) u.rig.radar.rotation.y += dt * 3.4;
      if (u.rig.turret) {
        const desiredWorldYaw = targetUnit
          ? -Math.atan2(targetUnit.z - u.z, targetUnit.x - u.x)
          : inRangeOfBase
          ? isRed
            ? 0
            : Math.PI
          : u.yaw;
        let tDiff = desiredWorldYaw - u.yaw - u.rig.turret.rotation.y;
        while (tDiff > Math.PI) tDiff -= Math.PI * 2;
        while (tDiff < -Math.PI) tDiff += Math.PI * 2;
        u.rig.turret.rotation.y += tDiff * Math.min(1, dt * 6.5);
      }

      // Tank/APC barrel recoil recovery
      if (u.rig.barrel && u.rig.baseBarrelX !== undefined && u.recoil > 0) {
        u.recoil = Math.max(0, u.recoil - dt * 6.0);
        u.rig.barrel.position.x = u.rig.baseBarrelX - u.recoil;
      }

      // Track real combat status & smooth camera heading
      u.inCombat = Boolean(targetUnit || inRangeOfBase || this.elapsedTime - u.lastFiredAt < 2.6);
      const rawHx = Math.cos(-u.yaw);
      const rawHz = Math.sin(-u.yaw);
      const hBlend = 1 - Math.exp(-3.2 * dt);
      u.camHeadingX += (rawHx - u.camHeadingX) * hBlend;
      u.camHeadingZ += (rawHz - u.camHeadingZ) * hBlend;
      const hLen = Math.hypot(u.camHeadingX, u.camHeadingZ) || 1;
      u.camHeadingX /= hLen;
      u.camHeadingZ /= hLen;

      // Sync lightweight floating team marker / health bar sprite!
      if (u.hpBg && u.hpFill && u.hpBaseW && u.hpYOff) {
        u.hpBg.position.set(u.x, u.y + u.hpYOff, u.z);
        u.hpFill.position.set(u.x, u.y + u.hpYOff, u.z);
        const pct = Math.max(0.05, u.hp / u.maxHp);
        if (Math.abs(pct - (u.hpShownPct ?? 1)) > 0.02) {
          u.hpShownPct = pct;
          u.hpFill.scale.x = u.hpBaseW * pct;
        }
      }

      // Firing weapons!
      u.cooldown -= dt;
      if (u.cooldown <= 0 && (targetUnit || inRangeOfBase)) {
        u.cooldown = 1 / u.fireRate;
        u.lastFiredAt = this.elapsedTime;
        u.inCombat = true;
        const aimX = targetUnit ? targetUnit.x : enemyBaseX;
        const aimY = targetUnit ? targetUnit.y + (targetUnit.airUnit ? 1.2 : 2.0) : 9;
        const aimZ = targetUnit ? targetUnit.z : (Math.random() - 0.5) * 48;
        const dx = aimX - u.x;
        const dy = aimY - (u.y + 3.0);
        const dz = aimZ - u.z;
        const dist = Math.max(0.1, Math.hypot(dx, dy, dz));

        if (u.type === 'artillery') {
          this.audio.play('mlrs');
          for (let r = 0; r < 4; r++) {
            const spreadZ = (Math.random() - 0.5) * 28;
            const spreadX = (Math.random() - 0.5) * 26;
            const flightTime = 2.1 + Math.min(0.8, dist / 600) + Math.random() * 0.25;
            const g = 34;
            const vx = (aimX + spreadX - u.x) / flightTime;
            const vz = (aimZ + spreadZ - u.z) / flightTime;
            const vy = (aimY - (u.y + 5.2) + 0.5 * g * flightTime * flightTime) / flightTime;
            this.fireProjectile(u.team, u.x, u.y + 5.2, u.z, vx, vy, vz, g, u.damage * 0.72, u.splashRadius, false, 'mlrs');
          }
        } else if (u.type === 'sam' && targetUnit) {
          this.audio.play('sam');
          this.fireProjectile(
            u.team,
            u.x,
            u.y + 5.5,
            u.z,
            (dx / dist) * 155,
            (dy / dist) * 155 + 18,
            (dz / dist) * 155,
            0,
            u.damage,
            u.splashRadius,
            true,
            'sam',
            targetUnit.id
          );
        } else if (u.type === 'tank') {
          this.audio.play('cannon');
          u.recoil = 1.65;
          const turretWorldYaw = u.yaw + (u.rig.turret?.rotation.y ?? 0);
          const mx = u.x + Math.cos(-turretWorldYaw) * 8.2;
          const mz = u.z + Math.sin(-turretWorldYaw) * 8.2;
          this.fireProjectile(u.team, mx, u.y + 3.1, mz, (dx / dist) * 175, (dy / dist) * 175 + 5, (dz / dist) * 175, 10, u.damage, u.splashRadius, false, 'shell');
          this.spawnParticle('flash', mx, u.y + 3.1, mz, 0, 0, 0, 2.8, 6.4, 0.12);
        } else if (u.type === 'rpg' || u.type === 'heli') {
          this.audio.play(u.type === 'rpg' ? 'rpg' : 'rocket');
          this.fireProjectile(u.team, u.x, u.y + 2.5, u.z, (dx / dist) * 128, (dy / dist) * 128, (dz / dist) * 128, 3, u.damage, u.splashRadius, u.type === 'heli', 'rocket');
        } else {
          this.audio.play(u.type === 'apc' ? 'mg' : 'rifle');
          this.fireProjectile(u.team, u.x, u.y + 2.5, u.z, (dx / dist) * 210, (dy / dist) * 210, (dz / dist) * 210, 0, u.damage, u.splashRadius, false, 'bullet');
        }
      }

      if (u.hp < u.maxHp * 0.45 && !u.airUnit) {
        u.smokeTimer -= dt;
        if (u.smokeTimer <= 0) {
          u.smokeTimer = 0.28;
          this.spawnParticle('smoke', u.x, u.y + 3.2, u.z, 0, 6.5, 0, 2.2, 6.8, 1.4);
        }
      }

      surviving.push(u);
    }

    this.units = surviving;
  }

  private updateBaseTurrets(dt: number): void {
    for (const rig of [this.redBase, this.blueBase]) {
      for (const t of rig.turrets) {
        t.cooldown -= dt;
        let best: Unit3D | null = null;
        let bestDist = 235;
        for (const u of this.units) {
          if (u.team === t.team || u.hp <= 0 || u.heliPhase === 'crashing') continue;
          const d = Math.hypot(u.x - t.worldPos.x, u.z - t.worldPos.z);
          if (d < bestDist) {
            bestDist = d;
            best = u;
          }
        }
        if (best) {
          t.turretHead.rotation.y = -Math.atan2(best.z - t.worldPos.z, best.x - t.worldPos.x);
          if (t.cooldown <= 0) {
            t.cooldown = 0.3;
            const dx = best.x - t.worldPos.x;
            const dy = best.y + 1.5 - t.worldPos.y;
            const dz = best.z - t.worldPos.z;
            const d = Math.max(0.1, Math.hypot(dx, dy, dz));
            this.fireProjectile(t.team, t.worldPos.x, t.worldPos.y + 0.5, t.worldPos.z, (dx / d) * 215, (dy / d) * 215, (dz / d) * 215, 0, 34, 0, true, 'bullet');
          }
        } else {
          const baseYaw = t.team === 'red' ? 0 : Math.PI;
          t.turretHead.rotation.y = baseYaw + Math.sin(this.elapsedTime * 0.5 + t.worldPos.z * 0.04) * 0.68;
        }
      }
    }
  }

  private fireProjectile(
    team: Team,
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    gravity: number,
    damage: number,
    splashRadius: number,
    airCapable: boolean,
    kind: Projectile3D['kind'],
    homingUnitId?: number
  ): void {
    const geo =
      kind === 'bullet'
        ? this.projGeos.bullet
        : kind === 'shell'
        ? this.projGeos.shell
        : kind === 'bomb'
        ? this.projGeos.bomb
        : this.projGeos.rocket;
    const mat =
      kind === 'bullet'
        ? team === 'red'
          ? this.projMats.redBullet
          : this.projMats.blueBullet
        : kind === 'sam'
        ? this.projMats.sam
        : kind === 'bomb'
        ? this.projMats.bomb
        : kind === 'shell'
        ? this.projMats.shell
        : this.projMats.rocket;

    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    this.scratchLookTarget.set(x + vx, y + vy, z + vz);
    mesh.lookAt(this.scratchLookTarget);
    this.scene.add(mesh);

    this.projectiles.push({
      id: this.nextId++,
      team,
      mesh,
      x,
      y,
      z,
      vx,
      vy,
      vz,
      gravity,
      damage,
      splashRadius,
      airCapable,
      homingUnitId,
      kind,
      life: 0,
      maxLife: kind === 'mlrs' ? 5.2 : kind === 'sam' ? 4.2 : 3.2,
    });
  }

  private updateProjectiles(dt: number): void {
    const alive: Projectile3D[] = [];
    for (const p of this.projectiles) {
      p.life += dt;
      if (p.life > p.maxLife) {
        this.scene.remove(p.mesh);
        continue;
      }

      if (p.homingUnitId !== undefined) {
        const tgt = this.units.find((u) => u.id === p.homingUnitId && u.hp > 0);
        if (tgt) {
          const dx = tgt.x - p.x;
          const dy = tgt.y + 1.5 - p.y;
          const dz = tgt.z - p.z;
          const d = Math.max(0.1, Math.hypot(dx, dy, dz));
          const spd = 215;
          p.vx += ((dx / d) * spd - p.vx) * Math.min(1, dt * 9);
          p.vy += ((dy / d) * spd - p.vy) * Math.min(1, dt * 9);
          p.vz += ((dz / d) * spd - p.vz) * Math.min(1, dt * 9);
        }
      }

      p.vy -= p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.mesh.position.set(p.x, p.y, p.z);
      // True 3D velocity alignment (pitch + yaw!) so bombs & MLRS nose-dive accurately!
      this.scratchLookTarget.set(p.x + p.vx, p.y + p.vy, p.z + p.vz);
      p.mesh.lookAt(this.scratchLookTarget);

      if ((p.kind === 'mlrs' || p.kind === 'sam' || p.kind === 'rocket') && Math.random() < 0.5) {
        this.spawnParticle('smoke', p.x, p.y, p.z, 0, 1.0, 0, 0.9, 2.8, 0.4);
      }

      const gh = this.surfaceHeightAt(p.x, p.z);
      let detonated = p.y <= gh + 0.25;

      if (!detonated) {
        for (const u of this.units) {
          if (u.team === p.team || u.hp <= 0 || u.heliPhase === 'crashing') continue;
          if (!p.airCapable && u.airUnit) continue;
          const d = Math.hypot(u.x - p.x, u.z - p.z);
          const dy = Math.abs(u.y + (u.airUnit ? 1.6 : 2.2) - p.y);
          if (d < u.radius + 1.8 && dy < (u.airUnit ? 6.5 : 4.2)) {
            detonated = true;
            break;
          }
        }
      }

      const enemyBaseX = p.team === 'red' ? BLUE_BASE_X : RED_BASE_X;
      if (!detonated && Math.abs(p.x - enemyBaseX) < BASE_HALF_W - 2 && Math.abs(p.z) < 66 && p.y < 26) {
        detonated = true;
      }

      if (detonated) {
        this.applyDamageAt(p);
        this.scene.remove(p.mesh);
      } else {
        alive.push(p);
      }
    }
    this.projectiles = alive;
  }

  private applyDamageAt(p: Projectile3D): void {
    const r = Math.max(6.0, p.splashRadius);
    let hitBase = false;

    for (const u of this.units) {
      if (u.team === p.team || u.hp <= 0) continue;
      if (!p.airCapable && u.airUnit) continue;
      const d = Math.hypot(u.x - p.x, u.z - p.z);
      if (d <= r) {
        const falloff = 1 - (d / r) * 0.45;
        u.hp -= p.damage * falloff;
      }
    }

    if (this.midfield && p.kind !== 'bullet') {
      for (const s of this.midfield.list) {
        if (s.destroyed) continue;
        if (Math.hypot(s.x - p.x, s.z - p.z) <= r + s.radius) {
          s.hp -= p.damage * 0.7;
          if (s.hp <= 0) {
            s.destroyed = true;
            s.intactMesh.visible = false;
            s.rubbleMesh.visible = true;
            this.audio.play('rubble');
            this.spawnExplosion(s.x, s.y + 3.5, s.z, 17, false);
          }
        }
      }
    }

    const enemyBaseX = p.team === 'red' ? BLUE_BASE_X : RED_BASE_X;
    if (Math.abs(p.x - enemyBaseX) < BASE_HALF_W + 10 && Math.abs(p.z) < 74) {
      hitBase = true;
      if (p.team === 'red') this.blueBaseHp = Math.max(0, this.blueBaseHp - p.damage);
      else this.redBaseHp = Math.max(0, this.redBaseHp - p.damage);
    }

    if (p.kind !== 'bullet' || hitBase) {
      const inRiver = isPointInRiver(p.x, p.z, this.currentMapId) && !isPointOnBridge(p.x, p.z, this.currentMapId);
      const isBig = p.kind === 'bomb' || p.kind === 'mlrs' || p.kind === 'shell';
      if (isBig) {
        this.spawnExplosion(p.x, p.y + 0.5, p.z, p.kind === 'bomb' ? 24 : 12.5, inRiver);
        this.audio.play(inRiver ? 'water_splash' : p.kind === 'bomb' ? 'explosion_lg' : 'explosion_sm');
        if (p.kind === 'bomb') this.shakeIntensity = Math.min(3.0, this.shakeIntensity + 1.5);
        if (!inRiver && !hitBase) {
          this.spawnCrater(p.x, p.z, p.kind === 'bomb' ? 14 : 7.5);
        }
      } else if (p.kind === 'sam' || p.kind === 'rocket') {
        this.spawnExplosion(p.x, p.y, p.z, 8.5, inRiver);
        this.audio.play('explosion_sm');
      }
    }
  }

  private spawnCrater(x: number, z: number, size: number): void {
    const mat = new THREE.MeshBasicMaterial({
      map: this.textures.craterDecal,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const m = new THREE.Mesh(this.projGeos.crater, mat);
    m.position.set(x, this.surfaceHeightAt(x, z) + 0.12, z);
    m.scale.set(size, 1, size);
    this.scene.add(m);
    this.craters.push(m);
    if (this.craters.length > 36) {
      const old = this.craters.shift()!;
      this.scene.remove(old);
      (old.material as THREE.Material).dispose();
    }
  }

  private spawnShockwave(x: number, y: number, z: number, maxScale: number): void {
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffe4b5,
      transparent: true,
      opacity: 0.75,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.projGeos.shockRing, mat);
    mesh.position.set(x, y + 0.6, z);
    mesh.scale.setScalar(1.2);
    this.scene.add(mesh);
    this.shockwaves.push({ mesh, life: 0, maxLife: 0.42, maxScale });
  }

  private updateShockwaves(dt: number): void {
    const alive: ShockwaveRing[] = [];
    for (const sw of this.shockwaves) {
      sw.life += dt;
      if (sw.life >= sw.maxLife) {
        this.scene.remove(sw.mesh);
        (sw.mesh.material as THREE.Material).dispose();
        continue;
      }
      const t = sw.life / sw.maxLife;
      sw.mesh.scale.setScalar(1.2 + (sw.maxScale - 1.2) * (1 - Math.pow(1 - t, 3)));
      (sw.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.72;
      alive.push(sw);
    }
    this.shockwaves = alive;
  }

  private spawnExplosion(x: number, y: number, z: number, size: number, water: boolean): void {
    if (water) {
      for (let i = 0; i < 7; i++) {
        this.spawnParticle('water', x + (Math.random() - 0.5) * 5, y + 0.6, z + (Math.random() - 0.5) * 5, (Math.random() - 0.5) * 10, 15 + Math.random() * 18, (Math.random() - 0.5) * 10, size * 0.25, size * 0.9, 1.0);
      }
      return;
    }

    if (size >= 11) this.spawnShockwave(x, this.surfaceHeightAt(x, z), z, size * 1.45);

    this.spawnParticle('flash', x, y + 1.2, z, 0, 0, 0, size * 0.7, size * 1.65, 0.26);
    for (let i = 0; i < 3; i++) {
      this.spawnParticle('fire', x + (Math.random() - 0.5) * size * 0.4, y + 1, z + (Math.random() - 0.5) * size * 0.4, (Math.random() - 0.5) * 8, 6 + Math.random() * 10, (Math.random() - 0.5) * 8, size * 0.35, size * 1.0, 0.56 + Math.random() * 0.22);
    }
    for (let i = 0; i < 4; i++) {
      this.spawnParticle('smoke', x + (Math.random() - 0.5) * size * 0.5, y + 2.5, z + (Math.random() - 0.5) * size * 0.5, (Math.random() - 0.5) * 3.5, 7 + Math.random() * 9, (Math.random() - 0.5) * 3.5, size * 0.48, size * 1.5, 1.6 + Math.random() * 0.7);
    }
  }

  private spawnParticle(
    kind: Particle3D['kind'],
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    scale0: number,
    scale1: number,
    maxLife: number
  ): void {
    if (this.particles.length > (this.isSoftwareGl ? 150 : 340)) return;
    const baseOpacity = kind === 'flash' ? 0.95 : 0.72;
    const mat = new THREE.SpriteMaterial({
      map: kind === 'flash' || kind === 'fire' ? this.textures.glowSprite : this.textures.smokePuff,
      color:
        kind === 'smoke'
          ? 0x26282a
          : kind === 'dust'
          ? this.currentMapId === 'winter'
            ? 0xe2eaf2
            : 0xab9775
          : kind === 'water'
          ? 0xdbeeff
          : kind === 'fire'
          ? 0xff7b29
          : 0xffe699,
      transparent: true,
      opacity: baseOpacity,
      depthWrite: false,
      blending: kind === 'flash' || kind === 'fire' ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(x, y, z);
    sprite.scale.setScalar(scale0);
    this.scene.add(sprite);
    this.particles.push({ sprite, x, y, z, vx, vy, vz, scale0, scale1, life: 0, maxLife, baseOpacity, kind });
  }

  private updateParticles(dt: number): void {
    const alive: Particle3D[] = [];
    for (const pt of this.particles) {
      pt.life += dt;
      if (pt.life >= pt.maxLife) {
        this.scene.remove(pt.sprite);
        (pt.sprite.material as THREE.SpriteMaterial).dispose();
        continue;
      }
      const t = pt.life / pt.maxLife;
      if (pt.kind === 'water') pt.vy -= 28 * dt;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.z += pt.vz * dt;
      pt.sprite.position.set(pt.x, pt.y, pt.z);
      pt.sprite.scale.setScalar(pt.scale0 + (pt.scale1 - pt.scale0) * t);
      (pt.sprite.material as THREE.SpriteMaterial).opacity = (1 - t) * pt.baseOpacity;
      alive.push(pt);
    }
    this.particles = alive;
  }

  private spawnWreck(type: UnitType, x: number, y: number, z: number, yaw: number): void {
    const mesh = this.modelFactory.createWreckMesh(type);
    mesh.position.set(x, y, z);
    mesh.rotation.y = yaw;
    this.scene.add(mesh);
    this.wrecks.push({ mesh, x, y, z, smokeTimer: 0.25 });
    if (this.wrecks.length > 20) {
      this.scene.remove(this.wrecks.shift()!.mesh);
    }
  }

  private updateWrecks(dt: number): void {
    for (const w of this.wrecks) {
      w.smokeTimer -= dt;
      if (w.smokeTimer <= 0) {
        w.smokeTimer = 0.55 + Math.random() * 0.4;
        this.spawnParticle('smoke', w.x, w.y + 2.0, w.z, 0.8, 6.2, 0.4, 2.2, 6.4, 1.8);
      }
    }
  }

  private computeHottestFirefight(): { x: number; z: number; score: number } {
    // Spatial grid clustering (95m × 95m cells) to lock onto the densest REAL firefight!
    const cellSize = 95;
    const cells = new Map<string, { sx: number; sz: number; w: number; score: number }>();
    const now = this.elapsedTime;

    for (const u of this.units) {
      if (u.hp <= 0 || u.heliPhase === 'crashing') continue;
      if (u.airUnit && u.type !== 'heli') continue;
      const cx = Math.floor(u.x / cellSize);
      const cz = Math.floor(u.z / cellSize);
      const key = `${cx},${cz}`;
      let cell = cells.get(key);
      if (!cell) {
        cell = { sx: 0, sz: 0, w: 0, score: 0 };
        cells.set(key, cell);
      }
      const firingNow = now - u.lastFiredAt < 2.6;
      const unitW = u.type === 'tank' ? 1.8 : u.type === 'artillery' || u.type === 'heli' ? 1.6 : u.type === 'apc' ? 1.3 : 1.0;
      const combatBoost = firingNow ? 5.5 : u.inCombat ? 3.2 : 0.45;
      const w = unitW * combatBoost;
      cell.sx += u.x * w;
      cell.sz += u.z * w;
      cell.w += w;
      cell.score += w;
    }

    let bestKey = '';
    let bestScore = -1;
    let bestX = this.hotClusterX;
    let bestZ = this.hotClusterZ;

    cells.forEach((cell, key) => {
      // Hysteresis bonus prevents flickering between two equally fierce skirmishes
      const bonus = key === this.hotClusterCellKey ? 1.25 : 1.0;
      const eff = cell.score * bonus;
      if (eff > bestScore) {
        bestScore = eff;
        bestKey = key;
        bestX = cell.sx / Math.max(0.01, cell.w);
        bestZ = cell.sz / Math.max(0.01, cell.w);
      }
    });

    if (bestKey) {
      this.hotClusterCellKey = bestKey;
      this.hotClusterX += (bestX - this.hotClusterX) * 0.25;
      this.hotClusterZ += (bestZ - this.hotClusterZ) * 0.25;
    }
    return { x: this.hotClusterX, z: this.hotClusterZ, score: Math.max(0, bestScore) };
  }

  private updateDirectorCamera(dt: number): void {
    // Update firefight hot-cluster every tick (also powers mini-map radar!)
    const hot = this.computeHottestFirefight();
    if (this.elapsedTime < this.directorManualPauseUntil) return;

    const now = this.elapsedTime;

    // 1. LOBBY / PREP_STAGING: Fast snappy cinematic cuts directly onto the ACTUAL assembled armies!
    if (this.phase === 'LOBBY' || this.phase === 'PREP_STAGING') {
      // Check active reinforcement focus shot (triggered immediately by taps/gifts/clicks!)
      if (this.stagingFocus && now - this.stagingFocus.startedAt < this.stagingFocus.duration) {
        const sf = this.stagingFocus;
        const shotElapsed = now - sf.startedAt;
        const pose = this.getStagingShotPose(sf.team, sf.sector, sf.sideSign);
        // Subtle dynamic cinematic drift during the shot
        const drift = Math.sin(shotElapsed * 1.15) * 18;
        this.dirGoalTarget.copy(pose.target);
        this.dirGoalPos.copy(pose.pos);
        this.dirGoalPos.x += drift * (sf.team === 'red' ? -0.4 : 0.4);
        this.emitDirectorLabel(sf.label);
        if (sf.cutPending || this.camera.position.distanceTo(this.dirGoalPos) > 420) {
          this.camera.position.copy(this.dirGoalPos);
          this.controls.target.copy(this.dirGoalTarget);
          sf.cutPending = false;
        } else {
          const alpha = 1 - Math.exp(-7.2 * dt);
          this.camera.position.lerp(this.dirGoalPos, alpha);
          this.controls.target.lerp(this.dirGoalTarget, alpha);
        }
        return;
      }
      this.stagingFocus = null;

      // Fast dynamic close-up showcase reel cycling every 2.4s across REAL assembled army sectors!
      this.lobbyTourTimer += dt;
      const reel: { team: Team | 'both'; sector: StagingFocusShot['sector']; label: string }[] = [
        { team: 'red', sector: 'infantry', label: 'استعراض مشاة الجيش الأحمر (لقطة مقربة)' },
        { team: 'red', sector: 'tank', label: 'استعراض دبابات الجيش الأحمر (لقطة مقربة)' },
        { team: 'blue', sector: 'infantry', label: 'استعراض مشاة الجيش الأزرق (لقطة مقربة)' },
        { team: 'blue', sector: 'tank', label: 'استعراض دبابات الجيش الأزرق (لقطة مقربة)' },
        { team: 'red', sector: 'apc', label: 'استعراض مدرّعات الجيش الأحمر' },
        { team: 'blue', sector: 'apc', label: 'استعراض مدرّعات الجيش الأزرق' },
        { team: 'red', sector: 'heavy', label: 'راجمات ودفاع جوي — الأحمر' },
        { team: 'blue', sector: 'heavy', label: 'راجمات ودفاع جوي — الأزرق' },
        { team: 'red', sector: 'all', label: 'حجم الجيش الأحمر الكامل في ساحة الحشد' },
        { team: 'blue', sector: 'all', label: 'حجم الجيش الأزرق الكامل في ساحة الحشد' },
        { team: 'both', sector: 'all', label: 'نظرة شاملة على المعسكرين' },
      ];
      const slot = Math.floor(this.lobbyTourTimer / 2.4) % reel.length;
      const stepItem = reel[slot];
      const changed = slot !== this.lastLobbySlot;
      this.lastLobbySlot = slot;

      if (stepItem.team === 'both') {
        this.dirGoalTarget.set(0, 10, 0);
        this.dirGoalPos.set(0, 560, 990);
      } else {
        const pose = this.getStagingShotPose(stepItem.team, stepItem.sector, slot % 2 === 0 ? 1 : -1);
        const subTime = this.lobbyTourTimer % 2.4;
        const pan = Math.sin(subTime * 1.25) * 12;
        this.dirGoalTarget.copy(pose.target);
        this.dirGoalPos.copy(pose.pos);
        this.dirGoalPos.x += pan;
      }
      this.emitDirectorLabel(stepItem.label);

      // Instant crisp cinema cut between sectors so the viewer immediately sees REAL models up close!
      if (changed || this.camera.position.distanceTo(this.dirGoalPos) > 360) {
        this.camera.position.copy(this.dirGoalPos);
        this.controls.target.copy(this.dirGoalTarget);
      } else {
        const alpha = 1 - Math.exp(-7.0 * dt);
        this.camera.position.lerp(this.dirGoalPos, alpha);
        this.controls.target.lerp(this.dirGoalTarget, alpha);
      }
      return;
    }

    // 2. Coordinated Full Assault v2 locked elevated multi-axis command panorama!
    if (now < this.commandPanoramaUntil) {
      const fx = this.commandPanoramaTeam === 'red' ? -120 : this.commandPanoramaTeam === 'blue' ? 120 : 0;
      this.dirGoalTarget.set(fx, 12, 0);
      this.dirGoalPos.set(fx * 0.4, 345, 620);
      this.emitDirectorLabel('عملية الهجوم الشامل على جميع المحاور');
      const alpha = 1 - Math.exp(-2.8 * dt);
      this.camera.position.lerp(this.dirGoalPos, alpha);
      this.controls.target.lerp(this.dirGoalTarget, alpha);
      return;
    }

    let targetUnit: Unit3D | undefined;

    // Validate current director shot; on end/death pop an ACTIVELY FIGHTING unit first from resume stack!
    if (this.directorActive) {
      const activeShot = this.directorActive;
      // Impact-locked jet shot stays alive even after the jet flies off-map!
      if (activeShot.unitType === 'jet' && activeShot.impactLocked && activeShot.impactAt !== undefined) {
        if (now - activeShot.impactAt < 2.8) {
          const ix = activeShot.impactX ?? hot.x;
          const iz = activeShot.impactZ ?? hot.z;
          this.dirGoalTarget.set(ix, 10, iz);
          this.dirGoalPos.set(ix + 115 * activeShot.sideSign, 96, iz + 155);
          this.loftAboveObstacles(this.dirGoalPos, this.dirGoalTarget);
          this.emitDirectorLabel(`منطقة القصف الجوي • ${activeShot.sender}`);
          const alpha = 1 - Math.exp(-3.6 * dt);
          this.camera.position.lerp(this.dirGoalPos, alpha);
          this.controls.target.lerp(this.dirGoalTarget, alpha);
          return;
        }
        this.directorActive = null;
      }

      if (this.directorActive) {
        const candidate = this.units.find((u) => u.id === this.directorActive!.unitId && u.hp > 0);
        const expired = now - this.directorActive.startedAt >= this.directorActive.maxDuration;
        if (!candidate || expired) {
          this.directorActive = null;
          const fightingIdx = this.directorResumeStack.findIndex((saved) =>
            this.units.some((u) => u.id === saved.unitId && u.hp > 0 && u.inCombat)
          );
          if (fightingIdx !== -1) {
            const [saved] = this.directorResumeStack.splice(fightingIdx, 1);
            const alive = this.units.find((u) => u.id === saved.unitId && u.hp > 0);
            if (alive) {
              saved.startedAt = now;
              this.directorActive = saved;
              targetUnit = alive;
            }
          } else {
            this.directorResumeStack = [];
          }
        } else {
          targetUnit = candidate;
        }
      }
    }

    if (this.directorActive && targetUnit) {
      const shot = this.directorActive;
      const sideSign = shot.sideSign; // LOCKED per shot — ZERO z=0 whiplash!

      // Switch caption to 'engage' ONLY when the unit is ACTUALLY firing or engaging an enemy!
      if (
        !shot.isResume &&
        shot.phase === 'launch' &&
        targetUnit.inCombat &&
        targetUnit.heliPhase !== 'spooling' &&
        targetUnit.jetPhase !== 'runway'
      ) {
        shot.phase = 'engage';
        shot.label =
          targetUnit.type === 'jet'
            ? `قصف جوي • ${shot.sender}`
            : targetUnit.type === 'heli'
            ? `هجوم مروحية • ${shot.sender}`
            : `مشاركة بالهجوم • ${shot.sender}`;
      }

      const fwdX = targetUnit.camHeadingX;
      const fwdZ = targetUnit.camHeadingZ;
      const rightX = -fwdZ;
      const rightZ = fwdX;

      if (targetUnit.type === 'jet') {
        const elapsed = now - shot.startedAt;
        if (targetUnit.jetPhase === 'runway' && elapsed < 1.6) {
          // Short dramatic takeoff roll beside the 240m runway!
          this.dirGoalTarget.set(targetUnit.x + fwdX * 18, targetUnit.y + 4, targetUnit.z + fwdZ * 18);
          this.dirGoalPos.set(
            targetUnit.x - fwdX * 30 + rightX * 38 * sideSign,
            targetUnit.y + 14,
            targetUnit.z - fwdZ * 30 + rightZ * 38 * sideSign
          );
        } else {
          // NEVER chase the jet off the map! Jump & lock straight onto the ground impact zone!
          shot.impactLocked = true;
          shot.impactAt = now;
          shot.impactX = targetUnit.jetTargetX ?? hot.x;
          shot.impactZ = targetUnit.jetTargetZ ?? hot.z;
          this.dirGoalTarget.set(shot.impactX, 10, shot.impactZ);
          this.dirGoalPos.set(shot.impactX + 115 * sideSign, 96, shot.impactZ + 155);
          shot.label = `منطقة القصف الجوي • ${shot.sender}`;
        }
      } else if (targetUnit.type === 'heli') {
        if (targetUnit.heliPhase === 'spooling' || targetUnit.heliPhase === 'takeoff') {
          const frontDir = targetUnit.team === 'red' ? 1 : -1;
          this.dirGoalTarget.set(targetUnit.x, targetUnit.y + 3, targetUnit.z);
          this.dirGoalPos.set(targetUnit.x + frontDir * 38, targetUnit.y + 19, targetUnit.z + 26 * sideSign);
        } else {
          this.dirGoalTarget.set(targetUnit.x + fwdX * 18, targetUnit.y - 8, targetUnit.z + fwdZ * 18);
          this.dirGoalPos.set(
            targetUnit.x - fwdX * 42 + rightX * 22 * sideSign,
            targetUnit.y + 16,
            targetUnit.z - fwdZ * 42 + rightZ * 22 * sideSign
          );
        }
      } else if (targetUnit.type === 'artillery' || targetUnit.type === 'sam') {
        this.dirGoalTarget.set(targetUnit.x + fwdX * 14, targetUnit.y + 8, targetUnit.z + fwdZ * 14);
        this.dirGoalPos.set(
          targetUnit.x - fwdX * 20 + rightX * 42 * sideSign,
          targetUnit.y + 19,
          targetUnit.z - fwdZ * 20 + rightZ * 42 * sideSign
        );
      } else if (targetUnit.type === 'tank' || targetUnit.type === 'apc') {
        this.dirGoalTarget.set(targetUnit.x + fwdX * 11, targetUnit.y + 4, targetUnit.z + fwdZ * 11);
        this.dirGoalPos.set(
          targetUnit.x - fwdX * 25 + rightX * 29 * sideSign,
          targetUnit.y + 15,
          targetUnit.z - fwdZ * 25 + rightZ * 29 * sideSign
        );
      } else {
        this.dirGoalTarget.set(targetUnit.x + fwdX * 9, targetUnit.y + 3.2, targetUnit.z + fwdZ * 9);
        this.dirGoalPos.set(
          targetUnit.x - fwdX * 18 + rightX * 19 * sideSign,
          targetUnit.y + 11.5,
          targetUnit.z - fwdZ * 18 + rightZ * 19 * sideSign
        );
      }

      this.loftAboveObstacles(this.dirGoalPos, this.dirGoalTarget);

      this.emitDirectorLabel(shot.label);
      const speed = targetUnit.type === 'jet' ? 5.2 : targetUnit.type === 'heli' ? 4.8 : 4.0;
      const alpha = 1 - Math.exp(-speed * dt);
      this.camera.position.lerp(this.dirGoalPos, alpha);
      this.controls.target.lerp(this.dirGoalTarget, alpha);
    } else {
      // Fallback: Lock tightly onto the clustered FIERCEST FIREFIGHT!
      this.dirOrbitAngle += dt * 0.19;
      this.dirGoalTarget.set(hot.x, 7, hot.z);
      this.dirGoalPos.set(
        hot.x + Math.sin(this.dirOrbitAngle) * 185,
        96 + Math.sin(this.dirOrbitAngle * 1.4) * 16,
        hot.z + Math.cos(this.dirOrbitAngle) * 175
      );
      this.loftAboveObstacles(this.dirGoalPos, this.dirGoalTarget);
      this.emitDirectorLabel('المخرج الذكي: تركيز على أعنف اشتباك');
      const alpha = 1 - Math.exp(-2.6 * dt);
      this.camera.position.lerp(this.dirGoalPos, alpha);
      this.controls.target.lerp(this.dirGoalTarget, alpha);
    }
  }

  private updateCamera(dt: number): void {
    if (this.activePreset === 'director') {
      this.updateDirectorCamera(dt);
    } else if (this.activePreset === 'tour') {
      this.tourTimer += dt;
      if (this.tourTimer >= 7.5) {
        this.tourTimer = 0;
        this.tourIndex = (this.tourIndex + 1) % TOUR_SEQUENCE.length;
        const key = TOUR_SEQUENCE[this.tourIndex];
        this.lerpGoalPos = CAMERA_PRESETS[key].pos.clone();
        this.lerpGoalTarget = CAMERA_PRESETS[key].target.clone();
      }
    }

    if (this.activePreset !== 'director' && this.lerpGoalPos && this.lerpGoalTarget) {
      const alpha = 1 - Math.exp(-3.2 * dt);
      this.camera.position.lerp(this.lerpGoalPos, alpha);
      this.controls.target.lerp(this.lerpGoalTarget, alpha);
      if (this.camera.position.distanceTo(this.lerpGoalPos) < 1.0) {
        this.lerpGoalPos = null;
        this.lerpGoalTarget = null;
      }
    }

    this.controls.update();
    this.loftAboveObstacles(this.camera.position, this.controls.target);
  }

  private updateAmbientVisuals(dt: number): void {
    // Spin base twin radar dishes & wave faction banners (using continuous ambientTime!)
    for (const rig of [this.redBase, this.blueBase]) {
      rig.radarDishes.forEach((rd, idx) => (rd.rotation.y += dt * (idx === 0 ? 1.15 : -0.85)));
      const flagPos = rig.flagMesh.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < flagPos.count; i++) {
        const fx = flagPos.getX(i);
        flagPos.setZ(i, Math.sin(this.ambientTime * 4.5 - fx * 0.55) * (fx / 18.0) * 1.45);
      }
      flagPos.needsUpdate = true;

      // Distinct hover glow rings for EVERY separated facility & Citadel gate!
      rig.helipadGlowRings.forEach((ring, idx) => {
        const isHot = this.hoveredKey === `${rig.team}:spawn_heli:${idx}`;
        (ring.material as THREE.MeshBasicMaterial).opacity = isHot ? 0.88 : 0.24 + Math.sin(this.ambientTime * 2.5 + idx) * 0.07;
      });
      (rig.gateGlowRing.material as THREE.MeshBasicMaterial).opacity =
        this.hoveredKey === `${rig.team}:spawn_gate:0` ? 0.88 : 0.22 + Math.sin(this.ambientTime * 2.1) * 0.06;
      (rig.barracksGlowRing.material as THREE.MeshBasicMaterial).opacity =
        this.hoveredKey === `${rig.team}:spawn_infantry:0` ? 0.88 : 0.24 + Math.sin(this.ambientTime * 2.3) * 0.06;
      (rig.armorGlowRing.material as THREE.MeshBasicMaterial).opacity =
        this.hoveredKey === `${rig.team}:spawn_armor:0` ? 0.88 : 0.24 + Math.sin(this.ambientTime * 2.2) * 0.06;
      (rig.fireBaseGlowRing.material as THREE.MeshBasicMaterial).opacity =
        this.hoveredKey === `${rig.team}:spawn_artillery:0` ? 0.88 : 0.24 + Math.sin(this.ambientTime * 2.4) * 0.06;
    }

    if (this.terrain?.waterMesh) {
      this.terrain.waterMesh.position.y = -1.4 + Math.sin(this.ambientTime * 1.6) * 0.14;
    }

    // Wind sway on instanced grass tufts
    if (this.terrain && this.terrain.grassBaseData.length > 0 && !this.isSoftwareGl) {
      const len = this.terrain.grassBaseData.length;
      const batch = Math.min(260, len);
      const offset = Math.floor(this.ambientTime * 60 * 3) % len;
      for (let i = 0; i < batch; i++) {
        const idx = (offset + i) % len;
        const b = this.terrain.grassBaseData[idx];
        const sway = Math.sin(this.elapsedTime * 2.1 + b.phase) * 0.15;
        this.scratchDummy.position.set(b.x, b.y - 0.05, b.z);
        this.scratchDummy.rotation.set(sway * 0.4, b.rot, sway);
        this.scratchDummy.scale.set(b.s, b.s, b.s);
        this.scratchDummy.updateMatrix();
        this.terrain.grassMesh.setMatrixAt(idx, this.scratchDummy.matrix);
      }
      this.terrain.grassMesh.instanceMatrix.needsUpdate = true;
    }
  }

  private getTopEntries(map: Map<string, { score: number; avatarUrl?: string }>): MvpEntry[] {
    return Array.from(map.entries())
      .map(([name, v]) => ({ name, score: Math.round(v.score), avatarUrl: v.avatarUrl }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);
  }

  private emitHud(): void {
    const redUnits = this.units.filter((u) => u.team === 'red').length;
    const blueUnits = this.units.filter((u) => u.team === 'blue').length;
    const redReserveCount = this.getTotalReserve('red');
    const blueReserveCount = this.getTotalReserve('blue');
    const topRed = this.getTopEntries(this.redScores);
    const topBlue = this.getTopEntries(this.blueScores);

    this.callbacks.onHudUpdate({
      phase: this.paused ? 'PAUSED' : this.phase,
      mapId: this.currentMapId,
      lightingMode: this.lightingMode,
      redBaseHp: Math.round(this.redBaseHp),
      redBaseMaxHp: BASE_MAX_HP_3D,
      blueBaseHp: Math.round(this.blueBaseHp),
      blueBaseMaxHp: BASE_MAX_HP_3D,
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
      feed: this.feed,
      activeViewerCount: this.callbacks.getViewerCount(),
      recentWinnerBanner: this.phase === 'VICTORY_COUNTDOWN',
    });
  }
}

export { MAP_CATALOG, WORLD_3D_D, WORLD_3D_W };
