import {
  BLUE_BASE_POS,
  GamePhase,
  LightingMode,
  MAP_CATALOG,
  MapId,
  MapStructure,
  RED_BASE_POS,
  Team,
  UnitType,
  WORLD_HEIGHT,
  WORLD_WIDTH,
} from './types';

export interface RenderUnit {
  id: number;
  team: Team;
  type: UnitType;
  x: number;
  y: number;
  vx: number;
  vy: number;
  bodyAngle: number;
  turretAngle: number;
  hp: number;
  maxHp: number;
  airUnit: boolean;
  recoil: number;
  flashTimer: number;
  walkPhase: number;
  rotorAngle: number;
  sender: string;
  senderTimer: number;
  veteranRank: number;
}

export interface RenderTurret {
  team: Team;
  x: number;
  y: number;
  angle: number;
  hp: number;
  maxHp: number;
  recoil: number;
  flashTimer: number;
  alive: boolean;
}

export interface RenderWreck {
  x: number;
  y: number;
  angle: number;
  type: UnitType;
  team: Team;
  life: number;
  maxLife: number;
}

export interface RenderProjectile {
  team: Team;
  kind: 'bullet' | 'shell' | 'rocket' | 'rpg' | 'sam' | 'bomb' | 'artillery';
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  tx: number;
  ty: number;
  fallProgress?: number;
}

export interface RenderParticle {
  kind:
    | 'smoke'
    | 'fire'
    | 'spark'
    | 'debris'
    | 'ring'
    | 'water_ring'
    | 'water_spray'
    | 'muzzle'
    | 'flash'
    | 'dust'
    | 'flare'
    | 'text';
  x: number;
  y: number;
  size: number;
  endSize: number;
  life: number;
  maxLife: number;
  color: string;
  alpha: number;
  rotation: number;
  text?: string;
}

export interface RenderFrameState {
  mapId: MapId;
  lightingMode: LightingMode;
  mapImage: HTMLImageElement | null;
  mapLoaded: boolean;
  scorchCanvas: HTMLCanvasElement;
  time: number;
  radarAngle: number;
  shakeIntensity: number;
  phase: GamePhase;
  desperateTeam: Team | null;
  redBaseHp: number;
  blueBaseHp: number;
  baseMaxHp: number;
  showSenderNames: boolean;
  structures: MapStructure[];
  wrecks: RenderWreck[];
  turrets: RenderTurret[];
  units: RenderUnit[];
  projectiles: RenderProjectile[];
  particles: RenderParticle[];
}

export function renderBattlefieldFrame(
  ctx: CanvasRenderingContext2D,
  targetW: number,
  targetH: number,
  state: RenderFrameState
): void {
  const mapMeta = MAP_CATALOG[state.mapId];
  const isNight = state.lightingMode === 'night';

  ctx.save();
  ctx.scale(targetW / WORLD_WIDTH, targetH / WORLD_HEIGHT);

  // Camera shake on heavy artillery, building collapse & jet strikes
  if (state.shakeIntensity > 0.25) {
    const sx = (Math.random() - 0.5) * state.shakeIntensity * 2.2;
    const sy = (Math.random() - 0.5) * state.shakeIntensity * 2.2;
    ctx.translate(sx, sy);
  }

  // 1) Photorealistic wide aerial satellite warzone terrain
  if (state.mapLoaded && state.mapImage) {
    ctx.drawImage(state.mapImage, 0, 0, WORLD_WIDTH, WORLD_HEIGHT);
  } else {
    ctx.fillStyle = '#202621';
    ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);
  }

  // Tactical contrast grade
  ctx.fillStyle = mapMeta.ambientTint;
  ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

  // 2) Persistent blast craters, scorch scars & armored tread marks
  ctx.drawImage(state.scorchCanvas, 0, 0);

  // Subtle drifting cloud shadow (day mode only)
  if (!isNight) {
    const cloudX = ((state.time * 26) % (WORLD_WIDTH + 900)) - 450;
    const cloudGrad = ctx.createRadialGradient(cloudX, 380, 90, cloudX, 380, 580);
    cloudGrad.addColorStop(0, 'rgba(6, 10, 12, 0.20)');
    cloudGrad.addColorStop(1, 'rgba(6, 10, 12, 0)');
    ctx.fillStyle = cloudGrad;
    ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);
  }

  // Faint frontline dashed marker
  ctx.save();
  ctx.strokeStyle = isNight ? 'rgba(251, 191, 36, 0.22)' : 'rgba(245, 158, 11, 0.14)';
  ctx.setLineDash([12, 16]);
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(WORLD_WIDTH * 0.5, 24);
  ctx.lineTo(WORLD_WIDTH * 0.5, WORLD_HEIGHT - 24);
  ctx.stroke();
  ctx.restore();

  // 3) Destructible midfield fortified buildings & ruins
  for (const s of state.structures) {
    drawMapStructure(ctx, s, state.time);
  }

  // 4) Persistent burning vehicle wrecks
  for (const w of state.wrecks) {
    drawWreck(ctx, w, state.time);
  }

  // 5) Mega Military FOB Command Compounds
  drawMilitaryCompound(ctx, 'red', RED_BASE_POS.x, RED_BASE_POS.y, state.redBaseHp, state.baseMaxHp, state);
  drawMilitaryCompound(ctx, 'blue', BLUE_BASE_POS.x, BLUE_BASE_POS.y, state.blueBaseHp, state.baseMaxHp, state);

  // 6) Fortified Perimeter Turret Bunkers
  for (const t of state.turrets) {
    drawTurretBunker(ctx, t);
  }

  // 7) Ground Units (clean layering: infantry -> rpg -> sam -> artillery -> apc -> tank)
  for (const u of state.units) if (u.type === 'infantry') drawInfantry(ctx, u);
  for (const u of state.units) if (u.type === 'rpg') drawRpgTrooper(ctx, u);
  for (const u of state.units) if (u.type === 'sam') drawSamTruck(ctx, u, state.radarAngle);
  for (const u of state.units) if (u.type === 'artillery') drawMlrsTruck(ctx, u);
  for (const u of state.units) if (u.type === 'apc') drawAPC(ctx, u);
  for (const u of state.units) if (u.type === 'tank') drawTank(ctx, u);

  // 8) Projectiles, Tracers, RPG/SAM/MLRS Missiles & Falling Bombs
  drawProjectiles(ctx, state.projectiles);

  // 9) Ground Particles (dust, water spray, rings, fire, debris, smoke)
  drawParticles(ctx, state.particles, false);

  // 10) Night Battle Cinematic Veil + Glowing Searchlights & Headlight Cones!
  if (isNight) {
    drawNightAtmosphere(ctx, state);
  }

  // 11) Air Units (helicopters & stealth jets soaring cleanly above smoke/night)
  for (const u of state.units) if (u.type === 'heli') drawHelicopter(ctx, u, state.time);
  for (const u of state.units) if (u.type === 'jet') drawFighterJet(ctx, u, state.time);

  // 12) Top-layer bright flash halos, flares & floating text
  drawParticles(ctx, state.particles, true);

  // 13) Sender Username Labels
  if (state.showSenderNames) {
    drawSenderLabels(ctx, state.units);
  }

  // 14) Subtle cinematic atmospheric vignette
  if (!isNight) {
    const sunGrad = ctx.createLinearGradient(0, 0, WORLD_WIDTH, WORLD_HEIGHT);
    sunGrad.addColorStop(0, 'rgba(255, 226, 180, 0.05)');
    sunGrad.addColorStop(0.5, 'rgba(0,0,0,0)');
    sunGrad.addColorStop(1, 'rgba(12, 20, 32, 0.14)');
    ctx.fillStyle = sunGrad;
    ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);
  }

  const vig = ctx.createRadialGradient(
    WORLD_WIDTH / 2,
    WORLD_HEIGHT / 2,
    WORLD_WIDTH * 0.35,
    WORLD_WIDTH / 2,
    WORLD_HEIGHT / 2,
    WORLD_WIDTH * 0.65
  );
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, isNight ? 'rgba(2,4,10,0.62)' : 'rgba(4,7,9,0.50)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

  ctx.restore();
}

