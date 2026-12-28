import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { type LightingMode, type MapId, type Team, UNIT_SPECS, type UnitType } from '../../game/types';
import { MilitaryAssetRegistry } from '../assets/assetRegistry';
import type { MilitarySimulation } from '../simulation/militarySim';
import {
  DEFENSE_LINE_1_X,
  FLANK_NORTH_Z,
  FLANK_SOUTH_Z,
  HQ_X,
  sampleTerrainHeight,
} from '../simulation/theaterLayout';
import {
  MAX_PROJECTILES,
  MAX_SIM_ENTITIES,
  OrderState,
  type RenderTelemetry,
  type SimEventData,
  SimEventType,
  TEAM_BLUE,
  TEAM_RED,
  UNIT_TYPE_COUNT,
  UNIT_TYPE_INDEX,
} from '../simulation/types';
import { DestructionVfxSystem } from './destructionVfx';
import { TheaterEnvironmentManager } from './theaterEnvironment';

export type NextGenCameraPreset =
  | 'director'
  | 'overview'
  | 'frontline'
  | 'red_hq'
  | 'blue_hq'
  | 'red_defense_line'
  | 'blue_defense_line'
  | 'north_flank'
  | 'south_flank';

// Distance thresholds (squared) — balanced so real GLBs show cleanly near camera
const LOD0_MAX_DIST_SQ_INF = 620 * 620;
const LOD0_MAX_DIST_SQ_VEH = 980 * 980;
const LOD1_MAX_DIST_SQ = 1950 * 1950;

// Lean hero GLB LOD0 caps keep FPS silky smooth even with 19k-tri models
const MAX_HIGHPOLY_LOD0_TOTAL_HW = 36; // ~680k max hero tris on real GPUs
const MAX_HIGHPOLY_LOD0_TOTAL_SW = 18; // ~340k max hero tris on software WebGL
const MAX_HIGHPOLY_LOD0_PER_TYPE_HW = 14;
const MAX_HIGHPOLY_LOD0_PER_TYPE_SW = 6;

const DIRECTOR_PRIORITY: Record<UnitType, number> = {
  infantry: 10,
  rpg: 14,
  apc: 25,
  tank: 34,
  sam: 38,
  artillery: 42,
  heli: 48,
  jet: 60,
};

interface DirectorShot {
  kind: 'spawn' | 'destruction' | 'intercept' | 'hq' | 'anticipation' | 'objective';
  teamCode: number;
  typeIdx: number;
  squadId: number;
  priority: number;
  startedAt: number;
  duration: number;
  minHold: number;
  focusX: number;
  focusY: number;
  focusZ: number;
  sideSign: number;
  orbitBase: number;
  label: string;
  needsSnap: boolean;
}

// Pre-allocated zero-GC math scratch objects
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _mat4 = new THREE.Matrix4();
const _up = new THREE.Vector3(0, 1, 0);
const _projScreenMatrix = new THREE.Matrix4();
const _frustum = new THREE.Frustum();
const _sphere = new THREE.Sphere(new THREE.Vector3(), 22);
const _shakeVec = new THREE.Vector3();

const _colWhite = new THREE.Color(0xffffff);
const _colRed = new THREE.Color(0xef4444);
const _colBlue = new THREE.Color(0x3b82f6);
const _colRedRetreat = new THREE.Color(0xfbbf24);
const _colBlueRetreat = new THREE.Color(0x38bdf8);
const _colRedGlbRetreat = new THREE.Color(0xffe0a3);
const _colBlueGlbRetreat = new THREE.Color(0xbce8ff);
const _colHit = new THREE.Color(0xffffff);
const _colProjRed = new THREE.Color(0xff9b54);
const _colProjBlue = new THREE.Color(0x7dd3fc);

// Zero-GC firefight heatmap grid (16 x 10 cells covering 4000m x 2400m)
const HEAT_COLS = 16;
const HEAT_ROWS = 10;
const HEAT_CELLS = HEAT_COLS * HEAT_ROWS;
const HEAT_W = 4000;
const HEAT_D = 2400;

