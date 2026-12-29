import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { MilitarySimulation } from '../simulation/militarySim';
import { sampleTerrainHeight } from '../simulation/theaterLayout';
import { type SimEventData, SimEventType } from '../simulation/types';

// Lean GPU-instanced memory caps for silky 60fps with ZERO spherical overdraw lag
const MAX_FLASHES = 128;
const MAX_FIREBALLS = 240;
const MAX_SHOCKWAVES = 64;
const MAX_SMOKE = 300;
const MAX_DEBRIS = 220;
const MAX_CRATERS = 120;
const MAX_WRECKS = 44;

const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _camQuat = new THREE.Quaternion();
const _spinQuat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _mat4 = new THREE.Matrix4();
const _col = new THREE.Color();
const _up = new THREE.Vector3(0, 1, 0);
const _zAxis = new THREE.Vector3(0, 0, 1);
const _eul = new THREE.Euler();

/**
 * Generates a realistic multi-lobe volumetric billowing smoke puff CanvasTexture.
 */
function makeSmokePuffTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 128, 128);

  const puffs = [
    { x: 64, y: 64, r: 44, a: 0.58 },
    { x: 46, y: 54, r: 30, a: 0.45 },
    { x: 82, y: 58, r: 32, a: 0.44 },
    { x: 58, y: 78, r: 34, a: 0.42 },
    { x: 76, y: 46, r: 24, a: 0.35 },
  ];
  for (const p of puffs) {
    const g = ctx.createRadialGradient(p.x - 4, p.y - 6, 4, p.x, p.y, p.r);
    g.addColorStop(0, `rgba(255, 255, 255, ${p.a})`);
    g.addColorStop(0.55, `rgba(205, 205, 205, ${p.a * 0.58})`);
    g.addColorStop(1, 'rgba(120, 120, 120, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * Generates a soft incandescent multi-core explosion fireball CanvasTexture.
 */
function makeFireballTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 128, 128);

  const blobs = [
    { x: 64, y: 64, r: 58, c0: 'rgba(255,255,235,0.95)', c1: 'rgba(255,140,25,0.72)' },
    { x: 48, y: 56, r: 34, c0: 'rgba(255,245,190,0.7)', c1: 'rgba(255,90,10,0.45)' },
    { x: 80, y: 68, r: 36, c0: 'rgba(255,230,150,0.65)', c1: 'rgba(220,55,5,0.4)' },
  ];
  for (const b of blobs) {
    const g = ctx.createRadialGradient(b.x, b.y, 4, b.x, b.y, b.r);
    g.addColorStop(0, b.c0);
    g.addColorStop(0.45, b.c1);
    g.addColorStop(1, 'rgba(120,10,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
    ctx.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * Generates a crisp muzzle starburst flash CanvasTexture.
 */
function makeMuzzleFlashTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 60);
  g.addColorStop(0, 'rgba(255, 255, 255, 1)');
  g.addColorStop(0.28, 'rgba(255, 224, 130, 0.92)');
  g.addColorStop(0.65, 'rgba(255, 120, 20, 0.32)');
  g.addColorStop(1, 'rgba(255, 50, 0, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);

  // Subtle radial spike rays
  ctx.strokeStyle = 'rgba(255, 240, 190, 0.72)';
  ctx.lineWidth = 4;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.25;
    ctx.beginPath();
    ctx.moveTo(64, 64);
    ctx.lineTo(64 + Math.cos(a) * 58, 64 + Math.sin(a) * 58);
    ctx.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * Generates a scorched earth impact crater decal with blast soot & rim lighting.
 */
function makeCraterTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 5, 64, 64, 62);
  g.addColorStop(0, 'rgba(8, 7, 6, 0.94)');
  g.addColorStop(0.28, 'rgba(24, 18, 14, 0.85)');
  g.addColorStop(0.46, 'rgba(66, 52, 38, 0.56)');
  g.addColorStop(0.7, 'rgba(28, 22, 18, 0.32)');
  g.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);

  ctx.strokeStyle = 'rgba(10, 8, 6, 0.48)';
  ctx.lineWidth = 2.5;
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2 + (i % 3) * 0.11;
    ctx.beginPath();
    ctx.moveTo(64 + Math.cos(a) * 16, 64 + Math.sin(a) * 16);
    ctx.lineTo(64 + Math.cos(a) * (40 + (i % 4) * 5), 64 + Math.sin(a) * (40 + (i % 4) * 5));
    ctx.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * Generates a crisp expanding blast pressure ring texture.
 */
function makeShockwaveTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 34, 64, 64, 63);
  g.addColorStop(0, 'rgba(255, 220, 175, 0)');
  g.addColorStop(0.5, 'rgba(255, 228, 185, 0.72)');
  g.addColorStop(0.72, 'rgba(255, 190, 120, 0.38)');
  g.addColorStop(1, 'rgba(255, 160, 90, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * Builds a recognizable scorched multi-part armored vehicle hulk (tilted hull +
 * skirts + blown turret + twisted barrel) instead of a flat pancake cylinder.
 */
function makeArmoredWreckGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  const hull = new THREE.BoxGeometry(1.75, 0.38, 1.02);
  hull.translate(0, 0.19, 0);
  parts.push(hull);

  // Left & right armored track/skirt bars
  const skirtL = new THREE.BoxGeometry(1.82, 0.24, 0.22);
  skirtL.translate(0, 0.12, 0.56);
  parts.push(skirtL);

  const skirtR = new THREE.BoxGeometry(1.82, 0.24, 0.22);
  skirtR.translate(0, 0.12, -0.56);
  parts.push(skirtR);

  // Blown, crooked turret sitting off-center
  const turret = new THREE.BoxGeometry(0.86, 0.34, 0.72);
  turret.rotateY(0.42);
  turret.rotateZ(-0.18);
  turret.translate(-0.14, 0.48, 0.08);
  parts.push(turret);

  // Bent main cannon barrel jutting upward
  const barrel = new THREE.CylinderGeometry(0.045, 0.06, 1.25, 6);
  barrel.rotateZ(Math.PI * 0.42);
  barrel.rotateY(0.42);
  barrel.translate(0.56, 0.62, -0.05);
  parts.push(barrel);

  const nonIdx = parts.map((g) => (g.index ? g.toNonIndexed() : g));
  const merged = mergeGeometries(nonIdx, false)!;
  nonIdx.forEach((g) => g.dispose());
  merged.computeVertexNormals();
  return merged;
}