function drawNightAtmosphere(ctx: CanvasRenderingContext2D, state: RenderFrameState): void {
  // Deep tactical night-blue veil
  ctx.save();
  ctx.fillStyle = 'rgba(4, 10, 24, 0.56)';
  ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

  // Additive glowing lights
  ctx.globalCompositeOperation = 'screen';

  // Sweeping base searchlights
  const drawSearchlight = (bx: number, by: number, baseAngle: number, color: string) => {
    const sweep = baseAngle + Math.sin(state.time * 0.9 + bx * 0.01) * 0.48;
    ctx.save();
    ctx.translate(bx, by);
    ctx.rotate(sweep);
    const grad = ctx.createLinearGradient(0, 0, 520, 0);
    grad.addColorStop(0, color);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(520, -105);
    ctx.lineTo(520, 105);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };

  drawSearchlight(RED_BASE_POS.x + 85, RED_BASE_POS.y - 160, 0.15, 'rgba(255, 225, 190, 0.28)');
  drawSearchlight(RED_BASE_POS.x + 85, RED_BASE_POS.y + 160, -0.15, 'rgba(255, 160, 140, 0.24)');
  drawSearchlight(BLUE_BASE_POS.x - 85, BLUE_BASE_POS.y - 160, Math.PI - 0.15, 'rgba(200, 230, 255, 0.28)');
  drawSearchlight(BLUE_BASE_POS.x - 85, BLUE_BASE_POS.y + 160, Math.PI + 0.15, 'rgba(130, 195, 255, 0.24)');

  // Armored vehicle headlight cones
  for (const u of state.units) {
    if (u.type === 'tank' || u.type === 'apc' || u.type === 'sam' || u.type === 'artillery') {
      ctx.save();
      ctx.translate(u.x, u.y);
      ctx.rotate(u.bodyAngle);
      const grad = ctx.createLinearGradient(20, 0, 140, 0);
      grad.addColorStop(0, 'rgba(254, 249, 195, 0.28)');
      grad.addColorStop(1, 'rgba(254, 249, 195, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(20, -10);
      ctx.lineTo(140, -44);
      ctx.lineTo(140, 44);
      ctx.lineTo(20, 10);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  // Flickering orange fire glow around burning wrecks
  for (const w of state.wrecks) {
    const r = 68 + Math.sin(state.time * 16 + w.x) * 14;
    const g = ctx.createRadialGradient(w.x, w.y, 4, w.x, w.y, r);
    g.addColorStop(0, 'rgba(251, 146, 60, 0.45)');
    g.addColorStop(1, 'rgba(251, 146, 60, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(w.x, w.y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

function drawMapStructure(ctx: CanvasRenderingContext2D, s: MapStructure, time: number): void {
  ctx.save();
  ctx.translate(s.x, s.y);
  ctx.rotate(s.angle);

  if (s.destroyed) {
    // Smoldering blackened rubble pile
    ctx.fillStyle = 'rgba(12, 11, 10, 0.72)';
    ctx.beginPath();
    ctx.ellipse(0, 0, s.w * 0.56, s.h * 0.58, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#3b3733';
    for (let i = -2; i <= 2; i++) {
      ctx.fillRect(i * (s.w * 0.16) - 6, ((i * 7) % 9) - 4, 12, 8);
    }
    ctx.fillStyle = `rgba(249, 115, 22, ${0.22 + 0.12 * Math.sin(time * 9 + s.id)})`;
    ctx.beginPath();
    ctx.arc(0, 0, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  const ratio = s.hp / s.maxHp;

  // Ground shadow
  ctx.fillStyle = 'rgba(0,0,0,0.40)';
  ctx.fillRect(-s.w / 2 + 6, -s.h / 2 + 7, s.w, s.h);

  if (s.kind === 'sandbag') {
    ctx.fillStyle = '#9f9174';
    ctx.strokeStyle = '#473f31';
    ctx.lineWidth = 1.6;
    const bags = 6;
    const bw = s.w / bags;
    for (let i = 0; i < bags; i++) {
      ctx.beginPath();
      ctx.roundRect(-s.w / 2 + i * bw + 1, -s.h / 2, bw - 2, s.h, 5);
      ctx.fill();
      ctx.stroke();
    }
  } else if (s.kind === 'bunker') {
    ctx.fillStyle = '#5e635d';
    ctx.strokeStyle = '#252926';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.roundRect(-s.w / 2, -s.h / 2, s.w, s.h, 5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#464b46';
    ctx.fillRect(-s.w / 2 + 7, -s.h / 2 + 6, s.w - 14, s.h - 12);
    ctx.fillStyle = '#141715';
    ctx.fillRect(-s.w / 2 + 10, -4, s.w - 20, 8);
  } else if (s.kind === 'depot') {
    ctx.fillStyle = '#505751';
    ctx.strokeStyle = '#232824';
    ctx.lineWidth = 2.4;
    ctx.fillRect(-s.w / 2, -s.h / 2, s.w, s.h);
    ctx.strokeRect(-s.w / 2, -s.h / 2, s.w, s.h);
    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.lineWidth = 1.8;
    for (let x = -s.w / 2 + 8; x < s.w / 2; x += 10) {
      ctx.beginPath();
      ctx.moveTo(x, -s.h / 2 + 2);
      ctx.lineTo(x, s.h / 2 - 2);
      ctx.stroke();
    }
  } else if (s.kind === 'watchtower') {
    ctx.fillStyle = '#4a4e47';
    ctx.strokeStyle = '#1e221d';
    ctx.lineWidth = 2.2;
    ctx.fillRect(-s.w / 2, -s.h / 2, s.w, s.h);
    ctx.strokeRect(-s.w / 2, -s.h / 2, s.w, s.h);
    ctx.fillStyle = '#242924';
    ctx.fillRect(-s.w / 2 + 7, -s.h / 2 + 7, s.w - 14, s.h - 14);
    ctx.fillStyle = '#9ca3af';
    ctx.fillRect(-4, -4, 8, 8);
  } else {
    ctx.strokeStyle = '#756f63';
    ctx.lineWidth = 6;
    ctx.strokeRect(-s.w / 2, -s.h / 2, s.w, s.h);
    ctx.fillStyle = 'rgba(18, 17, 15, 0.58)';
    ctx.fillRect(-s.w / 2 + 3, -s.h / 2 + 3, s.w - 6, s.h - 6);
    ctx.fillStyle = '#8b8374';
    ctx.fillRect(-14, -5, 16, 10);
  }

  // Visible damage cracks when under 65% HP
  if (ratio < 0.65) {
    ctx.strokeStyle = '#11100f';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-s.w * 0.25, -s.h * 0.2);
    ctx.lineTo(0, 2);
    ctx.lineTo(s.w * 0.2, -s.h * 0.15);
    ctx.stroke();
  }

  ctx.restore();

  if (ratio < 0.99) {
    ctx.fillStyle = 'rgba(0,0,0,0.7)';
    ctx.fillRect(s.x - 22, s.y - s.h / 2 - 12, 44, 4);
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(s.x - 21, s.y - s.h / 2 - 11, 42 * ratio, 2);
  }
}

function drawWreck(ctx: CanvasRenderingContext2D, w: RenderWreck, time: number): void {
  const fade = Math.max(0.15, Math.min(1, w.life / 4));
  ctx.save();
  ctx.globalAlpha = fade;
  ctx.translate(w.x, w.y);
  ctx.rotate(w.angle);

  const isBig = w.type === 'tank' || w.type === 'artillery' || w.type === 'sam';
  const hw = isBig ? 32 : 24;
  const hh = isBig ? 17 : 13;

  // Scorched hull footprint
  ctx.fillStyle = '#141312';
  ctx.strokeStyle = '#2d2926';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(-hw, -hh, hw * 2, hh * 2, 4);
  ctx.fill();
  ctx.stroke();

  // Twisted turret husk
  ctx.fillStyle = '#24211e';
  ctx.beginPath();
  ctx.arc(0, 0, isBig ? 12 : 8, 0, Math.PI * 2);
  ctx.fill();

  // Flickering fire ember on fresh wrecks
  if (w.life > w.maxLife * 0.35) {
    const r = 10 + Math.sin(time * 22 + w.x) * 4;
    ctx.fillStyle = '#f97316';
    ctx.beginPath();
    ctx.arc(3, -2, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fef08a';
    ctx.beginPath();
    ctx.arc(3, -2, r * 0.45, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

function drawMilitaryCompound(
  ctx: CanvasRenderingContext2D,
  team: Team,
  x: number,
  y: number,
  hp: number,
  maxHp: number,
  state: RenderFrameState
): void {
  const isRed = team === 'red';
  const dir = isRed ? 1 : -1;
  const primary = isRed ? '#dc2626' : '#2563eb';
  const soft = isRed ? '#fca5a5' : '#93c5fd';
  const hpRatio = Math.max(0, Math.min(1, hp / maxHp));
  const isDesperate = state.desperateTeam === team && state.phase === 'DESPERATE_DEFENSE';

  ctx.save();
  ctx.translate(x, y);

  if (isDesperate) {
    const pulse = 0.25 + 0.32 * Math.sin(state.time * 10);
    ctx.strokeStyle = `rgba(245, 158, 11, ${pulse})`;
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.roundRect(-142, -238, 284, 476, 24);
    ctx.stroke();
  }

  // Wide reinforced concrete FOB apron
  ctx.fillStyle = 'rgba(22, 26, 25, 0.78)';
  ctx.strokeStyle = 'rgba(135, 145, 140, 0.5)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.roundRect(-128, -224, 256, 448, 16);
  ctx.fill();
  ctx.stroke();

  // Heavy perimeter Hesco blast walls
  ctx.fillStyle = '#74776e';
  ctx.strokeStyle = '#252823';
  ctx.lineWidth = 2;
  ctx.fillRect(-dir * 126 - 9, -220, 18, 440);
  ctx.fillRect(-122, -224, 244, 15);
  ctx.fillRect(-122, 209, 244, 15);
  ctx.fillRect(dir * 118 - 9, -220, 18, 142);
  ctx.fillRect(dir * 118 - 9, 78, 18, 142);

  // Corner fortified watchtowers with blinking beacons
  for (const ty of [-216, 216]) {
    ctx.fillStyle = '#3a4146';
    ctx.fillRect(dir * 112 - 14, ty - 14, 28, 28);
    ctx.strokeStyle = primary;
    ctx.lineWidth = 2;
    ctx.strokeRect(dir * 112 - 14, ty - 14, 28, 28);
    const blink = Math.sin(state.time * 6 + ty) > 0.4;
    ctx.fillStyle = blink ? primary : '#1e293b';
    ctx.beginPath();
    ctx.arc(dir * 112, ty, 5, 0, Math.PI * 2);
    ctx.fill();
  }

  // Painted entry hazard gates
  ctx.fillStyle = primary;
  ctx.fillRect(dir * 118 - 5, -78, 10, 26);
  ctx.fillRect(dir * 118 - 5, 52, 10, 26);

  // Upper Helipad ("H")
  ctx.save();
  ctx.translate(-dir * 22, -138);
  ctx.fillStyle = '#2f3539';
  ctx.beginPath();
  ctx.arc(0, 0, 52, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#eab308';
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.arc(0, 0, 42, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#f8fafc';
  ctx.font = '800 34px "IBM Plex Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('H', 0, 1);
  ctx.restore();

  // Satellite comms dish array
  ctx.save();
  ctx.translate(dir * 60, -135);
  ctx.fillStyle = '#1f262b';
  ctx.fillRect(-20, -20, 40, 40);
  ctx.fillStyle = '#cbd5e1';
  ctx.beginPath();
  ctx.arc(0, 0, 13, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();

  // Lower Armored Fuel Silos & Ammo Depot
  ctx.save();
  ctx.translate(-dir * 32, 140);
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.fillRect(-48, -32, 100, 68);
  ctx.fillStyle = '#3f4742';
  ctx.strokeStyle = '#1f2421';
  ctx.lineWidth = 2;
  ctx.fillRect(-50, -34, 44, 68);
  ctx.strokeRect(-50, -34, 44, 68);
  // Twin fuel tanks
  ctx.fillStyle = '#cbd5e1';
  ctx.beginPath();
  ctx.arc(24, -14, 16, 0, Math.PI * 2);
  ctx.arc(24, 20, 16, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = primary;
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.restore();

  // Parked armored cargo truck inside compound
  ctx.save();
  ctx.translate(dir * 58, 138);
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.fillRect(-24, -11, 52, 26);
  ctx.fillStyle = '#4e5445';
  ctx.fillRect(-26, -13, 36, 24);
  ctx.fillStyle = '#34382e';
  ctx.fillRect(10, -11, 15, 20);
  ctx.restore();

  // Main Citadel Command HQ Bunker
  ctx.fillStyle = 'rgba(0,0,0,0.56)';
  ctx.beginPath();
  ctx.roundRect(-72, -66, 154, 142, 10);
  ctx.fill();

  ctx.fillStyle = '#293238';
  ctx.strokeStyle = primary;
  ctx.lineWidth = 4.5;
  ctx.beginPath();
  ctx.roundRect(-76, -72, 152, 144, 10);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#1b2227';
  ctx.fillRect(-60, -56, 120, 112);
  ctx.fillStyle = primary;
  ctx.fillRect(-60, -56, 120, 15);
  ctx.fillRect(-60, 41, 120, 15);

  // Armored louvers / vents
  ctx.fillStyle = '#0f1417';
  for (let i = -44; i <= -14; i += 14) {
    ctx.fillRect(i, -28, 9, 56);
  }

  // Phased-array rotating radar dome & sweep
  ctx.save();
  ctx.translate(24, 0);
  ctx.rotate(state.radarAngle * (isRed ? 1 : -1));
  const sweep = ctx.createRadialGradient(0, 0, 2, 0, 0, 74);
  sweep.addColorStop(0, isRed ? 'rgba(220,38,38,0.42)' : 'rgba(37,99,235,0.42)');
  sweep.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = sweep;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.arc(0, 0, 74, -0.45, 0.45);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = soft;
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.arc(0, 0, 26, -Math.PI * 0.42, Math.PI * 0.42);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(24, 0);
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = hp > 0 ? primary : '#374151';
  ctx.beginPath();
  ctx.arc(24, 0, 9, 0, Math.PI * 2);
  ctx.fill();

  // Dynamic damage fire glow when damaged
  if (hpRatio < 0.65) {
    ctx.fillStyle = 'rgba(249, 115, 22, 0.5)';
    ctx.beginPath();
    ctx.arc(-28, -14, 22 + Math.sin(state.time * 13) * 6, 0, Math.PI * 2);
    ctx.fill();
  }
  if (hpRatio < 0.35) {
    ctx.fillStyle = 'rgba(239, 68, 68, 0.55)';
    ctx.beginPath();
    ctx.arc(-10, 26, 20 + Math.sin(state.time * 17) * 5, 0, Math.PI * 2);
    ctx.fill();
  }

  // World-space faction banner & HP bar
  ctx.fillStyle = '#f8fafc';
  ctx.font = '800 19px Cairo, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(isRed ? 'قاعدة الجيش الأحمر' : 'قاعدة الجيش الأزرق', 0, -242);

  ctx.fillStyle = 'rgba(8, 12, 15, 0.92)';
  ctx.fillRect(-102, 232, 204, 14);
  ctx.fillStyle = hpRatio > 0.3 ? primary : '#f59e0b';
  ctx.fillRect(-100, 234, Math.round(200 * hpRatio), 10);

  ctx.restore();
}

function drawTurretBunker(ctx: CanvasRenderingContext2D, t: RenderTurret): void {
  const primary = t.team === 'red' ? '#dc2626' : '#2563eb';
  const rim = t.team === 'red' ? '#fca5a5' : '#93c5fd';
  ctx.save();
  ctx.translate(t.x, t.y);

  ctx.fillStyle = 'rgba(0,0,0,0.48)';
  ctx.beginPath();
  ctx.arc(4, 6, 38, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#6e6a5c';
  ctx.strokeStyle = '#333128';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 0, 37, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#313940';
  ctx.strokeStyle = t.alive ? '#64748b' : '#292e33';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 0, 28, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  if (!t.alive) {
    ctx.fillStyle = '#111417';
    ctx.beginPath();
    ctx.arc(0, 0, 19, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.save();
  ctx.rotate(t.angle);
  ctx.fillStyle = '#cbd5e1';
  ctx.fillRect(8 - t.recoil, -7, 32, 4.2);
  ctx.fillRect(8 - t.recoil, 2.8, 32, 4.2);
  ctx.fillStyle = '#1f2937';
  ctx.fillRect(35 - t.recoil, -8, 7, 6);
  ctx.fillRect(35 - t.recoil, 2, 7, 6);

  if (t.flashTimer > 0) {
    ctx.fillStyle = 'rgba(253, 224, 71, 0.92)';
    ctx.beginPath();
    ctx.arc(44, -5, 9, 0, Math.PI * 2);
    ctx.arc(44, 5, 9, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = primary;
  ctx.strokeStyle = rim;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(-17, -16, 32, 32, 8);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#1e293b';
  ctx.beginPath();
  ctx.arc(-2, 0, 8.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const ratio = t.hp / t.maxHp;
  if (ratio < 0.99) {
    ctx.fillStyle = 'rgba(0,0,0,0.8)';
    ctx.fillRect(-26, -48, 52, 6);
    ctx.fillStyle = primary;
    ctx.fillRect(-25, -47, 50 * ratio, 4);
  }
  ctx.restore();
}

function drawInfantry(ctx: CanvasRenderingContext2D, u: RenderUnit): void {
  const isRed = u.team === 'red';
  const primary = isRed ? '#dc2626' : '#2563eb';
  const uniform = isRed ? '#523c38' : '#324252';
  const rim = isRed ? '#fca5a5' : '#93c5fd';
  const bob = Math.sin(u.walkPhase) * 1.6;

  ctx.save();
  ctx.translate(u.x, u.y);
  ctx.rotate(u.bodyAngle);

  ctx.fillStyle = 'rgba(0,0,0,0.44)';
  ctx.beginPath();
  ctx.ellipse(-3, 4, 11, 7.5, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#2d312c';
  ctx.fillRect(-9.5, -5, 5.5, 10);

  ctx.fillStyle = uniform;
  ctx.strokeStyle = primary;
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.roundRect(-5.5, -9 + bob * 0.4, 11, 18, 3);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = uniform;
  ctx.fillRect(0, 4.5, 10, 4);
  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(3, 5.2, 17, 2.6);
  ctx.fillStyle = '#111827';
  ctx.fillRect(18, 4.7, 4, 3.6);

  if (u.flashTimer > 0) {
    ctx.fillStyle = 'rgba(254, 240, 138, 0.94)';
    ctx.beginPath();
    ctx.moveTo(22, 6.5);
    ctx.lineTo(34, 1.5);
    ctx.lineTo(34, 11.5);
    ctx.closePath();
    ctx.fill();
  }

  ctx.fillStyle = '#3c4239';
  ctx.beginPath();
  ctx.arc(0, 0, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = primary;
  ctx.beginPath();
  ctx.arc(-1, 0, 5.8, -Math.PI * 0.65, Math.PI * 0.65);
  ctx.fill();
  ctx.strokeStyle = rim;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(0, 0, 5.8, 0, Math.PI * 2);
  ctx.stroke();

  ctx.restore();
  drawUnitHealthBar(ctx, u, 22, -19);
}

function drawRpgTrooper(ctx: CanvasRenderingContext2D, u: RenderUnit): void {
  const isRed = u.team === 'red';
  const primary = isRed ? '#dc2626' : '#2563eb';
  const rim = isRed ? '#fca5a5' : '#93c5fd';

  ctx.save();
  ctx.translate(u.x, u.y);
  ctx.rotate(u.bodyAngle);

  ctx.fillStyle = 'rgba(0,0,0,0.46)';
  ctx.beginPath();
  ctx.ellipse(-3, 5, 13, 8, 0, 0, Math.PI * 2);
  ctx.fill();

  // Ammo tube pack
  ctx.fillStyle = '#47553b';
  ctx.fillRect(-10, -7, 7, 12);

  // Body armor
  ctx.fillStyle = isRed ? '#5c2c28' : '#243c57';
  ctx.strokeStyle = '#f59e0b';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.roundRect(-5, -9, 11, 18, 3);
  ctx.fill();
  ctx.stroke();

  // Shoulder-fired RPG launcher tube + warhead tip
  ctx.fillStyle = '#4d5d42';
  ctx.fillRect(-12, 4, 30, 4.5);
  ctx.fillStyle = '#f59e0b';
  ctx.beginPath();
  ctx.moveTo(18, 3);
  ctx.lineTo(27, 6.2);
  ctx.lineTo(18, 9.4);
  ctx.closePath();
  ctx.fill();

  // Backblast glow on fire
  if (u.flashTimer > 0) {
    ctx.fillStyle = 'rgba(251, 146, 60, 0.85)';
    ctx.beginPath();
    ctx.moveTo(-12, 6.2);
    ctx.lineTo(-28, 1);
    ctx.lineTo(-28, 11.4);
    ctx.closePath();
    ctx.fill();
  }

  // Helmet
  ctx.fillStyle = primary;
  ctx.strokeStyle = rim;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(0, 0, 6.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.restore();
  drawUnitHealthBar(ctx, u, 24, -20);
}

function drawAPC(ctx: CanvasRenderingContext2D, u: RenderUnit): void {
  const isRed = u.team === 'red';
  const primary = isRed ? '#dc2626' : '#2563eb';
  const bodyTone = isRed ? '#5e2323' : '#1f365c';
  const rim = isRed ? '#fca5a5' : '#93c5fd';

  ctx.save();
  ctx.translate(u.x, u.y);

  ctx.save();
  ctx.rotate(u.bodyAngle);
  ctx.fillStyle = 'rgba(0,0,0,0.5)';
  ctx.beginPath();
  ctx.roundRect(-26, -15, 58, 36, 5);
  ctx.fill();

  // 8 recessed armored wheels
  ctx.fillStyle = '#111518';
  for (const wx of [-20, -7, 6, 18]) {
    ctx.fillRect(wx - 4.5, -18.5, 9, 5.5);
    ctx.fillRect(wx - 4.5, 13, 9, 5.5);
  }

  ctx.fillStyle = '#3c4542';
  ctx.strokeStyle = primary;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(29, -11);
  ctx.lineTo(20, -16);
  ctx.lineTo(-26, -16);
  ctx.lineTo(-26, 16);
  ctx.lineTo(20, 16);
  ctx.lineTo(29, 11);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#2d3533';
  ctx.fillRect(-20, -11.5, 36, 23);
  ctx.fillStyle = primary;
  ctx.fillRect(-17, -14, 11, 28);
  // Headlights
  ctx.fillStyle = '#fef9c3';
  ctx.fillRect(26, -9.5, 3, 4);
  ctx.fillRect(26, 5.5, 3, 4);
  ctx.restore();

  ctx.save();
  ctx.rotate(u.turretAngle);
  ctx.fillStyle = '#cbd5e1';
  ctx.fillRect(6 - u.recoil, -3.2, 26, 3);
  ctx.fillRect(6 - u.recoil, 0.8, 26, 3);

  if (u.flashTimer > 0) {
    ctx.fillStyle = '#fde047';
    ctx.beginPath();
    ctx.moveTo(32, -2);
    ctx.lineTo(48, -9);
    ctx.lineTo(48, 7);
    ctx.closePath();
    ctx.fill();
  }

  ctx.fillStyle = bodyTone;
  ctx.strokeStyle = rim;
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.roundRect(-10, -10, 21, 20, 4);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  ctx.restore();
  drawUnitHealthBar(ctx, u, 44, -29);
}

function drawTank(ctx: CanvasRenderingContext2D, u: RenderUnit): void {
  const isRed = u.team === 'red';
  const primary = isRed ? '#dc2626' : '#2563eb';
  const turretColor = isRed ? '#6b1d1d' : '#1b3564';
  const rim = isRed ? '#fca5a5' : '#93c5fd';

  ctx.save();
  ctx.translate(u.x, u.y);

  ctx.save();
  ctx.rotate(u.bodyAngle);
  ctx.fillStyle = 'rgba(0,0,0,0.54)';
  ctx.fillRect(-36, -21, 78, 50);

  ctx.fillStyle = '#0e1214';
  ctx.fillRect(-38, -26, 76, 11);
  ctx.fillRect(-38, 15, 76, 11);
  ctx.fillStyle = '#2d3235';
  for (let tx = -33; tx <= 31; tx += 9) {
    ctx.fillRect(tx, -25, 3, 9);
    ctx.fillRect(tx, 16, 3, 9);
  }

  ctx.fillStyle = '#38413e';
  ctx.strokeStyle = primary;
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.roundRect(-36, -18, 72, 36, 4);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#181c1f';
  ctx.fillRect(-32, -14, 13, 11);
  ctx.fillRect(-32, 3, 13, 11);

  ctx.fillStyle = primary;
  ctx.fillRect(21, -16, 11, 32);
  ctx.fillStyle = '#fef9c3';
  ctx.fillRect(34, -12, 3, 5);
  ctx.fillRect(34, 7, 3, 5);
  ctx.restore();

  ctx.save();
  ctx.rotate(u.turretAngle);

  ctx.fillStyle = '#94a3b8';
  ctx.fillRect(8 - u.recoil, -4.2, 48, 8.4);
  ctx.fillStyle = '#475569';
  ctx.fillRect(26 - u.recoil, -5.8, 11, 11.6);
  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(52 - u.recoil, -5.2, 6.5, 10.4);

  if (u.flashTimer > 0) {
    const fGrad = ctx.createRadialGradient(62, 0, 2, 62, 0, 32);
    fGrad.addColorStop(0, '#ffffff');
    fGrad.addColorStop(0.4, '#fde047');
    fGrad.addColorStop(1, 'rgba(249,115,22,0)');
    ctx.fillStyle = fGrad;
    ctx.beginPath();
    ctx.arc(62, 0, 32, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = turretColor;
  ctx.strokeStyle = rim;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(22, -10);
  ctx.lineTo(11, -18);
  ctx.lineTo(-24, -17);
  ctx.lineTo(-24, 17);
  ctx.lineTo(11, 18);
  ctx.lineTo(22, 10);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#1e293b';
  ctx.beginPath();
  ctx.arc(-4, -5.5, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#cbd5e1';
  ctx.fillRect(-1, -6.5, 13, 2.2);
  ctx.fillStyle = '#eab308';
  ctx.beginPath();
  ctx.arc(-20, 10, 2.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.restore();
  drawUnitHealthBar(ctx, u, 60, -40);
}

function drawSamTruck(ctx: CanvasRenderingContext2D, u: RenderUnit, radarAngle: number): void {
  const isRed = u.team === 'red';
  const primary = isRed ? '#dc2626' : '#2563eb';

  ctx.save();
  ctx.translate(u.x, u.y);

  ctx.save();
  ctx.rotate(u.bodyAngle);
  ctx.fillStyle = 'rgba(0,0,0,0.48)';
  ctx.fillRect(-30, -16, 64, 38);

  // Heavy 6x6 radar truck wheels
  ctx.fillStyle = '#111518';
  for (const wx of [-22, -4, 16]) {
    ctx.fillRect(wx - 5, -19, 10, 5);
    ctx.fillRect(wx - 5, 14, 10, 5);
  }

  // Chassis + armored cab
  ctx.fillStyle = '#3f4842';
  ctx.strokeStyle = primary;
  ctx.lineWidth = 2.2;
  ctx.fillRect(-30, -15, 60, 30);
  ctx.strokeRect(-30, -15, 60, 30);
  ctx.fillStyle = '#252c29';
  ctx.fillRect(12, -13, 16, 26);
  ctx.fillStyle = '#7dd3fc';
  ctx.fillRect(22, -10, 4, 20);
  ctx.restore();

  // Spinning Air-Defense Radar Dish
  ctx.save();
  ctx.translate(0, 0);
  ctx.rotate(radarAngle * 2.2 + u.id);
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.arc(0, 0, 14, -Math.PI * 0.4, Math.PI * 0.4);
  ctx.stroke();
  ctx.restore();

  // Quad SAM Missile Canister Pod
  ctx.save();
  ctx.rotate(u.turretAngle);
  ctx.fillStyle = '#1f2937';
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 1.4;
  ctx.fillRect(-20, -11, 22, 9);
  ctx.fillRect(-20, 2, 22, 9);
  ctx.strokeRect(-20, -11, 22, 9);
  ctx.strokeRect(-20, 2, 22, 9);
  // Missile nose cones
  ctx.fillStyle = '#38bdf8';
  ctx.fillRect(2, -9, 5, 5);
  ctx.fillRect(2, 4, 5, 5);
  ctx.restore();

  ctx.restore();
  drawUnitHealthBar(ctx, u, 50, -34);
}

function drawMlrsTruck(ctx: CanvasRenderingContext2D, u: RenderUnit): void {
  const isRed = u.team === 'red';
  const primary = isRed ? '#dc2626' : '#2563eb';

  ctx.save();
  ctx.translate(u.x, u.y);

  ctx.save();
  ctx.rotate(u.bodyAngle);
  ctx.fillStyle = 'rgba(0,0,0,0.52)';
  ctx.fillRect(-34, -18, 72, 42);

  // Heavy military truck wheels
  ctx.fillStyle = '#0f1316';
  for (const wx of [-26, -12, 8, 22]) {
    ctx.fillRect(wx - 5, -20, 10, 5.5);
    ctx.fillRect(wx - 5, 14.5, 10, 5.5);
  }

  // Chassis & armored cab
  ctx.fillStyle = '#474c43';
  ctx.strokeStyle = primary;
  ctx.lineWidth = 2.4;
  ctx.fillRect(-34, -16, 68, 32);
  ctx.strokeRect(-34, -16, 68, 32);
  ctx.fillStyle = '#2d332d';
  ctx.fillRect(14, -14, 18, 28);
  ctx.fillStyle = '#fde68a';
  ctx.fillRect(32, -11, 3, 5);
  ctx.fillRect(32, 6, 3, 5);
  ctx.restore();

  // Multi-tube MLRS Rocket Launch Pod
  ctx.save();
  ctx.rotate(u.turretAngle);
  ctx.fillStyle = '#334155';
  ctx.strokeStyle = '#f59e0b';
  ctx.lineWidth = 2;
  ctx.fillRect(-26, -12, 34, 24);
  ctx.strokeRect(-26, -12, 34, 24);
  // Rocket tube grid
  ctx.fillStyle = '#0f172a';
  for (const ry of [-8, 0, 8]) {
    ctx.beginPath();
    ctx.arc(8, ry, 2.8, 0, Math.PI * 2);
    ctx.fill();
  }
  if (u.flashTimer > 0) {
    ctx.fillStyle = 'rgba(251, 146, 60, 0.9)';
    ctx.beginPath();
    ctx.arc(16, 0, 16, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  ctx.restore();
  drawUnitHealthBar(ctx, u, 54, -36);
}

function drawHelicopter(ctx: CanvasRenderingContext2D, u: RenderUnit, time: number): void {
  const isRed = u.team === 'red';
  const primary = isRed ? '#dc2626' : '#2563eb';
  const hullTone = isRed ? '#6b2020' : '#1e3a6d';

  ctx.save();
  ctx.translate(u.x + 30, u.y + 44);
  ctx.rotate(u.bodyAngle);
  ctx.fillStyle = 'rgba(0,0,0,0.34)';
  ctx.beginPath();
  ctx.ellipse(0, 0, 40, 12, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.translate(u.x, u.y);
  ctx.rotate(u.bodyAngle);

  ctx.fillStyle = '#2d353c';
  ctx.fillRect(-48, -4.5, 38, 9);
  ctx.fillStyle = primary;
  ctx.fillRect(-50, -15, 6, 30);
  ctx.fillStyle = 'rgba(226, 232, 240, 0.38)';
  ctx.fillRect(-51, -19, 3, 38);

  ctx.fillStyle = hullTone;
  ctx.fillRect(-6, -30, 14, 60);
  ctx.fillStyle = '#1f2937';
  ctx.fillRect(-2, -28, 13, 7);
  ctx.fillRect(-2, 21, 13, 7);
  ctx.fillStyle = '#f59e0b';
  ctx.fillRect(11, -26, 4, 3);
  ctx.fillRect(11, 23, 4, 3);

  ctx.fillStyle = '#272f36';
  ctx.beginPath();
  ctx.roundRect(-8, -14, 18, 8, 3);
  ctx.roundRect(-8, 6, 18, 8, 3);
  ctx.fill();

  ctx.fillStyle = '#384148';
  ctx.strokeStyle = primary;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.ellipse(4, 0, 27, 12, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#7dd3fc';
  ctx.beginPath();
  ctx.ellipse(18, 0, 10, 6.2, 0, 0, Math.PI * 2);
  ctx.fill();

  if (Math.sin(time * 12 + u.id) > 0.6) {
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(0, -30, 4, 0, Math.PI * 2);
    ctx.arc(0, 30, 4, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = 'rgba(203, 213, 225, 0.14)';
  ctx.beginPath();
  ctx.arc(0, 0, 50, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  ctx.rotate(u.rotorAngle);
  ctx.fillStyle = 'rgba(241, 245, 249, 0.44)';
  ctx.fillRect(-50, -2.6, 100, 5.2);
  ctx.fillRect(-2.6, -50, 5.2, 100);
  ctx.fillStyle = '#0f172a';
  ctx.beginPath();
  ctx.arc(0, 0, 6.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.restore();
  drawUnitHealthBar(ctx, u, 52, -46);
}

function drawFighterJet(ctx: CanvasRenderingContext2D, u: RenderUnit, time: number): void {
  const isRed = u.team === 'red';
  const primary = isRed ? '#dc2626' : '#2563eb';
  const body = isRed ? '#3f2e32' : '#283649';

  ctx.save();
  ctx.translate(u.x + 58, u.y + 74);
  ctx.rotate(u.bodyAngle);
  ctx.fillStyle = 'rgba(0,0,0,0.34)';
  ctx.beginPath();
  ctx.moveTo(68, 0);
  ctx.lineTo(14, -16);
  ctx.lineTo(-32, -60);
  ctx.lineTo(-44, -50);
  ctx.lineTo(-32, -14);
  ctx.lineTo(-48, -12);
  ctx.lineTo(-48, 12);
  ctx.lineTo(-32, 14);
  ctx.lineTo(-44, 50);
  ctx.lineTo(-32, 60);
  ctx.lineTo(14, 16);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.translate(u.x, u.y);
  ctx.rotate(u.bodyAngle);

  const flicker = 0.85 + 0.35 * Math.sin(time * 58 + u.id);
  for (const ny of [-7, 7]) {
    const flameLen = 74 * flicker;
    const grad = ctx.createLinearGradient(-42, ny, -42 - flameLen, ny);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.25, '#60a5fa');
    grad.addColorStop(0.65, '#f59e0b');
    grad.addColorStop(1, 'rgba(239,68,68,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(-42, ny - 5.8);
    ctx.lineTo(-42 - flameLen, ny);
    ctx.lineTo(-42, ny + 5.8);
    ctx.closePath();
    ctx.fill();
  }

  ctx.fillStyle = body;
  ctx.strokeStyle = primary;
  ctx.lineWidth = 2.8;
  ctx.beginPath();
  ctx.moveTo(72, 0);
  ctx.lineTo(18, -15);
  ctx.lineTo(-22, -62);
  ctx.lineTo(-40, -52);
  ctx.lineTo(-28, -16);
  ctx.lineTo(-48, -15);
  ctx.lineTo(-48, 15);
  ctx.lineTo(-28, 16);
  ctx.lineTo(-40, 52);
  ctx.lineTo(-22, 62);
  ctx.lineTo(18, 15);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(-38, -56);
  ctx.lineTo(-125, -58);
  ctx.moveTo(-38, 56);
  ctx.lineTo(-125, 58);
  ctx.stroke();

  ctx.fillStyle = primary;
  ctx.fillRect(-20, -45, 11, 22);
  ctx.fillRect(-20, 23, 11, 22);

  ctx.fillStyle = '#1e293b';
  ctx.fillRect(-46, -15, 19, 4);
  ctx.fillRect(-46, 11, 19, 4);

  const canopyGrad = ctx.createLinearGradient(8, -6, 38, 6);
  canopyGrad.addColorStop(0, '#0f172a');
  canopyGrad.addColorStop(0.5, '#fbbf24');
  canopyGrad.addColorStop(1, '#38bdf8');
  ctx.fillStyle = canopyGrad;
  ctx.beginPath();
  ctx.ellipse(26, 0, 18, 6.5, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function drawUnitHealthBar(
  ctx: CanvasRenderingContext2D,
  u: RenderUnit,
  width: number,
  offsetY: number
): void {
  const ratio = Math.max(0, u.hp / u.maxHp);
  if (ratio >= 0.99 && u.veteranRank <= 1) return;

  ctx.fillStyle = 'rgba(0,0,0,0.8)';
  ctx.fillRect(u.x - width / 2, u.y + offsetY, width, 5);
  ctx.fillStyle = u.team === 'red' ? '#ef4444' : '#3b82f6';
  ctx.fillRect(u.x - width / 2 + 1, u.y + offsetY + 1, (width - 2) * ratio, 3);

  if (u.veteranRank > 1) {
    ctx.fillStyle = '#fbbf24';
    ctx.font = '800 13px "IBM Plex Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`★${u.veteranRank}`, u.x, u.y + offsetY - 5);
  }
}

function drawProjectiles(ctx: CanvasRenderingContext2D, projectiles: RenderProjectile[]): void {
  for (const p of projectiles) {
    if (p.kind === 'bullet') {
      ctx.strokeStyle = p.team === 'red' ? '#fde047' : '#bae6fd';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(p.prevX, p.prevY);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
    } else if (p.kind === 'shell') {
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 5.2;
      ctx.beginPath();
      ctx.moveTo(p.prevX, p.prevY);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
    } else if (p.kind === 'rpg' || p.kind === 'rocket') {
      ctx.fillStyle = '#fb923c';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.5, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.kind === 'sam') {
      ctx.strokeStyle = '#e0f2fe';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(p.prevX, p.prevY);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.kind === 'bomb') {
      const prog = p.fallProgress ?? 0;
      const size = 12 - prog * 5;
      ctx.strokeStyle = `rgba(245, 158, 11, ${0.3 + prog * 0.55})`;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(p.tx, p.ty, (1 - prog) * 60 + 14, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#111827';
      ctx.beginPath();
      ctx.ellipse(p.x, p.y - (1 - prog) * 68, size, size * 0.58, 0, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.kind === 'artillery') {
      const prog = p.fallProgress ?? 0;
      const arcHeight = Math.sin(prog * Math.PI) * 165;
      ctx.strokeStyle = `rgba(245, 158, 11, ${0.35 + prog * 0.5})`;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(p.tx, p.ty, (1 - prog) * 48 + 14, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#fb923c';
      ctx.beginPath();
      ctx.arc(p.x, p.y - arcHeight, 7.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function drawParticles(
  ctx: CanvasRenderingContext2D,
  particles: RenderParticle[],
  topLayer: boolean
): void {
  for (const p of particles) {
    const isTop = p.kind === 'flash' || p.kind === 'text' || p.kind === 'flare';
    if (isTop !== topLayer) continue;

    const t = p.life / p.maxLife;
    const size = p.size + (p.endSize - p.size) * t;
    const alpha = Math.max(0, p.alpha * (1 - t));

    ctx.save();
    ctx.globalAlpha = alpha;

    if (p.kind === 'ring' || p.kind === 'water_ring') {
      ctx.strokeStyle = p.color;
      ctx.lineWidth = Math.max(1.5, (p.kind === 'water_ring' ? 4 : 8) * (1 - t));
      ctx.beginPath();
      ctx.arc(p.x, p.y, size, 0, Math.PI * 2);
      ctx.stroke();
    } else if (p.kind === 'debris') {
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rotation);
      ctx.fillStyle = p.color;
      ctx.fillRect(-size / 2, -size / 2, size, size * 0.6);
    } else if (p.kind === 'flash') {
      const grad = ctx.createRadialGradient(p.x, p.y, 1, p.x, p.y, Math.max(2, size));
      grad.addColorStop(0, 'rgba(255,255,255,0.96)');
      grad.addColorStop(0.5, 'rgba(253,224,71,0.58)');
      grad.addColorStop(1, 'rgba(249,115,22,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(2, size), 0, Math.PI * 2);
      ctx.fill();
    } else if (p.kind === 'text' && p.text) {
      ctx.font = '800 18px Cairo, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#000000';
      ctx.fillText(p.text, p.x + 1.5, p.y + 1.5);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, p.x, p.y);
    } else {
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(0.8, size), 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }
}

function drawSenderLabels(ctx: CanvasRenderingContext2D, units: RenderUnit[]): void {
  ctx.save();
  ctx.font = '700 14px Cairo, sans-serif';
  ctx.textAlign = 'center';

  let drawn = 0;
  for (const u of units) {
    if (u.senderTimer <= 0 || !u.sender || drawn > 16) continue;
    drawn++;
    const yOffset =
      u.type === 'tank'
        ? -52
        : u.type === 'heli'
        ? -58
        : u.type === 'sam' || u.type === 'artillery'
        ? -44
        : u.type === 'apc'
        ? -40
        : -28;
    const alpha = Math.min(1, u.senderTimer);
    ctx.globalAlpha = alpha;
    const w = Math.max(54, u.sender.length * 9 + 16);
    ctx.fillStyle = 'rgba(8, 12, 16, 0.8)';
    ctx.fillRect(u.x - w / 2, u.y + yOffset - 15, w, 20);
    ctx.fillStyle = u.team === 'red' ? '#fecaca' : '#bfdbfe';
    ctx.fillText(u.sender, u.x, u.y + yOffset);
  }

  ctx.restore();
}
