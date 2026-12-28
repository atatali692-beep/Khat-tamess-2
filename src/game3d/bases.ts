import * as THREE from 'three';
import { MapId, Team } from '../game/types';
import {
  BASE_HALF_D,
  BASE_HALF_W,
  BLUE_BASES,
  COURTYARD_TOP_Y,
  groundHeightAt,
  isPointInRiver,
  RED_BASES,
} from './terrain';
import { TextureBundle } from './textures';

export interface BaseTurretRig {
  team: Team;
  worldPos: THREE.Vector3;
  turretHead: THREE.Group;
  barrel: THREE.Mesh;
  searchlightBeam: THREE.Mesh;
  hp: number;
  maxHp: number;
  cooldown: number;
}

export interface FortifiedBaseRig {
  team: Team;
  group: THREE.Group;
  center: THREE.Vector3;
  // Separated dedicated military sector spawn coordinates!
  barracksSpawnPos: THREE.Vector3;
  armorSpawnPos: THREE.Vector3;
  fireBaseSpawnPos: THREE.Vector3;
  runwayStartPos: THREE.Vector3;
  helipadCenters: THREE.Vector3[];
  // Interactive clickable hitboxes + glow rings
  helipadHitMeshes: THREE.Mesh[];
  helipadGlowRings: THREE.Mesh[];
  gateHitMesh: THREE.Mesh;
  gateGlowRing: THREE.Mesh;
  barracksHitMesh: THREE.Mesh;
  barracksGlowRing: THREE.Mesh;
  armorHitMesh: THREE.Mesh;
  armorGlowRing: THREE.Mesh;
  fireBaseHitMesh: THREE.Mesh;
  fireBaseGlowRing: THREE.Mesh;
  radarDishes: THREE.Group[];
  flagMesh: THREE.Mesh;
  beaconLights: THREE.Mesh[];
  turrets: BaseTurretRig[];
  dispose: () => void;
}

export interface DestructibleStructure3D {
  id: number;
  group: THREE.Group;
  intactMesh: THREE.Group;
  rubbleMesh: THREE.Group;
  x: number;
  y: number;
  z: number;
  radius: number;
  hp: number;
  maxHp: number;
  destroyed: boolean;
  kind: 'bunker' | 'depot' | 'sandbag' | 'watchtower' | 'ruin';
}

function addMerlons(
  parent: THREE.Group,
  length: number,
  height: number,
  yTop: number,
  x: number,
  z: number,
  alongZ: boolean,
  mat: THREE.Material,
  disposables: THREE.BufferGeometry[]
): void {
  const merlonGeo = alongZ
    ? new THREE.BoxGeometry(3.2, height, 3.4)
    : new THREE.BoxGeometry(3.4, height, 3.2);
  disposables.push(merlonGeo);
  const count = Math.floor(length / 6.8);
  const start = -((count - 1) * 6.8) / 2;
  for (let i = 0; i < count; i++) {
    const off = start + i * 6.8;
    const m = new THREE.Mesh(merlonGeo, mat);
    m.position.set(x + (alongZ ? 0 : off), yTop + height * 0.5, z + (alongZ ? off : 0));
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
  }
}