interface WreckSlot {
  active: boolean;
  x: number;
  y: number;
  z: number;
  scale: number;
  smokeTimer: number;
  emberTimer: number;
  life: number;
}

interface DynamicFlashLight {
  light: THREE.PointLight;
  life: number;
  maxLife: number;
  peakIntensity: number;
}

/**
 * High-Performance Cinema-Grade Battlefield Destruction & VFX Engine.
 * Uses textured 2-tri camera-facing billboards (40x faster than 3D spheres!),
 * dynamic explosion point lights, ballistic sparks/debris bouncing on terrain,
 * persistent blast craters, and recognizable burning armored vehicle hulks.
 */
export class DestructionVfxSystem {
  public readonly root = new THREE.Group();

  private readonly flashMesh: THREE.InstancedMesh;
  private readonly fireMesh: THREE.InstancedMesh;
  private readonly shockMesh: THREE.InstancedMesh;
  private readonly smokeMesh: THREE.InstancedMesh;
  private readonly debrisMesh: THREE.InstancedMesh;
  private readonly craterMesh: THREE.InstancedMesh;
  private readonly wreckMesh: THREE.InstancedMesh;
  private readonly flashLights: DynamicFlashLight[] = [];
  private lightCursor = 0;

  private readonly textures: THREE.Texture[] = [];

  // Particle SoA pools
  private readonly flLife = new Float32Array(MAX_FLASHES);
  private readonly flMax = new Float32Array(MAX_FLASHES);
  private readonly flX = new Float32Array(MAX_FLASHES);
  private readonly flY = new Float32Array(MAX_FLASHES);
  private readonly flZ = new Float32Array(MAX_FLASHES);
  private readonly flS = new Float32Array(MAX_FLASHES);
  private readonly flRot = new Float32Array(MAX_FLASHES);
  private flCursor = 0;

  private readonly fbLife = new Float32Array(MAX_FIREBALLS);
  private readonly fbMax = new Float32Array(MAX_FIREBALLS);
  private readonly fbX = new Float32Array(MAX_FIREBALLS);
  private readonly fbY = new Float32Array(MAX_FIREBALLS);
  private readonly fbZ = new Float32Array(MAX_FIREBALLS);
  private readonly fbVx = new Float32Array(MAX_FIREBALLS);
  private readonly fbVy = new Float32Array(MAX_FIREBALLS);
  private readonly fbVz = new Float32Array(MAX_FIREBALLS);
  private readonly fbS0 = new Float32Array(MAX_FIREBALLS);
  private readonly fbS1 = new Float32Array(MAX_FIREBALLS);
  private readonly fbRot = new Float32Array(MAX_FIREBALLS);
  private readonly fbKind = new Uint8Array(MAX_FIREBALLS); // 0 fire, 1 spark/ember, 2 water spray
  private fbCursor = 0;

  private readonly swLife = new Float32Array(MAX_SHOCKWAVES);
  private readonly swMax = new Float32Array(MAX_SHOCKWAVES);
  private readonly swX = new Float32Array(MAX_SHOCKWAVES);
  private readonly swY = new Float32Array(MAX_SHOCKWAVES);
  private readonly swZ = new Float32Array(MAX_SHOCKWAVES);
  private readonly swS1 = new Float32Array(MAX_SHOCKWAVES);
  private readonly swTone = new Uint8Array(MAX_SHOCKWAVES); // 0 blast gold, 1 dust tan, 2 water cyan
  private swCursor = 0;

  private readonly smLife = new Float32Array(MAX_SMOKE);
  private readonly smMax = new Float32Array(MAX_SMOKE);
  private readonly smX = new Float32Array(MAX_SMOKE);
  private readonly smY = new Float32Array(MAX_SMOKE);
  private readonly smZ = new Float32Array(MAX_SMOKE);
  private readonly smVx = new Float32Array(MAX_SMOKE);
  private readonly smVy = new Float32Array(MAX_SMOKE);
  private readonly smVz = new Float32Array(MAX_SMOKE);
  private readonly smS0 = new Float32Array(MAX_SMOKE);
  private readonly smS1 = new Float32Array(MAX_SMOKE);
  private readonly smRot = new Float32Array(MAX_SMOKE);
  private readonly smSpin = new Float32Array(MAX_SMOKE);
  private readonly smTone = new Float32Array(MAX_SMOKE);
  private smCursor = 0;

  private readonly dbLife = new Float32Array(MAX_DEBRIS);
  private readonly dbMax = new Float32Array(MAX_DEBRIS);
  private readonly dbX = new Float32Array(MAX_DEBRIS);
  private readonly dbY = new Float32Array(MAX_DEBRIS);
  private readonly dbZ = new Float32Array(MAX_DEBRIS);
  private readonly dbVx = new Float32Array(MAX_DEBRIS);
  private readonly dbVy = new Float32Array(MAX_DEBRIS);
  private readonly dbVz = new Float32Array(MAX_DEBRIS);
  private readonly dbRot = new Float32Array(MAX_DEBRIS);
  private readonly dbS = new Float32Array(MAX_DEBRIS);
  private readonly dbBounced = new Uint8Array(MAX_DEBRIS);
  private dbCursor = 0;

  private craterCount = 0;
  private craterCursor = 0;
  private readonly wrecks: WreckSlot[] = [];
  private wreckCursor = 0;

  private shakeIntensity = 0;
  private shakePhase = 0;
  private trailTimer = 0;
  private buildingSmokeTimer = 0;

