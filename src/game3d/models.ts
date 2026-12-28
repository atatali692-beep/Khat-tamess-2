import * as THREE from 'three';
import { Team, UnitType } from '../game/types';
import { TextureBundle } from './textures';

export interface UnitMeshRig {
  root: THREE.Group;
  turret?: THREE.Group;
  barrel?: THREE.Mesh;
  mainRotor?: THREE.Group;
  rotorDisc?: THREE.Mesh;
  tailRotor?: THREE.Group;
  radar?: THREE.Group;
  wheels?: THREE.Object3D[];
  leftHip?: THREE.Group;
  rightHip?: THREE.Group;
  afterburner?: THREE.Mesh[];
  muzzlePoint: THREE.Vector3;
  baseBarrelX?: number;
}

export interface UnitModelFactory {
  createUnitMesh: (type: UnitType, team: Team) => UnitMeshRig;
  disposeUnitRig: (rig: UnitMeshRig) => void;
  createWreckMesh: (type: UnitType) => THREE.Group;
  dispose: () => void;
}

/** Extrude a 2D side-profile (X = forward, Y = up) symmetrically across Z width. */
function extrudeSideProfile(
  pts: [number, number][],
  width: number,
  bevelSize = 0.12
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    shape.lineTo(pts[i][0], pts[i][1]);
  }
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: width,
    bevelEnabled: bevelSize > 0,
    bevelThickness: bevelSize,
    bevelSize: bevelSize,
    bevelSegments: 2,
  });
  geo.translate(0, 0, -width * 0.5);
  geo.computeVertexNormals();
  return geo;
}