function detectSoftwareWebGL(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

export class InstancedBattleRenderer {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly controls: OrbitControls;
  public readonly assets: MilitaryAssetRegistry;
  public readonly environment: TheaterEnvironmentManager;
  public readonly vfx: DestructionVfxSystem;
  public readonly isSoftwareGl: boolean;

  private readonly mount: HTMLElement;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly fog: THREE.FogExp2;

  private currentMapId: MapId = 'valley';
  private currentLightingMode: LightingMode = 'day';

  // GPU Instanced pools: [unitType][lodTier] — 24 draw calls MAX for 16,384 units!
  private readonly lodPools: THREE.InstancedMesh[][] = [];
  private readonly poolCounts = new Int32Array(UNIT_TYPE_COUNT * 3);
  private readonly ringInst: THREE.InstancedMesh;
  private readonly projInst: THREE.InstancedMesh;

  // Zero-GC visibility & distance-sorted Smart High-Poly LOD0 budgeting buffers
  private readonly heatScore = new Float32Array(HEAT_CELLS);
  private readonly heatSumX = new Float32Array(HEAT_CELLS);
  private readonly heatSumZ = new Float32Array(HEAT_CELLS);
  private readonly typeLod0Used = new Int32Array(UNIT_TYPE_COUNT);
  private readonly visIndices = new Int32Array(MAX_SIM_ENTITIES);
  private readonly visTypes = new Uint8Array(MAX_SIM_ENTITIES);
  private readonly visLod = new Uint8Array(MAX_SIM_ENTITIES);
  private readonly visDistSq = new Float32Array(MAX_SIM_ENTITIES);
  private readonly hpCandVisPos = new Int32Array(MAX_SIM_ENTITIES);
  private readonly hpCandEffDistSq = new Float32Array(MAX_SIM_ENTITIES);
  private readonly hpCandType = new Uint8Array(MAX_SIM_ENTITIES);

  // Camera & Smart Broadcast Director state (with Resume Stack)
  private activePreset: NextGenCameraPreset = 'director';
  private camGoalPos: THREE.Vector3 | null = null;
  private camGoalTarget: THREE.Vector3 | null = null;
  private readonly dirGoalPos = new THREE.Vector3();
  private readonly dirGoalTarget = new THREE.Vector3();
  private dirElapsed = 0;
  private dirOrbitAngle = 0.4;
  private dirManualPauseUntil = 0;
  private dirActiveShot: DirectorShot | null = null;
  private dirResumeHotX = 0;
  private dirResumeHotZ = 0;
  private dirResumeAngle = 0.4;
  private dirHasResume = false;
  private dirLastCutAt = -10;
  private lastDirectorLabelSent: string | null = null;
  private hotClusterX = 0;
  private hotClusterZ = 0;
  private hotClusterCell = -1;
  private hotClusterTimer = 0;
  private stagingMode = false;
  private stagingTimer = 0;
  private stagingSide: 'red' | 'blue' = 'red';
  private shadowFrameCounter = 0;
  private adaptiveLod0Budget = MAX_HIGHPOLY_LOD0_TOTAL_HW;
  private onDirectorLabel?: (label: string | null) => void;
  private onWebglLost?: () => void;

  // Resize observer
  private readonly resizeObserver: ResizeObserver;
  private readonly contextLostHandler: (e: Event) => void;

  // Telemetry state
  private fpsAccum = 0;
  private fpsFrames = 0;
  public readonly telemetry: RenderTelemetry = {
    fps: 0,
    frameTimeMs: 0,
    renderCpuMs: 0,
    drawCalls: 0,
    triangles: 0,
    lod0Count: 0,
    lod1Count: 0,
    lod2Count: 0,
    culledCount: 0,
    visibleCount: 0,
  };

  constructor(
    mount: HTMLElement,
    mapId: MapId,
    lightingMode: LightingMode,
    onAssetsChanged?: () => void,
    options?: {
      onDirectorLabel?: (label: string | null) => void;
      onWebglLost?: () => void;
    }
  ) {
    this.mount = mount;
    this.currentMapId = mapId;
    this.currentLightingMode = lightingMode;
    this.onDirectorLabel = options?.onDirectorLabel;
    this.onWebglLost = options?.onWebglLost;
    this.isSoftwareGl = detectSoftwareWebGL();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.35));
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;

    const w = Math.max(1, mount.clientWidth);
    const h = Math.max(1, mount.clientHeight);
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.display = 'block';
    mount.appendChild(this.renderer.domElement);

    this.contextLostHandler = (e: Event) => {
      e.preventDefault();
      this.onWebglLost?.();
    };
    this.renderer.domElement.addEventListener('webglcontextlost', this.contextLostHandler);

    this.scene = new THREE.Scene();
    this.fog = new THREE.FogExp2(0x1e2833, 0.00018);
    this.scene.fog = this.fog;

    // Bright outdoor PBR reflections via PMREMGenerator + RoomEnvironment
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(46, w / h, 4, 9500);
    // Start right on the frontline action where real GLB soldiers & tanks shine!
    this.camera.position.set(0, 175, 340);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = !this.isSoftwareGl;
    this.controls.dampingFactor = 0.06;
    this.controls.maxPolarAngle = Math.PI * 0.47;
    this.controls.minDistance = 42;
    this.controls.maxDistance = 3600;
    this.controls.target.set(0, 12, 0);
    this.controls.update();
    this.controls.addEventListener('start', () => {
      this.camGoalPos = null;
      this.camGoalTarget = null;
      if (this.activePreset === 'director') {
        this.dirManualPauseUntil = this.dirElapsed + 8.0;
        this.emitDirectorLabel('تحكم يدوي (يعود المخرج تلقائياً خلال ثوانٍ)');
      }
    });

    // Bright, crisp 3-point outdoor lighting rig
    this.hemiLight = new THREE.HemisphereLight(0xbde0ff, 0x4b543c, 1.05);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(0xfff4e0, 2.45);
    this.keyLight.position.set(950, 1450, 780);
    this.keyLight.castShadow = !this.isSoftwareGl;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    const sc = 1400;
    this.keyLight.shadow.camera.left = -sc;
    this.keyLight.shadow.camera.right = sc;
    this.keyLight.shadow.camera.top = sc;
    this.keyLight.shadow.camera.bottom = -sc;
    this.keyLight.shadow.camera.near = 200;
    this.keyLight.shadow.camera.far = 4200;
    this.keyLight.shadow.bias = -0.0005;
    this.keyLight.shadow.normalBias = 0.04;
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight(0x88b4e8, 0.85);
    this.rimLight.position.set(-1100, 620, -900);
    this.scene.add(this.rimLight);

    // Real GLTF/GLB PBR Asset Registry (hot-swappable into GPU InstancedMesh pools!)
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.assets = new MilitaryAssetRegistry(maxAniso, () => {
      this.syncAssetVisualsToPools();
      onAssetsChanged?.();
    });

    // Real Poly Haven CC0 PBR Environment + Base Fortification Anchor Manager
    this.environment = new TheaterEnvironmentManager(maxAniso, this.isSoftwareGl, () => {
      onAssetsChanged?.();
    });
    this.scene.add(this.environment.root);

    // GPU-Instanced Zero-GC Battlefield Destruction & VFX Engine
    this.vfx = new DestructionVfxSystem(this.isSoftwareGl);
    this.scene.add(this.vfx.root);

    // Build GPU InstancedMesh pools (per unit type × 3 LOD levels)
    const capByType = [12288, 3072, 2048, 2048, 1024, 1024, 512, 256];
    for (let u = 0; u < UNIT_TYPE_COUNT; u++) {
      const visual = this.assets.getVisual(u);
      const cap = capByType[u];
      const tiers: THREE.InstancedMesh[] = [];
      const tierDefs: [THREE.BufferGeometry, THREE.Material][] = [
        [visual.lod0Geo, visual.lod0Mat],
        [visual.lod1Geo, visual.lod1Mat],
        [visual.lod2Geo, visual.lod2Mat],
      ];
      for (let t = 0; t < 3; t++) {
        const inst = new THREE.InstancedMesh(tierDefs[t][0], tierDefs[t][1], cap);
        inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        inst.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
        inst.instanceColor.setUsage(THREE.DynamicDrawUsage);
        inst.count = 0;
        inst.frustumCulled = false; // Handled manually per-instance against _frustum!
        // Disable expensive shadows on huge infantry/LOD1/LOD2 pools for silky FPS
        inst.castShadow = !this.isSoftwareGl && t === 0 && u >= 2 && u <= 7;
        inst.receiveShadow = t === 0;
        this.scene.add(inst);
        tiers.push(inst);
      }
      this.lodPools.push(tiers);
    }

    // Single-draw-call GPU-instanced team identity ring under EVERY visible unit
    // Lets real GLBs keep their authentic PBR textures while Red vs Blue is unmistakably clear!
    const ringGeo = new THREE.RingGeometry(0.72, 1.0, 14);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.82,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.ringInst = new THREE.InstancedMesh(ringGeo, ringMat, MAX_SIM_ENTITIES);
    this.ringInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.ringInst.instanceColor = new THREE.InstancedBufferAttribute(
      new Float32Array(MAX_SIM_ENTITIES * 3),
      3
    );
    this.ringInst.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.ringInst.count = 0;
    this.ringInst.frustumCulled = false;
    this.scene.add(this.ringInst);

    // Single-draw-call GPU-instanced ballistic tracer pool (brighter & longer for broadcast visibility)
    const projGeo = new THREE.BufferGeometry();
    projGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(
        new Float32Array([
          7.0, 0, 0,
          -7.0, 0.9, 0,
          -7.0, -0.9, 0,
          7.0, 0, 0,
          -7.0, 0, 0.9,
          -7.0, 0, -0.9,
        ]),
        3
      )
    );
    projGeo.computeVertexNormals();
    const projMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      side: THREE.DoubleSide,
    });
    this.projInst = new THREE.InstancedMesh(projGeo, projMat, MAX_PROJECTILES);
    this.projInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.projInst.instanceColor = new THREE.InstancedBufferAttribute(
      new Float32Array(MAX_PROJECTILES * 3),
      3
    );
    this.projInst.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.projInst.count = 0;
    this.projInst.frustumCulled = false;
    this.scene.add(this.projInst);

    this.applyLighting(lightingMode);
    this.rebuildTerrain(mapId);

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(mount);
    this.emitDirectorLabel('المخرج الذكي: متابعة الجبهة');
  }

  public syncAssetVisualsToPools(): void {
    for (let u = 0; u < UNIT_TYPE_COUNT; u++) {
      const visual = this.assets.getVisual(u);
      const entry = this.assets.getEntry(u);
      const lod0 = this.lodPools[u][0];
      lod0.geometry = visual.lod0Geo;
      lod0.material = visual.lod0Mat;
      // Avoid casting 19k-tri shadows on dense units
      const triCount = entry.triangles ?? 0;
      lod0.castShadow = !this.isSoftwareGl && u >= 2 && u <= 7 && triCount < 10000;
    }
  }

  public applyLighting(mode: LightingMode): void {
    this.currentLightingMode = mode;
    const isNight = mode === 'night';
    const { skyHex, fogDensity } = this.environment.applyLighting(mode, this.currentMapId);
    this.scene.background = new THREE.Color(skyHex);
    this.fog.color.setHex(skyHex);
    this.fog.density = isNight ? 0.00024 : Math.min(fogDensity, 0.00018);

    if (isNight) {
      this.keyLight.color.setHex(0x9ec5fe);
      this.keyLight.intensity = 1.35;
      this.hemiLight.color.setHex(0x456385);
      this.hemiLight.groundColor.setHex(0x1a212a);
      this.hemiLight.intensity = 0.78;
      this.rimLight.intensity = 0.55;
      this.renderer.toneMappingExposure = 1.05;
    } else {
      this.keyLight.color.setHex(this.currentMapId === 'desert' ? 0xffe9c7 : 0xfff4e0);
      this.keyLight.intensity = 2.45;
      this.hemiLight.color.setHex(0xbde0ff);
      this.hemiLight.groundColor.setHex(0x525945);
      this.hemiLight.intensity = 1.05;
      this.rimLight.intensity = 0.85;
      this.renderer.toneMappingExposure = 1.15;
    }
  }

  public rebuildTerrain(mapId: MapId): void {
    this.currentMapId = mapId;
    this.environment.rebuild(mapId, this.currentLightingMode);
    this.applyLighting(this.currentLightingMode);
  }

  public getHotspot(): { x: number; z: number } {
    return { x: this.hotClusterX, z: this.hotClusterZ };
  }

  public getActivePreset(): NextGenCameraPreset {
    return this.activePreset;
  }

  private emitDirectorLabel(label: string | null): void {
    if (label === this.lastDirectorLabelSent) return;
    this.lastDirectorLabelSent = label;
    this.onDirectorLabel?.(label);
  }

  public clearBattlefieldEffects(): void {
    this.vfx.clearPersistent();
    this.dirActiveShot = null;
    this.dirHasResume = false;
    this.renderer.shadowMap.needsUpdate = true;
  }

  public setStagingMode(active: boolean): void {
    if (this.stagingMode === active) return;
    this.stagingMode = active;
    this.stagingTimer = 0;
    this.stagingSide = 'red';
    if (active) {
      this.dirActiveShot = null;
      this.emitDirectorLabel('مرحلة تجميع الجيوش: استعراض المعسكرات');
    } else {
      this.emitDirectorLabel('المخرج الذكي: تركيز على أعنف اشتباك');
    }
  }

  public handleSimEvent(ev: Readonly<SimEventData>): void {
    this.vfx.handleEvent(ev, this.currentMapId, this.camera.position);

    if (this.activePreset !== 'director') return;
    if (this.dirElapsed < this.dirManualPauseUntil) return;

    const now = this.dirElapsed;
    const teamAr = ev.team === TEAM_RED ? 'الأحمر' : 'الأزرق';

    // Smart reactive shots for destruction, air intercepts, HQ bombardment, & anticipation!
    if (ev.type === SimEventType.AIR_INTERCEPT) {
      this.tryTriggerDirectorShot({
        kind: 'intercept',
        teamCode: ev.team,
        typeIdx: ev.unitType,
        squadId: -1,
        priority: 72,
        startedAt: now,
        duration: 2.6,
        minHold: 1.8,
        focusX: ev.x,
        focusY: ev.y,
        focusZ: ev.z,
        sideSign: Math.random() < 0.5 ? 1 : -1,
        orbitBase: Math.atan2(this.camera.position.x - ev.x, this.camera.position.z - ev.z),
        label: `إسقاط جوي حاسم • الدفاع ${teamAr}`,
        needsSnap: true,
      });
    } else if (ev.type === SimEventType.BUILDING_COLLAPSED) {
      this.tryTriggerDirectorShot({
        kind: 'destruction',
        teamCode: ev.team,
        typeIdx: 0,
        squadId: -1,
        priority: 70,
        startedAt: now,
        duration: 3.1,
        minHold: 2.0,
        focusX: ev.x,
        focusY: ev.y,
        focusZ: ev.z,
        sideSign: 1,
        orbitBase: Math.random() * Math.PI * 2,
        label: ev.auxB > 0 ? `انفجار مستودع ذخيرة ضخم!` : `انهيار تحصين دفاعي ${teamAr}!`,
        needsSnap: true,
      });
    } else if (ev.type === SimEventType.HQ_HIT && now - this.dirLastCutAt > 4.2) {
      this.tryTriggerDirectorShot({
        kind: 'hq',
        teamCode: ev.team,
        typeIdx: 0,
        squadId: -1,
        priority: 64,
        startedAt: now,
        duration: 2.8,
        minHold: 1.8,
        focusX: ev.x,
        focusY: ev.y,
        focusZ: ev.z,
        sideSign: ev.team === TEAM_RED ? -1 : 1,
        orbitBase: ev.team === TEAM_RED ? -1.1 : 1.1,
        label: `قصف مباشر على مقر القيادة ${teamAr}!`,
        needsSnap: false,
      });
    } else if (ev.type === SimEventType.EXPLOSION_LG && now - this.dirLastCutAt > 3.6 && ev.value >= 1.2) {
      this.tryTriggerDirectorShot({
        kind: 'destruction',
        teamCode: ev.team,
        typeIdx: ev.unitType,
        squadId: -1,
        priority: 52,
        startedAt: now,
        duration: 2.3,
        minHold: 1.4,
        focusX: ev.x,
        focusY: ev.y,
        focusZ: ev.z,
        sideSign: Math.random() < 0.5 ? 1 : -1,
        orbitBase: Math.atan2(this.camera.position.x - ev.x, this.camera.position.z - ev.z),
        label: 'انفجار عنيف في ساحة المعركة',
        needsSnap: false,
      });
    } else if (ev.type === SimEventType.OBJ_CAPTURING && now - this.dirLastCutAt > 5.0) {
      const objLabel = ev.auxA === 0 ? 'أ (الشمال)' : ev.auxA === 1 ? 'ب (الوسط)' : 'ج (الجنوب)';
      this.tryTriggerDirectorShot({
        kind: 'objective',
        teamCode: ev.team,
        typeIdx: 0,
        squadId: -1,
        priority: 48,
        startedAt: now,
        duration: 2.6,
        minHold: 1.6,
        focusX: ev.x,
        focusY: ev.y,
        focusZ: ev.z,
        sideSign: 1,
        orbitBase: this.dirOrbitAngle,
        label: `تقدّم حاسم للسيطرة على الهدف ${objLabel}`,
        needsSnap: false,
      });
    } else if (ev.type === SimEventType.ANTICIPATION_CLASH && now - this.dirLastCutAt > 6.0) {
      this.tryTriggerDirectorShot({
        kind: 'anticipation',
        teamCode: ev.team,
        typeIdx: ev.unitType,
        squadId: -1,
        priority: 45,
        startedAt: now,
        duration: 2.4,
        minHold: 1.5,
        focusX: ev.x,
        focusY: ev.y,
        focusZ: ev.z,
        sideSign: 1,
        orbitBase: this.dirOrbitAngle + 0.5,
        label: ev.auxA === 2 ? 'مقاتلة تستعد لغارة قصف جوي!' : 'وابل مدفعية في الطريق للهدف!',
        needsSnap: false,
      });
    }
  }

  private tryTriggerDirectorShot(shot: DirectorShot): void {
    const now = this.dirElapsed;
    if (this.dirActiveShot) {
      const heldLongEnough = now - this.dirActiveShot.startedAt >= this.dirActiveShot.minHold;
      // Fresh viewer spawns always preempt passive destruction/anticipation shots cleanly!
      const isFreshSpawn = shot.kind === 'spawn';
      if (!isFreshSpawn && shot.priority <= this.dirActiveShot.priority && !heldLongEnough) {
        return;
      }
      if (isFreshSpawn && this.dirActiveShot.kind === 'spawn' && now - this.dirActiveShot.startedAt < 0.75 && shot.priority < this.dirActiveShot.priority) {
        return;
      }
    } else {
      // Save the active firefight onto the resume stack before cutting away!
      this.dirResumeHotX = this.hotClusterX;
      this.dirResumeHotZ = this.hotClusterZ;
      this.dirResumeAngle = this.dirOrbitAngle;
      this.dirHasResume = true;
    }

    this.dirActiveShot = shot;
    this.dirLastCutAt = now;
  }

  /**
   * Instant crisp Smart Broadcast Director cut when the user or a viewer spawns
   * infantry, RPG, SAM, artillery, APC, tank, heli, or jet.
   * Tracks the exact spawned `squadId` and coordinates, then returns via resume stack!
   */
  public notifyDirectorSpawn(
    team: Team,
    unit: UnitType,
    count: number,
    sender: string,
    exact?: { squadId: number; x: number; y: number; z: number }
  ): void {
    if (this.activePreset !== 'director') return;
    if (this.dirElapsed < this.dirManualPauseUntil) return;

    const spec = UNIT_SPECS[unit];
    const dir = team === 'red' ? -1 : 1;
    const teamCode = team === 'red' ? TEAM_RED : TEAM_BLUE;
    const typeIdx = UNIT_TYPE_INDEX[unit];
    const teamAr = team === 'red' ? 'الأحمر' : 'الأزرق';

    const fx = exact?.x ?? (unit === 'heli' || unit === 'jet' ? dir * 1050 : unit === 'artillery' || unit === 'sam' ? dir * 920 : dir * 560);
    const fy = exact?.y ?? sampleTerrainHeight(fx, exact?.z ?? 0, this.currentMapId);
    const fz = exact?.z ?? 0;

    // Visible arrival shockwave/dust pulse directly on the newly spawned squad
    const isHeavySpawn =
      unit === 'tank' || unit === 'artillery' || unit === 'sam' || unit === 'heli' || unit === 'jet';
    this.vfx.spawnArrivalPulse(fx, fy, fz, isHeavySpawn);

    // Fresh user/viewer spawns get high priority so Infantry & SAM ALWAYS get immediate quick screen time!
    const basePri = DIRECTOR_PRIORITY[unit];
    const spawnPriority = Math.max(66, basePri + 42);
    const duration =
      unit === 'jet' ? 4.2 : unit === 'heli' ? 3.4 : unit === 'sam' || unit === 'artillery' ? 2.8 : unit === 'tank' || unit === 'apc' ? 2.6 : 2.2;
    const minHold = unit === 'jet' ? 1.6 : 1.15;

    this.tryTriggerDirectorShot({
      kind: 'spawn',
      teamCode,
      typeIdx,
      squadId: exact?.squadId ?? -1,
      priority: spawnPriority,
      startedAt: this.dirElapsed,
      duration,
      minHold,
      focusX: fx,
      focusY: fy,
      focusZ: fz,
      sideSign: Math.random() < 0.5 ? 1 : -1,
      orbitBase: Math.random() * Math.PI * 2,
      label: `إنزال عاجل • ${teamAr}: ${count}× ${spec.shortAr} • ${sender}`,
      needsSnap: true,
    });
  }

  public setCameraPreset(preset: NextGenCameraPreset): void {
    this.activePreset = preset;
    this.dirManualPauseUntil = 0;

    if (preset === 'director') {
      this.camGoalPos = null;
      this.camGoalTarget = null;
      this.emitDirectorLabel(this.dirActiveShot?.label ?? 'المخرج الذكي: متابعة أعنف اشتباك');
      return;
    }

    this.dirActiveShot = null;
    this.emitDirectorLabel(null);

    switch (preset) {
      case 'overview':
        this.camGoalPos = new THREE.Vector3(0, 1080, 1520);
        this.camGoalTarget = new THREE.Vector3(0, 0, 0);
        break;
      case 'frontline':
        this.camGoalPos = new THREE.Vector3(0, 185, 360);
        this.camGoalTarget = new THREE.Vector3(this.hotClusterX * 0.6, 8, this.hotClusterZ * 0.6);
        break;
      case 'red_hq':
        this.camGoalPos = new THREE.Vector3(-HQ_X - 240, 220, 320);
        this.camGoalTarget = new THREE.Vector3(-HQ_X + 120, 10, 0);
        break;
      case 'blue_hq':
        this.camGoalPos = new THREE.Vector3(HQ_X + 240, 220, 320);
        this.camGoalTarget = new THREE.Vector3(HQ_X - 120, 10, 0);
        break;
      case 'red_defense_line':
        this.camGoalPos = new THREE.Vector3(-DEFENSE_LINE_1_X - 180, 170, 340);
        this.camGoalTarget = new THREE.Vector3(-DEFENSE_LINE_1_X + 120, 6, 0);
        break;
      case 'blue_defense_line':
        this.camGoalPos = new THREE.Vector3(DEFENSE_LINE_1_X + 180, 170, 340);
        this.camGoalTarget = new THREE.Vector3(DEFENSE_LINE_1_X - 120, 6, 0);
        break;
      case 'north_flank':
        this.camGoalPos = new THREE.Vector3(0, 210, FLANK_NORTH_Z - 340);
        this.camGoalTarget = new THREE.Vector3(0, 8, FLANK_NORTH_Z);
        break;
      case 'south_flank':
        this.camGoalPos = new THREE.Vector3(0, 210, FLANK_SOUTH_Z + 340);
        this.camGoalTarget = new THREE.Vector3(0, 8, FLANK_SOUTH_Z);
        break;
    }
  }

  public panCameraToWorld(wx: number, wz: number): void {
    const offset = this.camera.position.clone().sub(this.controls.target);
    const dist = Math.min(620, Math.max(110, offset.length()));
    offset.normalize().multiplyScalar(dist);
    const gy = sampleTerrainHeight(wx, wz, this.currentMapId);
    this.camGoalTarget = new THREE.Vector3(wx, gy + 8, wz);
    this.camGoalPos = new THREE.Vector3(wx + offset.x, Math.max(gy + 45, gy + offset.y), wz + offset.z);
    if (this.activePreset === 'director') {
      this.dirManualPauseUntil = this.dirElapsed + 8.0;
      this.emitDirectorLabel('تحكم عبر الرادار (يعود المخرج تلقائياً)');
    }
  }

  public handleResize(): void {
    const w = Math.max(1, this.mount.clientWidth);
    const h = Math.max(1, this.mount.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  /**
   * Zero-GC firefight hotspot tracker reading directly from SoA buffers.
   */
  private updateHotspot(sim: MilitarySimulation): void {
    this.heatScore.fill(0);
    this.heatSumX.fill(0);
    this.heatSumZ.fill(0);

    for (let i = 0; i < sim.highWaterMark; i++) {
      if (!sim.alive[i]) continue;
      const px = sim.posX[i];
      const pz = sim.posZ[i];
      const cx = Math.max(0, Math.min(HEAT_COLS - 1, Math.floor(((px + HEAT_W * 0.5) / HEAT_W) * HEAT_COLS)));
      const cz = Math.max(0, Math.min(HEAT_ROWS - 1, Math.floor(((pz + HEAT_D * 0.5) / HEAT_D) * HEAT_ROWS)));
      const idx = cz * HEAT_COLS + cx;

      const uType = sim.unitType[i];
      const typeW = uType === 3 ? 2.0 : uType === 5 || uType === 6 || uType === 7 ? 1.8 : uType === 2 ? 1.4 : 1.0;
      const state = sim.orderState[i];
      const stateW =
        sim.hitFlash[i] > 0.1
          ? 7.0
          : state === OrderState.ENGAGE
          ? 5.5
          : state === OrderState.ATTACK
          ? 2.2
          : 0.5;
      const w = typeW * stateW;
      this.heatScore[idx] += w;
      this.heatSumX[idx] += px * w;
      this.heatSumZ[idx] += pz * w;
    }

    let bestIdx = -1;
    let bestEff = -1;
    for (let c = 0; c < HEAT_CELLS; c++) {
      const s = this.heatScore[c];
      if (s <= 0) continue;
      const eff = c === this.hotClusterCell ? s * 1.25 : s;
      if (eff > bestEff) {
        bestEff = eff;
        bestIdx = c;
      }
    }

    if (bestIdx >= 0) {
      this.hotClusterCell = bestIdx;
      const tx = this.heatSumX[bestIdx] / this.heatScore[bestIdx];
      const tz = this.heatSumZ[bestIdx] / this.heatScore[bestIdx];
      this.hotClusterX += (tx - this.hotClusterX) * 0.25;
      this.hotClusterZ += (tz - this.hotClusterZ) * 0.25;
    }
  }

  private updateDirectorCamera(sim: MilitarySimulation, dt: number): void {
    this.dirElapsed += dt;
    this.hotClusterTimer += dt;
    if (this.hotClusterTimer >= 0.35) {
      this.hotClusterTimer = 0;
      this.updateHotspot(sim);
    }

    if (this.activePreset !== 'director') return;
    if (this.dirElapsed < this.dirManualPauseUntil) return;

    // Aspect compensation so 9:16 TikTok vertical frame keeps squads cleanly framed
    const aspectScale = this.camera.aspect < 1.0 ? 1.32 : 1.0;

    // 1. Active Smart Director Shot (spawn exact-squad cut, air intercept, destruction, HQ, anticipation, objective)
    if (this.dirActiveShot) {
      const shot = this.dirActiveShot;
      if (this.dirElapsed - shot.startedAt >= shot.duration) {
        this.dirActiveShot = null;
        // Pop back to previous active firefight from Resume Stack!
        if (this.dirHasResume) {
          this.hotClusterX = this.hotClusterX * 0.45 + this.dirResumeHotX * 0.55;
          this.hotClusterZ = this.hotClusterZ * 0.45 + this.dirResumeHotZ * 0.55;
          this.dirOrbitAngle = this.dirResumeAngle;
          this.dirHasResume = false;
        }
      } else {
        let tx = shot.focusX;
        let ty = shot.focusY;
        let tz = shot.focusZ;
        let fwdX = shot.teamCode === TEAM_RED ? 1 : -1;
        let fwdZ = 0;
        let isAir = false;

        // Track exact spawned squad centroid when possible!
        if (shot.kind === 'spawn' && shot.squadId >= 0) {
          let sx = 0;
          let sy = 0;
          let sz = 0;
          let cnt = 0;
          let lastYaw = shot.teamCode === TEAM_RED ? 0 : Math.PI;
          for (let i = sim.highWaterMark - 1; i >= 0; i--) {
            if (!sim.alive[i]) continue;
            if (sim.squadId[i] === shot.squadId) {
              sx += sim.posX[i];
              sy += sim.posY[i];
              sz += sim.posZ[i];
              lastYaw = sim.yaw[i];
              if (sim.isAir[i] === 1) isAir = true;
              cnt++;
              if (cnt >= 12) break;
            }
          }
          if (cnt > 0) {
            tx = sx / cnt;
            ty = sy / cnt;
            tz = sz / cnt;
            fwdX = Math.cos(lastYaw);
            fwdZ = -Math.sin(lastYaw);
            shot.focusX += (tx - shot.focusX) * Math.min(1, dt * 8);
            shot.focusY += (ty - shot.focusY) * Math.min(1, dt * 8);
            shot.focusZ += (tz - shot.focusZ) * Math.min(1, dt * 8);
          }
        }

        const rightX = -fwdZ * shot.sideSign;
        const rightZ = fwdX * shot.sideSign;
        let dist = 120 * aspectScale;
        let height = 56 * aspectScale;

        if (shot.kind === 'spawn') {
          const isJetShot = shot.typeIdx === 7;
          const lookAhead = isJetShot ? 45 : 14;
          dist = (isJetShot ? 148 : isAir ? 128 : shot.typeIdx >= 2 ? 108 : 78) * aspectScale;
          height = (isJetShot ? 52 : isAir ? 52 : shot.typeIdx >= 2 ? 48 : 34) * aspectScale;
          this.dirGoalTarget.set(
            shot.focusX + fwdX * lookAhead,
            shot.focusY + (isAir ? -2 : 7),
            shot.focusZ + fwdZ * lookAhead
          );
          this.dirGoalPos.set(
            shot.focusX - fwdX * dist * 0.68 + rightX * dist * 0.72,
            Math.max(sampleTerrainHeight(shot.focusX, shot.focusZ, this.currentMapId) + 20, shot.focusY + height),
            shot.focusZ - fwdZ * dist * 0.68 + rightZ * dist * 0.72
          );
        } else if (shot.kind === 'intercept') {
          const ang = shot.orbitBase + (this.dirElapsed - shot.startedAt) * 0.55;
          dist = 148 * aspectScale;
          this.dirGoalTarget.set(shot.focusX, shot.focusY, shot.focusZ);
          this.dirGoalPos.set(
            shot.focusX + Math.sin(ang) * dist,
            Math.max(shot.focusY + 26, sampleTerrainHeight(shot.focusX, shot.focusZ, this.currentMapId) + 52),
            shot.focusZ + Math.cos(ang) * dist
          );
        } else if (shot.kind === 'hq' || shot.kind === 'destruction') {
          const ang = shot.orbitBase + (this.dirElapsed - shot.startedAt) * 0.28;
          dist = (shot.kind === 'hq' ? 210 : 165) * aspectScale;
          height = (shot.kind === 'hq' ? 105 : 88) * aspectScale;
          const gy = sampleTerrainHeight(shot.focusX, shot.focusZ, this.currentMapId);
          this.dirGoalTarget.set(shot.focusX, gy + 12, shot.focusZ);
          this.dirGoalPos.set(
            shot.focusX + Math.sin(ang) * dist,
            Math.max(gy + 34, gy + height),
            shot.focusZ + Math.cos(ang) * dist
          );
        } else {
          // Anticipation or Objective capture wide dramatic establishing angle
          const ang = shot.orbitBase + (this.dirElapsed - shot.startedAt) * 0.22;
          dist = 235 * aspectScale;
          height = 132 * aspectScale;
          const gy = sampleTerrainHeight(shot.focusX, shot.focusZ, this.currentMapId);
          this.dirGoalTarget.set(shot.focusX, gy + 8, shot.focusZ);
          this.dirGoalPos.set(
            shot.focusX + Math.sin(ang) * dist,
            Math.max(gy + 38, gy + height),
            shot.focusZ + Math.cos(ang) * dist
          );
        }

        // Prevent camera clipping below nearby hills
        const camGround = sampleTerrainHeight(this.dirGoalPos.x, this.dirGoalPos.z, this.currentMapId);
        if (this.dirGoalPos.y < camGround + 22) {
          this.dirGoalPos.y = camGround + 22;
        }

        this.emitDirectorLabel(shot.label);

        if (shot.needsSnap) {
          // Instant crisp TV broadcast cut directly onto new spawn / air intercept / collapse!
          this.camera.position.copy(this.dirGoalPos);
          this.controls.target.copy(this.dirGoalTarget);
          shot.needsSnap = false;
        } else {
          const k = 1 - Math.exp(-5.4 * dt);
          this.camera.position.lerp(this.dirGoalPos, k);
          this.controls.target.lerp(this.dirGoalTarget, k);
        }
        return;
      }
    }

    // 2. Staging mode (LOBBY / PREP_STAGING): alternate showcase sweep across Red & Blue camps
    if (this.stagingMode) {
      this.stagingTimer += dt;
      if (this.stagingTimer >= 6.0) {
        this.stagingTimer = 0;
        this.stagingSide = this.stagingSide === 'red' ? 'blue' : 'red';
      }
      const sideX = this.stagingSide === 'red' ? -440 : 440;
      const swayZ = Math.sin(this.dirElapsed * 0.22) * 140;
      const gy = sampleTerrainHeight(sideX, 0, this.currentMapId);
      this.dirGoalTarget.set(sideX * 0.85, gy + 12, 0);
      this.dirGoalPos.set(
        sideX + (this.stagingSide === 'red' ? -240 : 240),
        gy + 165 * aspectScale,
        340 * aspectScale + swayZ
      );
      this.emitDirectorLabel(
        this.stagingSide === 'red'
          ? 'تجميع الجيش: استعراض المعسكر الأحمر'
          : 'تجميع الجيش: استعراض المعسكر الأزرق'
      );
      const ks = 1 - Math.exp(-2.4 * dt);
      this.camera.position.lerp(this.dirGoalPos, ks);
      this.controls.target.lerp(this.dirGoalTarget, ks);
      return;
    }

    // 3. Default Smart Broadcast mode: orbit dynamically over the hottest firefight
    //    close enough (~210–290m) that REAL GLB soldiers & tanks fill the frame clearly!
    this.dirOrbitAngle += dt * 0.14;
    const radius = (225 + Math.sin(this.dirOrbitAngle * 0.85) * 45) * aspectScale;
    const height = (128 + Math.sin(this.dirOrbitAngle * 1.15) * 24) * aspectScale;
    const hx = this.hotClusterX;
    const hz = this.hotClusterZ;
    const groundY = sampleTerrainHeight(hx, hz, this.currentMapId);

    this.dirGoalTarget.set(hx, groundY + 10, hz);
    const gx = hx + Math.sin(this.dirOrbitAngle) * radius;
    const gz = hz + Math.cos(this.dirOrbitAngle) * radius * 0.86;
    const camGround = sampleTerrainHeight(gx, gz, this.currentMapId);
    this.dirGoalPos.set(gx, Math.max(camGround + 28, groundY + height), gz);

    this.emitDirectorLabel('المخرج الذكي: تركيز على أعنف اشتباك');
    const k = 1 - Math.exp(-2.6 * dt);
    this.camera.position.lerp(this.dirGoalPos, k);
    this.controls.target.lerp(this.dirGoalTarget, k);
  }

  /**
   * Synchronizes SoA TypedArrays into GPU InstancedMesh pools using real
   * camera frustum culling + 3-tier distance LOD switching + high-poly hero budget.
   */
  public renderFrame(sim: MilitarySimulation, dt: number): void {
    const t0 = performance.now();

    // Update Smart Broadcast Director or manual preset transitions
    if (this.activePreset === 'director') {
      this.updateDirectorCamera(sim, dt);
    } else {
      this.hotClusterTimer += dt;
      if (this.hotClusterTimer >= 0.45) {
        this.hotClusterTimer = 0;
        this.updateHotspot(sim);
      }
    }

    if (this.camGoalPos && this.camGoalTarget) {
      const k = Math.min(1, 1 - Math.exp(-5.5 * dt));
      this.camera.position.lerp(this.camGoalPos, k);
      this.controls.target.lerp(this.camGoalTarget, k);
      if (
        this.camera.position.distanceTo(this.camGoalPos) < 4 &&
        this.controls.target.distanceTo(this.camGoalTarget) < 4
      ) {
        this.camGoalPos = null;
        this.camGoalTarget = null;
      }
    }

    this.controls.update();
    this.camera.updateMatrixWorld();

    // Build camera frustum for genuine per-instance culling
    _projScreenMatrix.multiplyMatrices(
      this.camera.projectionMatrix,
      this.camera.matrixWorldInverse
    );
    _frustum.setFromProjectionMatrix(_projScreenMatrix);

    const camX = this.camera.position.x;
    const camY = this.camera.position.y;
    const camZ = this.camera.position.z;

    this.poolCounts.fill(0);
    this.typeLod0Used.fill(0);
    let totalHighPolyLod0Used = 0;
    const maxTotalHpLod0 = this.isSoftwareGl
      ? MAX_HIGHPOLY_LOD0_TOTAL_SW
      : Math.max(20, Math.min(MAX_HIGHPOLY_LOD0_TOTAL_HW, this.adaptiveLod0Budget));
    const maxTypeHpLod0 = this.isSoftwareGl ? MAX_HIGHPOLY_LOD0_PER_TYPE_SW : MAX_HIGHPOLY_LOD0_PER_TYPE_HW;

    let lod0Total = 0;
    let lod1Total = 0;
    let lod2Total = 0;
    let culledTotal = 0;
    let ringCount = 0;

    // Color objective rings by live ownership
    for (let o = 0; o < this.environment.objectiveRings.length && o < sim.objectives.length; o++) {
      const owner = sim.objectives[o].owner;
      const mat = this.environment.objectiveRings[o].material as THREE.MeshBasicMaterial;
      mat.color.setHex(owner === 'red' ? 0xef4444 : owner === 'blue' ? 0x3b82f6 : 0xf59e0b);
    }

    const focusSquadId =
      this.activePreset === 'director' && this.dirActiveShot?.kind === 'spawn'
        ? this.dirActiveShot.squadId
        : -1;

    // Pass 1: frustum-cull all alive entities & collect high-poly LOD0 candidates with zero GC
    let visCount = 0;
    let hpCandCount = 0;
    for (let i = 0; i < sim.highWaterMark; i++) {
      if (!sim.alive[i]) continue;

      const px = sim.posX[i];
      const py = sim.posY[i];
      const pz = sim.posZ[i];

      _sphere.center.set(px, py + 4, pz);
      if (!_frustum.intersectsSphere(_sphere)) {
        culledTotal++;
        continue;
      }

      const dx = px - camX;
      const dy = py - camY;
      const dz = pz - camZ;
      const distSq = dx * dx + dy * dy + dz * dz;

      const uType = sim.unitType[i];
      const visual = this.assets.getVisual(uType);
      const entry = this.assets.getEntry(uType);
      const isHighPolyGlb = visual.isRealGlb && (entry.triangles ?? 0) > 6000;

      const baseLod0Max = uType <= 1 ? LOD0_MAX_DIST_SQ_INF : LOD0_MAX_DIST_SQ_VEH;
      const baseLod = distSq < baseLod0Max ? 0 : distSq < LOD1_MAX_DIST_SQ ? 1 : 2;

      const vIdx = visCount++;
      this.visIndices[vIdx] = i;
      this.visTypes[vIdx] = uType;
      this.visDistSq[vIdx] = distSq;

      if (baseLod === 0 && isHighPolyGlb) {
        // Default high-poly candidates to LOD1; Pass 1.5 promotes closest + focusSquadId to real LOD0!
        this.visLod[vIdx] = 1;
        const cIdx = hpCandCount++;
        this.hpCandVisPos[cIdx] = vIdx;
        this.hpCandType[cIdx] = uType;
        // Prioritize active Smart Director spawn squad so freshly spawned high-slot-ID units are ALWAYS real GLBs!
        this.hpCandEffDistSq[cIdx] =
          focusSquadId >= 0 && sim.squadId[i] === focusSquadId ? -1 : distSq;
      } else {
        this.visLod[vIdx] = baseLod;
      }
    }

    // Pass 1.5: Promote closest & focusSquadId high-poly candidates into real GLB LOD0 budget (zero-GC)
    if (hpCandCount > 0) {
      if (hpCandCount <= maxTotalHpLod0) {
        for (let c = 0; c < hpCandCount; c++) {
          const uType = this.hpCandType[c];
          if (this.typeLod0Used[uType] < maxTypeHpLod0) {
            this.visLod[this.hpCandVisPos[c]] = 0;
            this.typeLod0Used[uType]++;
            totalHighPolyLod0Used++;
          }
        }
      } else {
        // Fast partial-sort shell pass / insertion-ranked selection of closest candidates
        // First promote ALL focusSquadId candidates (guaranteed hero GLBs)
        for (let c = 0; c < hpCandCount && totalHighPolyLod0Used < maxTotalHpLod0; c++) {
          if (this.hpCandEffDistSq[c] < 0) {
            const uType = this.hpCandType[c];
            if (this.typeLod0Used[uType] < maxTypeHpLod0) {
              this.visLod[this.hpCandVisPos[c]] = 0;
              this.typeLod0Used[uType]++;
              totalHighPolyLod0Used++;
            }
            this.hpCandEffDistSq[c] = 1e30;
          }
        }
        // Then iteratively select closest remaining candidates using fixed bucket thresholds
        // (O(N * 5) zero-allocation pass — crisp near-camera priority with no array allocations!)
        const distBands = [
          120 * 120,
          240 * 240,
          380 * 380,
          560 * 560,
          LOD0_MAX_DIST_SQ_VEH + 1,
        ];
        for (let b = 0; b < distBands.length && totalHighPolyLod0Used < maxTotalHpLod0; b++) {
          const minD = b === 0 ? 0 : distBands[b - 1];
          const maxD = distBands[b];
          for (let c = 0; c < hpCandCount && totalHighPolyLod0Used < maxTotalHpLod0; c++) {
            const d = this.hpCandEffDistSq[c];
            if (d >= minD && d < maxD) {
              const uType = this.hpCandType[c];
              if (this.typeLod0Used[uType] < maxTypeHpLod0) {
                this.visLod[this.hpCandVisPos[c]] = 0;
                this.typeLod0Used[uType]++;
                totalHighPolyLod0Used++;
              }
            }
          }
        }
      }
    }

    // Pass 2: Upload matrices, colors, and team identity rings
    for (let v = 0; v < visCount; v++) {
      const i = this.visIndices[v];
      const uType = this.visTypes[v];
      const lod = this.visLod[v];
      const visual = this.assets.getVisual(uType);

      const px = sim.posX[i];
      const py = sim.posY[i];
      const pz = sim.posZ[i];

      const poolKey = uType * 3 + lod;
      const inst = this.lodPools[uType][lod];
      const slot = this.poolCounts[poolKey];
      if (slot >= inst.instanceMatrix.count) continue;

      const bobY =
        sim.isAir[i] === 0 && lod === 0
          ? Math.abs(Math.sin(sim.animPhase[i])) * 0.55
          : 0;
      _pos.set(px, py + bobY, pz);
      const yawOff = lod === 0 && visual.isRealGlb ? this.assets.getYawOffsetRad(uType) : 0;
      _quat.setFromAxisAngle(_up, sim.yaw[i] + yawOff);
      const sc = sim.hitFlash[i] > 0.35 ? 1.12 : 1.0;
      _scale.set(sc, sc, sc);
      _mat4.compose(_pos, _quat, _scale);
      inst.setMatrixAt(slot, _mat4);

      const isRed = sim.team[i] === TEAM_RED;
      const retreating = sim.orderState[i] === OrderState.RETREAT;

      if (lod === 0 && visual.isRealGlb) {
        // Keep real downloaded GLB PBR textures bright and unmodified!
        // Team color is clearly conveyed by the instanced ground/halo ring beneath each unit.
        if (sim.hitFlash[i] > 0.45) {
          inst.setColorAt(slot, _colHit);
        } else if (retreating) {
          inst.setColorAt(slot, isRed ? _colRedGlbRetreat : _colBlueGlbRetreat);
        } else {
          inst.setColorAt(slot, _colWhite);
        }
      } else {
        // Flat tactical vector LOD1/LOD2 markers use bright faction colors
        if (sim.hitFlash[i] > 0.5) {
          inst.setColorAt(slot, _colHit);
        } else if (retreating) {
          inst.setColorAt(slot, isRed ? _colRedRetreat : _colBlueRetreat);
        } else {
          inst.setColorAt(slot, isRed ? _colRed : _colBlue);
        }
      }

      // Draw crisp GPU-instanced team ring beneath every visible LOD0 unit (and close LOD1 units)
      if ((lod === 0 || (lod === 1 && visual.isRealGlb)) && ringCount < MAX_SIM_ENTITIES) {
        const ringR = this.assets.getTargetDimension(uType) * (uType <= 1 ? 0.65 : 0.62);
        _pos.set(px, py + (sim.isAir[i] === 1 ? -1.5 : 0.75), pz);
        _quat.identity();
        _scale.set(ringR, 1, ringR);
        _mat4.compose(_pos, _quat, _scale);
        this.ringInst.setMatrixAt(ringCount, _mat4);
        this.ringInst.setColorAt(ringCount, retreating ? (isRed ? _colRedRetreat : _colBlueRetreat) : (isRed ? _colRed : _colBlue));
        ringCount++;
      }

      this.poolCounts[poolKey] = slot + 1;
      if (lod === 0) lod0Total++;
      else if (lod === 1) lod1Total++;
      else lod2Total++;
    }

    // Flush active instanced pools to GPU
    for (let u = 0; u < UNIT_TYPE_COUNT; u++) {
      for (let lod = 0; lod < 3; lod++) {
        const inst = this.lodPools[u][lod];
        const count = this.poolCounts[u * 3 + lod];
        inst.count = count;
        if (count > 0) {
          inst.instanceMatrix.needsUpdate = true;
          if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
        }
      }
    }

    this.ringInst.count = ringCount;
    if (ringCount > 0) {
      this.ringInst.instanceMatrix.needsUpdate = true;
      if (this.ringInst.instanceColor) this.ringInst.instanceColor.needsUpdate = true;
    }

    // Update single-draw-call ballistic projectile/tracer pool
    let pCount = 0;
    for (let p = 0; p < MAX_PROJECTILES; p++) {
      if (!sim.projAlive[p]) continue;
      const px = sim.projX[p];
      const py = sim.projY[p];
      const pz = sim.projZ[p];
      _sphere.center.set(px, py, pz);
      if (!_frustum.intersectsSphere(_sphere)) continue;

      const yaw = Math.atan2(-sim.projVz[p], sim.projVx[p]);
      _pos.set(px, py, pz);
      _quat.setFromAxisAngle(_up, yaw);
      const kind = sim.projKind[p];
      const lenScale = kind === 2 || kind === 3 ? 2.6 : kind === 1 ? 2.0 : 1.15;
      _scale.set(lenScale, 1.15, 1.15);
      _mat4.compose(_pos, _quat, _scale);
      this.projInst.setMatrixAt(pCount, _mat4);
      this.projInst.setColorAt(pCount, sim.projTeam[p] === TEAM_RED ? _colProjRed : _colProjBlue);
      pCount++;
    }
    this.projInst.count = pCount;
    if (pCount > 0) {
      this.projInst.instanceMatrix.needsUpdate = true;
      if (this.projInst.instanceColor) this.projInst.instanceColor.needsUpdate = true;
    }

    // Mirror building damage/collapse states onto instanced structures
    if (sim.buildingsDirty) {
      this.environment.syncBuildingDamage(sim.buildings);
      sim.buildingsDirty = false;
    }

    // Step real GPU-instanced destruction VFX (camera-facing billboard fire, smoke, flashes, sparks, debris)
    this.vfx.update(sim, dt, this.camera.quaternion);

    // Refresh static/vehicle shadow map every 8th frame instead of every frame (8x cheaper!)
    if (!this.isSoftwareGl && this.shadowFrameCounter++ % 8 === 0) {
      this.renderer.shadowMap.needsUpdate = true;
    }

    // Apply zero-drift explosion camera shake strictly around render call
    this.vfx.getShakeOffset(dt, _shakeVec);
    const hasShake = _shakeVec.lengthSq() > 0.0001;
    if (hasShake) {
      this.camera.position.add(_shakeVec);
      this.controls.target.add(_shakeVec);
      this.camera.updateMatrixWorld();
    }

    this.renderer.render(this.scene, this.camera);

    if (hasShake) {
      this.camera.position.sub(_shakeVec);
      this.controls.target.sub(_shakeVec);
      this.camera.updateMatrixWorld();
    }

    const cpuMs = performance.now() - t0;
    this.fpsAccum += dt;
    this.fpsFrames++;
    if (this.fpsAccum >= 0.45) {
      const measuredFps = Math.round(this.fpsFrames / this.fpsAccum);
      this.telemetry.fps = measuredFps;
      // Adaptive FPS governor trims hero GLB count smoothly if device struggles (<32 FPS)
      if (!this.isSoftwareGl) {
        if (measuredFps < 28 && this.adaptiveLod0Budget > 20) {
          this.adaptiveLod0Budget = Math.max(20, this.adaptiveLod0Budget - 4);
        } else if (measuredFps > 48 && this.adaptiveLod0Budget < MAX_HIGHPOLY_LOD0_TOTAL_HW) {
          this.adaptiveLod0Budget = Math.min(MAX_HIGHPOLY_LOD0_TOTAL_HW, this.adaptiveLod0Budget + 2);
        }
      }
      this.fpsAccum = 0;
      this.fpsFrames = 0;
    }
    this.telemetry.frameTimeMs = dt * 1000;
    this.telemetry.renderCpuMs = cpuMs;
    this.telemetry.drawCalls = this.renderer.info.render.calls;
    this.telemetry.triangles = this.renderer.info.render.triangles;
    this.telemetry.lod0Count = lod0Total;
    this.telemetry.lod1Count = lod1Total;
    this.telemetry.lod2Count = lod2Total;
    this.telemetry.culledCount = culledTotal;
    this.telemetry.visibleCount = lod0Total + lod1Total + lod2Total;
  }

  public getMaxCapacity(): number {
    return MAX_SIM_ENTITIES;
  }

  public dispose(): void {
    this.resizeObserver.disconnect();
    this.renderer.domElement.removeEventListener('webglcontextlost', this.contextLostHandler);
    this.controls.dispose();
    this.assets.dispose();
    this.environment.dispose();
    this.vfx.dispose();
    this.ringInst.geometry.dispose();
    (this.ringInst.material as THREE.Material).dispose();
    this.projInst.geometry.dispose();
    (this.projInst.material as THREE.Material).dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.mount) {
      this.mount.removeChild(this.renderer.domElement);
    }
  }
}