export function buildFortifiedBase(team: Team, textures: TextureBundle): FortifiedBaseRig {
  const isRed = team === 'red';
  const coords = isRed ? RED_BASES : BLUE_BASES;
  const baseX = coords.citadel.x;
  const frontDir = isRed ? 1 : -1;

  // Root group sits at WORLD origin (0,0,0) so Citadel + all 4 separate military bases sit accurately!
  const group = new THREE.Group();
  const disposablesGeo: THREE.BufferGeometry[] = [];
  const disposablesMat: THREE.Material[] = [];

  const stoneTex = isRed ? textures.stoneRed : textures.stoneBlue;
  const teamHex = isRed ? 0xdc2626 : 0x2563eb;
  const teamGlowHex = isRed ? 0xff4b4b : 0x4da3ff;

  const stoneMat = new THREE.MeshStandardMaterial({
    map: stoneTex,
    bumpMap: textures.stoneBump,
    bumpScale: 0.42,
    roughness: 0.85,
    metalness: 0.06,
  });
  const trimStoneMat = new THREE.MeshStandardMaterial({
    map: textures.stoneNeutral,
    bumpMap: textures.stoneBump,
    bumpScale: 0.28,
    color: isRed ? 0x822a2a : 0x1e3f78,
    roughness: 0.78,
    metalness: 0.14,
  });
  const darkMetalMat = new THREE.MeshStandardMaterial({
    color: 0x282e35,
    roughness: 0.44,
    metalness: 0.76,
  });
  const concreteMat = new THREE.MeshStandardMaterial({
    map: textures.concrete,
    roughness: 0.88,
    metalness: 0.05,
  });
  const courtyardMat = new THREE.MeshStandardMaterial({
    map: textures.courtyard,
    roughness: 0.9,
    metalness: 0.04,
  });
  const tentMat = new THREE.MeshStandardMaterial({
    color: isRed ? 0x6f4f42 : 0x475966,
    roughness: 0.94,
  });
  const hangarBayMat = new THREE.MeshStandardMaterial({
    color: 0x14171a,
    roughness: 0.98,
  });
  const sandbagMat = new THREE.MeshStandardMaterial({
    map: textures.sandbag,
    bumpMap: textures.sandbagBump,
    bumpScale: 0.35,
    roughness: 0.95,
  });
  const flagMat = new THREE.MeshStandardMaterial({
    color: teamHex,
    roughness: 0.68,
    side: THREE.DoubleSide,
  });
  const beaconMat = new THREE.MeshStandardMaterial({
    color: teamGlowHex,
    emissive: teamGlowHex,
    emissiveIntensity: 1.85,
    roughness: 0.2,
  });
  const runwayLightMat = new THREE.MeshBasicMaterial({
    color: 0xfef08a,
  });
  const beamMat = new THREE.MeshBasicMaterial({
    color: isRed ? 0xffddc4 : 0xd0e9ff,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  const winMat = new THREE.MeshStandardMaterial({
    color: 0xffd27a,
    emissive: 0xffae42,
    emissiveIntensity: 1.0,
  });
  const runwayMat = new THREE.MeshStandardMaterial({
    map: textures.runway,
    roughness: 0.88,
    metalness: 0.06,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const glassTowerMat = new THREE.MeshPhysicalMaterial({
    color: 0x1d4d63,
    roughness: 0.1,
    metalness: 0.3,
    clearcoat: 1.0,
    emissive: 0x1a3f54,
    emissiveIntensity: 0.5,
  });

  disposablesMat.push(
    stoneMat,
    trimStoneMat,
    darkMetalMat,
    concreteMat,
    courtyardMat,
    tentMat,
    hangarBayMat,
    sandbagMat,
    flagMat,
    beaconMat,
    runwayLightMat,
    beamMat,
    winMat,
    runwayMat,
    glassTowerMat
  );

  const beaconLights: THREE.Mesh[] = [];
  const radarDishes: THREE.Group[] = [];
  const turrets: BaseTurretRig[] = [];

  // Helper to build a subtle interactive glow ring
  const makeGlowRing = (rIn: number, rOut: number, x: number, y: number, z: number) => {
    const g = new THREE.RingGeometry(rIn, rOut, 36);
    g.rotateX(-Math.PI / 2);
    const m = new THREE.MeshBasicMaterial({
      color: teamGlowHex,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(x, y, z);
    group.add(mesh);
    disposablesGeo.push(g);
    disposablesMat.push(m);
    return mesh;
  };

  // =========================================================================
  // 1. MAIN STONE COMMAND CITADEL (Pure HQ Fortress Target — ±560, 0)
  // =========================================================================
  const citadelGroup = new THREE.Group();
  citadelGroup.position.set(baseX, 0, 0);
  group.add(citadelGroup);

  const slabGeo = new THREE.BoxGeometry(BASE_HALF_W * 2, COURTYARD_TOP_Y + 0.4, BASE_HALF_D * 2);
  const slab = new THREE.Mesh(slabGeo, courtyardMat);
  slab.position.set(0, (COURTYARD_TOP_Y - 0.4) * 0.5, 0);
  slab.receiveShadow = true;
  citadelGroup.add(slab);
  disposablesGeo.push(slabGeo);

  const wallH = 14.0;
  const wallT = 5.8;
  const backGeo = new THREE.BoxGeometry(wallT, wallH, BASE_HALF_D * 2 - 14);
  const backWall = new THREE.Mesh(backGeo, stoneMat);
  backWall.position.set(-frontDir * (BASE_HALF_W - 2.5), wallH * 0.5, 0);
  backWall.castShadow = true;
  backWall.receiveShadow = true;
  citadelGroup.add(backWall);
  disposablesGeo.push(backGeo);
  addMerlons(citadelGroup, BASE_HALF_D * 2 - 26, 2.8, wallH, -frontDir * (BASE_HALF_W - 2.5), 0, true, trimStoneMat, disposablesGeo);

  const sideGeo = new THREE.BoxGeometry(BASE_HALF_W * 2 - 12, wallH, wallT);
  disposablesGeo.push(sideGeo);
  for (const sz of [-(BASE_HALF_D - 2.5), BASE_HALF_D - 2.5]) {
    const sw = new THREE.Mesh(sideGeo, stoneMat);
    sw.position.set(0, wallH * 0.5, sz);
    sw.castShadow = true;
    sw.receiveShadow = true;
    citadelGroup.add(sw);
    addMerlons(citadelGroup, BASE_HALF_W * 2 - 26, 2.8, wallH, 0, sz, false, trimStoneMat, disposablesGeo);
  }

  const frontSegGeo = new THREE.BoxGeometry(wallT, wallH, 44);
  disposablesGeo.push(frontSegGeo);
  for (const fz of [-38, 38]) {
    const fw = new THREE.Mesh(frontSegGeo, stoneMat);
    fw.position.set(frontDir * (BASE_HALF_W - 2.5), wallH * 0.5, fz);
    fw.castShadow = true;
    fw.receiveShadow = true;
    citadelGroup.add(fw);
    addMerlons(citadelGroup, 36, 2.8, wallH, frontDir * (BASE_HALF_W - 2.5), fz, true, trimStoneMat, disposablesGeo);
  }

  const gateX = frontDir * (BASE_HALF_W - 2.5);
  const gatePillarGeo = new THREE.BoxGeometry(11.5, 20.5, 7.2);
  const gateLintelGeo = new THREE.BoxGeometry(11.8, 5.2, 34);
  const gateCapGeo = new THREE.BoxGeometry(12.6, 2.0, 36);
  disposablesGeo.push(gatePillarGeo, gateLintelGeo, gateCapGeo);
  for (const pz of [-15, 15]) {
    const gp = new THREE.Mesh(gatePillarGeo, stoneMat);
    gp.position.set(gateX, 10.25, pz);
    gp.castShadow = true;
    gp.receiveShadow = true;
    citadelGroup.add(gp);
  }
  const lintel = new THREE.Mesh(gateLintelGeo, stoneMat);
  lintel.position.set(gateX, 18.0, 0);
  lintel.castShadow = true;
  citadelGroup.add(lintel);

  const cap = new THREE.Mesh(gateCapGeo, trimStoneMat);
  cap.position.set(gateX, 21.4, 0);
  cap.castShadow = true;
  citadelGroup.add(cap);

  const signGeo = new THREE.BoxGeometry(0.9, 2.0, 22);
  const sign = new THREE.Mesh(signGeo, beaconMat);
  sign.position.set(gateX + frontDir * 6.0, 18.0, 0);
  citadelGroup.add(sign);
  beaconLights.push(sign);
  disposablesGeo.push(signGeo);

  const gateGlowRing = makeGlowRing(12, 14.8, baseX + gateX + frontDir * 8, COURTYARD_TOP_Y + 0.08, 0);
  const gateHitGeo = new THREE.BoxGeometry(24, 20, 32);
  const gateHitMat = new THREE.MeshBasicMaterial({ visible: false });
  const gateHitMesh = new THREE.Mesh(gateHitGeo, gateHitMat);
  gateHitMesh.position.set(baseX + gateX + frontDir * 4, 10, 0);
  gateHitMesh.userData = { action: 'spawn_gate', team };
  group.add(gateHitMesh);
  disposablesGeo.push(gateHitGeo);
  disposablesMat.push(gateHitMat);

  // 4 Corner Bastion Towers + Defense Turrets + Aligned '+X' Night Searchlights
  const towerGeo = new THREE.CylinderGeometry(8.0, 9.6, 22, 8);
  const towerCrownGeo = new THREE.CylinderGeometry(9.4, 8.2, 3.0, 8);
  const turretBaseGeo = new THREE.CylinderGeometry(3.4, 4.0, 2.6, 10);
  const turretHeadGeo = new THREE.BoxGeometry(5.2, 2.8, 5.2);
  const barrelGeo = new THREE.CylinderGeometry(0.36, 0.44, 9.5, 8);
  barrelGeo.rotateZ(Math.PI / 2);
  const beaconGeo = new THREE.SphereGeometry(1.15, 8, 8);

  const beamGeo = new THREE.ConeGeometry(34, 250, 18, 1, true);
  beamGeo.translate(0, -125, 0);
  beamGeo.rotateZ(Math.PI / 2);
  disposablesGeo.push(towerGeo, towerCrownGeo, turretBaseGeo, turretHeadGeo, barrelGeo, beaconGeo, beamGeo);

  const cornerCoords: [number, number][] = [
    [frontDir * (BASE_HALF_W - 2), -(BASE_HALF_D - 2)],
    [frontDir * (BASE_HALF_W - 2), BASE_HALF_D - 2],
    [-frontDir * (BASE_HALF_W - 2), -(BASE_HALF_D - 2)],
    [-frontDir * (BASE_HALF_W - 2), BASE_HALF_D - 2],
  ];

  cornerCoords.forEach(([tx, tz], idx) => {
    const tower = new THREE.Mesh(towerGeo, stoneMat);
    tower.position.set(tx, 11, tz);
    tower.castShadow = true;
    tower.receiveShadow = true;
    citadelGroup.add(tower);

    const crown = new THREE.Mesh(towerCrownGeo, trimStoneMat);
    crown.position.set(tx, 23.0, tz);
    crown.castShadow = true;
    citadelGroup.add(crown);

    const beacon = new THREE.Mesh(beaconGeo, beaconMat);
    beacon.position.set(tx, 28.0, tz);
    citadelGroup.add(beacon);
    beaconLights.push(beacon);

    if (idx < 2) {
      const tb = new THREE.Mesh(turretBaseGeo, darkMetalMat);
      tb.position.set(tx, 25.0, tz);
      citadelGroup.add(tb);

      const head = new THREE.Group();
      head.position.set(tx, 26.8, tz);
      head.rotation.y = isRed ? 0 : Math.PI;
      head.add(new THREE.Mesh(turretHeadGeo, darkMetalMat));
      const barrel = new THREE.Mesh(barrelGeo, darkMetalMat);
      barrel.position.set(4.6, 0.25, 0);
      head.add(barrel);

      const searchlight = new THREE.Mesh(beamGeo, beamMat);
      searchlight.position.set(2.4, 0.5, 0);
      searchlight.rotation.z = -0.15;
      head.add(searchlight);
      citadelGroup.add(head);

      turrets.push({
        team,
        worldPos: new THREE.Vector3(baseX + tx, 26.8, tz),
        turretHead: head,
        barrel,
        searchlightBeam: searchlight,
        hp: 3000,
        maxHp: 3000,
        cooldown: 0.3,
      });
    }
  });

  // Grand Command HQ Keep + Waving Banner + Twin Radars
  const keepX = -frontDir * 12;
  const keepGeo = new THREE.BoxGeometry(36, 22, 42);
  const keepMesh = new THREE.Mesh(keepGeo, stoneMat);
  keepMesh.position.set(keepX, 11, 0);
  keepMesh.castShadow = true;
  keepMesh.receiveShadow = true;
  citadelGroup.add(keepMesh);
  disposablesGeo.push(keepGeo);

  const keepRoofGeo = new THREE.BoxGeometry(39, 2.8, 45);
  const keepRoof = new THREE.Mesh(keepRoofGeo, trimStoneMat);
  keepRoof.position.set(keepX, 23.2, 0);
  keepRoof.castShadow = true;
  citadelGroup.add(keepRoof);
  disposablesGeo.push(keepRoofGeo);

  const winGeo = new THREE.BoxGeometry(0.6, 3.0, 6.2);
  disposablesGeo.push(winGeo);
  for (const wz of [-11, 0, 11]) {
    const w = new THREE.Mesh(winGeo, winMat);
    w.position.set(keepX + frontDir * 18.2, 15.5, wz);
    citadelGroup.add(w);
  }

  const poleGeo = new THREE.CylinderGeometry(0.36, 0.48, 22, 6);
  const pole = new THREE.Mesh(poleGeo, darkMetalMat);
  pole.position.set(keepX, 34, 0);
  citadelGroup.add(pole);
  disposablesGeo.push(poleGeo);

  const flagGeo = new THREE.PlaneGeometry(18, 9.2, 10, 2);
  flagGeo.translate(9, 0, 0);
  const flagMesh = new THREE.Mesh(flagGeo, flagMat);
  flagMesh.position.set(keepX, 40, 0);
  citadelGroup.add(flagMesh);
  disposablesGeo.push(flagGeo);

  const radPedGeo = new THREE.CylinderGeometry(1.4, 2.0, 4.4, 8);
  const dishGeo = new THREE.BoxGeometry(0.8, 3.8, 9.2);
  disposablesGeo.push(radPedGeo, dishGeo);
  for (const rz of [-12, 12]) {
    const rd = new THREE.Group();
    rd.position.set(keepX - frontDir * 6, 27.6, rz);
    const ped = new THREE.Mesh(radPedGeo, darkMetalMat);
    ped.position.y = -2.2;
    rd.add(ped);
    const dish = new THREE.Mesh(dishGeo, concreteMat);
    dish.rotation.z = 0.34;
    rd.add(dish);
    citadelGroup.add(rd);
    radarDishes.push(rd);
  }

  // =========================================================================
  // 2. SEPARATE INFANTRY & RPG BARRACKS BASE (±420, -148)
  // =========================================================================
  const bk = coords.barracks;
  const bkGroup = new THREE.Group();
  bkGroup.position.set(bk.x, 0, bk.z);
  group.add(bkGroup);

  const bkPadGeo = new THREE.BoxGeometry(78, 0.5, 68);
  const bkPad = new THREE.Mesh(bkPadGeo, courtyardMat);
  bkPad.position.y = 0.25;
  bkPad.receiveShadow = true;
  bkGroup.add(bkPad);
  disposablesGeo.push(bkPadGeo);

  const tentGeo = new THREE.BoxGeometry(28, 7.6, 14);
  const tentRoofGeo = new THREE.CylinderGeometry(7.2, 7.2, 28, 8, 1, false, 0, Math.PI);
  tentRoofGeo.rotateZ(Math.PI / 2);
  tentRoofGeo.rotateX(-Math.PI / 2);
  disposablesGeo.push(tentGeo, tentRoofGeo);
  for (const tz of [-17, 17]) {
    const tb = new THREE.Mesh(tentGeo, tentMat);
    tb.position.set(-frontDir * 12, 4.1, tz);
    tb.castShadow = true;
    tb.receiveShadow = true;
    bkGroup.add(tb);
    const roof = new THREE.Mesh(tentRoofGeo, trimStoneMat);
    roof.position.set(-frontDir * 12, 7.8, tz);
    bkGroup.add(roof);
  }

  // Sandbag perimeter wall facing front
  const bkWallGeo = new THREE.BoxGeometry(3.2, 2.8, 22);
  disposablesGeo.push(bkWallGeo);
  for (const sz of [-20, 20]) {
    const w = new THREE.Mesh(bkWallGeo, sandbagMat);
    w.position.set(frontDir * 35, 1.6, sz);
    w.castShadow = true;
    bkGroup.add(w);
  }
  const bkBeacon = new THREE.Mesh(beaconGeo, beaconMat);
  bkBeacon.position.set(frontDir * 24, 12, -26);
  bkGroup.add(bkBeacon);
  beaconLights.push(bkBeacon);

  const barracksGlowRing = makeGlowRing(12, 14.5, bk.x + frontDir * 20, 0.58, bk.z);
  const bkHitGeo = new THREE.BoxGeometry(72, 14, 62);
  const bkHitMat = new THREE.MeshBasicMaterial({ visible: false });
  const barracksHitMesh = new THREE.Mesh(bkHitGeo, bkHitMat);
  barracksHitMesh.position.set(bk.x, 7, bk.z);
  barracksHitMesh.userData = { action: 'spawn_infantry', team };
  group.add(barracksHitMesh);
  disposablesGeo.push(bkHitGeo);
  disposablesMat.push(bkHitMat);

  // =========================================================================
  // 3. SEPARATE ARMOR & TANK DEPOT (±415, +148)
  // =========================================================================
  const ad = coords.armorDepot;
  const adGroup = new THREE.Group();
  adGroup.position.set(ad.x, 0, ad.z);
  group.add(adGroup);

  const adPadGeo = new THREE.BoxGeometry(84, 0.55, 74);
  const adPad = new THREE.Mesh(adPadGeo, concreteMat);
  adPad.position.y = 0.27;
  adPad.receiveShadow = true;
  adGroup.add(adPad);
  disposablesGeo.push(adPadGeo);

  // Dual Heavy Tank Garage Hangars with Open Dark Bays facing the battlefield
  const hangarGeo = new THREE.BoxGeometry(34, 11.5, 22);
  const bayGeo = new THREE.BoxGeometry(1.4, 8.6, 15.5);
  disposablesGeo.push(hangarGeo, bayGeo);
  for (const hz of [-17, 17]) {
    const h = new THREE.Mesh(hangarGeo, stoneMat);
    h.position.set(-frontDir * 18, 6.0, hz);
    h.castShadow = true;
    h.receiveShadow = true;
    adGroup.add(h);

    const bay = new THREE.Mesh(bayGeo, hangarBayMat);
    bay.position.set(-frontDir * 0.8, 4.6, hz);
    adGroup.add(bay);
  }
  const adSiloGeo = new THREE.CylinderGeometry(4.2, 4.2, 11.5, 12);
  disposablesGeo.push(adSiloGeo);
  const adSilo = new THREE.Mesh(adSiloGeo, trimStoneMat);
  adSilo.position.set(-frontDir * 24, 6.0, -32);
  adSilo.castShadow = true;
  adGroup.add(adSilo);

  const armorGlowRing = makeGlowRing(14, 16.5, ad.x + frontDir * 22, 0.62, ad.z);
  const adHitGeo = new THREE.BoxGeometry(80, 16, 70);
  const adHitMat = new THREE.MeshBasicMaterial({ visible: false });
  const armorHitMesh = new THREE.Mesh(adHitGeo, adHitMat);
  armorHitMesh.position.set(ad.x, 8, ad.z);
  armorHitMesh.userData = { action: 'spawn_armor', team };
  group.add(armorHitMesh);
  disposablesGeo.push(adHitGeo);
  disposablesMat.push(adHitMat);

  // =========================================================================
  // 4. SEPARATE ARTILLERY MLRS & SAM FIRE BASE (±505, +265)
  // =========================================================================
  const fb = coords.fireBase;
  const fbGroup = new THREE.Group();
  fbGroup.position.set(fb.x, 0, fb.z);
  group.add(fbGroup);

  const fbPadGeo = new THREE.BoxGeometry(92, 0.55, 72);
  const fbPad = new THREE.Mesh(fbPadGeo, courtyardMat);
  fbPad.position.y = 0.27;
  fbPad.receiveShadow = true;
  fbGroup.add(fbPad);
  disposablesGeo.push(fbPadGeo);

  // Protective revetment walls & ammo bunker + long-range fire-control radar!
  const bunkerAmmoGeo = new THREE.BoxGeometry(22, 7.2, 18);
  const ammoBunker = new THREE.Mesh(bunkerAmmoGeo, stoneMat);
  ammoBunker.position.set(-frontDir * 22, 3.8, -14);
  ammoBunker.castShadow = true;
  fbGroup.add(ammoBunker);
  disposablesGeo.push(bunkerAmmoGeo);

  const fbRadar = new THREE.Group();
  fbRadar.position.set(-frontDir * 22, 11.2, 16);
  const fbPed = new THREE.Mesh(radPedGeo, darkMetalMat);
  fbPed.position.y = -3.6;
  const fbDish = new THREE.Mesh(dishGeo, concreteMat);
  fbDish.rotation.z = 0.3;
  fbRadar.add(fbPed, fbDish);
  fbGroup.add(fbRadar);
  radarDishes.push(fbRadar);

  const revetGeo = new THREE.RingGeometry(12, 16, 16);
  revetGeo.rotateX(-Math.PI / 2);
  disposablesGeo.push(revetGeo);
  for (const rz of [-14, 14]) {
    const rev = new THREE.Mesh(revetGeo, sandbagMat);
    rev.position.set(frontDir * 16, 0.72, rz);
    fbGroup.add(rev);
  }

  const fireBaseGlowRing = makeGlowRing(14, 16.5, fb.x + frontDir * 16, 0.62, fb.z);
  const fbHitGeo = new THREE.BoxGeometry(88, 16, 68);
  const fbHitMat = new THREE.MeshBasicMaterial({ visible: false });
  const fireBaseHitMesh = new THREE.Mesh(fbHitGeo, fbHitMat);
  fireBaseHitMesh.position.set(fb.x, 8, fb.z);
  fireBaseHitMesh.userData = { action: 'spawn_artillery', team };
  group.add(fireBaseHitMesh);
  disposablesGeo.push(fbHitGeo);
  disposablesMat.push(fbHitMat);

  // =========================================================================
  // 5. FULL SEPARATED AIRBASE: 196m RUNWAY + ATC TOWER + DUAL 'H' HELIPADS!
  // =========================================================================
  const ab = coords.airbase;
  const abGroup = new THREE.Group();
  abGroup.position.set(ab.x, 0, ab.z);
  group.add(abGroup);

  // Massive 240m Asphalt Runway Apron
  const rwyGeo = new THREE.PlaneGeometry(240, 34);
  rwyGeo.rotateX(-Math.PI / 2);
  const rwy = new THREE.Mesh(rwyGeo, runwayMat);
  rwy.position.set(0, 0.58, -14);
  rwy.receiveShadow = true;
  abGroup.add(rwy);
  disposablesGeo.push(rwyGeo);

  // Glowing Runway Edge Lights
  const rwyLightGeo = new THREE.BoxGeometry(0.95, 0.95, 0.95);
  disposablesGeo.push(rwyLightGeo);
  for (let rx = -114; rx <= 114; rx += 22.8) {
    for (const rz of [-32, 4]) {
      const l = new THREE.Mesh(rwyLightGeo, runwayLightMat);
      l.position.set(rx, 0.85, rz);
      abGroup.add(l);
    }
  }

  // Monumental Rear Army Staging Yard Apron (houses organized battalions of thousands!)
  const sy = coords.stagingYard;
  const syPadGeo = new THREE.BoxGeometry(360, 0.48, 490);
  const syPad = new THREE.Mesh(syPadGeo, courtyardMat);
  syPad.position.set(sy.x, 0.24, sy.z);
  syPad.receiveShadow = true;
  group.add(syPad);
  disposablesGeo.push(syPadGeo);

  const syBorderMat = new THREE.MeshBasicMaterial({
    color: teamGlowHex,
    transparent: true,
    opacity: 0.38,
  });
  const syDivGeo = new THREE.BoxGeometry(342, 0.12, 2.2);
  disposablesGeo.push(syDivGeo);
  disposablesMat.push(syBorderMat);
  for (const dz of [-235, -80, 80, 235]) {
    const div = new THREE.Mesh(syDivGeo, syBorderMat);
    div.position.set(sy.x, 0.54, sy.z + dz);
    group.add(div);
  }

  // Fighter Jet Hangar & Air Traffic Control Tower
  const jetHangarGeo = new THREE.BoxGeometry(36, 13.5, 28);
  const jetHangar = new THREE.Mesh(jetHangarGeo, trimStoneMat);
  jetHangar.position.set(-frontDir * 30, 7.0, 26);
  jetHangar.castShadow = true;
  jetHangar.receiveShadow = true;
  abGroup.add(jetHangar);
  disposablesGeo.push(jetHangarGeo);

  const atcShaftGeo = new THREE.BoxGeometry(9.5, 24, 9.5);
  const atcDeckGeo = new THREE.BoxGeometry(14.5, 6.2, 14.5);
  disposablesGeo.push(atcShaftGeo, atcDeckGeo);
  const atcShaft = new THREE.Mesh(atcShaftGeo, concreteMat);
  atcShaft.position.set(-frontDir * 68, 12.2, 22);
  atcShaft.castShadow = true;
  abGroup.add(atcShaft);
  const atcGlass = new THREE.Mesh(atcDeckGeo, glassTowerMat);
  atcGlass.position.set(-frontDir * 68, 26.5, 22);
  abGroup.add(atcGlass);
  const atcBeacon = new THREE.Mesh(beaconGeo, beaconMat);
  atcBeacon.position.set(-frontDir * 68, 31.5, 22);
  abGroup.add(atcBeacon);
  beaconLights.push(atcBeacon);

  // Dual Interactive 'H' Helipads right on the Airbase Apron!
  const helipadCenters: THREE.Vector3[] = [];
  const helipadHitMeshes: THREE.Mesh[] = [];
  const helipadGlowRings: THREE.Mesh[] = [];

  const padBaseGeo = new THREE.BoxGeometry(36, 0.9, 36);
  const padTopGeo = new THREE.PlaneGeometry(33, 33);
  padTopGeo.rotateX(-Math.PI / 2);
  const padLightGeo = new THREE.CylinderGeometry(0.6, 0.75, 0.9, 8);
  const heliHitGeo = new THREE.BoxGeometry(36, 7.0, 36);
  const heliHitMat = new THREE.MeshBasicMaterial({ visible: false });
  const padTopMat = new THREE.MeshStandardMaterial({
    map: isRed ? textures.helipadRed : textures.helipadBlue,
    roughness: 0.78,
    metalness: 0.08,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });

  disposablesGeo.push(padBaseGeo, padTopGeo, padLightGeo, heliHitGeo);
  disposablesMat.push(heliHitMat, padTopMat);

  coords.helipads.forEach((padWorld, pIdx) => {
    const padBase = new THREE.Mesh(padBaseGeo, concreteMat);
    padBase.position.set(padWorld.x, 0.45, padWorld.z);
    padBase.receiveShadow = true;
    group.add(padBase);

    const padTop = new THREE.Mesh(padTopGeo, padTopMat);
    padTop.position.set(padWorld.x, 0.94, padWorld.z);
    padTop.receiveShadow = true;
    group.add(padTop);

    const pRing = makeGlowRing(17.4, 19.6, padWorld.x, 0.98, padWorld.z);
    helipadGlowRings.push(pRing);

    for (const cx of [-16, 16]) {
      for (const cz of [-16, 16]) {
        const pl = new THREE.Mesh(padLightGeo, beaconMat);
        pl.position.set(padWorld.x + cx, 1.15, padWorld.z + cz);
        group.add(pl);
        beaconLights.push(pl);
      }
    }

    const hit = new THREE.Mesh(heliHitGeo, heliHitMat);
    hit.position.set(padWorld.x, 3.5, padWorld.z);
    hit.userData = { action: 'spawn_heli', team, padIndex: pIdx };
    group.add(hit);
    helipadHitMeshes.push(hit);
    helipadCenters.push(padWorld.clone());
  });

  return {
    team,
    group,
    center: coords.citadel.clone(),
    barracksSpawnPos: new THREE.Vector3(bk.x + frontDir * 34, 0.52, bk.z),
    armorSpawnPos: new THREE.Vector3(ad.x + frontDir * 38, 0.56, ad.z),
    fireBaseSpawnPos: new THREE.Vector3(fb.x + frontDir * 16, 0.58, fb.z),
    runwayStartPos: new THREE.Vector3(ab.x - frontDir * 82, 16, ab.z - 14),
    helipadCenters,
    helipadHitMeshes,
    helipadGlowRings,
    gateHitMesh,
    gateGlowRing,
    barracksHitMesh,
    barracksGlowRing,
    armorHitMesh,
    armorGlowRing,
    fireBaseHitMesh,
    fireBaseGlowRing,
    radarDishes,
    flagMesh,
    beaconLights,
    turrets,
    dispose: () => {
      disposablesGeo.forEach((g) => g.dispose());
      disposablesMat.forEach((m) => m.dispose());
    },
  };
}

export function buildMidfieldStructures(
  mapId: MapId,
  textures: TextureBundle
): { group: THREE.Group; list: DestructibleStructure3D[]; dispose: () => void } {
  const group = new THREE.Group();
  const list: DestructibleStructure3D[] = [];
  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];

  const stoneMat = new THREE.MeshStandardMaterial({
    map: textures.stoneNeutral,
    bumpMap: textures.stoneBump,
    bumpScale: 0.35,
    roughness: 0.88,
  });
  const concreteMat = new THREE.MeshStandardMaterial({
    map: textures.concrete,
    roughness: 0.9,
  });
  const sandbagMat = new THREE.MeshStandardMaterial({
    map: textures.sandbag,
    bumpMap: textures.sandbagBump,
    bumpScale: 0.35,
    roughness: 0.95,
  });
  const rubbleMat = new THREE.MeshStandardMaterial({
    color: 0x3f3c38,
    roughness: 0.98,
    flatShading: true,
  });
  mats.push(stoneMat, concreteMat, sandbagMat, rubbleMat);

  const bunkerGeo = new THREE.BoxGeometry(18, 7.2, 12.5);
  const depotGeo = new THREE.BoxGeometry(24, 10.5, 17);
  const towerGeo = new THREE.BoxGeometry(9.5, 17, 9.5);
  const bagGeo = new THREE.BoxGeometry(22, 3.2, 4.4);
  const rubbleGeo = new THREE.DodecahedronGeometry(4.4, 0);
  geos.push(bunkerGeo, depotGeo, towerGeo, bagGeo, rubbleGeo);

  const defs: { x: number; z: number; rot: number; kind: DestructibleStructure3D['kind'] }[] = [
    // West sector outposts
    { x: -290, z: -135, rot: 0.14, kind: 'bunker' },
    { x: -265, z: -48, rot: 0.08, kind: 'sandbag' },
    { x: -265, z: 48, rot: -0.08, kind: 'sandbag' },
    { x: -290, z: 135, rot: -0.14, kind: 'bunker' },
    { x: -215, z: -78, rot: 0.2, kind: 'watchtower' },
    { x: -215, z: 78, rot: -0.2, kind: 'watchtower' },
    // Midfield contested valley villages & depots
    { x: -115, z: -85, rot: 0.08, kind: 'depot' },
    { x: -115, z: 85, rot: -0.1, kind: 'ruin' },
    { x: 125, z: -85, rot: 0.06, kind: 'ruin' },
    { x: 125, z: 85, rot: -0.08, kind: 'depot' },
    // East sector outposts
    { x: 215, z: -78, rot: -0.2, kind: 'watchtower' },
    { x: 215, z: 78, rot: 0.2, kind: 'watchtower' },
    { x: 290, z: -135, rot: -0.14, kind: 'bunker' },
    { x: 265, z: -48, rot: -0.08, kind: 'sandbag' },
    { x: 265, z: 48, rot: 0.08, kind: 'sandbag' },
    { x: 290, z: 135, rot: 0.14, kind: 'bunker' },
  ];

  defs.forEach((d, idx) => {
    if (isPointInRiver(d.x, d.z, mapId)) return;
    const y = groundHeightAt(d.x, d.z, mapId);
    const holder = new THREE.Group();
    holder.position.set(d.x, y, d.z);
    holder.rotation.y = d.rot;

    const intact = new THREE.Group();
    if (d.kind === 'depot' || d.kind === 'ruin') {
      const m = new THREE.Mesh(depotGeo, stoneMat);
      m.position.y = 5.25;
      m.castShadow = true;
      m.receiveShadow = true;
      intact.add(m);
      const roofGeo = new THREE.BoxGeometry(25.5, 1.3, 18.5);
      geos.push(roofGeo);
      const roof = new THREE.Mesh(roofGeo, concreteMat);
      roof.position.y = 10.6;
      roof.castShadow = true;
      intact.add(roof);
    } else if (d.kind === 'bunker') {
      const m = new THREE.Mesh(bunkerGeo, concreteMat);
      m.position.y = 3.6;
      m.castShadow = true;
      m.receiveShadow = true;
      intact.add(m);
    } else if (d.kind === 'watchtower') {
      const m = new THREE.Mesh(towerGeo, stoneMat);
      m.position.y = 8.5;
      m.castShadow = true;
      m.receiveShadow = true;
      intact.add(m);
    } else {
      const m = new THREE.Mesh(bagGeo, sandbagMat);
      m.position.y = 1.6;
      m.castShadow = true;
      m.receiveShadow = true;
      intact.add(m);
    }
    holder.add(intact);

    const rubble = new THREE.Group();
    rubble.visible = false;
    for (let r = 0; r < 6; r++) {
      const chunk = new THREE.Mesh(rubbleGeo, rubbleMat);
      chunk.position.set((r - 2.5) * 3.0, 0.9 + (r % 2) * 0.8, ((r % 3) - 1) * 2.4);
      chunk.scale.set(0.8 + (r % 2) * 0.45, 0.45 + (r % 3) * 0.25, 0.9);
      chunk.castShadow = true;
      chunk.receiveShadow = true;
      rubble.add(chunk);
    }
    holder.add(rubble);
    group.add(holder);

    const maxHp = d.kind === 'depot' ? 1100 : d.kind === 'bunker' ? 900 : d.kind === 'ruin' ? 780 : 540;
    list.push({
      id: idx + 1,
      group: holder,
      intactMesh: intact,
      rubbleMesh: rubble,
      x: d.x,
      y,
      z: d.z,
      radius: d.kind === 'depot' ? 12.5 : 9.0,
      hp: maxHp,
      maxHp,
      destroyed: false,
      kind: d.kind,
    });
  });

  return {
    group,
    list,
    dispose: () => {
      geos.forEach((g) => g.dispose());
      mats.forEach((m) => m.dispose());
    },
  };
}