  constructor(private readonly isSoftwareGl: boolean) {
    const flashTex = makeMuzzleFlashTexture();
    const fireTex = makeFireballTexture();
    const smokeTex = makeSmokePuffTexture();
    const shockTex = makeShockwaveTexture();
    const craterTex = makeCraterTexture();
    this.textures.push(flashTex, fireTex, smokeTex, shockTex, craterTex);

    const quadGeo = new THREE.PlaneGeometry(1, 1);

    // 1. Muzzle flashes (textured starburst billboard quads — 2 tris!)
    const flashMat = new THREE.MeshBasicMaterial({
      map: flashTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.flashMesh = new THREE.InstancedMesh(quadGeo, flashMat, MAX_FLASHES);
    this.setupPool(this.flashMesh, MAX_FLASHES, false);

    // 2. Fireballs & hot sparks (soft volumetric additive textured quads — 2 tris!)
    const fireMat = new THREE.MeshBasicMaterial({
      map: fireTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.fireMesh = new THREE.InstancedMesh(quadGeo, fireMat, MAX_FIREBALLS);
    this.setupPool(this.fireMesh, MAX_FIREBALLS, true);

    // 3. Textured ground shockwave & dust skirt rings
    const shockGeo = new THREE.PlaneGeometry(2, 2);
    shockGeo.rotateX(-Math.PI / 2);
    const shockMat = new THREE.MeshBasicMaterial({
      map: shockTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.shockMesh = new THREE.InstancedMesh(shockGeo, shockMat, MAX_SHOCKWAVES);
    this.setupPool(this.shockMesh, MAX_SHOCKWAVES, true);

    // 4. Multi-lobe billowing smoke plumes & contrails (textured quads — 2 tris!)
    const smokeMat = new THREE.MeshBasicMaterial({
      map: smokeTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.smokeMesh = new THREE.InstancedMesh(quadGeo, smokeMat, MAX_SMOKE);
    this.setupPool(this.smokeMesh, MAX_SMOKE, true);

    // 5. Armor shard / shrapnel flying debris
    const debrisGeo = new THREE.BoxGeometry(1.15, 0.28, 0.75);
    const debrisMat = new THREE.MeshStandardMaterial({
      color: 0x3a342e,
      roughness: 0.78,
      metalness: 0.55,
    });
    this.debrisMesh = new THREE.InstancedMesh(debrisGeo, debrisMat, MAX_DEBRIS);
    this.setupPool(this.debrisMesh, MAX_DEBRIS, true);

    // 6. Persistent scorch craters
    const craterGeo = new THREE.PlaneGeometry(1, 1);
    craterGeo.rotateX(-Math.PI / 2);
    const craterMat = new THREE.MeshBasicMaterial({
      map: craterTex,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    this.craterMesh = new THREE.InstancedMesh(craterGeo, craterMat, MAX_CRATERS);
    this.setupPool(this.craterMesh, MAX_CRATERS, false);

    // 7. Recognizable multi-part blackened armored vehicle hulks
    const wreckGeo = makeArmoredWreckGeometry();
    const wreckMat = new THREE.MeshStandardMaterial({
      color: 0x1d1b1a,
      roughness: 0.92,
      metalness: 0.45,
    });
    this.wreckMesh = new THREE.InstancedMesh(wreckGeo, wreckMat, MAX_WRECKS);
    this.setupPool(this.wreckMesh, MAX_WRECKS, false);

    // 8. Dynamic explosion flash point-light pool (2 reusable lights — huge realism boost, near-zero cost!)
    if (!isSoftwareGl) {
      for (let i = 0; i < 2; i++) {
        const light = new THREE.PointLight(0xff8c2b, 0, 260, 1.5);
        this.root.add(light);
        this.flashLights.push({ light, life: 0, maxLife: 0.4, peakIntensity: 1 });
      }
    }

    for (let i = 0; i < MAX_WRECKS; i++) {
      this.wrecks.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        scale: 1,
        smokeTimer: 0,
        emberTimer: 0,
        life: 0,
      });
    }
  }

  private setupPool(mesh: THREE.InstancedMesh, cap: number, withColor: boolean): void {
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (withColor) {
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
      mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }
    mesh.count = 0;
    mesh.frustumCulled = false;
    this.root.add(mesh);
  }

  public clearPersistent(): void {
    this.flLife.fill(0);
    this.fbLife.fill(0);
    this.swLife.fill(0);
    this.smLife.fill(0);
    this.dbLife.fill(0);
    this.craterCount = 0;
    this.craterCursor = 0;
    this.craterMesh.count = 0;
    for (let i = 0; i < MAX_WRECKS; i++) this.wrecks[i].active = false;
    this.wreckCursor = 0;
    this.wreckMesh.count = 0;
    for (const fl of this.flashLights) {
      fl.life = 0;
      fl.light.intensity = 0;
    }
    this.shakeIntensity = 0;
  }

  private triggerFlashLight(x: number, y: number, z: number, intensity: number, dur = 0.36): void {
    if (this.flashLights.length === 0) return;
    const slot = this.flashLights[this.lightCursor];
    this.lightCursor = (this.lightCursor + 1) % this.flashLights.length;
    slot.light.position.set(x, y + 10, z);
    slot.life = dur;
    slot.maxLife = dur;
    slot.peakIntensity = intensity;
    slot.light.intensity = intensity;
  }

  private spawnFlash(x: number, y: number, z: number, scale: number, dur = 0.08): void {
    const i = this.flCursor;
    this.flCursor = (i + 1) % MAX_FLASHES;
    this.flLife[i] = dur;
    this.flMax[i] = dur;
    this.flX[i] = x;
    this.flY[i] = y;
    this.flZ[i] = z;
    this.flS[i] = scale;
    this.flRot[i] = Math.random() * Math.PI * 2;
  }

  private spawnFireball(
    x: number,
    y: number,
    z: number,
    s0: number,
    s1: number,
    dur: number,
    vx: number,
    vy: number,
    vz: number,
    kind = 0
  ): void {
    const i = this.fbCursor;
    this.fbCursor = (i + 1) % MAX_FIREBALLS;
    this.fbLife[i] = dur;
    this.fbMax[i] = dur;
    this.fbX[i] = x;
    this.fbY[i] = y;
    this.fbZ[i] = z;
    this.fbVx[i] = vx;
    this.fbVy[i] = vy;
    this.fbVz[i] = vz;
    this.fbS0[i] = s0;
    this.fbS1[i] = s1;
    this.fbRot[i] = Math.random() * Math.PI * 2;
    this.fbKind[i] = kind;
  }

  private spawnSparks(x: number, y: number, z: number, count: number, power: number): void {
    const n = this.isSoftwareGl ? Math.max(2, Math.floor(count * 0.4)) : count;
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2;
      const spd = (0.45 + Math.random() * 0.85) * power * 52;
      this.spawnFireball(
        x,
        y + 1.5,
        z,
        2.6 * power,
        0.9 * power,
        0.35 + Math.random() * 0.45,
        Math.cos(a) * spd,
        (0.55 + Math.random() * 0.95) * power * 54,
        Math.sin(a) * spd,
        1
      );
    }
  }

  private spawnShockwave(x: number, y: number, z: number, maxR: number, dur = 0.48, tone = 0): void {
    const i = this.swCursor;
    this.swCursor = (i + 1) % MAX_SHOCKWAVES;
    this.swLife[i] = dur;
    this.swMax[i] = dur;
    this.swX[i] = x;
    this.swY[i] = y;
    this.swZ[i] = z;
    this.swS1[i] = maxR;
    this.swTone[i] = tone;
  }

  private spawnSmoke(
    x: number,
    y: number,
    z: number,
    s0: number,
    s1: number,
    dur: number,
    vx: number,
    vy: number,
    vz: number,
    tone = 0
  ): void {
    const i = this.smCursor;
    this.smCursor = (i + 1) % MAX_SMOKE;
    this.smLife[i] = dur;
    this.smMax[i] = dur;
    this.smX[i] = x;
    this.smY[i] = y;
    this.smZ[i] = z;
    this.smVx[i] = vx;
    this.smVy[i] = vy;
    this.smVz[i] = vz;
    this.smS0[i] = s0;
    this.smS1[i] = s1;
    this.smRot[i] = Math.random() * Math.PI * 2;
    this.smSpin[i] = (Math.random() - 0.5) * 0.85;
    this.smTone[i] = tone;
  }

  private spawnDebris(x: number, y: number, z: number, count: number, power: number): void {
    const n = this.isSoftwareGl ? Math.max(2, Math.floor(count * 0.45)) : count;
    for (let k = 0; k < n; k++) {
      const i = this.dbCursor;
      this.dbCursor = (i + 1) % MAX_DEBRIS;
      const a = Math.random() * Math.PI * 2;
      const spd = (0.35 + Math.random() * 0.9) * power * 42;
      const dur = 0.85 + Math.random() * 1.1;
      this.dbLife[i] = dur;
      this.dbMax[i] = dur;
      this.dbX[i] = x;
      this.dbY[i] = y + 2.2;
      this.dbZ[i] = z;
      this.dbVx[i] = Math.cos(a) * spd;
      this.dbVy[i] = (0.65 + Math.random() * 0.95) * power * 44;
      this.dbVz[i] = Math.sin(a) * spd;
      this.dbRot[i] = Math.random() * Math.PI * 2;
      this.dbS[i] = (1.35 + Math.random() * 1.85) * power;
      this.dbBounced[i] = 0;
    }
  }

  private addCrater(x: number, z: number, size: number, mapId: MilitarySimulation['mapId']): void {
    const idx = this.craterCursor;
    this.craterCursor = (idx + 1) % MAX_CRATERS;
    if (this.craterCount < MAX_CRATERS) this.craterCount++;

    const gy = sampleTerrainHeight(x, z, mapId);
    _pos.set(x, gy + 0.65, z);
    _quat.setFromAxisAngle(_up, Math.random() * Math.PI * 2);
    _scale.set(size, 1, size * (0.85 + Math.random() * 0.3));
    _mat4.compose(_pos, _quat, _scale);
    this.craterMesh.setMatrixAt(idx, _mat4);
    this.craterMesh.count = this.craterCount;
    this.craterMesh.instanceMatrix.needsUpdate = true;
  }

  private addWreck(x: number, z: number, scale: number, yaw: number, mapId: MilitarySimulation['mapId']): void {
    const idx = this.wreckCursor;
    this.wreckCursor = (idx + 1) % MAX_WRECKS;
    const gy = sampleTerrainHeight(x, z, mapId);
    const slot = this.wrecks[idx];
    slot.active = true;
    slot.x = x;
    slot.y = gy;
    slot.z = z;
    slot.scale = scale;
    slot.smokeTimer = 0.08;
    slot.emberTimer = 0.14;
    slot.life = 55;

    _pos.set(x, gy - 0.12, z);
    _eul.set((Math.random() - 0.5) * 0.2, yaw + (Math.random() - 0.5) * 0.45, (Math.random() - 0.5) * 0.24);
    _quat.setFromEuler(_eul);
    _scale.setScalar(scale);
    _mat4.compose(_pos, _quat, _scale);
    this.wreckMesh.setMatrixAt(idx, _mat4);
    let activeCount = 0;
    for (let k = 0; k < MAX_WRECKS; k++) if (this.wrecks[k].active) activeCount++;
    this.wreckMesh.count = Math.max(this.wreckMesh.count, Math.min(MAX_WRECKS, activeCount));
    this.wreckMesh.instanceMatrix.needsUpdate = true;
  }

  private addShake(strength: number, x: number, y: number, z: number, camPos: THREE.Vector3): void {
    const d = Math.hypot(camPos.x - x, camPos.y - y, camPos.z - z);
    const atten = Math.max(0, 1 - d / 980);
    this.shakeIntensity = Math.min(8.5, Math.max(this.shakeIntensity, strength * atten * atten * 7.2));
  }

  public spawnArrivalPulse(x: number, y: number, z: number, heavy = false): void {
    const r = heavy ? 46 : 26;
    this.spawnShockwave(x, y + 1.0, z, r, 0.58, 1);
    this.spawnFlash(x, y + 5.0, z, heavy ? 16 : 9, 0.22);
    for (let k = 0; k < (heavy ? 3 : 2); k++) {
      const a = (k / (heavy ? 3 : 2)) * Math.PI * 2;
      this.spawnSmoke(
        x + Math.cos(a) * 6,
        y + 2.5,
        z + Math.sin(a) * 6,
        heavy ? 7 : 4,
        heavy ? 24 : 15,
        1.15,
        Math.cos(a) * 10,
        9,
        Math.sin(a) * 10,
        0.82
      );
    }
  }

  public handleEvent(ev: Readonly<SimEventData>, mapId: MilitarySimulation['mapId'], camPos: THREE.Vector3): void {
    switch (ev.type) {
      case SimEventType.MUZZLE_FIRE: {
        const kind = ev.value;
        const size = kind === 1 ? 8.5 : kind === 2 || kind === 3 ? 11.5 : kind === 4 ? 7.5 : 4.6;
        this.spawnFlash(ev.x + ev.auxA * 6, ev.y + 1.0, ev.z + ev.auxB * 6, size, kind === 0 ? 0.065 : 0.13);
        if (kind === 2 || kind === 3) {
          this.spawnSmoke(ev.x, ev.y + 1.5, ev.z, 4.5, 16.0, 1.35, -ev.auxA * 8, 9, -ev.auxB * 8, 0.78);
        }
        break;
      }

      case SimEventType.HIT_SPARK: {
        this.spawnSparks(ev.x, ev.y + 1, ev.z, 3, 0.45);
        break;
      }

      case SimEventType.WATER_SPLASH: {
        const s = Math.max(0.8, ev.value);
        this.spawnFireball(ev.x, ev.y + 2.0, ev.z, 5 * s, 26 * s, 0.48, 0, 26, 0, 2);
        this.spawnShockwave(ev.x, ev.y + 0.9, ev.z, 34 * s, 0.54, 2);
        this.spawnSmoke(ev.x, ev.y + 4, ev.z, 6 * s, 28 * s, 1.65, 0, 18, 0, 0.95);
        break;
      }

      case SimEventType.EXPLOSION_SM: {
        const s = Math.max(0.7, ev.value);
        this.spawnFlash(ev.x, ev.y + 3.0, ev.z, 14 * s, 0.11);
        this.spawnFireball(ev.x, ev.y + 2.0, ev.z, 5.5 * s, 19 * s, 0.36, 0, 12, 0, 0);
        this.spawnSparks(ev.x, ev.y, ev.z, 4, 0.72 * s);
        this.spawnSmoke(
          ev.x,
          ev.y + 3.5,
          ev.z,
          6.5 * s,
          24 * s,
          1.95,
          (Math.random() - 0.5) * 6,
          13,
          (Math.random() - 0.5) * 6,
          0.16
        );
        this.spawnDebris(ev.x, ev.y, ev.z, 3, 0.65 * s);
        if (s >= 0.78) this.addCrater(ev.x, ev.z, 14 * s, mapId);
        this.addShake(0.35 * s, ev.x, ev.y, ev.z, camPos);
        break;
      }

      case SimEventType.EXPLOSION_MD: {
        const s = Math.max(0.9, ev.value);
        const isAir = ev.auxA > 0.5;
        this.spawnFlash(ev.x, ev.y + 5.0, ev.z, 26 * s, 0.15);
        this.triggerFlashLight(ev.x, ev.y, ev.z, 32 * s, 0.34);
        this.spawnFireball(ev.x, ev.y + 3.0, ev.z, 9 * s, 32 * s, 0.56, 0, 16, 0, 0);
        this.spawnFireball(ev.x + 4, ev.y + 6.0, ev.z - 3, 6 * s, 24 * s, 0.44, 3, 24, -2, 0);
        this.spawnSparks(ev.x, ev.y, ev.z, 8, 1.05 * s);
        if (!isAir) {
          const gy = sampleTerrainHeight(ev.x, ev.z, mapId);
          this.spawnShockwave(ev.x, gy + 1.1, ev.z, 38 * s, 0.45, 0);
          this.spawnShockwave(ev.x, gy + 0.9, ev.z, 48 * s, 0.68, 1);
          this.addCrater(ev.x, ev.z, 24 * s, mapId);
        }
        for (let k = 0; k < 2; k++) {
          this.spawnSmoke(
            ev.x + (Math.random() - 0.5) * 10,
            ev.y + 4 + k * 5,
            ev.z + (Math.random() - 0.5) * 10,
            10 * s,
            38 * s,
            2.9 + k * 0.6,
            (Math.random() - 0.5) * 8,
            18 + k * 3,
            (Math.random() - 0.5) * 8,
            0.09
          );
        }
        this.spawnDebris(ev.x, ev.y, ev.z, 6, 0.95 * s);
        this.addShake(0.75 * s, ev.x, ev.y, ev.z, camPos);
        break;
      }

      case SimEventType.EXPLOSION_LG: {
        const s = Math.max(1.1, ev.value);
        const isAir = ev.auxA > 0.5;
        this.spawnFlash(ev.x, ev.y + 7.0, ev.z, 42 * s, 0.2);
        this.triggerFlashLight(ev.x, ev.y, ev.z, 65 * s, 0.52);
        this.spawnFireball(ev.x, ev.y + 5.0, ev.z, 13 * s, 48 * s, 0.78, 0, 22, 0, 0);
        this.spawnFireball(ev.x - 6, ev.y + 10.0, ev.z + 5, 9 * s, 36 * s, 0.62, -4, 30, 3, 0);
        this.spawnFireball(ev.x + 6, ev.y + 4.0, ev.z - 5, 8 * s, 30 * s, 0.52, 5, 16, -4, 0);
        this.spawnSparks(ev.x, ev.y, ev.z, 14, 1.38 * s);
        if (!isAir) {
          const gy = sampleTerrainHeight(ev.x, ev.z, mapId);
          this.spawnShockwave(ev.x, gy + 1.3, ev.z, 64 * s, 0.56, 0);
          this.spawnShockwave(ev.x, gy + 1.0, ev.z, 84 * s, 0.85, 1);
          this.addCrater(ev.x, ev.z, 36 * s, mapId);
        }
        for (let k = 0; k < 4; k++) {
          this.spawnSmoke(
            ev.x + (Math.random() - 0.5) * 18,
            ev.y + 5 + k * 7,
            ev.z + (Math.random() - 0.5) * 18,
            13 * s,
            52 * s,
            4.2 + k * 0.65,
            (Math.random() - 0.5) * 9,
            20 + k * 4,
            (Math.random() - 0.5) * 9,
            k === 0 ? 0.04 : 0.14
          );
        }
        this.spawnDebris(ev.x, ev.y, ev.z, 12, 1.35 * s);
        this.addShake(1.25 * s, ev.x, ev.y, ev.z, camPos);
        break;
      }

      case SimEventType.UNIT_DESTROYED: {
        const uType = ev.unitType;
        if (uType >= 2) {
          const wreckScale = uType === 7 ? 12.5 : uType === 6 ? 10.5 : uType === 3 ? 9.5 : 7.8;
          this.addWreck(ev.x, ev.z, wreckScale, ev.auxA, mapId);
          this.spawnSparks(ev.x, ev.y + 2, ev.z, 10, 1.1);
        } else {
          // Visible infantry / RPG casualty puff + spark + small terrain scuff
          this.spawnFlash(ev.x, ev.y + 2.2, ev.z, 7.5, 0.14);
          this.spawnSparks(ev.x, ev.y + 2.0, ev.z, 4, 0.65);
          this.spawnSmoke(
            ev.x,
            ev.y + 1.4,
            ev.z,
            3.2,
            11.5,
            1.65,
            (Math.random() - 0.5) * 4,
            7.5,
            (Math.random() - 0.5) * 4,
            0.12
          );
          this.addCrater(ev.x, ev.z, 5.2, mapId);
        }
        break;
      }

      case SimEventType.AIR_INTERCEPT: {
        this.spawnFlash(ev.x, ev.y, ev.z, 46, 0.22);
        this.triggerFlashLight(ev.x, ev.y, ev.z, 55, 0.45);
        this.spawnFireball(ev.x, ev.y, ev.z, 14, 52, 0.85, 0, 5, 0, 0);
        this.spawnSparks(ev.x, ev.y, ev.z, 14, 1.5);
        this.spawnSmoke(ev.x, ev.y, ev.z, 14, 56, 4.4, (Math.random() - 0.5) * 12, 8, (Math.random() - 0.5) * 12, 0.06);
        this.spawnDebris(ev.x, ev.y, ev.z, 14, 1.45);
        break;
      }

      case SimEventType.BUILDING_COLLAPSED: {
        const s = ev.auxB > 0 ? 2.2 : 1.6;
        const gy = sampleTerrainHeight(ev.x, ev.z, mapId);
        this.spawnFlash(ev.x, ev.y + 12, ev.z, 58, 0.25);
        this.triggerFlashLight(ev.x, ev.y + 10, ev.z, 85, 0.65);
        this.spawnShockwave(ev.x, gy + 1.5, ev.z, 96 * (s / 1.6), 0.78, 0);
        this.spawnShockwave(ev.x, gy + 1.1, ev.z, 128 * (s / 1.6), 1.05, 1);
        this.addCrater(ev.x, ev.z, 58, mapId);
        this.spawnDebris(ev.x, ev.y + 8, ev.z, 20, 1.75);
        this.spawnSparks(ev.x, ev.y + 6, ev.z, 16, 1.6);
        this.addShake(1.75, ev.x, ev.y, ev.z, camPos);
        break;
      }

      case SimEventType.HQ_HIT: {
        this.spawnFireball(ev.x + (Math.random() - 0.5) * 20, ev.y + 6, ev.z + (Math.random() - 0.5) * 20, 8, 28, 0.48, 0, 14, 0, 0);
        this.triggerFlashLight(ev.x, ev.y + 6, ev.z, 40, 0.3);
        this.addShake(0.9, ev.x, ev.y, ev.z, camPos);
        break;
      }

      default:
        break;
    }
  }

  public getShakeOffset(dt: number, out: THREE.Vector3): THREE.Vector3 {
    if (this.shakeIntensity <= 0.01) {
      this.shakeIntensity = 0;
      return out.set(0, 0, 0);
    }
    this.shakePhase += dt * 46;
    const mag = this.shakeIntensity;
    out.set(
      Math.sin(this.shakePhase * 1.13) * mag,
      Math.cos(this.shakePhase * 1.47) * mag * 0.65,
      Math.sin(this.shakePhase * 0.89 + 1.2) * mag
    );
    this.shakeIntensity *= Math.exp(-5.6 * dt);
    return out;
  }

  public update(sim: MilitarySimulation, dt: number, camQuat?: THREE.Quaternion): void {
    if (camQuat) _camQuat.copy(camQuat);
    else _camQuat.identity();

    // Dynamic explosion lights fadeout
    for (const fl of this.flashLights) {
      if (fl.life <= 0) continue;
      fl.life -= dt;
      if (fl.life <= 0) {
        fl.light.intensity = 0;
      } else {
        const t = fl.life / fl.maxLife;
        fl.light.intensity = fl.peakIntensity * t * t;
      }
    }

    // 1. Live missile/rocket/bomb contrails
    this.trailTimer += dt;
    if (this.trailTimer >= 0.05) {
      this.trailTimer = 0;
      let trails = 0;
      for (let p = 0; p < sim.projAlive.length && trails < 18; p++) {
        if (!sim.projAlive[p]) continue;
        const kind = sim.projKind[p];
        if (kind === 2 || kind === 3 || kind === 4) {
          this.spawnSmoke(
            sim.projX[p],
            sim.projY[p],
            sim.projZ[p],
            kind === 3 ? 3.5 : 2.8,
            kind === 3 ? 11.5 : 9.0,
            kind === 3 ? 0.9 : 0.65,
            0,
            2.2,
            0,
            kind === 3 ? 0.95 : 0.55
          );
          trails++;
        }
      }
    }

    // 2. Continuous smoke & oil fires over damaged/ruined buildings AND burning vehicle wrecks
    this.buildingSmokeTimer += dt;
    if (this.buildingSmokeTimer >= 0.28) {
      this.buildingSmokeTimer = 0;
      for (let b = 0; b < sim.buildings.length; b++) {
        const bd = sim.buildings[b];
        if (bd.damageStage === 0) continue;
        const heightOff = bd.slot === 'hq_command' ? 22 : bd.slot === 'barracks' ? 14 : 10;
        const isRuin = bd.damageStage === 3;
        const isBurning = bd.damageStage >= 2;
        this.spawnSmoke(
          bd.x + (Math.random() - 0.5) * 14,
          bd.y + heightOff,
          bd.z + (Math.random() - 0.5) * 14,
          isRuin ? 12 : 8,
          isRuin ? 44 : 30,
          isRuin ? 4.2 : 2.9,
          3.2,
          15 + (isRuin ? 8 : 0),
          1.5,
          isRuin ? 0.05 : 0.16
        );
        if (isBurning && Math.random() < 0.78) {
          this.spawnFireball(
            bd.x + (Math.random() - 0.5) * 12,
            bd.y + heightOff - 3,
            bd.z + (Math.random() - 0.5) * 12,
            7.5,
            20,
            0.42,
            0,
            15,
            0,
            0
          );
        }
      }
    }

    for (let w = 0; w < MAX_WRECKS; w++) {
      const wr = this.wrecks[w];
      if (!wr.active || wr.life <= 0) continue;
      wr.life -= dt;
      wr.smokeTimer -= dt;
      wr.emberTimer -= dt;
      if (wr.smokeTimer <= 0) {
        wr.smokeTimer = 0.42 + Math.random() * 0.25;
        this.spawnSmoke(wr.x, wr.y + 4.5, wr.z, 5.5, 22, 2.8, 3.0, 12, 1.2, 0.07);
      }
      if (wr.emberTimer <= 0 && wr.life > 18) {
        wr.emberTimer = 0.28 + Math.random() * 0.22;
        this.spawnFireball(
          wr.x + (Math.random() - 0.5) * 3.5,
          wr.y + 3.0,
          wr.z + (Math.random() - 0.5) * 3.5,
          4.2,
          11.0,
          0.32,
          0,
          11,
          0,
          0
        );
      }
    }

    // 3. Muzzle flashes (camera-facing billboard quads)
    let cnt = 0;
    for (let i = 0; i < MAX_FLASHES; i++) {
      if (this.flLife[i] <= 0) continue;
      this.flLife[i] -= dt;
      if (this.flLife[i] <= 0) continue;
      const t = this.flLife[i] / this.flMax[i];
      _pos.set(this.flX[i], this.flY[i], this.flZ[i]);
      _spinQuat.setFromAxisAngle(_zAxis, this.flRot[i]);
      _quat.multiplyQuaternions(_camQuat, _spinQuat);
      _scale.setScalar(this.flS[i] * (0.45 + 0.75 * t));
      _mat4.compose(_pos, _quat, _scale);
      this.flashMesh.setMatrixAt(cnt++, _mat4);
    }
    this.flashMesh.count = cnt;
    if (cnt > 0) this.flashMesh.instanceMatrix.needsUpdate = true;

    // 4. Fireballs, ballistic sparks, & water sprays (camera-facing textured quads)
    cnt = 0;
    for (let i = 0; i < MAX_FIREBALLS; i++) {
      if (this.fbLife[i] <= 0) continue;
      this.fbLife[i] -= dt;
      if (this.fbLife[i] <= 0) continue;
      const p = 1 - this.fbLife[i] / this.fbMax[i];
      const kind = this.fbKind[i];
      if (kind === 1) {
        // Sparks arc under gravity!
        this.fbVy[i] -= 86 * dt;
      } else {
        this.fbVy[i] *= 1 - Math.min(0.9, dt * 1.4);
      }
      this.fbX[i] += this.fbVx[i] * dt;
      this.fbY[i] += this.fbVy[i] * dt;
      this.fbZ[i] += this.fbVz[i] * dt;

      const sz = this.fbS0[i] + (this.fbS1[i] - this.fbS0[i]) * Math.pow(p, 0.55);
      _pos.set(this.fbX[i], this.fbY[i], this.fbZ[i]);
      _spinQuat.setFromAxisAngle(_zAxis, this.fbRot[i] + p * 0.7);
      _quat.multiplyQuaternions(_camQuat, _spinQuat);
      if (kind === 1) {
        _scale.set(sz * 0.65, sz * 1.55, 1);
      } else {
        _scale.setScalar(sz * (1 - p * 0.28));
      }
      _mat4.compose(_pos, _quat, _scale);
      this.fireMesh.setMatrixAt(cnt, _mat4);

      if (kind === 2) {
        const fade = 1 - p * 0.75;
        _col.setRGB(0.75 * fade, 0.92 * fade, 1.0 * fade);
      } else if (kind === 1) {
        const fade = 1 - p;
        _col.setRGB(1.0, (0.85 - p * 0.45) * fade, 0.3 * fade);
      } else if (p < 0.2) {
        _col.setRGB(1.0, 0.96, 0.78);
      } else if (p < 0.58) {
        _col.setRGB(1.0, 0.58 - (p - 0.2) * 0.7, 0.12);
      } else {
        const f = Math.max(0.08, 1 - (p - 0.58) / 0.42);
        _col.setRGB(0.85 * f, 0.22 * f, 0.04 * f);
      }
      this.fireMesh.setColorAt(cnt, _col);
      cnt++;
    }
    this.fireMesh.count = cnt;
    if (cnt > 0) {
      this.fireMesh.instanceMatrix.needsUpdate = true;
      if (this.fireMesh.instanceColor) this.fireMesh.instanceColor.needsUpdate = true;
    }

    // 5. Shockwaves & expanding ground dust skirts
    cnt = 0;
    for (let i = 0; i < MAX_SHOCKWAVES; i++) {
      if (this.swLife[i] <= 0) continue;
      this.swLife[i] -= dt;
      if (this.swLife[i] <= 0) continue;
      const p = 1 - this.swLife[i] / this.swMax[i];
      const r = 2 + this.swS1[i] * Math.pow(p, 0.48);
      _pos.set(this.swX[i], this.swY[i], this.swZ[i]);
      _quat.identity();
      _scale.set(r, 1, r);
      _mat4.compose(_pos, _quat, _scale);
      this.shockMesh.setMatrixAt(cnt, _mat4);
      const fade = 1 - p;
      const tone = this.swTone[i];
      if (tone === 2) _col.setRGB(fade * 0.7, fade * 0.9, fade * 1.0);
      else if (tone === 1) _col.setRGB(fade * 0.72, fade * 0.62, fade * 0.48);
      else _col.setRGB(fade * 1.0, fade * 0.78, fade * 0.45);
      this.shockMesh.setColorAt(cnt, _col);
      cnt++;
    }
    this.shockMesh.count = cnt;
    if (cnt > 0) {
      this.shockMesh.instanceMatrix.needsUpdate = true;
      if (this.shockMesh.instanceColor) this.shockMesh.instanceColor.needsUpdate = true;
    }

    // 6. Volumetric billowing smoke clouds (camera-facing soft multi-lobe quads)
    cnt = 0;
    for (let i = 0; i < MAX_SMOKE; i++) {
      if (this.smLife[i] <= 0) continue;
      this.smLife[i] -= dt;
      if (this.smLife[i] <= 0) continue;
      const p = 1 - this.smLife[i] / this.smMax[i];
      this.smX[i] += this.smVx[i] * dt;
      this.smY[i] += this.smVy[i] * dt * (1 - p * 0.35);
      this.smZ[i] += this.smVz[i] * dt;
      const sz = this.smS0[i] + (this.smS1[i] - this.smS0[i]) * Math.pow(p, 0.62);
      const fade = Math.max(0.06, 1 - p * 0.85);
      _pos.set(this.smX[i], this.smY[i], this.smZ[i]);
      _spinQuat.setFromAxisAngle(_zAxis, this.smRot[i] + p * this.smSpin[i] * 2.0);
      _quat.multiplyQuaternions(_camQuat, _spinQuat);
      _scale.setScalar(sz);
      _mat4.compose(_pos, _quat, _scale);
      this.smokeMesh.setMatrixAt(cnt, _mat4);
      const base = this.smTone[i] * 0.72 + 0.08 + p * 0.14;
      _col.setRGB(base * fade + 0.04, base * fade + 0.035, base * fade + 0.03);
      this.smokeMesh.setColorAt(cnt, _col);
      cnt++;
    }
    this.smokeMesh.count = cnt;
    if (cnt > 0) {
      this.smokeMesh.instanceMatrix.needsUpdate = true;
      if (this.smokeMesh.instanceColor) this.smokeMesh.instanceColor.needsUpdate = true;
    }

    // 7. Flying metallic armor debris with terrain bounce
    cnt = 0;
    for (let i = 0; i < MAX_DEBRIS; i++) {
      if (this.dbLife[i] <= 0) continue;
      this.dbLife[i] -= dt;
      if (this.dbLife[i] <= 0) continue;
      this.dbVy[i] -= 78 * dt;
      this.dbX[i] += this.dbVx[i] * dt;
      this.dbY[i] += this.dbVy[i] * dt;
      this.dbZ[i] += this.dbVz[i] * dt;
      if (this.dbBounced[i] === 0 && this.dbY[i] < 1.0) {
        this.dbY[i] = 1.0;
        this.dbVy[i] = Math.abs(this.dbVy[i]) * 0.36;
        this.dbVx[i] *= 0.55;
        this.dbVz[i] *= 0.55;
        this.dbBounced[i] = 1;
      }
      this.dbRot[i] += dt * 8.2;
      _pos.set(this.dbX[i], this.dbY[i], this.dbZ[i]);
      _eul.set(this.dbRot[i], this.dbRot[i] * 0.75, this.dbRot[i] * 0.4);
      _quat.setFromEuler(_eul);
      _scale.setScalar(this.dbS[i] * Math.min(1, this.dbLife[i] * 2.2));
      _mat4.compose(_pos, _quat, _scale);
      this.debrisMesh.setMatrixAt(cnt, _mat4);
      _col.setRGB(0.28, 0.24, 0.2);
      this.debrisMesh.setColorAt(cnt, _col);
      cnt++;
    }
    this.debrisMesh.count = cnt;
    if (cnt > 0) {
      this.debrisMesh.instanceMatrix.needsUpdate = true;
      if (this.debrisMesh.instanceColor) this.debrisMesh.instanceColor.needsUpdate = true;
    }
  }

  public dispose(): void {
    const meshes = [
      this.flashMesh,
      this.fireMesh,
      this.shockMesh,
      this.smokeMesh,
      this.debrisMesh,
      this.craterMesh,
      this.wreckMesh,
    ];
    for (const m of meshes) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
    for (const t of this.textures) t.dispose();
  }
}