export function createUnitModelFactory(textures: TextureBundle): UnitModelFactory {
  const mats = {
    redArmor: new THREE.MeshStandardMaterial({
      map: textures.armorRed,
      bumpMap: textures.armorBump,
      bumpScale: 0.28,
      roughness: 0.42,
      metalness: 0.42,
    }),
    redTrim: new THREE.MeshStandardMaterial({ color: 0x6f1e1b, roughness: 0.54, metalness: 0.36 }),
    redAccent: new THREE.MeshStandardMaterial({
      color: 0xff3b30,
      emissive: 0xaa1111,
      emissiveIntensity: 0.45,
      roughness: 0.3,
      metalness: 0.2,
    }),
    blueArmor: new THREE.MeshStandardMaterial({
      map: textures.armorBlue,
      bumpMap: textures.armorBump,
      bumpScale: 0.28,
      roughness: 0.42,
      metalness: 0.42,
    }),
    blueTrim: new THREE.MeshStandardMaterial({ color: 0x19376a, roughness: 0.54, metalness: 0.36 }),
    blueAccent: new THREE.MeshStandardMaterial({
      color: 0x3b82f6,
      emissive: 0x1d4ed8,
      emissiveIntensity: 0.45,
      roughness: 0.3,
      metalness: 0.2,
    }),
    darkSteel: new THREE.MeshStandardMaterial({ color: 0x20252a, roughness: 0.36, metalness: 0.8 }),
    gunmetal: new THREE.MeshStandardMaterial({ color: 0x3d444d, roughness: 0.28, metalness: 0.88 }),
    brushedMetal: new THREE.MeshStandardMaterial({ color: 0x6b747e, roughness: 0.32, metalness: 0.84 }),
    rubber: new THREE.MeshStandardMaterial({ color: 0x16181a, roughness: 0.96, metalness: 0.04 }),
    rim: new THREE.MeshStandardMaterial({ color: 0x5c646d, roughness: 0.42, metalness: 0.72 }),
    glass: new THREE.MeshPhysicalMaterial({
      color: 0x0e2a3b,
      roughness: 0.06,
      metalness: 0.28,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      transparent: true,
      opacity: 0.88,
    }),
    stealthCanopy: new THREE.MeshPhysicalMaterial({
      color: 0xd9a84e,
      roughness: 0.07,
      metalness: 0.82,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
    }),
    skin: new THREE.MeshStandardMaterial({ color: 0xc89974, roughness: 0.76 }),
    uniformRed: new THREE.MeshStandardMaterial({ color: 0x6e2323, roughness: 0.88 }),
    uniformBlue: new THREE.MeshStandardMaterial({ color: 0x18396b, roughness: 0.88 }),
    oliveGear: new THREE.MeshStandardMaterial({ color: 0x4b533b, roughness: 0.86 }),
    tanPouch: new THREE.MeshStandardMaterial({ color: 0x7c6f52, roughness: 0.9 }),
    woodGrip: new THREE.MeshStandardMaterial({ color: 0x6e4426, roughness: 0.78 }),
    missileWhite: new THREE.MeshStandardMaterial({ color: 0xeef2f6, roughness: 0.35, metalness: 0.18 }),
    warheadRed: new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.42, metalness: 0.2 }),
    beaconAmber: new THREE.MeshBasicMaterial({ color: 0xffb703 }),
    nvgGlow: new THREE.MeshBasicMaterial({ color: 0x34d399 }),
    burnerOuter: new THREE.MeshBasicMaterial({
      color: 0xff8c1a,
      transparent: true,
      opacity: 0.84,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
    burnerInner: new THREE.MeshBasicMaterial({
      color: 0xdbeeff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
    rotorDiscMat: new THREE.MeshBasicMaterial({
      map: textures.rotorDisc,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
    headlightMat: new THREE.MeshBasicMaterial({ color: 0xfff8dc }),
    taillightMat: new THREE.MeshBasicMaterial({ color: 0xff2e2e }),
    navRed: new THREE.MeshBasicMaterial({ color: 0xff2b2b }),
    navGreen: new THREE.MeshBasicMaterial({ color: 0x2bff6e }),
    wreckMat: new THREE.MeshStandardMaterial({ color: 0x22201e, roughness: 0.96, metalness: 0.2 }),
  };

  // === SCULPTED EXTRUDED PRIMARY SILHOUETTES ===
  const apcHullGeo = extrudeSideProfile(
    [
      [-4.2, 0.9],
      [-3.8, 2.75],
      [1.8, 2.75],
      [4.5, 2.05],
      [4.8, 1.38],
      [3.9, 0.85],
    ],
    3.7,
    0.16
  );

  const tankHullGeo = extrudeSideProfile(
    [
      [-5.1, 0.82],
      [-4.8, 2.48],
      [-1.8, 2.48],
      [-1.2, 2.3],
      [2.6, 2.3],
      [5.4, 1.48],
      [4.7, 0.78],
    ],
    4.35,
    0.14
  );

  const tankTurretGeo = extrudeSideProfile(
    [
      [-3.15, -0.45],
      [-2.85, 0.72],
      [1.45, 0.78],
      [3.45, 0.08],
      [2.65, -0.62],
      [-2.6, -0.62],
    ],
    3.65,
    0.14
  );

  const truckCabGeo = extrudeSideProfile(
    [
      [-1.55, 0],
      [-1.55, 2.45],
      [0.85, 2.45],
      [1.65, 1.55],
      [1.85, 0.95],
      [1.7, 0],
    ],
    3.45,
    0.12
  );

  // Tapered Stealth Gunship Fuselage (Apache Longbow profile)
  const heliBodyGeo = extrudeSideProfile(
    [
      [-4.4, 0.2],
      [-3.8, 1.45],
      [-1.2, 1.7],
      [1.6, 1.45],
      [3.6, 0.85],
      [5.2, 0.25],
      [5.1, -0.45],
      [2.2, -0.82],
      [-3.4, -0.65],
    ],
    1.82,
    0.14
  );

  const heliTailGeo = extrudeSideProfile(
    [
      [-6.8, 0.25],
      [-6.5, 1.25],
      [0.2, 0.82],
      [0.2, -0.25],
      [-6.4, -0.15],
    ],
    0.62,
    0.06
  );

  const heliFinGeo = extrudeSideProfile(
    [
      [-1.4, -0.8],
      [-0.6, 2.25],
      [0.95, 2.05],
      [0.9, -0.8],
    ],
    0.26,
    0.04
  );

  // Swept Diamond Stealth Fighter Wings
  const jetWingShape = new THREE.Shape();
  jetWingShape.moveTo(4.0, 0);
  jetWingShape.lineTo(-4.8, 8.2);
  jetWingShape.lineTo(-6.3, 7.6);
  jetWingShape.lineTo(-4.6, 1.6);
  jetWingShape.lineTo(-4.6, -1.6);
  jetWingShape.lineTo(-6.3, -7.6);
  jetWingShape.lineTo(-4.8, -8.2);
  jetWingShape.closePath();
  const sweptWingGeo = new THREE.ExtrudeGeometry(jetWingShape, {
    depth: 0.24,
    bevelEnabled: true,
    bevelThickness: 0.06,
    bevelSize: 0.08,
    bevelSegments: 1,
  });
  sweptWingGeo.rotateX(Math.PI / 2);
  sweptWingGeo.computeVertexNormals();

  // Horizontal Tailerons for Fighter Jet
  const jetTailShape = new THREE.Shape();
  jetTailShape.moveTo(1.2, 0);
  jetTailShape.lineTo(-2.1, 3.8);
  jetTailShape.lineTo(-3.2, 3.3);
  jetTailShape.lineTo(-2.0, 0.8);
  jetTailShape.lineTo(-2.0, -0.8);
  jetTailShape.lineTo(-3.2, -3.3);
  jetTailShape.lineTo(-2.1, -3.8);
  jetTailShape.closePath();
  const jetTailGeo = new THREE.ExtrudeGeometry(jetTailShape, {
    depth: 0.14,
    bevelEnabled: false,
  });
  jetTailGeo.rotateX(Math.PI / 2);

  // Sculpted Jet Chined Fuselage
  const jetBodyGeo = extrudeSideProfile(
    [
      [-7.4, -0.35],
      [-7.2, 0.62],
      [-2.0, 0.92],
      [3.8, 0.82],
      [7.4, 0.22],
      [8.4, -0.05],
      [6.2, -0.45],
      [-6.8, -0.52],
    ],
    2.4,
    0.16
  );

  const jetFinGeo = extrudeSideProfile(
    [
      [-2.1, 0],
      [-3.1, 2.85],
      [-1.1, 2.7],
      [1.3, 0],
    ],
    0.18,
    0.03
  );

  // Helmet dome via LatheGeometry
  const helmetPts = [
    new THREE.Vector2(0.0, 0.42),
    new THREE.Vector2(0.28, 0.39),
    new THREE.Vector2(0.46, 0.26),
    new THREE.Vector2(0.52, 0.04),
    new THREE.Vector2(0.54, -0.14),
    new THREE.Vector2(0.44, -0.18),
  ];
  const helmetGeo = new THREE.LatheGeometry(helmetPts, 14);

  const geos = {
    // Soldier / Grenadier
    thigh: new THREE.BoxGeometry(0.46, 0.78, 0.46),
    shin: new THREE.BoxGeometry(0.39, 0.72, 0.4),
    kneepad: new THREE.BoxGeometry(0.16, 0.24, 0.28),
    boot: new THREE.BoxGeometry(0.68, 0.28, 0.44),
    torso: new THREE.BoxGeometry(0.95, 1.38, 0.76),
    vest: new THREE.BoxGeometry(1.08, 1.05, 0.88),
    pauldron: new THREE.BoxGeometry(0.56, 0.34, 0.38),
    pouch: new THREE.BoxGeometry(0.18, 0.3, 0.2),
    belt: new THREE.BoxGeometry(1.02, 0.18, 0.86),
    armUpper: new THREE.BoxGeometry(0.36, 0.56, 0.32),
    armFore: new THREE.BoxGeometry(0.72, 0.28, 0.28),
    head: new THREE.SphereGeometry(0.4, 12, 10),
    helmet: helmetGeo,
    nvgMount: new THREE.BoxGeometry(0.24, 0.2, 0.32),
    nvgLens: new THREE.CylinderGeometry(0.09, 0.09, 0.26, 8),
    pack: new THREE.BoxGeometry(0.72, 1.02, 0.54),
    rifleBody: new THREE.BoxGeometry(1.85, 0.22, 0.16),
    rifleMag: new THREE.BoxGeometry(0.16, 0.38, 0.12),
    rifleBarrel: new THREE.CylinderGeometry(0.055, 0.065, 1.15, 8),
    rifleOptic: new THREE.BoxGeometry(0.28, 0.18, 0.16),
    rifleStock: new THREE.BoxGeometry(0.48, 0.28, 0.16),
    rpgTube: new THREE.CylinderGeometry(0.14, 0.16, 3.2, 10),
    rpgVenturi: new THREE.CylinderGeometry(0.28, 0.14, 0.65, 10),
    rpgGrip: new THREE.BoxGeometry(0.55, 0.3, 0.22),
    rpgScope: new THREE.BoxGeometry(0.38, 0.24, 0.16),
    rpgWarhead: new THREE.ConeGeometry(0.3, 0.88, 10),
    rpgWarheadBase: new THREE.ConeGeometry(0.3, 0.42, 10),
    rpgProbe: new THREE.CylinderGeometry(0.035, 0.035, 0.45, 6),
    rpgSpareTip: new THREE.ConeGeometry(0.16, 0.52, 8),
    // APC / IFV 8x8
    apcHull: apcHullGeo,
    apcTurret: new THREE.BoxGeometry(2.7, 0.92, 2.25),
    apcBarrel: new THREE.CylinderGeometry(0.11, 0.16, 4.1, 10),
    coaxBarrel: new THREE.CylinderGeometry(0.06, 0.06, 2.2, 6),
    atgmPod: new THREE.BoxGeometry(1.55, 0.72, 0.76),
    stowBox: new THREE.BoxGeometry(1.7, 0.62, 0.48),
    wheel: new THREE.CylinderGeometry(0.88, 0.88, 0.68, 16),
    hub: new THREE.CylinderGeometry(0.44, 0.44, 0.74, 10),
    hubCap: new THREE.CylinderGeometry(0.2, 0.2, 0.8, 8),
    fender: new THREE.BoxGeometry(8.5, 0.22, 0.9),
    smokeTube: new THREE.CylinderGeometry(0.08, 0.08, 0.55, 6),
    sightDome: new THREE.BoxGeometry(0.68, 0.58, 0.62),
    antenna: new THREE.CylinderGeometry(0.025, 0.04, 3.6, 4),
    beacon: new THREE.CylinderGeometry(0.18, 0.2, 0.24, 8),
    // Heavy MBT Tank
    tankHull: tankHullGeo,
    trackPod: new THREE.BoxGeometry(10.1, 1.38, 1.38),
    eraSkirt: new THREE.BoxGeometry(9.2, 0.86, 0.34),
    eraBrick: new THREE.BoxGeometry(0.95, 0.46, 0.24),
    tankWheel: new THREE.CylinderGeometry(0.62, 0.62, 1.44, 12),
    tankTurret: tankTurretGeo,
    bustleRack: new THREE.BoxGeometry(1.6, 0.72, 3.45),
    cupola: new THREE.CylinderGeometry(0.68, 0.76, 0.52, 10),
    citvPod: new THREE.CylinderGeometry(0.32, 0.36, 0.68, 8),
    tankBarrel: new THREE.CylinderGeometry(0.21, 0.33, 8.9, 12),
    fumeExtractor: new THREE.CylinderGeometry(0.38, 0.38, 1.5, 12),
    thermalRing: new THREE.CylinderGeometry(0.28, 0.28, 0.22, 10),
    muzzleBrake: new THREE.BoxGeometry(0.82, 0.56, 0.66),
    engineGrille: new THREE.BoxGeometry(2.8, 0.24, 3.55),
    exhaustLouver: new THREE.BoxGeometry(0.65, 0.32, 1.1),
    // Truck (SAM / MLRS)
    truckChassis: new THREE.BoxGeometry(9.8, 0.92, 3.65),
    truckCab: truckCabGeo,
    windshield: new THREE.BoxGeometry(0.18, 0.95, 2.95),
    bullbar: new THREE.BoxGeometry(0.35, 1.0, 3.3),
    fuelTank: new THREE.CylinderGeometry(0.45, 0.45, 1.7, 10),
    stabilizerJack: new THREE.BoxGeometry(0.55, 1.35, 0.55),
    samMast: new THREE.CylinderGeometry(0.55, 0.75, 1.6, 10),
    samBody: new THREE.CylinderGeometry(0.18, 0.2, 4.4, 8),
    samTip: new THREE.ConeGeometry(0.18, 0.68, 8),
    samRackBase: new THREE.BoxGeometry(4.4, 0.45, 2.8),
    samRadarBar: new THREE.BoxGeometry(0.36, 1.05, 4.6),
    samTrackDish: new THREE.CylinderGeometry(0.75, 0.25, 0.42, 12),
    mlrsCradle: new THREE.BoxGeometry(5.5, 2.35, 3.45),
    mlrsTube: new THREE.CylinderGeometry(0.24, 0.24, 0.4, 8),
    mlrsCap: new THREE.CylinderGeometry(0.2, 0.2, 0.44, 8),
    spareTire: new THREE.CylinderGeometry(0.82, 0.82, 0.55, 12),
    // Apache Longbow Gunship
    heliBody: heliBodyGeo,
    heliTail: heliTailGeo,
    heliFin: heliFinGeo,
    heliStabilator: new THREE.BoxGeometry(1.15, 0.14, 3.6),
    heliCanopy: new THREE.BoxGeometry(3.85, 1.15, 1.62),
    heliNacelle: new THREE.CylinderGeometry(0.62, 0.68, 4.2, 10),
    heliWing: new THREE.BoxGeometry(1.9, 0.28, 7.9),
    heliPod: new THREE.CylinderGeometry(0.52, 0.52, 2.4, 10),
    hellfire: new THREE.CylinderGeometry(0.12, 0.12, 2.3, 6),
    heliTads: new THREE.BoxGeometry(1.05, 0.72, 1.05),
    chinGun: new THREE.CylinderGeometry(0.08, 0.1, 2.4, 6),
    heliBlade: new THREE.BoxGeometry(16.2, 0.1, 0.52),
    rotorDisc: new THREE.CircleGeometry(8.2, 32),
    tailBlade: new THREE.BoxGeometry(0.16, 3.4, 0.34),
    strut: new THREE.CylinderGeometry(0.12, 0.12, 1.6, 6),
    heliWheel: new THREE.CylinderGeometry(0.36, 0.36, 0.24, 10),
    longbowDome: new THREE.CylinderGeometry(1.0, 1.0, 0.58, 12),
    // Stealth Fighter Jet
    jetBody: jetBodyGeo,
    sweptWing: sweptWingGeo,
    jetTail: jetTailGeo,
    jetFin: jetFinGeo,
    jetIntake: new THREE.BoxGeometry(4.4, 0.82, 1.05),
    jetCanopy: new THREE.SphereGeometry(1.02, 14, 12),
    jetNozzle: new THREE.CylinderGeometry(0.56, 0.66, 1.4, 10),
    glideBomb: new THREE.CylinderGeometry(0.18, 0.22, 2.6, 8),
    pylon: new THREE.BoxGeometry(1.1, 0.55, 0.14),
    burnerOuter: new THREE.ConeGeometry(0.58, 5.4, 10),
    burnerInner: new THREE.ConeGeometry(0.32, 3.6, 8),
    // Shared accents
    navLight: new THREE.SphereGeometry(0.24, 8, 8),
    headlight: new THREE.BoxGeometry(0.22, 0.28, 0.5),
    // Wrecks
    wreckBodyHeavy: new THREE.BoxGeometry(9.2, 1.65, 4.8),
    wreckBodyLight: new THREE.BoxGeometry(7.2, 1.45, 3.6),
    wreckTurret: new THREE.BoxGeometry(3.8, 1.25, 2.9),
  };

  // Orient cylindrical parts along +X forward axis where needed
  geos.nvgLens.rotateZ(Math.PI / 2);
  geos.rifleBarrel.rotateZ(Math.PI / 2);
  geos.rpgTube.rotateZ(Math.PI / 2);
  geos.rpgVenturi.rotateZ(Math.PI / 2);
  geos.rpgWarhead.rotateZ(-Math.PI / 2);
  geos.rpgWarheadBase.rotateZ(Math.PI / 2);
  geos.rpgProbe.rotateZ(Math.PI / 2);
  geos.wheel.rotateX(Math.PI / 2);
  geos.hub.rotateX(Math.PI / 2);
  geos.hubCap.rotateX(Math.PI / 2);
  geos.tankWheel.rotateX(Math.PI / 2);
  geos.apcBarrel.rotateZ(Math.PI / 2);
  geos.coaxBarrel.rotateZ(Math.PI / 2);
  geos.tankBarrel.rotateZ(Math.PI / 2);
  geos.fumeExtractor.rotateZ(Math.PI / 2);
  geos.thermalRing.rotateZ(Math.PI / 2);
  geos.fuelTank.rotateZ(Math.PI / 2);
  geos.samBody.rotateZ(Math.PI / 2);
  geos.samTip.rotateZ(-Math.PI / 2);
  geos.samTrackDish.rotateZ(Math.PI / 2);
  geos.mlrsTube.rotateZ(Math.PI / 2);
  geos.mlrsCap.rotateZ(Math.PI / 2);
  geos.spareTire.rotateZ(Math.PI / 2);
  geos.heliNacelle.rotateZ(Math.PI / 2);
  geos.heliPod.rotateZ(Math.PI / 2);
  geos.hellfire.rotateZ(Math.PI / 2);
  geos.chinGun.rotateZ(Math.PI / 2);
  geos.rotorDisc.rotateX(-Math.PI / 2);
  geos.heliWheel.rotateX(Math.PI / 2);
  geos.jetNozzle.rotateZ(Math.PI / 2);
  geos.glideBomb.rotateZ(Math.PI / 2);
  geos.burnerOuter.rotateZ(Math.PI / 2);
  geos.burnerInner.rotateZ(Math.PI / 2);

  function addLights(parent: THREE.Group, fx: number, bx: number, y: number, zSpan: number) {
    for (const sz of [-zSpan, zSpan]) {
      const hl = new THREE.Mesh(geos.headlight, mats.headlightMat);
      hl.position.set(fx, y, sz);
      parent.add(hl);
      const tl = new THREE.Mesh(geos.headlight, mats.taillightMat);
      tl.position.set(bx, y, sz);
      parent.add(tl);
    }
  }

  function addWheelPair(parent: THREE.Group, wx: number, wzSpan: number, list: THREE.Object3D[]) {
    for (const wz of [-wzSpan, wzSpan]) {
      const wg = new THREE.Group();
      wg.position.set(wx, 0.88, wz);
      const tire = new THREE.Mesh(geos.wheel, mats.rubber);
      tire.castShadow = true;
      const hub = new THREE.Mesh(geos.hub, mats.rim);
      const cap = new THREE.Mesh(geos.hubCap, mats.darkSteel);
      wg.add(tire, hub, cap);
      parent.add(wg);
      list.push(wg);
    }
  }

  function createUnitMesh(type: UnitType, team: Team): UnitMeshRig {
    const isRed = team === 'red';
    const armor = isRed ? mats.redArmor : mats.blueArmor;
    const trim = isRed ? mats.redTrim : mats.blueTrim;
    const accent = isRed ? mats.redAccent : mats.blueAccent;
    const uniform = isRed ? mats.uniformRed : mats.uniformBlue;
    const root = new THREE.Group();

    // === 1 & 2. INFANTRY & RPG-7 HEAVY GRENADIER ===
    if (type === 'infantry' || type === 'rpg') {
      const buildLeg = (zOff: number) => {
        const hip = new THREE.Group();
        hip.position.set(0, 1.5, zOff);
        const thigh = new THREE.Mesh(geos.thigh, uniform);
        thigh.position.y = -0.38;
        thigh.castShadow = true;
        const knee = new THREE.Mesh(geos.kneepad, mats.darkSteel);
        knee.position.set(0.22, -0.74, 0);
        const shin = new THREE.Mesh(geos.shin, uniform);
        shin.position.y = -1.08;
        shin.castShadow = true;
        const boot = new THREE.Mesh(geos.boot, mats.rubber);
        boot.position.set(0.14, -1.36, 0);
        hip.add(thigh, knee, shin, boot);
        return hip;
      };
      const leftHip = buildLeg(-0.28);
      const rightHip = buildLeg(0.28);
      root.add(leftHip, rightHip);

      const belt = new THREE.Mesh(geos.belt, mats.tanPouch);
      belt.position.set(0, 1.54, 0);
      root.add(belt);

      const torso = new THREE.Mesh(geos.torso, uniform);
      torso.position.set(0, 2.22, 0);
      torso.castShadow = true;
      root.add(torso);

      const vest = new THREE.Mesh(geos.vest, armor);
      vest.position.set(0, 2.28, 0);
      vest.castShadow = true;
      root.add(vest);

      for (const pz of [-0.26, 0, 0.26]) {
        const pouch = new THREE.Mesh(geos.pouch, mats.tanPouch);
        pouch.position.set(0.56, 2.02, pz);
        root.add(pouch);
      }

      for (const sz of [-0.56, 0.56]) {
        const pld = new THREE.Mesh(geos.pauldron, trim);
        pld.position.set(0, 2.7, sz);
        root.add(pld);
      }

      const pack = new THREE.Mesh(geos.pack, mats.oliveGear);
      pack.position.set(-0.62, 2.26, 0);
      pack.castShadow = true;
      root.add(pack);

      if (type === 'rpg') {
        // 3 protruding spare RPG warhead tips in carrier backpack!
        for (const rz of [-0.16, 0, 0.16]) {
          const tip = new THREE.Mesh(geos.rpgSpareTip, mats.oliveGear);
          tip.position.set(-0.68, 2.98, rz);
          root.add(tip);
        }
      }

      const head = new THREE.Mesh(geos.head, mats.skin);
      head.position.set(0, 3.22, 0);
      root.add(head);

      const helmet = new THREE.Mesh(geos.helmet, trim);
      helmet.position.set(0, 3.3, 0);
      helmet.castShadow = true;
      root.add(helmet);

      // Night-vision binocular goggles mount on helmet visor
      const nvg = new THREE.Mesh(geos.nvgMount, mats.darkSteel);
      nvg.position.set(0.46, 3.44, 0);
      root.add(nvg);
      for (const nz of [-0.1, 0.1]) {
        const lens = new THREE.Mesh(geos.nvgLens, mats.nvgGlow);
        lens.position.set(0.62, 3.42, nz);
        root.add(lens);
      }

      // Arms aiming weapon forward
      const rArmU = new THREE.Mesh(geos.armUpper, uniform);
      rArmU.position.set(0.18, 2.52, 0.52);
      rArmU.rotation.z = 0.65;
      const rArmF = new THREE.Mesh(geos.armFore, uniform);
      rArmF.position.set(0.65, 2.34, 0.48);
      const lArmF = new THREE.Mesh(geos.armFore, uniform);
      lArmF.position.set(0.75, 2.34, 0.12);
      lArmF.rotation.y = 0.55;
      root.add(rArmU, rArmF, lArmF);

      if (type === 'rpg') {
        const rpg = new THREE.Group();
        rpg.position.set(0.55, 2.86, 0.58);
        const tube = new THREE.Mesh(geos.rpgTube, mats.oliveGear);
        tube.castShadow = true;
        const vent = new THREE.Mesh(geos.rpgVenturi, mats.darkSteel);
        vent.position.set(-1.78, 0, 0);
        const grip = new THREE.Mesh(geos.rpgGrip, mats.woodGrip);
        grip.position.set(0.25, -0.05, 0);
        const scope = new THREE.Mesh(geos.rpgScope, mats.darkSteel);
        scope.position.set(0.35, 0.28, -0.14);
        const whBase = new THREE.Mesh(geos.rpgWarheadBase, mats.oliveGear);
        whBase.position.set(1.75, 0, 0);
        const whFront = new THREE.Mesh(geos.rpgWarhead, mats.warheadRed);
        whFront.position.set(2.38, 0, 0);
        const probe = new THREE.Mesh(geos.rpgProbe, mats.darkSteel);
        probe.position.set(2.92, 0, 0);
        rpg.add(tube, vent, grip, scope, whBase, whFront, probe);
        root.add(rpg);
      } else {
        const gun = new THREE.Group();
        gun.position.set(1.05, 2.36, 0.42);
        const body = new THREE.Mesh(geos.rifleBody, mats.darkSteel);
        body.castShadow = true;
        const stock = new THREE.Mesh(geos.rifleStock, mats.rubber);
        stock.position.set(-0.98, -0.06, 0);
        const mag = new THREE.Mesh(geos.rifleMag, mats.gunmetal);
        mag.position.set(0.18, -0.24, 0);
        mag.rotation.z = 0.22;
        const optic = new THREE.Mesh(geos.rifleOptic, mats.gunmetal);
        optic.position.set(-0.08, 0.18, 0);
        const barrel = new THREE.Mesh(geos.rifleBarrel, mats.gunmetal);
        barrel.position.set(1.38, 0.02, 0);
        gun.add(body, stock, mag, optic, barrel);
        root.add(gun);
      }

      root.scale.setScalar(1.28);
      return {
        root,
        leftHip,
        rightHip,
        muzzlePoint: new THREE.Vector3(2.8, 2.86, 0.48),
      };
    }

    // === 3. 8x8 ARMORED IFV / APC ===
    if (type === 'apc') {
      const hull = new THREE.Mesh(geos.apcHull, armor);
      hull.castShadow = true;
      hull.receiveShadow = true;
      root.add(hull);

      const wheels: THREE.Object3D[] = [];
      for (const wx of [-3.05, -1.05, 0.95, 2.95]) addWheelPair(root, wx, 2.04, wheels);

      for (const fz of [-2.02, 2.02]) {
        const fender = new THREE.Mesh(geos.fender, trim);
        fender.position.set(0.0, 1.88, fz);
        root.add(fender);
        const stow = new THREE.Mesh(geos.stowBox, mats.oliveGear);
        stow.position.set(-2.35, 2.25, fz * 1.01);
        root.add(stow);
      }

      const ant = new THREE.Mesh(geos.antenna, mats.darkSteel);
      ant.position.set(-3.6, 4.35, -1.55);
      root.add(ant);

      const turret = new THREE.Group();
      turret.position.set(-0.2, 3.3, 0);
      const tMesh = new THREE.Mesh(geos.apcTurret, trim);
      tMesh.castShadow = true;
      turret.add(tMesh);

      const sight = new THREE.Mesh(geos.sightDome, mats.darkSteel);
      sight.position.set(0.75, 0.65, -0.78);
      turret.add(sight);

      const barrel = new THREE.Mesh(geos.apcBarrel, mats.gunmetal);
      barrel.position.set(2.9, 0.08, 0);
      barrel.castShadow = true;
      turret.add(barrel);

      const coax = new THREE.Mesh(geos.coaxBarrel, mats.darkSteel);
      coax.position.set(1.9, 0.04, 0.42);
      turret.add(coax);

      const atgm = new THREE.Mesh(geos.atgmPod, mats.oliveGear);
      atgm.position.set(-0.15, 0.35, 1.48);
      atgm.rotation.z = 0.14;
      turret.add(atgm);

      for (const sz of [-1.22, 1.22]) {
        const smk = new THREE.Mesh(geos.smokeTube, mats.darkSteel);
        smk.position.set(0.95, 0.36, sz);
        smk.rotation.z = 0.72;
        turret.add(smk);
      }

      const bcn = new THREE.Mesh(geos.beacon, mats.beaconAmber);
      bcn.position.set(-1.1, 0.56, 0.85);
      turret.add(bcn);
      root.add(turret);

      addLights(root, 4.78, -4.2, 1.72, 1.28);
      return {
        root,
        turret,
        barrel,
        wheels,
        muzzlePoint: new THREE.Vector3(5.0, 3.4, 0),
        baseBarrelX: 2.9,
      };
    }

    // === 4. HEAVY MAIN BATTLE TANK (MBT) ===
    if (type === 'tank') {
      const hull = new THREE.Mesh(geos.tankHull, armor);
      hull.castShadow = true;
      hull.receiveShadow = true;
      root.add(hull);

      for (const sz of [-2.22, 2.22]) {
        const pod = new THREE.Mesh(geos.trackPod, mats.rubber);
        pod.position.set(-0.15, 0.78, sz);
        pod.castShadow = true;
        pod.receiveShadow = true;
        root.add(pod);

        const skirt = new THREE.Mesh(geos.eraSkirt, trim);
        skirt.position.set(-0.15, 1.48, sz * 1.18);
        skirt.castShadow = true;
        root.add(skirt);

        // Raised reactive-armor ERA bricks along side skirts
        for (let bx = -3.8; bx <= 3.6; bx += 1.24) {
          const brick = new THREE.Mesh(geos.eraBrick, accent);
          brick.position.set(bx, 1.48, sz * 1.24);
          root.add(brick);
        }

        // 6 visible road wheels per track side
        for (let wx = -4.2; wx <= 3.8; wx += 1.6) {
          const rw = new THREE.Mesh(geos.tankWheel, mats.rim);
          rw.position.set(wx, 0.62, sz);
          root.add(rw);
        }
      }

      const grille = new THREE.Mesh(geos.engineGrille, mats.darkSteel);
      grille.position.set(-3.35, 2.58, 0);
      root.add(grille);
      for (const ez of [-1.2, 1.2]) {
        const ex = new THREE.Mesh(geos.exhaustLouver, mats.gunmetal);
        ex.position.set(-5.15, 1.88, ez);
        root.add(ex);
      }

      const turret = new THREE.Group();
      turret.position.set(0.18, 3.02, 0);
      const tBody = new THREE.Mesh(geos.tankTurret, armor);
      tBody.castShadow = true;
      tBody.receiveShadow = true;
      turret.add(tBody);

      const bustle = new THREE.Mesh(geos.bustleRack, mats.darkSteel);
      bustle.position.set(-3.85, 0.14, 0);
      turret.add(bustle);

      const cupola = new THREE.Mesh(geos.cupola, trim);
      cupola.position.set(-0.65, 1.0, -0.92);
      turret.add(cupola);

      const citv = new THREE.Mesh(geos.citvPod, mats.darkSteel);
      citv.position.set(0.45, 1.06, -0.88);
      turret.add(citv);

      const mg = new THREE.Mesh(geos.coaxBarrel, mats.gunmetal);
      mg.position.set(0.42, 1.22, 0.92);
      turret.add(mg);

      // Smoke grenade dischargers flanking turret cheeks
      for (const sz of [-1.96, 1.96]) {
        for (const off of [-0.22, 0.22]) {
          const st = new THREE.Mesh(geos.smokeTube, mats.darkSteel);
          st.position.set(1.5 + off, 0.16, sz);
          st.rotation.z = 0.6;
          turret.add(st);
        }
      }

      for (const az of [-1.45, 1.45]) {
        const ant = new THREE.Mesh(geos.antenna, mats.darkSteel);
        ant.position.set(-2.55, 2.25, az);
        turret.add(ant);
      }

      // 120mm Smoothbore cannon with thermal sleeve rings, bore evacuator & muzzle brake
      const barrel = new THREE.Mesh(geos.tankBarrel, mats.gunmetal);
      barrel.position.set(6.5, 0.14, 0);
      barrel.castShadow = true;
      const extractor = new THREE.Mesh(geos.fumeExtractor, mats.darkSteel);
      extractor.position.set(-0.15, 0, 0);
      const r1 = new THREE.Mesh(geos.thermalRing, mats.darkSteel);
      r1.position.set(2.0, 0, 0);
      const r2 = new THREE.Mesh(geos.thermalRing, mats.darkSteel);
      r2.position.set(-2.0, 0, 0);
      const muzzle = new THREE.Mesh(geos.muzzleBrake, mats.darkSteel);
      muzzle.position.set(4.35, 0, 0);
      barrel.add(extractor, r1, r2, muzzle);
      turret.add(barrel);

      root.add(turret);
      addLights(root, 5.25, -5.1, 1.72, 1.55);

      return {
        root,
        turret,
        barrel,
        muzzlePoint: new THREE.Vector3(11.1, 3.16, 0),
        baseBarrelX: 6.5,
      };
    }

    // === 5 & 6. 8x8 AIR DEFENSE (SAM) & MLRS ROCKET ARTILLERY ===
    if (type === 'sam' || type === 'artillery') {
      const chassis = new THREE.Mesh(geos.truckChassis, trim);
      chassis.position.set(-0.35, 1.55, 0);
      chassis.castShadow = true;
      chassis.receiveShadow = true;
      root.add(chassis);

      const cab = new THREE.Mesh(geos.truckCab, armor);
      cab.position.set(3.25, 1.88, 0);
      cab.castShadow = true;
      root.add(cab);

      const ws = new THREE.Mesh(geos.windshield, mats.glass);
      ws.position.set(4.56, 3.45, 0);
      ws.rotation.z = 0.56;
      root.add(ws);

      const bullbar = new THREE.Mesh(geos.bullbar, mats.darkSteel);
      bullbar.position.set(5.2, 2.0, 0);
      root.add(bullbar);

      const wheels: THREE.Object3D[] = [];
      for (const wx of [-4.05, -2.05, 0.55, 3.25]) addWheelPair(root, wx, 2.04, wheels);

      for (const fz of [-1.92, 1.92]) {
        const tank = new THREE.Mesh(geos.fuelTank, mats.darkSteel);
        tank.position.set(-0.7, 1.25, fz);
        root.add(tank);
        const jack = new THREE.Mesh(geos.stabilizerJack, mats.gunmetal);
        jack.position.set(-4.85, 0.92, fz * 0.92);
        root.add(jack);
      }

      const spare = new THREE.Mesh(geos.spareTire, mats.rubber);
      spare.position.set(1.55, 2.85, 0);
      root.add(spare);

      const turret = new THREE.Group();
      turret.position.set(-2.35, 2.15, 0);
      let radar: THREE.Group | undefined;

      if (type === 'sam') {
        const mast = new THREE.Mesh(geos.samMast, mats.darkSteel);
        mast.position.set(0, 0.85, 0);
        turret.add(mast);

        const rack = new THREE.Mesh(geos.samRackBase, trim);
        rack.position.set(0.35, 1.78, 0);
        rack.rotation.z = 0.48;
        turret.add(rack);

        // 6 visible individually contoured white SAM missiles with red nosecones!
        for (const mz of [-1.1, 0, 1.1]) {
          for (const my of [0.35, 0.95]) {
            const msl = new THREE.Group();
            msl.position.set(0.35, 1.78 + my, mz);
            msl.rotation.z = 0.48;
            const mBody = new THREE.Mesh(geos.samBody, mats.missileWhite);
            mBody.castShadow = true;
            const mTip = new THREE.Mesh(geos.samTip, mats.warheadRed);
            mTip.position.x = 2.54;
            msl.add(mBody, mTip);
            turret.add(msl);
          }
        }

        // Twin AA autocannons flanking turret
        for (const gz of [-1.65, 1.65]) {
          const g = new THREE.Mesh(geos.apcBarrel, mats.gunmetal);
          g.position.set(1.8, 1.6, gz);
          g.rotation.z = 0.44;
          turret.add(g);
        }

        // Rotating phased-array radar bar + dish
        radar = new THREE.Group();
        radar.position.set(-1.35, 3.65, 0);
        const bar = new THREE.Mesh(geos.samRadarBar, mats.missileWhite);
        const dish = new THREE.Mesh(geos.samTrackDish, mats.brushedMetal);
        dish.position.set(0.55, -0.8, 0);
        radar.add(bar, dish);
        turret.add(radar);
      } else {
        // Armored 12-tube MLRS rocket salvo pod!
        const cradle = new THREE.Mesh(geos.mlrsCradle, armor);
        cradle.position.set(0, 2.08, 0);
        cradle.rotation.z = 0.5;
        cradle.castShadow = true;
        turret.add(cradle);

        const capGroup = new THREE.Group();
        capGroup.position.set(0, 2.08, 0);
        capGroup.rotation.z = 0.5;
        for (let row = 0; row < 3; row++) {
          for (let col = 0; col < 4; col++) {
            const ty = -0.68 + row * 0.68;
            const tz = -1.1 + col * 0.73;
            const t = new THREE.Mesh(geos.mlrsTube, mats.darkSteel);
            t.position.set(2.68, ty, tz);
            const cap = new THREE.Mesh(geos.mlrsCap, mats.warheadRed);
            cap.position.set(2.74, ty, tz);
            capGroup.add(t, cap);
          }
        }
        turret.add(capGroup);

        const bcn = new THREE.Mesh(geos.beacon, mats.beaconAmber);
        bcn.position.set(5.55, 2.45, 0);
        turret.add(bcn);
      }

      root.add(turret);
      addLights(root, 5.18, -5.2, 1.85, 1.38);

      return {
        root,
        turret,
        radar,
        wheels,
        muzzlePoint: new THREE.Vector3(-0.6, 5.4, 0),
      };
    }

    // === 7. AH-64E APACHE LONGBOW ATTACK HELICOPTER ===
    if (type === 'heli') {
      const body = new THREE.Mesh(geos.heliBody, armor);
      body.position.set(0, 2.05, 0);
      body.castShadow = true;
      root.add(body);

      const canopy = new THREE.Mesh(geos.heliCanopy, mats.glass);
      canopy.position.set(1.65, 3.0, 0);
      canopy.rotation.z = -0.14;
      root.add(canopy);

      // Twin side engine nacelles with IR exhaust shrouds
      for (const nz of [-1.25, 1.25]) {
        const nac = new THREE.Mesh(geos.heliNacelle, trim);
        nac.position.set(-0.95, 2.65, nz);
        nac.castShadow = true;
        root.add(nac);
      }

      const tads = new THREE.Mesh(geos.heliTads, mats.darkSteel);
      tads.position.set(5.45, 1.8, 0);
      root.add(tads);

      const gun = new THREE.Mesh(geos.chinGun, mats.gunmetal);
      gun.position.set(4.55, 0.92, 0);
      root.add(gun);

      const tail = new THREE.Mesh(geos.heliTail, trim);
      tail.position.set(-4.35, 2.15, 0);
      tail.castShadow = true;
      root.add(tail);

      const fin = new THREE.Mesh(geos.heliFin, armor);
      fin.position.set(-10.8, 3.3, 0);
      fin.castShadow = true;
      root.add(fin);

      const stab = new THREE.Mesh(geos.heliStabilator, trim);
      stab.position.set(-10.9, 5.1, 0);
      root.add(stab);

      const wing = new THREE.Mesh(geos.heliWing, trim);
      wing.position.set(0.35, 1.78, 0);
      wing.castShadow = true;
      root.add(wing);

      // Hydra rocket pods + twin Hellfire ATGM missile rails under each wing!
      for (const pz of [-2.4, 2.4]) {
        const pod = new THREE.Mesh(geos.heliPod, mats.darkSteel);
        pod.position.set(0.95, 1.15, pz);
        root.add(pod);
        const railMissile = new THREE.Mesh(geos.hellfire, mats.missileWhite);
        railMissile.position.set(0.95, 1.15, pz * 1.48);
        root.add(railMissile);
      }

      // Red/Green wingtip nav strobes
      const nL = new THREE.Mesh(geos.navLight, mats.navRed);
      nL.position.set(0.4, 1.8, -4.05);
      const nR = new THREE.Mesh(geos.navLight, mats.navGreen);
      nR.position.set(0.4, 1.8, 4.05);
      root.add(nL, nR);

      // Armored landing gear struts & wheels (grounded at y = 0)
      for (const sz of [-1.2, 1.2]) {
        const strut = new THREE.Mesh(geos.strut, mats.darkSteel);
        strut.position.set(1.4, 0.95, sz);
        strut.rotation.x = sz * 0.28;
        const hw = new THREE.Mesh(geos.heliWheel, mats.rubber);
        hw.position.set(1.4, 0.36, sz * 1.18);
        root.add(strut, hw);
      }
      const tailWheel = new THREE.Mesh(geos.heliWheel, mats.rubber);
      tailWheel.scale.setScalar(0.65);
      tailWheel.position.set(-10.4, 0.95, 0);
      root.add(tailWheel);

      // 4-blade main rotor + Longbow mast radar dome + radial blurred rotor disc!
      const mainRotor = new THREE.Group();
      mainRotor.position.set(-0.2, 3.85, 0);
      const b1 = new THREE.Mesh(geos.heliBlade, mats.darkSteel);
      const b2 = new THREE.Mesh(geos.heliBlade, mats.darkSteel);
      b2.rotation.y = Math.PI / 2;
      mainRotor.add(b1, b2);
      const dome = new THREE.Mesh(geos.longbowDome, mats.darkSteel);
      dome.position.y = 0.42;
      mainRotor.add(dome);
      root.add(mainRotor);

      const discMat = mats.rotorDiscMat.clone();
      const rotorDisc = new THREE.Mesh(geos.rotorDisc, discMat);
      rotorDisc.position.set(-0.2, 3.9, 0);
      root.add(rotorDisc);

      const tailRotor = new THREE.Group();
      tailRotor.position.set(-11.3, 3.45, 0.44);
      const tb1 = new THREE.Mesh(geos.tailBlade, mats.darkSteel);
      const tb2 = new THREE.Mesh(geos.tailBlade, mats.darkSteel);
      tb2.rotation.x = Math.PI / 2;
      tailRotor.add(tb1, tb2);
      root.add(tailRotor);

      return {
        root,
        mainRotor,
        rotorDisc,
        tailRotor,
        muzzlePoint: new THREE.Vector3(5.2, 0.95, 0),
      };
    }

    // === 8. STEALTH STRIKE FIGHTER JET (AIRSTRIKE) ===
    const fuselage = new THREE.Mesh(geos.jetBody, armor);
    fuselage.castShadow = true;
    root.add(fuselage);

    const canopy = new THREE.Mesh(geos.jetCanopy, mats.stealthCanopy);
    canopy.position.set(3.4, 0.92, 0);
    canopy.scale.set(2.45, 0.68, 0.72);
    root.add(canopy);

    const wings = new THREE.Mesh(geos.sweptWing, trim);
    wings.position.set(0.85, 0.08, 0);
    wings.castShadow = true;
    root.add(wings);

    const tailerons = new THREE.Mesh(geos.jetTail, trim);
    tailerons.position.set(-5.6, 0.02, 0);
    root.add(tailerons);

    for (const side of [-1, 1]) {
      const intake = new THREE.Mesh(geos.jetIntake, mats.darkSteel);
      intake.position.set(1.6, -0.35, side * 1.65);
      root.add(intake);

      const fin = new THREE.Mesh(geos.jetFin, armor);
      fin.position.set(-4.9, 0.65, side * 1.38);
      fin.rotation.x = side * 0.36;
      fin.castShadow = true;
      root.add(fin);

      // Underwing pylons + precision glide bombs!
      for (const wz of [3.2, 5.2]) {
        const py = new THREE.Mesh(geos.pylon, mats.darkSteel);
        py.position.set(-0.6, -0.25, side * wz);
        const bomb = new THREE.Mesh(geos.glideBomb, mats.oliveGear);
        bomb.position.set(-0.6, -0.62, side * wz);
        root.add(py, bomb);
      }
    }

    const nL = new THREE.Mesh(geos.navLight, mats.navRed);
    nL.position.set(-4.5, 0.14, -7.8);
    const nR = new THREE.Mesh(geos.navLight, mats.navGreen);
    nR.position.set(-4.5, 0.14, 7.8);
    root.add(nL, nR);

    // Twin serrated exhaust nozzles & dual-layer Mach-diamond afterburners!
    const afterburner: THREE.Mesh[] = [];
    for (const bz of [-0.78, 0.78]) {
      const nozzle = new THREE.Mesh(geos.jetNozzle, mats.gunmetal);
      nozzle.position.set(-7.65, 0.05, bz);
      root.add(nozzle);

      const fGroup = new THREE.Mesh(geos.burnerOuter, mats.burnerOuter);
      fGroup.position.set(-10.8, 0.05, bz);
      const inner = new THREE.Mesh(geos.burnerInner, mats.burnerInner);
      inner.position.set(0.85, 0, 0);
      fGroup.add(inner);
      root.add(fGroup);
      afterburner.push(fGroup);
    }

    root.scale.setScalar(1.38);
    return {
      root,
      afterburner,
      muzzlePoint: new THREE.Vector3(0, -1.5, 0),
    };
  }

  function disposeUnitRig(rig: UnitMeshRig): void {
    if (rig.rotorDisc) {
      (rig.rotorDisc.material as THREE.Material).dispose();
    }
  }

  function createWreckMesh(type: UnitType): THREE.Group {
    const g = new THREE.Group();
    const isHeavy = type === 'tank' || type === 'artillery';
    const body = new THREE.Mesh(
      isHeavy ? geos.wreckBodyHeavy : geos.wreckBodyLight,
      mats.wreckMat
    );
    body.position.y = 0.82;
    body.rotation.z = (Math.random() - 0.5) * 0.14;
    body.castShadow = true;
    body.receiveShadow = true;
    g.add(body);

    const turret = new THREE.Mesh(geos.wreckTurret, mats.wreckMat);
    turret.position.set((Math.random() - 0.5) * 2.8, 1.8, (Math.random() - 0.5) * 1.4);
    turret.rotation.y = Math.random() * Math.PI;
    turret.rotation.x = 0.28;
    g.add(turret);
    return g;
  }

  return {
    createUnitMesh,
    disposeUnitRig,
    createWreckMesh,
    dispose: () => {
      Object.values(geos).forEach((g) => g.dispose());
      Object.values(mats).forEach((m) => m.dispose());
    },
  };
}
